/**
 * Hovedvisning for ☀️ Korte Højskolekurser (`src/ui/short-courses-view.js`).
 *
 * 4 faneblade under det valgte skoleår (fx `2026/2027`):
 * 1) 📋 Kurser & Afdelinger — Alle korte kurser under hinanden pr. afdeling og uge med 6-punkts færdighedsbjælke.
 * 2) 🏡 Fælles ugerammer — Skemaeditor for fælles måltider, morgensamlinger og højskoleaftener på tværs af sideløbende kurser i samme uge.
 * 3) 🏛️ Standard-indholdsplan (År) — De 5 generelle rammeafsnit for skoleårets korte kurser + bestyrelsens godkendelsesbemyndigelse.
 * 4) ⚖️ Tilsyn, Lærere & Samlet PDF — Tværgående tjek på tværs af alle årets korte kurser, fastansatte vs. timelærere og samlet PDF-udskrift.
 */

import { presenceService } from '../data/presence-service.js';
import {
  buildDateRangeColumns,
  formatDanishDate,
  formatSpecialDateTimeSpan,
  getIsoWeekNumber
} from '../domain/calendar-engine.js';
import { getLocalTodayIso } from '../domain/daily-lookup.js';
import { isPlanClosed } from '../domain/pulse-status-engine.js';
import {
  computeShortCourseWeekKey,
  SHORT_COURSE_DOC_SECTIONS,
  summarizeShortCourseYearOverview
} from '../domain/short-courses-engine.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { openShortCourseShareModal } from './share-modal.js';
import { renderShortCourseDetailView } from './short-course-detail.js';
import { openShortCourseOfficialPrint } from './short-course-print.js';
import { escapeHtml, showToast, teacherNames } from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

const scUiState = {
  subTab: 'courses', // 'courses' | 'shared_weeks' | 'framework' | 'compliance'
  departmentFilter: 'all',
  selectedCourseId: null,
  selectedWeekKey: '',
  editingDepartments: false
};

export function selectShortCourseSubTab(
  subTab,
  /** @type {string | null | undefined} */ courseId = undefined
) {
  if (subTab && ['courses', 'shared_weeks', 'framework', 'compliance'].includes(subTab)) {
    scUiState.subTab = subTab;
  }
  if (courseId !== undefined) {
    scUiState.selectedCourseId = courseId;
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
  scUiState.selectedCourseId = found ? found.id : null;
}

export function renderShortCoursesView(container, store) {
  const yearDoc = store.getShortCourseYear();
  const apYear = store.getAnnualPlansMap()[yearDoc.id] || null;

  // Hvis et specifikt kort kursus er åbnet -> vis kursus-arbejdsrummet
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
        onOpenSharedWeekFrame: (wkKey) => {
          scUiState.selectedCourseId = null;
          scUiState.subTab = 'shared_weeks';
          scUiState.selectedWeekKey = wkKey;
          renderShortCoursesView(container, store);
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

  const overview = summarizeShortCourseYearOverview(
    yearDoc,
    store.state.teachers,
    store.state.semesters,
    apYear
  );

  const departments = [
    ...new Set([
      ...(yearDoc.departments || []),
      ...overview.reports.map((r) => r.course.department).filter(Boolean)
    ])
  ];
  if (scUiState.departmentFilter !== 'all' && !departments.includes(scUiState.departmentFilter)) {
    scUiState.departmentFilter = 'all';
  }

  const filteredReports =
    scUiState.departmentFilter === 'all'
      ? overview.reports
      : overview.reports.filter((r) => r.course.department === scUiState.departmentFilter);

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>☀️ Korte højskolekurser — ${escapeHtml(yearDoc.label)}${isPlanClosed(yearDoc, getLocalTodayIso()) ? ' <span class="badge badge-neutral" style="font-size:.78rem;vertical-align:middle;">🔒 Afsluttet</span>' : ''}</h1>
        <p class="subtitle">
          Samlet indholdsplanlægning, fælles ugerammer, krydsskemaer, ministerie-tjek og QR-deling for skolens korte kurser.
        </p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: yearDoc.id, view: 'shortcourses', entityId: scUiState.subTab })}
        <button type="button" class="btn btn-sm btn-outline" id="btn-sc-sync-annual" title="Hent nye korte kurser og datoændringer fra Skolens Årsplan (${escapeHtml(yearDoc.id)})">
          ↻ Synkronisér med Årsplan
        </button>
        <button type="button" class="btn btn-sm btn-outline" id="btn-sc-print-all">
          🖨 Udskriv samlet PDF (${filteredReports.length})
        </button>
        <button type="button" class="btn btn-sm btn-primary" id="btn-sc-add-course">
          + Nyt kort kursus
        </button>
      </div>
    </div>

    <div class="subtabs" role="tablist" aria-label="Korte kurser sektioner">
      <button type="button" class="subtab-btn sc-top-tab ${scUiState.subTab === 'courses' ? 'active' : ''}" data-sctab="courses">
        📋 Kurser &amp; Afdelinger (${overview.totalCourses})
      </button>
      <button type="button" class="subtab-btn sc-top-tab ${scUiState.subTab === 'shared_weeks' ? 'active' : ''}" data-sctab="shared_weeks">
        🏡 Fælles ugerammer
      </button>
      <button type="button" class="subtab-btn sc-top-tab ${scUiState.subTab === 'framework' ? 'active' : ''}" data-sctab="framework">
        🏛️ Standard-indholdsplan (År)
      </button>
      <button type="button" class="subtab-btn sc-top-tab ${scUiState.subTab === 'compliance' ? 'active' : ''}" data-sctab="compliance">
        ⚖️ Tilsyn &amp; Timelærere (${overview.readyCount}/${overview.totalCourses} klar)
      </button>
    </div>

    <div id="sc-tab-body"></div>
  `;

  const tabBody = /** @type {HTMLElement} */ (container.querySelector('#sc-tab-body'));

  container.querySelectorAll('.sc-top-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      scUiState.subTab = /** @type {HTMLElement} */ (btn).dataset.sctab || 'courses';
      renderShortCoursesView(container, store);
    });
  });

  container.querySelector('#btn-sc-sync-annual')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const res = await store.syncShortCoursesWithAnnualPlan(yearDoc.id);
    if (res.addedCount === 0 && res.updatedDatesCount === 0) {
      showToast('✓ Alle korte kurser matcher allerede Skolens Årsplan');
    } else {
      showToast(`↻ Synkroniseret: +${res.addedCount} nyt kursus · ${res.updatedDatesCount} datoopdateret`);
    }
  });

  container.querySelector('#btn-sc-print-all')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openShortCourseOfficialPrint({
      yearDoc,
      courses: filteredReports.map((r) => r.course),
      teachersList: store.state.teachers,
      headingLabel: scUiState.departmentFilter === 'all' ? yearDoc.label : scUiState.departmentFilter
    });
  });

  container.querySelector('#btn-sc-add-course')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const title = prompt('Titel på nyt kort højskolekursus (fx "Vandring & Højskole — Uge 29"):');
    if (!title || !title.trim()) return;
    const defYear = yearDoc.id.split('/')[1] || '2027';
    const sDate = prompt('Startdato / Ankomstdag (ÅÅÅÅ-MM-DD):', `${defYear}-07-17`) || `${defYear}-07-17`;
    const eDate = prompt('Slutdato / Afrejsedag (ÅÅÅÅ-MM-DD):', `${defYear}-07-23`) || `${defYear}-07-23`;
    const dept = scUiState.departmentFilter !== 'all' ? scUiState.departmentFilter : undefined;
    const created = await store.addShortCourse(yearDoc.id, {
      title: title.trim(),
      startDate: sDate,
      endDate: eDate,
      department: dept
    });
    if (created) {
      scUiState.selectedCourseId = created.id;
      showToast(`☀️ Oprettede "${created.title}"`);
      renderShortCoursesView(container, store);
    }
  });

  if (scUiState.subTab === 'courses') {
    renderCoursesByDepartmentSubTab(container, tabBody, store, yearDoc, departments, filteredReports);
  } else if (scUiState.subTab === 'shared_weeks') {
    renderSharedWeekFramesSubTab(container, tabBody, store, yearDoc, overview.reports);
  } else if (scUiState.subTab === 'framework') {
    renderYearFrameworkSubTab(tabBody, store, yearDoc);
  } else {
    renderShortCoursesComplianceSubTab(container, tabBody, store, yearDoc, overview);
  }
}

function renderCoursesByDepartmentSubTab(rootContainer, host, store, yearDoc, departments, filteredReports) {
  // Gruppér filtrerede kurser pr. kalenderuge så sideløbende kurser står samlet under hinanden!
  const byWeek = new Map();
  for (const rep of filteredReports) {
    const wkKey = rep.comp.weekKey || 'Uden dato';
    if (!byWeek.has(wkKey)) byWeek.set(wkKey, []);
    byWeek.get(wkKey).push(rep);
  }

  host.innerHTML = `
    <div class="card filter-bar" style="margin-bottom:.95rem;">
      <div class="filter-group">
        <span class="small muted" style="font-weight:700;">Afdeling:</span>
        <button type="button" class="chip chip-btn sc-dept-btn ${scUiState.departmentFilter === 'all' ? 'is-active-preset' : ''}" data-dept="all">
          Alle (${(yearDoc.courses || []).length})
        </button>
        ${departments
          .map((d) => {
            const cnt = (yearDoc.courses || []).filter((c) => c.department === d).length;
            return `
            <button type="button" class="chip chip-btn sc-dept-btn ${scUiState.departmentFilter === d ? 'is-active-preset' : ''}" data-dept="${escapeHtml(d)}">
              ${escapeHtml(d)} (${cnt})
            </button>
          `;
          })
          .join('')}
        <button type="button" class="prop-add-pill" id="btn-sc-new-dept" title="Opret en ny afdeling / sæsongruppe">+ Afdeling</button>
        <button type="button" class="btn btn-sm ${scUiState.editingDepartments ? 'btn-primary' : 'btn-outline'}" id="btn-sc-edit-depts" title="Omdøb, opret eller fjern afdelinger under ${escapeHtml(yearDoc.id)}">
          ✏️ Redigér afdelinger
        </button>
      </div>
      <span class="small muted">
        Klik på et kursus for at åbne skema, spor, krydsskema, modulbeskrivelser og QR-links.
      </span>
    </div>

    ${
      scUiState.editingDepartments
        ? `
      <div class="card sc-dept-editor-card" style="margin-bottom:1rem;padding:.85rem 1rem;background:#f8fafc;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.6rem;flex-wrap:wrap;">
          <div>
            <strong style="font-size:.88rem;">✏️ Afdelinger under ${escapeHtml(yearDoc.label)}</strong>
            <span class="small muted" style="margin-left:6px;">Omdøbning opdaterer automatisk alle kurser i afdelingen</span>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sc-close-dept-editor">Luk ✕</button>
        </div>

        <div style="display:flex;flex-direction:column;gap:.45rem;margin-bottom:.7rem;">
          ${
            departments.length === 0
              ? '<div class="small muted">Ingen afdelinger oprettet endnu.</div>'
              : departments
                  .map((d) => {
                    const cnt = (yearDoc.courses || []).filter((c) => c.department === d).length;
                    return `
                    <div class="sc-dept-edit-row" style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                      <input type="text" class="sc-dept-rename-inp" data-old-dept="${escapeHtml(d)}" value="${escapeHtml(d)}" aria-label="Afdelingsnavn" style="flex:1;min-width:210px;max-width:340px;font-size:.83rem;padding:.32rem .55rem;" />
                      <span class="badge badge-neutral">${cnt} ${cnt === 1 ? 'kursus' : 'kurser'}</span>
                      <button type="button" class="btn btn-sm btn-outline btn-sc-save-dept" data-old-dept="${escapeHtml(d)}">Gem navn</button>
                      <button type="button" class="btn btn-sm btn-danger-outline btn-sc-del-dept" data-del-dept="${escapeHtml(d)}" data-cnt="${cnt}" title="Fjern afdelingen">🗑 Fjern</button>
                    </div>
                  `;
                  })
                  .join('')
          }
        </div>

        <form id="form-sc-add-dept" class="inline-form" style="padding-top:.55rem;border-top:1px solid var(--border);">
          <input type="text" id="inp-sc-new-dept" placeholder="Ny afdeling (fx Vinterkurser 2027 eller Efterårskurser)..." required style="flex:1;min-width:220px;max-width:360px;font-size:.83rem;padding:.34rem .55rem;" />
          <button type="submit" class="btn btn-sm btn-primary">+ Opret afdeling</button>
        </form>
      </div>
    `
        : ''
    }

    ${
      filteredReports.length === 0
        ? `
      <div class="card empty-box">
        Ingen korte kurser i denne afdeling endnu — klik <strong>+ Nyt kort kursus</strong> eller <strong>↻ Synkronisér med Årsplan</strong> øverst.
      </div>
    `
        : [...byWeek.entries()]
            .map(([wkKey, wkReports]) => {
              const wkMatch = /^\d{4}-U(\d{2})$/.exec(wkKey);
              const wkNum = wkMatch
                ? Number(wkMatch[1])
                : wkReports[0]?.course?.startDate
                  ? getIsoWeekNumber(wkReports[0].course.startDate)
                  : null;
              const hasFrame = Boolean((yearDoc.sharedWeekFrames?.[wkKey]?.schedule || []).length > 0);
              return `
        <section class="sc-week-group">
          <div class="sc-week-group-head">
            <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">
              <strong>📅 ${wkNum ? `Uge ${wkNum}` : escapeHtml(wkKey)}</strong>
              <span class="badge badge-neutral">${wkReports.length} ${wkReports.length === 1 ? 'kursus' : 'sideløbende kurser'}</span>
              ${
                hasFrame
                  ? `<span class="badge badge-ok">🏡 Fælles ugeramme aktiv (${yearDoc.sharedWeekFrames[wkKey].schedule.length} fælles brikker)</span>`
                  : wkReports.length > 1
                    ? '<span class="small muted">Ingen fælles ugeramme lagt ind endnu</span>'
                    : ''
              }
            </div>
            ${
              wkKey !== 'Uden dato'
                ? `
              <button type="button" class="btn btn-sm btn-outline btn-sc-jump-wkframe" data-wkey="${escapeHtml(wkKey)}">
                🏡 ${hasFrame ? 'Redigér ugens fællesramme' : '+ Læg fælles måltider/samlinger for ugen'}
              </button>
            `
                : ''
            }
          </div>

          <div class="sc-courses-stack">
            ${wkReports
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
                        <span class="chip" style="margin:0;">${escapeHtml(course.department || '')}</span>
                        ${course.isFamilyCourse ? '<span class="badge badge-info">👨‍👩‍👧‍👦 Familiekursus</span>' : ''}
                        ${subTrackCnt > 0 ? `<span class="badge badge-neutral">🔀 ${subTrackCnt} spor</span>` : ''}
                        <span class="badge ${comp.allReadyForMinistry ? 'badge-ok' : 'badge-warn'}">
                          ${comp.completedStepsCount}/6 trin klar
                        </span>
                      </div>
                      <div class="small muted" style="margin-top:3px;">
                        🕒 ${escapeHtml(formatSpecialDateTimeSpan(course))} · Forv. ${course.expectedStudents || 0} kursister ·
                        ${teacherNames(course.leaders, store.state.teachers)}
                      </div>
                    </div>

                    <div class="sc-crc-actions">
                      <button type="button" class="btn btn-sm ${anyShare ? 'btn-primary' : 'btn-outline'} btn-sc-row-share" data-scid="${escapeHtml(course.id)}" title="QR-koder & direkte links (Skema, Moduloversigt & Ministerie-plan)">
                        📱 ${anyShare ? 'QR ✓' : 'QR / Del'}
                      </button>
                      <button type="button" class="btn btn-sm btn-outline btn-sc-row-print" data-scid="${escapeHtml(course.id)}" title="Udskriv kursets officielle indholdsplan med Ministerie-tjekliste">
                        🖨 PDF
                      </button>
                      <button type="button" class="btn btn-sm btn-primary btn-sc-row-open" data-scid="${escapeHtml(course.id)}">
                        Åbn &amp; planlæg →
                      </button>
                    </div>
                  </div>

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
  `;

  host.querySelectorAll('.sc-dept-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      scUiState.departmentFilter = /** @type {HTMLElement} */ (btn).dataset.dept || 'all';
      renderShortCoursesView(rootContainer, store);
    });
  });

  host.querySelector('#btn-sc-new-dept')?.addEventListener('click', () => {
    scUiState.editingDepartments = true;
    renderShortCoursesView(rootContainer, store);
    setTimeout(() => {
      const inp = /** @type {HTMLInputElement | null} */ (rootContainer.querySelector('#inp-sc-new-dept'));
      inp?.focus();
    }, 30);
  });

  host.querySelector('#btn-sc-edit-depts')?.addEventListener('click', () => {
    scUiState.editingDepartments = !scUiState.editingDepartments;
    renderShortCoursesView(rootContainer, store);
  });

  host.querySelector('#btn-sc-close-dept-editor')?.addEventListener('click', () => {
    scUiState.editingDepartments = false;
    renderShortCoursesView(rootContainer, store);
  });

  host.querySelector('#form-sc-add-dept')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-sc-new-dept'));
    const clean = (inp?.value || '').trim();
    if (!clean) return;
    await store.addShortCourseDepartment(yearDoc.id, clean);
    scUiState.departmentFilter = clean;
    showToast(`✓ Tilføjede afdelingen "${clean}"`);
  });

  const saveDeptRenameFromRow = async (rowEl, oldDept) => {
    const inp = /** @type {HTMLInputElement | null} */ (rowEl?.querySelector('.sc-dept-rename-inp'));
    const nextName = (inp?.value || '').trim();
    if (!oldDept || !nextName) return;
    if (nextName === oldDept) {
      showToast('Navnet er uændret');
      return;
    }
    const ok = await store.renameShortCourseDepartment(yearDoc.id, oldDept, nextName);
    if (ok) {
      if (scUiState.departmentFilter === oldDept) {
        scUiState.departmentFilter = nextName;
      }
      showToast(`✓ Omdøbte "${oldDept}" til "${nextName}"`);
    }
  };

  host.querySelectorAll('.btn-sc-save-dept').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const row = btn.closest('.sc-dept-edit-row');
      await saveDeptRenameFromRow(row, btn.dataset.oldDept || '');
    });
  });

  host.querySelectorAll('.sc-dept-rename-inp').forEach((el) => {
    el.addEventListener('keydown', async (ev) => {
      const ke = /** @type {KeyboardEvent} */ (ev);
      if (ke.key === 'Enter') {
        ke.preventDefault();
        const inp = /** @type {HTMLInputElement} */ (el);
        await saveDeptRenameFromRow(inp.closest('.sc-dept-edit-row'), inp.dataset.oldDept || '');
      }
    });
  });

  host.querySelectorAll('.btn-sc-del-dept').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const delDept = btn.dataset.delDept || '';
      const cnt = Number(btn.dataset.cnt || 0);
      if (!delDept) return;
      const otherDepts = departments.filter((x) => x !== delDept);
      const fallback = otherDepts[0] || (cnt > 0 ? 'Øvrige korte kurser' : '');
      if (cnt > 0) {
        const ok = confirm(
          `Afdelingen "${delDept}" har ${cnt} tilknyttede kurser.\n\nVil du fjerne afdelingen og flytte kurserne til "${fallback}"?`
        );
        if (!ok) return;
      }
      await store.deleteShortCourseDepartment(yearDoc.id, delDept, fallback);
      if (scUiState.departmentFilter === delDept) {
        scUiState.departmentFilter = 'all';
      }
      showToast(
        cnt > 0
          ? `🗑 Fjernede "${delDept}" og flyttede ${cnt} kurser til "${fallback}"`
          : `🗑 Fjernede afdelingen "${delDept}"`
      );
    });
  });

  host.querySelectorAll('.btn-sc-jump-wkframe').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      scUiState.selectedWeekKey = /** @type {HTMLElement} */ (btn).dataset.wkey || '';
      scUiState.subTab = 'shared_weeks';
      renderShortCoursesView(rootContainer, store);
    });
  });

  host.querySelectorAll('.btn-sc-row-share').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openShortCourseShareModal(store, /** @type {HTMLElement} */ (btn).dataset.scid || '', 'schedule');
    });
  });

  host.querySelectorAll('.btn-sc-row-print').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const scId = /** @type {HTMLElement} */ (btn).dataset.scid || '';
      const found = (yearDoc.courses || []).find((c) => c.id === scId);
      if (found) {
        openShortCourseOfficialPrint({
          yearDoc,
          courses: [found],
          teachersList: store.state.teachers
        });
      }
    });
  });

  host.querySelectorAll('.sc-course-row-card, .btn-sc-row-open').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest('.btn-sc-row-share, .btn-sc-row-print')) return;
      e.stopPropagation();
      const scId =
        /** @type {HTMLElement} */ (el).dataset.scid || /** @type {HTMLElement} */ (el).dataset.openSc || '';
      if (scId) {
        scUiState.selectedCourseId = scId;
        renderShortCoursesView(rootContainer, store);
      }
    });
  });
}

function renderSharedWeekFramesSubTab(rootContainer, host, store, yearDoc, allReports) {
  // Find alle unikke uger hvor der ligger korte kurser i dette skoleår
  const weekGroups = new Map();
  for (const rep of allReports) {
    const wkKey = computeShortCourseWeekKey(rep.course.startDate, rep.course.endDate);
    if (!wkKey) continue;
    if (!weekGroups.has(wkKey)) {
      weekGroups.set(wkKey, {
        weekKey: wkKey,
        weekNum: getIsoWeekNumber(rep.course.startDate) || 27,
        minStart: rep.course.startDate,
        maxEnd: rep.course.endDate,
        courses: []
      });
    }
    const g = weekGroups.get(wkKey);
    if (rep.course.startDate < g.minStart) g.minStart = rep.course.startDate;
    if (rep.course.endDate > g.maxEnd) g.maxEnd = rep.course.endDate;
    g.courses.push(rep.course);
  }

  const weekEntries = [...weekGroups.values()].sort((a, b) => a.minStart.localeCompare(b.minStart));
  if (weekEntries.length === 0) {
    host.innerHTML = `<div class="card empty-box">Opret mindst ét kort kursus med start- og slutdato for at lægge en fælles ugeramme.</div>`;
    return;
  }

  if (!scUiState.selectedWeekKey || !weekGroups.has(scUiState.selectedWeekKey)) {
    scUiState.selectedWeekKey = weekEntries[0].weekKey;
  }
  const activeWk = weekGroups.get(scUiState.selectedWeekKey);
  const frameObj = yearDoc.sharedWeekFrames?.[activeWk.weekKey] || {
    week: activeWk.weekNum,
    title: `Fælles ugeramme — Uge ${activeWk.weekNum}`,
    schedule: []
  };
  const customDays = buildDateRangeColumns(activeWk.minStart, activeWk.maxEnd) || [];

  host.innerHTML = `
    <div class="card" style="margin-bottom:.9rem;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
          <span class="small muted" style="font-weight:700;">Vælg kursusuge:</span>
          ${weekEntries
            .map((wg) => {
              const fCnt = (yearDoc.sharedWeekFrames?.[wg.weekKey]?.schedule || []).length;
              return `
              <button type="button" class="prop-tab sc-wkframe-tab ${wg.weekKey === activeWk.weekKey ? 'active is-live' : ''}" data-wkey="${escapeHtml(wg.weekKey)}">
                <span>🏡 Uge ${wg.weekNum} (${wg.courses.length} kurser)</span>
                <span class="prop-init">${fCnt} brikker</span>
              </button>
            `;
            })
            .join('')}
        </div>
        <span class="small muted">
          Nedarves automatisk på: <strong>${
            activeWk.courses
              .filter((c) => c.inheritSharedWeekFrame !== false)
              .map((c) => escapeHtml(c.title.split('(')[0].trim()))
              .join(' · ') || 'Ingen'
          }</strong>
        </span>
      </div>
    </div>

    <div class="card vsched-card-tight" id="sc-wkframe-editor-host"></div>
  `;

  host.querySelectorAll('.sc-wkframe-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      scUiState.selectedWeekKey = /** @type {HTMLElement} */ (btn).dataset.wkey || '';
      renderShortCoursesView(rootContainer, store);
    });
  });

  const insertSharedWeekStarter = async () => {
    const blocks = [];
    customDays.forEach((col, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === customDays.length - 1 && customDays.length >= 4;
      if (isFirst) {
        blocks.push(
          {
            id: `wf-d0-${idx}`,
            day: col.key,
            start: '18:00',
            end: '19:00',
            title: 'Aftensmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-v0-${idx}`,
            day: col.key,
            start: '19:15',
            end: '21:15',
            title: 'Fælles velkomst, højskolesang & rundvisning',
            type: 'undervisning',
            ubakPct: 100,
            color: '#7c3aed',
            textColor: '#ffffff',
            content:
              'Fælles opstart på højskoleugen med sang fra Højskolesangbogen, introduktion og præsentation af ugens lærere.'
          }
        );
      } else if (isLast) {
        blocks.push(
          {
            id: `wf-b9-${idx}`,
            day: col.key,
            start: '07:45',
            end: '08:30',
            title: 'Morgenmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-m9-${idx}`,
            day: col.key,
            start: '08:30',
            end: '10:15',
            title: 'Afsluttende morgensamling & farvelsang',
            type: 'undervisning',
            ubakPct: 100,
            color: '#a855f7',
            textColor: '#ffffff',
            content: 'Fælles afrunding og højskolesang på tværs af ugens hold før afrejse.'
          }
        );
      } else {
        blocks.push(
          {
            id: `wf-bf-${idx}`,
            day: col.key,
            start: '07:45',
            end: '08:30',
            title: 'Morgenmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-ms-${idx}`,
            day: col.key,
            start: '08:30',
            end: '09:15',
            title: 'Morgensamling & Fællessang',
            type: 'undervisning',
            ubakPct: 100,
            color: '#a855f7',
            textColor: '#ffffff',
            content: 'Fælles morgensamling med livsoplysende oplæg og sang fra Højskolesangbogen.'
          },
          {
            id: `wf-lu-${idx}`,
            day: col.key,
            start: '12:15',
            end: '13:15',
            title: 'Frokost',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-dn-${idx}`,
            day: col.key,
            start: '18:00',
            end: '19:00',
            title: 'Aftensmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-ev-${idx}`,
            day: col.key,
            start: '19:30',
            end: '21:15',
            title: 'Fælles højskoleaften / Foredrag & sang',
            type: 'undervisning',
            ubakPct: 100,
            color: '#7c3aed',
            textColor: '#ffffff',
            content: 'Fælles aftenprogram med foredrag, sang eller kulturelt samvær for alle ugens kursister.'
          }
        );
      }
    });
    await store.saveShortCourseSharedWeekFrame(yearDoc.id, activeWk.weekKey, {
      week: activeWk.weekNum,
      title: `Fælles ugeramme — Uge ${activeWk.weekNum}`,
      schedule: blocks
    });
    showToast(`🏡 Indsatte fælles ugeramme for Uge ${activeWk.weekNum}!`);
  };

  mountVisualScheduleEditor(host.querySelector('#sc-wkframe-editor-host'), {
    schedule: frameObj.schedule || [],
    mode: 'special',
    dayCount: customDays.length || 7,
    customDays,
    title: `Uge ${activeWk.weekNum} — Fælles ugeramme på tværs af sideløbende kurser`,
    subtitle: `${formatDanishDate(activeWk.minStart)} – ${formatDanishDate(activeWk.maxEnd)}`,
    semesterTitle: yearDoc.label,
    contextBadge: '🏡 Fælles ugeramme',
    contextTone: 'common',
    allowClearSchedule: true,
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash('schedule_blocks', label, `Uge ${activeWk.weekNum} Fællesramme`, {
        scopeKind: 'short_week_frame',
        yearId: yearDoc.id,
        weekKey: activeWk.weekKey,
        previousSchedule: prevBlocks
      });
    },
    moreMenuItems: [
      {
        label: '⚡ Indsæt standard højskole-ugeramme (måltider, morgensamling & aftener)',
        onClick: insertSharedWeekStarter
      }
    ],
    emptyStarterActions: [
      {
        label: '⚡ Indsæt fælles måltider, morgensamling & højskoleaftener',
        primary: true,
        onClick: insertSharedWeekStarter
      }
    ],
    teachersList: store.state.teachers,
    onChange: (newSched) =>
      store.saveShortCourseSharedWeekFrame(yearDoc.id, activeWk.weekKey, {
        week: activeWk.weekNum,
        schedule: newSched
      })
  });
}

function renderYearFrameworkSubTab(host, store, yearDoc) {
  host.innerHTML = `
    <div class="course-page">
      <div class="card">
        <div class="section-head" style="margin-bottom:.6rem;">
          <div>
            <h2 style="margin:0;">🏛️ Standard-indholdsplan &amp; Godkendelsesramme for ${escapeHtml(yearDoc.label)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Disse 5 generelle afsnit nedarves automatisk af <strong>alle korte højskolekurser i ${escapeHtml(yearDoc.id)}</strong> (og kan om nødvendigt overstyres på det enkelte kursus).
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

  const saveMeta = () => {
    const defApp =
      /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-sc-def-approver'))?.value || '';
    const delDt =
      /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-sc-deleg-date'))?.value || '';
    store.saveShortCourseYearFrameworkDocs(
      yearDoc.id,
      {},
      { defaultApprover: defApp.trim(), boardDelegationDate: delDt },
      false
    );
    showToast('✓ Opdaterede godkendelsesramme for korte kurser');
  };
  host.querySelector('#inp-sc-def-approver')?.addEventListener('change', saveMeta);
  host.querySelector('#inp-sc-deleg-date')?.addEventListener('change', saveMeta);

  bindRichEditors(host, (rteId, htmlVal) => {
    if (rteId.startsWith('rte-scyr-')) {
      const key = rteId.replace('rte-scyr-', '');
      store.saveShortCourseYearFrameworkDocs(yearDoc.id, { [key]: htmlVal }, {}, true);
    }
  });
}

function renderShortCoursesComplianceSubTab(rootContainer, host, store, yearDoc, overview) {
  host.innerHTML = `
    <div class="course-page">
      <div class="kpi-grid-3">
        <div class="card kpi-card ${overview.pendingCount === 0 && overview.totalCourses > 0 ? 'status-ok' : ''}">
          <div class="kpi-label">Korte kurser klar til ministeriet</div>
          <div class="kpi-value">${overview.readyCount}/${overview.totalCourses}</div>
          <div class="kpi-sub">${overview.pendingCount === 0 ? 'Alle korte kurser opfylder 10/10 lovkrav' : `${overview.pendingCount} kursus/kurser mangler punkter før kursusstart`}</div>
        </div>

        <div class="card kpi-card ${overview.shortHourlyPct <= 25 ? 'status-ok' : ''}">
          <div class="kpi-label">Lærerfordeling (Kun korte kurser)</div>
          <div class="kpi-value">${overview.shortFastPct}% faste</div>
          <div class="kpi-sub">${overview.shortFastHours} t. fastansatte · ${overview.shortHourlyHours} t. timelærere (${overview.shortHourlyPct}%)</div>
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
            <h2 style="margin:0;">⚖️ Tværgående lov- &amp; færdighedstjek (${escapeHtml(yearDoc.label)})</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Klik på en række for at åbne kurset og færdiggøre eventuelle manglende punkter.</p>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btn-sc-comp-print-all">
            🖨 Udskriv hele skoleårets korte-kursus indholdsplan
          </button>
        </div>

        <div class="table-wrap">
          <table style="font-size:.82rem;">
            <thead>
              <tr>
                <th>Kort kursus</th>
                <th>Afdeling &amp; Datoer</th>
                <th>Døgn / Tilskud</th>
                <th>UV-timer (Krav)</th>
                <th>Krydsskema-dage</th>
                <th>UBAK (Worst)</th>
                <th>Moduler beskrevet</th>
                <th>Faste lærere</th>
                <th>Godkendt</th>
              </tr>
            </thead>
            <tbody>
              ${overview.reports
                .map(
                  ({ course, comp }) => `
                <tr class="clickable-row" data-jump-sc="${escapeHtml(course.id)}">
                  <td><strong>${escapeHtml(course.icon || '☀️')} ${escapeHtml(course.title)}</strong></td>
                  <td>${escapeHtml(course.department)}<br/><span class="small muted">${escapeHtml(course.startDate)} – ${escapeHtml(course.endDate)}</span></td>
                  <td>${comp.courseDays} d. (${String(comp.subsidyWeeks).replace('.', ',')} u.)</td>
                  <td><span class="badge ${comp.hoursOk ? 'badge-ok' : 'badge-warn'}">${comp.minHoursTrack.kryds.uvHours} / ${comp.reqHours} t.</span></td>
                  <td><span class="badge ${comp.daysOk ? 'badge-ok' : 'badge-warn'}">${comp.minDaysTrack.kryds.effectiveTeachingDays} / ${comp.reqDays} d.</span></td>
                  <td><span class="badge ${comp.ubakOk ? 'badge-ok' : 'badge-warn'}">${comp.worstUbakTrack.kryds.ubakPct}%</span></td>
                  <td><span class="badge ${comp.allModulesDescribed ? 'badge-ok' : 'badge-neutral'}">${comp.describedUvModulesCount}/${comp.uvModulesCount}</span></td>
                  <td>${comp.fastTeacherPct}%</td>
                  <td>${comp.approvedBeforeStart ? '<span class="badge badge-ok">✓ Ja</span>' : '<span class="badge badge-warn">Mangler</span>'}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  host.querySelector('#btn-sc-comp-print-all')?.addEventListener('click', () => {
    openShortCourseOfficialPrint({
      yearDoc,
      courses: yearDoc.courses || [],
      teachersList: store.state.teachers,
      headingLabel: yearDoc.label
    });
  });

  host.querySelectorAll('[data-jump-sc]').forEach((row) => {
    row.addEventListener('click', () => {
      scUiState.selectedCourseId = /** @type {HTMLElement} */ (row).dataset.jumpSc || null;
      scUiState.subTab = 'courses';
      renderShortCoursesView(rootContainer, store);
    });
  });
}
