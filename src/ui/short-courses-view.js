/**
 * Hovedvisning for ☀️ Korte Højskolekurser (`src/ui/short-courses-view.js`).
 *
 * Præcis som de lange kurser oprettes og datofastsættes de korte kurser direkte under Skolens Årsplan (`2026/2027`).
 * Intet sæson-mellemlag:
 * 1) 📋 Kurser — Status-dashboard for skoleåret, ugegrupperede kurser, valgfrie fællesrammer pr. uge & tværgående lærerskemaer.
 * 2) 🏛️ Standard-indholdsplan — De 5 generelle lovafsnit + godkendelsesramme for skoleårets korte kurser.
 * 3) ⚖️ Tilsyn & Timelærere — Tværgående lov- og timelærer-tjek på tværs af skoleåret.
 */

import { presenceService } from '../data/presence-service.js';
import { formatDanishDate, formatSpecialDateTimeSpan } from '../domain/calendar-engine.js';
import { getLocalTodayIso } from '../domain/daily-lookup.js';
import { isPlanClosed } from '../domain/pulse-status-engine.js';
import {
  buildCombinedShortCourseTeachers,
  collectShortCourseWeekActiveTeachers,
  getNormalizedSeasonExternalTeachers,
  getNormalizedWeekSharedFrames,
  isSharedFrameActiveForCourse,
  parseShortCourseWeekNumber,
  SHORT_COURSE_DOC_SECTIONS,
  summarizeShortCourseYearOverview
} from '../domain/short-courses-engine.js';
import { selectAnnualPlanYear } from './aarsplan-view.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { openShortCourseShareModal } from './share-modal.js';
import { renderShortCourseDetailView } from './short-course-detail.js';
import { openShortCourseOfficialPrint } from './short-course-print.js';
import {
  bindExternalTeachersModalEvents,
  renderExternalTeachersModalHtml,
  renderShortCourseWeekTeacherSchedulesWorkspace
} from './short-course-teacher-schedule.js';
import { renderWeekSharedFrameWorkspace } from './short-course-week-frames.js';
import { escapeHtml, showToast, teacherNames } from './utils.js';

const scUiState = {
  subTab: 'courses', // 'courses' | 'framework' | 'compliance'
  dashboardStepFilter: 'all',
  selectedCourseId: /** @type {string | null} */ (null),
  editingWeekFrame:
    /** @type {{ weekKey: string, frameId: string, returnCourseId: string | null } | null} */ (null),
  viewingWeekTeachers: /** @type {{ weekKey: string, teacherId: string } | null} */ (null),
  showExternalTeachersModal: false
};

export function selectShortCourseSubTab(
  subTab,
  /** @type {string | null | undefined} */ courseId = undefined
) {
  const mapped = subTab === 'shared_weeks' ? 'courses' : subTab;
  if (mapped && ['courses', 'framework', 'compliance'].includes(mapped)) {
    scUiState.subTab = mapped;
  }
  if (courseId !== undefined) {
    scUiState.selectedCourseId = courseId;
    if (courseId === null) {
      scUiState.editingWeekFrame = null;
      scUiState.viewingWeekTeachers = null;
    }
  }
}

export function getShortCourseSubTab() {
  return scUiState.subTab;
}

export function openShortCourseByAnnualId(store, yearId, annualCourseId) {
  if (yearId && store.currentShortYearId !== yearId) {
    store.setCurrentShortYear(yearId);
  }
  const yrDoc = store.getShortCourseYear(yearId || store.currentShortYearId);
  const found = (yrDoc?.courses || []).find(
    (c) => c.annualCourseId === annualCourseId || c.id === `sc-${annualCourseId}`
  );
  scUiState.subTab = 'courses';
  scUiState.editingWeekFrame = null;
  scUiState.viewingWeekTeachers = null;
  scUiState.selectedCourseId = found ? found.id : null;
}

function buildShortCourseWeekEntries(reports) {
  /** @type {Map<string, { weekKey: string, weekNum: number | null, minStart: string, maxEnd: string, reports: Array<any>, courses: Array<any> }>} */
  const byWeek = new Map();

  for (const rep of reports) {
    const key = rep.comp.weekKey || 'Uden dato';
    if (!byWeek.has(key)) {
      byWeek.set(key, {
        weekKey: key,
        weekNum:
          key === 'Uden dato'
            ? null
            : parseShortCourseWeekNumber(key, rep.course.startDate, rep.course.endDate),
        minStart: rep.course.startDate || '',
        maxEnd: rep.course.endDate || rep.course.startDate || '',
        reports: [],
        courses: []
      });
    }
    const grp = byWeek.get(key);
    if (rep.course.startDate && (!grp.minStart || rep.course.startDate < grp.minStart)) {
      grp.minStart = rep.course.startDate;
    }
    if (rep.course.endDate && (!grp.maxEnd || rep.course.endDate > grp.maxEnd)) {
      grp.maxEnd = rep.course.endDate;
    }
    grp.reports.push(rep);
    grp.courses.push(rep.course);
  }

  return [...byWeek.values()].sort((a, b) =>
    String(a.minStart || a.weekKey).localeCompare(String(b.minStart || b.weekKey))
  );
}

function jumpToAnnualPlanForYear(yearId) {
  flushAllPendingSaves();
  selectAnnualPlanYear(yearId);
  window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar', sub: 'aarsplan' } }));
}

async function promptAndCreateNamedWeekFrame(store, yearDoc, weekKey, weekNum, defaultCourseIds = []) {
  const existing = getNormalizedWeekSharedFrames(yearDoc, weekKey);
  const suggestion =
    existing.length === 0 ? 'Fælles foredrag & samlinger' : existing.length === 1 ? 'Fælles måltider' : '';
  const rawName = prompt(
    `Navn på ny fællesramme i Uge ${weekNum} (fx "Fælles foredrag" eller "Fælles måltider"):`,
    suggestion
  );
  if (!rawName || !rawName.trim()) return null;
  const cleanName = rawName.trim();
  const isMeals = /måltid|mad|frokost|spis/i.test(cleanName);
  const icon = isMeals ? '🍽️' : /foredrag|aften|sang|morgen/i.test(cleanName) ? '🎤' : '🏡';

  const saved = await store.saveShortCourseWeekNamedFrame(yearDoc.id, weekKey, {
    name: cleanName,
    icon,
    defaultForAll: false,
    week: weekNum,
    schedule: []
  });
  if (saved && defaultCourseIds.length > 0) {
    for (const cid of defaultCourseIds) {
      await store.toggleShortCourseSharedFrame(cid, weekKey, saved.id, true, yearDoc.id);
    }
  }
  return saved;
}

export function renderShortCoursesView(container, store) {
  const yearDoc = store.getShortCourseYear();
  const apYear = store.getAnnualPlansMap()[yearDoc.id] || null;
  const overview = summarizeShortCourseYearOverview(
    yearDoc,
    store.state.teachers,
    store.state.semesters,
    apYear
  );

  // 1) Tværgående Lærerskemaer for en kursusuge
  if (scUiState.viewingWeekTeachers) {
    const { weekKey, teacherId } = scUiState.viewingWeekTeachers;
    const allWeekEntries = buildShortCourseWeekEntries(overview.reports);
    const wkEntry = allWeekEntries.find((w) => w.weekKey === weekKey) || {
      weekKey,
      weekNum: parseShortCourseWeekNumber(weekKey) || 27,
      minStart: `${yearDoc.id.slice(-4)}-07-03`,
      maxEnd: `${yearDoc.id.slice(-4)}-07-09`,
      reports: [],
      courses: []
    };

    renderShortCourseWeekTeacherSchedulesWorkspace({
      container,
      store,
      yearDoc,
      weekEntry: wkEntry,
      selectedTeacherId: teacherId,
      onBack: () => {
        scUiState.viewingWeekTeachers = null;
        renderShortCoursesView(container, store);
      },
      onSelectTeacher: (nextTid) => {
        scUiState.viewingWeekTeachers = { weekKey, teacherId: nextTid };
        renderShortCoursesView(container, store);
      },
      onOpenCourse: (scId) => {
        scUiState.viewingWeekTeachers = null;
        scUiState.selectedCourseId = scId;
        renderShortCoursesView(container, store);
      },
      onOpenExternalTeachersModal: () => {
        scUiState.showExternalTeachersModal = true;
        renderShortCoursesView(container, store);
      }
    });

    if (scUiState.showExternalTeachersModal) {
      container.insertAdjacentHTML('beforeend', renderExternalTeachersModalHtml({ yearDoc }));
      bindExternalTeachersModalEvents(container, store, yearDoc, {
        onClose: () => {
          scUiState.showExternalTeachersModal = false;
          renderShortCoursesView(container, store);
        },
        onChanged: () => renderShortCoursesView(container, store)
      });
    }
    return;
  }

  // 2) Specifik Fællesramme på en kursusuge
  if (scUiState.editingWeekFrame) {
    const { weekKey, frameId, returnCourseId } = scUiState.editingWeekFrame;
    const allWeekEntries = buildShortCourseWeekEntries(overview.reports);
    const m = /^(\d{4})-U(\d{2})$/.exec(weekKey);
    const yr = m ? m[1] : yearDoc.id.slice(-4);
    const wkEntry = allWeekEntries.find((w) => w.weekKey === weekKey) || {
      weekKey,
      weekNum: parseShortCourseWeekNumber(weekKey) || 27,
      minStart: `${yr}-07-03`,
      maxEnd: `${yr}-07-09`,
      reports: [],
      courses: []
    };

    const retCourse = returnCourseId
      ? (yearDoc.courses || []).find((c) => c.id === returnCourseId) || null
      : null;

    renderWeekSharedFrameWorkspace({
      container,
      store,
      yearDoc,
      weekEntry: wkEntry,
      activeFrameId: frameId,
      backLabel: retCourse ? `← Tilbage til ${retCourse.title}` : '← Tilbage til Korte kurser',
      onBack: () => {
        const backToCourse = scUiState.editingWeekFrame?.returnCourseId || null;
        scUiState.editingWeekFrame = null;
        scUiState.selectedCourseId = backToCourse;
        renderShortCoursesView(container, store);
      },
      onSelectFrame: (nextFrId) => {
        if (scUiState.editingWeekFrame) {
          scUiState.editingWeekFrame.frameId = nextFrId;
        }
        renderShortCoursesView(container, store);
      },
      onCreateNewFrame: async () => {
        const created = await promptAndCreateNamedWeekFrame(
          store,
          yearDoc,
          wkEntry.weekKey,
          wkEntry.weekNum || 27,
          wkEntry.courses.map((c) => c.id)
        );
        if (created) {
          scUiState.editingWeekFrame = {
            weekKey: wkEntry.weekKey,
            frameId: created.id,
            returnCourseId
          };
          renderShortCoursesView(container, store);
        }
      }
    });
    return;
  }

  // 3) Enkelt kort kursus-arbejdsrum
  if (scUiState.selectedCourseId) {
    const found = (yearDoc.courses || []).find((c) => c.id === scUiState.selectedCourseId);
    if (found) {
      renderShortCourseDetailView({
        container,
        store,
        yearDoc,
        course: found,
        onBackToList: () => {
          scUiState.selectedCourseId = null;
          renderShortCoursesView(container, store);
        },
        onOpenSharedWeekFrame: (wkKey, frameId = '') => {
          const frames = getNormalizedWeekSharedFrames(yearDoc, wkKey);
          scUiState.selectedCourseId = null;
          scUiState.editingWeekFrame = {
            weekKey: wkKey,
            frameId: frameId || frames[0]?.id || '',
            returnCourseId: found.id
          };
          renderShortCoursesView(container, store);
        },
        onCreateSharedWeekFrame: async (wkKey, wkNum) => {
          const created = await promptAndCreateNamedWeekFrame(store, yearDoc, wkKey, wkNum || 27, [found.id]);
          if (created) {
            scUiState.selectedCourseId = null;
            scUiState.editingWeekFrame = {
              weekKey: wkKey,
              frameId: created.id,
              returnCourseId: found.id
            };
            renderShortCoursesView(container, store);
          }
        }
      });
      return;
    }
    scUiState.selectedCourseId = null;
  }

  presenceService.updateLocalContext({
    semId: yearDoc.id,
    view: 'shortcourses',
    entityId: scUiState.subTab
  });

  if (scUiState.subTab === 'framework') {
    renderYearFrameworkView(container, store, yearDoc);
    return;
  }
  if (scUiState.subTab === 'compliance') {
    renderShortCoursesComplianceView(container, store, yearDoc, overview);
    return;
  }

  renderShortCoursesListView(container, store, yearDoc, overview);
}

function renderShortCoursesListView(container, store, yearDoc, overview) {
  const allReports = overview.reports;
  const combinedTeachersForDisplay = buildCombinedShortCourseTeachers(store.state.teachers, yearDoc);
  const extCount = getNormalizedSeasonExternalTeachers(yearDoc).length;

  const totalCourses = allReports.length;
  const readyCourses = allReports.filter((r) => r.comp.allReadyForMinistry).length;
  const pendingCourses = totalCourses - readyCourses;
  const pctReady = totalCourses > 0 ? Math.round((readyCourses / totalCourses) * 100) : 0;

  const stepDefs = [
    { key: 'dates', label: 'Datoer' },
    { key: 'desc', label: 'Beskrivelse' },
    { key: 'sched', label: 'Skema & Kryds' },
    { key: 'mods', label: 'Moduler & UBAK' },
    { key: 'teachers', label: 'Lærere' },
    { key: 'approval', label: 'Godkendt' }
  ];

  const stepMissingCounts = Object.fromEntries(
    stepDefs.map((sd) => [
      sd.key,
      allReports.filter((r) => !r.comp.readinessSteps.find((st) => st.key === sd.key)?.ok).length
    ])
  );

  const visibleReports = allReports.filter((r) => {
    const f = scUiState.dashboardStepFilter;
    if (f === 'all') return true;
    if (f === 'pending') return !r.comp.allReadyForMinistry;
    if (f === 'ready') return r.comp.allReadyForMinistry;
    const stepObj = r.comp.readinessSteps.find((st) => st.key === f);
    return stepObj ? !stepObj.ok : true;
  });

  const weekEntries = buildShortCourseWeekEntries(visibleReports);
  const closedBadge = isPlanClosed(yearDoc, getLocalTodayIso())
    ? ' <span class="badge badge-neutral" style="font-size:.78rem;vertical-align:middle;">🔒 Afsluttet</span>'
    : '';

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>☀️ Korte kurser — ${escapeHtml(yearDoc.label)}${closedBadge}</h1>
        <p class="subtitle">
          Alle korte kurser i skoleåret (hentes automatisk fra Skolens Årsplan), samlet pr. uge med valgfrie fællesrammer og tværgående lærerskemaer.
        </p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: yearDoc.id, view: 'shortcourses', entityId: 'courses' })}
        <button type="button" class="btn btn-sm btn-outline" id="btn-sc-open-ext-teachers" title="Administrér skoleårets eksterne timelærere på korte kurser (fx musiklærer eller børneinstruktører)">
          👤 Eksterne timelærere (${extCount})
        </button>
        <button type="button" class="btn btn-sm btn-primary" id="btn-sc-goto-aarsplan" title="Opret nye korte kurser eller tilpas datoer under Skolens Årsplan (${escapeHtml(yearDoc.id)})">
          📜 Opret / ret kurser i Årsplanen →
        </button>
      </div>
    </div>

    <!-- SAMLET STATUS-DASHBOARD FOR SKOLEÅRETS KORTE KURSER -->
    <div class="card sc-season-dashboard" style="margin-bottom:1.1rem;padding:.85rem 1.05rem;">
      <div class="sc-sdash-top">
        <div>
          <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">
            <strong style="font-size:.94rem;">📊 Overblik for korte kurser i ${escapeHtml(yearDoc.label)}</strong>
            <span class="badge ${pendingCourses === 0 && totalCourses > 0 ? 'badge-ok' : 'badge-warn'}">
              ${readyCourses} af ${totalCourses} kurser klar til tilsyn
            </span>
          </div>
          <div class="sc-sdash-bar" title="${pctReady}% klar">
            <div class="sc-sdash-bar-fill" style="width:${pctReady}%;"></div>
          </div>
        </div>
        <div class="small muted">
          Klik på et punkt herunder for hurtigt at filtrere til kurser, der mangler det:
        </div>
      </div>

      <div class="sc-sdash-pills">
        <button type="button" class="chip chip-btn sc-dash-filter-btn ${scUiState.dashboardStepFilter === 'all' ? 'is-active-preset' : ''}" data-df="all">
          Alle (${totalCourses})
        </button>
        <button type="button" class="chip chip-btn sc-dash-filter-btn ${scUiState.dashboardStepFilter === 'pending' ? 'is-active-preset' : ''}" data-df="pending">
          ${pendingCourses > 0 ? `⚠ Mangler punkter (${pendingCourses})` : '✓ 0 mangler'}
        </button>
        ${stepDefs
          .map((sd) => {
            const miss = stepMissingCounts[sd.key] || 0;
            const active = scUiState.dashboardStepFilter === sd.key;
            return `
            <button type="button"
                    class="chip chip-btn sc-dash-filter-btn ${active ? 'is-active-preset' : ''} ${miss > 0 ? 'has-missing' : 'all-ok'}"
                    data-df="${escapeHtml(sd.key)}"
                    title="${miss === 0 ? `Alle kurser har ${sd.label.toLowerCase()} på plads` : `Vis de ${miss} kurser der mangler ${sd.label.toLowerCase()}`}">
              ${miss === 0 ? '✓' : '○'} ${escapeHtml(sd.label)}: <strong>${miss === 0 ? 'Alle klar' : `${miss} mangler`}</strong>
            </button>
          `;
          })
          .join('')}
      </div>
    </div>

    <!-- UGER & KURSER I SKOLEÅRET -->
    ${
      weekEntries.length === 0
        ? `
      <div class="card empty-box" style="padding:1.4rem;">
        ${
          scUiState.dashboardStepFilter !== 'all'
            ? '🎉 Ingen korte kurser mangler dette punkt i skoleåret! <button type="button" class="btn-link-inline" id="btn-sc-reset-dash-filter">Vis alle kurser →</button>'
            : `Ingen korte kurser oprettet i <strong>${escapeHtml(yearDoc.label)}</strong> endnu.<br/><span class="small muted">Ligesom de lange kurser oprettes og datofastsættes de korte kurser under Skolens Årsplan:</span><div style="margin-top:.75rem;"><button type="button" class="btn btn-sm btn-primary" id="btn-sc-empty-goto-aarsplan">📜 Åbn Årsplan &amp; opret korte kurser →</button></div>`
        }
      </div>
    `
        : weekEntries
            .map((wg) => {
              const weekFrames =
                wg.weekKey !== 'Uden dato' ? getNormalizedWeekSharedFrames(yearDoc, wg.weekKey) : [];
              const weekTeachersSummary =
                wg.weekKey !== 'Uden dato'
                  ? collectShortCourseWeekActiveTeachers(yearDoc, wg.weekKey, store.state.teachers)
                  : [];
              const hasWeekOverlap = weekTeachersSummary.some((t) => t.conflictsCount > 0);
              const dateSpanTxt =
                wg.minStart && wg.maxEnd
                  ? `${formatDanishDate(wg.minStart)} – ${formatDanishDate(wg.maxEnd)}`
                  : '';

              return `
        <section class="sc-week-group">
          <div class="sc-week-group-head">
            <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">
              <strong>📅 ${wg.weekNum ? `Uge ${wg.weekNum}` : escapeHtml(wg.weekKey)}</strong>
              ${dateSpanTxt ? `<span class="small muted">${escapeHtml(dateSpanTxt)}</span>` : ''}
              <span class="badge badge-neutral">${wg.reports.length} ${wg.reports.length === 1 ? 'kursus' : 'sideløbende kurser'}</span>
            </div>

            <div style="display:flex;align-items:center;gap:.38rem;flex-wrap:wrap;">
              ${
                wg.weekKey !== 'Uden dato'
                  ? `
                ${weekFrames
                  .map(
                    (fr) => `
                  <button type="button"
                          class="btn btn-sm btn-outline btn-sc-open-wkframe"
                          data-wkey="${escapeHtml(wg.weekKey)}"
                          data-frid="${escapeHtml(fr.id)}"
                          title="Åbn og redigér fællesrammen '${escapeHtml(fr.name)}'">
                    ${escapeHtml(fr.icon || '🏡')} ${escapeHtml(fr.name)} <span class="badge badge-neutral" style="margin-left:3px;">${(fr.schedule || []).length}</span>
                  </button>
                `
                  )
                  .join('')}
                <button type="button"
                        class="prop-add-pill btn-sc-add-wkframe"
                        data-wkey="${escapeHtml(wg.weekKey)}"
                        data-wnum="${wg.weekNum || 27}"
                        title="Opret en fællesramme på Uge ${wg.weekNum || ''} (fx fælles foredrag eller fælles måltider)">
                  + Fællesramme
                </button>
                <button type="button"
                        class="btn btn-sm btn-outline btn-sc-open-week-teachers"
                        data-wkey="${escapeHtml(wg.weekKey)}"
                        title="Se automatisk samlede lærerskemaer på tværs af ugens kurser + login-fri QR-deling">
                  👤 Lærerskemaer${weekTeachersSummary.length > 0 ? ` (${weekTeachersSummary.length})` : ''}${hasWeekOverlap ? ' ⚠️' : ''}
                </button>
              `
                  : ''
              }
            </div>
          </div>

          <div class="sc-courses-stack">
            ${wg.reports
              .map(({ course, comp }) => {
                const anyShare = Boolean(
                  course.shares?.schedule?.enabled ||
                    course.shares?.lessons?.enabled ||
                    course.shares?.ministry?.enabled
                );
                const subTrackCnt = (course.subTracks || []).length;

                return `
                <article class="card sc-course-row-card" data-open-sc="${escapeHtml(course.id)}">
                  <div class="sc-crc-top">
                    <div class="sc-crc-main">
                      <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                        <strong class="sc-crc-title">${escapeHtml(course.icon || '☀️')} ${escapeHtml(course.title)}</strong>
                        ${course.isFamilyCourse ? '<span class="badge badge-info">👨‍👩‍👧‍👦 Familiekursus</span>' : ''}
                        ${subTrackCnt > 0 ? `<span class="badge badge-neutral">🔀 ${subTrackCnt} spor</span>` : ''}
                        <span class="badge ${comp.allReadyForMinistry ? 'badge-ok' : 'badge-warn'}">
                          ${comp.completedStepsCount}/6 trin klar
                        </span>
                      </div>
                      <div class="small muted" style="margin-top:3px;">
                        🕒 ${escapeHtml(formatSpecialDateTimeSpan(course))} · Forv. ${course.expectedStudents || 0} kursister ·
                        ${teacherNames(course.leaders, combinedTeachersForDisplay)}
                      </div>
                    </div>

                    <div class="sc-crc-actions">
                      <button type="button" class="btn btn-sm ${anyShare ? 'btn-primary' : 'btn-outline'} btn-sc-row-share" data-scid="${escapeHtml(course.id)}" title="QR-koder & direkte links (Skema, Moduloversigt & Ministerie-plan)">
                        📱 ${anyShare ? 'QR ✓' : 'QR / Del'}
                      </button>
                      <button type="button" class="btn btn-sm btn-outline btn-sc-row-print" data-scid="${escapeHtml(course.id)}" title="Udskriv dette kursus' officielle indholdsplan som PDF">
                        🖨 PDF
                      </button>
                      <button type="button" class="btn btn-sm btn-primary btn-sc-row-open" data-scid="${escapeHtml(course.id)}">
                        Åbn &amp; planlæg →
                      </button>
                    </div>
                  </div>

                  ${
                    weekFrames.length > 0
                      ? `
                    <div class="sc-course-frames-strip">
                      <span class="small muted" style="font-weight:700;">Fællesrammer:</span>
                      ${weekFrames
                        .map((fr) => {
                          const isOn = isSharedFrameActiveForCourse(course, fr);
                          return `
                          <button type="button"
                                  class="sc-frame-toggle-chip btn-sc-toggle-course-frame ${isOn ? 'is-on' : 'is-off'}"
                                  data-scid="${escapeHtml(course.id)}"
                                  data-wkey="${escapeHtml(wg.weekKey)}"
                                  data-frid="${escapeHtml(fr.id)}"
                                  title="${isOn ? `Nedarver '${escapeHtml(fr.name)}' (${(fr.schedule || []).length} brikker) — klik for at slå fra på dette kursus` : `Klik for at nedarve '${escapeHtml(fr.name)}' på dette kursus`}">
                            <span>${isOn ? '✓' : '○'} ${escapeHtml(fr.icon || '🏡')} ${escapeHtml(fr.name)} (${(fr.schedule || []).length})</span>
                          </button>
                        `;
                        })
                        .join('')}
                    </div>
                  `
                      : ''
                  }

                  <!-- 6-PUNKTS FÆRDIGHEDSBJÆLKE -->
                  <div class="sc-readiness-strip">
                    ${comp.readinessSteps
                      .map(
                        (st) => `
                      <span class="sc-step-pill ${st.ok ? 'is-ok' : 'is-pending'}">
                        <strong>${st.ok ? '✓' : '○'} ${escapeHtml(st.label)}:</strong>
                        <span>${escapeHtml(st.detail)}</span>
                      </span>
                    `
                      )
                      .join('')}
                  </div>
                </article>
              `;
              })
              .join('')}
          </div>
        </section>
      `;
            })
            .join('')
    }

    ${scUiState.showExternalTeachersModal ? renderExternalTeachersModalHtml({ yearDoc }) : ''}
  `;

  container.querySelector('#btn-sc-goto-aarsplan')?.addEventListener('click', () => {
    jumpToAnnualPlanForYear(yearDoc.id);
  });
  container.querySelector('#btn-sc-empty-goto-aarsplan')?.addEventListener('click', () => {
    jumpToAnnualPlanForYear(yearDoc.id);
  });

  container.querySelector('#btn-sc-open-ext-teachers')?.addEventListener('click', () => {
    scUiState.showExternalTeachersModal = true;
    renderShortCoursesView(container, store);
  });

  if (scUiState.showExternalTeachersModal) {
    bindExternalTeachersModalEvents(container, store, yearDoc, {
      onClose: () => {
        scUiState.showExternalTeachersModal = false;
        renderShortCoursesView(container, store);
      },
      onChanged: () => renderShortCoursesView(container, store)
    });
  }

  container.querySelectorAll('.btn-sc-open-week-teachers').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const wKey = btn.dataset.wkey || '';
      if (!wKey) return;
      scUiState.viewingWeekTeachers = { weekKey: wKey, teacherId: '' };
      renderShortCoursesView(container, store);
    });
  });

  container.querySelectorAll('.sc-dash-filter-btn').forEach((el) => {
    el.addEventListener('click', () => {
      const btn = /** @type {HTMLElement} */ (el);
      const next = btn.dataset.df || 'all';
      scUiState.dashboardStepFilter = scUiState.dashboardStepFilter === next && next !== 'all' ? 'all' : next;
      renderShortCoursesView(container, store);
    });
  });

  container.querySelector('#btn-sc-reset-dash-filter')?.addEventListener('click', () => {
    scUiState.dashboardStepFilter = 'all';
    renderShortCoursesView(container, store);
  });

  container.querySelectorAll('.btn-sc-open-wkframe').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const wKey = btn.dataset.wkey || '';
      const frId = btn.dataset.frid || '';
      if (!wKey) return;
      scUiState.editingWeekFrame = { weekKey: wKey, frameId: frId, returnCourseId: null };
      renderShortCoursesView(container, store);
    });
  });

  container.querySelectorAll('.btn-sc-add-wkframe').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const wKey = btn.dataset.wkey || '';
      const wNum = Number(btn.dataset.wnum || 27);
      if (!wKey) return;
      const wg = weekEntries.find((w) => w.weekKey === wKey);
      const created = await promptAndCreateNamedWeekFrame(
        store,
        yearDoc,
        wKey,
        wNum,
        (wg?.courses || []).map((c) => c.id)
      );
      if (created) {
        scUiState.editingWeekFrame = { weekKey: wKey, frameId: created.id, returnCourseId: null };
        renderShortCoursesView(container, store);
      }
    });
  });

  container.querySelectorAll('.btn-sc-toggle-course-frame').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const scId = btn.dataset.scid || '';
      const wKey = btn.dataset.wkey || '';
      const frId = btn.dataset.frid || '';
      if (!scId || !wKey || !frId) return;
      await store.toggleShortCourseSharedFrame(scId, wKey, frId);
    });
  });

  container.querySelectorAll('.btn-sc-row-share').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      openShortCourseShareModal(store, btn.dataset.scid || '', 'schedule');
    });
  });

  container.querySelectorAll('.btn-sc-row-print').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const scId = btn.dataset.scid || '';
      const found = (yearDoc.courses || []).find((c) => c.id === scId);
      if (found) {
        openShortCourseOfficialPrint({
          yearDoc,
          courses: [found],
          teachersList: buildCombinedShortCourseTeachers(store.state.teachers, yearDoc)
        });
      }
    });
  });

  container.querySelectorAll('.sc-course-row-card, .btn-sc-row-open').forEach((el) => {
    el.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (
        target.closest(
          '.btn-sc-row-share, .btn-sc-row-print, .btn-sc-toggle-course-frame, .sc-course-frames-strip'
        )
      ) {
        return;
      }
      e.stopPropagation();
      const node = /** @type {HTMLElement} */ (el);
      const scId = node.dataset.scid || node.dataset.openSc || '';
      if (scId) {
        scUiState.selectedCourseId = scId;
        renderShortCoursesView(container, store);
      }
    });
  });
}

function renderYearFrameworkView(container, store, yearDoc) {
  const courseCount = (yearDoc.courses || []).length;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>🏛️ Standard-indholdsplan — ${escapeHtml(yearDoc.label)}</h1>
        <p class="subtitle">
          Fælles værdigrundlag, pædagogisk samvær, åbenhed, sprog og godkendelsesramme for alle korte kurser i <strong>${escapeHtml(yearDoc.id)}</strong> (${courseCount} ${courseCount === 1 ? 'kursus' : 'kurser'} arver denne ramme).
        </p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: yearDoc.id, view: 'shortcourses', entityId: 'framework' })}
        <button type="button" class="btn btn-sm btn-outline" id="btn-sc-fw-goto-courses">
          📋 Tilbage til kurser (${courseCount}) →
        </button>
      </div>
    </div>

    <div class="course-page">
      <div class="card">
        <div class="section-head" style="margin-bottom:.6rem;">
          <div>
            <h2 style="margin:0;">Godkendelsesramme for ${escapeHtml(yearDoc.label)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Bruges som forudfyldt godkender og bestyrelsesbemyndigelse på alle korte kurser i skoleåret.
            </p>
          </div>
        </div>

        <div class="form-grid" style="max-width:640px;">
          <label>Standardgodkender (Forstander / Bestyrelse)
            <input type="text" id="inp-sc-def-approver" value="${escapeHtml(yearDoc.defaultApprover || '')}" placeholder="Fx Søren Steiniche (Forstander)" />
          </label>
          <label>Bestyrelsens bemyndigelsesdato (jf. § 14 stk. 1)
            <input type="date" id="inp-sc-deleg-date" value="${escapeHtml(yearDoc.boardDelegationDate || '')}" />
          </label>
        </div>
      </div>

      ${SHORT_COURSE_DOC_SECTIONS.map(
        (sec) => `
        <section class="card">
          ${createRichEditorHtml(
            `rte-scyr-${sec.key}`,
            `${sec.title} (${sec.lawRef})`,
            sec.hint,
            yearDoc.yearDocs?.[sec.key] || ''
          )}
        </section>
      `
      ).join('')}
    </div>
  `;

  container.querySelector('#btn-sc-fw-goto-courses')?.addEventListener('click', () => {
    flushAllPendingSaves();
    scUiState.subTab = 'courses';
    window.dispatchEvent(
      new CustomEvent('vih:navigate', { detail: { view: 'shortcourses', sub: 'courses' } })
    );
  });

  const saveMeta = () => {
    const appEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-sc-def-approver'));
    const dtEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-sc-deleg-date'));
    store.saveShortCourseYearFrameworkDocs(
      yearDoc.id,
      {},
      {
        defaultApprover: (appEl?.value || '').trim(),
        boardDelegationDate: dtEl?.value || ''
      },
      false
    );
    showToast(`✓ Opdaterede godkendelsesramme for ${yearDoc.label}`);
  };
  container.querySelector('#inp-sc-def-approver')?.addEventListener('change', saveMeta);
  container.querySelector('#inp-sc-deleg-date')?.addEventListener('change', saveMeta);

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId.startsWith('rte-scyr-')) {
      const key = rteId.replace('rte-scyr-', '');
      store.saveShortCourseYearFrameworkDocs(yearDoc.id, { [key]: htmlVal }, {}, true);
    }
  });
}

function renderShortCoursesComplianceView(container, store, yearDoc, overview) {
  const shownReports = overview.reports;
  const shownReady = overview.readyCount;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>⚖️ Tilsyn &amp; Timelærere — ${escapeHtml(yearDoc.label)}</h1>
        <p class="subtitle">
          Tværgående lov- og timelærer-tjek for alle korte kurser i skoleåret (inkl. eksterne timelærere og kravet om mindst 25 % fastansatte timer pr. kursus).
        </p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: yearDoc.id, view: 'shortcourses', entityId: 'compliance' })}
      </div>
    </div>

    <div class="course-page">
      <div class="kpi-grid-3">
        <div class="card kpi-card ${shownReady === shownReports.length && shownReports.length > 0 ? 'status-ok' : ''}">
          <div class="kpi-label">Korte kurser klar til ministeriet</div>
          <div class="kpi-value">${shownReady}/${shownReports.length}</div>
          <div class="kpi-sub">${shownReady === shownReports.length ? 'Alle korte kurser opfylder 10/10 lovkrav' : `${shownReports.length - shownReady} kursus/kurser mangler punkter før kursusstart`}</div>
        </div>

        <div class="card kpi-card ${overview.shortHourlyPct <= 25 ? 'status-ok' : ''}">
          <div class="kpi-label">Lærerfordeling (Korte kurser i ${escapeHtml(yearDoc.id)})</div>
          <div class="kpi-value">${overview.shortFastPct}% faste</div>
          <div class="kpi-sub">${overview.shortFastHours} t. fastansatte · ${overview.shortHourlyHours} t. timelærere/eksterne (${overview.shortHourlyPct}%)</div>
        </div>

        <div class="card kpi-card ${overview.combinedLawOk ? 'status-ok' : 'status-bad'}">
          <div class="kpi-label">Skoleåret samlet (Lange + Korte)</div>
          <div class="kpi-value">${overview.combinedFastPct}% faste</div>
          <div class="kpi-sub">
            Timelærere samlet: <strong>${overview.combinedHourlyPct}%</strong> (Lovloft: maks. 25 %)
            ${overview.includedLongSemesters.length > 0 ? ` · Inkl. ${overview.includedLongSemesters.map((s) => escapeHtml(s.id)).join(' + ')}` : ''}
          </div>
        </div>
      </div>

      <section class="card">
        <div class="section-head">
          <div>
            <h2 style="margin:0;">⚖️ Lov- &amp; færdighedstjek pr. kursus</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Klik på et kursus for at åbne det — eller udskriv kursets officielle indholdsplan som PDF yderst til højre.</p>
          </div>
        </div>

        <div class="table-wrap">
          <table style="font-size:.82rem;">
            <thead>
              <tr>
                <th>Kort kursus</th>
                <th>Datoer</th>
                <th>Uge / Døgn</th>
                <th>UV-timer (Krav)</th>
                <th>Krydsskema-dage</th>
                <th>UBAK (Worst)</th>
                <th>Moduler beskrevet</th>
                <th>Faste lærere (≥25%)</th>
                <th>Godkendt</th>
                <th style="text-align:right;">PDF</th>
              </tr>
            </thead>
            <tbody>
              ${shownReports
                .map(({ course, comp }) => {
                  const wkNum = parseShortCourseWeekNumber(comp.weekKey, course.startDate, course.endDate);
                  return `
                <tr class="clickable-row" data-jump-sc="${escapeHtml(course.id)}">
                  <td><strong>${escapeHtml(course.icon || '☀️')} ${escapeHtml(course.title)}</strong></td>
                  <td><span class="small muted">${escapeHtml(course.startDate)} – ${escapeHtml(course.endDate)}</span></td>
                  <td>${wkNum ? `<strong>Uge ${wkNum}</strong> · ` : ''}${comp.courseDays} d.</td>
                  <td><span class="badge ${comp.hoursOk ? 'badge-ok' : 'badge-warn'}">${comp.minHoursTrack.kryds.uvHours} / ${comp.reqHours} t.</span></td>
                  <td><span class="badge ${comp.daysOk ? 'badge-ok' : 'badge-warn'}">${comp.minDaysTrack.kryds.effectiveTeachingDays} / ${comp.reqDays} d.</span></td>
                  <td><span class="badge ${comp.ubakOk ? 'badge-ok' : 'badge-warn'}">${comp.worstUbakTrack.kryds.ubakPct}%</span></td>
                  <td><span class="badge ${comp.allModulesDescribed ? 'badge-ok' : 'badge-neutral'}">${comp.describedUvModulesCount}/${comp.uvModulesCount}</span></td>
                  <td><span class="badge ${comp.fastTeacherPct >= 25 ? 'badge-ok' : 'badge-bad'}">${comp.fastTeacherPct}%</span></td>
                  <td>${comp.approvedBeforeStart ? '<span class="badge badge-ok">✓ Ja</span>' : '<span class="badge badge-warn">Mangler</span>'}</td>
                  <td style="text-align:right;">
                    <button type="button" class="btn btn-sm btn-outline btn-sc-comp-row-pdf" data-scid="${escapeHtml(course.id)}" title="Udskriv kursets officielle PDF">🖨 PDF</button>
                  </td>
                </tr>
              `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('.btn-sc-comp-row-pdf').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const found = (yearDoc.courses || []).find((c) => c.id === btn.dataset.scid);
      if (found) {
        openShortCourseOfficialPrint({
          yearDoc,
          courses: [found],
          teachersList: buildCombinedShortCourseTeachers(store.state.teachers, yearDoc)
        });
      }
    });
  });

  container.querySelectorAll('[data-jump-sc]').forEach((row) => {
    row.addEventListener('click', () => {
      scUiState.selectedCourseId = /** @type {HTMLElement} */ (row).dataset.jumpSc || null;
      scUiState.subTab = 'courses';
      renderShortCoursesView(container, store);
    });
  });
}
