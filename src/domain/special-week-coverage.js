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

    if (isPrimaryWeek && timeRange) {
      const sMin = parseHmToMinutes(sw.startTime);
      const eMin = parseHmToMinutes(sw.endTime);
      const hasLateStart = isoDate === bounds.startDate && sMin !== null && sMin > 8 * 60 + 30;
      const hasEarlyEnd =
        bounds.endDate > bounds.startDate && isoDate === bounds.endDate && eMin !== null && eMin < 15 * 60;
      if (hasLateStart || hasEarlyEnd) {
        const win = resolveTravelDayWindow(isoDate, bounds, sw);
        if (!(timeRange.start < win.winEnd && win.winStart < timeRange.end)) continue;
      }
    }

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

const SHORT_WD_BY_UTC = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'];

/**
 * @param {any} sb
 * @param {string} isoDate
 * @param {string} weekdayKey
 * @param {{ startDate: string, endDate: string }} bounds
 * @returns {boolean}
 */
function specialBlockMatchesIsoDate(sb, isoDate, weekdayKey, bounds) {
  if (!sb || !sb.day) return false;
  if (sb.day === isoDate || sb.day === `d_${isoDate}`) return true;
  if (sb.day === weekdayKey) return true;
  if (
    isoDate === bounds.startDate &&
    typeof sb.day === 'string' &&
    !/^\d{4}-\d{2}-\d{2}$/.test(sb.day) &&
    !SHORT_WD_BY_UTC.includes(sb.day)
  ) {
    return true;
  }
  return false;
}

/**
 * Beregner det aktive tidsvindue [winStart, winEnd] i minutter for en `saerlig_dag` på `isoDate`.
 * Respekterer sen starttid på startdagen (fx kl. 18:30 -> bevarer dagskemaet indtil 18:30)
 * samt tidlig sluttid på slutdagen (fx kl. 12:00 -> bevarer eftermiddagsskemaet efter 12:00).
 *
 * @param {any} sw
 * @param {string} isoDate
 * @returns {{ winStart: number, winEnd: number, isPartialWindow: boolean }}
 */
export function resolveSpecialDayActiveWindow(sw, isoDate) {
  const mode = sw?.weekIntegration || 'replace_daytime';
  const defaultEnd = mode === 'replace_all' ? 24 * 60 : 18 * 60;
  const bounds = getSpecialWeekDateBounds(sw);
  if (!bounds || isoDate < bounds.startDate || isoDate > bounds.endDate) {
    return { winStart: 0, winEnd: defaultEnd, isPartialWindow: false };
  }

  const isStartDay = isoDate === bounds.startDate;
  const isEndDay = isoDate === bounds.endDate;
  const isMultiDay = bounds.endDate > bounds.startDate;
  const rawStart = parseHmToMinutes(sw.startTime);
  const rawEnd = parseHmToMinutes(sw.endTime);

  const hasLateStart = isStartDay && rawStart !== null && rawStart > 8 * 60 + 30;
  const winStart = hasLateStart ? rawStart : 0;

  let winEnd = defaultEnd;
  if (isMultiDay && !isEndDay) {
    winEnd = mode === 'replace_all' || winStart >= 18 * 60 ? 24 * 60 : 18 * 60;
  } else {
    const hasEarlyEnd = rawEnd !== null && rawEnd < 15 * 60 && rawEnd > winStart;
    if (hasEarlyEnd) {
      winEnd = rawEnd;
    } else if (mode === 'replace_all') {
      winEnd = 24 * 60;
    } else if (winStart >= 18 * 60 || (rawEnd !== null && rawEnd > 18 * 60)) {
      winEnd = !isMultiDay && rawEnd !== null && rawEnd > winStart ? rawEnd : 24 * 60;
    } else {
      winEnd = 18 * 60;
    }
  }

  return {
    winStart,
    winEnd,
    isPartialWindow: hasLateStart || winEnd < 15 * 60
  };
}

/**
 * Tjekker om `saerlig_dag`-forløbets egne elevmoduler (ekskl. pauser og staffOnly) på `isoDate`
 * overlapper et givet tidsinterval.
 *
 * @param {any} sw
 * @param {string} isoDate
 * @param {{ start: number, end: number }} blockRange
 * @returns {boolean}
 */
function doesSpecialDayOverlapEveningBlock(sw, isoDate, blockRange) {
  const bounds = getSpecialWeekDateBounds(sw);
  const dt = parseIsoUtc(isoDate);
  if (!bounds || !dt || !blockRange) return false;
  const wdKey = SHORT_WD_BY_UTC[dt.getUTCDay()] || '';
  return (sw.schedule || []).some((sb) => {
    if (!sb || sb.staffOnly || sb.type === 'pause') return false;
    if (!specialBlockMatchesIsoDate(sb, isoDate, wdKey, bounds)) return false;
    const s = parseHmToMinutes(sb.start) ?? 0;
    const e = parseHmToMinutes(sb.end) ?? s + 60;
    return blockRange.start < e && s < blockRange.end;
  });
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

    const win = resolveSpecialDayActiveWindow(sw, isoDate);
    if (timeRange) {
      const overlapsActive =
        win.winStart < win.winEnd && timeRange.start < win.winEnd && win.winStart < timeRange.end;
      const overlapsEveningMod =
        mode === 'replace_daytime' &&
        timeRange.start >= 18 * 60 &&
        doesSpecialDayOverlapEveningBlock(sw, isoDate, timeRange);
      if (!overlapsActive && !overlapsEveningMod) continue;
    }

    const timeSuffix =
      win.winStart > 8 * 60 + 30 && sw.startTime
        ? ` (fra kl. ${sw.startTime})`
        : win.winEnd < 15 * 60 && sw.endTime
          ? ` (til kl. ${sw.endTime})`
          : '';

    return {
      sw,
      kind: 'saerlig_dag',
      source: 'saerlig_dag',
      isDateBased: true,
      text: `Særlig dag: ${sw.title}${timeSuffix}`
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
