import { archiveService } from '../data/archive-service.js';
import { presenceService } from '../data/presence-service.js';
import { parseSongsList, songbookService } from '../data/songbook-service.js';
import {
  analyzeOfferingSchedule,
  formatDanishDate,
  generateLessonsForOffering,
  getAvailableScheduleBlockTitles,
  getDanishWeekdayShort,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import {
  getNormalizedPracticeStories,
  getSplitPurposeAndDescription,
  serializePracticeStoriesToLegacyHtml
} from '../domain/course-prose-helpers.js';
import {
  filterCourseLessonsForLookup,
  findFocusLessonInCourse,
  getLocalTodayIso
} from '../domain/daily-lookup.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { calculateLessonPlanWeightedUbak } from '../domain/lesson-ubak.js';
import { getEffectiveUbakPct } from '../domain/ubak-engine.js';
import {
  bindCourseHistoryModal,
  formatCourseUserDisplay as formatUserDisplay,
  renderCourseHistoryModalHtml
} from './course-history-modal.js';
import { bindCourseMoveAndPrintEvents } from './course-move-and-print.js';
import { renderCourseOverviewList } from './course-overview.js';
import { bindCourseSidePanelAndDragDrop, renderCourseSidePanelHtml } from './course-sidepanel-dnd.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { bindTableIoModal, renderTableIoModalHtml } from './lesson-table-io.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { openCourseShareModal } from './share-modal.js';
import { bindMultiSongPickers, renderMultiSongPickerHtml } from './song-picker.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import { escapeHtml, fdStr, showToast, showUndoToast, teacherNames } from './utils.js';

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

const normalizeLessonLinks = (rawLinks) => normalizeLinksArray(rawLinks);
const renderLessonLinksChipsHtml = (links) =>
  renderLinksChipsHtml(links, { addMoreTitle: 'Tilføj endnu et link' });

function isLessonSlotEmpty(les) {
  const hasText = Boolean((les.title || '').trim() || (les.content || '').trim());
  const hasExtras =
    parseSongsList(les.songs).length > 0 ||
    normalizeLessonLinks(les.links).length > 0 ||
    (Array.isArray(les.agendaItems) && les.agendaItems.length > 0);
  return !hasText && !hasExtras;
}

let lastRoleSyncedUser = null;

const STATUS_CYCLE = ['ide', 'forespurgt', 'bekraeftet'];
const STATUS_META = {
  ide: { label: '💡 Idé', cls: 'st-ide' },
  forespurgt: { label: '📩 Forespurgt', cls: 'st-forespurgt' },
  bekraeftet: { label: '✅ Bekræftet', cls: 'st-bekraeftet' }
};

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
  const grp = FAGGRUPPER[offering.group] || { label: offering.group, minUbak: 0, color: '#64748b' };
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

  container.innerHTML = `
    <div class="course-page ${isReadMode ? 'is-lesson-read-mode' : ''}">
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button class="btn btn-sm btn-outline" id="btn-back-list">← Tilbage til oversigt</button>
          <div style="display:flex;align-items:center;gap:.6rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">${escapeHtml(offering.title)}</h1>
            <span class="chip"><span class="dot" style="background:${grp.color}"></span><strong>${escapeHtml(grp.label)}</strong></span>
            <span class="chip">${escapeHtml(periodObj ? `${periodObj.name} (U${periodObj.startWeek}–${periodObj.endWeek})` : offering.periodId)}</span>
            <span class="badge ${underMin ? 'badge-bad' : 'badge-ok'}">UBAK: ${effUbak}% (min. ${grp.minUbak}%)</span>
            ${offering.archived ? '<span class="badge badge-warn">Arkiveret</span>' : ''}
          </div>
          <p class="subtitle">Auto-gem er aktivt · Faget sidst opdateret ${new Date(offering.updatedAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} af <strong>${escapeHtml(formatUserDisplay(offering.updatedBy, offering.updatedByName, offering.updatedByInitials, tMap))}</strong></p>
        </div>
        <div class="head-actions" style="margin-left:auto;">
          ${renderLivePresenceHostHtml({ semId: sem.id, view: groupFilterKey, entityId: offering.id })}
          ${needsSemesterReview ? `<button type="button" class="btn btn-sm btn-outline" id="btn-mark-reviewed" style="border-color:#f59e0b;background:#fffbeb;color:#92400e;" title="Bekræft at fagbeskrivelse og plan er gennemgået til ${escapeHtml(sem.id)}">✓ Bekræft gennemgået for ${escapeHtml(sem.id)}</button>` : ''}
          <button type="button"
                  class="btn ${offering.studentShare?.enabled ? 'btn-primary' : 'btn-outline'} btn-sm"
                  id="btn-share-course-students"
                  title="Del fagets lektionsplan med eleverne via QR-kode og direkte mobil-link (uden login)">
            📱 ${offering.studentShare?.enabled ? 'Delt med elever ✓' : 'Del med elever'}
          </button>
          <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" id="btn-print-course">🖨 Udskriv</button>

          <div class="more-menu-wrap" id="course-top-more-wrap">
            <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-course-top-more" title="Versioner, lås version, arkivér eller slet fag">⋯</button>
            <div class="more-menu-dropdown is-right hidden" id="course-top-more-dropdown">
              <button type="button" class="more-menu-item btn-quick-checkpoint-trigger">
                <span>📌 Gem låst version nu...</span>
                <small>Opretter et navngivet gendannelsespunkt</small>
              </button>
              <button type="button" class="more-menu-item btn-open-history">
                <span>🕒 Gemte versioner (${(offering.revisions || []).length})</span>
                <small>Se ændringsspor eller gendan tidligere version</small>
              </button>
              ${
                isAdmin
                  ? `
                <div class="more-menu-sep"></div>
                <button type="button" class="more-menu-item" id="btn-archive-course">
                  <span>${offering.archived ? '↺ Gendan arkiveret fag' : '📦 Arkivér fag'}</span>
                  <small>${offering.archived ? 'Gør faget aktivt igen' : 'Skjuler faget uden at slette historik'}</small>
                </button>
                <button type="button" class="more-menu-item is-danger-item" id="btn-delete-course-perm">
                  <span>🗑 Flyt fag til papirkurv...</span>
                  <small>Skjuler faget (kan gendannes fra Papirkurven)</small>
                </button>
              `
                  : ''
              }
            </div>
          </div>
        </div>
      </div>

      <!-- 1. SAMMENFOLDELIG STAMDATA -->
      <details class="card collapsible-card course-meta-section" id="meta-details" ${metaIncomplete && !isCompactMobile ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Stamdata & Lærere</span>
            <div class="summary-pills">
              <span class="chip"><span class="dot" style="background:${grp.color}"></span>${escapeHtml(grp.label)}</span>
              <span class="chip">${escapeHtml(periodObj ? periodObj.name : offering.periodId)}</span>
              <span class="chip">${offering.plannedHours} timer</span>
              <span class="chip">${escapeHtml(offering.language || 'Sprog mangler!')}</span>
              ${teacherNames(offering.teachers, store.state.teachers)}
            </div>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>

        <form id="course-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label>Fagtitel
              <input type="text" name="title" value="${escapeHtml(offering.title)}" required />
            </label>
            <label>Faggruppe / Blok
              <select name="group">
                ${Object.values(FAGGRUPPER)
                  .map(
                    (g) =>
                      `<option value="${g.id}" ${offering.group === g.id ? 'selected' : ''}>${escapeHtml(g.label)} (min ${g.minUbak}%)</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label>Periode
              <select name="periodId">
                ${(sem.periods || []).map((p) => `<option value="${p.id}" ${offering.periodId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})</option>`).join('')}
              </select>
            </label>
            <label>Undervisningssprog
              <select name="language">
                ${['Dansk', 'Engelsk', 'Dansk / Engelsk'].map((lang) => `<option value="${lang}" ${offering.language === lang ? 'selected' : ''}>${lang}</option>`).join('')}
              </select>
            </label>
            <label>Planlagte timer i alt
              <input type="number" step="0.25" name="plannedHours" value="${offering.plannedHours}" />
            </label>
            <label>Fagets standard-UBAK (%)
              <input type="number" min="0" max="100" name="ubakPct" value="${offering.ubakPct}" />
            </label>
          </div>

          ${
            offering.group === 'faelles'
              ? (
                  () => {
                    const availTitles = getAvailableScheduleBlockTitles(sem);
                    const curBlock = (offering.scheduleBlockTitle || offering.title || '').trim();
                    if (curBlock && !availTitles.some((t) => t.toLowerCase() === curBlock.toLowerCase())) {
                      availTitles.unshift(curBlock);
                    }
                    return `
              <div style="margin-top:.35rem;max-width:380px;">
                <label>Koblet til skemabrik i ugeskemaet (100 % eksakt match)
                  <select name="scheduleBlockTitle">
                    ${availTitles.map((bt) => `<option value="${escapeHtml(bt)}" ${curBlock.toLowerCase() === bt.toLowerCase() ? 'selected' : ''}>${escapeHtml(bt)}</option>`).join('')}
                  </select>
                </label>
              </div>
            `;
                  }
                )()
              : ''
          }

          <div class="form-grid" style="margin-top:.25rem;">
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="useLessonAvgUbak" ${offering.useLessonAvgUbak ? 'checked' : ''} />
              <span>Udregn UBAK-% automatisk som snit af udfyldte (ikke-aflyste) lektioner</span>
            </label>
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="enableSongLog" ${showSongs ? 'checked' : ''} />
              <span>🎵 Aktivér multi-sanglog (Højskolesangbogen & egne sange)</span>
            </label>
          </div>

          <div class="teacher-picker">
            ${renderTeacherMultiSelectHtml({
              fieldName: 'teachers',
              selectedIds: offering.teachers || [],
              teachers: store.state.teachers,
              label: 'Tildelte undervisere',
              placeholder: 'Søg lærer på navn eller initialer (fx LO, MO)...'
            })}
          </div>
        </form>
      </details>

      <!-- 2. FORMÅL & KORT FAGBESKRIVELSE (Sammenfoldelig på mobil, altid åben på computer) -->
      ${(() => {
        const splitProse = getSplitPurposeAndDescription(offering);
        return `
          <details class="card collapsible-card course-prose-section" ${isCompactMobile ? '' : 'open'}>
            <summary class="collapsible-summary course-prose-summary">
              <div class="summary-left">
                <span class="summary-title">📄 Formål & Kort fagbeskrivelse</span>
              </div>
              <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
            </summary>
            <div class="collapsible-body">
              <div class="rte-stack">
                ${createRichEditorHtml('rte-purpose', 'Formål med faget', 'Konkrete mål for undervisningen (gerne som punktopstilling: "At eleverne...")', splitProse.purpose, 'Klik her for at skrive fagets formål...')}
                ${createRichEditorHtml('rte-description', 'Kort fagbeskrivelse', 'Sammenhængende beskrivelse af fagets indhold, rammer og arbejdsform', splitProse.description, 'Klik her for at skrive en kort beskrivelse af faget...')}
              </div>
            </div>
          </details>
        `;
      })()}

      <!-- 2B. FAGETS LETTE HUSKELISTE (Dato, Aktivitet & Ansvarlig — forurener ikke skolens Kalendertjekliste eller PDF) -->
      ${(() => {
        const todos = Array.isArray(offering.todos) ? offering.todos : [];
        const openTodos = todos.filter((t) => !t.done).length;
        const assignableTeachers = [
          ...store.state.teachers.filter((t) => !t.archived && (offering.teachers || []).includes(t.id)),
          ...store.state.teachers.filter((t) => !t.archived && !(offering.teachers || []).includes(t.id))
        ];
        return `
          <details class="card collapsible-card course-todos-card course-todos-section" ${openTodos > 0 && !isCompactMobile ? 'open' : ''}>
            <summary class="collapsible-summary">
              <div class="summary-left">
                <span class="summary-title">✅ Fagets huskeliste (${todos.length})</span>
                ${
                  todos.length > 0
                    ? `<span class="badge ${openTodos > 0 ? 'badge-warn' : 'badge-ok'}">${openTodos > 0 ? `${openTodos} åbne` : '✓ Alt klaret'}</span>`
                    : `<span class="small muted">Praktiske opgaver på faget med dato, aktivitet og ansvarlig (fx madpakker, bus, udstyr)</span>`
                }
              </div>
              <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
            </summary>
            <div class="collapsible-body">
              ${
                todos.length > 0
                  ? `
                <div class="chk-rows" style="margin-bottom:.7rem;">
                  ${todos
                    .map((td) => {
                      const ow = tMap.get(td.owner);
                      return `
                      <div class="chk-card-row ${td.done ? 'is-done' : ''}">
                        <div class="chk-row-main">
                          <input type="checkbox" class="ctodo-chk" data-tid="${escapeHtml(td.id)}" ${td.done ? 'checked' : ''} />
                          ${td.date ? `<span class="badge badge-neutral">📅 ${escapeHtml(formatDanishDate(td.date))}</span>` : ''}
                          <input type="text" class="tp-inline-title ctodo-title-inp" data-tid="${escapeHtml(td.id)}" value="${escapeHtml(td.title)}" />
                          <div class="chk-row-right">
                            ${ow ? `<span class="chip" style="margin:0;font-size:.74rem;" title="${escapeHtml(ow.name)}">👤 ${escapeHtml(ow.initials)}</span>` : ''}
                            <button type="button" class="btn-icon-subtle ctodo-del-btn" data-tid="${escapeHtml(td.id)}" title="Fjern punkt">×</button>
                          </div>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              `
                  : ''
              }
              <form id="course-todo-add-form" class="inline-form">
                <input type="date" name="date" title="Dato / deadline (valgfri)" style="width:142px;" />
                <input type="text" name="title" placeholder="Ny opgave på faget (fx Bestil madpakker, Book bus, Tjek veste)..." required style="flex:1.6;min-width:210px;" />
                <select name="owner" title="Ansvarlig lærer" style="max-width:210px;">
                  ${assignableTeachers.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === (store.currentUser?.id || offering.teachers?.[0]) ? 'selected' : ''}>👤 ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                </select>
                <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
              </form>
            </div>
          </details>
        `;
      })()}

      <!-- 3. LEKTIONSPLAN: STRØMLINET VÆRKTØJSLINJE + AUDIT-TRAIL + DATO-SLOTS & SIDEORDNET HØJRE KOLONNE -->
      <section class="card course-section course-lessons-section" id="course-lessons-section">
        ${(() => {
          const lesAt = offering.lessonsUpdatedAt || offering.updatedAt;
          const lesAuthor = formatUserDisplay(
            offering.lessonsUpdatedBy || offering.updatedBy,
            offering.lessonsUpdatedByName || offering.updatedByName,
            offering.lessonsUpdatedByInitials || offering.updatedByInitials,
            tMap
          );
          const latestRev = (offering.revisions || [])[0] || null;
          const revAuthor = latestRev
            ? formatUserDisplay(latestRev.user, latestRev.userName, latestRev.userInitials, tMap)
            : '';
          return `
            <div class="les-section-top les-section-top-flex">
              <div style="min-width:0;flex:1;">
                <h2 style="margin:0;">Lektionsplan (${filledSlotCount}/${nonCancelledLessons.length} med emne · ${weekSet.size} uger${cancelledLessonsCount ? ` · ${cancelledLessonsCount} aflyst` : ''})</h2>
                <div class="les-audit-trail" id="lesson-audit-trail">
                  <span>✍️ Sidst ændret: <strong id="les-audit-who">${escapeHtml(lesAuthor)}</strong> (<span id="les-audit-when">${new Date(lesAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>)</span>
                  ${
                    latestRev
                      ? `
                    <span class="audit-sep">·</span>
                    <button type="button" class="btn-link-inline btn-open-history" title="Klik for at se alle gemte backups og versioner">
                      🕒 Seneste backup: ${new Date(latestRev.timestamp).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} af ${escapeHtml(revAuthor)}
                    </button>
                  `
                      : ''
                  }
                </div>
              </div>
              <div class="les-mode-controls">
                ${
                  focusLessonInfo
                    ? `
                  <button type="button" class="btn btn-sm btn-outline" id="btn-jump-focus-lesson" data-target-lid="${escapeHtml(focusLessonInfo.lessonId)}" title="Rul direkte til ${focusLessonInfo.kind === 'today' ? 'dagens lektion' : 'næste kommende gang'}">
                    ${focusLessonInfo.kind === 'today' ? '📍 I dag' : `📍 Næste (${escapeHtml(formatDanishDate(focusLessonInfo.date))})`}
                  </button>
                `
                    : ''
                }
                <div class="seg-group les-mode-seg" role="group" aria-label="Visningstilstand for lektionsplanen">
                  <button type="button" class="seg-btn ${isReadMode ? 'active' : ''}" data-les-mode="read" title="Rolig læsevisning uden tastatur og planlægningsstøj">📖 Læs</button>
                  <button type="button" class="seg-btn ${!isReadMode ? 'active' : ''}" data-les-mode="edit" title="Fuld redigeringstilstand med alle værktøjer">✏️ Redigér</button>
                </div>
              </div>
            </div>

            ${
              isReadMode && activeLessons.length > 0
                ? `
              <div class="les-read-filter-bar">
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'upcoming' ? 'active' : ''}" data-lookup-filter="upcoming">
                  Kommende (${activeLessons.filter((l) => !l.date || l.date >= todayIso).length})
                </button>
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'all' ? 'active' : ''}" data-lookup-filter="all">
                  Alle gange (${activeLessons.length})
                </button>
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'filled' ? 'active' : ''}" data-lookup-filter="filled">
                  Kun med indhold (${filledSlotCount})
                </button>
              </div>
            `
                : ''
            }

            <div class="lesson-main-toolbar ${isReadMode ? 'is-hidden-in-read-mode' : ''}">
              <div class="lmt-left">
                ${
                  activeLessons.length === 0
                    ? `
                  <button type="button" class="btn btn-primary btn-sm" id="btn-autogen-lessons">⚡ Auto-generér datoer</button>
                `
                    : ''
                }
                <button type="button" class="btn btn-sm ${activeSideTab === 'bench' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp bench-drop-zone" data-sp-tab="bench" title="Åbn Bænken sideordnet til højre (eller træk et emne herop)">
                  🪑 Bænken (${benchedLessons.length})
                </button>
                ${
                  refLessons.length > 0
                    ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'archive' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp" data-sp-tab="archive" title="Åbn sidste års plan sideordnet til højre og træk emner over">
                    📖 Sidste års plan (${refLessons.length})
                  </button>
                `
                    : ''
                }
                ${
                  openTargetChk.length > 0 || activeSideTab === 'checklist'
                    ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'checklist' ? 'btn-primary' : 'btn-outline sp-has-alert'} btn-toggle-sp" data-sp-tab="checklist" title="Åbn tjeklistepunkter målrettet ${escapeHtml(offering.title)}">
                    👌 Tjekliste (${openTargetChk.length})
                  </button>
                `
                    : ''
                }
              </div>

              <div class="lmt-right">
                ${
                  activeLessons.length > 0
                    ? `
                  <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-fold-all" title="Skift mellem kompakt 1-linjes overblik og åbne kort">
                    ${filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
                  </button>
                `
                    : ''
                }
                <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" title="Udskriv lektionsplanen (A4)">
                  🖨 Udskriv
                </button>

                <div class="more-menu-wrap" id="les-more-wrap">
                  <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-lesson-more-menu" title="Gemte versioner, Lås version, Tabel/Excel & Dato-opdatering">⋯</button>
                  <div class="more-menu-dropdown is-right hidden" id="lesson-more-dropdown">
                    <button type="button" class="more-menu-item btn-quick-checkpoint-trigger" id="btn-quick-checkpoint">
                      <span>📌 Gem låst version nu...</span>
                      <small>Opretter et navngivet gendannelsespunkt</small>
                    </button>
                    <button type="button" class="more-menu-item btn-open-history">
                      <span>🕒 Gemte versioner (<span id="les-rev-count">${(offering.revisions || []).length}</span>)</span>
                      <small>Se ændringsspor eller gendan en tidligere version</small>
                    </button>
                    <button type="button" class="more-menu-item" id="btn-open-table-io">
                      <span>📋 Tabel — Kopiér / Paste (Excel)</span>
                      <small>Eksportér eller indsæt redigeret tabel</small>
                    </button>
                    <div class="more-menu-sep"></div>
                    ${
                      activeLessons.length > 0
                        ? `
                      <button type="button" class="more-menu-item" id="btn-autogen-lessons">
                        <span>⚡ Tilføj manglende datoer fra skema</span>
                        <small>Tilføjer nye datoer uden at røre eksisterende</small>
                      </button>
                      <button type="button" class="more-menu-item" id="btn-refresh-empty-dates-top">
                        <span>↻ Ryd & opdatér tomme datoer</span>
                        <small>Genberegner tomme datoer (bevarer alt indhold)</small>
                      </button>
                    `
                        : ''
                    }
                    <label class="more-menu-check">
                      <input type="checkbox" id="chk-show-special-weeks" ${filterState.showSpecialInLessons ? 'checked' : ''} />
                      <span>Vis specialuger i tidslinjen</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            ${
              weightedUbak.activeCount > 0
                ? (
                    () => {
                      const wOk = weightedUbak.weightedUbakPct >= grp.minUbak;
                      const fmtDa = (v) =>
                        Number(v || 0)
                          .toFixed(1)
                          .replace('.', ',');
                      const showFilledSplit =
                        weightedUbak.filledCount > 0 && weightedUbak.filledCount < weightedUbak.activeCount;
                      return `
                <div class="les-weighted-ubak-bar" id="lesson-weighted-ubak-bar" data-min-ubak="${grp.minUbak}" data-default-ubak="${Number(offering.ubakPct || 0)}">
                  <div class="lwu-main">
                    <span class="lwu-label">📊 Vægtet UBAK (hele lektionsplanen):</span>
                    <strong class="lwu-pct" id="lwu-all-pct">${fmtDa(weightedUbak.weightedUbakPct)}%</strong>
                    <span class="badge ${wOk ? 'badge-ok' : 'badge-bad'}" id="lwu-min-badge">${wOk ? `✓ ≥ min. ${grp.minUbak}%` : `⚠ Under min. ${grp.minUbak}%`}</span>
                    <span class="lwu-hours" id="lwu-all-hours">${fmtDa(weightedUbak.ubakHours)} af ${fmtDa(weightedUbak.totalHours)} t. (${weightedUbak.activeCount} aktive gange)</span>
                    <span class="lwu-filled ${showFilledSplit ? '' : 'hidden'}" id="lwu-filled-split">
                      · Udfyldte (${weightedUbak.filledCount}): <strong>${fmtDa(weightedUbak.filledWeightedUbakPct)}%</strong> (${fmtDa(weightedUbak.filledUbakHours)}/${fmtDa(weightedUbak.filledTotalHours)} t.)
                    </span>
                  </div>
                  <div class="lwu-actions">
                    ${
                      offering.useLessonAvgUbak
                        ? `
                      <span class="badge badge-info" title="Fagets officielle UBAK-% følger automatisk lektionsplanens vægtede snit">✓ Bruges som fagets UBAK</span>
                    `
                        : `
                      <button type="button" class="btn btn-sm btn-outline" id="btn-apply-weighted-ubak" title="Sæt faget til automatisk at bruge den vægtede UBAK-% fra lektionsplanen">
                        Brug som fagets UBAK
                      </button>
                    `
                    }
                  </div>
                </div>
              `;
                    }
                  )()
                : ''
            }
          `;
        })()}

        ${(() => {
          const pStart = periodObj ? Number(periodObj.startWeek) : 1;
          const pEnd = periodObj ? Number(periodObj.endWeek) : 25;

          let runningActiveIdx = 0;
          const activeNumById = new Map();
          for (const les of activeLessons) {
            const al = lessonAlerts.get(les.id);
            if (!isLessonEffectivelyCancelled(les, al)) {
              activeNumById.set(les.id, ++runningActiveIdx);
            }
          }
          /** @type {Array<any>} */
          const timeline = displayedActiveLessons.map((les) => ({
            kind: 'lesson',
            idx: activeNumById.get(les.id) || null,
            wk: getIsoWeekNumber(les.date) || 99,
            sortKey: `${String(getIsoWeekNumber(les.date) || 99).padStart(2, '0')}-${les.date || '9999'}-${les.time || ''}`,
            les
          }));

          unplannedEvents.forEach((ev) => {
            timeline.push({
              kind: 'schedule_note',
              wk: ev.wk,
              sortKey: `${String(ev.wk).padStart(2, '0')}-${ev.date}-${ev.time}`,
              ev
            });
          });

          const todayWkForBanner = getIsoWeekNumber(todayIso) || 1;
          if (filterState.showSpecialInLessons && activeLookupFilter !== 'filled') {
            (sem.weeks || [])
              .filter((w) => {
                if (w.week < pStart || w.week > pEnd) return false;
                if (
                  activeLookupFilter === 'upcoming' &&
                  hiddenPastLessonsCount > 0 &&
                  w.week < todayWkForBanner
                )
                  return false;
                return w.kind === 'rejseuge' || w.kind === 'temauge' || w.kind === 'special';
              })
              .forEach((w) => {
                timeline.push({
                  kind: 'special_banner',
                  wk: w.week,
                  sortKey: `${String(w.week).padStart(2, '0')}-0000`,
                  weekObj: w
                });
              });
          }

          timeline.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
          const activeBookName = songbookService.getActiveBook().name || 'HSB';

          const sidePanelHtml = renderCourseSidePanelHtml({
            activeSideTab,
            offering,
            benchedLessons,
            nonCancelledLessons,
            refSources,
            activeRefSource,
            refLessons,
            openTargetChk,
            isLessonSlotEmpty
          });
          if (timeline.length === 0 && !activeSideTab) {
            return `<div class="empty-box empty-lesson-dropzone">Ingen undervisningsdatoer i planen endnu. Klik <strong>⚡ Auto-generér datoer</strong> øverst${refLessons.length > 0 ? ` eller åbn <strong>📖 Sidste års plan (${refLessons.length})</strong>` : ''}.</div>`;
          }

          return `<div class="lessons-with-sidepanel ${activeSideTab ? 'has-sidepanel' : ''}">
            <div class="lesson-cards-stack">
              ${
                hiddenPastLessonsCount > 0
                  ? `
                <button type="button" class="les-show-past-btn" id="btn-show-past-lessons">
                  ↑ Vis ${hiddenPastLessonsCount} tidligere ${hiddenPastLessonsCount === 1 ? 'gang' : 'gange'}
                </button>
              `
                  : ''
              }
              ${
                timeline.length === 0
                  ? `
                <div class="empty-box empty-lesson-dropzone">
                  <div style="margin-bottom:.55rem;">Ingen undervisningsdatoer genereret endnu for dette fag.</div>
                  <div class="small muted">Klik <strong>⚡ Auto-generér datoer</strong> øverst — eller <strong>træk et kort direkte herind fra højre kolonne</strong>, så oprettes årets datoer automatisk!</div>
                </div>
              `
                  : timeline
                      .map((entry) => {
                        if (entry.kind === 'special_banner') {
                          const w = entry.weekObj;
                          const isRejse = w.kind === 'rejseuge';
                          return `
                    <div class="special-week-banner ${isRejse ? 'is-rejse' : 'is-tema'}">
                      <div class="swb-wk">Uge ${w.week}</div>
                      <div class="swb-body">
                        <strong>${isRejse ? '✈️' : '🎭'} ${escapeHtml(w.title)}</strong>
                        ${w.notes ? `<span class="small muted"> — ${escapeHtml(w.notes)}</span>` : ''}
                      </div>
                    </div>
                  `;
                        }

                        if (entry.kind === 'schedule_note') {
                          const ev = entry.ev;
                          const isMoved = ev.kind === 'moved_slot';
                          return `
                    <div class="schedule-note-banner ${isMoved ? 'is-moved' : 'is-displaced'}">
                      <div class="swb-wk">U${ev.wk} · ${formatDanishDate(ev.date)}</div>
                      <div class="swb-body">
                        <strong>${isMoved ? '🔀' : '🚫'} ${escapeHtml(ev.title)}</strong>
                        ${ev.detail ? `<span class="small muted"> (${escapeHtml(ev.detail)})</span>` : ''}
                      </div>
                    </div>
                  `;
                        }

                        const les = entry.les;
                        const wkNum = getIsoWeekNumber(les.date);
                        const alert = lessonAlerts.get(les.id);
                        const isManualCancel = Boolean(les.cancelled);
                        const isAutoCancel = alert?.type === 'auto_cancelled' && !les.ignoreAutoCancel;
                        const isCancelled = isManualCancel || isAutoCancel;
                        const isMoved = !isCancelled && alert?.type === 'moved';
                        const isEmpty = isLessonSlotEmpty(les);
                        const collapsed = isCardCollapsed(les.id, isCancelled);
                        const songItems = parseSongsList(les.songs);
                        const lesLinks = normalizeLessonLinks(les.links);
                        const agendaList = Array.isArray(les.agendaItems) ? les.agendaItems : [];
                        const isMeetingCourse = /fællesmøde|teammøde/i.test(offering.title || '');
                        const linkedChk = (sem.checklist || []).find(
                          (c) =>
                            !c.archived &&
                            c.done &&
                            c.linkedPlacement?.kind === 'lesson' &&
                            c.linkedPlacement?.lessonId === les.id
                        );

                        const cancelDisplayReason = isAutoCancel
                          ? alert.text
                          : les.cancelReason
                            ? `Aflyst: ${les.cancelReason}`
                            : 'Aflyst manuelt';

                        const stKey = les.status || 'ide';
                        const st = STATUS_META[stKey] || STATUS_META.ide;
                        const activeList = Array.isArray(les.teachers)
                          ? les.teachers
                          : les.teacher
                            ? [les.teacher]
                            : [];
                        const courseTeachers = (offering.teachers || [])
                          .map((e) => store.state.teachers.find((t) => t.id === e))
                          .filter(Boolean);
                        const extraInits = activeList
                          .filter((v) => !courseTeachers.some((ct) => ct.id === v || ct.initials === v))
                          .map((v) => tMap.get(v)?.initials || v)
                          .join(', ');
                        const compactInits =
                          activeList.map((v) => tMap.get(v)?.initials || v).join('+') || '—';

                        const isTodayLesson = Boolean(les.date && les.date === todayIso && !isCancelled);
                        const isNextLesson = Boolean(
                          !isTodayLesson &&
                            focusLessonInfo &&
                            focusLessonInfo.kind === 'next' &&
                            focusLessonInfo.lessonId === les.id
                        );

                        if (isReadMode) {
                          return `
                    <article class="lcard-read-card ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isTodayLesson ? 'is-today-lesson' : isNextLesson ? 'is-next-lesson' : ''}"
                             data-lid="${escapeHtml(les.id)}"
                             data-wk="${wkNum || ''}">
                      <div class="lrc-head">
                        <div class="lrc-when">
                          <span class="lrc-wk">U${wkNum || '—'}</span>
                          <strong class="lrc-date ${isCancelled ? 'is-struck' : ''}">${escapeHtml(formatDanishDate(les.date))}</strong>
                          ${les.time ? `<span class="lrc-time ${isCancelled ? 'is-struck' : ''}">${escapeHtml(les.time)}</span>` : ''}
                          ${isTodayLesson ? '<span class="badge badge-info">I DAG</span>' : isNextLesson ? '<span class="badge badge-ok">NÆSTE</span>' : ''}
                          ${isMoved ? '<span class="badge badge-info">🔀 Flyttet</span>' : ''}
                        </div>
                        <div class="lrc-meta">
                          ${compactInits !== '—' ? `<span class="chip" style="margin:0;font-size:.73rem;">${escapeHtml(compactInits)}</span>` : ''}
                          ${!isCancelled ? `<span class="badge badge-neutral">${les.ubakPct ?? offering.ubakPct}% UBAK</span>` : '<span class="badge badge-bad">🚫 Aflyst</span>'}
                        </div>
                      </div>

                      ${
                        isCancelled
                          ? `
                        <div class="lrc-cancel-txt">${escapeHtml(cancelDisplayReason)}${!isEmpty && les.title ? ` · (${escapeHtml(les.title)})` : ''}</div>
                      `
                          : `
                        <div class="lrc-title ${isEmpty ? 'is-empty' : ''}">
                          ${
                            isEmpty
                              ? 'Intet emne planlagt endnu'
                              : escapeHtml(
                                  les.title ||
                                    (agendaList.length > 0
                                      ? 'Dagsorden / orienteringer'
                                      : '(Uden overskrift)')
                                )
                          }
                        </div>

                        ${
                          (les.content || '').trim()
                            ? `
                          <div class="lrc-content">${escapeHtml(les.content)}</div>
                        `
                            : ''
                        }

                        ${
                          agendaList.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="plc-sub-label">📢 Dagsorden & orienteringer</div>
                            <ul class="plc-agenda-list">
                              ${agendaList.map((ag) => `<li>${escapeHtml(ag.title)}</li>`).join('')}
                            </ul>
                          </div>
                        `
                            : ''
                        }

                        ${
                          lesLinks.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="les-links-chips">
                              ${lesLinks
                                .map(
                                  (lnk) => `
                                <span class="les-link-chip">
                                  <a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="les-link-a">🔗 ${escapeHtml(lnk.label)} ↗</a>
                                </span>
                              `
                                )
                                .join('')}
                            </div>
                          </div>
                        `
                            : ''
                        }

                        ${
                          songItems.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="msong-chips">
                              ${songItems.map((s) => `<span class="msong-chip">🎵 ${escapeHtml(s)}</span>`).join('')}
                            </div>
                          </div>
                        `
                            : ''
                        }

                        <div class="lrc-foot">
                          ${les.leadUpSource ? `<span class="small muted">${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</span>` : `<span class="small muted">#${entry.idx}</span>`}
                          <button type="button" class="btn-link-inline btn-read-quick-edit" data-edit-lid="${escapeHtml(les.id)}">✏️ Ret denne gang</button>
                        </div>
                      `
                      }
                    </article>
                  `;
                        }

                        return `
                  <div class="lcard3 lesson-row ${collapsed ? 'is-collapsed' : ''} ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isMoved ? 'has-moved' : ''} ${isTodayLesson ? 'is-today-lesson' : isNextLesson ? 'is-next-lesson' : ''} ${!isCancelled ? 'lesson-drop-target' : ''}"
                       data-lid="${escapeHtml(les.id)}"
                       data-wk="${wkNum || ''}">
                    <!-- KOMPAKT 1-LINJES BAR -->
                    <div class="lcard3-summary-bar" data-toggle-lid="${escapeHtml(les.id)}" title="Klik for at folde dagen ud (eller slip et trukket emne her)">
                      ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                      <span class="lcard3-chevron">▸</span>
                      <span class="lcard2-wk sum-wk">${wkNum ? `U${wkNum}` : '—'}</span>
                      <span class="lcard2-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                      <span class="sum-dt ${isCancelled ? 'is-struck' : ''}">${escapeHtml(formatDanishDate(les.date))} · ${escapeHtml(les.time || '')}</span>
                      <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                      ${
                        isCancelled
                          ? `
                        <span class="badge badge-bad">🚫 AFLYST</span>
                        <span class="sum-title is-cancelled-txt">
                          ${escapeHtml(cancelDisplayReason)}${!isEmpty && les.title ? ` — (Emne på dagen: ${escapeHtml(les.title)})` : ''}
                        </span>
                      `
                          : `
                        <span class="sum-title ${isEmpty ? 'is-empty' : ''}">
                          ${
                            isEmpty
                              ? '— Tom undervisningsgang (skriv eller træk emne herind) —'
                              : les.title
                                ? escapeHtml(les.title)
                                : agendaList.length > 0
                                  ? `📢 Dagsorden: ${escapeHtml(agendaList.map((a) => a.title).join(' · '))}`
                                  : '(Uden overskrift)'
                          }
                        </span>
                        ${agendaList.length > 0 && les.title ? `<span class="badge badge-info" title="${escapeHtml(agendaList.map((a) => a.title).join(' · '))}">📢 +${agendaList.length} pkt.</span>` : ''}
                        ${isMoved ? `<span class="badge badge-info">🔀 Flyttet</span>` : ''}
                        ${les.leadUpSource ? `<span class="badge" style="background:#ede9fe;color:#5b21b6;" title="Leder op til ${escapeHtml(les.leadUpSource.label)}">${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</span>` : linkedChk ? `<span class="badge badge-ok" title="Opfylder punkt på Kalendertjeklisten">👌 Tjekliste ✓</span>` : ''}
                        <span class="badge sum-links-badge ${lesLinks.length > 0 ? '' : 'hidden'}" style="background:#e0f2fe;color:#0369a1;" title="Tilknyttede links til timen">🔗 ${lesLinks.length}</span>
                        ${songItems.length > 0 ? `<span class="badge" style="background:#fef9c3;color:#854d0e;">🎵 ${songItems.length}</span>` : ''}
                        ${
                          !isEmpty
                            ? `
                          <span class="status-pill ${st.cls} sum-status">${st.label}</span>
                        `
                            : ''
                        }
                        <span class="badge badge-neutral sum-ubak">${les.ubakPct ?? offering.ubakPct}% UBAK</span>
                      `
                      }
                    </div>

                    <!-- ENKEL, ROLIG 1-SPALTET DAGSPLAN (Nul visuel støj — indstillinger åbnes kun ved klik på dato/⚙️) -->
                    <div class="lcard3-expanded daycard-simple">
                      <div class="daycard-head">
                        <div class="daycard-head-left">
                          ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                          <button type="button" class="lcard3-fold-btn" data-toggle-lid="${escapeHtml(les.id)}" title="Fold sammen til 1 linje">▾</button>
                          <span class="lcard2-wk les-wk-badge">${wkNum ? `U${wkNum}` : '—'}</span>
                          <button type="button" class="daycard-dt-pill btn-toggle-daycard-meta ${isCancelled ? 'is-struck' : ''}" title="Klik for at rette dato, tidspunkt, lærer eller UBAK">
                            <strong class="daycard-dt-txt">${escapeHtml(formatDanishDate(les.date))}</strong>
                            <span class="daycard-time-txt">${escapeHtml(les.time || '')}</span>
                          </button>
                          <span class="daycard-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                          <button type="button" class="chip daycard-inits-pill btn-toggle-daycard-meta" title="Underviser på timen (klik for at ændre)">${escapeHtml(compactInits)}</button>
                          <span class="daycard-ubak-wrap ${isCancelled ? 'hidden' : ''}">
                            <button type="button" class="badge badge-neutral daycard-ubak-pill" title="Klik for at rette UBAK-% for denne lektion">${les.ubakPct ?? offering.ubakPct}% UBAK</button>
                            <label class="lcard3-ubak-inline daycard-ubak-editor hidden" title="UBAK-% for denne undervisningsgang (tryk Enter for at gemme)">
                              <span>UBAK</span>
                              <input type="number" class="les-ubak" min="0" max="100" value="${les.ubakPct ?? offering.ubakPct}" />
                              <span>%</span>
                            </label>
                          </span>
                          ${isMoved ? `<span class="badge badge-info" title="${escapeHtml(alert.text)}">🔀 Flyttet</span>` : ''}
                          ${
                            les.leadUpSource
                              ? `
                            <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;font-size:.72rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(les.leadUpSource.kind)}" data-lid="${escapeHtml(les.leadUpSource.id)}" data-lgrp="${escapeHtml(les.leadUpSource.group || '')}" title="Åbn ${escapeHtml(les.leadUpSource.label)}">
                              ${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                            </button>
                          `
                              : linkedChk
                                ? `<span class="badge badge-ok" title="Koblet til Kalendertjeklisten">👌 Tjekliste ✓</span>`
                                : ''
                          }
                        </div>

                        <div class="daycard-head-right">
                          ${
                            !isCancelled
                              ? `
                            <div class="daycard-hover-tools">
                              <button type="button" class="daycard-tool-btn btn-toggle-les-links ${lesLinks.length > 0 ? 'has-links' : ''}" data-lid="${escapeHtml(les.id)}" title="Links til timen">🔗${lesLinks.length > 0 ? ` ${lesLinks.length}` : ''}</button>
                              ${
                                !isEmpty
                                  ? `
                                <button type="button" class="daycard-tool-btn btn-lesson-to-story" data-lid="${escapeHtml(les.id)}" title="Opret praksisfortælling ud fra denne lektion (med din forfatter-signatur og dato)">📖</button>
                                <button type="button" class="daycard-tool-btn btn-move-lesson" data-lid="${escapeHtml(les.id)}" title="Flyt, byt eller skub emnet til en anden dato">⇄</button>
                                <button type="button" class="daycard-tool-btn btn-bench-lesson" data-lid="${escapeHtml(les.id)}" title="Læg emnet på bænken">🪑</button>
                              `
                                  : ''
                              }
                              <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Dato, tid, UBAK, vikar & aflysning">⚙️</button>
                            </div>
                            ${
                              !isEmpty || offering.group === 'faelles'
                                ? `
                              <button type="button" class="status-pill ${st.cls} btn-cycle-status" data-lid="${escapeHtml(les.id)}" title="Klik for at skifte status (Idé / Forespurgt / Bekræftet)">${st.label}</button>
                            `
                                : ''
                            }
                          `
                              : `
                            <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Indstillinger for dagen">⚙️</button>
                          `
                          }
                        </div>
                      </div>

                      <!-- SAMMENFOLDET DETALJE-SKUF (Dato, Tid, Lærer, UBAK-%, Aflys & Slet — vises kun ved klik på dato/⚙️) -->
                      <div class="daycard-meta-drawer hidden">
                        <div class="lcard3-dt-inline ${isCancelled ? 'is-struck-inputs' : ''}">
                          <span class="weekday-pill les-weekday-pill">${escapeHtml(getDanishWeekdayShort(les.date))}</span>
                          <input type="date" class="les-date" value="${escapeHtml(les.date)}" />
                          <input type="text" class="les-time" value="${escapeHtml(les.time)}" placeholder="10:20-11:50" />
                        </div>

                        <div class="init-picker" data-lid="${escapeHtml(les.id)}">
                          ${courseTeachers
                            .map((t) => {
                              const on = activeList.includes(t.id) || activeList.includes(t.initials);
                              return `<button type="button" class="init-chip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                            })
                            .join('')}
                          <button type="button" class="init-plus-btn ${extraInits ? 'hidden' : ''}" title="Tilføj ekstra initialer / vikar">+</button>
                          <input type="text" class="les-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="EL, SB" title="Ekstra initialer" />
                        </div>



                        <div style="display:flex;align-items:center;gap:.35rem;margin-left:auto;">
                          ${
                            isAutoCancel
                              ? `
                            <span class="cancel-toggle-btn is-auto-cancelled" title="${escapeHtml(alert.text)}">🚫 Skema-aflyst</span>
                            <button type="button" class="btn-link-tiny btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">
                              ${les.ignoreAutoCancel ? '↺ Følg skema' : '✓ Gennemfør alligevel'}
                            </button>
                          `
                              : `
                            <button type="button" class="cancel-toggle-btn ${isManualCancel ? 'is-active' : ''} btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">
                              ${isManualCancel ? '🚫 Aflyst ↺' : '🚫 Aflys dag'}
                            </button>
                          `
                          }
                          <button type="button" class="btn-icon-subtle btn-del-lesson" title="Fjern selve datoen fra listen">🗑 Fjern</button>
                        </div>
                      </div>

                      <div class="daycard-body">
                        ${
                          isCancelled
                            ? `
                          <div class="cancelled-day-banner">
                            <div class="cdb-top">
                              <span>🚫 <strong>${isAutoCancel ? escapeHtml(alert.text) : 'Undervisningsdagen er markeret som aflyst'}</strong></span>
                              <div class="cdb-rescue">
                                ${!isAutoCancel ? `<button type="button" class="btn btn-sm btn-outline btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">↺ Genaktivér dag</button>` : `<button type="button" class="btn btn-sm btn-outline btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">✓ Gennemfør alligevel</button>`}
                                ${
                                  !isEmpty
                                    ? `
                                  <button type="button" class="btn btn-sm btn-outline btn-bench-lesson" data-lid="${escapeHtml(les.id)}">🪑 Til bænken</button>
                                  <button type="button" class="btn btn-sm btn-outline btn-push-from-cancelled" data-lid="${escapeHtml(les.id)}">⤵ Skub til næste dato</button>
                                `
                                    : ''
                                }
                              </div>
                            </div>
                            ${
                              isManualCancel
                                ? `
                              <input type="text" class="les-cancel-reason full-w" value="${escapeHtml(les.cancelReason || '')}" placeholder="Kort årsag til aflysning (valgfrit)..." />
                            `
                                : ''
                            }
                          </div>
                        `
                            : ''
                        }

                        ${
                          !isCancelled
                            ? `
                          <input type="text" class="les-title daycard-title-inp" value="${escapeHtml(les.title)}" placeholder="${isEmpty ? 'Skriv dagens emne her (eller træk ind fra højre)...' : 'Emne / overskrift...'}" />
                        `
                            : `<input type="hidden" class="les-title" value="${escapeHtml(les.title)}" />`
                        }

                        ${
                          !isCancelled && (agendaList.length > 0 || isMeetingCourse)
                            ? `
                          <div class="les-agenda-box">
                            <div class="les-agenda-head">
                              <span class="small" style="font-weight:700;color:#1e40af;">📢 Dagsordens- & orienteringspunkter (${agendaList.length})</span>
                              <button type="button" class="btn-link-tiny btn-add-agenda-item" data-lid="${escapeHtml(les.id)}">+ Tilføj punkt</button>
                            </div>
                            ${
                              agendaList.length > 0
                                ? `
                              <div class="les-agenda-items">
                                ${agendaList
                                  .map(
                                    (ag) => `
                                  <div class="les-agenda-pill">
                                    <span>• <strong>${escapeHtml(ag.title)}</strong></span>
                                    ${
                                      ag.source
                                        ? `
                                      <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;padding:1px 6px;font-size:.7rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(ag.source.kind)}" data-lid="${escapeHtml(ag.source.id)}" data-lgrp="${escapeHtml(ag.source.group || '')}">
                                        ${escapeHtml(ag.source.icon || '🔗')} ${escapeHtml(ag.source.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                                      </button>
                                    `
                                        : ''
                                    }
                                    <button type="button" class="les-link-remove btn-del-agenda-item" data-lid="${escapeHtml(les.id)}" data-agid="${escapeHtml(ag.id)}" title="Fjern punkt fra dagsorden">×</button>
                                  </div>
                                `
                                  )
                                  .join('')}
                              </div>
                            `
                                : `<div class="small muted">Ingen orienteringspunkter sat på denne dato endnu.</div>`
                            }
                          </div>
                        `
                            : ''
                        }

                        ${
                          !isCancelled
                            ? `
                          <textarea class="les-content full-w daycard-desc-inp" rows="${(les.content || '').trim() ? 2 : 1}" placeholder="Kort beskrivelse, noter eller UBAK-vinkel (valgfrit)...">${escapeHtml(les.content || '')}</textarea>
                        `
                            : `<textarea class="les-content hidden">${escapeHtml(les.content || '')}</textarea>`
                        }

                        ${
                          !isCancelled
                            ? `
                          <div class="les-links-box ${lesLinks.length > 0 ? '' : 'hidden'}" data-links-box="${escapeHtml(les.id)}">
                            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
                            <div class="les-links-chips">${renderLessonLinksChipsHtml(lesLinks)}</div>
                            <div class="les-link-adder hidden">
                              <input type="url" class="les-link-url-inp" placeholder="Indsæt URL (fx https://youtube.com/... eller Google Slides)..." />
                              <input type="text" class="les-link-lbl-inp" placeholder="Kort tekst (valgfrit)" />
                              <button type="button" class="btn btn-sm btn-primary btn-add-les-link">Tilføj</button>
                              <button type="button" class="btn btn-sm btn-outline btn-cancel-les-link">✕</button>
                            </div>
                          </div>
                        `
                            : ''
                        }

                        ${
                          showSongs && !isCancelled
                            ? renderMultiSongPickerHtml({
                                pickerId: `msong-${les.id}`,
                                songsString: les.songs || '',
                                editionLabel: activeBookName
                              })
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
                      })
                      .join('')
              }
            </div>
            ${sidePanelHtml}
          </div>`;
        })()}

        <div class="${isReadMode ? 'is-hidden-in-read-mode' : ''}" style="margin-top:.85rem;display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;">
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-lesson">+ Tilføj dato-gang</button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-bench">+ Ny idé på bænken 🪑</button>
            ${activeLessons.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="btn-refresh-empty-dates" title="Genberegner tomme datoer ud fra skemaet (bevarer alle udfyldte emner)">↻ Ryd & opdatér tomme datoer fra skema</button>` : ''}
          </div>
          ${
            activeSideTab !== 'bench'
              ? `
            <button type="button" class="btn btn-sm btn-outline btn-toggle-sp bench-drop-zone" data-sp-tab="bench">
              🪑 Åbn Bænken sideordnet (${benchedLessons.length} emner) ↗
            </button>
          `
              : ''
          }
        </div>

        ${
          showSongs
            ? `
          <details class="songlog-box" ${allSongs.length > 0 ? 'open' : ''} style="margin-top:1rem;" id="course-songlog-details">
            <summary class="small" style="font-weight:700;cursor:pointer;">🎵 Samlet sanglog for ${escapeHtml(offering.title)} (<span id="course-songlog-count">${allSongs.length}</span> sange noteret)</summary>
            <div class="chip-wrap" style="margin-top:.5rem;" id="course-songlog-chips">
              ${
                allSongs.length > 0
                  ? allSongs
                      .map(
                        (s) =>
                          `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`
                      )
                      .join('')
                  : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>'
              }
            </div>
          </details>
        `
            : ''
        }

        ${
          archivedLessons.length > 0
            ? `
          <details style="margin-top:1rem;">
            <summary class="small muted">Arkiverede datoer/emner (${archivedLessons.length}) — klik for at gendanne</summary>
            <ul class="archived-list">
              ${archivedLessons
                .map(
                  (l) => `
                <li>
                  <span>${escapeHtml(l.date || 'Bænk-emne')} — ${escapeHtml(l.title || '(Tom dato)')}</span>
                  <button class="btn btn-sm btn-outline btn-restore-lesson" data-lid="${escapeHtml(l.id)}">Gendan</button>
                </li>
              `
                )
                .join('')}
            </ul>
          </details>
        `
            : ''
        }
      </section>

      <!-- 4. OVERVEJELSER OM FAGET & UBAK -->
      <section class="card course-section course-extra-section">
        ${createRichEditorHtml('rte-ubak', 'Overvejelser om faget & Eksempler på UBAK', 'Livsoplysning, folkelig oplysning og demokratisk dannelse', offering.ubakExamples, 'Klik her for at skrive om UBAK-perspektiverne i faget...')}
      </section>

      <!-- 4B. PRAKSISFORTÆLLINGER (FLERE SELVSTÆNDIGE FORTÆLLINGER MED FORFATTER & DATO) -->
      ${(() => {
        const stories = getNormalizedPracticeStories(offering, store.state.teachers);
        const activeTeachers = [
          ...store.state.teachers.filter((t) => !t.archived && (offering.teachers || []).includes(t.id)),
          ...store.state.teachers.filter((t) => !t.archived && !(offering.teachers || []).includes(t.id))
        ];
        return `
          <section class="card course-section course-extra-section" id="practice-stories-section">
            <div class="section-head" style="margin-bottom:.75rem;">
              <div>
                <h2 style="margin:0;">📖 Praksisfortællinger (${stories.length})</h2>
                <p class="muted small" style="margin:.18rem 0 0;">Konkrete eksempler fra undervisningen hvor UBAK er i spil — hver fortælling har sit eget kort med forfatter og dato (du kan også klikke <strong>📖</strong> på en lektion i planen ovenfor).</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="btn-add-practice-story">+ Ny praksisfortælling</button>
            </div>

            ${
              stories.length === 0
                ? `
              <div class="empty-box" style="padding:1rem;">
                Ingen praksisfortællinger tilføjet endnu. Klik <strong>+ Ny praksisfortælling</strong> (eller klik <strong>📖</strong> ud for en undervisningsgang i lektionsplanen) for at tilføje et eksempel.
              </div>
            `
                : `
              <div class="pstories-stack">
                ${stories
                  .map(
                    (st, sIdx) => `
                  <div class="pstory-card" data-psid="${escapeHtml(st.id)}">
                    <div class="pstory-head">
                      <span class="badge badge-info">#${sIdx + 1}</span>
                      <input type="text" class="pstory-title-inp is-clean-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.title)}" placeholder="Overskrift på praksisfortælling (fx 'Kommunikation og udstråling på banen')..." />
                      <div class="pstory-meta-controls">
                        <select class="pstory-author-sel" data-psid="${escapeHtml(st.id)}" title="Skrevet af (underviser)">
                          <option value="">— Vælg forfatter —</option>
                          ${activeTeachers.map((t) => `<option value="${escapeHtml(t.id)}" ${st.authorId === t.id ? 'selected' : ''}>✍️ ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                        </select>
                        <input type="date" class="pstory-date-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.date || '')}" title="Dato for praksisfortællingen" />
                        <button type="button" class="btn-icon-subtle btn-del-pstory" data-psid="${escapeHtml(st.id)}" title="Fjern denne praksisfortælling">🗑</button>
                      </div>
                    </div>
                    <div class="pstory-body">
                      ${createRichEditorHtml(`rte-pstory-${st.id}`, '', '', st.content, 'Klik her for at beskrive undervisningsgangen, refleksionen og hvordan UBAK kom i spil...')}
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            }
          </section>
        `;
      })()}

      <!-- 5. INTERNE ARBEJDSNOTER & IDÉBANK (KOMMER IKKE MED I OFFICIEL PDF) -->
      <details class="card collapsible-card internal-notes-card course-extra-section">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter, øvelsesbank & huskeliste</span>
            <span class="badge badge-neutral">Kommer ikke med i officiel PDF</span>
            <span class="small muted">${offering.internalNotes ? 'Indeholder noter fra tidligere plan' : 'Private lærernoter, WOD-bank, udstyr, lokaler m.m.'}</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          <textarea id="course-internal-notes" rows="6" class="full-w" placeholder="Skriv interne arbejdsnoter, øvelsesbanker, huskesedler eller erfaringer (udelades automatisk fra officiel PDF)...">${escapeHtml(offering.internalNotes || '')}</textarea>
        </div>
      </details>
    </div>

    <!-- Flyt / Byt / Skub emne Modal -->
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

    <!-- Tabel-eksport & Paste-import modal -->
    ${renderTableIoModalHtml(offering)}

    <!-- Sikker valgboks når man trækker et nyt emne ind oven i en allerede planlagt dato -->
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

  const savePracticeStoriesList = async (
    nextStories,
    note = 'Opdaterede praksisfortællinger',
    silent = true
  ) => {
    const legacyHtml = serializePracticeStoriesToLegacyHtml(nextStories);
    await store.autoSaveOffering(
      offering.id,
      {
        practiceStories: nextStories,
        practiceStory: legacyHtml
      },
      note,
      silent
    );
  };

  // Click-to-Edit Auto-gem (Formål, Kort fagbeskrivelse, UBAK & individuelle Praksisfortællinger)
  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-purpose' || rteId === 'rte-description') {
      const curSplit = getSplitPurposeAndDescription(getFreshOffering());
      const nextPurpose = rteId === 'rte-purpose' ? htmlVal : curSplit.purpose;
      const nextDesc = rteId === 'rte-description' ? htmlVal : curSplit.description;
      store.autoSaveOffering(
        offering.id,
        { purpose: nextPurpose, description: nextDesc },
        'Auto-gemt formål/beskrivelse',
        true
      );
      return;
    }
    if (rteId === 'rte-ubak') {
      store.autoSaveOffering(offering.id, { ubakExamples: htmlVal }, 'Auto-gemt UBAK-tekst', true);
      return;
    }
    if (rteId.startsWith('rte-pstory-')) {
      const psId = rteId.replace('rte-pstory-', '');
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const nextStories = curStories.map((s) =>
        s.id === psId ? { ...s, content: htmlVal, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(nextStories, 'Auto-gemt praksisfortælling', true);
    }
  });

  // Praksisfortællinger: Tilføj ny, ret titel/forfatter/dato, slet eller løft fra lektionsplanen!
  container.querySelector('#btn-add-practice-story')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
    const curUser = store.currentUser || tMap.get(offering.teachers?.[0]);
    const todayIso = new Date().toISOString().slice(0, 10);
    const created = {
      id: `pstory-${Date.now()}`,
      title: `Praksisfortælling #${curStories.length + 1}`,
      content: '',
      authorId: curUser?.id || '',
      authorName: curUser?.name || '',
      authorInitials: curUser?.initials || '',
      date: todayIso,
      updatedAt: new Date().toISOString()
    };
    await savePracticeStoriesList([...curStories, created], 'Tilføjede ny praksisfortælling', false);
    showToast('📖 Ny praksisfortælling oprettet');
  });

  container.querySelectorAll('.pstory-title-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId ? { ...s, title: inp.value.trim() || s.title, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(next, 'Opdaterede titel på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-author-sel').forEach((sel) => {
    sel.addEventListener('change', () => {
      const psId = sel.dataset.psid;
      const chosen = tMap.get(sel.value);
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId
          ? {
              ...s,
              authorId: chosen?.id || '',
              authorName: chosen?.name || '',
              authorInitials: chosen?.initials || '',
              updatedAt: new Date().toISOString()
            }
          : s
      );
      savePracticeStoriesList(next, 'Skiftede forfatter på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-date-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId ? { ...s, date: inp.value, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(next, 'Skiftede dato på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.btn-del-pstory').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Vil du fjerne denne praksisfortælling?')) return;
      flushAllPendingSaves();
      const psId = btn.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const removedStory = curStories.find((s) => s.id === psId);
      const trash = removedStory
        ? store.recordCustomSemesterTrash(
            'practice_story',
            removedStory.title || 'Praksisfortælling',
            offering.title,
            { offeringId: offering.id, story: removedStory }
          )
        : null;
      await savePracticeStoriesList(
        curStories.filter((s) => s.id !== psId),
        'Fjernede praksisfortælling',
        false
      );
      showUndoToast(
        '🗑 Praksisfortælling flyttet til papirkurven',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  // Løft en lektion direkte ned som en ny Praksisfortælling (med lærer & lektionsdato forudfyldt!)
  container.querySelectorAll('.btn-lesson-to-story').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const les = (getFreshOffering().lessons || []).find((l) => l.id === lid);
      if (!les) return;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const lesAuthorId =
        (Array.isArray(les.teachers) && les.teachers[0]) || les.teacher || store.currentUser?.id || '';
      const authorObj = tMap.get(lesAuthorId) || store.currentUser;
      const paraHtml = (les.content || '').trim()
        ? les.content
            .split(/\n+/)
            .map((ln) => `<p>${escapeHtml(ln)}</p>`)
            .join('')
        : `<p>Konkret eksempel fra undervisningen (${escapeHtml(formatDanishDate(les.date))}).</p>`;
      const created = {
        id: `pstory-${Date.now()}`,
        title: les.title
          ? `Praksisfortælling: ${les.title}`
          : `Praksisfortælling (${formatDanishDate(les.date)})`,
        content: paraHtml,
        authorId: authorObj?.id || '',
        authorName: authorObj?.name || '',
        authorInitials: authorObj?.initials || '',
        date: les.date || new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString()
      };
      await savePracticeStoriesList(
        [...curStories, created],
        `Oprettede praksisfortælling fra lektionen "${les.title || les.date}"`,
        false
      );
      showToast('📖 Lektionen er tilføjet under Praksisfortællinger nederst på siden!');
      setTimeout(() => {
        container
          .querySelector('#practice-stories-section')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    });
  });

  // Auto-gem stamdata (inkl. intelligent lærer-multiselect)
  const metaForm = container.querySelector('#course-meta-form');
  bindTeacherMultiSelects(metaForm);
  metaForm?.addEventListener('change', () => {
    const fd = new FormData(metaForm);
    store.autoSaveOffering(
      offering.id,
      {
        title: fdStr(fd, 'title').trim(),
        group: fd.get('group'),
        periodId: fd.get('periodId'),
        scheduleBlockTitle:
          fdStr(fd, 'scheduleBlockTitle') ||
          offering.scheduleBlockTitle ||
          (fd.get('group') === 'faelles' ? fdStr(fd, 'title').trim() : ''),
        language: fd.get('language'),
        plannedHours: Number(fd.get('plannedHours') || 0),
        ubakPct: Number(fd.get('ubakPct') || 0),
        useLessonAvgUbak: fd.get('useLessonAvgUbak') === 'on',
        enableSongLog: fd.get('enableSongLog') === 'on',
        teachers: fd.getAll('teachers')
      },
      'Opdateret stamdata',
      false
    );
  });

  // Skift mellem Læsetilstand (mobil-venlig) og fuld Redigeringstilstand
  container.querySelectorAll('[data-les-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const targetMode = /** @type {HTMLElement} */ (btn).dataset.lesMode;
      filterState.lessonModePref = targetMode === 'read' ? 'read' : 'edit';
      const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
      renderCourseDetail(container, store, freshOff, groupFilterKey);
    });
  });

  // Læsetilstand-filtre (Kommende / Alle / Kun med indhold)
  container.querySelectorAll('[data-lookup-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextF = /** @type {HTMLElement} */ (btn).dataset.lookupFilter;
      if (nextF === 'upcoming' || nextF === 'all' || nextF === 'filled') {
        filterState.lessonLookupFilter = nextF;
        const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
        renderCourseDetail(container, store, freshOff, groupFilterKey);
      }
    });
  });

  container.querySelector('#btn-show-past-lessons')?.addEventListener('click', () => {
    filterState.lessonLookupFilter = 'all';
    const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
    renderCourseDetail(container, store, freshOff, groupFilterKey);
  });

  const scrollToLessonCard = (targetLid) => {
    if (!targetLid) return;
    const card = container.querySelector(`[data-lid="${CSS.escape(targetLid)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('mcal-row-flash');
      setTimeout(() => card.classList.remove('mcal-row-flash'), 1400);
    }
  };

  container.querySelector('#btn-jump-focus-lesson')?.addEventListener('click', (e) => {
    const targetLid = /** @type {HTMLElement} */ (e.currentTarget).dataset.targetLid;
    if (!targetLid) return;
    if (!container.querySelector(`[data-lid="${CSS.escape(targetLid)}"]`)) {
      filterState.lessonLookupFilter = 'all';
      filterState.focusLessonId = targetLid;
      const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
      renderCourseDetail(container, store, freshOff, groupFilterKey);
      return;
    }
    scrollToLessonCard(targetLid);
  });

  container.querySelectorAll('.btn-read-quick-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const editLid = /** @type {HTMLElement} */ (btn).dataset.editLid;
      filterState.lessonModePref = 'edit';
      filterState.lessonLookupFilter = 'all';
      filterState.focusLessonId = editLid || null;
      if (editLid) filterState.explicitCollapsedMap.set(editLid, false);
      const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
      renderCourseDetail(container, store, freshOff, groupFilterKey);
    });
  });

  if (filterState.focusLessonId) {
    const pendingLid = filterState.focusLessonId;
    filterState.focusLessonId = null;
    setTimeout(() => scrollToLessonCard(pendingLid), 70);
  }

  container.querySelector('#btn-toggle-fold-all')?.addEventListener('click', (e) => {
    filterState.allCollapsed = !filterState.allCollapsed;
    filterState.explicitCollapsedMap.clear();
    container.querySelectorAll('.lcard3').forEach((c) => {
      if (filterState.allCollapsed) {
        c.classList.add('is-collapsed');
      } else {
        c.classList.toggle('is-collapsed', c.classList.contains('is-cancelled-day'));
      }
    });
    e.currentTarget.textContent = filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle';
  });

  const bindMoreDropdown = (btnSel, dropSel, wrapSel) => {
    const btn = container.querySelector(btnSel);
    const drop = container.querySelector(dropSel);
    const wrap = container.querySelector(wrapSel);
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      drop?.classList.toggle('hidden');
    });
    drop?.querySelectorAll('.more-menu-item').forEach((item) => {
      item.addEventListener('click', () => drop.classList.add('hidden'));
    });
    document.addEventListener('click', (e) => {
      if (drop && !drop.classList.contains('hidden') && wrap && !wrap.contains(e.target)) {
        drop.classList.add('hidden');
      }
    });
  };
  bindMoreDropdown('#btn-lesson-more-menu', '#lesson-more-dropdown', '#les-more-wrap');
  bindMoreDropdown('#btn-course-top-more', '#course-top-more-dropdown', '#course-top-more-wrap');

  container.querySelectorAll('.btn-toggle-daycard-meta').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const row = btn.closest('.lesson-row');
      const drawer = row?.querySelector('.daycard-meta-drawer');
      drawer?.classList.toggle('hidden');
    });
  });

  // Klik på UBAK-procenten i toppen af en åben lektion åbner redigeringsfeltet direkte på pladsen
  container.querySelectorAll('.daycard-ubak-wrap').forEach((wrap) => {
    const pill = wrap.querySelector('.daycard-ubak-pill');
    const editor = wrap.querySelector('.daycard-ubak-editor');
    const inp = wrap.querySelector('.les-ubak');
    if (
      !(pill instanceof HTMLElement) ||
      !(editor instanceof HTMLElement) ||
      !(inp instanceof HTMLInputElement)
    )
      return;

    const openEditor = () => {
      pill.classList.add('hidden');
      editor.classList.remove('hidden');
      inp.focus();
      inp.select();
    };

    const commitUbakEdit = () => {
      const raw = inp.value.trim();
      const parsed = raw === '' ? Number(offering.ubakPct || 0) : Number(raw);
      inp.value = String(Math.max(0, Math.min(100, Number.isNaN(parsed) ? 0 : parsed)));
      const row = wrap.closest('.lesson-row');
      if (row) {
        markLessonRowDirty(row);
        syncCardSummaryDom(row);
      }
      persistLessonsSilent();
    };

    const closeEditor = (commitChange = true) => {
      if (commitChange) commitUbakEdit();
      editor.classList.add('hidden');
      pill.classList.remove('hidden');
    };

    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditor();
    });

    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeEditor(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeEditor(false);
      }
    });
    inp.addEventListener('blur', () => closeEditor(true));
  });

  container.querySelectorAll('.daycard-desc-inp').forEach((ta) => {
    ta.addEventListener('focus', () => {
      if (ta.rows < 2) ta.rows = 2;
    });
    ta.addEventListener('blur', () => {
      if (!ta.value.trim()) ta.rows = 1;
    });
  });

  container.querySelectorAll('[data-toggle-lid]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const lid = el.dataset.toggleLid;
      const card = container.querySelector(`.lcard3[data-lid="${lid}"]`);
      if (!card) return;
      const nextCollapsed = !card.classList.contains('is-collapsed');
      filterState.explicitCollapsedMap.set(lid, nextCollapsed);
      card.classList.toggle('is-collapsed', nextCollapsed);
    });
  });

  // Auto-gem lektioner + live opdatering af summary & sanglog (kun rækker markeret i dirtyLessonIds overskrives!)
  let lesTimer = null;
  let lesDirty = false;
  /** @type {Set<string>} */
  const dirtyLessonIds = new Set();
  const markLessonRowDirty = (rowEl) => {
    lesDirty = true;
    const lid = rowEl instanceof HTMLElement ? rowEl.dataset.lid : '';
    if (lid) dirtyLessonIds.add(lid);
  };
  const getFreshOffering = () => store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
  const getFlushedLessons = () => {
    flushAllPendingSaves();
    return getFreshOffering().lessons || [];
  };

  const refreshBottomSonglogDom = () => {
    const chipsBox = container.querySelector('#course-songlog-chips');
    const countSpan = container.querySelector('#course-songlog-count');
    if (!chipsBox || !countSpan) return;
    const items = [];
    container.querySelectorAll('.lesson-row:not(.is-cancelled-day)').forEach((row) => {
      const dVal = row.querySelector('.les-date')?.value || '';
      const wk = getIsoWeekNumber(dVal);
      const sVal = row.querySelector('.les-songs')?.value || '';
      parseSongsList(sVal).forEach((song) => items.push({ date: dVal, week: wk, song }));
    });
    countSpan.textContent = String(items.length);
    chipsBox.innerHTML =
      items.length > 0
        ? items
            .map(
              (s) =>
                `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`
            )
            .join('')
        : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>';
  };

  const syncCardSummaryDom = (row) => {
    const dVal = row.querySelector('.les-date')?.value || '';
    const tVal = row.querySelector('.les-time')?.value || '';
    const titleVal = row.querySelector('.les-title')?.value?.trim() || '';
    const contentVal = row.querySelector('.les-content')?.value?.trim() || '';
    const songsVal = row.querySelector('.les-songs')?.value || '';
    let linksArr = [];
    try {
      linksArr = normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]'));
    } catch {
      linksArr = [];
    }
    const ubakInpEl = row.querySelector('.les-ubak');
    const rawUbakVal = ubakInpEl instanceof HTMLInputElement ? ubakInpEl.value.trim() : '';
    const ubakVal =
      rawUbakVal !== '' && !Number.isNaN(Number(rawUbakVal))
        ? Math.max(0, Math.min(100, Number(rawUbakVal)))
        : Number(offering.ubakPct || 0);
    const wk = getIsoWeekNumber(dVal);

    row.querySelector('.les-wk-badge').textContent = wk ? `U${wk}` : '—';
    row.querySelector('.sum-wk').textContent = wk ? `U${wk}` : '—';
    row.querySelector('.les-weekday-pill').textContent = getDanishWeekdayShort(dVal);
    row.querySelector('.sum-dt').textContent = `${formatDanishDate(dVal)} · ${tVal}`;
    const dtTxtEl = row.querySelector('.daycard-dt-txt');
    const tmTxtEl = row.querySelector('.daycard-time-txt');
    if (dtTxtEl) dtTxtEl.textContent = formatDanishDate(dVal);
    if (tmTxtEl) tmTxtEl.textContent = tVal;

    if (!row.classList.contains('is-cancelled-day')) {
      const sumTitle = row.querySelector('.sum-title');
      const emptyNow =
        !titleVal && !contentVal && parseSongsList(songsVal).length === 0 && linksArr.length === 0;
      const sumLinksBadge = row.querySelector('.sum-links-badge');
      if (sumLinksBadge) {
        sumLinksBadge.textContent = `🔗 ${linksArr.length}`;
        sumLinksBadge.classList.toggle('hidden', linksArr.length === 0);
      }
      row.classList.toggle('is-empty-slot', emptyNow);
      if (sumTitle) {
        sumTitle.textContent = emptyNow
          ? '— Tom undervisningsgang (intet emne valgt endnu) —'
          : titleVal || '(Uden overskrift)';
        sumTitle.classList.toggle('is-empty', emptyNow);
      }
      const sumUbak = row.querySelector('.sum-ubak');
      if (sumUbak) sumUbak.textContent = `${ubakVal}% UBAK`;
      const dcUbak = row.querySelector('.daycard-ubak-pill');
      if (dcUbak) dcUbak.textContent = `${ubakVal}% UBAK`;
    }
    refreshWeightedUbakBarDom();
  };

  const refreshWeightedUbakBarDom = () => {
    const bar = container.querySelector('#lesson-weighted-ubak-bar');
    if (!bar) return;
    const minUbak = Number(bar.dataset.minUbak || 0);
    const defUbak = Number(bar.dataset.defaultUbak || 0);
    const liveLessons = [];
    container.querySelectorAll('.lesson-row:not(.is-cancelled-day)').forEach((r) => {
      let lLinks = [];
      try {
        lLinks = normalizeLessonLinks(JSON.parse(r.querySelector('.les-links-data')?.value || '[]'));
      } catch {
        lLinks = [];
      }
      liveLessons.push({
        id: r.dataset.lid,
        time: r.querySelector('.les-time')?.value || '',
        ubakPct: Number(r.querySelector('.les-ubak')?.value ?? defUbak),
        title: r.querySelector('.les-title')?.value || '',
        content: r.querySelector('.les-content')?.value || '',
        songs: r.querySelector('.les-songs')?.value || '',
        links: lLinks
      });
    });
    const res = calculateLessonPlanWeightedUbak(liveLessons, { defaultUbakPct: defUbak });
    const fmtDa = (v) =>
      Number(v || 0)
        .toFixed(1)
        .replace('.', ',');
    const pctEl = bar.querySelector('#lwu-all-pct');
    const badgeEl = bar.querySelector('#lwu-min-badge');
    const hrsEl = bar.querySelector('#lwu-all-hours');
    const filledEl = bar.querySelector('#lwu-filled-split');
    const ok = res.weightedUbakPct >= minUbak;
    if (pctEl) pctEl.textContent = `${fmtDa(res.weightedUbakPct)}%`;
    if (badgeEl) {
      badgeEl.textContent = ok ? `✓ ≥ min. ${minUbak}%` : `⚠ Under min. ${minUbak}%`;
      badgeEl.className = `badge ${ok ? 'badge-ok' : 'badge-bad'}`;
    }
    if (hrsEl)
      hrsEl.textContent = `${fmtDa(res.ubakHours)} af ${fmtDa(res.totalHours)} t. (${res.activeCount} aktive gange)`;
    if (filledEl) {
      const showSplit = res.filledCount > 0 && res.filledCount < res.activeCount;
      filledEl.classList.toggle('hidden', !showSplit);
      filledEl.innerHTML = `· Udfyldte (${res.filledCount}): <strong>${fmtDa(res.filledWeightedUbakPct)}%</strong> (${fmtDa(res.filledUbakHours)}/${fmtDa(res.filledTotalHours)} t.)`;
    }
  };

  container.querySelector('#btn-apply-weighted-ubak')?.addEventListener('click', () => {
    flushAllPendingSaves();
    store.autoSaveOffering(
      offering.id,
      { useLessonAvgUbak: true },
      'Aktiverede vægtet UBAK fra lektionsplanen',
      false
    );
    showToast('📊 Faget bruger nu automatisk den vægtede UBAK-% fra lektionsplanen!');
  });

  const persistLessonsSilent = () => {
    clearTimeout(lesTimer);
    lesDirty = false;
    if (!document.body.contains(container) || dirtyLessonIds.size === 0) return;
    const rows = container.querySelectorAll('.lesson-row');
    if (rows.length === 0) return;
    const touchedIds = new Set(dirtyLessonIds);
    dirtyLessonIds.clear();
    const updatedMap = new Map();
    rows.forEach((row) => {
      if (!touchedIds.has(row.dataset.lid)) return;
      const songsEl = row.querySelector('.les-songs');
      const linksEl = row.querySelector('.les-links-data');
      let parsedLinks;
      if (linksEl) {
        try {
          parsedLinks = normalizeLessonLinks(JSON.parse(linksEl.value || '[]'));
        } catch {
          parsedLinks = [];
        }
      }
      const reasonEl = row.querySelector('.les-cancel-reason');
      const selectedChips = [...row.querySelectorAll('.init-chip.is-on')].map((b) => b.dataset.val);
      const extraRaw = (row.querySelector('.les-extra-inits')?.value || '').trim();
      const extraList = extraRaw
        ? extraRaw
            .split(/[,/\s+]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])];
      updatedMap.set(row.dataset.lid, {
        date: row.querySelector('.les-date').value,
        time: row.querySelector('.les-time').value,
        teacher: mergedTeachers[0] || '',
        teachers: mergedTeachers,
        ubakPct: Math.max(
          0,
          Math.min(100, Number(row.querySelector('.les-ubak')?.value ?? offering.ubakPct ?? 0))
        ),
        title: row.querySelector('.les-title').value,
        content: row.querySelector('.les-content').value,
        ...(songsEl ? { songs: songsEl.value } : {}),
        ...(parsedLinks !== undefined ? { links: parsedLinks } : {}),
        ...(reasonEl ? { cancelReason: reasonEl.value } : {})
      });
    });
    const curOff = getFreshOffering();
    const nextLessons = (curOff.lessons || []).map((l) =>
      updatedMap.has(l.id) ? { ...l, ...updatedMap.get(l.id) } : l
    );
    store.autoSaveOffering(offering.id, { lessons: nextLessons }, 'Opdateret lektionsplan', true);
    const updatedOff = getFreshOffering();
    const whoEl = container.querySelector('#les-audit-who');
    const whenEl = container.querySelector('#les-audit-when');
    const cntEl = container.querySelector('#les-rev-count');
    if (whoEl && updatedOff.lessonsUpdatedAt) {
      whoEl.textContent = formatUserDisplay(
        updatedOff.lessonsUpdatedBy,
        updatedOff.lessonsUpdatedByName,
        updatedOff.lessonsUpdatedByInitials,
        tMap
      );
    }
    if (whenEl && updatedOff.lessonsUpdatedAt) {
      whenEl.textContent = new Date(updatedOff.lessonsUpdatedAt).toLocaleString('da-DK', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    }
    if (cntEl) {
      cntEl.textContent = String((updatedOff.revisions || []).length);
    }
  };

  registerPendingFlush(() => {
    if (lesDirty) persistLessonsSilent();
  }, 'course::lessons');

  // Multi-Sangvælger binding (tilføj så mange sange pr. begivenhed som man ønsker!)
  bindMultiSongPickers(
    container,
    () => store.getSettings().customSongs || [],
    (_newStr, _arr, pickerEl) => {
      const row = pickerEl.closest('.lesson-row');
      if (row) {
        markLessonRowDirty(row);
        syncCardSummaryDom(row);
      }
      persistLessonsSilent();
      refreshBottomSonglogDom();
    }
  );

  const updateRowLinks = (row, nextLinks) => {
    const clean = normalizeLessonLinks(nextLinks);
    const hiddenInp = row.querySelector('.les-links-data');
    const chipsDiv = row.querySelector('.les-links-chips');
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');

    if (hiddenInp) hiddenInp.value = JSON.stringify(clean);
    if (chipsDiv) chipsDiv.innerHTML = renderLessonLinksChipsHtml(clean);
    if (toggleBtn) {
      toggleBtn.innerHTML = clean.length > 0 ? `🔗 ${clean.length}` : '🔗';
      toggleBtn.classList.toggle('has-links', clean.length > 0);
    }
    if (box) {
      const adderOpen = adder && !adder.classList.contains('hidden');
      box.classList.toggle('hidden', clean.length === 0 && !adderOpen);
    }
    markLessonRowDirty(row);
    syncCardSummaryDom(row);
    persistLessonsSilent();
  };

  container.querySelectorAll('.lesson-row').forEach((row) => {
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const urlInp = row.querySelector('.les-link-url-inp');
    const lblInp = row.querySelector('.les-link-lbl-inp');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');
    if (!box || !adder || !urlInp) return;

    const readLinks = () => {
      try {
        return normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]'));
      } catch {
        return [];
      }
    };

    const openAdder = () => {
      box.classList.remove('hidden');
      adder.classList.remove('hidden');
      urlInp.focus();
    };

    const closeAdder = () => {
      adder.classList.add('hidden');
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      if (readLinks().length === 0) box.classList.add('hidden');
    };

    const commitNewLink = () => {
      let rawUrl = urlInp.value.trim();
      if (!rawUrl) return;
      if (!/^https?:\/\//i.test(rawUrl) && !/^mailto:/i.test(rawUrl)) {
        rawUrl = `https://${rawUrl}`;
      }
      const label = (lblInp?.value || '').trim() || deriveLinkLabel(rawUrl);
      const next = [...readLinks(), { url: rawUrl, label }];
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      adder.classList.add('hidden');
      updateRowLinks(row, next);
      showToast(`🔗 Link "${label}" tilføjet til timen`);
    };

    toggleBtn?.addEventListener('click', () => {
      if (adder.classList.contains('hidden')) openAdder();
      else closeAdder();
    });

    row.querySelector('.btn-add-les-link')?.addEventListener('click', commitNewLink);
    row.querySelector('.btn-cancel-les-link')?.addEventListener('click', closeAdder);
    [urlInp, lblInp].forEach((inp) => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitNewLink();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeAdder();
        }
      });
    });

    box.querySelector('.les-links-chips')?.addEventListener('click', (e) => {
      const remBtn = e.target.closest('.les-link-remove');
      if (remBtn) {
        const idx = Number(remBtn.dataset.lidx);
        const next = readLinks().filter((_, i) => i !== idx);
        updateRowLinks(row, next);
        return;
      }
      if (e.target.closest('.les-link-add-more')) {
        openAdder();
      }
    });
  });

  container.querySelectorAll('.lesson-row').forEach((row) => {
    row.querySelector('.les-date')?.addEventListener('change', () => {
      markLessonRowDirty(row);
      persistLessonsSilent();
      renderCourseDetail(
        container,
        store,
        store.getSemester().offerings.find((o) => o.id === offering.id),
        groupFilterKey
      );
    });
    row
      .querySelectorAll(
        'input:not(.les-date):not(.msong-search-inp):not(.les-songs):not(.les-links-data):not(.les-link-url-inp):not(.les-link-lbl-inp), select, textarea'
      )
      .forEach((el) => {
        el.addEventListener('input', () => {
          markLessonRowDirty(row);
          syncCardSummaryDom(row);
          clearTimeout(lesTimer);
          lesTimer = setTimeout(persistLessonsSilent, 550);
        });
        el.addEventListener('change', () => {
          markLessonRowDirty(row);
          syncCardSummaryDom(row);
          persistLessonsSilent();
        });
      });
  });

  container.querySelectorAll('.btn-toggle-cancel-day').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const curLessons = getFreshOffering().lessons || [];
      const target = curLessons.find((l) => l.id === lid);
      if (!target) return;
      const nextCancelled = !target.cancelled;
      filterState.explicitCollapsedMap.delete(lid);
      const nextLessons = curLessons.map((l) => (l.id === lid ? { ...l, cancelled: nextCancelled } : l));
      await store.upsertLessons(
        offering.id,
        nextLessons,
        nextCancelled ? `Markerede ${target.date} som aflyst` : `Genaktiverede ${target.date}`
      );
      showToast(
        nextCancelled
          ? `🚫 ${formatDanishDate(target.date)} er markeret som aflyst`
          : `✓ ${formatDanishDate(target.date)} er aktiv igen`
      );
    });
  });

  // Overstyr automatisk skema-aflysning ("Gennemfør undervisning alligevel")
  container.querySelectorAll('.btn-toggle-ignore-autocancel').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const target = getFlushedLessons().find((l) => l.id === lid);
      if (!target) return;
      const nextIgnore = !target.ignoreAutoCancel;
      const nextLessons = getFlushedLessons().map((l) =>
        l.id === lid ? { ...l, ignoreAutoCancel: nextIgnore } : l
      );
      await store.upsertLessons(
        offering.id,
        nextLessons,
        nextIgnore ? 'Valgte at gennemføre trods skema-aflysning' : 'Følger skema-aflysning igen'
      );
      showToast(nextIgnore ? 'Dagen er sat som aktiv trods skemaændring' : 'Følger skemaets aflysning igen');
    });
  });

  container.querySelector('#chk-show-special-weeks')?.addEventListener('change', (e) => {
    filterState.showSpecialInLessons = e.target.checked;
    renderCourseDetail(container, store, offering, groupFilterKey);
  });

  container.querySelectorAll('.init-plus-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.init-picker');
      const inp = wrap.querySelector('.les-extra-inits');
      btn.classList.add('hidden');
      inp.classList.remove('hidden');
      inp.focus();
    });
  });

  container.querySelectorAll('.init-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('is-on');
      const row = chip.closest('.lesson-row');
      if (row) {
        const inits =
          [...row.querySelectorAll('.init-chip.is-on')].map((c) => c.textContent).join('+') || '—';
        const sumInits = row.querySelector('.sum-inits');
        if (sumInits) sumInits.textContent = inits;
        const dcInits = row.querySelector('.daycard-inits-pill');
        if (dcInits) dcInits.textContent = inits;
        markLessonRowDirty(row);
      }
      persistLessonsSilent();
    });
  });

  // 1-klik Status-skift
  container.querySelectorAll('.btn-cycle-status').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const nextLessons = getFlushedLessons().map((l) => {
        if (l.id !== lid) return l;
        const idx = STATUS_CYCLE.indexOf(l.status || 'ide');
        const nextSt = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
        return { ...l, status: nextSt };
      });
      await store.upsertLessons(offering.id, nextLessons, 'Opdaterede bekræftelsesstatus');
    });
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

  container.querySelector('#btn-share-course-students')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openCourseShareModal(store, offering.id);
  });

  container.querySelector('#btn-back-list')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
  });

  container.querySelector('#btn-archive-course')?.addEventListener('click', async () => {
    await store.setOfferingArchived(offering.id, !offering.archived);
    showToast(offering.archived ? 'Faget er gendannet' : 'Faget er arkiveret');
  });

  container.querySelector('#btn-delete-course-perm')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const ok = confirm(`Vil du flytte faget "${offering.title}" til Papirkurven / Arkivet?

(Faget skjules fra planen, men kan gendannes med det samme eller senere under Versioner & Backup → Papirkurv).`);
    if (!ok) return;
    const trash = await store.deleteOffering(offering.id);
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
    showUndoToast(
      `🗑 "${offering.title}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  });

  container.querySelector('#btn-autogen-lessons')?.addEventListener('click', async () => {
    const newOnes = generateLessonsForOffering(sem, offering);
    if (newOnes.length === 0) {
      showToast('Alle skemaets datoer for dette fag findes allerede i planen.');
      return;
    }
    await store.upsertLessons(
      offering.id,
      [...getFlushedLessons(), ...newOnes],
      `Auto-genererede ${newOnes.length} lektionsdatoer`
    );
    showToast(`Tilføjede ${newOnes.length} datoer fra skemaet!`);
  });

  // Ryd & opdatér tomme datoer fra skemaet (bevarer ALLE udfyldte emner, manuelt aflyste dage og hele bænken!)
  const refreshEmptyDatesFromSchedule = async () => {
    const kept = getFlushedLessons().filter(
      (l) => l.archived || l.benched || l.cancelled || !isLessonSlotEmpty(l)
    );
    const tempOffering = { ...offering, lessons: kept };
    const freshSlots = generateLessonsForOffering(sem, tempOffering);
    await store.upsertLessons(
      offering.id,
      [...kept, ...freshSlots],
      '🔒 Før ryd & opdatér tomme datoer fra skema',
      { pinSnapshot: true }
    );
    showToast(
      `Opdaterede datoer ud fra skemaet (${freshSlots.length} tomme skemadatoer + ${kept.filter((k) => !k.archived && !k.benched).length} udfyldte/låste)`
    );
  };

  container
    .querySelector('#btn-refresh-empty-dates')
    ?.addEventListener('click', refreshEmptyDatesFromSchedule);
  container
    .querySelector('#btn-refresh-empty-dates-top')
    ?.addEventListener('click', refreshEmptyDatesFromSchedule);

  // 🪑 BÆNKEN: Læg KUN emnet (+ sange) på bænken og lad datoen blive stående!
  container.querySelectorAll('.btn-bench-lesson').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const src = getFlushedLessons().find((l) => l.id === lid);
      if (!src) return;
      if (isLessonSlotEmpty(src)) {
        showToast('Datoen er allerede tom — der er intet emne at lægge på bænken.');
        return;
      }

      const benchTopic = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        title: src.title || 'Uden titel',
        content: src.content || '',
        songs: src.songs || '',
        links: normalizeLessonLinks(src.links),
        ubakPct: src.ubakPct ?? offering.ubakPct,
        status: src.status || 'ide',
        benched: true,
        archived: false
      };

      const nextLessons = [
        ...getFlushedLessons().map((l) =>
          l.id === lid
            ? {
                ...l,
                title: '',
                content: '',
                songs: '',
                links: [],
                status: 'ide',
                ubakPct: offering.ubakPct
              }
            : l
        ),
        benchTopic
      ];
      await store.upsertLessons(
        offering.id,
        nextLessons,
        `Lagde emnet "${benchTopic.title}" på bænken (datoen ${src.date} står tilbage)`
      );
      showToast(`"${benchTopic.title}" lagt på bænken 🪑`);
    });
  });

  container.querySelector('#btn-add-bench')?.addEventListener('click', async () => {
    const title = prompt('Titel på nyt undervisningsemne til bænken:');
    if (!title || !title.trim()) return;
    filterState.sidePanelTab = 'bench';
    const next = {
      id: `bench-${Date.now()}`,
      date: '',
      time: '',
      teacher: '',
      teachers: [],
      status: 'ide',
      title: title.trim(),
      content: '',
      songs: '',
      ubakPct: offering.ubakPct,
      benched: true,
      archived: false
    };
    await store.upsertLessons(
      offering.id,
      [...getFlushedLessons(), next],
      `Tilføjede "${title.trim()}" på bænken`
    );
    showToast('Emne tilføjet på bænken 🪑');
  });

  container.querySelectorAll('.btn-del-bench').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const curList = getFreshOffering().lessons || [];
      const targetLes = curList.find((l) => l.id === lid);
      const trash = targetLes
        ? store.recordCustomSemesterTrash('lesson', targetLes.title || 'Bænk-emne', offering.title, {
            offeringId: offering.id,
            lessonId: lid,
            lessonSnapshot: targetLes
          })
        : null;
      const nextLessons = curList.map((l) => (l.id === lid ? { ...l, archived: true, benched: false } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Arkiverede emne fra bænken');
      showUndoToast('🗑 Emne fjernet fra bænken', trash ? () => store.restoreTrashItem(trash.id) : null);
    });
  });

  container.querySelector('#btn-add-lesson')?.addEventListener('click', async () => {
    const lastDate = activeLessons.length ? activeLessons[activeLessons.length - 1].date : sem.startDate;
    const next = {
      id: `les-${Date.now()}`,
      date: lastDate,
      time: '10:20-11:50',
      teacher: (offering.teachers && offering.teachers[0]) || '',
      teachers: offering.teachers ? [offering.teachers[0]] : [],
      status: 'ide',
      title: '',
      content: '',
      songs: '',
      cancelled: false,
      cancelReason: '',
      ubakPct: offering.ubakPct,
      archived: false
    };
    await store.upsertLessons(offering.id, [...getFlushedLessons(), next], 'Tilføjede ny dato-gang');
  });

  container.querySelectorAll('.btn-del-lesson').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      flushAllPendingSaves();
      const lid = e.target.closest('.lesson-row').dataset.lid;
      const curList = getFreshOffering().lessons || [];
      const targetLes = curList.find((l) => l.id === lid);
      const trash = targetLes
        ? store.recordCustomSemesterTrash(
            'lesson',
            targetLes.title || targetLes.date || 'Dato-gang',
            `${offering.title} (${targetLes.date || ''})`,
            { offeringId: offering.id, lessonId: lid, lessonSnapshot: targetLes }
          )
        : null;
      const nextLessons = curList.map((l) => (l.id === lid ? { ...l, archived: true } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Fjernede/arkiverede en dato-gang');
      showUndoToast(
        '🗑 Dato-gang fjernet (kan gendannes)',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  container.querySelectorAll('.btn-restore-lesson').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      const lid = e.target.dataset.lid;
      const nextLessons = getFlushedLessons().map((l) => (l.id === lid ? { ...l, archived: false } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Gendannede arkiveret lektion');
      showToast('Gendannet');
    });
  });

  // Bekræft gennemgået for semesteret
  container.querySelector('#btn-mark-reviewed')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    await store.markOfferingReviewed(offering.id);
    showToast(`✓ ${offering.title} er markeret som gennemgået for ${sem.id}`);
  });

  // Bind Fagets Huskeliste (`offering.todos`)
  container.querySelector('#course-todo-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const fd = new FormData(e.target);
    await store.addCourseTodo(offering.id, {
      date: fd.get('date') || '',
      title: fd.get('title') || '',
      owner: fd.get('owner') || ''
    });
    showToast('✅ Punkt føjet til fagets huskeliste');
  });
  container.querySelectorAll('.ctodo-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      flushAllPendingSaves();
      store.toggleCourseTodo(offering.id, chk.dataset.tid);
    });
  });
  container.querySelectorAll('.ctodo-title-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const val = inp.value.trim();
      if (val) store.updateCourseTodo(offering.id, inp.dataset.tid, { title: val }, true);
    });
  });
  container.querySelectorAll('.ctodo-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const trash = await store.deleteCourseTodo(offering.id, btn.dataset.tid);
      showUndoToast('🗑 Punkt fjernet fra huskelisten', trash ? () => store.restoreTrashItem(trash.id) : null);
    });
  });

  // Bind Dagsordens-/Orienteringspunkter på lektioner (`agendaItems`)
  container.querySelectorAll('.btn-add-agenda-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const txt = prompt('Nyt punkt på dagsordenen / orientering (overtager ikke mødets hovedemne):');
      if (!txt || !txt.trim()) return;
      await store.addLessonAgendaItem(offering.id, btn.dataset.lid, txt.trim());
      showToast('📢 Punkt føjet til dagsordenen');
    });
  });
  container.querySelectorAll('.btn-del-agenda-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.removeLessonAgendaItem(offering.id, btn.dataset.lid, btn.dataset.agid);
      showToast('Punkt fjernet fra dagsordenen');
    });
  });

  container.querySelectorAll('.btn-jump-leadup').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.lkind === 'special') {
        selectSpecialWeekInView(btn.dataset.lid);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
      } else {
        const gMap = {
          idraet_b1: 'idraet',
          idraet_b2: 'idraet',
          kompetence: 'kompetence',
          inspiration: 'inspiration',
          dgl: 'dgl',
          faelles: 'faelles'
        };
        window.dispatchEvent(
          new CustomEvent('vih:navigate', {
            detail: { view: gMap[btn.dataset.lgrp] || 'faelles', sub: btn.dataset.lid }
          })
        );
      }
    });
  });

  const cNotesEl = container.querySelector('#course-internal-notes');
  let cNotesTimer = null,
    cNotesDirty = false;
  const flushCourseNotes = () => {
    if (!cNotesDirty || !document.body.contains(cNotesEl)) return;
    clearTimeout(cNotesTimer);
    cNotesDirty = false;
    store.autoSaveOffering(
      offering.id,
      { internalNotes: cNotesEl.value },
      'Auto-gemt interne arbejdsnoter',
      true
    );
  };
  registerPendingFlush(flushCourseNotes, 'course::notes');
  cNotesEl?.addEventListener('input', () => {
    cNotesDirty = true;
    clearTimeout(cNotesTimer);
    cNotesTimer = setTimeout(flushCourseNotes, 550);
  });
  cNotesEl?.addEventListener('change', flushCourseNotes);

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
    onRerenderDetail: (freshOff) => renderCourseDetail(container, store, freshOff, groupFilterKey)
  });
  // Bind Tabel-eksport & Paste-import modal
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
    onRerenderDetail: (freshOff) => renderCourseDetail(container, store, freshOff, groupFilterKey)
  });
}
