/**
 * First-Class Tværgående Årskalender (🔵 VIH · 🟠 VIES · 🟣 KURSUS)
 * - Går på tværs af år og semestre (2026–2030+) inkl. sommer- og juleperioder
 * - Hurtig Sheets-tastning (Enter = næste dag, Shift+Enter = forrige dag, Alt+PilNed / ↧ = gentag til næste dag)
 * - Sæson-matrix (5–6 måneder side om side) med automatisk Weekend-kvoteregnskab for VIH
 * - Forslags-bakke med live tværgående konflikt-tjek mod VIES og Kursus (ingen støj inde på fagene!)
 * - Viggo-prik (Grå / Blå / Gul ring ved ændring) + Top-down planlægning ned i Indholdsplanen & Ugeskemaet
 */

import { CALENDAR_CATEGORIES, WEEKEND_SUBTYPES, CALENDAR_TRACKS } from '../data/calendar-meta.js';
import {
  enumerateIsoDates,
  getIsoWeekNumber,
  formatDanishDate,
  resolveMasterDateSemesterContext,
  computeVihWeekendQuotaSummary,
  exportOversigtCsvText
} from '../services/calendar-engine.js';
import { registerPendingFlush, flushAllPendingSaves } from '../services/flush-queue.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { renderAnnualPlanSubView, selectAnnualPlanYear } from './aarsplan-view.js';
import { escapeHtml, showToast } from './utils.js';

const MONTH_NAMES = ['Januar', 'Februar', 'Marts', 'April', 'Maj', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'December'];
const WD_SHORT = ['Sø', 'Ma', 'Ti', 'On', 'To', 'Fr', 'Lø'];

const RANGE_PRESETS = [
  { id: 'E2026', label: 'E2026 (Aug–Dec 26)', start: '2026-08-01', end: '2026-12-31' },
  { id: 'F2027', label: 'F2027 (Jan–Jun 27)', start: '2027-01-01', end: '2027-06-30' },
  { id: 'SOM2027', label: 'Sommer 27 (Jul–Aug)', start: '2027-07-01', end: '2027-08-31' },
  { id: 'E2027', label: 'E2027 (Aug–Dec 27)', start: '2027-08-01', end: '2027-12-31' },
  { id: 'F2028', label: 'F2028 (Jan–Jun 28)', start: '2028-01-01', end: '2028-06-30' },
  { id: 'Y2027', label: 'Hele 2027', start: '2027-01-01', end: '2027-12-31' },
  { id: 'Y2028', label: 'Hele 2028', start: '2028-01-01', end: '2028-12-31' }
];

let calUiState = {
  subView: 'sheets', // 'sheets' | 'matrix'
  presetId: 'F2027',
  startDate: '2027-01-01',
  endDate: '2027-06-30',
  matrixTrack: 'vih', // 'vih' | 'vies' | 'kursus'
  categoryFilter: 'all',
  viewFilter: 'all', // 'all' | 'active_days' | 'student_only' | 'tentative_only' | 'viggo_pending' | 'conflicts_only'
  searchQuery: '',
  showProposalsDrawer: false,
  placingProposalId: null,
  detailModalIso: null,
  soloFullscreen: false
};

export function jumpToMasterCalendarRange({ startDate, endDate, focusIso = null }) {
  if (startDate && endDate) {
    const match = RANGE_PRESETS.find(p => p.start === startDate && p.end === endDate);
    calUiState.presetId = match ? match.id : 'custom';
    calUiState.startDate = startDate;
    calUiState.endDate = endDate;
  }
  calUiState.subView = 'sheets';
  calUiState._scrollFocusIso = focusIso;
}

export function isCalendarSoloModeActive(store) {
  return Boolean(store.isCalendarOnlyUser() || calUiState.soloFullscreen);
}

export function setCalendarSoloMode(val) {
  calUiState.soloFullscreen = Boolean(val);
}

export function setMasterCalendarSubView(sv, yearId = null) {
  if (['sheets', 'matrix', 'aarsplan'].includes(sv)) {
    calUiState.subView = sv;
  }
  if (yearId) selectAnnualPlanYear(yearId);
}

function getViggoDotState(trackItem, isoDate) {
  if (!trackItem || trackItem._cleared || !(trackItem.title || '').trim()) {
    return { show: false, status: 'none' };
  }
  // Løse forslag og "Evt."-punkter skal først i Viggo når de er fastlagt (medmindre de allerede var synkroniseret)
  const isSynced = Boolean(trackItem.viggo?.synced);
  if (trackItem.status && trackItem.status !== 'confirmed' && !isSynced) {
    return { show: false, status: 'none' };
  }
  if (!isSynced) return { show: true, status: 'pending' };
  const curSig = `${isoDate}|${(trackItem.title || '').trim()}|${trackItem.time || ''}`;
  if (trackItem.viggo?.sig && trackItem.viggo.sig !== curSig) {
    return { show: true, status: 'changed' };
  }
  return { show: true, status: 'synced', by: trackItem.viggo?.by || '' };
}

export function renderMasterCalendarView(container, store) {
  const cal = store.getMasterCalendar();
  const isCalOnly = store.isCalendarOnlyUser();
  const primaryTrack = store.getUserPrimaryTrack();
  if (isCalOnly && calUiState._lastUserRole !== store.currentUser?.role) {
    calUiState._lastUserRole = store.currentUser?.role;
    calUiState.matrixTrack = primaryTrack;
  }
  const canSeeAarsplan = store.currentUser?.role !== 'calendar_vies';
  if (!canSeeAarsplan && calUiState.subView === 'aarsplan') {
    calUiState.subView = 'sheets';
  }

  const holidayMap = new Map((cal.holidays || []).map(h => [h.date, h.name]));
  const proposals = cal.proposals || [];
  const allRangeDates = enumerateIsoDates(calUiState.startDate, calUiState.endDate, 750);

  // Optæl Viggo-mangler i aktuelt interval for primært spor (typisk VIH eller VIES)
  const viggoTrack = primaryTrack === 'vies' ? 'vies' : 'vih';
  const pendingViggoDates = [];
  for (const iso of allRangeDates) {
    const item = cal.days?.[iso]?.[viggoTrack];
    const vs = getViggoDotState(item, iso);
    if (vs.show && (vs.status === 'pending' || vs.status === 'changed')) {
      pendingViggoDates.push(iso);
    }
  }

  // Filtrér datoer i Sheets-visningen
  const q = calUiState.searchQuery.trim().toLowerCase();
  const visibleDates = allRangeDates.filter(iso => {
    const dObj = cal.days?.[iso] || {};
    const vih = (!dObj.vih?._cleared && dObj.vih?.title) ? dObj.vih : null;
    const vies = (!dObj.vies?._cleared && dObj.vies?.title) ? dObj.vies : null;
    const kursus = (!dObj.kursus?._cleared && dObj.kursus?.title) ? dObj.kursus : null;
    const coord = (dObj.coordNote || '').trim();
    const hol = holidayMap.get(iso) || '';

    if (calUiState.categoryFilter !== 'all') {
      if (!vih || vih.category !== calUiState.categoryFilter) return false;
    }

    if (calUiState.viewFilter === 'active_days') {
      if (!vih && !vies && !kursus && !coord && !hol) return false;
    } else if (calUiState.viewFilter === 'student_only') {
      if (!vih || vih.audience === 'staff' || vih.status !== 'confirmed') return false;
    } else if (calUiState.viewFilter === 'tentative_only') {
      const hasPropOnDate = proposals.some(p => p.suggestedDate === iso);
      const hasTent = (vih && vih.status !== 'confirmed') || (vies && vies.status !== 'confirmed') || hasPropOnDate;
      if (!hasTent) return false;
    } else if (calUiState.viewFilter === 'viggo_pending') {
      const vs = getViggoDotState(dObj[viggoTrack], iso);
      if (!vs.show || vs.status === 'synced') return false;
    } else if (calUiState.viewFilter === 'conflicts_only') {
      const activeTracksCount = (vih ? 1 : 0) + (vies ? 1 : 0) + (kursus ? 1 : 0);
      if (activeTracksCount < 2 && !coord) return false;
    }

    if (q) {
      const hay = `${iso} ${formatDanishDate(iso)} ${hol} ${vih?.title || ''} ${vih?.notes || ''} ${vies?.title || ''} ${kursus?.title || ''} ${coord}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const weekendQuotas = computeVihWeekendQuotaSummary(cal, store.state.semesters, calUiState.startDate, calUiState.endDate);
  const soloActive = isCalendarSoloModeActive(store);

  container.innerHTML = `
    ${isCalOnly ? renderCalendarOnlyTopbarHtml(store) : (soloActive ? `
      <div class="solo-exit-bar">
        <button type="button" class="btn btn-sm btn-primary btn-exit-solo-cal">← Tilbage til Indholdsplan & Menu</button>
        <span class="small muted">Fuldskærms-visning af Årskalenderen er aktiv (tryk <code>Esc</code> eller klik på knappen for at vise venstremenuen igen)</span>
      </div>
    ` : '')}

    <div class="page-head" style="margin-bottom:.75rem;">
      <div>
        <h1>🗓️ Årskalender — VIH · VIES · Kursus</h1>
        <p class="subtitle">
          Tværgående kalender på tværs af år og semestre — tast direkte i rækkerne som i Sheets (<code>Enter</code> = næste dag, <code>Tab</code> = næste spor, <code>Alt+↓</code> = gentag til dagen under).
        </p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm ${calUiState.showProposalsDrawer ? 'btn-primary' : 'btn-outline'}" id="btn-mcal-proposals">
          💡 Forslags-bakke (${proposals.length})
        </button>
        <label class="btn btn-sm btn-outline" style="margin:0;cursor:pointer;flex-direction:row;" title="Importér OVERSIGT CSV fra Google Sheets">
          📥 Import CSV
          <input type="file" id="inp-mcal-csv" accept=".csv,text/csv" style="display:none;" />
        </label>
        <button type="button" class="btn btn-sm btn-outline" id="btn-mcal-export-csv" title="Eksportér valgt periode som Google Sheets CSV">
          📤 Eksport CSV
        </button>
        <button type="button" class="btn btn-sm btn-outline" id="btn-mcal-print" title="Udskriv aktuel kalenderoversigt (A4)">
          🖨 Print
        </button>
        ${!isCalOnly ? `
          <button type="button" class="btn btn-sm ${soloActive ? 'btn-primary' : 'btn-outline'}" id="btn-mcal-solo" title="Skjul venstremenuen for fuld kalenderbredde">
            ${soloActive ? '← Tilbage til Indholdsplan' : '⛶ Kun kalender'}
          </button>
        ` : ''}
      </div>
    </div>

    <!-- PERIODE- & VISNINGSVÆLGER -->
    <div class="card mcal-toolbar-card">
      <div class="mcal-toolbar-row">
        <div class="seg-group">
          <button type="button" class="seg-btn mcal-view-btn ${calUiState.subView === 'sheets' ? 'active' : ''}" data-sv="sheets">
            📋 Sheets-overblik (VIH · VIES · Kursus)
          </button>
          <button type="button" class="seg-btn mcal-view-btn ${calUiState.subView === 'matrix' ? 'active' : ''}" data-sv="matrix">
            🗓️ Sæson-matrix & Weekend-regnskab
          </button>
          ${canSeeAarsplan ? `
            <button type="button" class="seg-btn mcal-view-btn ${calUiState.subView === 'aarsplan' ? 'active' : ''}" data-sv="aarsplan">
              📜 Årsplan & Kursusuger (SLKS / Tilskud)
            </button>
          ` : ''}
        </div>

        ${calUiState.subView !== 'aarsplan' ? `
          <div class="mcal-presets-wrap">
            ${RANGE_PRESETS.map(p => `
              <button type="button" class="chip chip-btn mcal-preset-btn ${calUiState.presetId === p.id ? 'is-active-preset' : ''}" data-pid="${escapeHtml(p.id)}">
                ${escapeHtml(p.label)}
              </button>
            `).join('')}
          </div>

          <div class="mcal-custom-dates">
            <input type="date" id="mcal-start-inp" value="${escapeHtml(calUiState.startDate)}" title="Fra dato" />
            <span class="muted">→</span>
            <input type="date" id="mcal-end-inp" value="${escapeHtml(calUiState.endDate)}" title="Til dato" />
          </div>
        ` : `<span class="small muted" style="margin-left:auto;">Optæller lange & korte kurser i hele (1,00) og afkortede/korte (0,65) kursusuger jf. Højskoleloven</span>`}
      </div>

      ${calUiState.subView !== 'aarsplan' ? `
        <div class="mcal-toolbar-row is-filters">
          ${calUiState.subView === 'matrix' ? `
            <div class="seg-group">
              ${Object.values(CALENDAR_TRACKS).map(tr => `
                <button type="button" class="seg-btn mcal-mtrack-btn ${calUiState.matrixTrack === tr.id ? 'active' : ''}" data-tr="${tr.id}">
                  ${escapeHtml(tr.label)}
                </button>
              `).join('')}
            </div>
          ` : ''}

          <select id="mcal-cat-filter" title="Filtrér på VIH-kategori">
            <option value="all" ${calUiState.categoryFilter === 'all' ? 'selected' : ''}>Alle kategorier</option>
            ${Object.values(CALENDAR_CATEGORIES).map(cat => `
              <option value="${cat.id}" ${calUiState.categoryFilter === cat.id ? 'selected' : ''}>${escapeHtml(cat.label)}</option>
            `).join('')}
          </select>

          <select id="mcal-view-filter" title="Filtrér visning & Viggo-status">
            <option value="all" ${calUiState.viewFilter === 'all' ? 'selected' : ''}>Vis alle dage i perioden (${allRangeDates.length})</option>
            <option value="active_days" ${calUiState.viewFilter === 'active_days' ? 'selected' : ''}>Kun dage med indhold</option>
            <option value="student_only" ${calUiState.viewFilter === 'student_only' ? 'selected' : ''}>🎓 Kun fastlagt Elevkalender (VIH)</option>
            <option value="tentative_only" ${calUiState.viewFilter === 'tentative_only' ? 'selected' : ''}>⏳ Kun foreløbige ("Evt." / ?) & forslag</option>
            <option value="conflicts_only" ${calUiState.viewFilter === 'conflicts_only' ? 'selected' : ''}>⚡ Sammenfald på tværs (VIH / VIES / Kursus)</option>
            <option value="viggo_pending" ${calUiState.viewFilter === 'viggo_pending' ? 'selected' : ''}>⚪ Mangler i Viggo (${pendingViggoDates.length})</option>
          </select>

          <input type="search" id="mcal-search-inp" value="${escapeHtml(calUiState.searchQuery)}" placeholder="Søg begivenhed, dato, lokale..." style="min-width:185px;flex:1;max-width:265px;" />

          ${pendingViggoDates.length > 0 ? `
            <button type="button" class="btn btn-sm btn-outline" id="btn-mcal-viggo-batch" style="margin-left:auto;" title="Markér alle fastlagte ${viggoTrack.toUpperCase()}-begivenheder i perioden som lagt i Viggo">
              <span class="viggo-mini-dot is-pending"></span> Viggo (${viggoTrack.toUpperCase()}): <strong>${pendingViggoDates.length} mangler</strong> · Markér alle ✓
            </button>
          ` : `
            <span class="small muted" style="margin-left:auto;">🔵 Alle fastlagte i perioden er markeret i Viggo</span>
          `}
        </div>
      ` : ''}
    </div>

    ${calUiState.subView === 'aarsplan' ? `
      <div id="mcal-aarsplan-host"></div>
    ` : `
      <!-- AUTOMATISK WEEKEND-KVOTEREGNSKAB FOR VIH -->
      ${(!isCalOnly || primaryTrack === 'vih') && (calUiState.subView === 'sheets' || calUiState.matrixTrack === 'vih') ? `
        <div class="mcal-weekend-strip">
          <span class="mws-title">🏡 VIH Weekend-overblik i perioden:</span>
          <span class="mws-pill"><strong>${weekendQuotas.aktivitetsweekend}</strong> aktivitetswk. (inkl. intro)</span>
          <span class="mws-pill"><strong>${weekendQuotas.restitution}</strong> restitution</span>
          <span class="mws-pill"><strong>${weekendQuotas.aaben_weekend}</strong> åbne weekender</span>
          <span class="mws-pill"><strong>${weekendQuotas.introfest}</strong> introfest</span>
          <span class="mws-pill"><strong>${weekendQuotas.weekendarrangement}</strong> weekendarrang.</span>
          <span class="mws-pill"><strong>${weekendQuotas.rejseweekend}</strong> rejseweekender</span>
        </div>
      ` : ''}

      <!-- HOVEDINDHOLD + SIDEORDNET FORSLAGS-BAKKE -->
      <div class="mcal-workspace ${calUiState.showProposalsDrawer ? 'has-drawer' : ''}">
        <div class="mcal-main-col">
          ${calUiState.subView === 'sheets'
            ? renderSheetsTableHtml(visibleDates, cal, holidayMap, store)
            : renderSeasonMatrixHtml(cal, holidayMap, store)
          }
        </div>

        ${calUiState.showProposalsDrawer ? renderProposalsDrawerHtml(proposals, cal, holidayMap) : ''}
      </div>
    `}

    <!-- DETALJE- & PLANLÆG-NED-I-INDHOLDSPLANEN MODAL -->
    <div id="mcal-detail-modal" class="modal ${calUiState.detailModalIso ? '' : 'hidden'}">
      ${calUiState.detailModalIso ? renderVihDetailModalHtml(calUiState.detailModalIso, cal, holidayMap, store) : ''}
    </div>
  `;

  bindMasterCalendarEvents(container, store, cal, pendingViggoDates, viggoTrack, weekendQuotas);

  if (calUiState.subView === 'aarsplan') {
    const apHost = container.querySelector('#mcal-aarsplan-host');
    if (apHost) {
      renderAnnualPlanSubView(apHost, store, {
        onJumpToSheetsRange: (startIso, endIso, focusIso) => {
          jumpToMasterCalendarRange({ startDate: startIso, endDate: endIso, focusIso });
          renderMasterCalendarView(container, store);
        }
      });
    }
  }

  if (calUiState._scrollFocusIso) {
    const targetRow = container.querySelector(`tr[data-iso="${calUiState._scrollFocusIso}"]`);
    calUiState._scrollFocusIso = null;
    if (targetRow) {
      setTimeout(() => {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetRow.classList.add('mcal-row-flash');
      }, 60);
    }
  }
}

function renderCalendarOnlyTopbarHtml(store) {
  const user = store.currentUser;
  const trackMeta = CALENDAR_TRACKS[store.getUserPrimaryTrack()] || CALENDAR_TRACKS.vih;
  return `
    <div class="cal-only-banner">
      <div style="display:flex;align-items:center;gap:.65rem;">
        <div class="brand-logo" style="width:36px;height:36px;font-size:.9rem;">VIH</div>
        <div>
          <strong>Fælles Årskalender — ${escapeHtml(trackMeta.label)} (${escapeHtml(user?.name || '')})</strong>
          <div class="small muted">Let kalenderadgang uden højskolens fag- og UBAK-menuer · Auto-gem & offline-sync er aktivt</div>
        </div>
      </div>
      ${store.mode === 'local' ? `
        <div style="display:flex;align-items:center;gap:.45rem;">
          <span class="small muted">Skift bruger:</span>
          <select id="cal-only-user-switch" style="font-size:.8rem;padding:.25rem .5rem;">
            ${store.state.teachers.filter(t => !t.archived).map(t => {
              const rLbl = t.role === 'admin' ? 'Admin' : t.role === 'calendar_vies' ? 'Kun Kalender · VIES' : t.role === 'calendar_kursus' ? 'Kun Kalender · Kursus' : 'Lærer';
              return `<option value="${escapeHtml(t.id)}" ${t.id === user?.id ? 'selected' : ''}>${escapeHtml(t.name)} (${rLbl})</option>`;
            }).join('')}
          </select>
        </div>
      ` : `
        <div style="display:flex;align-items:center;gap:.55rem;">
          <span class="small muted">${escapeHtml(user?.id || '')}</span>
          <button type="button" class="btn btn-sm btn-outline" id="cal-only-signout">Log ud</button>
        </div>
      `}
    </div>
  `;
}

function renderSheetsTableHtml(visibleDates, cal, holidayMap, store) {
  if (visibleDates.length === 0) {
    return `<div class="card empty-box">Ingen dage matcher det valgte filter i perioden.</div>`;
  }

  const proposalsByDate = new Map();
  for (const p of (cal.proposals || [])) {
    if (p.suggestedDate) {
      if (!proposalsByDate.has(p.suggestedDate)) proposalsByDate.set(p.suggestedDate, []);
      proposalsByDate.get(p.suggestedDate).push(p);
    }
  }

  let lastMonthKey = '';

  return `
    <div class="card mcal-sheets-card">
      <div class="mcal-sheets-scroll">
        <table class="mcal-table" id="mcal-sheets-table">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">Uge</th>
              <th style="width:128px;">Dag & Dato</th>
              <th class="th-track-vih" style="min-width:255px;">🔵 VIH (Højskolen)</th>
              <th class="th-track-vies" style="min-width:220px;">🟠 VIES (Efterskolen)</th>
              <th class="th-track-kursus" style="min-width:165px;">🟣 KURSUS</th>
              <th style="min-width:185px;">⚠️ Udfordring / Løsning</th>
            </tr>
          </thead>
          <tbody>
            ${visibleDates.map(iso => {
              const [yr, mo, dy] = iso.split('-').map(Number);
              const dt = new Date(Date.UTC(yr, mo - 1, dy));
              const dow = dt.getUTCDay(); // 0=Sø..6=Lø
              const isWeekend = dow === 0 || dow === 6;
              const isMonday = dow === 1;
              const wkNum = getIsoWeekNumber(iso);
              const monthKey = `${yr}-${mo}`;
              const showMonthHeader = monthKey !== lastMonthKey;
              lastMonthKey = monthKey;

              const holName = holidayMap.get(iso) || '';
              const dObj = cal.days?.[iso] || {};
              const vih = (!dObj.vih?._cleared && dObj.vih?.title) ? dObj.vih : null;
              const vies = (!dObj.vies?._cleared && dObj.vies?.title) ? dObj.vies : null;
              const kursus = (!dObj.kursus?._cleared && dObj.kursus?.title) ? dObj.kursus : null;
              const coordNote = dObj.coordNote || '';

              const catMeta = vih ? (CALENDAR_CATEGORIES[vih.category] || CALENDAR_CATEGORIES.faellesskab) : null;
              const vihViggo = getViggoDotState(vih, iso);
              const viesViggo = getViggoDotState(vies, iso);
              const semCtx = resolveMasterDateSemesterContext(store.state.semesters, iso);
              const linkedSw = semCtx.specialWeeks[0] || null;

              const monthSepRow = showMonthHeader ? `
                <tr class="mcal-month-divider">
                  <td colspan="6">${escapeHtml(MONTH_NAMES[mo - 1])} ${yr}</td>
                </tr>
              ` : '';

              return `${monthSepRow}
                <tr class="mcal-day-row ${isWeekend ? 'is-wknd' : ''} ${isMonday ? 'is-mon-top' : ''} ${holName ? 'is-hol-row' : ''}" data-iso="${iso}">
                  <td class="mcal-wk-cell">
                    ${(isMonday || showMonthHeader) ? `<span class="mcal-wk-badge">U${wkNum}</span>` : ''}
                  </td>
                  <td class="mcal-date-cell">
                    <div class="mcal-date-line">
                      <span class="mcal-wd">${WD_SHORT[dow]}</span>
                      <span class="mcal-dm">${String(dy).padStart(2, '0')}/${String(mo).padStart(2, '0')}</span>
                    </div>
                    ${holName ? `<div class="mcal-hol-pill" title="${escapeHtml(holName)}">🎉 ${escapeHtml(holName)}</div>` : ''}
                  </td>

                  <!-- 🔵 VIH CELLE -->
                  <td class="mcal-input-td is-vih ${vih?.status === 'tentative' ? 'is-tentative-cell' : vih?.status === 'proposal' ? 'is-proposal-cell' : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vih"
                             value="${escapeHtml(vih?.title || '')}"
                             placeholder="${linkedSw && !vih ? `(${escapeHtml(linkedSw.sw.title)})` : ''}" />
                      <div class="mcal-cell-addons">
                        ${vih && vih.status === 'proposal' ? `<button type="button" class="mcal-status-chip is-prop btn-mcal-cycle-st" data-iso="${iso}" title="Status: Forslag — klik for at fastlægge (så den får Viggo-knap)">💡 Forslag</button>` : ''}
                        ${vih && vih.status === 'tentative' ? `<button type="button" class="mcal-status-chip is-tent btn-mcal-cycle-st" data-iso="${iso}" title="Status: Foreløbig / Evt. — klik for at fastlægge">⏳ Evt.</button>` : ''}
                        ${vih && vih.audience === 'staff' ? `<span class="mcal-st-tag" title="Kun Lærere / Personale">👥</span>` : ''}
                        ${catMeta ? `<span class="mcal-cat-dot" style="background:${catMeta.bg};color:${catMeta.fg};" title="${escapeHtml(catMeta.label)}">${escapeHtml(catMeta.short)}</span>` : ''}
                        ${linkedSw && !store.isCalendarOnlyUser() ? `
                          <button type="button" class="mcal-plan-link btn-mcal-jump-sw" data-sem="${escapeHtml(linkedSw.semId)}" data-swid="${escapeHtml(linkedSw.sw.id)}" title="Åbn ${escapeHtml(linkedSw.sw.title)} i Indholdsplanen">🔗</button>
                        ` : ''}
                        ${vihViggo.show ? `
                          <button type="button" class="viggo-pill-btn ${vihViggo.status === 'synced' ? 'is-synced' : vihViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vih" title="${vihViggo.status === 'synced' ? `✓ Sat i Viggo (${vihViggo.by || 'OK'}) — klik for at fjerne markering` : vihViggo.status === 'changed' ? '⚠️ Ændret efter Viggo — klik for at bekræfte opdateret i Viggo' : 'Ikke sat i Viggo endnu — klik for at markere som sat i Viggo'}">${vihViggo.status === 'synced' ? '✓ Viggo' : vihViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        ` : ''}
                        ${vih ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vih" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" title="Kategori, status (Fastlagt/Evt./Forslag), flerdages-spænd & planlæg ned i Indholdsplanen">⚙️</button>
                      </div>
                    </div>
                    ${(proposalsByDate.get(iso) || []).map(pr => `
                      <div class="mcal-inline-prop-strip">
                        <span>💡 <strong>Forslag i bakken:</strong> ${escapeHtml(pr.title)}${pr.targetWindow ? ` <span class="muted">(${escapeHtml(pr.targetWindow)})</span>` : ''}</span>
                        <span style="display:inline-flex;gap:4px;">
                          <button type="button" class="btn-tiny-prop is-ok btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="confirmed" title="Fastlæg på denne dato">✓ Fastlæg</button>
                          <button type="button" class="btn-tiny-prop btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="tentative" title="Læg på datoen som Evt.">⏳ Evt.</button>
                        </span>
                      </div>
                    `).join('')}
                  </td>

                  <!-- 🟠 VIES CELLE -->
                  <td class="mcal-input-td is-vies ${vies?.status === 'tentative' ? 'is-tentative-cell' : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vies"
                             value="${escapeHtml(vies?.title || '')}" />
                      <div class="mcal-cell-addons">
                        ${viesViggo.show ? `
                          <button type="button" class="viggo-pill-btn ${viesViggo.status === 'synced' ? 'is-synced' : viesViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vies" title="${viesViggo.status === 'synced' ? '✓ Sat i Viggo (VIES)' : 'Klik når sat i Viggo (VIES)'}">${viesViggo.status === 'synced' ? '✓ Viggo' : viesViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        ` : ''}
                        ${vies ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vies" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                      </div>
                    </div>
                  </td>

                  <!-- 🟣 KURSUS CELLE -->
                  <td class="mcal-input-td is-kursus">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="kursus"
                             value="${escapeHtml(kursus?.title || '')}" />
                      <div class="mcal-cell-addons">
                        ${kursus ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="kursus" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                      </div>
                    </div>
                  </td>

                  <!-- ⚠️ UDFORDRING / LØSNING CELLE -->
                  <td class="mcal-input-td is-coord ${coordNote ? 'has-coord-note' : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="coordNote"
                             value="${escapeHtml(coordNote)}"
                             placeholder="..." />
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderSeasonMatrixHtml(cal, holidayMap, store) {
  const track = calUiState.matrixTrack || 'vih';
  const trackMeta = CALENDAR_TRACKS[track] || CALENDAR_TRACKS.vih;

  // Byg månedsliste ud fra startDate..endDate (op til 12 måneder side om side)
  const [sY, sM] = calUiState.startDate.split('-').map(Number);
  const [eY, eM] = calUiState.endDate.split('-').map(Number);
  const months = [];
  let curY = sY, curM = sM;
  while ((curY < eY || (curY === eY && curM <= eM)) && months.length < 12) {
    months.push({ year: curY, month: curM });
    curM++;
    if (curM > 12) { curM = 1; curY++; }
  }

  return `
    <div class="card" style="padding:.85rem;overflow-x:auto;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.65rem;flex-wrap:wrap;gap:.5rem;">
        <strong>${escapeHtml(trackMeta.label)} — Sæsonoversigt (${months.length} måneder side om side)</strong>
        <span class="small muted">Klik på en dato i tabellen for at redigere eller hoppe til detaljeplanlægning.</span>
      </div>

      <div class="mcal-matrix-grid" style="grid-template-columns: repeat(${months.length}, minmax(205px, 1fr));">
        ${months.map(({ year, month }) => {
          const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
          const dayRows = [];
          for (let d = 1; d <= daysInMonth; d++) {
            const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const dt = new Date(Date.UTC(year, month - 1, d));
            const dow = dt.getUTCDay();
            const isWknd = dow === 0 || dow === 6;
            const hol = holidayMap.get(iso) || '';
            const item = cal.days?.[iso]?.[track];
            const hasItem = item && !item._cleared && (item.title || '').trim();

            let passFilter = true;
            if (track === 'vih' && hasItem) {
              if (calUiState.categoryFilter !== 'all' && item.category !== calUiState.categoryFilter) passFilter = false;
              if (calUiState.viewFilter === 'student_only' && (item.audience === 'staff' || item.status !== 'confirmed')) passFilter = false;
              if (calUiState.viewFilter === 'tentative_only' && item.status === 'confirmed') passFilter = false;
            }
            const shownTitle = (hasItem && passFilter) ? item.title : '';
            const cat = (track === 'vih' && hasItem) ? CALENDAR_CATEGORIES[item.category] : null;
            const vDot = getViggoDotState(hasItem ? item : null, iso);

            dayRows.push(`
              <div class="mm-day-row ${isWknd ? 'is-wknd' : ''} ${dow === 1 ? 'is-mon' : ''} ${hol ? 'is-hol' : ''}" data-matrix-iso="${iso}">
                <span class="mm-wd">${WD_SHORT[dow]}</span>
                <span class="mm-num">${d}</span>
                <span class="mm-txt ${item?.status && item.status !== 'confirmed' ? 'is-tent' : ''}"
                      style="${cat && shownTitle ? `background:${cat.bg};color:${cat.fg};padding:1px 5px;border-radius:4px;` : ''}"
                      title="${escapeHtml(shownTitle || hol || '')}">
                  ${shownTitle ? escapeHtml(shownTitle) : (hol ? `<em class="mm-hol">🎉 ${escapeHtml(hol)}</em>` : '')}
                </span>
                ${dow === 1 ? `<span class="mm-wk">U${getIsoWeekNumber(iso)}</span>` : ''}
                ${vDot.show && shownTitle ? `<span class="mm-vdot ${vDot.status === 'synced' ? 'is-synced' : 'is-pending'}" title="Viggo"></span>` : ''}
              </div>
            `);
          }

          return `
            <div class="mm-month-col">
              <div class="mm-month-head" style="background:${trackMeta.bg};border-bottom-color:${trackMeta.color};">
                ${escapeHtml(MONTH_NAMES[month - 1])} ${year}
              </div>
              <div class="mm-month-body">
                ${dayRows.join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderProposalsDrawerHtml(proposals, cal, holidayMap) {
  return `
    <aside class="card mcal-drawer">
      <div class="section-head" style="margin-bottom:.55rem;">
        <div>
          <h2 style="margin:0;font-size:1rem;">💡 Forslags-bakke (${proposals.length})</h2>
          <p class="muted small" style="margin:.15rem 0 0;">Saml idéer (fx <em>På scenen</em>, <em>Live fra</em>, fagdage) og tjek VIES/Kursus før datoen låses.</p>
        </div>
        <button type="button" class="modal-close-corner" id="btn-close-prop-drawer" title="Luk bakke">✕</button>
      </div>

      <form id="mcal-add-prop-form" class="stack-form" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.65rem;margin-bottom:.8rem;">
        <div style="display:grid;grid-template-columns:1fr 130px;gap:.4rem;">
          <input type="text" name="title" placeholder="Forslag (fx Musik på scenen)..." required />
          <select name="category">
            ${Object.values(CALENDAR_CATEGORIES).map(c => `<option value="${c.id}" ${c.id === 'scene_kultur' ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 132px;gap:.4rem;">
          <input type="text" name="targetWindow" placeholder="Ønsket periode (fx Maj · torsdag aften)" />
          <input type="date" name="suggestedDate" value="${escapeHtml(calUiState.startDate)}" title="Evt. foreslået dato" />
        </div>
        <input type="text" name="notes" placeholder="Kort note / sal / tovholder..." />
        <button type="submit" class="btn btn-primary btn-sm">+ Læg i forslags-bakken</button>
      </form>

      <div class="mcal-prop-list">
        ${proposals.length === 0 ? `<div class="empty-box" style="padding:.85rem;">Ingen uplacerede forslag i bakken lige nu.</div>` : proposals.map(p => {
          const cat = CALENDAR_CATEGORIES[p.category] || CALENDAR_CATEGORIES.scene_kultur;
          const isPlacing = calUiState.placingProposalId === p.id;
          const checkIso = p.suggestedDate || calUiState.startDate;
          const daySnap = cal.days?.[checkIso] || {};
          const hol = holidayMap.get(checkIso) || '';

          return `
            <div class="mcal-prop-card" data-propid="${escapeHtml(p.id)}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:.4rem;">
                <div>
                  <span class="badge" style="background:${cat.bg};color:${cat.fg};">${escapeHtml(cat.label)}</span>
                  <div style="font-weight:800;margin-top:.25rem;">${escapeHtml(p.title)}</div>
                  ${p.targetWindow ? `<div class="small muted">🎯 ${escapeHtml(p.targetWindow)}</div>` : ''}
                  ${p.notes ? `<div class="small" style="margin-top:2px;color:#334155;">${escapeHtml(p.notes)}</div>` : ''}
                </div>
                <button type="button" class="btn-icon-subtle btn-del-mcal-prop" data-id="${escapeHtml(p.id)}" title="Slet forslag">×</button>
              </div>

              <div style="margin-top:.5rem;display:flex;gap:.35rem;">
                <button type="button" class="btn btn-sm btn-outline btn-toggle-place-prop" data-id="${escapeHtml(p.id)}">
                  ${isPlacing ? 'Luk datovalg ▴' : '📅 Tjek dato & placer ▾'}
                </button>
              </div>

              ${isPlacing ? `
                <div class="mcal-place-box" data-id="${escapeHtml(p.id)}">
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:.35rem;">
                    <label class="small">Fra dato
                      <input type="date" class="mp-start-date" value="${escapeHtml(checkIso)}" />
                    </label>
                    <label class="small">Til dato
                      <input type="date" class="mp-end-date" value="${escapeHtml(checkIso)}" />
                    </label>
                  </div>
                  <div class="mp-conflict-preview">
                    ${renderDateConflictMiniHtml(checkIso, daySnap, hol)}
                  </div>
                  <div style="display:flex;gap:.35rem;margin-top:.4rem;">
                    <button type="button" class="btn btn-sm btn-outline btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="tentative" style="flex:1;">⏳ Sæt som Evt.</button>
                    <button type="button" class="btn btn-sm btn-primary btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="confirmed" style="flex:1;">✅ Fastlæg dato</button>
                  </div>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    </aside>
  `;
}

function renderDateConflictMiniHtml(iso, daySnap, hol) {
  const vih = (!daySnap?.vih?._cleared && daySnap?.vih?.title) ? daySnap.vih.title : '';
  const vies = (!daySnap?.vies?._cleared && daySnap?.vies?.title) ? daySnap.vies.title : '';
  const kursus = (!daySnap?.kursus?._cleared && daySnap?.kursus?.title) ? daySnap.kursus.title : '';
  if (!vih && !vies && !kursus && !hol) {
    return `<div class="small" style="color:#15803d;">✓ ${escapeHtml(formatDanishDate(iso))} er helt fri på både VIH, VIES og Kursus.</div>`;
  }
  return `
    <div class="small" style="display:flex;flex-direction:column;gap:2px;">
      <strong>På ${escapeHtml(formatDanishDate(iso))} ligger der:</strong>
      ${hol ? `<span style="color:#991b1b;">🎉 Helligdag: ${escapeHtml(hol)}</span>` : ''}
      ${vih ? `<span style="color:#1e40af;">🔵 VIH: ${escapeHtml(vih)}</span>` : ''}
      ${vies ? `<span style="color:#c2410c;">🟠 VIES: ${escapeHtml(vies)}</span>` : ''}
      ${kursus ? `<span style="color:#6b21a8;">🟣 Kursus: ${escapeHtml(kursus)}</span>` : ''}
    </div>
  `;
}

function renderVihDetailModalHtml(iso, cal, holidayMap, store) {
  const dObj = cal.days?.[iso] || {};
  const vih = (!dObj.vih?._cleared && dObj.vih) ? dObj.vih : { title: '', category: 'faellesskab', weekendType: '', status: 'confirmed', audience: 'all', time: '', notes: '' };
  const viesTitle = (!dObj.vies?._cleared && dObj.vies?.title) ? dObj.vies.title : '';
  const kursusTitle = (!dObj.kursus?._cleared && dObj.kursus?.title) ? dObj.kursus.title : '';
  const hol = holidayMap.get(iso) || '';
  const semCtx = resolveMasterDateSemesterContext(store.state.semesters, iso);
  const sem = semCtx.semester;
  const wkNum = getIsoWeekNumber(iso);
  const faellesOfferings = sem ? (sem.offerings || []).filter(o => !o.archived && o.group === 'faelles') : [];

  // Find automatisk sammenhængende slutdato hvis præcis samme VIH-titel står på de efterfølgende dage
  let autoEndIso = iso;
  if ((vih.title || '').trim()) {
    const nextDates = enumerateIsoDates(iso, '2030-12-31', 16).slice(1);
    for (const nIso of nextDates) {
      const nVih = cal.days?.[nIso]?.vih;
      if (nVih && !nVih._cleared && nVih.title === vih.title) autoEndIso = nIso;
      else break;
    }
  }

  return `
    <div class="modal-card" style="max-width:650px;">
      <div class="modal-head">
        <div class="modal-head-text">
          <h2 style="margin:0;">🔵 VIH Kalenderpunkt — ${escapeHtml(formatDanishDate(iso))} (Uge ${wkNum})</h2>
          <p class="muted small" style="margin:.2rem 0 0;">Kategorisér, sæt flerdages-spænd, koordinér med VIES/Kursus — eller skyd direkte ned i Indholdsplanen.</p>
        </div>
        <button type="button" class="modal-close-corner" id="mcal-det-close" title="Luk">✕</button>
      </div>

      ${(hol || viesTitle || kursusTitle) ? `
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:.5rem .75rem;margin-bottom:.75rem;font-size:.82rem;display:flex;gap:.75rem;flex-wrap:wrap;">
          <strong>Samme dato i huset:</strong>
          ${hol ? `<span>🎉 ${escapeHtml(hol)}</span>` : ''}
          ${viesTitle ? `<span>🟠 VIES: <strong>${escapeHtml(viesTitle)}</strong></span>` : ''}
          ${kursusTitle ? `<span>🟣 Kursus: <strong>${escapeHtml(kursusTitle)}</strong></span>` : ''}
        </div>
      ` : ''}

      <form id="mcal-detail-form" class="stack-form">
        <label>Begivenhed på 🔵 VIH
          <input type="text" name="title" value="${escapeHtml(vih.title || '')}" placeholder="Fx Dans på scenen, IDRÆTSDAG 1/2, Åben weekend med café..." required />
        </label>

        <div class="form-grid-3">
          <label>Fra dato
            <input type="date" name="startIso" value="${escapeHtml(iso)}" required />
          </label>
          <label>Til dato (flerdages spænd)
            <input type="date" name="endIso" value="${escapeHtml(autoEndIso)}" required />
          </label>
          <label>Evt. klokkeslæt
            <input type="text" name="time" value="${escapeHtml(vih.time || '')}" placeholder="Fx 19:30-21:00" />
          </label>
        </div>

        <div class="form-grid-3">
          <label>Kategori (til filtrering)
            <select name="category" id="mcal-det-cat">
              ${Object.values(CALENDAR_CATEGORIES).map(c => `<option value="${c.id}" ${(vih.category || 'faellesskab') === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
            </select>
          </label>
          <label>Status
            <select name="status">
              <option value="confirmed" ${vih.status === 'confirmed' || !vih.status ? 'selected' : ''}>✅ Fastlagt</option>
              <option value="tentative" ${vih.status === 'tentative' ? 'selected' : ''}>⏳ Foreløbig (Evt. / ?)</option>
              <option value="proposal" ${vih.status === 'proposal' ? 'selected' : ''}>💡 Forslag</option>
            </select>
          </label>
          <label>Målgruppe
            <select name="audience">
              <option value="all" ${vih.audience !== 'staff' ? 'selected' : ''}>🎓 Elever & Lærere</option>
              <option value="staff" ${vih.audience === 'staff' ? 'selected' : ''}>👥 Kun Lærere / Personale</option>
            </select>
          </label>
        </div>

        <div class="form-grid" style="grid-template-columns: 1fr 1fr;">
          <label>Weekend-kvotetype (hvis weekend)
            <select name="weekendType">
              <option value="">— Ingen / Almindelig —</option>
              ${Object.values(WEEKEND_SUBTYPES).map(w => `<option value="${w.id}" ${vih.weekendType === w.id ? 'selected' : ''}>${escapeHtml(w.label)}</option>`).join('')}
            </select>
          </label>
          <label>⚠️ Tværgående Udfordring / Løsning (VIH·VIES·Kursus)
            <input type="text" name="coordNote" value="${escapeHtml(dObj.coordNote || '')}" placeholder="Fx Sal eller hal aftalt med VIES..." />
          </label>
        </div>

        <label>Noter / Lokale / Ansvarlige
          <textarea name="notes" rows="2" placeholder="Praktiske noter til kalenderpunktet...">${escapeHtml(vih.notes || '')}</textarea>
        </label>

        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.5rem;border-top:1px solid var(--border);">
          <button type="button" class="btn btn-sm btn-danger-outline" id="mcal-det-clear">Ryd VIH på datoen</button>
          <button type="submit" class="btn btn-primary btn-sm">✓ Gem i Årskalenderen</button>
        </div>
      </form>

      ${(!store.isCalendarOnlyUser() && sem) ? `
        <div class="mcal-push-plan-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.45rem;">
            <strong style="font-size:.86rem;color:#1e3a8a;">⤵ Planlæg ned i Indholdsplanen (${escapeHtml(sem.id)} · Uge ${wkNum})</strong>
            ${semCtx.specialWeeks.length > 0 ? `
              <button type="button" class="badge badge-ok btn-mcal-jump-sw" style="cursor:pointer;border:none;" data-sem="${escapeHtml(sem.id)}" data-swid="${escapeHtml(semCtx.specialWeeks[0].sw.id)}">
                🔗 Allerede koblet til ${escapeHtml(semCtx.specialWeeks[0].sw.title)} — Åbn →
              </button>
            ` : `<span class="small muted">Vises automatisk som kalender-info på Uge ${wkNum}</span>`}
          </div>

          <div class="mcal-push-actions">
            <div class="mpa-row">
              <span class="small"><strong>1. Tidsbrik i ugens skema:</strong></span>
              <input type="time" id="mpa-start" value="16:00" style="width:92px;padding:.2rem .35rem;font-size:.79rem;" />
              <span>–</span>
              <input type="time" id="mpa-end" value="17:30" style="width:92px;padding:.2rem .35rem;font-size:.79rem;" />
              <select id="mpa-type" style="width:128px;padding:.2rem .35rem;font-size:.79rem;">
                <option value="undervisning">Undervisning</option>
                <option value="samvaer">Pæd. samvær</option>
              </select>
              <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-block" data-sem="${escapeHtml(sem.id)}">🧱 Læg i Uge ${wkNum}-skema</button>
            </div>

            <div class="mpa-row">
              <span class="small"><strong>2. Heldag / Særforløb:</strong></span>
              <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-sw" data-sem="${escapeHtml(sem.id)}">⭐ Opret som Særligt forløb (m. modulskema)</button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-alt" data-sem="${escapeHtml(sem.id)}">🔄 Sæt dag til Alt. program</button>
            </div>

            <div class="mpa-row">
              <span class="small"><strong>3. Optakt / Orientering før:</strong></span>
              <select id="mpa-target-off" style="max-width:190px;padding:.2rem .35rem;font-size:.79rem;">
                <option value="">👌 Generelt på Kalendertjeklisten</option>
                ${faellesOfferings.map(o => `<option value="${escapeHtml(o.id)}">→ ${escapeHtml(o.title)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-chk" data-sem="${escapeHtml(sem.id)}">📌 Opret touchpoint (2 uger før)</button>
            </div>
          </div>
        </div>
      ` : (!store.isCalendarOnlyUser() ? `
        <div class="mcal-push-plan-box" style="background:#f8fafc;border-color:#e2e8f0;">
          <span class="small muted">💡 Datoen ligger uden for de oprettede indholdsplaner — så snart du senere kloner/opretter et semester der dækker ${escapeHtml(iso.slice(0, 4))}, kobles kalenderpunktet automatisk på kursusugen!</span>
        </div>
      ` : '')}
    </div>
  `;
}

function bindMasterCalendarEvents(container, store, cal, pendingViggoDates, viggoTrack, weekendQuotas) {
  // Kalender-kun bruger-skifter i lokal demo-tilstand
  container.querySelector('#cal-only-user-switch')?.addEventListener('change', (e) => {
    flushAllPendingSaves();
    store.setDemoUser(e.target.value);
  });
  container.querySelector('#cal-only-signout')?.addEventListener('click', () => {
    flushAllPendingSaves();
    store.signOutUser();
  });

  // Visningsskift (Sheets vs. Matrix)
  container.querySelectorAll('.mcal-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      calUiState.subView = btn.dataset.sv;
      renderMasterCalendarView(container, store);
    });
  });

  // Periode-presets & dato-felter
  container.querySelectorAll('.mcal-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const p = RANGE_PRESETS.find(x => x.id === btn.dataset.pid);
      if (!p) return;
      calUiState.presetId = p.id;
      calUiState.startDate = p.start;
      calUiState.endDate = p.end;
      renderMasterCalendarView(container, store);
    });
  });

  const sInp = container.querySelector('#mcal-start-inp');
  const eInp = container.querySelector('#mcal-end-inp');
  const onDateRangeChange = () => {
    flushAllPendingSaves();
    const s = sInp?.value || calUiState.startDate;
    let e = eInp?.value || calUiState.endDate;
    if (e < s) e = s;
    calUiState.presetId = 'custom';
    calUiState.startDate = s;
    calUiState.endDate = e;
    renderMasterCalendarView(container, store);
  };
  sInp?.addEventListener('change', onDateRangeChange);
  eInp?.addEventListener('change', onDateRangeChange);

  // Matrix spor-vælger
  container.querySelectorAll('.mcal-mtrack-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      calUiState.matrixTrack = btn.dataset.tr;
      renderMasterCalendarView(container, store);
    });
  });

  // Filtre & søgning
  container.querySelector('#mcal-cat-filter')?.addEventListener('change', (e) => {
    flushAllPendingSaves();
    calUiState.categoryFilter = e.target.value;
    renderMasterCalendarView(container, store);
  });
  container.querySelector('#mcal-view-filter')?.addEventListener('change', (e) => {
    flushAllPendingSaves();
    calUiState.viewFilter = e.target.value;
    renderMasterCalendarView(container, store);
  });
  let mcalSearchTimer = null;
  container.querySelector('#mcal-search-inp')?.addEventListener('input', (e) => {
    const target = e.target;
    const selStart = target.selectionStart ?? target.value.length;
    const selEnd = target.selectionEnd ?? selStart;
    calUiState.searchQuery = target.value;
    clearTimeout(mcalSearchTimer);
    mcalSearchTimer = setTimeout(() => {
      renderMasterCalendarView(container, store);
      const inp = container.querySelector('#mcal-search-inp');
      if (inp) {
        inp.focus();
        const maxPos = inp.value.length;
        inp.setSelectionRange(Math.min(selStart, maxPos), Math.min(selEnd, maxPos));
      }
    }, 150);
  });

  const toggleSoloMode = (nextVal) => {
    flushAllPendingSaves();
    calUiState.soloFullscreen = nextVal;
    if (!nextVal && (window.location.hash || '').startsWith('#/kalender-solo')) {
      history.replaceState(null, '', '#/calendar');
    }
    document.querySelector('.app-shell')?.classList.toggle('is-calendar-solo', isCalendarSoloModeActive(store));
    renderMasterCalendarView(container, store);
  };
  container.querySelector('#btn-mcal-solo')?.addEventListener('click', () => toggleSoloMode(!calUiState.soloFullscreen));
  container.querySelectorAll('.btn-exit-solo-cal').forEach(b => b.addEventListener('click', () => toggleSoloMode(false)));

  // 1-klik: Skift status fra Forslag / Evt. direkte til Fastlagt i rækken
  container.querySelectorAll('.btn-mcal-cycle-st').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const iso = btn.dataset.iso;
      const curVih = store.getMasterCalendar().days?.[iso]?.vih;
      if (!curVih) return;
      await store.updateMasterCalendarVihDetail({
        startIso: iso,
        endIso: iso,
        title: curVih.title,
        category: curVih.category || 'faellesskab',
        weekendType: curVih.weekendType || '',
        status: 'confirmed',
        audience: curVih.audience || 'all',
        time: curVih.time || '',
        notes: curVih.notes || ''
      });
      showToast(`✅ "${curVih.title}" er nu fastlagt — klik "○ Viggo" når den er lagt i Viggo!`);
    });
  });

  // 1-klik: Godkend / placer forslag fra bakken direkte på datoen i tabellen
  container.querySelectorAll('.btn-inline-approve-prop').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const pid = btn.dataset.id;
      const iso = btn.dataset.iso;
      const st = btn.dataset.st || 'confirmed';
      await store.placeMasterCalendarProposalOnDates(pid, iso, iso, st);
      showToast(st === 'confirmed' ? `✅ Forslag fastlagt på ${formatDanishDate(iso)}!` : `⏳ Sat på ${formatDanishDate(iso)} som Evt.`);
    });
  });

  // Forslags-bakke toggle
  container.querySelector('#btn-mcal-proposals')?.addEventListener('click', () => {
    flushAllPendingSaves();
    calUiState.showProposalsDrawer = !calUiState.showProposalsDrawer;
    renderMasterCalendarView(container, store);
  });
  container.querySelector('#btn-close-prop-drawer')?.addEventListener('click', () => {
    calUiState.showProposalsDrawer = false;
    renderMasterCalendarView(container, store);
  });

  // CSV Import & Eksport & Print
  container.querySelector('#inp-mcal-csv')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const txt = await file.text();
    const count = await store.importMasterCalendarCsv(txt);
    showToast(count > 0 ? `📥 Importerede/opdaterede ${count} kalenderdage fra CSV!` : 'Ingen gyldige YYYY-MM-DD rækker fundet i CSV-filen.');
  });

  container.querySelector('#btn-mcal-export-csv')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const csvTxt = exportOversigtCsvText(store.getMasterCalendar(), calUiState.startDate, calUiState.endDate);
    const blob = new Blob(['\uFEFF' + csvTxt], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Kalender_VIH_VIES_KURSUS_${calUiState.startDate}_${calUiState.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('📤 Eksporterede kalender som CSV (klar til Google Sheets / Excel)');
  });

  container.querySelector('#btn-mcal-print')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openMasterCalendarPrintWindow(store.getMasterCalendar(), calUiState, weekendQuotas);
  });

  // Batch Viggo
  container.querySelector('#btn-mcal-viggo-batch')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const cnt = await store.batchMasterCalendarViggo(pendingViggoDates, viggoTrack, true);
    showToast(`🔵 Markerede ${cnt} fastlagte dage som lagt i Viggo!`);
  });

  // === SHEETS HURTIG-TASTNING (Auto-save + Enter / Shift+Enter / Alt+ArrowDown) ===
  const dirtyCells = new Map(); // `${iso}::${field}` -> value
  let cellTimer = null;

  const flushDirtyCells = async (notify = false) => {
    if (dirtyCells.size === 0) return;
    clearTimeout(cellTimer);
    const entries = [...dirtyCells.entries()];
    dirtyCells.clear();
    for (const [k, val] of entries) {
      const [iso, field] = k.split('::');
      await store.upsertMasterCalendarCell(iso, field, val, true);
    }
    if (notify) store._notify();
  };
  registerPendingFlush(() => { flushDirtyCells(false); });

  container.querySelectorAll('.mcal-cell-inp').forEach(inp => {
    inp.addEventListener('input', () => {
      dirtyCells.set(`${inp.dataset.iso}::${inp.dataset.field}`, inp.value);
      clearTimeout(cellTimer);
      cellTimer = setTimeout(() => flushDirtyCells(false), 450);
    });

    inp.addEventListener('change', async () => {
      dirtyCells.set(`${inp.dataset.iso}::${inp.dataset.field}`, inp.value);
      await flushDirtyCells(true);
    });

    inp.addEventListener('keydown', async (e) => {
      const field = inp.dataset.field;
      const curTr = inp.closest('tr');
      if (e.key === 'Enter') {
        e.preventDefault();
        dirtyCells.set(`${inp.dataset.iso}::${field}`, inp.value);
        await flushDirtyCells(false);
        // Find næste (eller forrige ved Shift+Enter) dato-række og fokusér samme kolonne!
        const allRows = [...container.querySelectorAll('tr.mcal-day-row')];
        const idx = allRows.indexOf(curTr);
        const targetRow = allRows[idx + (e.shiftKey ? -1 : 1)];
        const nextInp = targetRow?.querySelector(`.mcal-cell-inp[data-field="${field}"]`);
        if (nextInp) {
          nextInp.focus();
          nextInp.select();
        } else {
          store._notify();
        }
      } else if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        const valToCopy = inp.value.trim();
        if (!valToCopy) return;
        dirtyCells.set(`${inp.dataset.iso}::${field}`, valToCopy);
        const allRows = [...container.querySelectorAll('tr.mcal-day-row')];
        const idx = allRows.indexOf(curTr);
        const targetRow = allRows[idx + 1];
        const nextIso = targetRow?.dataset.iso;
        if (nextIso) {
          dirtyCells.set(`${nextIso}::${field}`, valToCopy);
          await flushDirtyCells(true);
          setTimeout(() => {
            const refocused = container.querySelector(`.mcal-cell-inp[data-iso="${nextIso}"][data-field="${field}"]`);
            refocused?.focus();
          }, 30);
        }
      }
    });
  });

  // Gentag til næste dag knap (↧)
  container.querySelectorAll('.mcal-filldown-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      const iso = btn.dataset.iso;
      const field = btn.dataset.field;
      const curVal = container.querySelector(`.mcal-cell-inp[data-iso="${iso}"][data-field="${field}"]`)?.value || '';
      if (!curVal.trim()) return;
      const allRows = [...container.querySelectorAll('tr.mcal-day-row')];
      const idx = allRows.findIndex(r => r.dataset.iso === iso);
      const nextIso = allRows[idx + 1]?.dataset.iso;
      if (!nextIso) return;
      if (field === 'vih') {
        const srcVih = store.getMasterCalendar().days?.[iso]?.vih;
        await store.updateMasterCalendarVihDetail({
          startIso: nextIso,
          endIso: nextIso,
          title: curVal,
          category: srcVih?.category || 'faellesskab',
          weekendType: srcVih?.weekendType || '',
          status: srcVih?.status || 'confirmed',
          audience: srcVih?.audience || 'all'
        });
      } else {
        await store.upsertMasterCalendarCell(nextIso, field, curVal, false);
      }
      showToast(`↧ Kopierede "${curVal}" til ${formatDanishDate(nextIso)}`);
    });
  });

  // Viggo enkelt-klik i rækken
  container.querySelectorAll('.btn-mcal-viggo').forEach(vBtn => {
    vBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      const synced = await store.toggleMasterCalendarViggo(vBtn.dataset.iso, vBtn.dataset.track);
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  // Hop til koblet SpecialWeek i Indholdsplanen
  container.querySelectorAll('.btn-mcal-jump-sw').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const semId = btn.dataset.sem;
      if (semId && store.currentSemesterId !== semId) {
        store.setCurrentSemester(semId);
      }
      calUiState.detailModalIso = null;
      calUiState.soloFullscreen = false;
      document.querySelector('.app-shell')?.classList.remove('is-calendar-solo');
      selectSpecialWeekInView(btn.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  // Klik på ⚙️ eller en dato i Sæson-matrixen åbner Detalje- & Ned-i-Indholdsplanen modalen
  container.querySelectorAll('.btn-mcal-open-detail').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      calUiState.detailModalIso = btn.dataset.iso;
      renderMasterCalendarView(container, store);
    });
  });
  container.querySelectorAll('[data-matrix-iso]').forEach(row => {
    row.addEventListener('click', () => {
      if (calUiState.matrixTrack === 'vih') {
        calUiState.detailModalIso = row.dataset.matrixIso;
        renderMasterCalendarView(container, store);
      } else {
        const cur = store.getMasterCalendar().days?.[row.dataset.matrixIso]?.[calUiState.matrixTrack]?.title || '';
        const trLbl = CALENDAR_TRACKS[calUiState.matrixTrack]?.label || calUiState.matrixTrack;
        const next = prompt(`${trLbl} på ${formatDanishDate(row.dataset.matrixIso)}:`, cur);
        if (next !== null) {
          store.upsertMasterCalendarCell(row.dataset.matrixIso, calUiState.matrixTrack, next, false);
        }
      }
    });
  });

  // === FORSLAGS-BAKKE EVENTS ===
  container.querySelector('#mcal-add-prop-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addMasterCalendarProposal({
      track: 'vih',
      title: fd.get('title'),
      category: fd.get('category'),
      targetWindow: fd.get('targetWindow'),
      suggestedDate: fd.get('suggestedDate'),
      notes: fd.get('notes')
    });
    showToast('💡 Forslag lagt i bakken!');
  });

  container.querySelectorAll('.btn-del-mcal-prop').forEach(btn => {
    btn.addEventListener('click', async () => {
      await store.deleteMasterCalendarProposal(btn.dataset.id);
      showToast('Forslag fjernet');
    });
  });

  container.querySelectorAll('.btn-toggle-place-prop').forEach(btn => {
    btn.addEventListener('click', () => {
      calUiState.placingProposalId = calUiState.placingProposalId === btn.dataset.id ? null : btn.dataset.id;
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('.mcal-place-box').forEach(box => {
    const sDateInp = box.querySelector('.mp-start-date');
    const eDateInp = box.querySelector('.mp-end-date');
    const preview = box.querySelector('.mp-conflict-preview');
    const holMap = new Map((cal.holidays || []).map(h => [h.date, h.name]));

    sDateInp?.addEventListener('change', () => {
      const iso = sDateInp.value;
      if (eDateInp && (!eDateInp.value || eDateInp.value < iso)) eDateInp.value = iso;
      if (preview && iso) {
        preview.innerHTML = renderDateConflictMiniHtml(iso, cal.days?.[iso] || {}, holMap.get(iso) || '');
      }
    });
  });

  container.querySelectorAll('.btn-commit-place-prop').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.dataset.id;
      const st = btn.dataset.st;
      const box = container.querySelector(`.mcal-place-box[data-id="${pid}"]`);
      const sIso = box?.querySelector('.mp-start-date')?.value;
      const eIso = box?.querySelector('.mp-end-date')?.value || sIso;
      if (!sIso) return;
      calUiState.placingProposalId = null;
      await store.placeMasterCalendarProposalOnDates(pid, sIso, eIso, st);
      showToast(st === 'confirmed' ? `✅ Placerede og fastlagde på ${formatDanishDate(sIso)}!` : `⏳ Satte ind som foreløbig (Evt.) på ${formatDanishDate(sIso)}`);
    });
  });

  // === DETALJE- & PLANLÆG-NED-I-INDHOLDSPLANEN MODAL EVENTS ===
  const detModal = container.querySelector('#mcal-detail-modal');
  if (calUiState.detailModalIso && detModal) {
    const activeIso = calUiState.detailModalIso;
    const closeDet = () => {
      calUiState.detailModalIso = null;
      renderMasterCalendarView(container, store);
    };
    detModal.querySelector('#mcal-det-close')?.addEventListener('click', closeDet);
    detModal.addEventListener('click', (e) => { if (e.target === detModal) closeDet(); });

    detModal.querySelector('#mcal-det-clear')?.addEventListener('click', async () => {
      calUiState.detailModalIso = null;
      await store.upsertMasterCalendarCell(activeIso, 'vih', '', false);
      showToast('Rydde VIH-begivenhed på datoen');
    });

    detModal.querySelector('#mcal-detail-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      calUiState.detailModalIso = null;
      await store.updateMasterCalendarVihDetail({
        startIso: fd.get('startIso'),
        endIso: fd.get('endIso'),
        title: fd.get('title'),
        category: fd.get('category'),
        weekendType: fd.get('weekendType'),
        status: fd.get('status'),
        audience: fd.get('audience'),
        time: fd.get('time'),
        notes: fd.get('notes'),
        coordNote: fd.get('coordNote')
      });
      showToast('✓ Kalenderbegivenhed gemt!');
    });

    const readCurrentFormMeta = () => {
      const form = detModal.querySelector('#mcal-detail-form');
      const fd = new FormData(form);
      return {
        title: (fd.get('title') || '').trim() || 'Kalenderbegivenhed',
        startIso: fd.get('startIso') || activeIso,
        endIso: fd.get('endIso') || activeIso,
        category: fd.get('category') || 'faellesskab'
      };
    };

    // 1) Læg som tidsbrik i ugeskemaet
    detModal.querySelector('#btn-mpa-push-block')?.addEventListener('click', async (e) => {
      const semId = e.currentTarget.dataset.sem;
      const meta = readCurrentFormMeta();
      const start = detModal.querySelector('#mpa-start')?.value || '16:00';
      const end = detModal.querySelector('#mpa-end')?.value || '17:30';
      const type = detModal.querySelector('#mpa-type')?.value || 'undervisning';
      await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed', time: `${start}-${end}` });
      calUiState.detailModalIso = null;
      const res = await store.pushCalendarItemToWeekScheduleBlock({
        semId, isoDate: meta.startIso, title: meta.title, start, end, type, ubakPct: 80, category: meta.category
      });
      if (res) showToast(`🧱 Lagde "${meta.title}" (${start}–${end}) ind i Uge ${res.week}-skemaet!`);
    });

    // 2A) Opret som Særlig dag / Forløb i Indholdsplanen
    detModal.querySelector('#btn-mpa-push-sw')?.addEventListener('click', async (e) => {
      const semId = e.currentTarget.dataset.sem;
      const meta = readCurrentFormMeta();
      await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed' });
      calUiState.detailModalIso = null;
      const created = await store.pushCalendarRangeToSpecialWeek({
        semId, startIso: meta.startIso, endIso: meta.endIso, title: meta.title,
        specialCategory: meta.category === 'rejse_tema' ? 'temauge' : 'saerlig_dag',
        icon: CALENDAR_CATEGORIES[meta.category]?.label?.split(' ')[0] || '⭐'
      });
      if (created) {
        showToast(`⭐ Oprettede "${created.title}" under Rejser, Temauger & Dage!`);
      }
    });

    // 2B) Sæt dag til Alternativt program i ugeskemaet
    detModal.querySelector('#btn-mpa-push-alt')?.addEventListener('click', async (e) => {
      const semId = e.currentTarget.dataset.sem;
      const meta = readCurrentFormMeta();
      await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed' });
      calUiState.detailModalIso = null;
      const ok = await store.pushCalendarDayToWeekMode({ semId, isoDate: meta.startIso, mode: 'alt_program', label: meta.title });
      if (ok) showToast(`🔄 Satte ${formatDanishDate(meta.startIso)} til Alternativt program (${meta.title}) i ugeskemaet!`);
      else showToast('Vælg en hverdag (Man–Fre) for at ændre ugeskemaets dagstype.');
    });

    // 3) Opret forberedelses-/orienterings-touchpoint 2 uger før på Kalendertjeklisten
    detModal.querySelector('#btn-mpa-push-chk')?.addEventListener('click', async (e) => {
      const semId = e.currentTarget.dataset.sem;
      const meta = readCurrentFormMeta();
      const targetOffId = detModal.querySelector('#mpa-target-off')?.value || '';
      await store.updateMasterCalendarVihDetail({ ...meta });
      calUiState.detailModalIso = null;
      const calc = await store.pushCalendarItemToChecklist({
        semId, isoDate: meta.startIso, title: meta.title, weeksBefore: 2, targetOfferingId: targetOffId
      });
      if (calc) showToast(`📌 Tilføjede optakt/orientering i Uge ${calc.week}–${calc.weekEnd} på Kalendertjeklisten!`);
    });
  }
}

function openMasterCalendarPrintWindow(cal, ui, quotas) {
  const dates = enumerateIsoDates(ui.startDate, ui.endDate, 400);
  const holMap = new Map((cal.holidays || []).map(h => [h.date, h.name]));
  const w = window.open('', '_blank', 'width=1120,height=860');
  if (!w) { showToast('Tillad pop-up vinduer i browseren for at udskrive.'); return; }

  w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
    <title>Årskalender ${escapeHtml(ui.startDate)} – ${escapeHtml(ui.endDate)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; }
      .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
      .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
      .sheet { padding: 10px 14px; }
      h1 { margin: 0 0 4px; font-size: 17px; }
      .qstrip { font-size: 11px; color: #334155; margin-bottom: 8px; }
      table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
      th, td { border: 1px solid #cbd5e1; padding: 3px 6px; text-align: left; }
      th { background: #f1f5f9; font-size: 9.5px; text-transform: uppercase; }
      tr.wknd { background: #f8fafc; }
      @media print { .no-print { display: none !important; } .sheet { padding: 0; } }
    </style></head><body>
    <div class="bar no-print"><span>Årskalender: ${escapeHtml(ui.startDate)} → ${escapeHtml(ui.endDate)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
    <div class="sheet">
      <h1>Årskalender (VIH · VIES · Kursus) — ${escapeHtml(ui.startDate)} til ${escapeHtml(ui.endDate)}</h1>
      <div class="qstrip"><strong>VIH Weekender:</strong> ${quotas.aktivitetsweekend} aktivitetswk. · ${quotas.restitution} restitution · ${quotas.aaben_weekend} åbne wk. · ${quotas.introfest} introfest · ${quotas.weekendarrangement} weekendarrang. · ${quotas.rejseweekend} rejsewk.</div>
      <table>
        <thead><tr><th style="width:36px;">Uge</th><th style="width:82px;">Dato</th><th>🔵 VIH</th><th>🟠 VIES</th><th>🟣 KURSUS</th><th>Bemærkning</th></tr></thead>
        <tbody>
          ${dates.map(iso => {
            const [yr, mo, dy] = iso.split('-').map(Number);
            const dt = new Date(Date.UTC(yr, mo - 1, dy));
            const dow = dt.getUTCDay();
            const dObj = cal.days?.[iso] || {};
            const vih = (!dObj.vih?._cleared && dObj.vih?.title) ? dObj.vih.title : '';
            const vies = (!dObj.vies?._cleared && dObj.vies?.title) ? dObj.vies.title : '';
            const kursus = (!dObj.kursus?._cleared && dObj.kursus?.title) ? dObj.kursus.title : '';
            const hol = holMap.get(iso) || '';
            const coord = dObj.coordNote || '';
            if (!vih && !vies && !kursus && !hol && !coord && ui.viewFilter === 'active_days') return '';
            return `<tr class="${(dow === 0 || dow === 6) ? 'wknd' : ''}">
              <td>${dow === 1 ? `<strong>U${getIsoWeekNumber(iso)}</strong>` : ''}</td>
              <td>${WD_SHORT[dow]} ${String(dy).padStart(2, '0')}/${String(mo).padStart(2, '0')}</td>
              <td><strong>${escapeHtml(vih)}</strong>${hol ? ` <em>(🎉 ${escapeHtml(hol)})</em>` : ''}</td>
              <td>${escapeHtml(vies)}</td>
              <td>${escapeHtml(kursus)}</td>
              <td>${escapeHtml(coord)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div></body></html>`);
  w.document.close();
}
