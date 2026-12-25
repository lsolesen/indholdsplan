/**
 * Domænelogik til hoveduge-bestemmelse for rejseuger og temauger (src/domain/).
 * Sikrer fx at afrejse fredag uge 45 -> hjemkomst fredag uge 46 tildeles hoveduge 46 (flest hverdage).
 */

import { formatUtcIso, getIsoWeekFromUtcDate, parseIsoUtc } from './iso-date-utils.js';

/**
 * @param {number | null | undefined} weekVal
 * @returns {number}
 */
function normalizeWeekFallback(weekVal) {
  const n = Number(weekVal);
  return n >= 1 && n <= 53 ? n : 0;
}

/**
 * @param {Date} sDt
 * @param {Date} eDt
 */
function collectDateRangeBuckets(sDt, eDt) {
  /** @type {Map<number, { week: number, order: number, weekdays: number, totalDays: number }>} */
  const buckets = new Map();
  /** @type {Array<{ iso: string, week: number, isWeekday: boolean }>} */
  const allDays = [];

  const cursor = new Date(sDt.getTime());
  let orderCounter = 0;
  while (cursor <= eDt && allDays.length < 31) {
    const wk = getIsoWeekFromUtcDate(cursor);
    const isWeekday = (cursor.getUTCDay() || 7) <= 5;
    allDays.push({ iso: formatUtcIso(cursor), week: wk, isWeekday });

    const existing = buckets.get(wk);
    if (existing) {
      existing.totalDays += 1;
      if (isWeekday) existing.weekdays += 1;
    } else {
      buckets.set(wk, { week: wk, order: orderCounter++, weekdays: isWeekday ? 1 : 0, totalDays: 1 });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { buckets, allDays };
}

/**
 * Analyserer datospændet for en rejse/temauge og finder den primære uge (flest hverdage Man–Fre,
 * ved lighed flest dage i alt, ved lighed seneste uge).
 *
 * @param {string} startDate
 * @param {string} endDate
 * @param {number | null} [fallbackWeek]
 */
export function inferPrimaryWeekForDateRange(startDate, endDate, fallbackWeek = null) {
  const safeFallback = normalizeWeekFallback(fallbackWeek);
  const sDt = parseIsoUtc(startDate);
  if (!sDt) {
    return {
      primaryWeek: safeFallback,
      spannedWeeks: safeFallback ? [safeFallback] : [],
      totalDays: 0,
      primaryWeekDays: 0,
      primaryWeekWeekdays: 0,
      outsidePrimaryDays: []
    };
  }

  const eDt = parseIsoUtc(endDate);
  if (!eDt || eDt < sDt) {
    const startWk = getIsoWeekFromUtcDate(sDt);
    const dow = sDt.getUTCDay() || 7;
    const chosenWk = dow >= 5 && safeFallback ? safeFallback : startWk;
    return {
      primaryWeek: chosenWk,
      spannedWeeks: [startWk],
      totalDays: 1,
      primaryWeekDays: startWk === chosenWk ? 1 : 0,
      primaryWeekWeekdays: startWk === chosenWk && dow <= 5 ? 1 : 0,
      outsidePrimaryDays:
        startWk !== chosenWk ? [{ iso: formatUtcIso(sDt), week: startWk, isWeekday: dow <= 5 }] : []
    };
  }

  const { buckets, allDays } = collectDateRangeBuckets(sDt, eDt);
  const ranked = [...buckets.values()].sort(
    (a, b) => b.weekdays - a.weekdays || b.totalDays - a.totalDays || b.order - a.order
  );
  const best = ranked[0];
  const primaryWeek = best ? best.week : safeFallback;

  return {
    primaryWeek,
    spannedWeeks: [...buckets.keys()],
    totalDays: allDays.length,
    primaryWeekDays: best ? best.totalDays : 0,
    primaryWeekWeekdays: best ? best.weekdays : 0,
    outsidePrimaryDays: allDays.filter((d) => d.week !== primaryWeek)
  };
}

/**
 * Afgør hvilket ugenummer der skal gemmes ved redigering af stamdata på en rejse/temauge.
 * Respekterer altid manuelt valg af ugefeltet.
 *
 * @param {{
 *   prevStartDate: string,
 *   prevEndDate: string,
 *   prevWeek: number,
 *   nextStartDate: string,
 *   nextEndDate: string,
 *   formWeek: number,
 *   weekWasManuallyEdited: boolean
 * }} params
 * @returns {number}
 */
export function resolveSpecialWeekNumberOnMetaEdit({
  prevStartDate,
  prevEndDate,
  prevWeek,
  nextStartDate,
  nextEndDate,
  formWeek,
  weekWasManuallyEdited
}) {
  const safeFormWk = normalizeWeekFallback(formWeek) || Number(prevWeek) || 1;
  if (weekWasManuallyEdited) return safeFormWk;

  const datesChanged = nextStartDate !== (prevStartDate || '') || nextEndDate !== (prevEndDate || '');
  if (!datesChanged || !nextStartDate) return safeFormWk;

  return inferPrimaryWeekForDateRange(nextStartDate, nextEndDate, safeFormWk).primaryWeek || safeFormWk;
}
