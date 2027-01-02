/**
 * Orchestrator for Fag & Lektionsplaner (src/ui/courses.js) — delsektioner og events ligger i src/ui/course-*.js.
 */
import { archiveService } from '../data/archive-service.js';
import { presenceService } from '../data/presence-service.js';
import { parseSongsList } from '../data/songbook-service.js';
import {
  analyzeOfferingSchedule,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import {
  filterCourseLessonsForLookup,
  findFocusLessonInCourse,
  getLocalTodayIso
} from '../domain/daily-lookup.js';
import { isOfferingInFagcafeGroups, normalizeFagcafeShareConfig } from '../domain/fagcafe-engine.js';
import { FAGGRUPPER, getGroupMinUbak } from '../domain/faggrupper.js';
import { calculateLessonPlanWeightedUbak } from '../domain/lesson-ubak.js';
import { getEffectiveUbakPct } from '../domain/ubak-engine.js';
import { bindCourseFagcafeSectionEvents, renderCourseFagcafeSectionHtml } from './course-fagcafe-section.js';
import { bindCourseHistoryModal, renderCourseHistoryModalHtml } from './course-history-modal.js';
import { bindCourseLessonsActions } from './course-lessons-actions.js';
import { bindCourseLessonsAutosaveAndInlineUi } from './course-lessons-autosave.js';
import { renderCourseLessonsTimelineHtml } from './course-lessons-cards.js';
import {
  isLessonSlotEmpty,
  renderCourseLessonsFooterHtml,
  renderCourseLessonsToolbarAndUbakHtml
} from './course-lessons-toolbar.js';
import {
  bindCourseHeaderMetaAndTodosEvents,
  renderCoursePageHeadAndMetaHtml,
  renderCourseTodosSectionHtml,
  renderCourseWebsiteSectionHtml
} from './course-meta-and-todos.js';
import { bindCourseMoveAndPrintEvents } from './course-move-and-print.js';
import { renderCourseOverviewList } from './course-overview.js';
import {
  bindCourseProseAndStoriesEvents,
  renderCourseBottomProseAndStoriesHtml,
  renderCourseInternalNotesSectionHtml,
  renderCoursePurposeSectionHtml
} from './course-prose-and-stories.js';
import {
  bindCourseCollapsibleSections,
  getCourseLessonLayoutPref,
  getCourseSectionOpenPref
} from './course-section-prefs.js';
import { bindCourseSidePanelAndDragDrop } from './course-sidepanel-dnd.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { bindTableIoModal, renderTableIoModalHtml } from './lesson-table-io.js';

const filterState = {
  mineOnly: false,
  activeGroupTab: 'all',
  period: 'all',
  subBlock: 'all',
  showArchived: false,
  search: '',
  selectedId: null,
  focusLessonId: null,
  showSpecialInLessons: true,
  sidePanelTab: null,
  archiveSourceId: '',
  allCollapsed: false,
  explicitCollapsedMap: new Map(),
  /** @type {'auto' | 'read' | 'edit'} */
  lessonModePref: 'auto',
  /** @type {'all' | 'upcoming' | 'filled'} */
  lessonLookupFilter: 'all',
  lookupFilterInitializedFor: null
};

function isCompactCourseViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 768;
}

function isLessonReadModeActive() {
  if (filterState.lessonModePref === 'read') return true;
  if (filterState.lessonModePref === 'edit') return false;
  return isCompactCourseViewport();
}

function isCardCollapsed(lesId, isCancelled = false) {
  if (filterState.explicitCollapsedMap.has(lesId)) {
    return filterState.explicitCollapsedMap.get(lesId);
  }
  if (isCancelled) return true; // Aflyste dage er som standard foldet sammen!
  return filterState.allCollapsed;
}

let lastRoleSyncedUser = null;

export function setCourseGroupFilterTab(tabKey) {
  if (tabKey && ['all', 'idraet', 'kompetence', 'inspiration', 'dgl', 'faelles'].includes(tabKey)) {
    filterState.activeGroupTab = tabKey;
  }
}

export function selectCourseInView(id, focusLessonId = undefined) {
  if (filterState.selectedId !== id) {
    filterState.explicitCollapsedMap.clear();
    filterState.lookupFilterInitializedFor = null;
  }
  filterState.selectedId = id;
  if (focusLessonId !== undefined) {
    filterState.focusLessonId = focusLessonId;
    if (focusLessonId) {
      filterState.explicitCollapsedMap.set(focusLessonId, false);
    }
  }
}

export function renderCourses(container, store, groupFilterKey = 'all') {
  const sem = store.getSemester();
  const userEmail = store.currentUser?.id;
  const isAdmin = store.isAdmin();
  if (lastRoleSyncedUser !== userEmail) {
    lastRoleSyncedUser = userEmail;
    filterState.mineOnly = !isAdmin;
  }
  if (groupFilterKey === 'mycourses' && filterState._lastGroupView !== 'mycourses') {
    filterState.mineOnly = true;
  }
  filterState._lastGroupView = groupFilterKey;

  if (filterState.selectedId) {
    const offering = sem.offerings.find((o) => o.id === filterState.selectedId);
    if (offering) {
      renderCourseDetail(container, store, offering, groupFilterKey);
      return;
    }
    filterState.selectedId = null;
  }

  presenceService.updateLocalContext({ semId: sem.id, view: groupFilterKey, entityId: '' });
  renderCourseOverviewList({
    container,
    store,
    sem,
    groupFilterKey,
    filterState,
    isLessonSlotEmpty,
    onRerenderList: () => renderCourses(container, store, groupFilterKey)
  });
}

function renderCourseDetail(container, store, offering, groupFilterKey) {
  const sem = store.getSemester();
  presenceService.updateLocalContext({ semId: sem.id, view: groupFilterKey, entityId: offering.id });
  const isAdmin = store.isAdmin();
  const needsSemesterReview =
    (!offering.updatedAt || offering.updatedAt <= '2026-12-23T08:00:05Z') && !offering.lastReviewedAt;
  const baseGrp = FAGGRUPPER[offering.group] || { label: offering.group, minUbak: 0, color: '#64748b' };
  const grp = { ...baseGrp, minUbak: getGroupMinUbak(sem, offering.group) };
  const periodObj = (sem.periods || []).find((p) => p.id === offering.periodId);
  const rawActiveForEval = (offering.lessons || []).filter((l) => !l.archived && !l.benched);
  const { lessonAlerts: initialAlerts } = analyzeOfferingSchedule(sem, offering, rawActiveForEval, periodObj);
  const initialCancIds = new Set(
    rawActiveForEval.filter((l) => isLessonEffectivelyCancelled(l, initialAlerts.get(l.id))).map((l) => l.id)
  );
  const weightedUbak = calculateLessonPlanWeightedUbak(rawActiveForEval, {
    defaultUbakPct: Number(offering.ubakPct || 0),
    cancelledIds: initialCancIds
  });
  const effUbak = getEffectiveUbakPct(offering, initialCancIds);
  const underMin = effUbak < grp.minUbak;

  // Sortér strengt kronologisk på BÅDE dato OG klokkeslæt!
  const refSources = archiveService.getAvailableReferenceSources(offering, sem.id);
  if (filterState.archiveSourceId && !refSources.some((s) => s.sourceId === filterState.archiveSourceId)) {
    filterState.archiveSourceId = '';
  }
  const activeRefSource =
    (filterState.archiveSourceId && refSources.find((s) => s.sourceId === filterState.archiveSourceId)) ||
    refSources[0] ||
    null;
  const refLessons = activeRefSource ? activeRefSource.lessons : [];
  const openTargetChk = (sem.checklist || []).filter(
    (c) => !c.archived && !c.done && Boolean(c.targetOfferingId) && c.targetOfferingId === offering.id
  );
  if (filterState.sidePanelTab === 'archive' && refLessons.length === 0) {
    filterState.sidePanelTab = null;
  }
  const activeSideTab = filterState.sidePanelTab;
  const activeLessons = (offering.lessons || [])
    .filter((l) => !l.archived && !l.benched)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
  const benchedLessons = (offering.lessons || []).filter((l) => !l.archived && l.benched);
  const archivedLessons = (offering.lessons || []).filter((l) => l.archived);

  const { lessonAlerts, unplannedEvents } = analyzeOfferingSchedule(sem, offering, activeLessons, periodObj);

  const nonCancelledLessons = activeLessons.filter(
    (l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id))
  );
  const cancelledLessonsCount = activeLessons.length - nonCancelledLessons.length;
  const filledSlotCount = nonCancelledLessons.filter((l) => !isLessonSlotEmpty(l)).length;

  const metaIncomplete = !(offering.teachers && offering.teachers.length) || !offering.language;
  const showSongs = Boolean(offering.enableSongLog || offering.group === 'faelles');

  const weekSet = new Set(nonCancelledLessons.map((l) => getIsoWeekNumber(l.date)).filter(Boolean));

  const collectAllSongs = () => {
    const out = [];
    if (!showSongs) return out;
    activeLessons.forEach((l) => {
      if (isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id))) return;
      parseSongsList(l.songs).forEach((song) => {
        out.push({ date: l.date, week: getIsoWeekNumber(l.date), song });
      });
    });
    return out;
  };
  const allSongs = collectAllSongs();

  const tMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const todayIso = getLocalTodayIso();
  const isCompactMobile = isCompactCourseViewport();
  const isReadMode = isLessonReadModeActive();
  const focusLessonInfo = findFocusLessonInCourse(activeLessons, todayIso, initialCancIds);
  if (filterState.lookupFilterInitializedFor !== offering.id) {
    filterState.lookupFilterInitializedFor = offering.id;
    filterState.lessonLookupFilter = isCompactMobile && !filterState.focusLessonId ? 'upcoming' : 'all';
  }
  const activeLookupFilter = isReadMode ? filterState.lessonLookupFilter : 'all';
  const lookupFiltered = filterCourseLessonsForLookup(
    activeLessons,
    activeLookupFilter,
    todayIso,
    initialCancIds
  );
  const displayedActiveLessons = lookupFiltered.visible;
  const hiddenPastLessonsCount = lookupFiltered.hiddenPastCount;
  const getFreshOffering = () => store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
  const getFlushedLessons = () => {
    flushAllPendingSaves();
    return getFreshOffering().lessons || [];
  };
  const onRerenderDetail = (nextOff) =>
    renderCourseDetail(container, store, nextOff || getFreshOffering(), groupFilterKey);

  container.innerHTML = `
    <div class="course-page ${isReadMode ? 'is-lesson-read-mode' : ''}">
      ${renderCoursePageHeadAndMetaHtml({
        sem,
        store,
        offering,
        groupFilterKey,
        isAdmin,
        needsSemesterReview,
        grp,
        periodObj,
        effUbak,
        underMin,
        tMap,
        metaIncomplete,
        isCompactMobile,
        showSongs
      })}
${(() => {
  const lessonLayout = getCourseLessonLayoutPref(store.currentUser?.id, offering.id);
  const lessonsOpen = getCourseSectionOpenPref(store.currentUser?.id, offering.id, 'lessons', true);
  return `
      ${renderCoursePurposeSectionHtml({ store, offering, isCompactMobile })}
      <details class="card collapsible-card course-lessons-section" id="course-lessons-section" data-course-sec="lessons" ${lessonsOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">📅 Lektionsplan (${filledSlotCount}/${nonCancelledLessons.length} med emne · ${weekSet.size} uger${cancelledLessonsCount ? ` · ${cancelledLessonsCount} aflyst` : ''})</span>
            <span class="badge ${weightedUbak.weightedUbakPct >= grp.minUbak ? 'badge-ok' : 'badge-bad'}">Vægtet UBAK: ${Number(
              weightedUbak.weightedUbakPct || 0
            )
              .toFixed(1)
              .replace('.', ',')}%</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          ${renderCourseLessonsToolbarAndUbakHtml({
            offering,
            tMap,
            filledSlotCount,
            nonCancelledLessons,
            weekSet,
            cancelledLessonsCount,
            focusLessonInfo,
            isReadMode,
            activeLessons,
            activeLookupFilter,
            todayIso,
            activeSideTab,
            benchedLessons,
            refLessons,
            openTargetChk,
            filterState,
            lessonLayout,
            weightedUbak,
            grp
          })}
          ${renderCourseLessonsTimelineHtml({
            sem,
            store,
            offering,
            periodObj,
            activeLessons,
            displayedActiveLessons,
            unplannedEvents,
            lessonAlerts,
            todayIso,
            filterState,
            activeLookupFilter,
            hiddenPastLessonsCount,
            activeSideTab,
            benchedLessons,
            nonCancelledLessons,
            refSources,
            activeRefSource,
            refLessons,
            openTargetChk,
            isCardCollapsed,
            tMap,
            focusLessonInfo,
            isReadMode,
            lessonLayout,
            showSongs
          })}
          ${renderCourseLessonsFooterHtml({
            offering,
            isReadMode,
            activeLessons,
            activeSideTab,
            benchedLessons,
            showSongs,
            allSongs,
            archivedLessons
          })}
        </div>
      </details>
      ${renderCourseInternalNotesSectionHtml({ store, offering })}
      ${renderCourseTodosSectionHtml({ store, offering, tMap, isCompactMobile })}
      ${renderCourseBottomProseAndStoriesHtml({ store, offering })}
      ${(() => {
        const shareCfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
        return isOfferingInFagcafeGroups(offering, shareCfg.enabledGroups)
          ? renderCourseFagcafeSectionHtml({ store, offering })
          : '';
      })()}
      ${renderCourseWebsiteSectionHtml({ store, offering })}
        `;
})()}
    </div>

    <div id="move-lesson-modal" class="modal hidden">
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">⇄ Flyt, byt eller skub emne</h2>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-move" title="Luk">✕</button>
        </div>
        <div id="move-lesson-body"></div>
      </div>
    </div>

    ${renderTableIoModalHtml(offering)}

    <div id="occupied-drop-modal" class="modal hidden">
      <div class="modal-card" style="max-width:520px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">🛡️ Datoen har allerede et planlagt emne</h2>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-occ-drop" title="Luk">✕</button>
        </div>
        <div id="occupied-drop-body"></div>
      </div>
    </div>

    ${renderCourseHistoryModalHtml(offering, tMap)}
  `;

  bindCourseCollapsibleSections(container, store.currentUser?.id, offering.id);

  bindCourseFagcafeSectionEvents({
    container,
    store,
    sem,
    offering,
    getFreshOffering,
    onRerenderDetail
  });

  bindCourseProseAndStoriesEvents({
    container,
    store,
    offering,
    tMap,
    getFreshOffering
  });

  bindCourseHeaderMetaAndTodosEvents({
    container,
    store,
    sem,
    offering,
    groupFilterKey
  });

  bindCourseLessonsAutosaveAndInlineUi({
    container,
    store,
    offering,
    tMap,
    getFreshOffering,
    onRerenderDetail
  });

  bindCourseLessonsActions({
    container,
    store,
    sem,
    offering,
    activeLessons,
    filterState,
    getFreshOffering,
    getFlushedLessons,
    onRerenderDetail
  });

  bindCourseMoveAndPrintEvents({
    container,
    store,
    sem,
    offering,
    grp,
    periodObj,
    tMap,
    weightedUbak,
    activeLessons,
    nonCancelledLessons,
    lessonAlerts,
    getFlushedLessons,
    isLessonSlotEmpty
  });

  bindCourseSidePanelAndDragDrop({
    container,
    store,
    sem,
    offering,
    periodObj,
    refLessons,
    filterState,
    getFreshOffering,
    isLessonSlotEmpty,
    onRerenderDetail
  });

  bindTableIoModal(container, store, sem, getFreshOffering, showSongs, flushAllPendingSaves);

  [container.querySelector('#move-lesson-modal'), container.querySelector('#occupied-drop-modal')].forEach(
    (m) => {
      m?.addEventListener('click', (e) => {
        if (e.target === m) m.classList.add('hidden');
      });
    }
  );

  bindCourseHistoryModal({
    container,
    store,
    offering,
    getFreshOffering,
    flushAllPendingSaves,
    onRerenderDetail
  });
}
