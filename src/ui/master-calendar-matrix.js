/**
 * Fane 1 i Semester- & Årskalenderen: 🗓️ Kalender (Månedsoversigt 1 / 3 / 6 mdr.)
 * - Ren, kompakt oversigt uden link-emojis og uden Viggo-prikker (de bor i ☑️ Redaktion).
 * - Understøtter flere kalenderpunkter på samme dato (fx både et elevpunkt og et lærerpunkt).
 * - Spor-skifter (🔵 VIH · 🟠 VIES · 🟣 KURSUS) og filtrerbare prikker fra de andre afdelinger i topbaren.
 * - Klik på et punkt for at redigere netop dét punkt, klik på `+` for at tilføje endnu et punkt på datoen,
 *   eller træk hen over flere dage for flerdages-oprettelse.
 */

import { getCalendarTrackItems } from '../domain/calendar-day-items.js';
import { getIsoWeekNumber } from '../domain/calendar-engine.js';
import { matchesMatrixMultiFilter } from '../domain/calendar-filters.js';
import { CALENDAR_CATEGORIES, CALENDAR_TRACKS } from '../domain/calendar-meta.js';
import { createCalendarPlanBridgeIndex, resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import { CALENDAR_STATUS_META, normalizeCalendarStatus } from '../domain/calendar-status.js';
import { escapeHtml } from './utils.js';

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
/** @type {(() => void) | null} */
let activeMatrixMouseUpHandler = null;

function buildMonthsInRange(startDate, endDate) {
  const [sY, sM] = String(startDate || '2027-01-01')
    .split('-')
    .map(Number);
  const [eY, eM] = String(endDate || '2027-06-30')
    .split('-')
    .map(Number);
  const months = [];
  let curY = sY;
  let curM = sM;
  while ((curY < eY || (curY === eY && curM <= eM)) && months.length < 14) {
    months.push({ year: curY, month: curM });
    curM += 1;
    if (curM > 12) {
      curM = 1;
      curY += 1;
    }
  }
  return months;
}

function buildOverlayDotsHtml(dObj, primaryTrack, uiState) {
  const dots = [];
  const tips = [];

  const vihTxt = getCalendarTrackItems(dObj, 'vih')
    .map((i) => i.title)
    .join(' + ');
  const viesTxt = getCalendarTrackItems(dObj, 'vies')
    .map((i) => i.title)
    .join(' + ');
  const kursusTxt = getCalendarTrackItems(dObj, 'kursus')
    .map((i) => i.title)
    .join(' + ');
  const coordTxt = String(dObj?.coordNote || '').trim();

  if (primaryTrack !== 'vih' && uiState.showVihDots !== false && vihTxt) {
    dots.push('<span class="mm-campus-dot is-vih" aria-hidden="true"></span>');
    tips.push(`🔵 VIH: ${vihTxt}`);
  }
  if (primaryTrack !== 'vies' && uiState.showViesDots && viesTxt) {
    dots.push('<span class="mm-campus-dot is-vies" aria-hidden="true"></span>');
    tips.push(`🟠 VIES: ${viesTxt}`);
  }
  if (primaryTrack !== 'kursus' && uiState.showKursusDots && kursusTxt) {
    dots.push('<span class="mm-campus-dot is-kursus" aria-hidden="true"></span>');
    tips.push(`🟣 Kursus: ${kursusTxt}`);
  }
  if (uiState.showCoordDots && coordTxt) {
    dots.push('<span class="mm-coord-ico" aria-hidden="true">⚠️</span>');
    tips.push(`⚠️ Aftale/koordinering: ${coordTxt}`);
  }

  return {
    html:
      dots.length > 0
        ? `<span class="mm-overlay-dots" title="${escapeHtml(tips.join(' · '))}">${dots.join('')}</span>`
        : '',
    tooltipExtra: tips.join(' · ')
  };
}

function renderMatrixOverlayTogglesHtml(primaryMatrixTrack, uiState) {
  return `
    <div class="mcal-dot-toggles" role="group" aria-label="Vis eller skjul prikker fra andre afdelinger">
      <span class="mdt-lbl">Prikker:</span>
      ${
        primaryMatrixTrack !== 'vih'
          ? `
        <button type="button" class="mdt-pill ${uiState.showVihDots ? 'is-on' : 'is-off'}" data-toggle-dots="vih" title="Slå blå VIH-prikker til eller fra">
          <span class="mm-campus-dot is-vih"></span> VIH
        </button>
      `
          : ''
      }
      ${
        primaryMatrixTrack !== 'vies'
          ? `
        <button type="button" class="mdt-pill ${uiState.showViesDots ? 'is-on' : 'is-off'}" data-toggle-dots="vies" title="Slå orange VIES-prikker til eller fra">
          <span class="mm-campus-dot is-vies"></span> VIES
        </button>
      `
          : ''
      }
      ${
        primaryMatrixTrack !== 'kursus'
          ? `
        <button type="button" class="mdt-pill ${uiState.showKursusDots ? 'is-on' : 'is-off'}" data-toggle-dots="kursus" title="Slå lilla Kursus-prikker til eller fra">
          <span class="mm-campus-dot is-kursus"></span> Kursus
        </button>
      `
          : ''
      }
      <button type="button" class="mdt-pill ${uiState.showCoordDots ? 'is-on' : 'is-off'}" data-toggle-dots="coord" title="Slå ⚠️ koordineringsnoter til eller fra">
        ⚠️ Aftaler
      </button>
    </div>
  `;
}

function renderSingleMatrixPillHtml(effItem, normStatus, track) {
  const cat =
    track === 'vih' ? CALENDAR_CATEGORIES[effItem.category] || CALENDAR_CATEGORIES.faellesskab : null;
  const pillStyle = normStatus !== 'proposal' && cat ? `background:${cat.bg};color:${cat.fg};` : '';
  const statusPrefix = !effItem._mirroredFromPlan && normStatus === 'proposal' ? '💡 ' : '';
  const itemAttrs = !effItem._mirroredFromPlan
    ? `data-matrix-item-id="${escapeHtml(effItem.id || '')}" data-matrix-item-title="${escapeHtml(effItem.title)}"`
    : '';

  return `<span class="mm-txt is-st-${normStatus} ${effItem._mirroredFromPlan ? 'is-mirrored-plan' : ''}" ${itemAttrs} style="${pillStyle}">${statusPrefix}${escapeHtml(effItem.title)}</span>`;
}

function renderMatrixDayRowHtml(iso, d, dow, dObj, hol, track, uiState, proposalsOnDate, semestersMap) {
  const isWknd = dow === 0 || dow === 6;
  const rawItems = getCalendarTrackItems(dObj, track);
  const planConn = track === 'vih' ? resolveIsoPlanConnection(semestersMap, iso, rawItems[0] || null) : null;

  const candidateItems =
    rawItems.length > 0
      ? rawItems
      : planConn?.hasPlanLink
        ? [
            {
              title: `${planConn.badgeIcon} ${planConn.label}`.trim(),
              category: planConn.categoryId || 'rejse_tema',
              status: 'confirmed',
              audience: 'all',
              _mirroredFromPlan: true
            }
          ]
        : [];

  const visibleEntries = [];
  for (const effItem of candidateItems) {
    const normStatus = normalizeCalendarStatus(effItem.status, effItem.title);
    const passes = matchesMatrixMultiFilter({
      dObj,
      hol,
      track,
      effectiveItem: effItem,
      normStatus,
      planConn,
      filterState: uiState.filters,
      searchQuery: uiState.searchQuery
    });
    if (passes) {
      visibleEntries.push({ effItem, normStatus });
    }
  }

  const overlays = buildOverlayDotsHtml(dObj, track, uiState);
  const hasVisible = visibleEntries.length > 0;
  const primaryStatus = hasVisible ? visibleEntries[0].normStatus : 'confirmed';
  const showDraftProposalHint =
    !hasVisible && proposalsOnDate.length > 0 && uiState.filters?.enabledStages?.includes('proposal');

  const tipParts = [];
  for (const { effItem, normStatus } of visibleEntries) {
    const stMeta = CALENDAR_STATUS_META[normStatus];
    const audSuffix = effItem.audience === 'staff' ? ' [Kun lærere]' : '';
    const timeSuffix = effItem.time ? ` (${effItem.time})` : '';
    tipParts.push(
      effItem._mirroredFromPlan
        ? `Fra indholdsplanen: ${effItem.title}`
        : `${stMeta.label}: ${effItem.title}${timeSuffix}${audSuffix}`
    );
  }
  if (hol) tipParts.push(`🎉 ${hol}`);
  if (proposalsOnDate.length > 0) {
    tipParts.push(`💡 I forslagsbakken: ${proposalsOnDate.map((p) => p.title).join(', ')}`);
  }
  if (overlays.tooltipExtra) tipParts.push(overlays.tooltipExtra);

  const centerHtml = hasVisible
    ? visibleEntries.length === 1
      ? renderSingleMatrixPillHtml(visibleEntries[0].effItem, visibleEntries[0].normStatus, track)
      : `<div class="mm-events-stack">${visibleEntries.map((ve) => renderSingleMatrixPillHtml(ve.effItem, ve.normStatus, track)).join('')}</div>`
    : showDraftProposalHint
      ? `<span class="mm-txt"><span class="mm-prop-hint">💡 ${escapeHtml(proposalsOnDate[0].title)}</span></span>`
      : hol
        ? `<span class="mm-txt"><em class="mm-hol">🎉 ${escapeHtml(hol)}</em></span>`
        : '<span class="mm-txt"><span class="mm-add-plus" aria-hidden="true">+</span></span>';

  return `
    <div class="mm-day-row ${isWknd ? 'is-wknd' : ''} ${dow === 1 ? 'is-mon' : ''} ${hol ? 'is-hol' : ''} ${hasVisible ? `has-event is-st-${primaryStatus}` : 'is-empty-day'} ${visibleEntries.length > 1 ? 'has-multi-events' : ''}"
         data-matrix-iso="${iso}"
         title="${escapeHtml(tipParts.join(' · ') || 'Klik eller træk over flere dage for at tilføje')}">
      <span class="mm-wd">${WD_SHORT[dow]}</span>
      <span class="mm-num">${d}</span>
      ${centerHtml}
      ${hasVisible ? `<button type="button" class="mm-add-extra-btn" data-matrix-add-iso="${iso}" title="Tilføj endnu et kalenderpunkt på denne dato">+</button>` : ''}
      ${overlays.html}
      ${dow === 1 ? `<span class="mm-wk">U${getIsoWeekNumber(iso)}</span>` : ''}
    </div>
  `;
}

/**
 * Renderer Kalenderens månedsoversigt (1, 3 eller 6 måneder side om side).
 */
export function renderSeasonMatrixHtml(cal, holidayMap, uiState, semestersMap = {}) {
  /** @type {'vih' | 'vies' | 'kursus'} */
  const track =
    uiState.matrixTrack === 'vies' || uiState.matrixTrack === 'kursus' ? uiState.matrixTrack : 'vih';
  const trackMeta = CALENDAR_TRACKS[track] || CALENDAR_TRACKS.vih;
  const months = buildMonthsInRange(uiState.startDate, uiState.endDate);
  const colCount = months.length > 6 ? 6 : Math.max(1, months.length);

  const bridgeIdx =
    track === 'vih'
      ? semestersMap?._isBridgeIndex
        ? semestersMap
        : createCalendarPlanBridgeIndex(semestersMap)
      : semestersMap;
  const proposalsByDate = new Map();
  for (const p of cal.proposals || []) {
    if (p.suggestedDate) {
      const list = proposalsByDate.get(p.suggestedDate) || [];
      list.push(p);
      proposalsByDate.set(p.suggestedDate, list);
    }
  }

  return `
    <div class="card mcal-matrix-card">
      <div class="mcal-matrix-headbar">
        <div class="mcal-mh-left">
          <div class="seg-group">
            ${Object.values(CALENDAR_TRACKS)
              .map(
                (tr) => `
              <button type="button" class="seg-btn mcal-mtrack-btn ${track === tr.id ? 'active' : ''}" data-tr="${tr.id}">
                ${escapeHtml(tr.label)}
              </button>
            `
              )
              .join('')}
          </div>
          <span class="small muted">Klik på en dag (eller <strong>+</strong> for flere punkter samme dag) — eller træk over flere dage.</span>
        </div>

        ${renderMatrixOverlayTogglesHtml(track, uiState)}
      </div>

      <div class="mcal-matrix-grid" style="grid-template-columns: repeat(${colCount}, minmax(182px, 1fr));">
        ${months
          .map(({ year, month }) => {
            const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
            const dayRows = [];
            for (let d = 1; d <= daysInMonth; d++) {
              const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
              const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
              const hol = holidayMap.get(iso) || '';
              const dObj = cal.days?.[iso] || {};
              const propsOnDate = track === 'vih' ? proposalsByDate.get(iso) || [] : [];
              dayRows.push(
                renderMatrixDayRowHtml(iso, d, dow, dObj, hol, track, uiState, propsOnDate, bridgeIdx)
              );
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
          })
          .join('')}
      </div>
    </div>
  `;
}

/**
 * Binder klik, `+`-ekstrapunkt og klik-og-træk datovalg i Kalenderen.
 * @param {HTMLElement} container
 * @param {(startIso: string, endIso: string, wasRangeDrag: boolean, meta?: { itemId?: string, itemTitle?: string, createNew?: boolean }) => void} onSelectDateSpan
 */
export function bindSeasonMatrixInteractions(container, onSelectDateSpan) {
  const rows = [...container.querySelectorAll('[data-matrix-iso]')];
  if (rows.length === 0) return;

  container.querySelectorAll('[data-matrix-add-iso]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const iso = /** @type {HTMLElement} */ (btn).dataset.matrixAddIso || '';
      if (iso) {
        onSelectDateSpan(iso, iso, false, { createNew: true });
      }
    });
  });

  let dragAnchorIso = null;
  let dragCurrentIso = null;
  let didDragMove = false;
  let clickedItemId = '';
  let clickedItemTitle = '';

  const updateDragHighlight = () => {
    if (!dragAnchorIso || !dragCurrentIso) return;
    const minIso = dragAnchorIso <= dragCurrentIso ? dragAnchorIso : dragCurrentIso;
    const maxIso = dragAnchorIso <= dragCurrentIso ? dragCurrentIso : dragAnchorIso;
    for (const r of rows) {
      const rIso = /** @type {HTMLElement} */ (r).dataset.matrixIso || '';
      r.classList.toggle('is-drag-selecting', rIso >= minIso && rIso <= maxIso);
    }
  };

  const finishDrag = () => {
    if (!dragAnchorIso) return;
    const a = dragAnchorIso;
    const b = dragCurrentIso || dragAnchorIso;
    const wasRange = didDragMove && a !== b;
    const targetId = wasRange ? '' : clickedItemId;
    const targetTitle = wasRange ? '' : clickedItemTitle;
    dragAnchorIso = null;
    dragCurrentIso = null;
    didDragMove = false;
    clickedItemId = '';
    clickedItemTitle = '';
    for (const r of rows) r.classList.remove('is-drag-selecting');

    const startIso = a <= b ? a : b;
    const endIso = a <= b ? b : a;
    onSelectDateSpan(startIso, endIso, wasRange, {
      itemId: targetId,
      itemTitle: targetTitle,
      createNew: false
    });
  };

  for (const el of rows) {
    const row = /** @type {HTMLElement} */ (el);
    row.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (/** @type {HTMLElement} */ (e.target).closest('[data-matrix-add-iso]')) return;
      e.preventDefault();
      const pillEl = /** @type {HTMLElement | null} */ (
        /** @type {HTMLElement} */ (e.target).closest('[data-matrix-item-title]')
      );
      clickedItemId = pillEl?.dataset.matrixItemId || '';
      clickedItemTitle = pillEl?.dataset.matrixItemTitle || '';
      dragAnchorIso = row.dataset.matrixIso || null;
      dragCurrentIso = dragAnchorIso;
      didDragMove = false;
      updateDragHighlight();
    });

    row.addEventListener('mouseenter', () => {
      if (!dragAnchorIso) return;
      const hoveredIso = row.dataset.matrixIso || null;
      if (hoveredIso && hoveredIso !== dragCurrentIso) {
        dragCurrentIso = hoveredIso;
        didDragMove = true;
        updateDragHighlight();
      }
    });
  }

  if (activeMatrixMouseUpHandler) {
    window.removeEventListener('mouseup', activeMatrixMouseUpHandler);
  }
  activeMatrixMouseUpHandler = () => {
    if (dragAnchorIso) finishDrag();
  };
  window.addEventListener('mouseup', activeMatrixMouseUpHandler);
}
