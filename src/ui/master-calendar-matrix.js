/**
 * Fane 1 i Semester- & Årskalenderen: 🗓️ Halvårskalender
 * - Viser valgte måneder side om side (3 mdr. for Sommer Jun–Aug, 5–6 mdr. for semester, 2×6 mdr. for helt skoleår).
 * - Spor-skifter (🔵 VIH · 🟠 VIES · 🟣 KURSUS) og filtrerbare prikker fra de andre afdelinger ligger roligt i kortets topbar.
 * - Bruger det fælles multi-toggle filtersystem (`matchesMatrixMultiFilter`) for stadier og kategorier.
 * - Klik på en enkelt dag ELLER træk hen over flere dage (drag-to-select) for lynhurtig redigering.
 */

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

function getViggoMiniState(trackItem, normStatus, isoDate) {
  if (!trackItem || trackItem._cleared || !(trackItem.title || '').trim()) {
    return null;
  }
  const isSynced = Boolean(trackItem.viggo?.synced);
  if (normStatus !== 'confirmed' && !isSynced) return null;
  if (!isSynced) return 'pending';
  const curSig = `${isoDate}|${(trackItem.title || '').trim()}|${trackItem.time || ''}`;
  if (trackItem.viggo?.sig && trackItem.viggo.sig !== curSig) return 'changed';
  return 'synced';
}

function buildOverlayDotsHtml(dObj, primaryTrack, uiState) {
  const dots = [];
  const tips = [];

  const vihTxt = !dObj?.vih?._cleared ? String(dObj?.vih?.title || '').trim() : '';
  const viesTxt = !dObj?.vies?._cleared ? String(dObj?.vies?.title || '').trim() : '';
  const kursusTxt = !dObj?.kursus?._cleared ? String(dObj?.kursus?.title || '').trim() : '';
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

function renderMatrixDayRowHtml(iso, d, dow, dObj, hol, track, uiState, proposalsOnDate, semestersMap) {
  const isWknd = dow === 0 || dow === 6;
  const rawItem = !dObj?.[track]?._cleared ? dObj?.[track] : null;
  const hasExplicitCalItem = Boolean(rawItem && (rawItem.title || '').trim());
  const planConn = track === 'vih' ? resolveIsoPlanConnection(semestersMap, iso, rawItem) : null;

  const effectiveItem = hasExplicitCalItem
    ? rawItem
    : planConn?.hasPlanLink
      ? {
          title: `${planConn.badgeIcon} ${planConn.label}`.trim(),
          category: planConn.categoryId || 'rejse_tema',
          status: 'confirmed',
          audience: 'all',
          _mirroredFromPlan: true
        }
      : null;

  const normStatus = effectiveItem
    ? normalizeCalendarStatus(effectiveItem.status, effectiveItem.title)
    : 'confirmed';
  const showItem = matchesMatrixMultiFilter({
    dObj,
    hol,
    track,
    effectiveItem,
    normStatus,
    planConn,
    filterState: uiState.filters,
    searchQuery: uiState.searchQuery
  });
  const shownTitle = showItem ? effectiveItem.title : '';
  const cat =
    track === 'vih' && showItem
      ? CALENDAR_CATEGORIES[effectiveItem.category] || CALENDAR_CATEGORIES.faellesskab
      : null;
  const stMeta = CALENDAR_STATUS_META[normStatus];
  const vState =
    track !== 'kursus' && showItem && hasExplicitCalItem ? getViggoMiniState(rawItem, normStatus, iso) : null;
  const overlays = buildOverlayDotsHtml(dObj, track, uiState);

  const statusPillStyle = shownTitle
    ? normStatus === 'confirmed' && cat
      ? `background:${cat.bg};color:${cat.fg};`
      : normStatus === 'planned' && cat
        ? `background:${cat.bg};color:${cat.fg};border-left:3px solid ${cat.color};`
        : ''
    : '';

  const statusPrefix =
    shownTitle && !effectiveItem?._mirroredFromPlan
      ? normStatus === 'proposal'
        ? '💡 '
        : normStatus === 'planned'
          ? '📅 '
          : ''
      : '';

  const showDraftProposalHint =
    !shownTitle && proposalsOnDate.length > 0 && uiState.filters?.enabledStages?.includes('proposal');

  const tipParts = [];
  if (shownTitle) {
    tipParts.push(
      effectiveItem?._mirroredFromPlan
        ? `🔗 Fra Indholdsplanen: ${shownTitle}`
        : `${stMeta.label}: ${shownTitle}${rawItem?.time ? ` (${rawItem.time})` : ''}`
    );
  }
  if (planConn?.hasPlanLink && hasExplicitCalItem) {
    tipParts.push(`🔗 Koblet i Indholdsplanen: ${planConn.badgeIcon} ${planConn.label}`);
  } else if (planConn?.needsPlanLinkHint) {
    tipParts.push('🔸 Mangler skemakobling (klik for at koble til særforløb, dagstype eller tidsbrik)');
  }
  if (hol) tipParts.push(`🎉 ${hol}`);
  if (proposalsOnDate.length > 0)
    tipParts.push(`💡 I forslagsbakken: ${proposalsOnDate.map((p) => p.title).join(', ')}`);
  if (overlays.tooltipExtra) tipParts.push(overlays.tooltipExtra);

  const planBadgeHtml =
    track === 'vih' && showItem
      ? planConn?.hasPlanLink
        ? `<span class="mm-plan-badge is-linked" title="${escapeHtml(`Koblet i Indholdsplanen: ${planConn.badgeIcon} ${planConn.label}`)}">🔗</span>`
        : planConn?.needsPlanLinkHint
          ? '<span class="mm-plan-badge is-unlinked" title="Står i kalenderen, men påvirker endnu ikke ugeskema/fag — klik for at koble">🔸</span>'
          : ''
      : '';

  return `
    <div class="mm-day-row ${isWknd ? 'is-wknd' : ''} ${dow === 1 ? 'is-mon' : ''} ${hol ? 'is-hol' : ''} ${shownTitle ? `has-event is-st-${normStatus}` : 'is-empty-day'}"
         data-matrix-iso="${iso}"
         title="${escapeHtml(tipParts.join(' · ') || 'Klik eller træk over flere dage for at tilføje')}">
      <span class="mm-wd">${WD_SHORT[dow]}</span>
      <span class="mm-num">${d}</span>
      <span class="mm-txt ${shownTitle ? `is-st-${normStatus}` : ''} ${effectiveItem?._mirroredFromPlan ? 'is-mirrored-plan' : ''}" style="${statusPillStyle}">
        ${
          shownTitle
            ? `${statusPrefix}${escapeHtml(shownTitle)}`
            : showDraftProposalHint
              ? `<span class="mm-prop-hint">💡 ${escapeHtml(proposalsOnDate[0].title)}</span>`
              : hol
                ? `<em class="mm-hol">🎉 ${escapeHtml(hol)}</em>`
                : '<span class="mm-add-plus" aria-hidden="true">+</span>'
        }
      </span>
      ${planBadgeHtml}
      ${overlays.html}
      ${dow === 1 ? `<span class="mm-wk">U${getIsoWeekNumber(iso)}</span>` : ''}
      ${vState ? `<span class="mm-vdot is-${vState}" title="${vState === 'synced' ? '✓ Lagt i Viggo' : vState === 'changed' ? '⚠ Ændret efter Viggo' : '○ Mangler i Viggo'}"></span>` : ''}
    </div>
  `;
}

/**
 * Renderer Semester-Halvårskalenderen (eller 12-måneders skoleårsoversigt i 2×6 gitter).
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
          <span class="small muted">Klik på en dag — eller <strong>træk hen over flere dage</strong> — for at tilføje eller redigere.</span>
        </div>

        ${renderMatrixOverlayTogglesHtml(track, uiState)}
      </div>

      <div class="mcal-matrix-grid" style="grid-template-columns: repeat(${colCount}, minmax(198px, 1fr));">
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
 * Binder klik og klik-og-træk datovalg i Halvårskalenderen.
 * @param {HTMLElement} container
 * @param {(startIso: string, endIso: string, wasRangeDrag: boolean) => void} onSelectDateSpan
 */
export function bindSeasonMatrixInteractions(container, onSelectDateSpan) {
  const rows = [...container.querySelectorAll('[data-matrix-iso]')];
  if (rows.length === 0) return;

  let dragAnchorIso = null;
  let dragCurrentIso = null;
  let didDragMove = false;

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
    dragAnchorIso = null;
    dragCurrentIso = null;
    didDragMove = false;
    for (const r of rows) r.classList.remove('is-drag-selecting');

    const startIso = a <= b ? a : b;
    const endIso = a <= b ? b : a;
    onSelectDateSpan(startIso, endIso, wasRange);
  };

  for (const el of rows) {
    const row = /** @type {HTMLElement} */ (el);
    row.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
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
