import { getCalendarTrackItems } from './calendar-day-items.js';
/**
 * Ren domænelogik til Semester- & Årskalenderens periode-presets og multi-toggle filtre (src/domain/).
 *
 * Principper:
 * - Korte, skarpe periodeknapper (`E2026`, `F2027`, `Sommer 2027` [Jun–Aug], `E2027`, `F2028`, `Sommer 2028` [Jun–Aug], `E2028`,
 *   samt hele skoleår `Hele 2026/2027` og `Hele 2027/2028` [1/8–31/7]).
 * - Både planlægningsstadier (`proposal`, `planned`, `confirmed`) og alle VIH-kategorier kan toggles
 *   individuelt til og fra.
 * - Klik på `Alle` tænder samtlige stadier og samtlige kategorier og nulstiller fokusfiltre.
 */

import { CALENDAR_CATEGORIES } from './calendar-meta.js';
import { normalizeCalendarStatus } from './calendar-status.js';

/** @type {Array<'proposal' | 'planned' | 'confirmed'>} */
export const ALL_STAGE_IDS = ['proposal', 'planned', 'confirmed'];
export const ALL_CATEGORY_IDS = Object.keys(CALENDAR_CATEGORIES);

/**
 * Standard periode-hurtigvalg med korte navne, Sommer = Juni–August, og hele skoleår (Aug–Jul).
 */
export const DEFAULT_CALENDAR_PRESETS = [
  {
    id: 'E2026',
    label: 'E2026',
    title: 'Efterår 2026 (1. aug – 31. dec 2026)',
    start: '2026-08-01',
    end: '2026-12-31'
  },
  {
    id: 'F2027',
    label: 'F2027',
    title: 'Forår 2027 (1. jan – 30. jun 2027)',
    start: '2027-01-01',
    end: '2027-06-30'
  },
  {
    id: 'SOM2027',
    label: 'Sommer 2027',
    title: 'Sommer 2027 (1. jun – 31. aug 2027)',
    start: '2027-06-01',
    end: '2027-08-31'
  },
  {
    id: 'E2027',
    label: 'E2027',
    title: 'Efterår 2027 (1. aug – 31. dec 2027)',
    start: '2027-08-01',
    end: '2027-12-31'
  },
  {
    id: 'F2028',
    label: 'F2028',
    title: 'Forår 2028 (1. jan – 30. jun 2028)',
    start: '2028-01-01',
    end: '2028-06-30'
  },
  {
    id: 'SOM2028',
    label: 'Sommer 2028',
    title: 'Sommer 2028 (1. jun – 31. aug 2028)',
    start: '2028-06-01',
    end: '2028-08-31'
  },
  {
    id: 'E2028',
    label: 'E2028',
    title: 'Efterår 2028 (1. aug – 31. dec 2028)',
    start: '2028-08-01',
    end: '2028-12-31'
  },
  {
    id: 'SY2627',
    label: 'Hele 2026/2027',
    title: 'Hele skoleåret 2026/2027 (1. aug 2026 – 31. jul 2027)',
    start: '2026-08-01',
    end: '2027-07-31'
  },
  {
    id: 'SY2728',
    label: 'Hele 2027/2028',
    title: 'Hele skoleåret 2027/2028 (1. aug 2027 – 31. jul 2028)',
    start: '2027-08-01',
    end: '2028-07-31'
  }
];

/**
 * Opretter en frisk filtertilstand hvor alle stadier og alle kategorier er tændt.
 * @returns {import('../types.js').CalendarMultiFilterState}
 */
export function createAllOnCalendarFilterState() {
  return {
    enabledStages: [...ALL_STAGE_IDS],
    enabledCategories: [...ALL_CATEGORY_IDS],
    onlyOverlaps: false,
    onlyUnlinked: false,
    onlyViggoPending: false,
    onlyActiveDays: false
  };
}

/**
 * Tjekker om samtlige stadier og kategorier er tændt og ingen fokusfiltre er aktive.
 * @param {import('../types.js').CalendarMultiFilterState} filterState
 * @returns {boolean}
 */
export function isAllCalendarFiltersEnabled(filterState) {
  if (!filterState) return true;
  const stagesAllOn = ALL_STAGE_IDS.every((id) => filterState.enabledStages.includes(id));
  const catsAllOn = ALL_CATEGORY_IDS.every((id) => filterState.enabledCategories.includes(id));
  const noSpecialFocus =
    !filterState.onlyOverlaps && !filterState.onlyUnlinked && !filterState.onlyViggoPending;
  return stagesAllOn && catsAllOn && noSpecialFocus;
}

/**
 * Toggler et enkelt element (`id`) til eller fra i et array af aktive ID'er.
 * @param {string[]} currentList
 * @param {string} targetId
 * @param {string[]} canonicalOrder
 * @returns {string[]}
 */
export function toggleIdInFilterList(currentList, targetId, canonicalOrder) {
  const curSet = new Set(Array.isArray(currentList) ? currentList : canonicalOrder);
  if (curSet.has(targetId)) {
    curSet.delete(targetId);
  } else {
    curSet.add(targetId);
  }
  return canonicalOrder.filter((id) => curSet.has(id));
}

/**
 * Nulstiller alle stadie-, kategori- og fokusfiltre til "Alle tændt" (bevarer evt. `onlyActiveDays` i tabelvisning).
 * @param {import('../types.js').CalendarMultiFilterState} prevState
 * @returns {import('../types.js').CalendarMultiFilterState}
 */
export function resetAllCalendarFiltersOn(prevState) {
  return {
    ...createAllOnCalendarFilterState(),
    onlyActiveDays: Boolean(prevState?.onlyActiveDays)
  };
}

/**
 * Afgør om en enkelt begivenhed på et spor i Halvårskalenderen (Matrix) skal vises ud fra multi-toggle filtrene.
 *
 * @param {{
 *   dObj: any,
 *   hol: string,
 *   track: 'vih' | 'vies' | 'kursus',
 *   effectiveItem: any,
 *   normStatus: 'proposal' | 'planned' | 'confirmed',
 *   planConn: any,
 *   filterState: import('../types.js').CalendarMultiFilterState,
 *   searchQuery?: string
 * }} params
 * @returns {boolean}
 */
export function matchesMatrixMultiFilter({
  dObj,
  hol,
  track,
  effectiveItem,
  normStatus,
  planConn,
  filterState,
  searchQuery = ''
}) {
  const hasItem = Boolean(effectiveItem && String(effectiveItem.title || '').trim());
  const fs = filterState || createAllOnCalendarFilterState();

  if (fs.onlyOverlaps) {
    const c1 = Boolean(hasItem || getCalendarTrackItems(dObj, 'vih').length > 0);
    const c2 = getCalendarTrackItems(dObj, 'vies').length > 0;
    const c3 = getCalendarTrackItems(dObj, 'kursus').length > 0;
    const coord = Boolean(String(dObj?.coordNote || '').trim());
    if ((c1 ? 1 : 0) + (c2 ? 1 : 0) + (c3 ? 1 : 0) < 2 && !coord) return false;
  }

  if (fs.onlyUnlinked && track === 'vih' && !planConn?.needsPlanLinkHint) {
    return false;
  }

  if (!hasItem) return false;

  const enabledStages = Array.isArray(fs?.enabledStages) ? fs.enabledStages : ALL_STAGE_IDS;
  if (!enabledStages.includes(normStatus)) {
    return false;
  }

  if (track === 'vih') {
    const catId = effectiveItem.category || 'faellesskab';
    if (
      ALL_CATEGORY_IDS.includes(catId) &&
      !(Array.isArray(fs?.enabledCategories) ? fs.enabledCategories : ALL_CATEGORY_IDS).includes(catId)
    ) {
      return false;
    }
  }

  const q = String(searchQuery || '')
    .trim()
    .toLowerCase();
  if (q) {
    const hay =
      `${effectiveItem.title || ''} ${effectiveItem.notes || ''} ${planConn?.label || ''} ${hol} ${dObj?.coordNote || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

/**
 * Afgør om en dato-række i "Afdelinger på tværs" (Sheets-tabellen) matcher multi-toggle filtrene.
 *
 * @param {{
 *   iso: string,
 *   dObj: any,
 *   hol: string,
 *   proposals: Array<any>,
 *   planConn: any,
 *   viggoPendingOnDate: boolean,
 *   filterState: import('../types.js').CalendarMultiFilterState,
 *   searchQuery?: string
 * }} params
 * @returns {boolean}
 */
export function matchesSheetsMultiFilter({
  iso,
  dObj,
  hol,
  proposals,
  planConn,
  viggoPendingOnDate,
  filterState,
  searchQuery = ''
}) {
  const fs = filterState || createAllOnCalendarFilterState();
  const vihItems = getCalendarTrackItems(dObj, 'vih');
  const viesItems = getCalendarTrackItems(dObj, 'vies');
  const kursusItems = getCalendarTrackItems(dObj, 'kursus');
  const coord = String(dObj?.coordNote || '').trim();
  const hasPropOnDate = (proposals || []).some((p) => p.suggestedDate === iso);

  if (fs.onlyViggoPending && !viggoPendingOnDate) return false;
  if (fs.onlyUnlinked && !planConn?.needsPlanLinkHint) return false;
  if (fs.onlyOverlaps) {
    const activeCnt =
      (vihItems.length > 0 || planConn?.hasPlanLink ? 1 : 0) +
      (viesItems.length > 0 ? 1 : 0) +
      (kursusItems.length > 0 ? 1 : 0);
    if (activeCnt < 2 && !coord) return false;
  }

  const allStagesOn = ALL_STAGE_IDS.every((id) => fs.enabledStages.includes(id));
  const allCatsOn = ALL_CATEGORY_IDS.every((id) => fs.enabledCategories.includes(id));

  if (!allStagesOn) {
    const vihStageOk =
      vihItems.some((it) => fs.enabledStages.includes(normalizeCalendarStatus(it.status, it.title))) ||
      (vihItems.length === 0 && planConn?.hasPlanLink && fs.enabledStages.includes('confirmed'));
    const viesStageOk = viesItems.some((it) =>
      fs.enabledStages.includes(normalizeCalendarStatus(it.status, it.title))
    );
    const stageMatch = vihStageOk || viesStageOk || (hasPropOnDate && fs.enabledStages.includes('proposal'));
    if (!stageMatch) return false;
  }

  if (!allCatsOn) {
    const enabledCats = Array.isArray(fs?.enabledCategories) ? fs.enabledCategories : ALL_CATEGORY_IDS;
    const catOk =
      vihItems.some((it) => enabledCats.includes(it.category || 'faellesskab')) ||
      (vihItems.length === 0 && planConn?.hasPlanLink && enabledCats.includes(planConn.categoryId));
    if (!catOk) return false;
  }

  if (fs.onlyActiveDays) {
    if (
      vihItems.length === 0 &&
      !planConn?.hasPlanLink &&
      viesItems.length === 0 &&
      kursusItems.length === 0 &&
      !coord &&
      !hol &&
      !hasPropOnDate
    ) {
      return false;
    }
  }

  const q = String(searchQuery || '')
    .trim()
    .toLowerCase();
  if (q) {
    const vihText = vihItems.map((it) => `${it.title || ''} ${it.notes || ''}`).join(' ');
    const viesText = viesItems.map((it) => it.title || '').join(' ');
    const kursusText = kursusItems.map((it) => it.title || '').join(' ');
    const hay =
      `${iso} ${hol} ${vihText} ${planConn?.label || ''} ${viesText} ${kursusText} ${coord}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

/**
 * Konverterer en semesterkode som `E2026` eller `F2027` til kompakt 3-tegns format (`E26`, `F27`),
 * og udleder automatisk det umiddelbart efterfølgende semester (`E26` -> `F27`, `F27` -> `E27`).
 *
 * @param {any} activeSemester
 * @returns {Array<{ id: string, label: string, title: string, start: string, end: string }>}
 */
export function buildCompactSemesterPairPresets(activeSemester) {
  const rawId = String(activeSemester?.id || '')
    .trim()
    .toUpperCase();
  const sDate = String(activeSemester?.startDate || '');
  let season = 'F';
  let year = 2027;

  const codeMatch = rawId.match(/^([EF])(\d{2}|\d{4})$/);
  if (codeMatch) {
    season = codeMatch[1];
    const yrNum = Number(codeMatch[2]);
    year = yrNum < 100 ? 2000 + yrNum : yrNum;
  } else if (/^\d{4}-\d{2}/.test(sDate)) {
    year = Number(sDate.slice(0, 4));
    const mo = Number(sDate.slice(5, 7));
    season = mo >= 7 ? 'E' : 'F';
  }

  const makeEntry = (seas, yr) => {
    const yy = String(yr).slice(-2);
    const fullId = `${seas}${yr}`;
    const shortLabel = `${seas}${yy}`;
    if (seas === 'E') {
      return {
        id: fullId,
        label: shortLabel,
        title: `Efterår ${yr} (1. aug – 31. dec ${yr})`,
        start: `${yr}-08-01`,
        end: `${yr}-12-31`
      };
    }
    return {
      id: fullId,
      label: shortLabel,
      title: `Forår ${yr} (1. jan – 30. jun ${yr})`,
      start: `${yr}-01-01`,
      end: `${yr}-06-30`
    };
  };

  /** @type {any[]} */
  const out = [];
  let curS = season;
  let curY = year;
  for (let i = 0; i < 4; i++) {
    out.push(makeEntry(curS, curY));
    if (curS === 'E') {
      curS = 'F';
      curY += 1;
    } else {
      curS = 'E';
    }
  }
  return out;
}

/**
 * Udregner slutdatoen når man vælger en fast tidshorisont på `1`, `3`, `6` eller `12` måneder
 * med afsæt i den aktuelle startmåned.
 *
 * @param {string} startDate
 * @param {number} monthsCount
 * @returns {{ startDate: string, endDate: string, monthsCount: number }}
 */
export function applyCalendarMonthSpan(startDate, monthsCount) {
  const parts = String(startDate || '2027-01-01')
    .split('-')
    .map(Number);
  const sY = Number.isNaN(parts[0]) ? 2027 : parts[0];
  const sM = Number.isNaN(parts[1]) ? 1 : Math.max(1, Math.min(12, parts[1]));
  const span = Math.max(1, Math.min(12, Number(monthsCount) || 6));

  const firstDt = new Date(Date.UTC(sY, sM - 1, 1));
  const lastDt = new Date(Date.UTC(sY, sM - 1 + span, 0));

  const fmt = (dt) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

  return {
    startDate: fmt(firstDt),
    endDate: fmt(lastDt),
    monthsCount: span
  };
}

/**
 * Aflæser hvor mange hele kalendermåneder det nuværende interval spænder over (returnerer 1, 3, 6, 12 eller null).
 *
 * @param {string} startDate
 * @param {string} endDate
 * @returns {1 | 3 | 6 | 12 | null}
 */
export function detectActiveCalendarMonthSpan(startDate, endDate) {
  const sParts = String(startDate || '')
    .split('-')
    .map(Number);
  const eParts = String(endDate || '')
    .split('-')
    .map(Number);
  if (sParts.length < 3 || eParts.length < 3) return null;
  if (sParts[2] !== 1) return null;
  const lastDayOfEndMonth = new Date(Date.UTC(eParts[0], eParts[1], 0)).getUTCDate();
  if (eParts[2] !== lastDayOfEndMonth) return null;

  const diffMonths = (eParts[0] - sParts[0]) * 12 + (eParts[1] - sParts[1]) + 1;
  if (diffMonths === 1 || diffMonths === 3 || diffMonths === 6) {
    return diffMonths;
  }
  return null;
}

/**
 * Bladrer kalenderens datointerval frem (`direction = 1`) eller tilbage (`direction = -1`)
 * med det aktive antal måneder.
 *
 * @param {string} startDate
 * @param {string} endDate
 * @param {-1 | 1} direction
 * @returns {{ startDate: string, endDate: string }}
 */
export function shiftCalendarDateRangeBySpan(startDate, endDate, direction) {
  const sParts = String(startDate || '2027-01-01')
    .split('-')
    .map(Number);
  const eParts = String(endDate || startDate || '2027-06-30')
    .split('-')
    .map(Number);
  const sY = Number.isNaN(sParts[0]) ? 2027 : sParts[0];
  const sM = Number.isNaN(sParts[1]) ? 1 : sParts[1];
  const eY = Number.isNaN(eParts[0]) ? sY : eParts[0];
  const eM = Number.isNaN(eParts[1]) ? sM : eParts[1];

  const spanMonths = Math.max(1, Math.min(12, (eY - sY) * 12 + (eM - sM) + 1));
  const step = direction < 0 ? -spanMonths : spanMonths;
  const nextStart = new Date(Date.UTC(sY, sM - 1 + step, 1));
  const nextStartIso = `${nextStart.getUTCFullYear()}-${String(nextStart.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const applied = applyCalendarMonthSpan(nextStartIso, spanMonths);
  return {
    startDate: applied.startDate,
    endDate: applied.endDate
  };
}
