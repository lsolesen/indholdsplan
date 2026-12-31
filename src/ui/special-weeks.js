import { presenceService } from '../data/presence-service.js';
import {
  buildDateRangeColumns,
  checklistItemMatchesWeek,
  computeVisualScheduleStats,
  formatDanishDate,
  formatSpecialDateTimeSpan,
  getWeekDatesMap,
  isCompleteIsoDate
} from '../domain/calendar-engine.js';
import { summarizeSpecialWeekCalendarSync } from '../domain/calendar-plan-bridge.js';
import { CALENDAR_STATUS_META, inferSemesterCalendarRange } from '../domain/calendar-status.js';
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import {
  inferPrimaryWeekForDateRange,
  resolveSpecialWeekNumberOnMetaEdit
} from '../domain/special-week-dates.js';
import {
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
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
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { openSpecialWeekShareModal } from './share-modal.js';
import {
  bindSpecialWeekModulesPlanEvents,
  renderSpecialWeekModulesPlanHtml
} from './special-week-modules-plan.js';
import {
  bindSpecialWeekSubTracksEvents,
  buildPresentationSubTrackOptions,
  promptAndCreateSubTrack,
  renderSpecialWeekSubTracksBarHtml,
  resolveActiveSpecialWeekTrackContext,
  setSelectedSpecialWeekSubTrack
} from './special-week-tracks-bar.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import { bindTouchpointsWidget, renderTouchpointsCardHtml } from './touchpoints-widget.js';
import {
  escapeHtml,
  fdStr,
  renderShareButtonInnerHtml,
  showToast,
  showUndoToast,
  teacherNames
} from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

let selectedSwId = null;
let overviewCollapsed = false;
const swMetaOpenMap = new Map();
/** @type {string | null} */
let pendingSwMetaFocusName = null;

const STD_DAYS_5 = [
  { key: 'man', label: 'Mandag' },
  { key: 'tir', label: 'Tirsdag' },
  { key: 'ons', label: 'Onsdag' },
  { key: 'tor', label: 'Torsdag' },
  { key: 'fre', label: 'Fredag' }
];
const STD_DAYS_7 = [...STD_DAYS_5, { key: 'lor', label: 'Lørdag' }, { key: 'son', label: 'Søndag' }];

export function selectSpecialWeekInView(swId) {
  if (swId) selectedSwId = swId;
}

function shortSwLabel(title) {
  return (
    String(title || '')
      .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
      .replace(/\s*\((Rejseuge|Hjemmespor|Temauge|Omlagt[^)]*|Forberedelse[^)]*|Alternativt[^)]*)\)\s*$/i, '')
      .trim() || title
  );
}

function getCatMeta(category) {
  if (category === 'rejseuge') return { label: '✈️ Rejseuge', pillCls: 'is-rejse' };
  if (category === 'hjemmespor') return { label: '🏡 Hjemmespor', pillCls: 'is-hjemme' };
  if (category === 'saerlig_dag') return { label: '⭐ Særlig dag / Forløb', pillCls: 'is-saerlig' };
  return { label: '🎭 Temauge', pillCls: 'is-tema' };
}

export function renderSpecialWeeks(container, store) {
  const sem = store.getSemester();
  const list = sem.specialWeeks || [];
  if ((!selectedSwId || !list.some((s) => s.id === selectedSwId)) && list.length > 0) {
    selectedSwId = list[0].id;
  }
  const activeIdx = list.findIndex((s) => s.id === selectedSwId);
  const active = activeIdx >= 0 ? list[activeIdx] : list[0];

  const statsBySw = new Map(
    list.map((sw) => {
      const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
      const trkSum = summarizeSubTracksHoursAndUbak(sw.schedule || [], sw.subTracks, (sched) =>
        computeVisualScheduleStats(sched, undefined, null, cDays)
      );
      return [
        sw.id,
        { hours: trkSum.avgHours, ubakPct: trkSum.worstUbakPct, trackCount: trkSum.trackSummaries.length }
      ];
    })
  );
  const plannedCount = list.filter(
    (sw) =>
      (statsBySw.get(sw.id)?.hours || 0) > 0 ||
      (sw.schedule || []).length > 0 ||
      (sw.subTracks || []).some((t) => (t.schedule || []).length > 0)
  ).length;
  const missingCount = list.length - plannedCount;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>✈️ Rejser, Temauger & Særlige dage — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Planlæg rejser, temauger og særlige forløb med rejse-/starttidspunkter, tilknyttede dokumenter/links og indholdsplan for de enkelte moduler.</p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-primary" id="btn-add-sw">+ Nyt forløb</button>
      </div>
    </div>

    ${
      list.length === 0
        ? `
      <div class="card empty-box">
        Ingen rejser, temauger eller særlige dage oprettet endnu.
      </div>
    `
        : `
      <details class="card collapsible-card sw-overview-card" id="sw-overview-details" ${overviewCollapsed ? '' : 'open'}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Overblik (${list.length})</span>
            <span class="badge badge-ok">✓ ${plannedCount} med skema</span>
            ${missingCount > 0 ? `<span class="badge badge-warn">⚠ ${missingCount} mangler skema</span>` : ''}
          </div>
          <div class="summary-right-tools">
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-prev" ${activeIdx <= 0 ? 'disabled' : ''}>← Forrige</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-next" ${activeIdx >= list.length - 1 ? 'disabled' : ''}>Næste →</button>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </div>
        </summary>

        <div class="collapsible-body sw-overview-body">
          <div class="sw-overview-grid">
            ${list
              .map((sw) => {
                const st = statsBySw.get(sw.id) || { hours: 0, ubakPct: 0 };
                const hasSched = st.hours > 0 || (sw.schedule || []).length > 0;
                const isSel = active && sw.id === active.id;
                const cm = getCatMeta(sw.category);
                const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
                const daysBadge = cDays ? `${cDays.length}d` : `${sw.dayCount || 5}d`;
                const linkCnt = normalizeLinksArray(sw.links).length;
                return `
                <button type="button" class="sw-pill ${isSel ? 'active' : ''} ${!hasSched ? 'is-missing' : ''}" data-id="${escapeHtml(sw.id)}" title="${escapeHtml(sw.title)} — ${escapeHtml(formatSpecialDateTimeSpan(sw))}">
                  <div class="sw-pill-top">
                    <span class="sw-pill-wk ${cm.pillCls}">U${sw.week}</span>
                    <span class="sw-pill-title">${escapeHtml(sw.icon || '📌')} ${escapeHtml(shortSwLabel(sw.title))}</span>
                  </div>
                  <div class="sw-pill-bottom">
                    <span class="sw-pill-status ${hasSched ? 'ok' : 'missing'}">
                      ${hasSched ? `✓ ${st.hours} t. (${daysBadge})` : `⚠ Mangler (${daysBadge})`}
                    </span>
                    <span class="sw-pill-nights">${[
                      sw.overnightNights > 0 ? `${sw.overnightNights} overnat.` : '',
                      st.trackCount > 0 ? `${st.trackCount} spor` : '',
                      linkCnt > 0 ? `🔗 ${linkCnt}` : ''
                    ]
                      .filter(Boolean)
                      .join(' · ')}</span>
                  </div>
                </button>
              `;
              })
              .join('')}
          </div>
        </div>
      </details>

      <div id="sw-main-host"></div>
    `
    }

    <div id="sw-create-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="sw-create-title">
      <div class="modal-card sw-create-modal-card">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;" id="sw-create-title">+ Nyt forløb</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Opret temauge, rejseuge, særlig dag eller hjemmespor i ${escapeHtml(sem.title)}.</p>
          </div>
          <button type="button" class="modal-close-corner" id="sw-create-close" title="Luk">✕</button>
        </div>

        <form id="sw-create-form" class="sw-create-form" novalidate>
          <div class="sw-create-cat-grid" role="radiogroup" aria-label="Forløbstype">
            <label class="sw-cat-opt">
              <input type="radio" name="category" value="temauge" checked />
              <span class="sw-cat-opt-text">
                <strong>🎭 Temauge</strong>
                <small>Erstatter hele normalugen (typisk 5 dage)</small>
              </span>
            </label>
            <label class="sw-cat-opt">
              <input type="radio" name="category" value="rejseuge" />
              <span class="sw-cat-opt-text">
                <strong>✈️ Rejseuge</strong>
                <small>Erstatter normalugen (typisk 7 dage + overnat.)</small>
              </span>
            </label>
            <label class="sw-cat-opt">
              <input type="radio" name="category" value="saerlig_dag" />
              <span class="sw-cat-opt-text">
                <strong>⭐ Særlig dag / forløb</strong>
                <small>1–3 dage flettet ind i en normaluge</small>
              </span>
            </label>
            <label class="sw-cat-opt">
              <input type="radio" name="category" value="hjemmespor" />
              <span class="sw-cat-opt-text">
                <strong>🏡 Hjemmespor</strong>
                <small>Parallelt forløb på skolen under en rejseuge</small>
              </span>
            </label>
          </div>

          <label>Titel
            <input type="text" name="title" required placeholder="Fx Forårstema eller Performanceuge" />
          </label>

          <div class="form-grid-2">
            <label>Startdato <span class="muted small" id="sw-create-date-req">(valgfri)</span>
              <input type="date" name="startDate" value="" data-picker-default="${escapeHtml(sem.startDate || '')}" />
            </label>
            <label>Slutdato
              <input type="date" name="endDate" value="" data-picker-anchor="startDate" data-picker-default="${escapeHtml(sem.startDate || '')}" />
            </label>
          </div>

          <div class="form-grid-2">
            <label>Ugenummer
              <input type="number" name="week" min="1" max="53" value="${Number(active?.week || sem.weeks?.[0]?.week || 1)}" />
            </label>
            <label>Overnatninger ude
              <input type="number" name="overnightNights" min="0" max="16" value="0" />
            </label>
          </div>

          <div id="sw-create-hint" class="sw-create-hint"></div>
          <div id="sw-create-err" class="sw-create-err hidden" role="alert"></div>

          <div class="sw-create-actions">
            <button type="button" class="btn btn-outline" id="sw-create-cancel">Annullér</button>
            <button type="submit" class="btn btn-primary">Opret forløb</button>
          </div>
        </form>
      </div>
    </div>
  `;

  container.querySelectorAll('.sw-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      selectedSwId = btn.dataset.id;
      renderSpecialWeeks(container, store);
    });
  });

  container.querySelector('#btn-sw-prev')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeIdx > 0) {
      flushAllPendingSaves();
      selectedSwId = list[activeIdx - 1].id;
      renderSpecialWeeks(container, store);
    }
  });

  container.querySelector('#btn-sw-next')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeIdx < list.length - 1) {
      flushAllPendingSaves();
      selectedSwId = list[activeIdx + 1].id;
      renderSpecialWeeks(container, store);
    }
  });

  const ovDetails = /** @type {HTMLDetailsElement | null} */ (
    container.querySelector('#sw-overview-details')
  );
  ovDetails?.addEventListener('toggle', () => {
    overviewCollapsed = !ovDetails.open;
  });

  const createModal = container.querySelector('#sw-create-modal');
  const createForm = /** @type {HTMLFormElement | null} */ (container.querySelector('#sw-create-form'));
  const createTitleInp = /** @type {HTMLInputElement | null} */ (
    createForm?.querySelector('input[name="title"]') || null
  );
  const createStartInp = /** @type {HTMLInputElement | null} */ (
    createForm?.querySelector('input[name="startDate"]') || null
  );
  const createEndInp = /** @type {HTMLInputElement | null} */ (
    createForm?.querySelector('input[name="endDate"]') || null
  );
  const createWeekInp = /** @type {HTMLInputElement | null} */ (
    createForm?.querySelector('input[name="week"]') || null
  );
  const createNightsInp = /** @type {HTMLInputElement | null} */ (
    createForm?.querySelector('input[name="overnightNights"]') || null
  );
  const createDateReqEl = createForm?.querySelector('#sw-create-date-req') || null;
  const createHintEl = createForm?.querySelector('#sw-create-hint') || null;
  const createErrEl = createForm?.querySelector('#sw-create-err') || null;

  const CAT_DEFAULTS = {
    temauge: {
      icon: '🎭',
      startTime: '08:30',
      endTime: '15:30',
      dayCount: 5,
      placeholder: 'Fx Forårstema eller Performanceuge',
      effect: 'Erstatter hele normalugen i Ugeskemaer'
    },
    rejseuge: {
      icon: '✈️',
      startTime: '06:00',
      endTime: '21:00',
      dayCount: 7,
      placeholder: 'Fx Playitas, Skirejse eller Adventurerejse',
      effect: 'Erstatter hele normalugen og kan have parallelle spor/hjemmespor'
    },
    saerlig_dag: {
      icon: '⭐',
      startTime: '08:30',
      endTime: '15:30',
      dayCount: 1,
      placeholder: 'Fx Familiedag, 5. klasses-dag eller Gensynsweekend',
      effect: 'Flettes ind i en normaluge på de valgte datoer'
    },
    hjemmespor: {
      icon: '🏡',
      startTime: '08:30',
      endTime: '15:30',
      dayCount: 5,
      placeholder: 'Fx Hjemme på VIH',
      effect: 'Ligger som parallelt forløb i samme uge som en rejseuge'
    }
  };

  let createWeekEditedManually = false;

  const getSelectedCreateCat = () => {
    const checked = /** @type {HTMLInputElement | null} */ (
      createForm?.querySelector('input[name="category"]:checked') || null
    );
    const val = checked?.value || 'temauge';
    return val === 'rejseuge' || val === 'saerlig_dag' || val === 'hjemmespor' ? val : 'temauge';
  };

  const setCreateError = (msg) => {
    if (!createErrEl) return;
    if (msg) {
      createErrEl.textContent = msg;
      createErrEl.classList.remove('hidden');
    } else {
      createErrEl.textContent = '';
      createErrEl.classList.add('hidden');
    }
  };

  const syncCreateModalUi = (categoryChanged = false) => {
    const cat = getSelectedCreateCat();
    const cfg = CAT_DEFAULTS[cat];
    if (createTitleInp) createTitleInp.placeholder = cfg.placeholder;
    if (createDateReqEl) {
      createDateReqEl.textContent = cat === 'saerlig_dag' ? '(påkrævet)' : '(valgfri)';
    }

    const wkNow = Number(createWeekInp?.value) || Number(active?.week || sem.weeks?.[0]?.week || 1);
    const wkMon = getWeekDatesMap(sem, wkNow)?.man || sem.startDate || '';
    if (createStartInp && wkMon) createStartInp.dataset.pickerDefault = wkMon;
    if (createEndInp) createEndInp.dataset.pickerDefault = createStartInp?.value || wkMon;

    if (categoryChanged && cat === 'saerlig_dag' && createStartInp && !createStartInp.value && wkMon) {
      createStartInp.value = wkMon;
      if (createEndInp && !createEndInp.value) createEndInp.value = wkMon;
    }

    const sDate = (createStartInp?.value || '').trim();
    const eDate = (createEndInp?.value || '').trim() || sDate;
    if (isCompleteIsoDate(sDate) && (!eDate || eDate >= sDate) && !createWeekEditedManually) {
      const inferred = inferPrimaryWeekForDateRange(sDate, eDate, wkNow).primaryWeek;
      if (inferred && createWeekInp) createWeekInp.value = String(inferred);
    }

    const cols =
      isCompleteIsoDate(sDate) && isCompleteIsoDate(eDate) && eDate >= sDate
        ? buildDateRangeColumns(sDate, eDate)
        : null;
    const daysTxt = cols ? `${cols.length} ${cols.length === 1 ? 'dag' : 'dage'}` : `${cfg.dayCount} dage`;
    const displayWk = Number(createWeekInp?.value) || wkNow;
    if (createHintEl) {
      createHintEl.textContent = `${cfg.icon} Uge ${displayWk} · ${daysTxt} — ${cfg.effect}.`;
    }
  };

  /** @param {KeyboardEvent} ev */
  const onCreateModalKeyDown = (ev) => {
    if (ev.key === 'Escape') closeCreateModal();
  };

  function closeCreateModal() {
    createModal?.classList.add('hidden');
    window.removeEventListener('keydown', onCreateModalKeyDown);
  }

  function openCreateModal() {
    flushAllPendingSaves();
    createForm?.reset();
    createWeekEditedManually = false;
    setCreateError('');
    const defWk = Number(active?.week || sem.weeks?.[0]?.week || 1);
    if (createWeekInp) createWeekInp.value = String(defWk);
    if (createNightsInp) createNightsInp.value = '0';
    syncCreateModalUi(false);
    createModal?.classList.remove('hidden');
    window.addEventListener('keydown', onCreateModalKeyDown);
    createTitleInp?.focus();
  }

  container.querySelector('#btn-add-sw')?.addEventListener('click', openCreateModal);
  container.querySelector('#sw-create-close')?.addEventListener('click', closeCreateModal);
  container.querySelector('#sw-create-cancel')?.addEventListener('click', closeCreateModal);
  createModal?.addEventListener('click', (ev) => {
    if (ev.target === createModal) closeCreateModal();
  });

  createForm?.querySelectorAll('input[name="category"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      setCreateError('');
      syncCreateModalUi(true);
    });
  });

  createStartInp?.addEventListener('change', () => {
    const sVal = (createStartInp.value || '').trim();
    if (createEndInp && sVal && (!createEndInp.value || createEndInp.value < sVal)) {
      createEndInp.value = sVal;
    }
    setCreateError('');
    syncCreateModalUi(false);
  });

  createEndInp?.addEventListener('change', () => {
    setCreateError('');
    syncCreateModalUi(false);
  });

  createWeekInp?.addEventListener('input', () => {
    createWeekEditedManually = true;
    syncCreateModalUi(false);
  });

  createForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = (createTitleInp?.value || '').trim();
    if (!title) {
      setCreateError('Indtast en titel på forløbet.');
      createTitleInp?.focus();
      return;
    }

    const cat = getSelectedCreateCat();
    const cfg = CAT_DEFAULTS[cat];
    const sDate = (createStartInp?.value || '').trim();
    const eDate = (createEndInp?.value || '').trim() || sDate;

    if (cat === 'saerlig_dag' && !isCompleteIsoDate(sDate)) {
      setCreateError('Vælg en startdato for en særlig dag / forløb.');
      createStartInp?.focus();
      return;
    }
    if (isCompleteIsoDate(sDate) && isCompleteIsoDate(eDate) && eDate < sDate) {
      setCreateError('Slutdatoen kan ikke ligge før startdatoen.');
      createEndInp?.focus();
      return;
    }

    const fallbackWk = Number(createWeekInp?.value) || Number(active?.week || sem.weeks?.[0]?.week || 1);
    const wk =
      !createWeekEditedManually && isCompleteIsoDate(sDate)
        ? inferPrimaryWeekForDateRange(sDate, eDate, fallbackWk).primaryWeek || fallbackWk
        : fallbackWk;
    const cols = isCompleteIsoDate(sDate) ? buildDateRangeColumns(sDate, eDate) : null;
    const nights = Math.max(0, Math.min(16, Number(createNightsInp?.value) || 0));
    const subtitle = isCompleteIsoDate(sDate)
      ? sDate === eDate
        ? formatDanishDate(sDate)
        : `${formatDanishDate(sDate)} – ${formatDanishDate(eDate)}`
      : '';

    closeCreateModal();
    const created = await store.addSpecialWeek({
      week: wk,
      startDate: isCompleteIsoDate(sDate) ? sDate : '',
      endDate: isCompleteIsoDate(sDate) ? eDate : '',
      startTime: cfg.startTime,
      endTime: cfg.endTime,
      category: cat,
      icon: cfg.icon,
      title,
      subtitle,
      dayCount: cols ? cols.length : cfg.dayCount,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: nights,
      purpose: '',
      internalNotes: '',
      links: []
    });
    selectedSwId = created.id;
    showToast(`Oprettede "${created.title}"`);
  });

  if (active) {
    renderActiveSw(container, container.querySelector('#sw-main-host'), store, sem, active);
  }
}

function renderActiveSw(rootContainer, host, store, sem, sw) {
  presenceService.updateLocalContext({ semId: sem.id, view: 'special', entityId: sw.id });
  const cm = getCatMeta(sw.category);
  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);
  const weekLinks = normalizeLinksArray(sw.links);
  const metaIsOpen = Boolean(swMetaOpenMap.get(sw.id));
  const fallbackWeekMon = getWeekDatesMap(sem, sw.week)?.man || sem.startDate || '';
  const hasInvalidDateOrder = Boolean(sw.startDate && sw.endDate && sw.endDate < sw.startDate);
  const rangeAnalysis =
    isCompleteIsoDate(sw.startDate) && isCompleteIsoDate(sw.endDate) && !hasInvalidDateOrder
      ? inferPrimaryWeekForDateRange(sw.startDate, sw.endDate, sw.week)
      : null;
  const spansMultipleWeeks = Boolean(rangeAnalysis && rangeAnalysis.spannedWeeks.length > 1);
  const weekDiffersFromMajority = Boolean(
    spansMultipleWeeks && rangeAnalysis.primaryWeek && Number(sw.week) !== rangeAnalysis.primaryWeek
  );

  const masterCal = store.getMasterCalendar();
  const calSyncReport =
    sw.category !== 'hjemmespor'
      ? summarizeSpecialWeekCalendarSync(sw, masterCal?.days, masterCal?.holidays || [])
      : null;
  const domCalMeta = calSyncReport?.dominantStatus
    ? CALENDAR_STATUS_META[calSyncReport.dominantStatus]
    : null;

  // Kompakte samhus-chips (VIES / Kursus / Aftaler) integreres direkte i topboksens lukkede/åbne linje — intet separat Semesterkalender-kort!
  const houseInlineChips = [];
  if (calSyncReport && calSyncReport.hasDates) {
    const uniqVies = [...new Set(calSyncReport.viesOverlaps.map((v) => v.label))];
    const uniqKursus = [...new Set(calSyncReport.kursusOverlaps.map((k) => k.label))];
    if (uniqVies.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-vies" title="Samtidig på 🟠 VIES: ${escapeHtml(calSyncReport.viesOverlaps.map((v) => `${formatDanishDate(v.date)} ${v.label}`).join(' · '))}">🟠 VIES: ${escapeHtml(uniqVies.slice(0, 2).join(', '))}${uniqVies.length > 2 ? '…' : ''}</span>`
      );
    }
    if (uniqKursus.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-kursus" title="Samtidig på 🟣 Kursus: ${escapeHtml(calSyncReport.kursusOverlaps.map((k) => `${formatDanishDate(k.date)} ${k.label}`).join(' · '))}">🟣 Kursus: ${escapeHtml(uniqKursus.slice(0, 2).join(', '))}${uniqKursus.length > 2 ? '…' : ''}</span>`
      );
    }
    if (calSyncReport.coordNotes.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-coord" title="${escapeHtml(calSyncReport.coordNotes.map((c) => `${formatDanishDate(c.date)}: ${c.label}`).join(' · '))}">⚠️ Aftale i huset</span>`
      );
    }
  }

  host.innerHTML = `
    <div class="course-page">
      <!-- 1. KOMPAKT STAMDATA-BOKS MED INTEGRERET KALENDER-MENU (⋯) & FAST ^ I ØVERSTE HØJRE HJØRNE -->
      <details class="card collapsible-card" id="sw-meta-details" ${metaIsOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title" id="sw-sum-title">${escapeHtml(sw.icon || '📌')} ${escapeHtml(sw.title)}</span>
            <span class="chip">Uge ${sw.week}</span>
            <span class="chip">${cm.label}</span>
            <span class="chip sw-dt-summary-chip">🕒 ${escapeHtml(fullDateTimeTxt)}</span>
            ${sw.overnightNights > 0 ? `<span class="chip">${sw.overnightNights} overnat.</span>` : ''}
            ${teacherNames(sw.leaders, store.state.teachers)}
            ${houseInlineChips.join('')}
          </div>

          <div class="summary-right-tools">
            ${renderLivePresenceHostHtml({ semId: sem.id, view: 'special', entityId: sw.id })}
            <button type="button"
                    class="btn btn-sm ${sw.studentShare?.enabled || sw.staffShare?.enabled ? 'btn-primary' : 'btn-outline'} sw-share-top-btn"
                    id="btn-sw-open-student-share"
                    title="Del skemaet med elever eller lærere via link og QR-kode (uden login)">
              ${renderShareButtonInnerHtml(Boolean(sw.studentShare?.enabled || sw.staffShare?.enabled), 'Del')}
            </button>
            <div class="more-menu-wrap" id="sw-meta-more-wrap">
              <button type="button" class="summary-more-btn" id="btn-sw-meta-more" title="Semesterkalender & flere valg for forløbet" aria-label="Flere valg for forløbet">⋯</button>
              <div class="more-menu-dropdown is-right hidden" id="sw-meta-more-dropdown">
                ${
                  calSyncReport && calSyncReport.hasDates
                    ? `
                  <button type="button" class="more-menu-item" id="btn-sw-open-in-mcal">
                    <span>🗓️ Se datoer i Halvårskalender →</span>
                    <small>${calSyncReport.vihSyncedCount}/${calSyncReport.dateCount} dage i kalenderen${domCalMeta ? ` · ${domCalMeta.shortLabel}` : ''}</small>
                  </button>
                  <button type="button" class="more-menu-item" id="btn-sw-sync-to-mcal">
                    <span>↻ Opdatér titel &amp; datoer i kalender</span>
                    <small>Synkroniserer forløbet til Semesterkalenderen</small>
                  </button>
                  <div class="more-menu-sep"></div>
                `
                    : ''
                }
                <button type="button" class="more-menu-item is-danger-item" id="btn-delete-sw-top">
                  <span>🗑 Slet dette forløb</span>
                </button>
              </div>
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </div>
        </summary>

        <form id="sw-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label>Titel
              <input type="text" name="title" value="${escapeHtml(sw.title)}" required />
            </label>
            <label>Type / Kategori
              <select name="category">
                <option value="temauge" ${sw.category === 'temauge' || !sw.category ? 'selected' : ''}>🎭 Temauge (erstatter normaluge)</option>
                <option value="rejseuge" ${sw.category === 'rejseuge' ? 'selected' : ''}>✈️ Rejseuge (erstatter normaluge)</option>
                <option value="hjemmespor" ${sw.category === 'hjemmespor' ? 'selected' : ''}>🏡 Hjemmespor (parallelt med rejse)</option>
                <option value="saerlig_dag" ${sw.category === 'saerlig_dag' ? 'selected' : ''}>⭐ Særlig dag / Forløb (1–3 dage i normaluge)</option>
              </select>
            </label>
            <div style="display:grid;grid-template-columns:1fr 1fr 68px;gap:.45rem;">
              <label>Uge
                <input type="number" name="week" value="${sw.week}" min="1" max="53" />
              </label>
              <label>Overnat.
                <input type="number" name="overnightNights" value="${sw.overnightNights}" min="0" max="16" />
              </label>
              <label>Ikon
                <input type="text" name="icon" value="${escapeHtml(sw.icon || '📌')}" style="text-align:center;" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Startdato / Afrejsedag
                <input type="date" name="startDate" value="${escapeHtml(sw.startDate || '')}" data-picker-default="${escapeHtml(fallbackWeekMon)}" />
              </label>
              <label>Start-tid
                <input type="time" name="startTime" value="${escapeHtml(sw.startTime || '')}" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Slutdato / Hjemkomstdag
                <input type="date" name="endDate" value="${escapeHtml(sw.endDate || '')}" data-picker-anchor="startDate" data-picker-default="${escapeHtml(sw.startDate || fallbackWeekMon)}" />
              </label>
              <label>Slut-tid
                <input type="time" name="endTime" value="${escapeHtml(sw.endTime || '')}" />
              </label>
            </div>

            <label>Undertitel på print (valgfri)
              <input type="text" name="subtitle" value="${escapeHtml(sw.subtitle || '')}" placeholder="Fx Ons 16/6 kl. 06:00 – Lør 19/6 kl. 23:30" />
            </label>
          </div>

          ${hasInvalidDateOrder ? '<div class="sw-date-order-warn">⚠️ Slutdato ligger før startdato — ret én af datoerne, så ugedagene i skemaet kan dannes.</div>' : ''}
          ${!sw.startDate || !sw.endDate ? '<div class="sw-week-span-info">📅 Tip: Angiv start- og slutdato, så det er de præcise kalenderdatoer (og ikke kun ugenummeret), der afgør specialskema og faglektioner.</div>' : ''}
          ${
            weekDiffersFromMajority
              ? `
            <div class="sw-week-mismatch-banner">
              <span>💡 Datoerne spænder over uge ${escapeHtml(rangeAnalysis.spannedWeeks.join('–'))}, men flest hverdage (${rangeAnalysis.primaryWeekWeekdays}) ligger i <strong>Uge ${rangeAnalysis.primaryWeek}</strong>.</span>
              <button type="button" class="btn btn-sm btn-primary" id="btn-sw-fix-primary-wk" data-wk="${rangeAnalysis.primaryWeek}">Skift hoveduge til Uge ${rangeAnalysis.primaryWeek}</button>
            </div>
          `
              : spansMultipleWeeks
                ? `
            <div class="sw-week-span-info">
              🛫 Spænder over <strong>Uge ${escapeHtml(rangeAnalysis.spannedWeeks.join('–'))}</strong> · Hoveduge: <strong>Uge ${sw.week}</strong>. Nabougens øvrige dage forbliver normale undervisningsdage.
            </div>
          `
                : ''
          }

          ${
            sw.category === 'saerlig_dag'
              ? `
            <div style="max-width:460px;margin-top:.25rem;">
              <label>Samspil med normalugens skema på disse datoer
                <select name="weekIntegration">
                  <option value="replace_daytime" ${(sw.weekIntegration || 'replace_daytime') === 'replace_daytime' ? 'selected' : ''}>🔄 Erstat dagskemaet kl. 07–18 i ugeskemaet (behold aften/Højskoleaften)</option>
                  <option value="replace_all" ${sw.weekIntegration === 'replace_all' ? 'selected' : ''}>🔄 Erstat hele dagen i ugeskemaet (inkl. aften)</option>
                  <option value="separate" ${sw.weekIntegration === 'separate' ? 'selected' : ''}>📋 Vis kun som separat særplan (lad normalfag blive stående)</option>
                </select>
              </label>
            </div>
          `
              : ''
          }
          ${
            !customDays
              ? `
            <div style="max-width:260px;margin-top:.25rem;">
              <label>Standard ugedage (når specifikke datoer ikke er valgt)
                <select name="dayCount">
                  <option value="5" ${sw.dayCount !== 7 ? 'selected' : ''}>5 dage (Man–Fre)</option>
                  <option value="7" ${sw.dayCount === 7 ? 'selected' : ''}>7 dage (Man–Søn)</option>
                </select>
              </label>
            </div>
          `
              : ''
          }

          <div class="teacher-picker" style="margin-bottom:.35rem;">
            ${renderTeacherMultiSelectHtml({
              fieldName: 'leaders',
              selectedIds: sw.leaders || [],
              teachers: store.state.teachers,
              label: 'Ansvarlige lærere',
              placeholder: 'Søg lærer på navn eller initialer (fx MO, CO)...'
            })}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.55rem;border-top:1px solid var(--border);flex-wrap:wrap;gap:.5rem;">
            <span class="small muted">✓ Datoer, tidspunkter, lærere og stamdata auto-gemmes automatisk.</span>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-delete-sw">🗑 Slet dette forløb</button>
          </div>
        </form>
      </details>

      <!-- 2. INTERAKTIV SKEMA-ZONE -->
      <div id="sw-interactive-plan-zone" class="course-page"></div>

      <!-- 3. INTERNE ARBEJDSNOTER (Åben som standard & udvider sig automatisk i fuld længde) -->
      <details class="card collapsible-card internal-notes-card" id="sw-internal-notes-details" open>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter &amp; praktisk info</span>
            <span class="badge badge-neutral">Kun for lærere · kommer ikke i PDF</span>
            <span class="small muted">${sw.internalNotes ? 'Auto-gemmes løbende' : 'Fx hotel, busselskab, bookinger, kontaktpersoner, evaluering'}</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          <textarea id="sw-internal-notes" rows="4" class="full-w sw-autogrow-notes" placeholder="Skriv praktiske noter, kontaktinfo, aftaler, pakkelister eller erfaringer til næste år (feltet udvider sig automatisk)...">${escapeHtml(sw.internalNotes || '')}</textarea>
        </div>
      </details>

      <!-- 4. TOUCHPOINTS & OPTAKT PÅ KALENDERTJEKLISTEN -->
      ${renderTouchpointsCardHtml(sem, {
        sourceType: 'special',
        sourceId: sw.id,
        sourceLabel: sw.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''),
        defaultWeek: Math.max(1, Number(sw.week || 2) - 2),
        anchorWeek: Number(sw.week || 2)
      })}

      <!-- 5. UGENS DOKUMENTER & LINKS -->
      <div class="card sw-week-links-bar" id="sw-week-links-card">
        <div class="sw-wlb-row">
          <span class="sw-wlb-label">🔗 Dokumenter &amp; links til ugen:</span>
          <div class="les-links-chips" id="sw-week-links-chips">
            ${
              weekLinks.length > 0
                ? renderLinksChipsHtml(weekLinks, { addMoreTitle: 'Tilføj endnu et dokument/link til ugen' })
                : '<span class="small muted">Ingen links tilknyttet endnu (fx rejseprogram, pakkeliste, deltagerark, Google Slides)</span>'
            }
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-toggle-sw-link-adder" style="margin-left:auto;">+ 🔗 Tilføj link</button>
        </div>
        <div class="les-link-adder hidden" id="sw-week-link-adder" style="margin-top:.45rem;">
          <input type="url" id="sw-week-link-url" class="les-link-url-inp" placeholder="Indsæt link til dokument (Google Docs, Sheets, Slides, PDF, hjemmeside)..." />
          <input type="text" id="sw-week-link-lbl" class="les-link-lbl-inp" placeholder="Titel på dokument (fx 'Rejseprogram & pakkeliste')" />
          <button type="button" class="btn btn-sm btn-primary" id="btn-commit-sw-link">Tilføj</button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-cancel-sw-link">✕</button>
        </div>
      </div>

      <!-- 6. OVERORDNET FORMÅL & UBAK (Åben i fuld længde som standard & kan lukkes ned med ^) -->
      <details class="card collapsible-card" id="sw-purpose-details" open>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🎯 Overordnet formål, beskrivelse &amp; UBAK-overvejelser</span>
            <span class="small muted">Auto-gemmes løbende og kommer med i officiel PDF</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          ${createRichEditorHtml('rte-sw-purpose', 'Formål & beskrivelse af forløbet', '', sw.purpose)}
        </div>
      </details>

      <!-- 7. INDHOLDSPLAN FOR UGENS ENKELTE MODULER (Kan lukkes helt ned med ^) -->
      <div id="sw-interactive-modules-zone" class="course-page"></div>
    </div>
  `;

  // Bind Touchpoints & Rich Editor (Formål)
  bindTouchpointsWidget(host, store, {
    sourceType: 'special',
    sourceId: sw.id,
    onRerender: () => renderSpecialWeeks(rootContainer, store)
  });

  bindRichEditors(host, (id, val) => {
    if (id === 'rte-sw-purpose') store.updateSpecialWeek(sw.id, { purpose: val }, true);
  });

  // Bind `⋯`-menu i højre hjørne af Stamdata-summary (uden at klikket folder <details> ud/ind!)
  host.querySelector('#btn-sw-open-student-share')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    flushAllPendingSaves();
    openSpecialWeekShareModal(store, sw.id);
  });

  const metaMoreBtn = host.querySelector('#btn-sw-meta-more');
  const metaMoreDrop = host.querySelector('#sw-meta-more-dropdown');
  metaMoreBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    metaMoreDrop?.classList.toggle('hidden');
  });
  metaMoreDrop?.addEventListener('click', (e) => e.stopPropagation());

  // Bind Ugens Dokumenter & Links (`sw.links`)
  const weekLinkAdder = host.querySelector('#sw-week-link-adder');
  const weekUrlInp = /** @type {HTMLInputElement | null} */ (host.querySelector('#sw-week-link-url'));
  const weekLblInp = /** @type {HTMLInputElement | null} */ (host.querySelector('#sw-week-link-lbl'));
  const openWeekLinkAdder = () => {
    weekLinkAdder?.classList.remove('hidden');
    weekUrlInp?.focus();
  };
  const closeWeekLinkAdder = () => {
    weekLinkAdder?.classList.add('hidden');
    if (weekUrlInp) weekUrlInp.value = '';
    if (weekLblInp) weekLblInp.value = '';
  };
  const commitWeekLink = async () => {
    let u = (weekUrlInp?.value || '').trim();
    if (!u) return;
    flushAllPendingSaves();
    if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
    const lbl = (weekLblInp?.value || '').trim() || deriveLinkLabel(u);
    const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
    const nextLinks = normalizeLinksArray([...(freshSw.links || []), { url: u, label: lbl }]);
    await store.updateSpecialWeek(sw.id, { links: nextLinks }, false);
    showToast(`🔗 Dokument/link "${lbl}" knyttet til ugen`);
  };

  host.querySelector('#btn-toggle-sw-link-adder')?.addEventListener('click', () => {
    if (weekLinkAdder?.classList.contains('hidden')) openWeekLinkAdder();
    else closeWeekLinkAdder();
  });
  host.querySelector('#btn-commit-sw-link')?.addEventListener('click', commitWeekLink);
  host.querySelector('#btn-cancel-sw-link')?.addEventListener('click', closeWeekLinkAdder);
  [weekUrlInp, weekLblInp].forEach((inp) => {
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitWeekLink();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeWeekLinkAdder();
      }
    });
  });
  host.querySelector('#sw-week-links-chips')?.addEventListener('click', async (e) => {
    const rem = /** @type {HTMLElement} */ (e.target).closest('.les-link-remove');
    if (rem) {
      flushAllPendingSaves();
      const idx = Number(/** @type {HTMLElement} */ (rem).dataset.lidx);
      const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
      const next = normalizeLinksArray(freshSw.links).filter((_, i) => i !== idx);
      await store.updateSpecialWeek(sw.id, { links: next }, false);
      return;
    }
    if (/** @type {HTMLElement} */ (e.target).closest('.les-link-add-more')) {
      openWeekLinkAdder();
    }
  });

  // Bind Interne arbejdsnoter (med scoped flusher-nøgle så gamle closures aldrig hober sig op!)
  const notesEl = /** @type {HTMLTextAreaElement | null} */ (host.querySelector('#sw-internal-notes'));
  let notesTimer = null;
  let notesDirty = false;
  const flushNotes = () => {
    if (!notesDirty || !notesEl || !document.body.contains(notesEl)) return;
    clearTimeout(notesTimer);
    notesDirty = false;
    store.updateSpecialWeek(sw.id, { internalNotes: notesEl.value }, true);
  };
  const syncNotesHeight = () => {
    if (!notesEl) return;
    notesEl.style.height = 'auto';
    notesEl.style.height = `${Math.max(115, notesEl.scrollHeight + 4)}px`;
  };
  syncNotesHeight();
  requestAnimationFrame(syncNotesHeight);
  host.querySelector('#sw-internal-notes-details')?.addEventListener('toggle', syncNotesHeight);
  registerPendingFlush(flushNotes, 'sw::notes');
  notesEl?.addEventListener('input', () => {
    syncNotesHeight();
    notesDirty = true;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(flushNotes, 550);
  });
  notesEl?.addEventListener('change', flushNotes);

  // Husk åben/lukket tilstand for Stamdata-boksen
  const metaDetails = host.querySelector('#sw-meta-details');
  if (metaDetails instanceof HTMLDetailsElement) {
    metaDetails.addEventListener('toggle', () => {
      swMetaOpenMap.set(sw.id, metaDetails.open);
    });
  }

  // Bind Stamdata + Intelligent Lærer-Multiselect
  const metaForm = /** @type {HTMLFormElement | null} */ (host.querySelector('#sw-meta-form'));
  bindTeacherMultiSelects(metaForm);

  let metaTimer = null;
  let metaDirty = false;
  let pendingDateRerender = false;

  if (pendingSwMetaFocusName && metaForm) {
    const targetName = pendingSwMetaFocusName;
    pendingSwMetaFocusName = null;
    const focusEl = metaForm.querySelector(`[name="${CSS.escape(targetName)}"]`);
    if (focusEl instanceof HTMLElement) focusEl.focus();
  }

  const readMetaUpdates = ({ weekWasManuallyEdited = false } = {}) => {
    const fd = new FormData(metaForm);
    const rawStart = fdStr(fd, 'startDate').trim();
    const rawEnd = fdStr(fd, 'endDate').trim();
    const sDate = rawStart === '' ? '' : isCompleteIsoDate(rawStart) ? rawStart : sw.startDate || '';
    const eDate = rawEnd === '' ? '' : isCompleteIsoDate(rawEnd) ? rawEnd : sw.endDate || '';
    const resolvedWk = resolveSpecialWeekNumberOnMetaEdit({
      prevStartDate: sw.startDate || '',
      prevEndDate: sw.endDate || '',
      prevWeek: Number(sw.week || 1),
      nextStartDate: sDate,
      nextEndDate: eDate,
      formWeek: Number(fd.get('week') || sw.week),
      weekWasManuallyEdited
    });
    const cols = buildDateRangeColumns(sDate, eDate);
    return {
      title: (fdStr(fd, 'title') || '').trim() || sw.title,
      subtitle: (fdStr(fd, 'subtitle') || '').trim(),
      category: fd.get('category') || 'temauge',
      weekIntegration: fd.get('weekIntegration') || sw.weekIntegration || 'replace_daytime',
      startDate: sDate,
      endDate: eDate,
      startTime: fd.get('startTime') || '',
      endTime: fd.get('endTime') || '',
      week: resolvedWk,
      dayCount: cols ? cols.length : Number(fd.get('dayCount') || sw.dayCount || 5),
      overnightNights: Number(fd.get('overnightNights') || 0),
      icon: (fdStr(fd, 'icon') || '📌').trim() || '📌',
      leaders: fd.getAll('leaders')
    };
  };

  const flushMetaSilent = () => {
    if (!metaDirty || !metaForm || !document.body.contains(metaForm)) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const upd = readMetaUpdates();
    const sumTitle = host.querySelector('#sw-sum-title');
    if (sumTitle) sumTitle.textContent = `${upd.icon} ${upd.title}`;
    store.updateSpecialWeek(sw.id, upd, true);
  };
  registerPendingFlush(flushMetaSilent, 'sw::meta');

  metaForm?.addEventListener('submit', (e) => e.preventDefault());
  metaForm?.querySelectorAll('input[type="text"]:not(.tms-search-inp)').forEach((inp) => {
    inp.addEventListener('input', () => {
      metaDirty = true;
      clearTimeout(metaTimer);
      metaTimer = setTimeout(flushMetaSilent, 500);
    });
    inp.addEventListener('change', flushMetaSilent);
  });

  metaForm?.querySelectorAll('input[type="date"]').forEach((el) => {
    const dateInp = /** @type {HTMLInputElement} */ (el);
    dateInp.addEventListener('change', () => {
      const val = dateInp.value.trim();
      if (val !== '' && !isCompleteIsoDate(val)) return;
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      if (dateInp.dataset.vihDpCommit === '1' || document.activeElement !== dateInp) {
        pendingDateRerender = false;
        store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
      } else {
        pendingDateRerender = true;
        store.updateSpecialWeek(sw.id, readMetaUpdates(), true);
      }
    });

    dateInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = dateInp.value.trim();
        if (val === '' || isCompleteIsoDate(val)) {
          e.preventDefault();
          pendingDateRerender = false;
          clearTimeout(metaTimer);
          metaDirty = false;
          if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
          pendingSwMetaFocusName = dateInp.name || null;
          store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
        }
      }
    });

    dateInp.addEventListener('blur', (e) => {
      const val = dateInp.value.trim();
      if (val !== '' && !isCompleteIsoDate(val)) return;
      if (!pendingDateRerender) return;
      pendingDateRerender = false;
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      const nextEl = e.relatedTarget;
      if (nextEl instanceof HTMLElement && metaForm?.contains(nextEl) && nextEl.getAttribute('name')) {
        pendingSwMetaFocusName = nextEl.getAttribute('name');
      }
      store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
    });
  });

  metaForm?.querySelectorAll('select, input[type="number"], input[type="time"], .tms-wrap').forEach((el) => {
    el.addEventListener('change', () => {
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      const isWeekField = el.getAttribute('name') === 'week';
      store.updateSpecialWeek(sw.id, readMetaUpdates({ weekWasManuallyEdited: isWeekField }), false);
    });
  });

  host.querySelector('#btn-sw-fix-primary-wk')?.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    const targetWk = Number(btn.dataset.wk || 0);
    if (!targetWk) return;
    if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
    store.updateSpecialWeek(sw.id, { week: targetWk }, false);
    showToast(`✓ Hoveduge sat til Uge ${targetWk} — nabougen er nu normaluge igen!`);
  });

  host.querySelector('#btn-sw-sync-to-mcal')?.addEventListener('click', async () => {
    metaMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const cnt = await store.syncSpecialWeekToMasterCalendar(sw.id, { overwriteExisting: true });
    showToast(`🗓️ Synkroniserede ${cnt} dag(e) med Semester- & Årskalenderen!`);
  });

  host.querySelector('#btn-sw-open-in-mcal')?.addEventListener('click', () => {
    metaMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const range = inferSemesterCalendarRange(sem);
    window.dispatchEvent(
      new CustomEvent('vih:navigate', {
        detail: {
          view: 'calendar',
          calendarRange: {
            startDate: range.startDate,
            endDate: range.endDate,
            focusIso: sw.startDate || sem.startDate,
            subView: 'matrix'
          }
        }
      })
    );
  });

  const handleDeleteSw = async () => {
    metaMoreDrop?.classList.add('hidden');
    const ok = confirm(`Vil du flytte "${sw.title}" (Uge ${sw.week}) til Papirkurven?

(Forløbet kan straks fortrydes eller gendannes fra Papirkurven).`);
    if (!ok) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const deletedTitle = sw.title;
    selectedSwId = null;
    const trash = await store.deleteSpecialWeek(sw.id);
    showUndoToast(
      `🗑 "${deletedTitle}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  };
  host.querySelector('#btn-delete-sw')?.addEventListener('click', handleDeleteSw);
  host.querySelector('#btn-delete-sw-top')?.addEventListener('click', handleDeleteSw);

  // Monter den lynhurtige interaktive skema- & modulzone
  const zoneEl = /** @type {HTMLElement} */ (host.querySelector('#sw-interactive-plan-zone'));
  mountSwInteractivePlanZone(rootContainer, zoneEl, store, sem, sw.id);
}

/**
 * Isoleret, lynhurtig rendering af Skemaeksempler + Spor + Visuel Skemaeditor + Modul-indholdsplan.
 * Når brugeren skifter mellem `🌐 Fællesskema`, `🏐 Boldspil`, `👁️ Alle samlet` eller skifter mellem
 * `✓ Gældende` og `💡 Eksempel 1`, kaldes KUN denne funktion — uden at genbygge overblikket over
 * alle 13 temauger, stamdata, rich-text-editorer eller touchpoints!
 */
function mountSwInteractivePlanZone(_rootContainer, zoneEl, store, sem, swId) {
  if (!zoneEl) return;
  const freshSem = store.getSemester() || sem;
  const sw = (freshSem.specialWeeks || []).find((s) => s.id === swId);
  if (!sw) return;

  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);
  const dayColumns = customDays || (sw.dayCount === 7 ? STD_DAYS_7 : STD_DAYS_5);
  const dayKeysForTpl = customDays
    ? customDays.map((c) => c.key)
    : sw.dayCount === 7
      ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']
      : ['man', 'tir', 'ons', 'tor', 'fre'];

  const swProposals = sw.proposals || [];
  const activePropId = getSelectedProposalId('special', sw.id, swProposals);
  const activeProp = activePropId ? swProposals.find((p) => p.id === activePropId) : null;

  // Skemaeksempler (`activeProp`) gælder for Fællesskemaet og nedarves live på sporene!
  const baseCommonRaw = activeProp ? activeProp.schedule || [] : sw.schedule || [];
  const trackCtx = resolveActiveSpecialWeekTrackContext(sw, baseCommonRaw, customDays);
  const shownSchedule = trackCtx.editorSchedule;
  const rerenderZoneFast = () => mountSwInteractivePlanZone(_rootContainer, zoneEl, store, freshSem, sw.id);

  const isOnStaffOnlyTrack = Boolean(trackCtx.mode === 'track' && trackCtx.activeSubTrack?.staffOnly);

  zoneEl.innerHTML = `
    <!-- 3. VISUEL SKEMAEDITOR MED FAST STRUKTUR, SPOR & SKEMAFORSLAG -->
    <div class="card vsched-card-tight" id="sw-schedule-card">
      <div id="sw-subtracks-host">${renderSpecialWeekSubTracksBarHtml(sw, trackCtx, store.state.teachers, dayColumns, activeProp ? activeProp.name : '')}</div>
      <div id="sw-proposals-host">${
        trackCtx.mode === 'common'
          ? renderProposalsBarHtml({
              targetKind: 'special',
              targetId: sw.id,
              proposals: swProposals,
              activeProposalId: activePropId,
              liveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Hovedskema',
              liveScheduleName: sw.liveScheduleName || '',
              scopePrefix: trackCtx.hasTracks ? '🌐 Fællesskema:' : '📋 Skema:',
              hideWhenEmpty: true
            })
          : ''
      }</div>
      <div id="sw-vsched-host"></div>
    </div>
  `;
  const modZoneEl = /** @type {HTMLElement | null} */ (
    zoneEl.parentElement?.querySelector('#sw-interactive-modules-zone') || null
  );
  if (modZoneEl) {
    modZoneEl.innerHTML = isOnStaffOnlyTrack
      ? ''
      : renderSpecialWeekModulesPlanHtml({
          sem: freshSem,
          sw,
          trackCtx,
          activeProp,
          customDays,
          shownSchedule,
          teachersList: store.state.teachers
        });
  }

  // Bind Skemaeksempler + Spor med den lynhurtige lokale zone-rerender!
  const bindPropsAndTracks = () => {
    bindProposalsBar(zoneEl, store, {
      targetKind: 'special',
      targetId: sw.id,
      proposals: swProposals,
      liveScheduleName: sw.liveScheduleName || '',
      defaultLiveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Gældende skema',
      onRerender: rerenderZoneFast
    });
    bindSpecialWeekSubTracksEvents(zoneEl, store, sw, trackCtx, {
      onRerender: rerenderZoneFast
    });
  };
  bindPropsAndTracks();

  const swChecklist = (freshSem.checklist || []).filter(
    (c) =>
      !c.archived &&
      !c.done &&
      !c.targetOfferingId &&
      (checklistItemMatchesWeek(c, sw.week) || (c.sourceType === 'special' && c.sourceId === sw.id))
  );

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
          targetKind: 'special',
          targetId: sw.id,
          proposalId: activeProp.id,
          updates: { schedule: newSched }
        },
        silent
      );
    } else if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
      await store.updateSpecialWeekSubTrack(
        sw.id,
        trackCtx.activeSubTrack.id,
        { schedule: newSched },
        silent
      );
    } else if (trackCtx.mode === 'common') {
      await store.updateSpecialWeek(sw.id, { schedule: newSched }, silent);
    }
  };

  const insertStandardTemplate = async () => {
    const tpl = [];
    dayKeysForTpl.forEach((dk, i) => {
      tpl.push({
        id: `t1-${i}`,
        day: dk,
        title: 'Morgenmad',
        start: '07:30',
        end: '08:15',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      tpl.push({
        id: `t2-${i}`,
        day: dk,
        title: 'Formiddagsmodul',
        start: '09:00',
        end: '12:00',
        color: '#2563eb',
        textColor: '#ffffff',
        type: 'undervisning',
        ubakPct: 55,
        note: '',
        content: '',
        links: []
      });
      tpl.push({
        id: `t3-${i}`,
        day: dk,
        title: 'Frokost',
        start: '12:00',
        end: '12:45',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      tpl.push({
        id: `t4-${i}`,
        day: dk,
        title: 'Eftermiddagsmodul',
        start: '13:30',
        end: '16:00',
        color: '#22c55e',
        textColor: '#ffffff',
        type: 'undervisning',
        ubakPct: 55,
        note: '',
        content: '',
        links: []
      });
      tpl.push({
        id: `t5-${i}`,
        day: dk,
        title: 'Aftensamling / Fællesskab',
        start: '19:30',
        end: '21:00',
        color: '#7c3aed',
        textColor: '#ffffff',
        type: 'samvaer',
        ubakPct: 0,
        note: '',
        content: '',
        links: []
      });
    });
    await saveScheduleTarget(tpl, false);
    showToast(`⚡ Indsatte ${dayKeysForTpl.length}-dags skabelon`);
  };

  const insertMealsOnly = async () => {
    const meals = [];
    dayKeysForTpl.forEach((dk, i) => {
      meals.push({
        id: `m1-${i}`,
        day: dk,
        title: 'Morgenmad',
        start: '07:30',
        end: '08:15',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      meals.push({
        id: `m2-${i}`,
        day: dk,
        title: 'Frokost',
        start: '12:00',
        end: '12:45',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      meals.push({
        id: `m3-${i}`,
        day: dk,
        title: 'Aftensmad',
        start: '17:45',
        end: '18:30',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
    });
    await saveScheduleTarget(meals, false);
    showToast('☕ Indsatte dagens måltider');
  };

  const copyNormalWeekScheduleIn = async () => {
    if (
      shownSchedule.length > 0 &&
      !confirm(
        'Vil du kopiere alle moduler fra normalugens fagskema (Idræt, Kompetence, Fællesfag osv.) ind her?\n\n(Du kan altid tømme skemaet igen via ⋯ i øverste højre hjørne).'
      )
    ) {
      return;
    }
    if (activeProp && trackCtx.mode === 'common') {
      await store.loadBaseScheduleIntoProposal({
        targetKind: 'special',
        targetId: sw.id,
        proposalId: activeProp.id
      });
    } else {
      await store.applyBaseScheduleToSpecialWeek(sw.id);
    }
    showToast('🗓️ Kopierede normalugens fagskema ind');
  };

  const contextBadge =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? `${trackCtx.activeSubTrack.icon} Spor: ${trackCtx.activeSubTrack.name}`
      : trackCtx.mode === 'all'
        ? '👁️ Alle spor samlet'
        : activeProp
          ? `💡 Forslag: ${activeProp.name}`
          : trackCtx.hasTracks
            ? '🌐 Fællesskema'
            : '✓ Gældende skema';

  const contextTone =
    trackCtx.mode === 'track'
      ? 'track'
      : activeProp
        ? 'draft'
        : trackCtx.hasTracks && trackCtx.mode === 'common'
          ? 'common'
          : 'live';

  const editorTitle =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? `${sw.title} — ${trackCtx.activeSubTrack.name}`
      : activeProp && trackCtx.mode === 'common'
        ? `${sw.title} — ${activeProp.name}`
        : sw.title;

  const scheduleMoreMenuItems = [
    {
      label: '🔗 Del skema (Link & QR til elever / lærere)...',
      sub: sw.studentShare?.enabled
        ? '🟢 Aktivt delingslink — tilpas visning eller hent QR'
        : 'Opret mobil-venligt link og QR uden login',
      onClick: () => {
        flushAllPendingSaves();
        openSpecialWeekShareModal(store, sw.id);
      }
    },
    ...(trackCtx.mode === 'common'
      ? [
          {
            dividerBefore: true,
            label: '✏️ Omdøb det gældende skema...',
            sub: sw.liveScheduleName
              ? `Nuværende navn: "${sw.liveScheduleName}"`
              : 'Giv det gældende skema et tydeligt navn',
            onClick: () =>
              promptAndRenameLiveSchedule(store, {
                targetKind: 'special',
                targetId: sw.id,
                currentName: sw.liveScheduleName || '',
                defaultLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Gældende skema',
                onRerender: rerenderZoneFast
              })
          },
          {
            label: '💡 + Nyt skemaforslag...',
            sub: trackCtx.hasTracks
              ? 'Lav et alternativt forslag på 🌐 Fællesskemaet'
              : 'Afprøv et forslag uden at ændre det gældende skema',
            onClick: () =>
              promptAndCreateScheduleProposal(store, {
                targetKind: 'special',
                targetId: sw.id,
                proposals: swProposals,
                basis: 'current',
                onRerender: rerenderZoneFast
              })
          }
        ]
      : []),
    {
      label: '🔀 + Tilføj spor (nedarver fra Fællesskema)...',
      sub: 'Fx Boldspil og Cykling med fælles morgen-/aftensamling',
      onClick: () => promptAndCreateSubTrack(store, sw, trackCtx, rerenderZoneFast)
    },
    {
      label: '🔒 + Tilføj internt booking- / lærerspor...',
      sub: 'Kun for lærere (fx banetider på La Santa) — kan lægges som baggrundslag',
      onClick: () =>
        promptAndCreateSubTrack(store, sw, trackCtx, rerenderZoneFast, 'special', {
          defaultStaffOnly: true
        })
    },
    ...(trackCtx.mode === 'common'
      ? [
          {
            dividerBefore: true,
            label: `⚡ Indsæt ${dayKeysForTpl.length}-dags temaskabelon`,
            sub: 'Måltider + formiddags-, eftermiddags- og aftenmodul',
            onClick: insertStandardTemplate
          },
          {
            label: '☕ Indsæt kun måltider',
            sub: 'Morgenmad, frokost og aftensmad (ren tavle)',
            onClick: insertMealsOnly
          },
          {
            label: '🗓️ Kopiér normalugens fagskema ind',
            sub: 'Henter fagblokke fra en almindelig uge (Idræt, Kompetence m.fl.)',
            onClick: copyNormalWeekScheduleIn
          }
        ]
      : [])
  ];

  const emptyStarterActions =
    trackCtx.mode === 'common'
      ? [
          {
            label: `⚡ Indsæt ${dayKeysForTpl.length}-dags temaskabelon`,
            hint: 'Indsætter måltider samt formiddags-, eftermiddags- og aftenmodul',
            primary: true,
            onClick: insertStandardTemplate
          },
          {
            label: '☕ Start kun med måltider',
            hint: 'Indsætter morgenmad, frokost og aftensmad så du selv kan trække aktiviteter ind',
            onClick: insertMealsOnly
          },
          {
            label: '🔀 Opdel i Fællesskema + Spor',
            hint: 'Opret spor (fx Boldspil og Cykling) der arver fællesmoduler fra Fællesskemaet',
            onClick: () => promptAndCreateSubTrack(store, sw, trackCtx, rerenderZoneFast)
          }
        ]
      : [];

  mountVisualScheduleEditor(zoneEl.querySelector('#sw-vsched-host'), {
    schedule: shownSchedule,
    mode: 'special',
    dayCount: dayKeysForTpl.length,
    customDays,
    travelMeta: {
      startDate: sw.startDate,
      startTime: sw.startTime,
      endDate: sw.endDate,
      endTime: sw.endTime
    },
    title: editorTitle,
    subtitle: sw.subtitle || fullDateTimeTxt,
    semesterTitle: freshSem.title,
    semester: freshSem,
    weekNum: sw.week,
    contextBadge,
    contextTone,
    moreMenuItems: scheduleMoreMenuItems,
    emptyStarterActions,
    allowClearSchedule: trackCtx.mode !== 'all',
    isStaffOnlyTrack: isOnStaffOnlyTrack,
    staffOverlayBlocks: trackCtx.staffOverlayBlocks || [],
    governanceState:
      trackCtx.mode === 'common' && (swProposals.length > 0 || Boolean((sw.liveScheduleName || '').trim()))
        ? activeProp
          ? 'proposal'
          : 'live'
        : '',
    governanceLabel: activeProp
      ? activeProp.name
      : sw.liveScheduleName || (trackCtx.hasTracks ? 'Fællesskema' : sw.title),
    onRenameLiveSchedule:
      trackCtx.mode === 'common'
        ? () =>
            promptAndRenameLiveSchedule(store, {
              targetKind: 'special',
              targetId: sw.id,
              currentName: sw.liveScheduleName || '',
              defaultLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Gældende skema',
              onRerender: rerenderZoneFast
            })
        : null,
    subTracksForExport: trackCtx.subTracks || [],
    onCreateProposalFromImport: (blocks, propLabel) =>
      createProposalFromImportedSchedule(store, {
        targetKind: 'special',
        targetId: sw.id,
        proposals: swProposals,
        customSchedule: blocks,
        label: propLabel,
        onRerender: rerenderZoneFast
      }),
    onImportMultiTrack: async ({ commonBlocks, tracks, importMode }) => {
      const res = await store.importMultiTrackToSpecialWeek(sw.id, {
        commonBlocks,
        tracks,
        importMode
      });
      showUndoToast(
        `📋 Importerede fællesskema + ${tracks.length} spor på "${sw.title}"`,
        res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
      );
      rerenderZoneFast();
    },
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash(
        'schedule_blocks',
        label,
        sw.title,
        trackCtx.mode === 'track' && trackCtx.activeSubTrack
          ? {
              scopeKind: 'special_track',
              swId: sw.id,
              trackId: trackCtx.activeSubTrack.id,
              previousSchedule: prevBlocks
            }
          : { scopeKind: 'special', swId: sw.id, previousSchedule: prevBlocks }
      );
    },
    teachersList: store.state.teachers,
    weekChecklistItems: swChecklist,
    disruptionPalette: store.getDisruptionPalette(),
    onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
    onResetDisruptionPalette: () => store.resetDisruptionPalette(),
    viggoFallbackPrefix: trackCtx.activeSubTrack ? `${sw.id}::${trackCtx.activeSubTrack.id}` : sw.id,
    onToggleViggoDay: async (vKey, sig) => {
      const synced = await store.toggleViggoDaySync(vKey, sig);
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    },
    onBatchViggoWeek: async (entries, targetState) => {
      await store.setViggoDaysBatch(entries, targetState);
      showToast(
        targetState
          ? `🔵 Markerede alle ${entries.length} dage som lagt i Viggo!`
          : '⚪ Nulstillede Viggo-markering'
      );
    },
    scheduleNotesHtml: sw.scheduleNotes || '',
    scheduleNoteConfig: {
      id: 'rte-sw-sched-note',
      label: '📝 Kort note til ugens skema',
      initialHtml: sw.scheduleNotes || '',
      placeholder:
        'Skriv en kort note under skemaet (fx mødetid, transport, påklædning, fælles rammer eller praktisk info)...',
      onSave: (val) => store.updateSpecialWeek(sw.id, { scheduleNotes: val }, true)
    },
    readOnly: trackCtx.mode === 'all',
    initialEditBlockId: trackCtx.initialEditBlockId,
    inheritedTrackLabel: trackCtx.activeSubTrack
      ? `${trackCtx.activeSubTrack.icon} ${trackCtx.activeSubTrack.name}`
      : '',
    trackTransferTargets: buildSwTrackTransferTargets(),
    onTransferBlockToTrack: async ({
      block,
      targetTrackId,
      transferMode,
      remainingSourceBlocks,
      wasUnsavedDraft
    }) => {
      flushAllPendingSaves();
      const latestSem = store.getSemester() || freshSem;
      const latestSw = (latestSem.specialWeeks || []).find((s) => s.id === sw.id) || sw;
      const prevSourceSnapshot = stripInheritedBlocksForTrackSave(shownSchedule).map((x) => ({ ...x }));
      const targetTrk =
        targetTrackId === '__common__'
          ? null
          : (latestSw.subTracks || []).find((t) => t.id === targetTrackId) || null;
      if (targetTrackId !== '__common__' && !targetTrk) return;

      const prevTargetSnapshot =
        targetTrackId === '__common__'
          ? (activeProp ? activeProp.schedule || [] : latestSw.schedule || []).map((x) => ({ ...x }))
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
                targetKind: 'special',
                targetId: sw.id,
                proposalId: activeProp.id,
                updates: { schedule: schedArr }
              },
              silent
            );
          } else {
            await store.updateSpecialWeek(sw.id, { schedule: schedArr }, silent);
          }
        } else {
          await store.updateSpecialWeekSubTrack(sw.id, targetTrackId, { schedule: schedArr }, silent);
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
          rerenderZoneFast();
        }
      );
      rerenderZoneFast();
    },
    onEditInCommonSchedule: (cbid) => {
      flushAllPendingSaves();
      setSelectedSpecialWeekSubTrack(sw.id, '__common__', cbid);
      rerenderZoneFast();
    },
    onCustomizeCommonBlockOnTrack: async (cbid) => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const clonedId = await store.customizeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      if (clonedId) setSelectedSpecialWeekSubTrack(sw.id, trackCtx.activeSubTrack.id, clonedId);
      showToast(`✂️ Oprettede lokal tilpasning på ${trackCtx.activeSubTrack.name}`);
      rerenderZoneFast();
    },
    onExcludeCommonBlockOnTrack: async (cbid) => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      await store.excludeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
    },
    presentationTrackGroups: trackCtx.hasTracks
      ? [{ ariaLabel: 'Vælg spor', options: buildPresentationSubTrackOptions(trackCtx) }]
      : [],
    onSelectPresentationTrack: (targetTrackId) => {
      flushAllPendingSaves();
      setSelectedSpecialWeekSubTrack(sw.id, targetTrackId);
      rerenderZoneFast();
    },
    onSelectCombinedBlock: (blk) => {
      flushAllPendingSaves();
      if (blk._fromSubTrackId) {
        setSelectedSpecialWeekSubTrack(sw.id, blk._fromSubTrackId, blk._fromSubTrackBlockId || null);
      } else {
        setSelectedSpecialWeekSubTrack(sw.id, '__common__', blk._commonBlockId || blk.id);
      }
      rerenderZoneFast();
    },
    onChecklistItemPlaced: (chkId, dayKey) => {
      if (!activeProp) {
        store.markChecklistPlacedOnSchedule(chkId, sw.week, dayKey);
        showToast('👌 Krydsede punktet af på Kalendertjeklisten');
      } else {
        showToast('📌 Punkt lagt ind i eksemplet (krydses af, når eksemplet gøres gældende)');
      }
    },
    onMoveBlockToIsoDate: (updatedBlk, targetIso) =>
      store.moveScheduleBlockToIsoDate({
        targetIso,
        updatedBlock: updatedBlk,
        preferSpecial: true,
        excludeSwId: sw.id
      }),
    onChange: (newSched) => saveScheduleTarget(newSched, false)
  });

  bindSpecialWeekModulesPlanEvents({
    zoneEl: modZoneEl || zoneEl,
    store,
    sem: freshSem,
    sw,
    trackCtx,
    activeProp,
    customDays,
    resolveTrackContext: (freshSwNow, rawCommonNow) =>
      resolveActiveSpecialWeekTrackContext(freshSwNow, rawCommonNow, customDays),
    saveScheduleTarget,
    flushKey: 'sw::modules'
  });
}
