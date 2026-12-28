/**
 * Redaktionelt Kalender-view (`src/ui/master-calendar-editorial.js`):
 * Fokus på 1-klik Viggo-tjekliste + direkte kobling til Indholdsplanen.
 * - Viser ALLE kalenderpunkter (inkl. når en dato har både et elevpunkt og et lærerpunkt).
 * - Samler sammenhængende flerdages-forløb pr. punkt på én overskuelig række.
 * - Klik direkte på Viggo-knappen for at vinge netop dét punkt af/på som en huskeliste.
 */

import { getCalendarTrackItems } from '../domain/calendar-day-items.js';
import { formatDanishDate, getIsoWeekNumber } from '../domain/calendar-engine.js';
import { matchesMatrixMultiFilter } from '../domain/calendar-filters.js';
import { CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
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
const WD_SHORT = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];

function formatSpanDateLabel(startIso, endIso) {
  const [sY, sM, sD] = startIso.split('-').map(Number);
  const sWd = WD_SHORT[new Date(Date.UTC(sY, sM - 1, sD)).getUTCDay()];
  const sDm = `${String(sD).padStart(2, '0')}/${String(sM).padStart(2, '0')}`;
  if (!endIso || endIso === startIso) {
    return `${sWd} ${sDm}`;
  }
  const [eY, eM, eD] = endIso.split('-').map(Number);
  const eWd = WD_SHORT[new Date(Date.UTC(eY, eM - 1, eD)).getUTCDay()];
  const eDm = `${String(eD).padStart(2, '0')}/${String(eM).padStart(2, '0')}`;
  return `${sWd} ${sDm} – ${eWd} ${eDm}`;
}

function checkDayViggoState(rawItem, iso) {
  if (!rawItem || rawItem._cleared || !(rawItem.title || '').trim()) return 'none';
  if (!rawItem.viggo?.synced) return 'pending';
  const curSig = `${iso}|${(rawItem.title || '').trim()}|${rawItem.time || ''}`;
  if (rawItem.viggo.sig && rawItem.viggo.sig !== curSig) return 'changed';
  return 'synced';
}

/**
 * Bygger sammenhængende begivenhedsrækker på det valgte spor i `allRangeDates` (inkl. flere punkter pr. dato).
 */
/**
 * @param {string[]} allRangeDates
 * @param {any} cal
 * @param {Map<string, string>} holidayMap
 * @param {any} uiState
 * @param {any} bridgeIdx
 * @param {'vih' | 'vies' | 'kursus'} [track='vih']
 */
function buildEditorialEventSpans(allRangeDates, cal, holidayMap, uiState, bridgeIdx, track = 'vih') {
  /** @type {Array<any>} */
  const groups = [];
  /** @type {Map<string, any>} */
  let prevDayOpenGroups = new Map();

  for (const iso of allRangeDates) {
    const dObj = cal.days?.[iso] || {};
    const hol = holidayMap.get(iso) || '';
    const rawItems = getCalendarTrackItems(dObj, track);
    const fallbackPlanConn =
      track === 'vih' ? resolveIsoPlanConnection(bridgeIdx, iso, rawItems[0] || null) : null;

    const candidates =
      rawItems.length > 0
        ? rawItems
        : fallbackPlanConn?.hasPlanLink
          ? [
              {
                title: `${fallbackPlanConn.badgeIcon} ${fallbackPlanConn.label}`.trim(),
                category: fallbackPlanConn.categoryId || 'rejse_tema',
                status: 'confirmed',
                audience: 'all',
                _mirroredFromPlan: true
              }
            ]
          : [];

    const viesList = getCalendarTrackItems(dObj, 'vies').map((x) => x.title);
    const kursusList = getCalendarTrackItems(dObj, 'kursus').map((x) => x.title);
    const coordTxt = String(dObj?.coordNote || '').trim();
    const [y, m] = iso.split('-').map(Number);

    /** @type {Map<string, any>} */
    const nextOpenGroups = new Map();

    for (const effectiveItem of candidates) {
      const isMirrored = Boolean(effectiveItem._mirroredFromPlan);
      const itemPlanConn =
        track === 'vih'
          ? isMirrored
            ? fallbackPlanConn
            : resolveIsoPlanConnection(bridgeIdx, iso, effectiveItem)
          : null;
      const normStatus = normalizeCalendarStatus(effectiveItem.status, effectiveItem.title);
      const passes = matchesMatrixMultiFilter({
        dObj,
        hol,
        track,
        effectiveItem,
        normStatus,
        planConn: itemPlanConn,
        filterState: uiState.filters,
        searchQuery: uiState.searchQuery
      });
      if (!passes) continue;

      const dayViggo = !isMirrored ? checkDayViggoState(effectiveItem, iso) : 'mirrored';
      if (uiState.filters?.onlyViggoPending) {
        if (normStatus === 'proposal' || dayViggo === 'synced' || dayViggo === 'none') continue;
      }

      const spanKey = `${isMirrored ? 'mir' : 'cal'}::${normStatus === 'proposal' ? 'prop' : 'plan'}::${effectiveItem.id || effectiveItem.title.trim()}`;
      const existingGrp = prevDayOpenGroups.get(spanKey);

      if (existingGrp) {
        existingGrp.endIso = iso;
        existingGrp.dates.push(iso);
        existingGrp.dayViggoStates.push(dayViggo);
        for (const vt of viesList) existingGrp.viesSet.add(vt);
        for (const kt of kursusList) existingGrp.kursusSet.add(kt);
        if (coordTxt && !existingGrp.coordNote) existingGrp.coordNote = coordTxt;
        if (!existingGrp.planConn?.hasPlanLink && itemPlanConn?.hasPlanLink) {
          existingGrp.planConn = itemPlanConn;
        }
        nextOpenGroups.set(spanKey, existingGrp);
      } else {
        const created = {
          itemId: effectiveItem.id || '',
          startIso: iso,
          endIso: iso,
          monthKey: `${y}-${m}`,
          year: y,
          month: m,
          dates: [iso],
          title: effectiveItem.title.trim(),
          time: effectiveItem.time || '',
          category: effectiveItem.category || 'faellesskab',
          audience: effectiveItem.audience || 'all',
          isProposal: normStatus === 'proposal',
          isMirrored,
          dayViggoStates: [dayViggo],
          planConn: itemPlanConn,
          viesSet: new Set(viesList),
          kursusSet: new Set(kursusList),
          coordNote: coordTxt
        };
        groups.push(created);
        nextOpenGroups.set(spanKey, created);
      }
    }

    prevDayOpenGroups = nextOpenGroups;
  }

  return groups;
}

export function renderEditorialCalendarHtml({ allRangeDates, cal, holidayMap, uiState, store, bridgeIdx }) {
  /** @type {'vih' | 'vies'} */
  const track = uiState.matrixTrack === 'vies' ? 'vies' : 'vih';
  const spans = buildEditorialEventSpans(allRangeDates, cal, holidayMap, uiState, bridgeIdx, track);

  const plannedSpans = spans.filter((s) => !s.isProposal && !s.isMirrored);
  const syncedSpansCount = plannedSpans.filter((s) => s.dayViggoStates.every((st) => st === 'synced')).length;
  const pendingSpansCount = plannedSpans.length - syncedSpansCount;
  const unlinkedSpansCount =
    track === 'vih' ? spans.filter((s) => !s.isProposal && s.planConn?.needsPlanLinkHint).length : 0;

  let lastMonthKey = '';

  return `
    <div class="card mcal-editorial-card">
      <div class="mcal-ed-header">
        <div>
          <strong>☑️ Redaktionelt overblik: Indholdsplan-kobling &amp; Viggo-huskeliste</strong>
          <div class="small muted">Klik direkte på Viggo-knappen ud for et punkt for at vinge det af eller fjerne markeringen — klik på titlen for at redigere.</div>
        </div>
        <div class="mcal-ed-kpis">
          <span class="chip">🔵 Viggo: <strong>${syncedSpansCount}/${plannedSpans.length}</strong> lagt ind</span>
          ${
            pendingSpansCount > 0
              ? `<button type="button" class="btn btn-sm ${uiState.filters.onlyViggoPending ? 'btn-primary' : 'btn-outline'}" id="btn-ed-only-missing-viggo">
                  ${uiState.filters.onlyViggoPending ? '✓ Viser mangler i Viggo' : `Vis kun mangler i Viggo (${pendingSpansCount})`}
                </button>`
              : '<span class="badge badge-ok">✓ Alt planlagt er i Viggo</span>'
          }
          ${
            unlinkedSpansCount > 0
              ? `<button type="button" class="btn btn-sm ${uiState.filters.onlyUnlinked ? 'btn-primary' : 'btn-outline'}" data-toggle-focus="unlinked">
                  🔸 Ukoblede (${unlinkedSpansCount})
                </button>`
              : ''
          }
        </div>
      </div>

      ${
        spans.length === 0
          ? `
        <div class="empty-box" style="margin:0.75rem;">
          <div>Ingen begivenheder matcher det valgte filter i perioden (${escapeHtml(formatDanishDate(uiState.startDate))} – ${escapeHtml(formatDanishDate(uiState.endDate))}).</div>
        </div>
      `
          : `
        <div class="mcal-ed-list">
          ${spans
            .map((sp) => {
              const monthHdr =
                sp.monthKey !== lastMonthKey
                  ? `<div class="mcal-ed-month">${escapeHtml(MONTH_NAMES[sp.month - 1])} ${sp.year}</div>`
                  : '';
              lastMonthKey = sp.monthKey;

              const cat = CALENDAR_CATEGORIES[sp.category] || CALENDAR_CATEGORIES.faellesskab;
              const wkStart = getIsoWeekNumber(sp.startIso);
              const wkEnd = getIsoWeekNumber(sp.endIso);
              const wkLbl = wkStart === wkEnd ? `U${wkStart}` : `U${wkStart}–${wkEnd}`;
              const allSynced = !sp.isMirrored && sp.dayViggoStates.every((st) => st === 'synced');
              const anyChanged = !sp.isMirrored && sp.dayViggoStates.some((st) => st === 'changed');

              const campusBadges = [];
              if (uiState.showViesDots && sp.viesSet.size > 0) {
                campusBadges.push(
                  `<span class="mcal-ed-campus is-vies" title="Samme dag på VIES">🟠 ${escapeHtml([...sp.viesSet].join(', '))}</span>`
                );
              }
              if (uiState.showKursusDots && sp.kursusSet.size > 0) {
                campusBadges.push(
                  `<span class="mcal-ed-campus is-kursus" title="Samme dag på Kursus">🟣 ${escapeHtml([...sp.kursusSet].join(', '))}</span>`
                );
              }
              if (sp.coordNote) {
                campusBadges.push(
                  `<span class="mcal-ed-campus is-coord" title="Koordineringsnote">⚠️ ${escapeHtml(sp.coordNote)}</span>`
                );
              }

              const itemDataAttrs = `data-iso="${sp.startIso}" data-track="${track}" data-item-id="${escapeHtml(sp.itemId)}" data-item-title="${escapeHtml(sp.title)}"`;

              const planCellHtml =
                track !== 'vih' || store.isCalendarOnlyUser() || sp.audience === 'staff'
                  ? ''
                  : sp.planConn?.hasPlanLink
                    ? sp.planConn.kind === 'special_week' && sp.planConn.specialWeekId
                      ? `<button type="button" class="mcal-ed-planbtn is-linked btn-mcal-jump-sw" data-sem="${escapeHtml(sp.planConn.semesterId)}" data-swid="${escapeHtml(sp.planConn.specialWeekId)}" title="Åbn forløb i Indholdsplanen">🔗 ${escapeHtml(sp.planConn.badgeIcon)} ${escapeHtml(sp.planConn.label)} →</button>`
                      : `<button type="button" class="mcal-ed-planbtn is-linked btn-mcal-jump-wk" data-sem="${escapeHtml(sp.planConn.semesterId)}" data-wk="${sp.planConn.weekNum}" title="Åbn ugeskema i Indholdsplanen">🔗 Uge ${sp.planConn.weekNum}: ${escapeHtml(sp.planConn.label)} →</button>`
                    : sp.planConn?.needsPlanLinkHint
                      ? `<button type="button" class="mcal-ed-planbtn is-unlinked btn-mcal-open-detail" ${itemDataAttrs} title="Klik for at vælge skemaeffekt i Indholdsplanen">🔸 Kobl til indholdsplan...</button>`
                      : `<button type="button" class="mcal-ed-planbtn is-subtle btn-mcal-open-detail" ${itemDataAttrs} title="Åbn samspil med indholdsplan">🔗 Skemaeffekt...</button>`;

              const viggoBtnHtml = sp.isProposal
                ? '<span class="mcal-ed-prop-tag" title="Forslag lægges ikke i Viggo før de er planlagt">💡 Forslag</span>'
                : sp.isMirrored
                  ? `<button type="button" class="mcal-ed-viggobtn is-pending btn-ed-create-and-viggo" data-start="${sp.startIso}" data-end="${sp.endIso}" data-title="${escapeHtml(sp.title)}" data-cat="${escapeHtml(sp.category)}" title="Opret i kalenderen og markér som lagt i Viggo"><span class="ed-vchk">☐</span> Lagt i Viggo</button>`
                  : `<button type="button"
                             class="mcal-ed-viggobtn ${allSynced ? 'is-synced' : anyChanged ? 'is-changed' : 'is-pending'} btn-ed-toggle-viggo-span"
                             data-dates="${escapeHtml(sp.dates.join(','))}"
                             data-track="${track}"
                             data-item-id="${escapeHtml(sp.itemId)}"
                             data-synced="${allSynced ? '1' : '0'}"
                             title="${allSynced ? 'Lagt i Viggo — klik for at fjerne markeringen' : anyChanged ? 'Ændret siden sidst — klik for at bekræfte i Viggo' : 'Klik når punktet er lagt i Viggo'}">
                      <span class="ed-vchk">${allSynced ? '☑' : anyChanged ? '⚠' : '☐'}</span>
                      <span>${allSynced ? 'Lagt i Viggo' : anyChanged ? 'Opdatér Viggo' : 'Mangler i Viggo'}</span>
                    </button>`;

              return `
                ${monthHdr}
                <div class="mcal-ed-row ${sp.isProposal ? 'is-proposal' : ''} ${allSynced ? 'is-viggo-done' : ''}">
                  <div class="mcal-ed-datecol">
                    <span class="mcal-wk-badge">${escapeHtml(wkLbl)}</span>
                    <span class="mcal-ed-dates">${escapeHtml(formatSpanDateLabel(sp.startIso, sp.endIso))}</span>
                    ${sp.dates.length > 1 ? `<span class="mcal-ed-daycnt">${sp.dates.length}d</span>` : ''}
                  </div>

                  <div class="mcal-ed-main btn-mcal-open-detail" ${itemDataAttrs} title="Klik for at redigere dette punkt">
                    <div class="mcal-ed-titleline">
                      <span class="mcal-ed-cat" style="background:${cat.bg};color:${cat.fg};">${escapeHtml(cat.short)}</span>
                      <strong class="mcal-ed-title">${sp.isProposal ? '💡 ' : ''}${escapeHtml(sp.title)}</strong>
                      ${sp.time ? `<span class="small muted">🕒 ${escapeHtml(sp.time)}</span>` : ''}
                      ${sp.audience === 'staff' ? '<span class="badge badge-neutral">👥 Kun lærere</span>' : ''}
                    </div>
                    ${campusBadges.length > 0 ? `<div class="mcal-ed-overlaps">${campusBadges.join('')}</div>` : ''}
                  </div>

                  <div class="mcal-ed-plancol">
                    ${planCellHtml}
                  </div>

                  <div class="mcal-ed-viggocol">
                    ${viggoBtnHtml}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
      }
    </div>
  `;
}
