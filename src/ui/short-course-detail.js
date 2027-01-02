import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { filterEligiblePlanModules, renderModulePlanFilterPillsHtml } from './module-plan-filter.js';
/**
 * Enkeltkursus-arbejdsrum for et Kort Højskolekursus (`src/ui/short-course-detail.js`).
 * - Stamdata, datoer, afdeling, familiekursus-flag, ansvarlige lærere & godkendelse.
 * - Valgfri arv fra `🏡 Fælles ugeramme` (når flere sommerkurser kører sideløbende i samme uge).
 * - Overordnet kursusbeskrivelse, links, Visuel skemaeditor (`▦ Skema | ☰ Liste`), Skemaeksempler & Spor (fx Voksne / Børn).
 * - Live officielt Krydsskema + 10-punkts Ministerie-tjekliste.
 * - Modul-indholdsplan for alle skemaets punkter (UV vs. Pæd. samvær, UBAK-%, lærere, beskrivelse & links) med kirurgisk auto-gem.
 * - Skoleårets generelle rammer med 1-klik mulighed for at overstyre enkelte afsnit specifikt på dette kursus.
 */

import { presenceService } from '../data/presence-service.js';
import {
  buildDateRangeColumns,
  formatDanishDate,
  formatShortDayMonth,
  formatSpecialDateTimeSpan,
  isCompleteIsoDate,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import {
  buildCombinedShortCourseTeachers,
  buildCourseCommonWithSharedWeekFrame,
  evaluateShortCourseCompliance,
  isSharedFrameActiveForCourse
} from '../domain/short-courses-engine.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import {
  bindProposalsBar,
  createProposalFromImportedSchedule,
  getSelectedProposalId,
  promptAndCreateScheduleProposal,
  promptAndRenameLiveSchedule,
  renderProposalsBarHtml
} from './proposals-bar.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { bindShortCourseModTeacherPicker } from './sc-mod-teacher-picker.js';
import { openShortCourseShareModal } from './share-modal.js';
import { openShortCourseOfficialPrint } from './short-course-print.js';
import {
  bindSpecialWeekSubTracksEvents,
  buildPresentationSubTrackOptions,
  promptAndCreateSubTrack,
  renderSpecialWeekSubTracksBarHtml,
  resolveActiveSpecialWeekTrackContext,
  setSelectedSpecialWeekSubTrack
} from './special-week-tracks-bar.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import {
  escapeHtml,
  fdStr,
  renderShareButtonInnerHtml,
  showToast,
  showUndoToast,
  teacherNames
} from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

const CHEVRON_SVG =
  '<span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>';

const scMetaOpenMap = new Map();
const scModExplicitCollapsed = new Map();
let scModAllCollapsed = false;
/** @type {Set<string>} */
const activeDocOverrideEditors = new Set();

function isScModCollapsed(bid) {
  if (scModExplicitCollapsed.has(bid)) return scModExplicitCollapsed.get(bid);
  return scModAllCollapsed;
}

/**
 * Renderer detaljevisningen for ét kort højskolekursus.
 */
export function renderShortCourseDetailView({
  container,
  store,
  yearDoc,
  course,
  onBackToList,
  onOpenSharedWeekFrame,
  onCreateSharedWeekFrame = null
}) {
  presenceService.updateLocalContext({
    semId: yearDoc.id,
    view: 'shortcourses',
    entityId: course.id
  });

  const combinedTeachers = buildCombinedShortCourseTeachers(store.state.teachers, yearDoc);
  const comp = evaluateShortCourseCompliance(course, yearDoc, combinedTeachers);
  const metaIsOpen = Boolean(scMetaOpenMap.get(course.id));
  const fullDateTimeTxt = formatSpecialDateTimeSpan(course);
  const courseLinks = normalizeLinksArray(course.links);
  const anyShareActive = Boolean(
    course.shares?.schedule?.enabled || course.shares?.lessons?.enabled || course.shares?.ministry?.enabled
  );

  const parallelInSameWeek = (yearDoc.courses || []).filter(
    (other) =>
      other.id !== course.id &&
      comp.weekKey &&
      other.startDate &&
      formatDanishDate(other.startDate) &&
      other.startDate.slice(0, 8) === course.startDate.slice(0, 8)
  );

  container.innerHTML = `
    <div class="course-page">
      <!-- TOP-NAVIGATION & HOVEDHANDLINGER -->
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sc-back">← Tilbage til korte kurser (${escapeHtml(yearDoc.id)})</button>
          <div style="display:flex;align-items:center;gap:.5rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">${escapeHtml(course.icon || '☀️')} ${escapeHtml(course.title)}</h1>
            <span class="chip">${comp.weekNum ? `📅 Uge ${comp.weekNum}` : escapeHtml(yearDoc.label)}</span>
            <span class="badge ${comp.allReadyForMinistry ? 'badge-ok' : 'badge-warn'}">
              ${comp.allReadyForMinistry ? '✓ 10/10 lovkrav opfyldt' : `${comp.ministryChecklist.filter((m) => m.ok).length}/10 lovkrav opfyldt`}
            </span>
            ${course.isFamilyCourse ? '<span class="badge badge-info">👨‍👩‍👧‍👦 Familiekursus</span>' : ''}
          </div>
          <p class="subtitle">
            ${escapeHtml(fullDateTimeTxt)} · <strong>${comp.courseDays} døgn (${String(comp.subsidyWeeks).replace('.', ',')} tilskudsuge)</strong> ·
            Krav: min. ${comp.reqHours} UV-timer &amp; ${comp.reqDays} hele dage
          </p>
        </div>

        <div class="head-actions" style="margin-left:auto;">
          ${renderLivePresenceHostHtml({ semId: yearDoc.id, view: 'shortcourses', entityId: course.id })}
          <button type="button"
                  class="btn btn-sm ${comp.approvedBeforeStart ? 'btn-outline' : 'btn-primary'}"
                  id="btn-sc-quick-approve"
                  title="${comp.approvedBeforeStart ? `Godkendt ${formatDanishDate(course.approvedDate)} af ${course.approvedBy || yearDoc.defaultApprover}` : 'Registrér godkendelse af indholdsplanen før kursusstart'}">
            ${comp.approvedBeforeStart ? `✓ Godkendt (${escapeHtml(formatDanishDate(course.approvedDate))})` : '✍️ Godkend indholdsplan'}
          </button>
          <button type="button" class="btn btn-sm ${anyShareActive ? 'btn-primary' : 'btn-outline'}" id="btn-sc-open-shares" title="Del kursusskema, moduloversigt eller ministerieplan via link og QR">
            ${renderShareButtonInnerHtml(anyShareActive, 'Del')}
          </button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sc-print-official">
            🖨 Officiel PDF
          </button>
        </div>
      </div>

      <!-- 1. STAMDATA, DATOER, AFDELING & ANSVARLIGE LÆRERE -->
      <details class="card collapsible-card" id="sc-meta-details" ${metaIsOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Stamdata, Datoer &amp; Kursusledere</span>
            <span class="chip sw-dt-summary-chip">🕒 ${escapeHtml(fullDateTimeTxt)}</span>
            <span class="chip">Fastansatte: <strong>${comp.fastTeacherPct}%</strong></span>
            ${teacherNames(course.leaders, combinedTeachers)}
          </div>
          <div class="summary-right-tools">
            ${CHEVRON_SVG}
          </div>
        </summary>

        <form id="sc-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label style="grid-column: span 2;">Kursustitel
              <input type="text" name="title" value="${escapeHtml(course.title)}" required />
            </label>
            <div style="display:grid;grid-template-columns:1fr 68px;gap:.45rem;">
              <label>Forventet elevtal
                <input type="number" name="expectedStudents" min="1" max="400" value="${Number(course.expectedStudents || 35)}" />
              </label>
              <label>Ikon
                <input type="text" name="icon" value="${escapeHtml(course.icon || '☀️')}" style="text-align:center;" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Startdato (Ankomst)
                <input type="date" name="startDate" value="${escapeHtml(course.startDate || '')}" />
              </label>
              <label>Ankomst-tid
                <input type="time" name="startTime" value="${escapeHtml(course.startTime || '15:00')}" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Slutdato (Afrejse)
                <input type="date" name="endDate" value="${escapeHtml(course.endDate || '')}" />
              </label>
              <label>Afrejse-tid
                <input type="time" name="endTime" value="${escapeHtml(course.endTime || '10:00')}" />
              </label>
            </div>

            <div style="display:grid;grid-template-columns:1fr 135px;gap:.45rem;">
              <label>Godkendt af
                <input type="text" name="approvedBy" value="${escapeHtml(course.approvedBy || yearDoc.defaultApprover || '')}" placeholder="Fx Søren Steiniche (Forstander)" />
              </label>
              <label>Godkendt dato
                <input type="date" name="approvedDate" value="${escapeHtml(course.approvedDate || '')}" />
              </label>
            </div>
          </div>

          <div style="margin:.35rem 0 .5rem;">
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="isFamilyCourse" ${course.isFamilyCourse ? 'checked' : ''} />
              <span>👨‍👩‍👧‍👦 <strong>Familiekursus</strong> (børn/unge deltager sammen med voksne — kræver særskilt voksen- og børnespor i skemaet jf. § 13 stk. 2)</span>
            </label>
          </div>

          <div class="teacher-picker" style="margin-bottom:.45rem;">
            ${renderTeacherMultiSelectHtml({
              fieldName: 'leaders',
              selectedIds: course.leaders || [],
              teachers: combinedTeachers,
              label: 'Kursusledere & tilknyttede undervisere på kurset',
              placeholder: 'Søg lærer på navn eller initialer...'
            })}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.55rem;border-top:1px solid var(--border);flex-wrap:wrap;gap:.5rem;">
            <span class="small muted">✓ Stamdata og lærere auto-gemmes løbende.</span>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-delete-sc">🗑 Flyt kursus til papirkurv</button>
          </div>
        </form>
      </details>

      <!-- 1B. VALGFRIE FÆLLESRAMMER FRA KURSETS UGE + KURSETS DOKUMENTER/LINKS -->
      <div class="card sw-week-links-bar">
        <div class="sw-wlb-row" style="justify-content:space-between;">
          <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
            <span class="sw-wlb-label">🏡 Fællesrammer (${comp.weekNum ? `Uge ${comp.weekNum}` : escapeHtml(comp.weekKey || 'Uge')}):</span>
            ${
              (comp.weekFrames || []).length === 0
                ? `<span class="small muted">Ingen fællesrammer oprettet for ugen endnu${parallelInSameWeek.length > 0 ? ` (${parallelInSameWeek.length} sideløbende kurser i ugen)` : ''}</span>`
                : (comp.weekFrames || [])
                    .map((fr) => {
                      const isOn = isSharedFrameActiveForCourse(course, fr);
                      return `
                      <span style="display:inline-flex;align-items:center;gap:2px;">
                        <button type="button"
                                class="sc-frame-toggle-chip btn-sc-det-toggle-frame ${isOn ? 'is-on' : 'is-off'}"
                                data-frid="${escapeHtml(fr.id)}"
                                title="${isOn ? 'Klik for at slå denne fællesramme fra på kurset' : 'Klik for at arve denne fællesramme på kurset'}">
                          <span>${isOn ? '✓' : '○'} ${escapeHtml(fr.icon || '🏡')} ${escapeHtml(fr.name)} (${(fr.schedule || []).length})</span>
                        </button>
                        <button type="button"
                                class="btn-icon-subtle btn-sc-det-edit-frame"
                                data-frid="${escapeHtml(fr.id)}"
                                title="Åbn og redigér '${escapeHtml(fr.name)}'"
                                style="font-size:.78rem;padding:2px 5px;">✎</button>
                      </span>
                    `;
                    })
                    .join('')
            }
            ${
              comp.excludedSharedBlocks.length > 0
                ? comp.excludedSharedBlocks
                    .map(
                      (eb) => `
              <button type="button" class="chip chip-btn btn-restore-wkframe-blk" data-sbid="${escapeHtml(eb.id)}" style="margin:0;" title="Gendan enkelt undtaget fællesmodul på dette kursus">
                ↺ ${escapeHtml(eb.start)} ${escapeHtml(eb.title)}
              </button>
            `
                    )
                    .join('')
                : ''
            }
          </div>
          ${
            comp.weekKey
              ? `
            <button type="button" class="prop-add-pill" id="btn-sc-create-wkframe">
              + Fællesramme i Uge ${comp.weekNum || ''}
            </button>
          `
              : ''
          }
        </div>

        <div class="sw-wlb-row" style="margin-top:.5rem;padding-top:.5rem;border-top:1px solid var(--color-border-subtle);">
          <span class="sw-wlb-label">🔗 Dokumenter &amp; links til kurset:</span>
          <div class="les-links-chips" id="sc-links-chips">
            ${
              courseLinks.length > 0
                ? renderLinksChipsHtml(courseLinks, { addMoreTitle: 'Tilføj endnu et link' })
                : '<span class="small muted">Ingen links endnu (fx velkomstbrev, pakkeliste, rutekort)</span>'
            }
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sc-toggle-link-adder" style="margin-left:auto;">+ 🔗 Tilføj link</button>
        </div>
        <div class="les-link-adder hidden" id="sc-link-adder" style="margin-top:.45rem;">
          <input type="url" id="sc-link-url" class="les-link-url-inp" placeholder="Indsæt URL..." />
          <input type="text" id="sc-link-lbl" class="les-link-lbl-inp" placeholder="Titel (fx 'Velkomstbrev & pakkeliste')" />
          <button type="button" class="btn btn-sm btn-primary" id="btn-sc-commit-link">Tilføj</button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sc-cancel-link">✕</button>
        </div>
      </div>

      <!-- 2. OVERORDNET BESKRIVELSE AF KURSETS INDHOLD & SIGTE -->
      <section class="card">
        ${createRichEditorHtml(
          'rte-sc-overview',
          'Overordnet beskrivelse af kursets indhold, form & almene perspektiv (UBAK)',
          'Indgår øverst i kursets officielle indholdsplan til ministeriet og kursisterne',
          course.overviewHtml || '',
          'Beskriv kursets overordnede tema, arbejdsformer og hvordan undervisningen har bred almen karakter...'
        )}
      </section>

      <!-- 3, 4 & 5. INTERAKTIV SKEMA-, KRYDSSKEMA- & MODUL-ZONE (Lynhurtig isoleret opdatering ved spor-/forslagsskift) -->
      <div id="sc-interactive-zone" class="course-page"></div>

      <!-- 6. GENERELLE ÅRSRAMMER (ARVER FRA SKOLEÅRET — KAN OVERSTYRES PR. KURSUS) -->
      <details class="card collapsible-card" ${comp.effectiveDocs.some((d) => d.isOverridden) ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🏛️ Generelle rammer for indholdsplanen (Arver fra ${escapeHtml(yearDoc.label)})</span>
            <span class="badge ${comp.effectiveDocs.every((d) => d.hasContent) ? 'badge-ok' : 'badge-warn'}">
              ${comp.effectiveDocs.filter((d) => d.hasContent).length}/5 udfyldt
            </span>
            ${
              comp.effectiveDocs.some((d) => d.isOverridden)
                ? `<span class="badge badge-info">${comp.effectiveDocs.filter((d) => d.isOverridden).length} tilpasset på dette kursus</span>`
                : '<span class="small muted">Bruger skoleårets standardtekster — fold ud hvis dette kursus skal overstyre et afsnit</span>'
            }
          </div>
          ${CHEVRON_SVG}
        </summary>
        <div class="collapsible-body">
          <div style="display:flex;flex-direction:column;gap:.75rem;">
            ${comp.effectiveDocs
              .map((sec) => {
                const editorKey = `${course.id}::${sec.key}`;
                const isEditingOverride = sec.isOverridden || activeDocOverrideEditors.has(editorKey);
                return `
                <div class="sc-doc-override-box ${sec.isOverridden ? 'is-overridden' : ''}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.35rem;">
                    <div>
                      <strong>${escapeHtml(sec.title)}</strong>
                      <span class="small muted">(${escapeHtml(sec.lawRef)})</span>
                      ${
                        sec.isOverridden
                          ? '<span class="badge badge-info" style="margin-left:.35rem;">Tilpasset dette kursus</span>'
                          : '<span class="badge badge-neutral" style="margin-left:.35rem;">Arver årsstandard</span>'
                      }
                    </div>
                    ${
                      isEditingOverride
                        ? `
                      <button type="button" class="btn btn-sm btn-outline btn-sc-reset-doc-override" data-dkey="${escapeHtml(sec.key)}">
                        ↺ Brug skoleårets standardtekst igen
                      </button>
                    `
                        : `
                      <button type="button" class="btn btn-sm btn-outline btn-sc-start-doc-override" data-dkey="${escapeHtml(sec.key)}">
                        ✏️ Overstyr kun for dette kursus
                      </button>
                    `
                    }
                  </div>
                  ${
                    isEditingOverride
                      ? createRichEditorHtml(
                          `rte-sc-doc-${sec.key}`,
                          '',
                          sec.hint,
                          sec.html,
                          'Skriv kursusspecifik tekst her...'
                        )
                      : `<div class="small muted sc-inherited-doc-preview">${sanitizeHtmlBasic(sec.html) || '<em>Ikke udfyldt på skoleåret endnu.</em>'}</div>`
                  }
                </div>
              `;
              })
              .join('')}
          </div>
        </div>
      </details>

      <!-- 7. INTERNE ARBEJDSNOTER -->
      <details class="card collapsible-card internal-notes-card">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter &amp; praktisk logistik</span>
            <span class="badge badge-neutral">Udelades fra ministerie-PDF &amp; QR-links</span>
          </div>
          ${CHEVRON_SVG}
        </summary>
        <div class="collapsible-body">
          <textarea id="sc-internal-notes" rows="4" class="full-w" placeholder="Interne noter om indkvartering, udstyr, bus, budget eller evaluering til næste sommer...">${escapeHtml(course.internalNotes || '')}</textarea>
        </div>
      </details>
    </div>
  `;

  // Bind top knapper
  container.querySelector('#btn-sc-back')?.addEventListener('click', () => {
    flushAllPendingSaves();
    onBackToList();
  });

  container.querySelector('#btn-sc-open-shares')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openShortCourseShareModal(store, course.id, 'schedule');
  });

  container.querySelector('#btn-sc-print-official')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const freshCourse = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
    openShortCourseOfficialPrint({
      yearDoc: store.getShortCourseYear(),
      courses: [freshCourse],
      teachersList: buildCombinedShortCourseTeachers(store.state.teachers, store.getShortCourseYear())
    });
  });

  container.querySelector('#btn-sc-quick-approve')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const defApprover =
      course.approvedBy ||
      comp.seasonDefaultApprover ||
      yearDoc.defaultApprover ||
      'Søren Steiniche (Forstander)';
    const todayIso = new Date().toISOString().slice(0, 10);
    const defaultDate = course.startDate && todayIso > course.startDate ? course.startDate : todayIso;
    const who = prompt('Godkendt af (navn og titel):', defApprover);
    if (!who || !who.trim()) return;
    const dt = prompt(
      'Godkendelsesdato (ÅÅÅÅ-MM-DD — skal ligge senest på kursusstart):',
      course.approvedDate || defaultDate
    );
    if (!dt || !isCompleteIsoDate(dt.trim())) return;
    await store.updateShortCourse(course.id, { approvedBy: who.trim(), approvedDate: dt.trim() }, false);
    showToast('✓ Indholdsplanen er markeret som godkendt!');
  });

  // Bind Stamdata
  const metaDetails = container.querySelector('#sc-meta-details');
  if (metaDetails instanceof HTMLDetailsElement) {
    metaDetails.addEventListener('toggle', () => scMetaOpenMap.set(course.id, metaDetails.open));
  }
  const metaForm = /** @type {HTMLFormElement | null} */ (container.querySelector('#sc-meta-form'));
  bindTeacherMultiSelects(metaForm);

  const saveMetaNow = (silent = false) => {
    if (!metaForm) return;
    const fd = new FormData(metaForm);
    const rawS = fdStr(fd, 'startDate').trim();
    const rawE = fdStr(fd, 'endDate').trim();
    const rawAp = fdStr(fd, 'approvedDate').trim();
    store.updateShortCourse(
      course.id,
      {
        title: fdStr(fd, 'title').trim() || course.title,
        expectedStudents: Number(fd.get('expectedStudents') || 35),
        icon: fdStr(fd, 'icon').trim() || '☀️',
        startDate: isCompleteIsoDate(rawS) ? rawS : course.startDate,
        endDate: isCompleteIsoDate(rawE) ? rawE : course.endDate,
        startTime: fdStr(fd, 'startTime') || '15:00',
        endTime: fdStr(fd, 'endTime') || '10:00',
        approvedBy: fdStr(fd, 'approvedBy').trim(),
        approvedDate: rawAp === '' || isCompleteIsoDate(rawAp) ? rawAp : course.approvedDate,
        isFamilyCourse: fd.get('isFamilyCourse') === 'on',
        leaders: fd.getAll('leaders')
      },
      silent
    );
  };
  metaForm?.addEventListener('submit', (e) => e.preventDefault());
  metaForm?.addEventListener('change', (e) => {
    if (/** @type {HTMLElement} */ (e.target).classList.contains('tms-search-inp')) return;
    if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) scMetaOpenMap.set(course.id, true);
    saveMetaNow(false);
  });

  container.querySelector('#btn-delete-sc')?.addEventListener('click', async () => {
    if (!confirm(`Vil du flytte "${course.title}" til Papirkurven?`)) return;
    const trash = await store.deleteShortCourse(course.id);
    onBackToList();
    showUndoToast(
      `🗑 "${course.title}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  });

  // Fællesramme toggles & redigering
  container.querySelectorAll('.btn-sc-det-toggle-frame').forEach((el) => {
    el.addEventListener('click', async () => {
      flushAllPendingSaves();
      const btn = /** @type {HTMLElement} */ (el);
      const frId = btn.dataset.frid || '';
      if (!frId || !comp.weekKey) return;
      await store.toggleShortCourseSharedFrame(course.id, comp.weekKey, frId);
    });
  });
  container.querySelectorAll('.btn-sc-det-edit-frame').forEach((el) => {
    el.addEventListener('click', () => {
      flushAllPendingSaves();
      const btn = /** @type {HTMLElement} */ (el);
      if (onOpenSharedWeekFrame && comp.weekKey) {
        onOpenSharedWeekFrame(comp.weekKey, btn.dataset.frid || '');
      }
    });
  });
  container.querySelector('#btn-sc-create-wkframe')?.addEventListener('click', () => {
    flushAllPendingSaves();
    if (typeof onCreateSharedWeekFrame === 'function' && comp.weekKey) {
      onCreateSharedWeekFrame(comp.weekKey, comp.weekNum || 27);
    } else if (onOpenSharedWeekFrame && comp.weekKey) {
      onOpenSharedWeekFrame(comp.weekKey, '');
    }
  });
  container.querySelectorAll('.btn-restore-wkframe-blk').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.restoreSharedWeekBlockOnShortCourse(
        course.id,
        /** @type {HTMLElement} */ (btn).dataset.sbid || ''
      );
      showToast('↺ Gendannede fællesmodul på kurset');
    });
  });

  // Kursus-links
  const linkAdder = container.querySelector('#sc-link-adder');
  const urlInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#sc-link-url'));
  const lblInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#sc-link-lbl'));
  container.querySelector('#btn-sc-toggle-link-adder')?.addEventListener('click', () => {
    linkAdder?.classList.toggle('hidden');
    if (!linkAdder?.classList.contains('hidden')) urlInp?.focus();
  });
  container
    .querySelector('#btn-sc-cancel-link')
    ?.addEventListener('click', () => linkAdder?.classList.add('hidden'));
  container.querySelector('#btn-sc-commit-link')?.addEventListener('click', async () => {
    let u = (urlInp?.value || '').trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
    const lbl = (lblInp?.value || '').trim() || deriveLinkLabel(u);
    const fresh = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
    await store.updateShortCourse(course.id, {
      links: normalizeLinksArray([...(fresh.links || []), { url: u, label: lbl }])
    });
    showToast(`🔗 Link "${lbl}" tilføjet`);
  });
  container.querySelector('#sc-links-chips')?.addEventListener('click', async (e) => {
    const rem = /** @type {HTMLElement} */ (e.target).closest('.les-link-remove');
    if (rem) {
      const idx = Number(/** @type {HTMLElement} */ (rem).dataset.lidx);
      const fresh = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
      await store.updateShortCourse(course.id, {
        links: normalizeLinksArray(fresh.links).filter((_, i) => i !== idx)
      });
    } else if (/** @type {HTMLElement} */ (e.target).closest('.les-link-add-more')) {
      linkAdder?.classList.remove('hidden');
      urlInp?.focus();
    }
  });

  // Rich Editors (Overordnet kursusbeskrivelse + evt. overstyrede årsrammer)
  bindRichEditors(container, (rteId, val) => {
    if (rteId === 'rte-sc-overview') {
      store.updateShortCourse(course.id, { overviewHtml: val }, true);
      return;
    }
    if (rteId.startsWith('rte-sc-doc-')) {
      const dKey = rteId.replace('rte-sc-doc-', '');
      const fresh = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
      store.updateShortCourse(
        course.id,
        { docOverrides: { ...(fresh.docOverrides || {}), [dKey]: val } },
        true
      );
    }
  });

  container.querySelectorAll('.btn-sc-start-doc-override').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const dKey = /** @type {HTMLElement} */ (btn).dataset.dkey || '';
      activeDocOverrideEditors.add(`${course.id}::${dKey}`);
      const fresh = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
      const seedHtml = yearDoc.yearDocs?.[dKey] || '';
      await store.updateShortCourse(
        course.id,
        { docOverrides: { ...(fresh.docOverrides || {}), [dKey]: seedHtml } },
        false
      );
    });
  });

  container.querySelectorAll('.btn-sc-reset-doc-override').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const dKey = /** @type {HTMLElement} */ (btn).dataset.dkey || '';
      activeDocOverrideEditors.delete(`${course.id}::${dKey}`);
      const fresh = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
      const nextOv = { ...(fresh.docOverrides || {}) };
      delete nextOv[dKey];
      await store.updateShortCourse(course.id, { docOverrides: nextOv }, false);
      showToast('↺ Bruger igen skoleårets standardtekst');
    });
  });

  // Interne noter
  const notesEl = /** @type {HTMLTextAreaElement | null} */ (container.querySelector('#sc-internal-notes'));
  let notesDirty = false;
  let notesTimer = null;
  const flushScNotes = () => {
    if (!notesDirty || !notesEl || !document.body.contains(notesEl)) return;
    clearTimeout(notesTimer);
    notesDirty = false;
    store.updateShortCourse(course.id, { internalNotes: notesEl.value }, true);
  };
  registerPendingFlush(flushScNotes, 'sc::notes');
  notesEl?.addEventListener('input', () => {
    notesDirty = true;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(flushScNotes, 500);
  });
  notesEl?.addEventListener('change', flushScNotes);

  // Monter den interaktive Skema-, Krydsskema- & Modul-zone
  const zoneEl = /** @type {HTMLElement} */ (container.querySelector('#sc-interactive-zone'));
  mountShortCourseInteractiveZone({
    zoneEl,
    store,
    courseId: course.id,
    onOpenSharedWeekFrame
  });
}

function mountShortCourseInteractiveZone({ zoneEl, store, courseId, onOpenSharedWeekFrame }) {
  if (!zoneEl) return;
  const yrDoc = store.getShortCourseYear();
  const course = (yrDoc?.courses || []).find((c) => c.id === courseId);
  if (!yrDoc || !course) return;

  const customDays = buildDateRangeColumns(course.startDate, course.endDate) || [];
  const scProposals = course.proposals || [];
  const activePropId = getSelectedProposalId('short_course', course.id, scProposals);
  const activeProp = activePropId ? scProposals.find((p) => p.id === activePropId) : null;

  const { mergedCommon, weekKey } = buildCourseCommonWithSharedWeekFrame(
    course,
    yrDoc,
    customDays,
    activeProp ? activeProp.schedule || [] : null
  );

  const trackCtx = resolveActiveSpecialWeekTrackContext(course, mergedCommon, customDays);
  const shownSchedule = trackCtx.editorSchedule;
  const nonPauseModules = filterEligiblePlanModules(shownSchedule);
  const combinedTeachers = buildCombinedShortCourseTeachers(store.state.teachers, yrDoc);
  const comp = evaluateShortCourseCompliance(course, yrDoc, combinedTeachers);

  const activeKrydsReport =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? comp.trackReports.find((r) => r.trackId === trackCtx.activeSubTrack.id) || comp.trackReports[0]
      : comp.trackReports[0];

  const rerenderZone = () =>
    mountShortCourseInteractiveZone({ zoneEl, store, courseId, onOpenSharedWeekFrame });
  const tMap = new Map(combinedTeachers.map((t) => [t.id, t]));
  const primaryLeaders = (course.leaders || []).map((id) => tMap.get(id)).filter(Boolean);
  const allActiveTeachers = combinedTeachers.filter(
    (t) => !t.archived && !t.mergedInto && !String(t.role || '').startsWith('calendar_')
  );
  const chipPool = primaryLeaders.length > 0 ? primaryLeaders : allActiveTeachers.slice(0, 8);

  const isOnStaffOnlyTrack = Boolean(trackCtx.mode === 'track' && trackCtx.activeSubTrack?.staffOnly);

  zoneEl.innerHTML = `
    <!-- 3. VISUEL SKEMAEDITOR MED FÆLLES UGERAMME, SPOR & SKEMAFORSLAG -->
    <div class="card vsched-card-tight">
      <div id="sc-subtracks-host">${renderSpecialWeekSubTracksBarHtml(course, trackCtx, combinedTeachers, customDays, activeProp ? activeProp.name : '')}</div>
      <div id="sc-proposals-host">${
        trackCtx.mode === 'common'
          ? renderProposalsBarHtml({
              targetKind: 'short_course',
              targetId: course.id,
              proposals: scProposals,
              activeProposalId: activePropId,
              liveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Kursusskema',
              liveScheduleName: course.liveScheduleName || '',
              scopePrefix: trackCtx.hasTracks ? '🌐 Fællesskema:' : '📋 Skema:',
              hideWhenEmpty: true
            })
          : ''
      }</div>
      <div id="sc-vsched-host"></div>
    </div>

    <!-- 4. LIVE OFFICIELT KRYDSSKEMA & MINISTERIE-TJEKLISTE -->
    <details class="card collapsible-card" open>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">✕ Krydsskema &amp; Ministerie-tjek (${escapeHtml(activeKrydsReport.trackName)})</span>
          <span class="badge ${activeKrydsReport.kryds.uvHours >= comp.reqHours ? 'badge-ok' : 'badge-warn'}">
            ${activeKrydsReport.kryds.uvHours} / ${comp.reqHours} UV-timer
          </span>
          <span class="badge ${activeKrydsReport.kryds.effectiveTeachingDays >= comp.reqDays ? 'badge-ok' : 'badge-warn'}">
            ${activeKrydsReport.kryds.effectiveTeachingDays} / ${comp.reqDays} hele dage
          </span>
          <span class="badge ${activeKrydsReport.kryds.ubakPct >= 50 ? 'badge-ok' : 'badge-warn'}">
            ${activeKrydsReport.kryds.ubakPct}% UBAK (${activeKrydsReport.kryds.ubakHours} t.)
          </span>
        </div>
        ${CHEVRON_SVG}
      </summary>
      <div class="collapsible-body">
        <div class="table-wrap" style="margin-bottom:.75rem;">
          <table style="font-size:.81rem;">
            <thead>
              <tr>
                <th>Kursusdag</th>
                <th style="text-align:center;">Før frokost<br/><small>Krav ≥ 90 min</small></th>
                <th style="text-align:center;">Mellem frokost &amp; aftensmad<br/><small>Krav ≥ 90 min</small></th>
                <th style="text-align:center;">Efter aftensmad<br/><small>Krav ≥ 90 min</small></th>
                <th style="text-align:center;">UV-timer</th>
                <th style="text-align:center;">UBAK</th>
                <th style="text-align:center;">Pæd. samvær</th>
              </tr>
            </thead>
            <tbody>
              ${activeKrydsReport.kryds.dayRows
                .map(
                  (dr) => `
                <tr>
                  <td><strong>${escapeHtml(dr.label)}</strong> ${dr.isoDate ? `<span class="muted">(${escapeHtml(formatShortDayMonth(dr.isoDate))})</span>` : ''}${dr.isBoundaryDay ? ' <span class="small muted">[Ankomst/Afrejse]</span>' : ''}</td>
                  <td style="text-align:center;">${dr.morningCross ? `<span class="badge badge-ok">✕ ${dr.morningMin}m</span>` : dr.morningMin > 0 ? `<span class="small muted">${dr.morningMin}m${!dr.isBoundaryDay && dr.crossCount < 2 ? ` (mangler ${90 - dr.morningMin}m)` : ''}</span>` : '—'}</td>
                  <td style="text-align:center;">${dr.afternoonCross ? `<span class="badge badge-ok">✕ ${dr.afternoonMin}m</span>` : dr.afternoonMin > 0 ? `<span class="small muted">${dr.afternoonMin}m${!dr.isBoundaryDay && dr.crossCount < 2 ? ` (mangler ${90 - dr.afternoonMin}m)` : ''}</span>` : '—'}</td>
                  <td style="text-align:center;">${dr.eveningCross ? `<span class="badge badge-ok">✕ ${dr.eveningMin}m</span>` : dr.eveningMin > 0 ? `<span class="small muted">${dr.eveningMin}m${!dr.isBoundaryDay && dr.crossCount < 2 ? ` (mangler ${90 - dr.eveningMin}m)` : ''}</span>` : '—'}</td>
                  <td style="text-align:center;"><strong>${dr.uvHours} t.</strong></td>
                  <td style="text-align:center;">${dr.uvHours > 0 ? `<strong>${dr.ubakHours} t.</strong> <span class="small muted">(${dr.ubakPct}%)</span>` : '—'}</td>
                  <td style="text-align:center;">${dr.samvaerHours} t.</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <details>
          <summary class="small" style="cursor:pointer;font-weight:700;color:var(--color-brand-700);">
            ⚖️ Se alle 10 punkter på Ministerie-tjeklisten (${comp.ministryChecklist.filter((m) => m.ok).length}/10 opfyldt) ▾
          </summary>
          <div class="table-wrap" style="margin-top:.5rem;">
            <table style="font-size:.8rem;">
              <thead><tr><th style="width:52px;">Status</th><th>Krav</th><th>Hjemmel</th><th>Dokumentation</th></tr></thead>
              <tbody>
                ${comp.ministryChecklist
                  .map(
                    (m) => `
                  <tr>
                    <td><span class="badge ${m.ok ? 'badge-ok' : 'badge-warn'}">${m.ok ? '✓' : '⚠'}</span></td>
                    <td><strong>${escapeHtml(m.title)}</strong></td>
                    <td class="small muted">${escapeHtml(m.lawRef)}</td>
                    <td>${escapeHtml(m.evidence)}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </details>

    <!-- 5. INDHOLDSPLAN FOR SKEMAETS ENKELTE MODULER -->
    <section class="card">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">📋 Indholdsplan &amp; UBAK for skemaets moduler (${comp.describedUvModulesCount}/${comp.uvModulesCount} UV-moduler beskrevet)</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Angiv pædagogisk indhold, undervisere, om aktiviteten tæller som <strong>Undervisning (UV)</strong> eller <strong>Pæd. samvær</strong>, samt <strong>UBAK-%</strong>.
          </p>
        </div>
        ${
          nonPauseModules.length > 0
            ? `
          <div class="head-actions">
            <button type="button" class="btn btn-sm btn-outline" id="btn-sc-fold-all-mods">
              ${scModAllCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
            </button>
          </div>
        `
            : ''
        }
      </div>

      ${
        nonPauseModules.length === 0
          ? `
        <div class="empty-box">Ingen moduler i dette skema endnu — træk brikker ind i skemaet herover eller indsæt en kursusskabelon.</div>
      `
          : `
        ${renderModulePlanFilterPillsHtml(nonPauseModules, 'sc-modplan')}
        <div class="sw-modplan-days">
          ${customDays
            .map((col) => {
              const dayMods = nonPauseModules
                .filter((b) => b.day === col.key)
                .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
              if (dayMods.length === 0) return '';
              const dayHdr = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
              return `
              <div class="sw-mod-daygroup">
                <div class="sw-mod-dayhead">${escapeHtml(dayHdr)}</div>
                <div class="lesson-cards-stack">
                  ${dayMods
                    .map((m) => {
                      const modTeachers = Array.isArray(m.teachers) ? m.teachers : [];
                      const compactInits =
                        modTeachers.map((v) => tMap.get(v)?.initials || v).join('+') || '—';

                      if (m._isInheritedCommon || m._isFromSharedWeekFrame || trackCtx.mode === 'all') {
                        const originLbl = m._isFromSharedWeekFrame
                          ? `${m._sharedFrameIcon || '🏡'} ${m._sharedFrameName || 'Fællesramme'}`
                          : m._isInheritedCommon || m._isCommonInCombined
                            ? '🌐 Fælles'
                            : m._fromSubTrackName
                              ? `${m._fromSubTrackIcon || '🎯'} ${m._fromSubTrackName}`
                              : '';
                        const dispTitle =
                          m._fromSubTrackId && m._origTitle ? m._origTitle : m.title || '(Uden titel)';
                        return `
                        <div class="lcard3 sw-mod-readonly-card" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                          <div class="sw-mrc-top">
                            <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                            ${originLbl ? `<span class="vslist-origin-badge ${m._fromSubTrackId ? 'is-track' : 'is-common'}">${escapeHtml(originLbl)}</span>` : ''}
                            <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                            <strong class="sum-title">${escapeHtml(dispTitle)}</strong>
                            ${
                              m.type === 'undervisning'
                                ? `<span class="badge badge-neutral">UV · ${m.ubakPct ?? 50}% UBAK</span>`
                                : `<span class="badge ${m.type === 'frivillig' ? 'badge-ok' : 'badge-neutral'}">${escapeHtml(formatScheduleBlockTypeLabel(m.type))}</span>`
                            }
                            ${
                              m._isFromSharedWeekFrame && trackCtx.mode === 'common'
                                ? `
                              <span class="sw-mrc-actions">
                                <button type="button" class="btn-link-tiny btn-sc-exclude-wkframe" data-sbid="${escapeHtml(m._commonBlockId)}">🚫 Undtag på dette kursus</button>
                              </span>
                            `
                                : ''
                            }
                          </div>
                          ${(m.content || '').trim() ? `<div class="sw-mrc-desc">${escapeHtml(m.content)}</div>` : ''}
                        </div>
                      `;
                      }

                      const collapsed = isScModCollapsed(m.id);
                      const hasDesc = Boolean((m.content || '').trim());
                      return `
                      <div class="lcard3 sw-mod-card ${collapsed ? 'is-collapsed' : ''}" data-bid="${escapeHtml(m.id)}" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                        <div class="lcard3-summary-bar" data-toggle-scmod="${escapeHtml(m.id)}">
                          <span class="lcard3-chevron">▸</span>
                          <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                          <span class="chip sum-inits sc-sum-inits">${escapeHtml(compactInits)}</span>
                          <span class="sum-title sc-sum-title">${escapeHtml(m.title || '(Uden titel)')}</span>
                          ${!hasDesc && m.type === 'undervisning' ? '<span class="badge badge-warn">Mangler beskrivelse</span>' : ''}
                          <span class="badge ${m.type === 'frivillig' ? 'badge-ok' : 'badge-neutral'} sc-sum-type">${m.type === 'undervisning' ? `UV · ${m.ubakPct ?? 50}% UBAK` : escapeHtml(formatScheduleBlockTypeLabel(m.type))}</span>
                        </div>

                        <div class="lcard3-expanded daycard-simple">
                          <div class="daycard-head" style="flex-wrap:wrap;gap:.45rem;">
                            <div class="daycard-head-left" style="flex-wrap:wrap;">
                              <button type="button" class="lcard3-fold-btn" data-toggle-scmod="${escapeHtml(m.id)}">▾</button>
                              <span class="daycard-dt-pill"><strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong></span>
                              <select class="sc-mod-type-sel" style="font-size:.75rem;padding:2px 6px;">
                                <option value="undervisning" ${m.type === 'undervisning' ? 'selected' : ''}>Undervisning (UV)</option>
                                <option value="samvaer" ${m.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
                                <option value="frivillig" ${m.type === 'frivillig' ? 'selected' : ''}>Frivilligt</option>
                                <option value="praktisk" ${m.type === 'praktisk' ? 'selected' : ''}>Praktisk</option>
                              </select>
                              <label class="lcard3-ubak-inline ${m.type === 'undervisning' ? '' : 'hidden'} sc-mod-ubak-box" style="margin:0;">
                                <span>UBAK</span>
                                <input type="number" class="sc-mod-ubak-inp" min="0" max="100" value="${m.ubakPct ?? 50}" style="width:52px;padding:1px 4px;" />
                                <span>%</span>
                              </label>
                            </div>
                            <div class="init-picker sc-mod-init-picker" style="margin-left:auto;align-items:center;">
                              ${[
                                ...chipPool,
                                ...allActiveTeachers.filter(
                                  (t) =>
                                    !chipPool.some((cp) => cp.id === t.id) &&
                                    (modTeachers.includes(t.id) || modTeachers.includes(t.initials))
                                )
                              ]
                                .map((t) => {
                                  const on = modTeachers.includes(t.id) || modTeachers.includes(t.initials);
                                  return `<button type="button" class="init-chip sc-mod-tchip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}${t.isSeasonExternal ? ' (Ekstern)' : ''}">${escapeHtml(t.initials)}</button>`;
                                })
                                .join('')}
                              <div class="sc-tsearch-wrap" style="position:relative;display:inline-flex;">
                                <input type="text"
                                       class="sc-mod-add-teacher-inp"
                                       placeholder="+ Søg / ny lærer..."
                                       aria-label="Søg eller opret underviser"
                                       autocomplete="off"
                                       style="font-size:.75rem;padding:2px 7px;width:142px;" />
                                <div class="sc-tsearch-menu hidden" style="position:absolute;right:0;top:calc(100% + 4px);min-width:250px;max-height:220px;overflow-y:auto;z-index:50;background:#fff;border:1px solid #cbd5e1;border-radius:8px;box-shadow:0 8px 24px rgba(15,23,42,.14);"></div>
                              </div>
                            </div>
                          </div>

                          <div class="daycard-body">
                            <input type="text" class="sc-mod-title-inp daycard-title-inp" value="${escapeHtml(m.title)}" placeholder="Modultitel / emne..." />
                            <textarea class="sc-mod-content-inp daycard-desc-inp full-w" rows="${hasDesc ? 2 : 1}" placeholder="Beskriv indholdet og det almene perspektiv (UBAK) i dette modul...">${escapeHtml(m.content || '')}</textarea>
                          </div>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              </div>
            `;
            })
            .join('')}
        </div>
      `
      }
    </section>
  `;

  bindProposalsBar(zoneEl, store, {
    targetKind: 'short_course',
    targetId: course.id,
    proposals: scProposals,
    liveScheduleName: course.liveScheduleName || '',
    defaultLiveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Kursusskema',
    onRerender: rerenderZone
  });
  bindSpecialWeekSubTracksEvents(zoneEl, store, course, trackCtx, {
    onRerender: rerenderZone,
    entityKind: 'short_course'
  });

  const buildSwTrackTransferTargets = () => {
    if (!trackCtx.hasTracks || trackCtx.mode === 'all') return [];
    const fmtTrk = (tr) => ({
      id: tr.id,
      name: tr.name,
      label: `${tr.staffOnly && !String(tr.icon || '').includes('🔒') ? '🔒 ' : ''}${tr.icon} ${tr.name}`,
      isStaffOnly: Boolean(tr.staffOnly)
    });
    if (trackCtx.mode === 'common') {
      return trackCtx.subTracks.map(fmtTrk);
    }
    if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
      return [
        {
          id: '__common__',
          name: 'Fællesskema',
          label: activeProp ? `🌐 Fællesskema (${activeProp.name})` : '🌐 Fællesskema',
          isStaffOnly: false
        },
        ...trackCtx.subTracks.filter((tr) => tr.id !== trackCtx.activeSubTrack.id).map(fmtTrk)
      ];
    }
    return [];
  };

  const saveScheduleTarget = async (newSched, silent = false) => {
    if (activeProp && trackCtx.mode === 'common') {
      await store.updateScheduleProposal(
        {
          targetKind: 'short_course',
          targetId: course.id,
          proposalId: activeProp.id,
          updates: { schedule: newSched }
        },
        silent
      );
    } else if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
      await store.updateShortCourseSubTrack(
        course.id,
        trackCtx.activeSubTrack.id,
        { schedule: newSched },
        silent
      );
    } else if (trackCtx.mode === 'common') {
      await store.updateShortCourse(course.id, { schedule: newSched }, silent);
    }
  };

  const insertShortCourseStarterTemplate = async () => {
    const blocks = [];
    customDays.forEach((col, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === customDays.length - 1 && customDays.length >= 4;
      if (isFirst) {
        blocks.push({
          id: `sc-arr-${idx}`,
          day: col.key,
          start: '16:00',
          end: '17:45',
          title: 'Ankomst, velkomst & introduktion til kurset',
          type: 'undervisning',
          ubakPct: 80,
          color: '#0284c7',
          textColor: '#ffffff',
          content:
            'Velkomst på holdet, præsentation af ugens program, forventninger og fælles opstartsaktivitet.'
        });
      } else if (isLast) {
        blocks.push({
          id: `sc-dep-${idx}`,
          day: col.key,
          start: '09:00',
          end: '10:30',
          title: 'Opsamling, evaluering & afrunding på kurset',
          type: 'undervisning',
          ubakPct: 80,
          color: '#0284c7',
          textColor: '#ffffff',
          content: 'Fælles afrunding, refleksion over ugens udbytte og farvel.'
        });
      } else {
        blocks.push(
          {
            id: `sc-am-${idx}`,
            day: col.key,
            start: '09:30',
            end: '12:00',
            title: 'Formiddagsmodul',
            type: 'undervisning',
            ubakPct: 50,
            color: '#2563eb',
            textColor: '#ffffff',
            content: 'Faglig og almen undervisning på holdet.'
          },
          {
            id: `sc-pm-${idx}`,
            day: col.key,
            start: '14:00',
            end: '16:30',
            title: 'Eftermiddagsmodul',
            type: 'undervisning',
            ubakPct: 55,
            color: '#059669',
            textColor: '#ffffff',
            content: 'Praktisk fordybelse, fællesskab og refleksion.'
          }
        );
      }
    });
    await saveScheduleTarget(blocks, false);
    showToast('⚡ Indsatte kursusskabelon på dagene!');
  };

  const contextBadge = activeProp && trackCtx.mode === 'common' ? '💡 Forslag' : '__none__';

  mountVisualScheduleEditor(zoneEl.querySelector('#sc-vsched-host'), {
    schedule: shownSchedule,
    mode: 'special',
    dayCount: customDays.length || 7,
    customDays,
    travelMeta: {
      startDate: course.startDate,
      startTime: course.startTime,
      endDate: course.endDate,
      endTime: course.endTime
    },
    title:
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? `${course.title} — ${trackCtx.activeSubTrack.name}`
        : trackCtx.mode === 'all'
          ? `${course.title} — Alle samlet`
          : activeProp && trackCtx.mode === 'common'
            ? `${course.title} — ${activeProp.name}${trackCtx.hasTracks ? ' (Fællesskema)' : ''}`
            : trackCtx.hasTracks
              ? `${course.title} — Fællesskema`
              : course.title,
    subtitle: formatSpecialDateTimeSpan(course),
    semesterTitle: yrDoc.label,
    teachersList: combinedTeachers,
    contextBadge,
    contextTone: trackCtx.mode === 'track' ? 'track' : activeProp ? 'draft' : 'live',
    allowClearSchedule: trackCtx.mode !== 'all',
    isStaffOnlyTrack: isOnStaffOnlyTrack,
    staffOverlayBlocks: trackCtx.staffOverlayBlocks || [],
    governanceState:
      trackCtx.mode === 'common' &&
      (scProposals.length > 0 || Boolean((course.liveScheduleName || '').trim()))
        ? activeProp
          ? 'proposal'
          : 'live'
        : '',
    governanceLabel: activeProp ? activeProp.name : course.liveScheduleName || course.title,
    onRenameLiveSchedule:
      trackCtx.mode === 'common'
        ? () =>
            promptAndRenameLiveSchedule(store, {
              targetKind: 'short_course',
              targetId: course.id,
              currentName: course.liveScheduleName || '',
              defaultLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Kursusskema',
              onRerender: rerenderZone
            })
        : null,
    subTracksForExport: trackCtx.subTracks || [],
    onCreateProposalFromImport: (blocks, propLabel) =>
      createProposalFromImportedSchedule(store, {
        targetKind: 'short_course',
        targetId: course.id,
        proposals: scProposals,
        customSchedule: blocks,
        label: propLabel,
        onRerender: rerenderZone
      }),
    onImportMultiTrack: async ({ commonBlocks, tracks, importMode }) => {
      const res = await store.importMultiTrackToShortCourse(course.id, {
        commonBlocks,
        tracks,
        importMode
      });
      showUndoToast(
        `📋 Importerede fællesskema + ${tracks.length} spor på "${course.title}"`,
        res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
      );
      rerenderZone();
    },
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash(
        'schedule_blocks',
        label,
        course.title,
        trackCtx.mode === 'track' && trackCtx.activeSubTrack
          ? {
              scopeKind: 'short_course_track',
              courseId: course.id,
              trackId: trackCtx.activeSubTrack.id,
              previousSchedule: prevBlocks
            }
          : { scopeKind: 'short_course', courseId: course.id, previousSchedule: prevBlocks }
      );
    },
    moreMenuItems: [
      {
        label: '🔗 Del kursus (Links & QR-koder)...',
        sub: 'Kursist-skema, Moduloversigt & Officiel Ministerie-plan',
        onClick: () => openShortCourseShareModal(store, course.id, 'schedule')
      },
      ...(trackCtx.mode === 'common'
        ? [
            {
              dividerBefore: true,
              label: '💡 + Nyt skemaforslag...',
              onClick: () =>
                promptAndCreateScheduleProposal(store, {
                  targetKind: 'short_course',
                  targetId: course.id,
                  proposals: scProposals,
                  basis: 'current',
                  onRerender: rerenderZone
                })
            }
          ]
        : []),
      {
        label: '🔀 + Tilføj spor (fx Voksne / Børn)...',
        onClick: () => promptAndCreateSubTrack(store, course, trackCtx, rerenderZone, 'short_course')
      },
      {
        label: '🔒 + Tilføj internt booking- / lærerspor...',
        onClick: () =>
          promptAndCreateSubTrack(store, course, trackCtx, rerenderZone, 'short_course', {
            defaultStaffOnly: true
          })
      },
      ...(trackCtx.mode !== 'all'
        ? [
            {
              dividerBefore: true,
              label: '⚡ Indsæt kursusskabelon (formiddag + eftermiddag)',
              onClick: insertShortCourseStarterTemplate
            }
          ]
        : [])
    ],
    emptyStarterActions:
      trackCtx.mode !== 'all'
        ? [
            { label: '⚡ Indsæt kursusskabelon', primary: true, onClick: insertShortCourseStarterTemplate },
            {
              label: '🔀 Opdel i spor (fx Voksne / Børn)',
              onClick: () => promptAndCreateSubTrack(store, course, trackCtx, rerenderZone, 'short_course')
            }
          ]
        : [],
    scheduleNotesHtml: course.scheduleNotes || '',
    scheduleNoteConfig: {
      id: 'rte-sc-sched-note',
      label: '📝 Praktisk note under kursets skema',
      initialHtml: course.scheduleNotes || '',
      placeholder: 'Fx indkvartering, mødested, udstyr eller transport...',
      onSave: (val) => store.updateShortCourse(course.id, { scheduleNotes: val }, true)
    },
    readOnly: trackCtx.mode === 'all',
    initialEditBlockId: trackCtx.initialEditBlockId,
    inheritedTrackLabel:
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? `${trackCtx.activeSubTrack.icon} ${trackCtx.activeSubTrack.name}`
        : course.title,
    trackTransferTargets: buildSwTrackTransferTargets(),
    onTransferBlockToTrack: async ({
      block,
      targetTrackId,
      transferMode,
      remainingSourceBlocks,
      wasUnsavedDraft
    }) => {
      flushAllPendingSaves();
      const latestYr = store.getShortCourseYear() || yrDoc;
      const latestCourse = (latestYr?.courses || []).find((c) => c.id === course.id) || course;
      const prevSourceSnapshot = stripInheritedBlocksForTrackSave(shownSchedule).map((x) => ({ ...x }));
      const targetTrk =
        targetTrackId === '__common__'
          ? null
          : (latestCourse.subTracks || []).find((t) => t.id === targetTrackId) || null;
      if (targetTrackId !== '__common__' && !targetTrk) return;

      const prevTargetSnapshot =
        targetTrackId === '__common__'
          ? (activeProp ? activeProp.schedule || [] : latestCourse.schedule || []).map((x) => ({ ...x }))
          : (targetTrk?.schedule || []).map((x) => ({ ...x }));

      const cleanBase = stripInheritedBlocksForTrackSave([{ ...block, id: 'tmp-xfer' }])[0] || { ...block };
      const clonedForTarget = {
        ...cleanBase,
        id: createUniqueScheduleBlockId('blk'),
        ...(targetTrk?.staffOnly ? { staffOnly: true } : {})
      };

      if (transferMode === 'move' && !wasUnsavedDraft) {
        await saveScheduleTarget(remainingSourceBlocks, true);
      }

      const saveToTarget = async (schedArr, silent = false) => {
        if (targetTrackId === '__common__') {
          if (activeProp) {
            await store.updateScheduleProposal(
              {
                targetKind: 'short_course',
                targetId: course.id,
                proposalId: activeProp.id,
                updates: { schedule: schedArr }
              },
              silent
            );
          } else {
            await store.updateShortCourse(course.id, { schedule: schedArr }, silent);
          }
        } else {
          await store.updateShortCourseSubTrack(course.id, targetTrackId, { schedule: schedArr }, silent);
        }
      };

      await saveToTarget([...prevTargetSnapshot, clonedForTarget], false);
      const targetLabel =
        targetTrackId === '__common__'
          ? '🌐 Fællesskema'
          : `${targetTrk?.icon || '🎯'} ${targetTrk?.name || 'Spor'}`;
      showUndoToast(
        transferMode === 'move'
          ? `↗ Flyttede "${clonedForTarget.title}" til ${targetLabel}`
          : `📋 Kopierede "${clonedForTarget.title}" til ${targetLabel}`,
        async () => {
          if (transferMode === 'move' && !wasUnsavedDraft) {
            await saveScheduleTarget(prevSourceSnapshot, true);
          }
          await saveToTarget(prevTargetSnapshot, false);
          rerenderZone();
        }
      );
      rerenderZone();
    },
    onEditInCommonSchedule: (cbid) => {
      flushAllPendingSaves();
      const matchedSharedBlk = mergedCommon.find((b) => String(b._commonBlockId || b.id) === String(cbid));
      if (matchedSharedBlk?._isFromSharedWeekFrame && onOpenSharedWeekFrame && weekKey) {
        onOpenSharedWeekFrame(weekKey, matchedSharedBlk._sharedFrameId || '');
        return;
      }
      setSelectedSpecialWeekSubTrack(course.id, '__common__', cbid);
      rerenderZone();
    },
    onCustomizeCommonBlockOnTrack: async (cbid) => {
      if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        flushAllPendingSaves();
        const clonedId = await store.customizeCommonBlockOnShortCourseTrack(
          course.id,
          trackCtx.activeSubTrack.id,
          cbid,
          mergedCommon
        );
        if (clonedId) setSelectedSpecialWeekSubTrack(course.id, trackCtx.activeSubTrack.id, clonedId);
        rerenderZone();
      }
    },
    onExcludeCommonBlockOnTrack: async (cbid) => {
      flushAllPendingSaves();
      if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        await store.excludeCommonBlockOnShortCourseTrack(course.id, trackCtx.activeSubTrack.id, cbid);
      } else {
        await store.excludeSharedWeekBlockOnShortCourse(course.id, cbid);
      }
    },
    presentationTrackGroups: trackCtx.hasTracks
      ? [{ ariaLabel: 'Vælg spor', options: buildPresentationSubTrackOptions(trackCtx) }]
      : [],
    onSelectPresentationTrack: (targetTrackId) => {
      flushAllPendingSaves();
      setSelectedSpecialWeekSubTrack(course.id, targetTrackId);
      rerenderZone();
    },
    onSelectCombinedBlock: (blk) => {
      flushAllPendingSaves();
      if (blk._fromSubTrackId) {
        setSelectedSpecialWeekSubTrack(course.id, blk._fromSubTrackId, blk._fromSubTrackBlockId || null);
      } else {
        setSelectedSpecialWeekSubTrack(course.id, '__common__', blk._commonBlockId || blk.id);
      }
      rerenderZone();
    },
    onChange: (newSched) => saveScheduleTarget(newSched, false)
  });

  // Kirurgisk auto-gem af modulkort (`dirtyModIds`)
  let modTimer = null;
  let modDirty = false;
  /** @type {Set<string>} */
  const dirtyModIds = new Set();

  const markDirty = (cardEl) => {
    modDirty = true;
    const bid = cardEl instanceof HTMLElement ? cardEl.dataset.bid : '';
    if (bid) dirtyModIds.add(bid);
  };

  const collectAndSaveMods = (silent = true) => {
    if (dirtyModIds.size === 0 || !document.body.contains(zoneEl)) return;
    clearTimeout(modTimer);
    modDirty = false;
    const touched = new Set(dirtyModIds);
    dirtyModIds.clear();

    const freshCourse = (store.getShortCourseYear()?.courses || []).find((c) => c.id === course.id) || course;
    const freshProp = activeProp ? (freshCourse.proposals || []).find((p) => p.id === activeProp.id) : null;
    const freshTrack =
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? (freshCourse.subTracks || []).find((t) => t.id === trackCtx.activeSubTrack.id)
        : null;
    const curRaw =
      trackCtx.mode === 'track' && freshTrack
        ? freshTrack.schedule || []
        : freshProp && trackCtx.mode === 'common'
          ? freshProp.schedule || []
          : freshCourse.schedule || [];
    const curSched = customDays.length
      ? normalizeScheduleForColumns(
          curRaw.map((b) => ({ ...b })),
          customDays
        )
      : curRaw.map((b) => ({ ...b }));

    const domMap = new Map();
    zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
      const bid = /** @type {HTMLElement} */ (card).dataset.bid || '';
      if (!touched.has(bid)) return;
      const typeVal =
        /** @type {HTMLSelectElement | null} */ (card.querySelector('.sc-mod-type-sel'))?.value ||
        'undervisning';
      const ubakVal = Number(
        /** @type {HTMLInputElement | null} */ (card.querySelector('.sc-mod-ubak-inp'))?.value || 0
      );
      const teachers = [...card.querySelectorAll('.sc-mod-tchip.is-on')].map(
        (b) => /** @type {HTMLElement} */ (b).dataset.val
      );
      domMap.set(bid, {
        title: readInpTrim(card, '.sc-mod-title-inp'),
        type: typeVal,
        ubakPct: Math.max(0, Math.min(100, ubakVal)),
        teachers,
        content:
          /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.sc-mod-content-inp'))?.value || ''
      });
    });

    const nextSched = curSched.map((b) => {
      const upd = domMap.get(b.id);
      if (!upd) return b;
      return {
        ...b,
        title: upd.title || b.title,
        type: upd.type,
        ubakPct: upd.ubakPct,
        teachers: upd.teachers,
        content: upd.content
      };
    });
    saveScheduleTarget(nextSched, silent);
  };

  registerPendingFlush(() => {
    if (modDirty) collectAndSaveMods(true);
  }, 'sc::modules');

  zoneEl.querySelector('#btn-sc-fold-all-mods')?.addEventListener('click', (e) => {
    scModAllCollapsed = !scModAllCollapsed;
    scModExplicitCollapsed.clear();
    zoneEl
      .querySelectorAll('.sw-mod-card')
      .forEach((c) => c.classList.toggle('is-collapsed', scModAllCollapsed));
    /** @type {HTMLElement} */ (e.currentTarget).textContent = scModAllCollapsed
      ? '▦ Åbn alle'
      : '▤ Fold alle';
  });

  zoneEl.querySelectorAll('[data-toggle-scmod]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const bid = /** @type {HTMLElement} */ (el).dataset.toggleScmod || '';
      const card = zoneEl.querySelector(`.sw-mod-card[data-bid="${bid}"]`);
      if (!card) return;
      const next = !card.classList.contains('is-collapsed');
      scModExplicitCollapsed.set(bid, next);
      card.classList.toggle('is-collapsed', next);
    });
  });

  zoneEl.querySelectorAll('.btn-sc-exclude-wkframe').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.excludeSharedWeekBlockOnShortCourse(
        course.id,
        /** @type {HTMLElement} */ (btn).dataset.sbid || ''
      );
      showToast('🚫 Undtog ugefælles modul på dette kursus');
    });
  });

  zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
    const syncSummary = () => {
      const titleTxt = readInpTrim(card, '.sc-mod-title-inp') || '(Uden titel)';
      const typeVal =
        /** @type {HTMLSelectElement | null} */ (card.querySelector('.sc-mod-type-sel'))?.value ||
        'undervisning';
      const ubakVal = Number(
        /** @type {HTMLInputElement | null} */ (card.querySelector('.sc-mod-ubak-inp'))?.value || 0
      );
      const inits =
        [...card.querySelectorAll('.sc-mod-tchip.is-on')]
          .map((b) => tMap.get(/** @type {HTMLElement} */ (b).dataset.val)?.initials || '')
          .filter(Boolean)
          .join('+') || '—';
      const stEl = card.querySelector('.sc-sum-title');
      if (stEl) stEl.textContent = titleTxt;
      const siEl = card.querySelector('.sc-sum-inits');
      if (siEl) siEl.textContent = inits;
      const tyEl = card.querySelector('.sc-sum-type');
      if (tyEl)
        tyEl.textContent =
          typeVal === 'undervisning' ? `UV · ${ubakVal}% UBAK` : formatScheduleBlockTypeLabel(typeVal);
      card.querySelector('.sc-mod-ubak-box')?.classList.toggle('hidden', typeVal !== 'undervisning');
    };

    card.querySelectorAll('.sc-mod-tchip').forEach((chip) => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('is-on');
        markDirty(card);
        syncSummary();
        clearTimeout(modTimer);
        modTimer = setTimeout(() => collectAndSaveMods(true), 450);
      });
    });

    bindShortCourseModTeacherPicker(card, {
      allActiveTeachers,
      yearDocId: yrDoc.id,
      store,
      onSelectTeacher: (tObj) => {
        tMap.set(tObj.id, tObj);
        const existingChip = card.querySelector(`.sc-mod-tchip[data-val="${CSS.escape(tObj.id)}"]`);
        if (existingChip) {
          existingChip.classList.add('is-on');
        } else {
          const picker = card.querySelector('.sc-mod-init-picker');
          const searchWrap = card.querySelector('.sc-tsearch-wrap');
          const newChip = document.createElement('button');
          newChip.type = 'button';
          newChip.className = 'init-chip sc-mod-tchip is-on';
          newChip.dataset.val = tObj.id;
          newChip.title = `${tObj.name}${tObj.isSeasonExternal ? ' (Ekstern)' : ''}`;
          newChip.textContent = tObj.initials;
          newChip.addEventListener('click', () => {
            newChip.classList.toggle('is-on');
            markDirty(card);
            syncSummary();
            clearTimeout(modTimer);
            modTimer = setTimeout(() => collectAndSaveMods(true), 450);
          });
          picker?.insertBefore(newChip, searchWrap);
        }
        markDirty(card);
        syncSummary();
        collectAndSaveMods(true);
      }
    });

    card.querySelector('.sc-mod-type-sel')?.addEventListener('change', () => {
      markDirty(card);
      syncSummary();
      collectAndSaveMods(false);
    });

    card.querySelectorAll('.sc-mod-title-inp, .sc-mod-ubak-inp, .sc-mod-content-inp').forEach((inp) => {
      inp.addEventListener('input', () => {
        markDirty(card);
        syncSummary();
        clearTimeout(modTimer);
        modTimer = setTimeout(() => collectAndSaveMods(true), 500);
      });
      inp.addEventListener('change', () => {
        markDirty(card);
        syncSummary();
        const isStructural =
          inp.classList.contains('sc-mod-title-inp') || inp.classList.contains('sc-mod-ubak-inp');
        collectAndSaveMods(!isStructural);
      });
    });
  });
}

/** @param {Element} root @param {string} sel */
function readInpTrim(root, sel) {
  const el = /** @type {HTMLInputElement | null} */ (root.querySelector(sel));
  return (el?.value || '').trim();
}
