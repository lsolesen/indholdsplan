import { getCalendarTrackItems } from '../domain/calendar-day-items.js';
/**
 * Tværgående Semester- & Årskalender (🔵 VIH · 🟠 VIES · 🟣 KURSUS)
 * - Ensrettet sidehierarki: Overskrift + Undertekst (+ kompakte top-højre ikoner) -> Tabs (.subtabs) -> Værktøjslinje & Kalender.
 * - Datointerval forrest efterfulgt af korte periodeknapper (E2026, F2027, Sommer 2027 [Jun–Aug], Hele 2026/2027, Hele 2027/2028 m.fl.).
 * - Skarpt multi-toggle filter: både stadier (Forslag, Planlagt, Fastlagt) og alle kategorier kan slås til/fra enkeltvis, og 'Alle' tænder alt.
 * - VIH Weekend-overblik placeret roligt under selve kalenderen.
 */

import { idbStorage } from '../data/idb-storage.js';
import { presenceService } from '../data/presence-service.js';
import {
  computeVihWeekendQuotaSummary,
  enumerateIsoDates,
  exportOversigtCsvText,
  formatDanishDate,
  getIsoWeekNumber
} from '../domain/calendar-engine.js';
import {
  ALL_CATEGORY_IDS,
  ALL_STAGE_IDS,
  applyCalendarMonthSpan,
  buildCompactSemesterPairPresets,
  createAllOnCalendarFilterState,
  DEFAULT_CALENDAR_PRESETS,
  detectActiveCalendarMonthSpan,
  isAllCalendarFiltersEnabled,
  matchesSheetsMultiFilter,
  resetAllCalendarFiltersOn,
  shiftCalendarDateRangeBySpan,
  toggleIdInFilterList
} from '../domain/calendar-filters.js';
import { CALENDAR_CATEGORIES, CALENDAR_TRACKS } from '../domain/calendar-meta.js';
import { createCalendarPlanBridgeIndex, resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import {
  CALENDAR_STATUS_META,
  inferSemesterCalendarRange,
  nextCalendarStatus,
  normalizeCalendarStatus,
  summarizeCalendarRangeStatuses
} from '../domain/calendar-status.js';
import { renderAnnualPlanSubView, selectAnnualPlanYear } from './aarsplan-view.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { renderEditorialCalendarHtml } from './master-calendar-editorial.js';
import { bindSeasonMatrixInteractions, renderSeasonMatrixHtml } from './master-calendar-matrix.js';
import { bindCalendarQuickModalEvents, renderCalendarQuickModalHtml } from './master-calendar-modal.js';
import { openMasterCalendarPrintWindow } from './master-calendar-print.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, renderTeacherUserOptionsHtml, showToast, showUndoToast } from './utils.js';

const MONTH_NAMES = [
  'Januar',
  'Februar',
  'Marts',
  'April',
  'Maj',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'December'
];
const WD_SHORT = ['Sø', 'Ma', 'Ti', 'On', 'To', 'Fr', 'Lø'];

const CATEGORY_SHORT_ICONS = {
  weekend: '🏡',
  rejse_tema: '✈️',
  scene_kultur: '🎭',
  fagdag: '⚡',
  faellesskab: '🤝',
  hus_praktisk: '🧹',
  personale: '👥'
};

const savedCalPrefs = idbStorage.loadPrefs();

const calUiState = {
  subView: 'matrix', // 'matrix' (Fane 1: Kalender) | 'sheets' (Fane 2: Afdelinger på tværs) | 'aarsplan' (Fane 3: Årsplan)
  editorialMode: false,
  presetId: 'F2027',
  startDate: '2027-01-01',
  endDate: '2027-06-30',
  matrixTrack: 'vih', // 'vih' | 'vies' | 'kursus'
  showVihDots: savedCalPrefs.calShowVihDots !== false,
  showViesDots: savedCalPrefs.calShowViesDots !== false,
  showKursusDots: savedCalPrefs.calShowKursusDots !== false,
  showCoordDots: savedCalPrefs.calShowCoordDots !== false,
  filters: createAllOnCalendarFilterState(),
  searchQuery: '',
  showProposalsDrawer: false,
  placingProposalId: null,
  detailModal: null, // { startIso, endIso, explicitRange, track } | null
  soloFullscreen: false,
  _syncedSemesterId: null,
  _skipNextSemAutoSync: false,
  _lastUserRole: null,
  _scrollFocusIso: null
};

export function jumpToMasterCalendarRange({
  startDate = '',
  endDate = '',
  focusIso = null,
  subView = null
} = {}) {
  if (startDate && endDate) {
    const match = DEFAULT_CALENDAR_PRESETS.find((p) => p.start === startDate && p.end === endDate);
    calUiState.presetId = match ? match.id : 'custom';
    calUiState.startDate = startDate;
    calUiState.endDate = endDate;
    calUiState._skipNextSemAutoSync = true;
  }
  if (subView && ['matrix', 'sheets', 'aarsplan'].includes(subView)) {
    calUiState.subView = subView;
  } else if (!focusIso) {
    calUiState.subView = 'matrix';
  }
  calUiState._scrollFocusIso = focusIso;
}

export function isCalendarSoloModeActive(store) {
  return Boolean(store.isCalendarOnlyUser() || calUiState.soloFullscreen);
}

export function setCalendarSoloMode(val) {
  calUiState.soloFullscreen = Boolean(val);
}

export function getMasterCalendarSubView() {
  return calUiState.subView || 'matrix';
}

export function setMasterCalendarSubView(sv, yearId = null) {
  if (['matrix', 'sheets', 'aarsplan'].includes(sv)) {
    calUiState.subView = sv;
  }
  if (yearId) selectAnnualPlanYear(yearId);
}

function getViggoDotState(trackItem, isoDate) {
  if (!trackItem || trackItem._cleared || !(trackItem.title || '').trim()) {
    return { show: false, status: 'none' };
  }
  const normSt = normalizeCalendarStatus(trackItem.status, trackItem.title);
  const isSynced = Boolean(trackItem.viggo?.synced);
  if (normSt === 'proposal' && !isSynced) {
    return { show: false, status: 'none' };
  }
  if (!isSynced) return { show: true, status: 'pending' };
  const curSig = `${isoDate}|${(trackItem.title || '').trim()}|${trackItem.time || ''}`;
  if (trackItem.viggo?.sig && trackItem.viggo.sig !== curSig) {
    return { show: true, status: 'changed' };
  }
  return { show: true, status: 'synced', by: trackItem.viggo?.by || '' };
}

function syncCalendarRangeWithActiveSemesterIfNeeded(store, presets) {
  const curSem = store.getSemester();
  if (!curSem) return;
  if (calUiState._skipNextSemAutoSync) {
    calUiState._skipNextSemAutoSync = false;
    calUiState._syncedSemesterId = curSem.id;
    return;
  }
  if (calUiState._syncedSemesterId !== curSem.id) {
    calUiState._syncedSemesterId = curSem.id;
    const inferred = inferSemesterCalendarRange(curSem, presets);
    calUiState.presetId = inferred.presetId;
    calUiState.startDate = inferred.startDate;
    calUiState.endDate = inferred.endDate;
  }
}

function renderMultiToggleFilterBarHtml(summary, planLinkCounts, showCategoryToggles) {
  const fs = calUiState.filters;
  const allOn = isAllCalendarFiltersEnabled(fs);
  const propOn = fs.enabledStages.includes('proposal');
  const planAllOn = fs.enabledStages.includes('planned') || fs.enabledStages.includes('confirmed');
  const totalPlannedEvents = summary.plannedEvents + summary.confirmedEvents;
  const drawerExtra = summary.unplacedDrawerCount > 0 ? `+${summary.unplacedDrawerCount}` : '';

  return `
    <div class="mcal-filter-row" role="region" aria-label="Filtrér kalender på stadier og kategorier">
      <div class="mcal-filter-chips">
        <button type="button"
                class="mft-pill is-all-btn ${allOn ? 'is-on' : 'is-off'}"
                data-filter-all="1"
                title="Tænd alle stadier og alle kategorier">
          Alle
        </button>

        <span class="mcal-fsep" aria-hidden="true"></span>

        <button type="button"
                class="mft-pill is-stage is-st-prop ${propOn ? 'is-on' : 'is-off'}"
                data-toggle-stage="proposal"
                title="Slå 💡 Forslag til eller fra">
          💡 Forslag <strong>${summary.proposalEvents}${drawerExtra}</strong>
        </button>
        <button type="button"
                class="mft-pill is-stage is-st-conf ${planAllOn ? 'is-on' : 'is-off'}"
                data-toggle-stage="planned_all"
                title="Slå ☑️ Planlagte begivenheder til eller fra">
          ☑️ Planlagt <strong>${totalPlannedEvents}</strong>
        </button>

        ${
          showCategoryToggles
            ? `
          <span class="mcal-fsep" aria-hidden="true"></span>
          ${Object.values(CALENDAR_CATEGORIES)
            .map((cat) => {
              const catOn = fs.enabledCategories.includes(cat.id);
              const ico = CATEGORY_SHORT_ICONS[cat.id] || '';
              return `
              <button type="button"
                      class="mft-pill is-cat ${catOn ? 'is-on' : 'is-off'}"
                      data-toggle-cat="${escapeHtml(cat.id)}"
                      style="--mft-bg:${cat.bg};--mft-fg:${cat.fg};--mft-col:${cat.color};"
                      title="Slå kategorien '${escapeHtml(cat.label)}' til eller fra">
                ${ico ? `<span>${ico}</span>` : ''}<span>${escapeHtml(cat.short)}</span>
              </button>
            `;
            })
            .join('')}
        `
            : ''
        }
      </div>

      <div class="mcal-focus-chips">
        <button type="button"
                class="mft-pill is-focus ${fs.onlyOverlaps ? 'is-on' : ''}"
                data-toggle-focus="overlaps"
                title="Vis kun dage med sammenfald mellem afdelinger eller koordineringsnoter">
          ⚡ Sammenfald <strong>${summary.overlapDays}</strong>
        </button>
        ${
          planLinkCounts.show && planLinkCounts.unlinkedHintDays > 0
            ? `
          <button type="button"
                  class="mft-pill is-focus is-warn-focus ${fs.onlyUnlinked ? 'is-on' : ''}"
                  data-toggle-focus="unlinked"
                  title="Vis kun Fagdage / Rejser / Temadage i kalenderen, som endnu ikke er koblet til ugeskema eller særforløb">
            🔸 Ukoblet <strong>${planLinkCounts.unlinkedHintDays}</strong>
          </button>
        `
            : ''
        }
        ${
          calUiState.subView === 'sheets'
            ? `
          <button type="button"
                  class="mft-pill is-focus ${fs.onlyActiveDays ? 'is-on' : ''}"
                  data-toggle-focus="active_days"
                  title="Skjul helt tomme dage i tabellen">
            📅 Kun aktive
          </button>
        `
            : ''
        }
      </div>
    </div>
  `;
}

export function renderMasterCalendarView(container, store) {
  const activeSem = store.getSemester();
  const compactSemPair = buildCompactSemesterPairPresets(activeSem);
  syncCalendarRangeWithActiveSemesterIfNeeded(store, [...compactSemPair, ...DEFAULT_CALENDAR_PRESETS]);
  const activeMonthSpan = detectActiveCalendarMonthSpan(calUiState.startDate, calUiState.endDate);
  presenceService.updateLocalContext({
    semId: activeSem?.id || store.currentSemesterId || 'F2027',
    view: 'calendar',
    entityId: 'master_calendar'
  });

  const cal = store.getMasterCalendar();
  const isCalOnly = store.isCalendarOnlyUser();
  const primaryTrack = store.getUserPrimaryTrack();
  if (isCalOnly && calUiState._lastUserRole !== store.currentUser?.role) {
    calUiState._lastUserRole = store.currentUser?.role;
    calUiState.matrixTrack = primaryTrack;
  }
  const canSeeAarsplan = store.currentUser?.role !== 'calendar_vies';
  if (!canSeeAarsplan && calUiState.subView === 'aarsplan') {
    calUiState.subView = 'matrix';
  }

  const holidayMap = new Map((cal.holidays || []).map((h) => [h.date, h.name]));
  const proposals = cal.proposals || [];
  const allRangeDates = enumerateIsoDates(calUiState.startDate, calUiState.endDate, 750);

  const viggoTrack = primaryTrack === 'vies' ? 'vies' : 'vih';
  const pendingViggoSet = new Set();
  for (const iso of allRangeDates) {
    for (const it of getCalendarTrackItems(cal.days?.[iso], viggoTrack)) {
      const vs = getViggoDotState(it, iso);
      if (vs.show && (vs.status === 'pending' || vs.status === 'changed')) {
        pendingViggoSet.add(iso);
      }
    }
  }
  const pendingViggoDates = [...pendingViggoSet];

  const bridgeIdx = createCalendarPlanBridgeIndex(store.state.semesters);
  const visibleDates = allRangeDates.filter((iso) => {
    const dObj = cal.days?.[iso] || {};
    const planConn = resolveIsoPlanConnection(bridgeIdx, iso, getCalendarTrackItems(dObj, 'vih')[0] || null);
    return matchesSheetsMultiFilter({
      iso,
      dObj,
      hol: holidayMap.get(iso) || '',
      proposals,
      planConn,
      viggoPendingOnDate: pendingViggoSet.has(iso),
      filterState: calUiState.filters,
      searchQuery: calUiState.searchQuery
    });
  });

  /** @type {'vih' | 'vies' | 'kursus'} */
  const matrixTrk =
    calUiState.matrixTrack === 'vies' || calUiState.matrixTrack === 'kursus' ? calUiState.matrixTrack : 'vih';
  /** @type {'vih' | 'vies' | 'kursus'} */
  const statusTrack = calUiState.subView === 'matrix' ? matrixTrk : viggoTrack;
  const statusSummary = summarizeCalendarRangeStatuses(
    cal.days,
    allRangeDates,
    statusTrack,
    statusTrack === 'vih' ? proposals.length : 0
  );

  let linkedDays = 0;
  let unlinkedHintDays = 0;
  if (!isCalOnly && statusTrack === 'vih') {
    for (const iso of allRangeDates) {
      const pc = resolveIsoPlanConnection(
        bridgeIdx,
        iso,
        getCalendarTrackItems(cal.days?.[iso], 'vih')[0] || null
      );
      if (pc.hasPlanLink) linkedDays += 1;
      else if (pc.needsPlanLinkHint) unlinkedHintDays += 1;
    }
  }
  const planLinkCounts = { show: !isCalOnly && statusTrack === 'vih', linkedDays, unlinkedHintDays };

  const weekendQuotas = computeVihWeekendQuotaSummary(
    cal,
    store.state.semesters,
    calUiState.startDate,
    calUiState.endDate
  );
  const soloActive = isCalendarSoloModeActive(store);
  const showCategoryToggles = calUiState.subView === 'sheets' || matrixTrk === 'vih';

  container.innerHTML = `
    ${isCalOnly ? renderCalendarOnlyTopbarHtml(store) : ''}

    <!-- 1. SIDEHOVED (Overskrift + Undertekst til venstre · Kompakte ikoner i øverste højre hjørne) -->
    <div class="page-head">
      <div>
        <h1>🗓️ Semester- &amp; Årskalender</h1>
        <p class="subtitle">
          ${
            calUiState.subView === 'matrix'
              ? 'Klik eller træk over flere dage for at planlægge semesteret — slå stadier, kategorier og andre spors prikker til eller fra.'
              : calUiState.subView === 'sheets'
                ? 'Sammenlign 🔵 VIH, 🟠 VIES og 🟣 Kursus dag for dag (<code>Enter</code> = næste dag, <code>Alt+↓</code> = gentag til dagen under).'
                : 'Officiel kursusuge- og tilskudsopgørelse (1,00 hele uger / 0,65 afkortede &amp; korte uger jf. Højskoleloven).'
          }
        </p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: activeSem?.id || store.currentSemesterId || 'F2027', view: 'calendar', entityId: 'master_calendar' })}
        ${
          calUiState.subView !== 'aarsplan'
            ? `
          <button type="button" class="btn btn-sm btn-outline" id="btn-mcal-print" title="Udskriv aktuel kalenderoversigt (A4)">
            🖨 Print
          </button>
          <input type="file" id="inp-mcal-csv" accept=".csv,text/csv" style="display:none;" />
          <div class="more-menu-wrap" id="mcal-top-more-wrap">
            <button type="button" class="btn btn-sm btn-outline" id="btn-mcal-more-trigger" title="Import/eksport CSV, Viggo &amp; massehandlinger" aria-label="Flere kalendervalg">⋯</button>
            <div class="more-menu-dropdown is-right hidden" id="mcal-top-more-dropdown">
              <button type="button" class="more-menu-item" id="btn-mcal-trigger-csv-imp">
                <span>📥 Importér CSV fra Google Sheets...</span>
                <small>Indlæser OVERSIGT-ark med VIH, VIES og Kursus</small>
              </button>
              <button type="button" class="more-menu-item" id="btn-mcal-export-csv">
                <span>📤 Eksportér periode som CSV</span>
                <small>${escapeHtml(calUiState.startDate)} → ${escapeHtml(calUiState.endDate)}</small>
              </button>
              ${
                statusSummary.plannedDays > 0
                  ? `
                <div class="more-menu-sep"></div>
                <button type="button" class="more-menu-item" id="btn-mcal-confirm-all-planned">
                  <span>✅ Fastlæg alle planlagte i perioden (${statusSummary.plannedEvents})</span>
                  <small>Løfter 📅 Planlagte til ✅ Fastlagt (💡 Forslag røres ikke)</small>
                </button>
              `
                  : ''
              }
              <div class="more-menu-sep"></div>
              ${
                pendingViggoDates.length > 0
                  ? `
                <button type="button" class="more-menu-item" id="btn-mcal-viggo-batch">
                  <span>🔵 Markér ${pendingViggoDates.length} fastlagte som lagt i Viggo ✓</span>
                  <small>Opdaterer alle fastlagte på ${escapeHtml(viggoTrack.toUpperCase())} i perioden</small>
                </button>
                <button type="button" class="more-menu-item" id="btn-mcal-filter-viggo">
                  <span>${calUiState.filters.onlyViggoPending ? '✓ ' : ''}⚪ Vis kun dage der mangler i Viggo (${pendingViggoDates.length})</span>
                </button>
              `
                  : `
                <div class="small muted" style="padding:.4rem .65rem;">🔵 Alle fastlagte i perioden er markeret i Viggo</div>
              `
              }
            </div>
          </div>
        `
            : ''
        }
        ${
          !isCalOnly
            ? `
          <button type="button"
                  class="btn btn-sm ${soloActive ? 'btn-primary' : 'btn-outline'} mcal-fullscreen-icon-btn"
                  id="btn-mcal-solo"
                  aria-pressed="${soloActive ? 'true' : 'false'}"
                  title="${soloActive ? 'Luk fuldskærm — vis venstremenu (Esc)' : 'Fuldskærm — skjul venstremenu for fuld kalenderbredde'}"
                  aria-label="Skift fuldskærm">⛶</button>
        `
            : ''
        }
      </div>
    </div>

    <!-- 2. ENSRETTEDE TABS (Altid første element lige under overskrift + undertekst!) -->
    <div class="subtabs" role="tablist" aria-label="Kalendervisninger">
      <button type="button" class="subtab-btn mcal-view-btn ${calUiState.subView === 'matrix' ? 'active' : ''}" data-sv="matrix">
        🗓️ Kalender
      </button>
      <button type="button" class="subtab-btn mcal-view-btn ${calUiState.subView === 'sheets' ? 'active' : ''}" data-sv="sheets">
        📋 Afdelinger på tværs
      </button>
      ${
        canSeeAarsplan
          ? `
        <button type="button" class="subtab-btn mcal-view-btn ${calUiState.subView === 'aarsplan' ? 'active' : ''}" data-sv="aarsplan">
          📜 Årsplan &amp; Kursusuger
        </button>
      `
          : ''
      }
    </div>

    ${
      calUiState.subView === 'aarsplan'
        ? `
      <div id="mcal-aarsplan-host"></div>
    `
        : `
      <!-- 3. ROLIG 2-LINJERS VÆRKTØJSLINJE FOR KALENDEREN -->
      <div class="card mcal-toolbar-card">
        <!-- Linje 1: Pile + Datoer -> Kun nuværende & næste semester (E26, F27) -> 1/3/6/12 mdr -> Søg & Forslagsbakke -->
        <div class="mcal-toolbar-row">
          <div class="mcal-date-stepper">
            <button type="button" class="btn btn-sm btn-outline mcal-step-btn" id="btn-mcal-step-prev" title="Bladr tilbage" aria-label="Forrige periode">←</button>
            <div class="mcal-custom-dates">
              <input type="date" id="mcal-start-inp" value="${escapeHtml(calUiState.startDate)}" title="Fra dato" />
              <span class="muted">→</span>
              <input type="date" id="mcal-end-inp" value="${escapeHtml(calUiState.endDate)}" title="Til dato" />
            </div>
            <button type="button" class="btn btn-sm btn-outline mcal-step-btn" id="btn-mcal-step-next" title="Bladr frem" aria-label="Næste periode">→</button>
          </div>

          <div class="mcal-presets-wrap">
            ${compactSemPair
              .map((p) => {
                const isMatch = calUiState.startDate === p.start && calUiState.endDate === p.end;
                return `
                <button type="button"
                        class="chip chip-btn mcal-preset-btn ${isMatch ? 'is-active-preset' : ''}"
                        data-pid="${escapeHtml(p.id)}"
                        title="${escapeHtml(p.title)}">
                  ${escapeHtml(p.label)}
                </button>
              `;
              })
              .join('')}
          </div>

          <div class="seg-group mcal-span-seg" role="group" aria-label="Antal viste måneder">
            ${[1, 3, 6]
              .map(
                (mCnt) => `
              <button type="button"
                      class="seg-btn btn-mcal-span ${!calUiState.editorialMode && activeMonthSpan === mCnt ? 'active' : ''}"
                      data-mspan="${mCnt}"
                      title="Vis ${mCnt} ${mCnt === 1 ? 'måned' : 'måneder'} fra startdatoen">
                ${mCnt} mdr
              </button>
            `
              )
              .join('')}
          </div>

          ${
            calUiState.subView === 'matrix'
              ? `
            <button type="button"
                    class="btn btn-sm ${calUiState.editorialMode ? 'btn-primary' : 'btn-outline'} mcal-editorial-toggle-btn"
                    id="btn-mcal-editorial"
                    title="Redaktionelt overblik: Ving Lagt i Viggo af med ét klik og tjek koblinger til indholdsplanen">
              ☑️ Redaktion${pendingViggoDates.length > 0 ? ` <span class="mcal-ed-badge">${pendingViggoDates.length}</span>` : ''}
            </button>
          `
              : ''
          }

          <div class="mcal-right-tools">
            <input type="search"
                   id="mcal-search-inp"
                   class="mcal-search-compact"
                   value="${escapeHtml(calUiState.searchQuery)}"
                   placeholder="Søg..."
                   aria-label="Søg i kalenderen" />
            <button type="button"
                    class="btn btn-sm ${calUiState.showProposalsDrawer ? 'btn-primary' : 'btn-outline'} mcal-prop-drawer-btn"
                    id="btn-mcal-proposals"
                    title="Åbn eller luk forslagsbakken i højre side">
              <span>💡 Forslagsbakke</span>
              <span class="mcal-prop-cnt">${proposals.length}</span>
            </button>
          </div>
        </div>

        <!-- Linje 2: Skarpt Multi-Toggle Filter (slå stadier & kategorier til/fra enkeltvis — 'Alle' tænder alt) -->
        ${renderMultiToggleFilterBarHtml(statusSummary, planLinkCounts, showCategoryToggles)}
      </div>

      <!-- 4. HOVEDKALENDER + SIDEORDNET FORSLAGSBAKKE -->
      <div class="mcal-workspace ${calUiState.showProposalsDrawer ? 'has-drawer' : ''}">
        <div class="mcal-main-col">
          ${
            calUiState.subView === 'sheets'
              ? renderSheetsTableHtml(visibleDates, cal, holidayMap, store, bridgeIdx)
              : calUiState.editorialMode
                ? renderEditorialCalendarHtml({
                    allRangeDates,
                    cal,
                    holidayMap,
                    uiState: calUiState,
                    store,
                    bridgeIdx
                  })
                : renderSeasonMatrixHtml(cal, holidayMap, calUiState, bridgeIdx)
          }
        </div>

        ${calUiState.showProposalsDrawer ? renderProposalsDrawerHtml(proposals, cal, holidayMap) : ''}
      </div>

      <!-- 5. VIH WEEKEND-OVERBLIK (Placeret roligt neden under kalenderen) -->
      ${
        (!isCalOnly || primaryTrack === 'vih') && (calUiState.subView === 'sheets' || matrixTrk === 'vih')
          ? `
        <div class="mcal-weekend-strip is-below-calendar">
          <span class="mws-title">🏡 VIH Weekend-overblik i perioden:</span>
          <span class="mws-pill"><strong>${weekendQuotas.aktivitetsweekend}</strong> aktivitetswk. (inkl. intro)</span>
          <span class="mws-pill"><strong>${weekendQuotas.restitution}</strong> restitution</span>
          <span class="mws-pill"><strong>${weekendQuotas.aaben_weekend}</strong> åbne weekender</span>
          <span class="mws-pill"><strong>${weekendQuotas.introfest}</strong> introfest</span>
          <span class="mws-pill"><strong>${weekendQuotas.weekendarrangement}</strong> weekendarrang.</span>
          <span class="mws-pill"><strong>${weekendQuotas.rejseweekend}</strong> rejseweekender</span>
        </div>
      `
          : ''
      }
    `
    }

    <!-- STRØMLINET HURTIG-EDITOR MODAL (VIH · VIES · KURSUS) -->
    <div id="mcal-detail-modal" class="modal ${calUiState.detailModal ? '' : 'hidden'}">
      ${
        calUiState.detailModal
          ? renderCalendarQuickModalHtml({
              ...calUiState.detailModal,
              cal,
              holidayMap,
              store
            })
          : ''
      }
    </div>
  `;

  bindMasterCalendarEvents(
    container,
    store,
    cal,
    compactSemPair,
    allRangeDates,
    statusTrack,
    pendingViggoDates,
    viggoTrack
  );

  if (calUiState.subView === 'aarsplan') {
    const apHost = container.querySelector('#mcal-aarsplan-host');
    if (apHost) {
      renderAnnualPlanSubView(apHost, store, {
        onJumpToSheetsRange: (startIso, endIso, focusIso) => {
          jumpToMasterCalendarRange({ startDate: startIso, endDate: endIso, focusIso, subView: 'sheets' });
          renderMasterCalendarView(container, store);
        }
      });
    }
  }

  if (calUiState._scrollFocusIso) {
    const focusIso = calUiState._scrollFocusIso;
    calUiState._scrollFocusIso = null;
    const targetEl =
      container.querySelector(`tr[data-iso="${focusIso}"]`) ||
      container.querySelector(`[data-matrix-iso="${focusIso}"]`);
    if (targetEl) {
      setTimeout(() => {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.add('mcal-row-flash');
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
          <div class="small muted">Let kalenderadgang uden højskolens fag- og UBAK-menuer · Auto-gem &amp; offline-sync er aktivt</div>
        </div>
      </div>
      ${
        store.mode === 'local'
          ? `
        <div style="display:flex;align-items:center;gap:.45rem;">
          <span class="small muted">Skift bruger:</span>
          <select id="cal-only-user-switch" style="font-size:.8rem;padding:.25rem .5rem;">
            ${renderTeacherUserOptionsHtml(store.state.teachers, user?.id || '')}
          </select>
        </div>
      `
          : `
        <div style="display:flex;align-items:center;gap:.55rem;">
          <span class="small muted">${escapeHtml(user?.id || '')}</span>
          <button type="button" class="btn btn-sm btn-outline" id="cal-only-signout">Log ud</button>
        </div>
      `
      }
    </div>
  `;
}

function renderSheetsRowStatusChipHtml(iso, track, normSt) {
  if (normSt === 'proposal') {
    return `<button type="button" class="mcal-status-chip is-prop btn-mcal-cycle-st" data-iso="${iso}" data-track="${track}" title="Status: 💡 Forslag — klik for at ændre til ☑️ Planlagt">💡 Forslag</button>`;
  }
  return '';
}

function renderSheetsTableHtml(visibleDates, cal, holidayMap, store, bridgeIdx = null) {
  const effBridgeIdx = bridgeIdx || createCalendarPlanBridgeIndex(store.state.semesters);
  if (visibleDates.length === 0) {
    return `
      <div class="card empty-box">
        <div style="margin-bottom:.5rem;">Ingen dage matcher de valgte filtre i perioden.</div>
        <button type="button" class="btn btn-sm btn-outline" data-filter-all="1">↺ Tænd alle kategorier &amp; stadier</button>
      </div>
    `;
  }

  const proposalsByDate = new Map();
  for (const p of cal.proposals || []) {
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
              <th style="width:128px;">Dag &amp; Dato</th>
              <th class="th-track-vih" style="min-width:265px;">🔵 VIH (Højskolen)</th>
              <th class="th-track-vies" style="min-width:225px;">🟠 VIES (Efterskolen)</th>
              <th class="th-track-kursus" style="min-width:170px;">🟣 KURSUS</th>
              <th style="min-width:185px;">⚠️ Aftale / Koordinering</th>
            </tr>
          </thead>
          <tbody>
            ${visibleDates
              .map((iso) => {
                const [yr, mo, dy] = iso.split('-').map(Number);
                const dow = new Date(Date.UTC(yr, mo - 1, dy)).getUTCDay();
                const isWeekend = dow === 0 || dow === 6;
                const isMonday = dow === 1;
                const wkNum = getIsoWeekNumber(iso);
                const monthKey = `${yr}-${mo}`;
                const showMonthHeader = monthKey !== lastMonthKey;
                lastMonthKey = monthKey;

                const holName = holidayMap.get(iso) || '';
                const dObj = cal.days?.[iso] || {};
                const vihAll = getCalendarTrackItems(dObj, 'vih');
                const viesAll = getCalendarTrackItems(dObj, 'vies');
                const kursusAll = getCalendarTrackItems(dObj, 'kursus');
                const vih = vihAll[0] || null;
                const vies = viesAll[0] || null;
                const kursus = kursusAll[0] || null;
                const vihExtras = vihAll.slice(1);
                const viesExtras = viesAll.slice(1);
                const kursusExtras = kursusAll.slice(1);
                const coordNote = dObj.coordNote || '';

                const vihSt = vih ? normalizeCalendarStatus(vih.status, vih.title) : 'confirmed';
                const viesSt = vies ? normalizeCalendarStatus(vies.status, vies.title) : 'confirmed';
                const catMeta = vih
                  ? CALENDAR_CATEGORIES[vih.category] || CALENDAR_CATEGORIES.faellesskab
                  : null;
                const vihViggo = getViggoDotState(vih, iso);
                const viesViggo = getViggoDotState(vies, iso);
                const planConn = resolveIsoPlanConnection(effBridgeIdx, iso, vih);

                const monthSepRow = showMonthHeader
                  ? `
                <tr class="mcal-month-divider">
                  <td colspan="6">${escapeHtml(MONTH_NAMES[mo - 1])} ${yr}</td>
                </tr>
              `
                  : '';

                return `${monthSepRow}
                <tr class="mcal-day-row ${isWeekend ? 'is-wknd' : ''} ${isMonday ? 'is-mon-top' : ''} ${holName ? 'is-hol-row' : ''}" data-iso="${iso}">
                  <td class="mcal-wk-cell">
                    ${isMonday || showMonthHeader ? `<span class="mcal-wk-badge">U${wkNum}</span>` : ''}
                  </td>
                  <td class="mcal-date-cell">
                    <div class="mcal-date-line">
                      <span class="mcal-wd">${WD_SHORT[dow]}</span>
                      <span class="mcal-dm">${String(dy).padStart(2, '0')}/${String(mo).padStart(2, '0')}</span>
                    </div>
                    ${holName ? `<div class="mcal-hol-pill" title="${escapeHtml(holName)}">🎉 ${escapeHtml(holName)}</div>` : ''}
                  </td>

                  <!-- 🔵 VIH CELLE -->
                  <td class="mcal-input-td is-vih ${vih ? `is-cell-${vihSt}` : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vih"
                             value="${escapeHtml(vih?.title || '')}"
                             placeholder="${planConn.hasPlanLink && !vih ? `(${escapeHtml(`${planConn.badgeIcon} ${planConn.label}`.trim())})` : ''}" />
                      <div class="mcal-cell-addons">
                        ${vih ? renderSheetsRowStatusChipHtml(iso, 'vih', vihSt) : ''}
                        ${vih && vih.audience === 'staff' ? '<span class="mcal-st-tag" title="Kun Lærere / Personale">👥</span>' : ''}
                        ${catMeta ? `<span class="mcal-cat-dot" style="background:${catMeta.bg};color:${catMeta.fg};" title="${escapeHtml(catMeta.label)}">${escapeHtml(catMeta.short)}</span>` : ''}
                        ${
                          planConn.hasPlanLink && !store.isCalendarOnlyUser()
                            ? planConn.kind === 'special_week' && planConn.specialWeekId
                              ? `<button type="button" class="mcal-plan-link btn-mcal-jump-sw" data-sem="${escapeHtml(planConn.semesterId)}" data-swid="${escapeHtml(planConn.specialWeekId)}" title="Koblet til ${escapeHtml(planConn.label)} — klik for at åbne forløb">🔗</button>`
                              : `<button type="button" class="mcal-plan-link btn-mcal-jump-wk" data-sem="${escapeHtml(planConn.semesterId)}" data-wk="${planConn.weekNum}" title="Koblet i Uge ${planConn.weekNum}-skema (${escapeHtml(planConn.label)}) — klik for at åbne ugeskema">🔗</button>`
                            : planConn.needsPlanLinkHint && !store.isCalendarOnlyUser()
                              ? `<button type="button" class="mcal-plan-link btn-mcal-open-detail" data-iso="${iso}" data-track="vih" title="Står kun i kalenderen — klik for at koble til særforløb eller ugeskema">🔸</button>`
                              : ''
                        }
                        ${
                          vihViggo.show
                            ? `
                          <button type="button" class="viggo-pill-btn ${vihViggo.status === 'synced' ? 'is-synced' : vihViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vih" title="${vihViggo.status === 'synced' ? `✓ Sat i Viggo (${vihViggo.by || 'OK'}) — klik for at fjerne markering` : vihViggo.status === 'changed' ? '⚠️ Ændret efter Viggo — klik for at bekræfte opdateret i Viggo' : 'Ikke sat i Viggo endnu — klik for at markere som sat i Viggo'}">${vihViggo.status === 'synced' ? '✓ Viggo' : vihViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        `
                            : ''
                        }
                        ${vih ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vih" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        ${vih ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vih" data-create-new="1" title="Tilføj endnu et kalenderpunkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vih" title="Redigér punkt, kategori, flerdages-spænd &amp; Indholdsplan">⚙️</button>
                      </div>
                    </div>
                    ${vihExtras
                      .map((ex) => {
                        const exCat = CALENDAR_CATEGORIES[ex.category] || CALENDAR_CATEGORIES.faellesskab;
                        return `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="vih" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}" style="background:${exCat.bg};color:${exCat.fg};" title="Klik for at redigere dette punkt">${ex.audience === 'staff' ? '👥 ' : ''}${escapeHtml(ex.title)}${ex.time ? ` (${escapeHtml(ex.time)})` : ''} ✎</button></div>`;
                      })
                      .join('')}
                    ${(proposalsByDate.get(iso) || [])
                      .map(
                        (pr) => `
                      <div class="mcal-inline-prop-strip">
                        <span>💡 <strong>Forslag i bakken:</strong> ${escapeHtml(pr.title)}${pr.targetWindow ? ` <span class="muted">(${escapeHtml(pr.targetWindow)})</span>` : ''}</span>
                        <span style="display:inline-flex;gap:4px;">
                          <button type="button" class="btn-tiny-prop btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="planned" title="Læg i arbejdsplanen som Planlagt">📅 Planlæg</button>
                          <button type="button" class="btn-tiny-prop is-ok btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="confirmed" title="Fastlæg direkte på denne dato">✅ Fastlæg</button>
                        </span>
                      </div>
                    `
                      )
                      .join('')}
                  </td>

                  <!-- 🟠 VIES CELLE -->
                  <td class="mcal-input-td is-vies ${vies ? `is-cell-${viesSt}` : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vies"
                             value="${escapeHtml(vies?.title || '')}" />
                      <div class="mcal-cell-addons">
                        ${vies ? renderSheetsRowStatusChipHtml(iso, 'vies', viesSt) : ''}
                        ${
                          viesViggo.show
                            ? `
                          <button type="button" class="viggo-pill-btn ${viesViggo.status === 'synced' ? 'is-synced' : viesViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vies" title="${viesViggo.status === 'synced' ? '✓ Sat i Viggo (VIES)' : 'Klik når sat i Viggo (VIES)'}">${viesViggo.status === 'synced' ? '✓ Viggo' : viesViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        `
                            : ''
                        }
                        ${vies ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vies" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        ${vies ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vies" data-create-new="1" title="Tilføj endnu et VIES-punkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vies" title="Flerdages-spænd &amp; detaljer for VIES">⚙️</button>
                      </div>
                    </div>
                    ${viesExtras.map((ex) => `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="vies" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}">${escapeHtml(ex.title)} ✎</button></div>`).join('')}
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
                        ${kursus ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" data-create-new="1" title="Tilføj endnu et Kursus-punkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" title="Flerdages-spænd &amp; detaljer for Kursus">⚙️</button>
                      </div>
                    </div>
                    ${kursusExtras.map((ex) => `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}">${escapeHtml(ex.title)} ✎</button></div>`).join('')}
                  </td>

                  <!-- ⚠️ AFTALE / KOORDINERING CELLE -->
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
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderProposalsDrawerHtml(proposals, cal, holidayMap) {
  return `
    <aside class="card mcal-drawer">
      <div class="section-head" style="margin-bottom:.55rem;">
        <div>
          <h2 style="margin:0;font-size:1rem;">💡 Forslagsbakke (${proposals.length})</h2>
          <p class="muted small" style="margin:.15rem 0 0;">Uplacerede idéer (fx <em>På scenen</em>, fagdage) — tjek VIES/Kursus og sæt dem ind som <strong>📅 Planlagt</strong> eller <strong>✅ Fastlagt</strong>.</p>
        </div>
        <button type="button" class="modal-close-corner" id="btn-close-prop-drawer" title="Luk bakke">✕</button>
      </div>

      <form id="mcal-add-prop-form" class="stack-form mcal-prop-form">
        <div style="display:grid;grid-template-columns:1fr 130px;gap:.4rem;">
          <input type="text" name="title" placeholder="Forslag (fx Musik på scenen)..." required />
          <select name="category">
            ${Object.values(CALENDAR_CATEGORIES)
              .map(
                (c) =>
                  `<option value="${c.id}" ${c.id === 'scene_kultur' ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 132px;gap:.4rem;">
          <input type="text" name="targetWindow" placeholder="Ønsket periode (fx Maj · torsdag aften)" />
          <input type="date" name="suggestedDate" value="${escapeHtml(calUiState.startDate)}" title="Evt. foreslået dato" />
        </div>
        <input type="text" name="notes" placeholder="Kort note / sal / tovholder..." />
        <button type="submit" class="btn btn-primary btn-sm">+ Læg i forslagsbakken</button>
      </form>

      <div class="mcal-prop-list">
        ${
          proposals.length === 0
            ? '<div class="empty-box" style="padding:.85rem;">Ingen uplacerede forslag i bakken lige nu.</div>'
            : proposals
                .map((p) => {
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
                  ${p.notes ? `<div class="small muted" style="margin-top:2px;">${escapeHtml(p.notes)}</div>` : ''}
                </div>
                <button type="button" class="btn-icon-subtle btn-del-mcal-prop" data-id="${escapeHtml(p.id)}" title="Slet forslag">×</button>
              </div>

              <div style="margin-top:.5rem;display:flex;gap:.35rem;">
                <button type="button" class="btn btn-sm btn-outline btn-toggle-place-prop" data-id="${escapeHtml(p.id)}">
                  ${isPlacing ? 'Luk datovalg ▴' : '📅 Tjek dato &amp; placer ▾'}
                </button>
              </div>

              ${
                isPlacing
                  ? `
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
                    <button type="button" class="btn btn-sm btn-outline btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="planned" style="flex:1;">📅 Planlæg</button>
                    <button type="button" class="btn btn-sm btn-primary btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="confirmed" style="flex:1;">✅ Fastlæg</button>
                  </div>
                </div>
              `
                  : ''
              }
            </div>
          `;
                })
                .join('')
        }
      </div>
    </aside>
  `;
}

function renderDateConflictMiniHtml(iso, daySnap, hol) {
  const vih = !daySnap?.vih?._cleared && daySnap?.vih?.title ? daySnap.vih.title : '';
  const vies = !daySnap?.vies?._cleared && daySnap?.vies?.title ? daySnap.vies.title : '';
  const kursus = !daySnap?.kursus?._cleared && daySnap?.kursus?.title ? daySnap.kursus.title : '';
  if (!vih && !vies && !kursus && !hol) {
    return `<div class="small" style="color:var(--color-ok-text);">✓ ${escapeHtml(formatDanishDate(iso))} er helt fri på både VIH, VIES og Kursus.</div>`;
  }
  return `
    <div class="small" style="display:flex;flex-direction:column;gap:2px;">
      <strong>På ${escapeHtml(formatDanishDate(iso))} ligger der:</strong>
      ${hol ? `<span style="color:var(--color-bad-text);">🎉 Helligdag: ${escapeHtml(hol)}</span>` : ''}
      ${vih ? `<span style="color:var(--color-brand-700);">🔵 VIH: ${escapeHtml(vih)}</span>` : ''}
      ${vies ? `<span style="color:var(--color-warn-text);">🟠 VIES: ${escapeHtml(vies)}</span>` : ''}
      ${kursus ? `<span style="color:var(--color-text-secondary);">🟣 Kursus: ${escapeHtml(kursus)}</span>` : ''}
    </div>
  `;
}

function bindMasterCalendarEvents(
  container,
  store,
  cal,
  presets,
  allRangeDates,
  statusTrack,
  pendingViggoDates,
  viggoTrack
) {
  container.querySelector('#cal-only-user-switch')?.addEventListener('change', (e) => {
    flushAllPendingSaves();
    store.setDemoUser(/** @type {HTMLSelectElement} */ (e.target).value);
  });
  container.querySelector('#cal-only-signout')?.addEventListener('click', () => {
    flushAllPendingSaves();
    store.signOutUser();
  });

  // Top-right `⋯` menu
  const topMoreBtn = container.querySelector('#btn-mcal-more-trigger');
  const topMoreDrop = container.querySelector('#mcal-top-more-dropdown');
  topMoreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    topMoreDrop?.classList.toggle('hidden');
  });

  container.querySelector('#btn-mcal-trigger-csv-imp')?.addEventListener('click', () => {
    topMoreDrop?.classList.add('hidden');
    /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-mcal-csv'))?.click();
  });

  // Visningsskift via ensrettede `.subtabs`
  container.querySelectorAll('.mcal-view-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      calUiState.subView = /** @type {HTMLElement} */ (btn).dataset.sv || 'matrix';
      renderMasterCalendarView(container, store);
    });
  });

  // Bladr frem og tilbage med pilene + kompakte semesterknapper (E26, F27) + 1/3/6/12 mdr
  container.querySelector('#btn-mcal-step-prev')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const shifted = shiftCalendarDateRangeBySpan(calUiState.startDate, calUiState.endDate, -1);
    calUiState.presetId = 'custom';
    calUiState.startDate = shifted.startDate;
    calUiState.endDate = shifted.endDate;
    renderMasterCalendarView(container, store);
  });

  container.querySelector('#btn-mcal-step-next')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const shifted = shiftCalendarDateRangeBySpan(calUiState.startDate, calUiState.endDate, 1);
    calUiState.presetId = 'custom';
    calUiState.startDate = shifted.startDate;
    calUiState.endDate = shifted.endDate;
    renderMasterCalendarView(container, store);
  });

  container.querySelectorAll('.mcal-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const p = presets.find((x) => x.id === /** @type {HTMLElement} */ (btn).dataset.pid);
      if (!p) return;
      calUiState.presetId = p.id;
      calUiState.startDate = p.start;
      calUiState.endDate = p.end;
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('.btn-mcal-span').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      calUiState.editorialMode = false;
      const mCnt = Number(/** @type {HTMLElement} */ (btn).dataset.mspan || 6);
      const next = applyCalendarMonthSpan(calUiState.startDate, mCnt);
      calUiState.presetId = 'custom';
      calUiState.startDate = next.startDate;
      calUiState.endDate = next.endDate;
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelector('#btn-mcal-editorial')?.addEventListener('click', () => {
    flushAllPendingSaves();
    calUiState.editorialMode = !calUiState.editorialMode;
    if (!calUiState.editorialMode) calUiState.filters.onlyViggoPending = false;
    renderMasterCalendarView(container, store);
  });

  container.querySelector('#btn-ed-only-missing-viggo')?.addEventListener('click', () => {
    calUiState.filters.onlyViggoPending = !calUiState.filters.onlyViggoPending;
    renderMasterCalendarView(container, store);
  });

  container.querySelectorAll('.btn-ed-toggle-viggo-span').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bEl = /** @type {HTMLElement} */ (btn);
      const dates = (bEl.dataset.dates || '').split(',').filter(Boolean);
      const tr = /** @type {'vih' | 'vies'} */ (bEl.dataset.track || 'vih');
      const targetSync = bEl.dataset.synced !== '1';
      const itemId = bEl.dataset.itemId || null;
      await store.batchMasterCalendarViggo(dates, tr, targetSync, itemId);
      showToast(targetSync ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  container.querySelectorAll('.btn-ed-create-and-viggo').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bEl = /** @type {HTMLElement} */ (btn);
      const sIso = bEl.dataset.start || '';
      const eIso = bEl.dataset.end || sIso;
      if (!sIso) return;
      await store.updateMasterCalendarVihDetail({
        startIso: sIso,
        endIso: eIso,
        title: bEl.dataset.title || 'Forløb',
        category: bEl.dataset.cat || 'rejse_tema',
        status: 'confirmed'
      });
      const dates = enumerateIsoDates(sIso, eIso, 60);
      await store.batchMasterCalendarViggo(dates, 'vih', true);
      showToast('🔵 Markeret som lagt i Viggo');
    });
  });

  const sInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#mcal-start-inp'));
  const eInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#mcal-end-inp'));
  const onDateRangeChange = () => {
    flushAllPendingSaves();
    const s = sInp?.value || calUiState.startDate;
    let e = eInp?.value || calUiState.endDate;
    if (e < s) e = s;
    const matched = presets.find((p) => p.start === s && p.end === e);
    calUiState.presetId = matched ? matched.id : 'custom';
    calUiState.startDate = s;
    calUiState.endDate = e;
    renderMasterCalendarView(container, store);
  };
  sInp?.addEventListener('change', onDateRangeChange);
  eInp?.addEventListener('change', onDateRangeChange);

  // Matrix spor-vælger & filtrerbare prik-toggles
  container.querySelectorAll('.mcal-mtrack-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      calUiState.matrixTrack = /** @type {HTMLElement} */ (btn).dataset.tr || 'vih';
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('[data-toggle-dots]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = /** @type {HTMLElement} */ (btn).dataset.toggleDots;
      if (kind === 'vies') {
        calUiState.showViesDots = !calUiState.showViesDots;
        idbStorage.savePrefs({ calShowViesDots: calUiState.showViesDots });
      } else if (kind === 'kursus') {
        calUiState.showKursusDots = !calUiState.showKursusDots;
        idbStorage.savePrefs({ calShowKursusDots: calUiState.showKursusDots });
      } else if (kind === 'vih') {
        calUiState.showVihDots = !calUiState.showVihDots;
        idbStorage.savePrefs({ calShowVihDots: calUiState.showVihDots });
      } else if (kind === 'coord') {
        calUiState.showCoordDots = !calUiState.showCoordDots;
        idbStorage.savePrefs({ calShowCoordDots: calUiState.showCoordDots });
      }
      renderMasterCalendarView(container, store);
    });
  });

  // === MULTI-TOGGLE FILTER: 'Alle' tænder alt; hvert stadie og hver kategori kan toggles til/fra enkeltvis! ===
  container.querySelectorAll('[data-filter-all]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      calUiState.filters = resetAllCalendarFiltersOn(calUiState.filters);
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('[data-toggle-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const rawStage = /** @type {HTMLElement} */ (btn).dataset.toggleStage || 'planned_all';
      if (rawStage === 'planned_all') {
        const cur = new Set(calUiState.filters.enabledStages);
        const isOn = cur.has('planned') || cur.has('confirmed');
        if (isOn) {
          cur.delete('planned');
          cur.delete('confirmed');
        } else {
          cur.add('planned');
          cur.add('confirmed');
        }
        calUiState.filters.enabledStages = ALL_STAGE_IDS.filter((id) => cur.has(id));
      } else {
        calUiState.filters.enabledStages = /** @type {Array<'proposal' | 'planned' | 'confirmed'>} */ (
          toggleIdInFilterList(calUiState.filters.enabledStages, 'proposal', ALL_STAGE_IDS)
        );
      }
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('[data-toggle-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const catId = /** @type {HTMLElement} */ (btn).dataset.toggleCat || '';
      if (!catId) return;
      calUiState.filters.enabledCategories = toggleIdInFilterList(
        calUiState.filters.enabledCategories,
        catId,
        ALL_CATEGORY_IDS
      );
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('[data-toggle-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const focusKind = /** @type {HTMLElement} */ (btn).dataset.toggleFocus;
      if (focusKind === 'overlaps') {
        calUiState.filters.onlyOverlaps = !calUiState.filters.onlyOverlaps;
      } else if (focusKind === 'unlinked') {
        calUiState.filters.onlyUnlinked = !calUiState.filters.onlyUnlinked;
      } else if (focusKind === 'active_days') {
        calUiState.filters.onlyActiveDays = !calUiState.filters.onlyActiveDays;
      }
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelector('#btn-mcal-filter-viggo')?.addEventListener('click', () => {
    topMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    calUiState.filters.onlyViggoPending = !calUiState.filters.onlyViggoPending;
    if (calUiState.filters.onlyViggoPending) {
      calUiState.subView = 'matrix';
      calUiState.editorialMode = true;
    }
    renderMasterCalendarView(container, store);
  });

  container.querySelector('#btn-mcal-confirm-all-planned')?.addEventListener('click', async () => {
    topMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const trLbl = CALENDAR_TRACKS[statusTrack]?.label || '🔵 VIH';
    const ok = confirm(
      `Vil du fastlægge alle 📅 Planlagte begivenheder på ${trLbl} i perioden ${formatDanishDate(calUiState.startDate)} – ${formatDanishDate(calUiState.endDate)}?\n\n(💡 Forslag røres ikke — kun 📅 Planlagte løftes til ✅ Fastlagt).`
    );
    if (!ok) return;
    const cnt = await store.batchConfirmPlannedInRange(allRangeDates, statusTrack);
    showToast(`✅ Fastlagde ${cnt} planlagte kalenderdage på ${trLbl}!`);
  });

  let mcalSearchTimer = null;
  container.querySelector('#mcal-search-inp')?.addEventListener('input', (e) => {
    const target = /** @type {HTMLInputElement} */ (e.target);
    const selStart = target.selectionStart ?? target.value.length;
    const selEnd = target.selectionEnd ?? selStart;
    calUiState.searchQuery = target.value;
    clearTimeout(mcalSearchTimer);
    mcalSearchTimer = setTimeout(() => {
      renderMasterCalendarView(container, store);
      const inp = /** @type {HTMLInputElement | null} */ (container.querySelector('#mcal-search-inp'));
      if (inp) {
        inp.focus();
        const maxPos = inp.value.length;
        inp.setSelectionRange(Math.min(selStart, maxPos), Math.min(selEnd, maxPos));
      }
    }, 150);
  });

  // 1-klik Fuldskærm-toggle ikon i øverste højre hjørne
  container.querySelector('#btn-mcal-solo')?.addEventListener('click', () => {
    flushAllPendingSaves();
    calUiState.soloFullscreen = !calUiState.soloFullscreen;
    if (!calUiState.soloFullscreen && (window.location.hash || '').startsWith('#/kalender-solo')) {
      history.replaceState(null, '', '#/calendar');
    }
    document
      .querySelector('.app-shell')
      ?.classList.toggle('is-calendar-solo', isCalendarSoloModeActive(store));
    renderMasterCalendarView(container, store);
  });

  // 1-klik i Sheets-rækken: Ryk stadie frem (💡 Forslag -> 📅 Planlagt -> ✅ Fastlagt)
  container.querySelectorAll('.btn-mcal-cycle-st').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const bEl = /** @type {HTMLElement} */ (btn);
      const iso = bEl.dataset.iso || '';
      const tr = /** @type {'vih' | 'vies' | 'kursus'} */ (bEl.dataset.track || 'vih');
      const curItem = store.getMasterCalendar().days?.[iso]?.[tr];
      if (!curItem) return;
      const nextSt = nextCalendarStatus(curItem.status, curItem.title);
      if (tr === 'vih') {
        await store.updateMasterCalendarVihDetail({
          startIso: iso,
          endIso: iso,
          title: curItem.title,
          category: curItem.category || 'faellesskab',
          weekendType: curItem.weekendType || '',
          status: nextSt,
          audience: curItem.audience || 'all',
          time: curItem.time || '',
          notes: curItem.notes || ''
        });
      } else {
        await store.updateMasterCalendarOtherTrackSpan({
          track: tr,
          startIso: iso,
          endIso: iso,
          title: curItem.title,
          status: nextSt,
          time: curItem.time || '',
          notes: curItem.notes || ''
        });
      }
      showToast(`${CALENDAR_STATUS_META[nextSt].label}: "${curItem.title}"`);
    });
  });

  container.querySelectorAll('.btn-inline-approve-prop').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const bEl = /** @type {HTMLElement} */ (btn);
      const pid = bEl.dataset.id;
      const iso = bEl.dataset.iso;
      const st = bEl.dataset.st || 'planned';
      await store.placeMasterCalendarProposalOnDates(pid, iso, iso, st);
      showToast(
        st === 'confirmed'
          ? `✅ Forslag fastlagt på ${formatDanishDate(iso)}!`
          : `📅 Forslag lagt i arbejdsplanen på ${formatDanishDate(iso)}`
      );
    });
  });

  // Forslagsbakke toggle
  container.querySelector('#btn-mcal-proposals')?.addEventListener('click', () => {
    flushAllPendingSaves();
    calUiState.showProposalsDrawer = !calUiState.showProposalsDrawer;
    renderMasterCalendarView(container, store);
  });
  container.querySelector('#btn-close-prop-drawer')?.addEventListener('click', () => {
    calUiState.showProposalsDrawer = false;
    renderMasterCalendarView(container, store);
  });

  // CSV Import, Eksport, Print & Batch Viggo
  container.querySelector('#inp-mcal-csv')?.addEventListener('change', async (e) => {
    const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
    if (!file) return;
    const count = await store.importMasterCalendarCsv(await file.text());
    showToast(
      count > 0
        ? `📥 Importerede/opdaterede ${count} kalenderdage fra CSV!`
        : 'Ingen gyldige YYYY-MM-DD rækker fundet i CSV-filen.'
    );
  });

  container.querySelector('#btn-mcal-export-csv')?.addEventListener('click', () => {
    topMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const csvTxt = exportOversigtCsvText(store.getMasterCalendar(), calUiState.startDate, calUiState.endDate);
    const blob = new Blob(['\uFEFF' + csvTxt], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Kalender_VIH_VIES_KURSUS_${calUiState.startDate}_${calUiState.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('📤 Eksporterede kalender som CSV');
  });

  container.querySelector('#btn-mcal-print')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openMasterCalendarPrintWindow(store.getMasterCalendar(), calUiState, store.state.semesters);
  });

  container.querySelector('#btn-mcal-viggo-batch')?.addEventListener('click', async () => {
    topMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const cnt = await store.batchMasterCalendarViggo(pendingViggoDates, viggoTrack, true);
    showToast(`🔵 Markerede ${cnt} fastlagte dage som lagt i Viggo!`);
  });

  // === SHEETS HURTIG-TASTNING (med scoped flusher-nøgle) ===
  const dirtyCells = new Map();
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
  registerPendingFlush(() => {
    flushDirtyCells(false);
  }, 'mcal::sheets_cells');

  container.querySelectorAll('.mcal-cell-inp').forEach((el) => {
    const inp = /** @type {HTMLInputElement} */ (el);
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
        const allRows = [...container.querySelectorAll('tr.mcal-day-row')];
        const idx = allRows.indexOf(curTr);
        const targetRow = allRows[idx + (e.shiftKey ? -1 : 1)];
        const nextInp = /** @type {HTMLInputElement | null} */ (
          targetRow?.querySelector(`.mcal-cell-inp[data-field="${field}"]`)
        );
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
        const nextIso = /** @type {HTMLElement | undefined} */ (allRows[idx + 1])?.dataset.iso;
        if (nextIso) {
          dirtyCells.set(`${nextIso}::${field}`, valToCopy);
          await flushDirtyCells(true);
          setTimeout(() => {
            const refocused = /** @type {HTMLInputElement | null} */ (
              container.querySelector(`.mcal-cell-inp[data-iso="${nextIso}"][data-field="${field}"]`)
            );
            refocused?.focus();
          }, 30);
        }
      }
    });
  });

  container.querySelectorAll('.mcal-filldown-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      const bEl = /** @type {HTMLElement} */ (btn);
      const iso = bEl.dataset.iso || '';
      const field = bEl.dataset.field || 'vih';
      const curVal =
        /** @type {HTMLInputElement | null} */ (
          container.querySelector(`.mcal-cell-inp[data-iso="${iso}"][data-field="${field}"]`)
        )?.value || '';
      if (!curVal.trim()) return;
      const allRows = [...container.querySelectorAll('tr.mcal-day-row')];
      const idx = allRows.findIndex((r) => /** @type {HTMLElement} */ (r).dataset.iso === iso);
      const nextIso = /** @type {HTMLElement | undefined} */ (allRows[idx + 1])?.dataset.iso;
      if (!nextIso) return;
      if (field === 'vih') {
        const srcVih = store.getMasterCalendar().days?.[iso]?.vih;
        await store.updateMasterCalendarVihDetail({
          startIso: nextIso,
          endIso: nextIso,
          title: curVal,
          category: srcVih?.category || 'faellesskab',
          weekendType: srcVih?.weekendType || '',
          status: normalizeCalendarStatus(srcVih?.status, curVal),
          audience: srcVih?.audience || 'all'
        });
      } else {
        await store.upsertMasterCalendarCell(nextIso, field, curVal, false);
      }
      showToast(`↧ Kopierede "${curVal}" til ${formatDanishDate(nextIso)}`);
    });
  });

  container.querySelectorAll('.btn-mcal-viggo').forEach((vBtn) => {
    vBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      const bEl = /** @type {HTMLElement} */ (vBtn);
      const synced = await store.toggleMasterCalendarViggo(bEl.dataset.iso, bEl.dataset.track);
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  container.querySelectorAll('.btn-mcal-jump-wk').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const bEl = /** @type {HTMLElement} */ (btn);
      const semId = bEl.dataset.sem;
      if (semId && store.currentSemesterId !== semId) {
        store.setCurrentSemester(semId);
      }
      calUiState.detailModal = null;
      calUiState.soloFullscreen = false;
      document.querySelector('.app-shell')?.classList.remove('is-calendar-solo');
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: { view: 'overview', sub: 'weeks', focusWeekNum: Number(bEl.dataset.wk || 1) }
        })
      );
    });
  });

  container.querySelectorAll('.btn-mcal-jump-sw').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const bEl = /** @type {HTMLElement} */ (btn);
      const semId = bEl.dataset.sem;
      if (semId && store.currentSemesterId !== semId) {
        store.setCurrentSemester(semId);
      }
      calUiState.detailModal = null;
      calUiState.soloFullscreen = false;
      document.querySelector('.app-shell')?.classList.remove('is-calendar-solo');
      selectSpecialWeekInView(bEl.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  container.querySelectorAll('.btn-mcal-open-detail').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushDirtyCells(false);
      const bEl = /** @type {HTMLElement} */ (btn);
      const iso = bEl.dataset.iso || '';
      const track = bEl.dataset.track || 'vih';
      calUiState.detailModal = {
        startIso: iso,
        endIso: iso,
        explicitRange: false,
        track,
        itemId: bEl.dataset.itemId || '',
        itemTitle: bEl.dataset.itemTitle || '',
        createNew: bEl.dataset.createNew === '1'
      };
      renderMasterCalendarView(container, store);
    });
  });

  bindSeasonMatrixInteractions(container, (startIso, endIso, wasRangeDrag, meta = {}) => {
    calUiState.detailModal = {
      startIso,
      endIso,
      explicitRange: wasRangeDrag,
      track: calUiState.matrixTrack || 'vih',
      itemId: meta.itemId || '',
      itemTitle: meta.itemTitle || '',
      createNew: Boolean(meta.createNew)
    };
    renderMasterCalendarView(container, store);
  });

  // === FORSLAGSBAKKE EVENTS ===
  container.querySelector('#mcal-add-prop-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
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

  container.querySelectorAll('.btn-del-mcal-prop').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const trash = await store.deleteMasterCalendarProposal(/** @type {HTMLElement} */ (btn).dataset.id);
      showUndoToast(
        '🗑 Forslag flyttet til papirkurven',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  container.querySelectorAll('.btn-toggle-place-prop').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = /** @type {HTMLElement} */ (btn).dataset.id;
      calUiState.placingProposalId = calUiState.placingProposalId === id ? null : id;
      renderMasterCalendarView(container, store);
    });
  });

  container.querySelectorAll('.mcal-place-box').forEach((box) => {
    const sDateInp = /** @type {HTMLInputElement | null} */ (box.querySelector('.mp-start-date'));
    const eDateInp = /** @type {HTMLInputElement | null} */ (box.querySelector('.mp-end-date'));
    const preview = box.querySelector('.mp-conflict-preview');
    const holMap = new Map((cal.holidays || []).map((h) => [h.date, h.name]));

    sDateInp?.addEventListener('change', () => {
      const iso = sDateInp.value;
      if (eDateInp && (!eDateInp.value || eDateInp.value < iso)) eDateInp.value = iso;
      if (preview && iso) {
        preview.innerHTML = renderDateConflictMiniHtml(iso, cal.days?.[iso] || {}, holMap.get(iso) || '');
      }
    });
  });

  container.querySelectorAll('.btn-commit-place-prop').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const bEl = /** @type {HTMLElement} */ (btn);
      const pid = bEl.dataset.id;
      const st = bEl.dataset.st || 'planned';
      const box = container.querySelector(`.mcal-place-box[data-id="${pid}"]`);
      const sIso = /** @type {HTMLInputElement | null} */ (box?.querySelector('.mp-start-date'))?.value;
      const eIso = /** @type {HTMLInputElement | null} */ (box?.querySelector('.mp-end-date'))?.value || sIso;
      if (!sIso) return;
      calUiState.placingProposalId = null;
      await store.placeMasterCalendarProposalOnDates(pid, sIso, eIso, st);
      showToast(
        st === 'confirmed'
          ? `✅ Placerede og fastlagde på ${formatDanishDate(sIso)}!`
          : `📅 Placerede i arbejdsplanen på ${formatDanishDate(sIso)}`
      );
    });
  });

  // === HURTIG-EDITOR MODAL EVENTS ===
  const detModal = /** @type {HTMLElement | null} */ (container.querySelector('#mcal-detail-modal'));
  if (calUiState.detailModal && detModal) {
    bindCalendarQuickModalEvents({
      detModal,
      store,
      onClose: () => {
        calUiState.detailModal = null;
        renderMasterCalendarView(container, store);
      },
      onSwitchTrack: (nextTrack, curStart, curEnd) => {
        const s = curStart || calUiState.detailModal.startIso;
        const e = curEnd || calUiState.detailModal.endIso || s;
        calUiState.detailModal = {
          startIso: s,
          endIso: e,
          explicitRange: false,
          track: nextTrack,
          itemId: '',
          itemTitle: '',
          createNew: false
        };
        renderMasterCalendarView(container, store);
      },
      onSwitchItem: ({ itemId = '', itemTitle = '', createNew = false }) => {
        const anchor = calUiState.detailModal.startIso;
        calUiState.detailModal = {
          ...calUiState.detailModal,
          startIso: anchor,
          endIso: anchor,
          explicitRange: false,
          itemId,
          itemTitle,
          createNew
        };
        renderMasterCalendarView(container, store);
      }
    });
  }
}
