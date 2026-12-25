/**
 * Dato-først domænelogik for dækning af rejseuger, temauger og særlige dage (src/domain/).
 * Så snart en rejse/temauge har eksplicitte datoer, afgør UDELUKKENDE de faktiske datoer
 * (og afrejse-/hjemkomsttider i nabouger) om en undervisningsdag er dækket.
 */

import { formatUtcIso, getIsoWeekFromUtcDate, parseHmToMinutes, parseIsoUtc } from './iso-date-utils.js';

/**
 * @param {any} sw
 * @returns {{ startDate: string, endDate: string } | null}
 */
function getSpecialWeekDateBounds(sw) {
  if (!sw || !sw.startDate) return null;
  const sDt = parseIsoUtc(sw.startDate);
  if (!sDt) return null;
  const sIso = formatUtcIso(sDt);
  const eDt = parseIsoUtc(sw.endDate);
  const eIso = eDt && eDt >= sDt ? formatUtcIso(eDt) : sIso;
  return { startDate: sIso, endDate: eIso };
}

/**
 * @param {string} isoDate
 * @param {{ startDate: string, endDate: string }} bounds
 * @param {any} sw
 * @returns {{ winStart: number, winEnd: number, kind: 'departure' | 'return' | 'overlap' }}
 */
function resolveTravelDayWindow(isoDate, bounds, sw) {
  if (isoDate === bounds.startDate && isoDate === bounds.endDate) {
    return {
      winStart: parseHmToMinutes(sw.startTime) ?? 0,
      winEnd: parseHmToMinutes(sw.endTime) ?? 24 * 60,
      kind: 'departure'
    };
  }
  if (isoDate === bounds.startDate) {
    return { winStart: parseHmToMinutes(sw.startTime) ?? 0, winEnd: 24 * 60, kind: 'departure' };
  }
  if (isoDate === bounds.endDate) {
    return { winStart: 0, winEnd: parseHmToMinutes(sw.endTime) ?? 24 * 60, kind: 'return' };
  }
  return { winStart: 0, winEnd: 24 * 60, kind: 'overlap' };
}

/**
 * @param {'departure' | 'return' | 'overlap'} kind
 * @param {any} sw
 * @returns {string}
 */
function formatCrossWeekOverlapText(kind, sw) {
  const prefix = kind === 'departure' ? 'Afrejse' : kind === 'return' ? 'Hjemkomst' : 'Rejse/Temauge';
  if (kind === 'departure' && sw.startTime) return `${prefix}: ${sw.title} (fra kl. ${sw.startTime})`;
  if (kind === 'return' && sw.endTime) return `${prefix}: ${sw.title} (til kl. ${sw.endTime})`;
  return `${prefix}: ${sw.title}`;
}

/**
 * Kontrollerer om en lektion på `isoDate` i en normaluge (`activeWeekNum`)
 * overlapper afrejse- eller hjemkomstdagen for en rejseuge/temauge fra en nabouge.
 *
 * @param {Array<any>} specialWeeks
 * @param {string} isoDate
 * @param {{ start: number, end: number }} lessonRange
 * @param {number} activeWeekNum
 * @returns {{ sw: any, kind: 'departure' | 'return' | 'overlap', text: string } | null}
 */
export function getCrossWeekTravelOverlap(specialWeeks, isoDate, lessonRange, activeWeekNum) {
  if (!Array.isArray(specialWeeks) || !isoDate || !lessonRange) return null;

  for (const sw of specialWeeks) {
    if (!sw || (sw.category !== 'rejseuge' && sw.category !== 'temauge')) continue;
    if (Number(sw.week) === Number(activeWeekNum)) continue;
    const bounds = getSpecialWeekDateBounds(sw);
    if (!bounds || isoDate < bounds.startDate || isoDate > bounds.endDate) continue;

    const { winStart, winEnd, kind } = resolveTravelDayWindow(isoDate, bounds, sw);
    if (lessonRange.start < winEnd && winStart < lessonRange.end) {
      return { sw, kind, text: formatCrossWeekOverlapText(kind, sw) };
    }
  }
  return null;
}

/**
 * @param {Array<any>} list
 * @param {string} isoDate
 * @param {number} isoWeek
 * @param {{ start: number, end: number } | null} timeRange
 * @returns {import('../types.js').SpecialDateCoverage | null}
 */
function findDatedMajorSpecialCoverage(list, isoDate, isoWeek, timeRange) {
  for (const sw of list) {
    const isMajor =
      sw && (sw.category === 'rejseuge' || sw.category === 'temauge' || sw.category === 'hjemmespor');
    if (!isMajor) continue;
    const bounds = getSpecialWeekDateBounds(sw);
    if (!bounds || isoDate < bounds.startDate || isoDate > bounds.endDate) continue;

    const isPrimaryWeek = Number(sw.week) === isoWeek;
    if (!isPrimaryWeek && sw.category === 'hjemmespor') continue;

    if (!isPrimaryWeek && timeRange) {
      const cross = getCrossWeekTravelOverlap([sw], isoDate, timeRange, isoWeek);
      if (!cross) continue;
      return {
        sw,
        kind: sw.category === 'rejseuge' ? 'rejseuge' : 'temauge',
        source: cross.kind === 'return' ? 'rejse_hjemkomst' : 'rejse_afrejse',
        isDateBased: true,
        text: cross.text
      };
    }

    const prefix =
      sw.category === 'rejseuge' ? 'Rejseuge' : sw.category === 'hjemmespor' ? 'Hjemmespor' : 'Temauge';
    return {
      sw,
      kind: sw.category === 'rejseuge' ? 'rejseuge' : 'temauge',
      source: isPrimaryWeek ? 'specialuge' : 'rejse_afrejse',
      isDateBased: true,
      text: `${prefix}: ${sw.title}`
    };
  }
  return null;
}

/**
 * @param {Array<any>} list
 * @param {string} isoDate
 * @param {{ start: number, end: number } | null} timeRange
 * @returns {import('../types.js').SpecialDateCoverage | null}
 */
function findDatedSpecialDayCoverage(list, isoDate, timeRange) {
  for (const sw of list) {
    if (!sw || sw.category !== 'saerlig_dag') continue;
    const mode = sw.weekIntegration || 'replace_daytime';
    if (mode === 'separate') continue;
    const bounds = getSpecialWeekDateBounds(sw);
    if (!bounds || isoDate < bounds.startDate || isoDate > bounds.endDate) continue;
    if (timeRange && mode === 'replace_daytime' && timeRange.start >= 18 * 60) continue;

    return {
      sw,
      kind: 'saerlig_dag',
      source: 'saerlig_dag',
      isDateBased: true,
      text: `Særlig dag: ${sw.title}`
    };
  }
  return null;
}

/**
 * @param {Array<any>} list
 * @param {number} isoWeek
 * @param {any} weekObj
 * @returns {import('../types.js').SpecialDateCoverage | null}
 */
function findUndatedWeekFallbackCoverage(list, isoWeek, weekObj) {
  const weekMatches = list.filter(
    (sw) => sw && Number(sw.week) === isoWeek && (sw.category === 'rejseuge' || sw.category === 'temauge')
  );
  if (weekMatches.some((sw) => Boolean(getSpecialWeekDateBounds(sw)))) {
    return null;
  }

  const undated = weekMatches[0];
  if (undated) {
    const kind = undated.category === 'rejseuge' ? 'rejseuge' : 'temauge';
    return {
      sw: undated,
      kind,
      source: 'specialuge',
      isDateBased: false,
      text: `${kind === 'rejseuge' ? 'Rejseuge' : 'Temauge'}: ${undated.title}`
    };
  }

  if (weekObj && (weekObj.kind === 'rejseuge' || weekObj.kind === 'temauge' || weekObj.kind === 'special')) {
    const kind = weekObj.kind === 'rejseuge' ? 'rejseuge' : 'temauge';
    return {
      sw: null,
      kind,
      source: 'specialuge',
      isDateBased: false,
      text: `${kind === 'rejseuge' ? 'Rejseuge' : 'Temauge'}: ${weekObj.title || `Uge ${isoWeek}`}`
    };
  }
  return null;
}

/**
 * Central, dato-først afgørelse af om en konkret ISO-dato (og evt. tidsinterval) er dækket af
 * en rejseuge, temauge eller særlig dag.
 *
 * @param {Array<any>} specialWeeks
 * @param {string} isoDate
 * @param {{ start: number, end: number } | null} [timeRange]
 * @param {any} [weekObj]
 * @returns {import('../types.js').SpecialDateCoverage | null}
 */
export function getSpecialWeekCoverageForDate(specialWeeks, isoDate, timeRange = null, weekObj = null) {
  const dt = parseIsoUtc(isoDate);
  if (!dt) return null;

  const list = Array.isArray(specialWeeks) ? specialWeeks : [];
  const isoWeek = getIsoWeekFromUtcDate(dt);

  return (
    findDatedMajorSpecialCoverage(list, isoDate, isoWeek, timeRange) ||
    findDatedSpecialDayCoverage(list, isoDate, timeRange) ||
    findUndatedWeekFallbackCoverage(list, isoWeek, weekObj)
  );
}

/**
 * Finder alle `specialWeeks` som overlapper et datointerval `[startIso..endIso]`
 * (via eksplicitte datoer; falder kun tilbage til `sw.week === fallbackWeekNum` for udaterede specialuger).
 *
 * @param {Array<any>} specialWeeks
 * @param {string} startIso
 * @param {string} endIso
 * @param {number | null} [fallbackWeekNum]
 * @returns {Array<any>}
 */
export function getSpecialWeeksCoveringIsoRange(specialWeeks, startIso, endIso, fallbackWeekNum = null) {
  if (!Array.isArray(specialWeeks)) return [];
  const hasRange = Boolean(parseIsoUtc(startIso) && parseIsoUtc(endIso) && endIso >= startIso);

  return specialWeeks.filter((sw) => {
    if (!sw) return false;
    const bounds = getSpecialWeekDateBounds(sw);
    if (bounds && hasRange) {
      return bounds.startDate <= endIso && bounds.endDate >= startIso;
    }
    return fallbackWeekNum !== null && Number(sw.week) === Number(fallbackWeekNum);
  });
}
