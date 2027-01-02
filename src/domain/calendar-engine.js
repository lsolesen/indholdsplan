import { getCalendarTrackItems } from './calendar-day-items.js';
import { autoInferVihMetaFromTitle } from './calendar-meta.js';
import { getSpecialWeekCoverageForDate, resolveSpecialDayActiveWindow } from './special-week-coverage.js';

/**
 * Kalendermotor med:
 * - UTC-sikker dato- og ugeberegning (inkl. årsskifte og efterårskloning)
 * - 1-til-1 og 1-til-mange kobling mellem ugeskemaets brikker og fagenes lektioner ("Hvad sker der i huset?")
 * - Præcis overlejrings-detektion (`annotateWeekDisruptions`), så en forstyrrelse i en uge tydeligt viser
 *   hvilke normal-moduler den overskriver — og aldrig dobbelttæller timer!
 */

const DAY_KEYS = ['', 'man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'];
const DAY_LABELS = { man: 'Man', tir: 'Tir', ons: 'Ons', tor: 'Tor', fre: 'Fre', lor: 'Lør', son: 'Søn' };
const MEAL_REGEX = /^(morgenmad|frokost|aftensmad|måltid|pause)$/i;

function getIsoWeekInfo(isoStr) {
  if (!isoStr) return { year: 0, week: 0 };
  const parts = String(isoStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return { year: 0, week: 0 };
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: isoYear, week };
}

export function getIsoWeekNumber(isoStr) {
  return getIsoWeekInfo(isoStr).week || '';
}

/**
 * Kontrollerer om en streng er en komplet, reel ISO-dato (ÅÅÅÅ-MM-DD) med 4-cifret årstal (1900–2099).
 * Bruges bl.a. til at undgå, at browsers indtastnings-events på halve årstal (fx "0002-10-12") udløser gem/re-render.
 */
export function isCompleteIsoDate(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return false;
  const trimmed = isoStr.trim();
  const m = /^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(trimmed);
  if (!m) return false;
  const parts = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return (
    dt.getUTCFullYear() === parts[0] && dt.getUTCMonth() === parts[1] - 1 && dt.getUTCDate() === parts[2]
  );
}

/**
 * Bygger et dansk måneds-kalendergrid (6 ugerækker, mandag–søndag) med ISO-ugenummer til venstre for hver række.
 * @param {number} year
 * @param {number} monthIndex 0–11
 * @returns {Array<{ week: number, days: Array<{ iso: string, day: number, inMonth: boolean, isWeekend: boolean }> }>}
 */
export function buildMonthCalendarGrid(year, monthIndex) {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex, 1));
  const firstDow = firstOfMonth.getUTCDay() || 7;
  const gridStart = new Date(firstOfMonth);
  gridStart.setUTCDate(firstOfMonth.getUTCDate() - (firstDow - 1));

  /** @type {any[]} */
  const weeks = [];
  const cursor = new Date(gridStart);
  for (let w = 0; w < 6; w++) {
    const mondayIso = formatIsoDate(cursor);
    const weekNum = Number(getIsoWeekNumber(mondayIso)) || 0;
    /** @type {any[]} */
    const days = [];
    for (let d = 0; d < 7; d++) {
      const iso = formatIsoDate(cursor);
      const dow = cursor.getUTCDay();
      days.push({
        iso,
        day: cursor.getUTCDate(),
        inMonth: cursor.getUTCMonth() === monthIndex,
        isWeekend: dow === 0 || dow === 6
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    weeks.push({ week: weekNum, days });
  }
  return weeks;
}

function getMondayOfIsoWeek(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Dow - 1));
  const targetMonday = new Date(week1Monday);
  targetMonday.setUTCDate(week1Monday.getUTCDate() + (Number(week) - 1) * 7);
  return targetMonday;
}

function resolveWeekMonday(semester, weekNum) {
  const wk = Number(weekNum);
  const startStr = semester?.startDate || '2027-01-06';
  const endStr = semester?.endDate || '2027-06-27';
  const sParts = startStr.split('-').map(Number);
  const eParts = endStr.split('-').map(Number);

  if (sParts.length === 3 && eParts.length === 3) {
    const startDt = new Date(Date.UTC(sParts[0], sParts[1] - 1, sParts[2]));
    const sDow = startDt.getUTCDay() || 7;
    const cursor = new Date(startDt);
    cursor.setUTCDate(startDt.getUTCDate() - (sDow - 1) - 14);
    const endDt = new Date(Date.UTC(eParts[0], eParts[1] - 1, eParts[2]));
    endDt.setUTCDate(endDt.getUTCDate() + 21);

    while (cursor <= endDt) {
      const info = getIsoWeekInfo(formatIsoDate(cursor));
      if (info.week === wk) return new Date(cursor);
      cursor.setUTCDate(cursor.getUTCDate() + 7);
    }
  }
  const fallbackYear = Number(startStr.slice(0, 4)) || 2027;
  return getMondayOfIsoWeek(fallbackYear, wk);
}

/** @type {Map<string, Record<string, string>>} */
const _weekDatesMapCache = new Map();

export function getWeekDatesMap(semester, weekNum) {
  const cacheKey = `${semester?.startDate || '2027-01-06'}|${semester?.endDate || '2027-06-27'}|${Number(weekNum)}`;
  const hit = _weekDatesMapCache.get(cacheKey);
  if (hit) return hit;
  if (_weekDatesMapCache.size > 600) _weekDatesMapCache.clear();

  const monday = resolveWeekMonday(semester, weekNum);
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 1; i <= 7; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + (i - 1));
    out[DAY_KEYS[i]] = formatIsoDate(d);
  }
  _weekDatesMapCache.set(cacheKey, out);
  return out;
}

export function formatIsoDate(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDanishWeekdayShort(isoStr) {
  if (!isoStr) return '—';
  const parts = String(isoStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '—';
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(d.getTime())) return '—';
  const days = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];
  return days[d.getUTCDay()];
}

export function formatDanishDate(isoStr) {
  if (!isoStr) return '';
  const parts = String(isoStr).split('-');
  if (parts.length !== 3) return isoStr;
  return `${getDanishWeekdayShort(isoStr)} ${parts[2]}/${parts[1]}`;
}

export function formatShortDayMonth(isoStr) {
  if (!isoStr) return '';
  const parts = String(isoStr).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : isoStr;
}

export function checklistItemMatchesWeek(item, weekNum) {
  if (!item || item.archived) return false;
  const w = Number(weekNum);
  const start = Number(item.week || 1);
  const end = Math.max(start, Number(item.weekEnd || start));
  return w >= start && w <= end;
}

function formatChecklistWeekSpan(item) {
  if (!item) return '';
  const start = Number(item.week || 1);
  const end = Math.max(start, Number(item.weekEnd || start));
  return end > start ? `Uge ${start}–${end}` : `Uge ${start}`;
}

export function formatChecklistWeekSpanShort(item) {
  if (!item) return '';
  const start = Number(item.week || 1);
  const end = Math.max(start, Number(item.weekEnd || start));
  return end > start ? `U${start}–${end}` : `U${start}`;
}

function parseTimeToMin(t) {
  const [h, m] = (t || '').split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return h * 60 + (m || 0);
}

function parseRange(timeStr) {
  if (!timeStr) return null;
  const parts = timeStr
    .replace(/\./g, ':')
    .split('-')
    .map((s) => s.trim());
  if (parts.length !== 2) return null;
  const s = parseTimeToMin(parts[0]);
  const e = parseTimeToMin(parts[1]);
  if (s === null || e === null) return null;
  return { start: s, end: e };
}

function rangesOverlap(a, b) {
  if (!a || !b) return false;
  return a.start < b.end && b.start < a.end;
}

export function getDayKeyFromIso(isoStr) {
  if (!isoStr) return '';
  const parts = String(isoStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = d.getUTCDay() || 7;
  return DAY_KEYS[dow] || '';
}

/**
 * Analyserer et ugeskema op imod ugens grundskema (`baseSchedule`):
 * Identificerer hvilke brikker der er indlagte forstyrrelser (`isDisruption`),
 * og hvilke normal-brikker fra grundskemaet der bliver overskrevet (`isOverwritten: true`, `overwrittenBy`),
 * så både ugeskemaet kan vise dem side-om-side OG timeberegningen aldrig dobbelttæller!
 */
export function annotateWeekDisruptions(schedule, baseSchedule = /** @type {any} */ (null)) {
  const list = (schedule || []).map((b) => ({ ...b }));
  if (!baseSchedule || !Array.isArray(baseSchedule) || baseSchedule.length === 0) {
    return list;
  }

  // Kun eksplicitte elev-forstyrrelser (eller tjekliste-indslag) aflyser normalskemaet.
  // Flyttede/duplikerede fagbrikker, måltider og 🔒 lærerbrikker (staffOnly) lægger sig side om side.
  const disruptions = list.filter((b) => {
    if (b.staffOnly || b.type === 'pause') return false;
    if (b.parallelWithNormal === true) return false;
    if (b.isDisruption === false) return false;
    return Boolean(b.isDisruption || b.checklistId);
  });

  if (disruptions.length === 0) return list;

  const disruptionIds = new Set(disruptions.map((d) => d.id));
  for (const d of list) {
    if (disruptionIds.has(d.id)) {
      d._isDisruption = true;
      d._overwrites = [];
    }
  }

  // Markér normal-moduler (undtagen parallelle brikker, lærerbrikker og delvist overlappende måltider),
  // som overlappes med >5 min af en aktiv forstyrrelse
  for (const item of list) {
    if (item._isDisruption || item.parallelWithNormal === true || item.staffOnly) continue;
    const isMeal = item.type === 'pause' && MEAL_REGEX.test((item.title || '').trim());
    const iStart = parseTimeToMin(item.start);
    const iEnd = parseTimeToMin(item.end);
    if (iStart === null || iEnd === null) continue;

    for (const dis of list) {
      if (!dis._isDisruption || dis.day !== item.day) continue;
      const dStart = parseTimeToMin(dis.start);
      const dEnd = parseTimeToMin(dis.end);
      if (dStart === null || dEnd === null) continue;
      const overlap = Math.min(iEnd, dEnd) - Math.max(iStart, dStart);
      if (overlap > 5) {
        if (isMeal) {
          // Notér måltidspause så måltidets minutter ikke tælles som UV-timer i en lang forstyrrelse (fx U-Days 08:45-18:15).
          // Skjul kun selve måltidsbrikken visuelt, hvis forstyrrelsen spænder hen over hele måltidet.
          dis._mealOverlapMin = (dis._mealOverlapMin || 0) + overlap;
          if (dStart <= iStart && dEnd >= iEnd) {
            item._underDisruptionMeal = true;
          }
        } else {
          item._isOverwritten = true;
          item._overwrittenBy = dis.title;
          dis._overwrites.push({ id: item.id, title: item.title, start: item.start, end: item.end });
        }
      }
    }
  }

  return list;
}

/**
 * Beregner konkrete ugenumre (`week`, `weekEnd`) for et touchpoint med relativ timing
 * (fx "2–3 uger før" en begivenhed i uge 18 -> Uge 15–16, eller "1 uge efter" -> Uge 19).
 */
function formatTimeWithPeriod(timeStr) {
  if (!timeStr) return '';
  return `kl. ${timeStr}`;
}

/**
 * Formaterer samlet dato- og tidsspænd for en rejse, temauge eller særlig dag helt rent uden morgen/aften-støj,
 * fx "Ons 16/06 kl. 06:00 → Lør 19/06 kl. 23:30".
 */
export function formatSpecialDateTimeSpan(sw) {
  if (!sw) return '';
  const sDate = sw.startDate ? formatDanishDate(sw.startDate) : '';
  const eDate = sw.endDate ? formatDanishDate(sw.endDate) : '';
  const sTime = sw.startTime ? formatTimeWithPeriod(sw.startTime) : '';
  const eTime = sw.endTime ? formatTimeWithPeriod(sw.endTime) : '';

  if (sDate && eDate) {
    if (sw.startDate === sw.endDate) {
      if (sw.startTime && sw.endTime) {
        return `${sDate} kl. ${sw.startTime}–${sw.endTime}`;
      }
      return `${sDate}${sTime ? ' ' + sTime : ''}`;
    }
    const left = `${sDate}${sTime ? ' ' + sTime : ''}`;
    const right = `${eDate}${eTime ? ' ' + eTime : ''}`;
    return `${left} → ${right}`;
  }
  if (sDate && !eDate) {
    return `Fra ${sDate}${sTime ? ' ' + sTime : ''}`;
  }
  if (!sDate && eDate) {
    return `Til ${eDate}${eTime ? ' ' + eTime : ''}`;
  }
  if (sTime || eTime) {
    return [sTime ? `Start ${sTime}` : '', eTime ? `Slut ${eTime}` : ''].filter(Boolean).join(' → ');
  }
  return sw.dayCount === 7 ? '7 dage (Man–Søn)' : '5 dage (Man–Fre)';
}

/**
 * Normaliserer en post i `weekObj.offDays?.[dayKey]`:
 * - `{ mode: 'alt_program', label: 'Gensynsweekend' }` -> Normalfag udgår, men eleverne har alternativt program (måltider + indlagte brikker bevares!)
 * - `{ mode: 'off_day', label: 'Restitutionsfredag' }` (eller ren streng) -> Eleverne har undervisningsfri / restitutionsdag.
 */
export function normalizeWeekDayModeEntry(rawEntry) {
  if (!rawEntry) return null;
  if (typeof rawEntry === 'string') {
    const lbl = rawEntry.trim();
    if (!lbl) return null;
    // Hvis gammel streng nævner Gensynsweekend, opfat automatisk som alternativt program
    const isAlt = /gensyn|alternativ|afrejse|forberedelse/i.test(lbl);
    return { mode: isAlt ? 'alt_program' : 'off_day', label: lbl };
  }
  if (typeof rawEntry === 'object' && rawEntry.label) {
    return {
      mode: rawEntry.mode === 'alt_program' ? 'alt_program' : 'off_day',
      label: String(rawEntry.label).trim()
    };
  }
  return null;
}

export function computeRelativeTouchpointWeeks(
  anchorWeek,
  relStartOffset,
  relEndOffset = relStartOffset,
  minWeek = 1,
  maxWeek = 53
) {
  const anchor = Number(anchorWeek || 2);
  // Negativ offset = uger FØR (fx -3 til -2 = 2-3 uger før). Positiv = uger EFTER (+1 = 1 uge efter).
  const a = anchor + Number(relStartOffset || 0);
  const b = anchor + Number(relEndOffset ?? relStartOffset ?? 0);
  const wStart = Math.max(minWeek, Math.min(maxWeek, Math.min(a, b)));
  const wEnd = Math.max(wStart, Math.min(maxWeek, Math.max(a, b)));
  return { week: wStart, weekEnd: wEnd };
}

export function formatTouchpointTimingLabel(item) {
  if (!item) return '';
  const baseSpan = formatChecklistWeekSpan(item);
  if (item.timingMode === 'relative' && typeof item.relOffsetStart === 'number') {
    const s = Number(item.relOffsetStart);
    const e = Number(item.relOffsetEnd ?? s);
    if (s < 0 && e < 0) {
      const b1 = Math.abs(e);
      const b2 = Math.abs(s);
      const relTxt =
        b1 === b2
          ? `${b1} uge${b1 === 1 ? '' : 'r'} før`
          : `${Math.min(b1, b2)}–${Math.max(b1, b2)} uger før`;
      return `${relTxt} (${formatChecklistWeekSpanShort(item)})`;
    }
    if (s === 0 && e === 0) return `Selve ugen (${formatChecklistWeekSpanShort(item)})`;
    if (s > 0 && e >= s) {
      const relTxt = s === e ? `${s} uge${s === 1 ? '' : 'r'} efter` : `${s}–${e} uger efter`;
      return `${relTxt} (${formatChecklistWeekSpanShort(item)})`;
    }
  }
  return baseSpan;
}

/**
 * Finder eventuelle `saerlig_dag`-forløb (fx 5. klasses-dag, Familiedag, U-Days), der dækker en given ISO-dato.
 */
function getSpecialDaysForIsoDate(semester, isoDate) {
  if (!semester || !isoDate) return [];
  return (semester.specialWeeks || []).filter((sw) => {
    if (sw.category !== 'saerlig_dag' || !sw.startDate) return false;
    const eDate = sw.endDate || sw.startDate;
    return isoDate >= sw.startDate && isoDate <= eDate;
  });
}

/**
 * Finder rejseuger og temauger fra en ANDEN hoveduge, hvis datospænd dækker `isoDate` i denne normaluge
 * (fx Uge 9-rejser med afrejse fredag i Uge 8 eller hjemkomst mandag i Uge 10).
 */
function getCrossWeekMajorSpecialsForIsoDate(semester, isoDate, currentWeekNum) {
  if (!semester || !isoDate) return [];
  /** @type {any[]} */
  const out = [];
  for (const sw of semester.specialWeeks || []) {
    if (!sw || (sw.category !== 'rejseuge' && sw.category !== 'temauge' && sw.category !== 'hjemmespor'))
      continue;
    if (Number(sw.week) === Number(currentWeekNum)) continue;
    if (!sw.startDate) continue;
    const sIso = sw.startDate;
    const eIso = sw.endDate && sw.endDate >= sIso ? sw.endDate : sIso;
    if (isoDate < sIso || isoDate > eIso) continue;

    const isStart = isoDate === sIso;
    const isEnd = isoDate === eIso;
    const winStart = isStart ? (parseTimeToMin(sw.startTime) ?? 0) : 0;
    const winEnd =
      isEnd && !isStart
        ? (parseTimeToMin(sw.endTime) ?? 24 * 60)
        : isStart && isEnd
          ? (parseTimeToMin(sw.endTime) ?? 24 * 60)
          : 24 * 60;
    const travelKind = isStart ? 'departure' : isEnd ? 'return' : 'overlap';
    const cleanTitle =
      String(sw.title || '')
        .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
        .replace(/\s*\((Rejseuge|Temauge|Hjemmespor)\)\s*$/i, '')
        .trim() || sw.title;
    const timeLabel =
      travelKind === 'departure' && sw.startTime
        ? `kl. ${sw.startTime}`
        : travelKind === 'return' && sw.endTime
          ? `til kl. ${sw.endTime}`
          : '';

    out.push({
      sw,
      winStart,
      winEnd,
      travelKind,
      cleanTitle,
      timeLabel
    });
  }
  return out;
}

/**
 * Samler og projicerer dagens reelle skema for en normaluge (Uge-for-uge, UBAK-statistik & Print):
 * 1) Helligdage (`sem.holidays`) tømmes automatisk for normalundervisning (medmindre `weekObj.activeHolidayDays?.[dayKey]` er slået til).
 * 2) Undervisningsfri dage (`weekObj.offDays?.[dayKey]`, fx `{ fre: 'Gensynsweekend' }`) tømmes automatisk for normalundervisning.
 * 3) Særlige dage (`saerlig_dag`, fx `5. klasses-dag` Man–Tir i Uge 18 eller `Familiedag` Tor i Uge 16):
 *    Hvis `sw.weekIntegration !== 'separate'`, vises sær-dagens egne moduler direkte på ugedagen og erstatter
 *    enten dagskemaet kl. 07–18 (`'replace_daytime'`, standard — bevarer fx Højskoleaften kl. 19) eller hele dagen (`'replace_all'`).
 */
export function buildEffectiveNormalWeekSchedule(
  semester,
  weekObj,
  rawSchedule,
  baseSchedule = /** @type {any} */ (null)
) {
  const annotated = baseSchedule
    ? annotateWeekDisruptions(rawSchedule, baseSchedule)
    : (rawSchedule || []).map((b) => ({ ...b }));
  if (!semester || !weekObj || weekObj.kind !== 'normal') {
    return { blocks: annotated, dayStatusMap: {} };
  }

  const baseBlockIds = new Set(
    (Array.isArray(baseSchedule) ? baseSchedule : []).map((x) => x?.id).filter(Boolean)
  );
  const datesMap = getWeekDatesMap(semester, weekObj.week);
  const semStartIso = isCompleteIsoDate(semester.startDate) ? semester.startDate.trim() : '';
  const semEndIso = isCompleteIsoDate(semester.endDate) ? semester.endDate.trim() : '';
  const holidayMap = new Map((semester.holidays || []).map((h) => [h.date, h.name]));
  const offDays = weekObj.offDays || {};
  const activeHolidayDays = weekObj.activeHolidayDays || {};
  const dayStatusMap = {};

  for (const dk of ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']) {
    const iso = datesMap[dk];
    if (!iso) continue;
    if ((semStartIso && iso < semStartIso) || (semEndIso && iso > semEndIso)) {
      dayStatusMap[dk] = {
        kind: 'outside_semester',
        label: semStartIso && iso < semStartIso ? 'Før kursusstart' : 'Efter kursusslut',
        isoDate: iso
      };
      continue;
    }
    const holName = holidayMap.get(iso) || '';
    const dayModeEntry = normalizeWeekDayModeEntry(offDays[dk]);
    const specialDays = getSpecialDaysForIsoDate(semester, iso).filter(
      (sd) => (sd.weekIntegration || 'replace_daytime') !== 'separate'
    );
    const crossTrips = getCrossWeekMajorSpecialsForIsoDate(semester, iso, weekObj.week);

    if (specialDays.length > 0) {
      const sd = specialDays[0];
      const sdWin = resolveSpecialDayActiveWindow(sd, iso);
      const sdCols = buildDateRangeColumns(sd.startDate, sd.endDate);
      const normSdSched = sdCols ? normalizeScheduleForColumns(sd.schedule || [], sdCols) : sd.schedule || [];
      const dayMods = normSdSched.filter((sb) => sb.day === iso || sb.day === dk);
      const baseShort = sd.title.replace(/\s*\([^)]*\)\s*$/g, '').trim();
      const timeHint =
        sdWin.winStart > 8 * 60 + 30 && sd.startTime
          ? ` (fra ${sd.startTime})`
          : sdWin.winEnd < 15 * 60 && sd.endTime
            ? ` (til ${sd.endTime})`
            : '';
      dayStatusMap[dk] = {
        kind: 'special_day',
        label: `${sd.title}${timeHint}`,
        shortLabel: `${baseShort}${timeHint}`,
        icon: sd.icon || '⭐',
        specialWeekId: sd.id,
        integration: sd.weekIntegration || 'replace_daytime',
        isoDate: iso,
        winStart: sdWin.winStart,
        winEnd: sdWin.winEnd,
        dayMods,
        specialDayObj: sd
      };
    } else if (crossTrips.length > 0) {
      const minWinStart = Math.min(...crossTrips.map((x) => x.winStart));
      const maxWinEnd = Math.max(...crossTrips.map((x) => x.winEnd));
      const firstTrip = crossTrips[0];
      const prefixWord =
        firstTrip.travelKind === 'return'
          ? 'Afslutning'
          : firstTrip.travelKind === 'departure'
            ? 'Opstart'
            : 'Særprogram';
      const hasMultipleOrHome =
        crossTrips.length > 1 || crossTrips.some((x) => x.sw.category === 'hjemmespor');
      dayStatusMap[dk] = {
        kind: 'cross_week_travel',
        travelKind: firstTrip.travelKind,
        winStart: minWinStart,
        winEnd: maxWinEnd,
        isoDate: iso,
        icon: hasMultipleOrHome
          ? '🗓️'
          : firstTrip.sw.icon || (firstTrip.sw.category === 'rejseuge' ? '✈️' : '🎭'),
        specialWeekId: firstTrip.sw.id,
        targetWeekNum: firstTrip.sw.week,
        label: crossTrips
          .map(
            (x) =>
              `${prefixWord} (Uge ${x.sw.week}): ${x.cleanTitle}${x.timeLabel ? ` (${x.timeLabel})` : ''}`
          )
          .join(' · '),
        shortLabel:
          crossTrips.length === 1
            ? `${prefixWord}: ${firstTrip.cleanTitle}`
            : `Uge ${firstTrip.sw.week} (${crossTrips.length} forløb)`,
        items: crossTrips
      };
    } else if (dayModeEntry) {
      dayStatusMap[dk] = {
        kind: dayModeEntry.mode, // 'alt_program' | 'off_day'
        label: dayModeEntry.label,
        isoDate: iso,
        holidayName: holName
      };
    } else if (holName && !activeHolidayDays[dk]) {
      dayStatusMap[dk] = { kind: 'holiday', label: holName, isoDate: iso, holidayName: holName };
    }
  }

  /** @type {any[]} */
  const outBlocks = [];

  for (const b of annotated) {
    const st = dayStatusMap[b.day];
    if (!st) {
      outBlocks.push(b);
      continue;
    }

    const isExplicitSpecialModeBlock = Boolean(
      b._isDisruption || (b.keepOnOffDay && !baseBlockIds.has(b.id))
    );

    if (st.kind === 'cross_week_travel') {
      const sMin = parseTimeToMin(b.start) ?? 0;
      const eMin = parseTimeToMin(b.end) ?? sMin + 60;
      const overlapsTravel = sMin < st.winEnd && st.winStart < eMin;
      if (!overlapsTravel) {
        outBlocks.push(b);
      }
      continue;
    }

    if (st.kind === 'holiday' || st.kind === 'off_day' || st.kind === 'outside_semester') {
      if (isExplicitSpecialModeBlock) {
        outBlocks.push({ ...b, _overwrites: [], _mealOverlapMin: 0 });
      }
      continue;
    }

    if (st.kind === 'alt_program') {
      const isMeal = b.type === 'pause' && MEAL_REGEX.test((b.title || '').trim());
      if (isExplicitSpecialModeBlock) {
        outBlocks.push({ ...b, _overwrites: [] });
      } else if (isMeal) {
        outBlocks.push({ ...b, _underDisruptionMeal: false });
      }
      continue;
    }

    if (st.kind === 'special_day') {
      const mode = st.integration; // 'replace_daytime' | 'replace_all'
      const sMin = parseTimeToMin(b.start) ?? 0;
      const eMin = parseTimeToMin(b.end) ?? sMin + 60;
      const bRange = { start: sMin, end: eMin };
      const activeWin = { start: st.winStart ?? 0, end: st.winEnd ?? 18 * 60 };
      const isMeal = b.type === 'pause' && MEAL_REGEX.test((b.title || '').trim());
      const sdMods = st.dayMods || [];
      const overlapsAnySdMod = sdMods.some((sb) =>
        rangesOverlap(bRange, { start: parseTimeToMin(sb.start) ?? 0, end: parseTimeToMin(sb.end) ?? 0 })
      );
      const overlapsSdEveningStudentMod =
        mode === 'replace_daytime' &&
        sMin >= 18 * 60 &&
        sdMods.some(
          (sb) =>
            !sb.staffOnly &&
            sb.type !== 'pause' &&
            rangesOverlap(bRange, { start: parseTimeToMin(sb.start) ?? 0, end: parseTimeToMin(sb.end) ?? 0 })
        );

      if (b._isDisruption) {
        const keptOverwrites = (b._overwrites || []).filter((ov) => {
          const ovS = parseTimeToMin(ov.start) ?? 0;
          const ovE = parseTimeToMin(ov.end) ?? ovS + 60;
          return !rangesOverlap({ start: ovS, end: ovE }, activeWin);
        });
        outBlocks.push({ ...b, _overwrites: keptOverwrites });
      } else if (isMeal) {
        if (!overlapsAnySdMod) outBlocks.push(b);
      } else if (!rangesOverlap(bRange, activeWin) && !overlapsSdEveningStudentMod) {
        outBlocks.push(b);
      }
    }
  }

  // Indsæt særdagens egne moduler direkte på de berørte ugedage
  for (const [dk, st] of Object.entries(dayStatusMap)) {
    if (st.kind !== 'special_day') continue;
    const sd = st.specialDayObj;
    const dayMods = st.dayMods || [];
    for (const sb of dayMods) {
      outBlocks.push({
        ...JSON.parse(JSON.stringify(sb)),
        id: `sdproj::${sd.id}::${sb.id}`,
        day: dk,
        _fromSpecialDayId: sd.id,
        _fromSpecialDayTitle: sd.title,
        _fromSpecialDayIcon: sd.icon || '⭐'
      });
    }
  }

  return { blocks: outBlocks, dayStatusMap };
}

function getMatchingSpecialWeekBlocksForDate(
  sw,
  isoDate,
  offeringGroup,
  offeringTitle = '',
  scheduleBlockTitle = ''
) {
  if (!sw || !isoDate || !Array.isArray(sw.schedule) || sw.schedule.length === 0) return [];
  const dayKey = getDayKeyFromIso(isoDate);
  const sdCols = buildDateRangeColumns(sw.startDate, sw.endDate);
  const normSched = sdCols ? normalizeScheduleForColumns(sw.schedule, sdCols) : sw.schedule;
  return normSched.filter((sb) => {
    if (!sb || sb.staffOnly || sb.type === 'pause') return false;
    if (sb.day !== isoDate && sb.day !== dayKey) return false;
    return blockMatchesOfferingGroup(sb.title, offeringGroup, offeringTitle, scheduleBlockTitle);
  });
}

function blockMatchesOfferingGroup(blockTitle, offeringGroup, offeringTitle = '', scheduleBlockTitle = '') {
  const t = (blockTitle || '').toLowerCase().trim();
  if (!t) return false;

  if (offeringGroup === 'idraet_b1') {
    return t === 'idræt 1' || t === 'idræt blok 1' || t === 'blok 1';
  }
  if (offeringGroup === 'idraet_b2') {
    return t === 'idræt 2' || t === 'idræt blok 2' || t === 'blok 2';
  }
  if (offeringGroup === 'kompetence') {
    return t === 'kompetencefag' || t === 'kompetence';
  }
  if (offeringGroup === 'inspiration') {
    return t === 'inspirationsfag' || t === 'inspiration';
  }
  if (offeringGroup === 'dgl') {
    return t === 'dgl' || t === 'det gælder livet' || t.startsWith('det gælder livet');
  }

  if (offeringGroup === 'faelles') {
    const explicit =
      scheduleBlockTitle && scheduleBlockTitle !== 'auto' ? scheduleBlockTitle.toLowerCase().trim() : '';
    const target = explicit || (offeringTitle || '').toLowerCase().trim();

    if (!target) {
      return [
        'morgensamling',
        'connected',
        'fællessang',
        'fælles rytme',
        'fælles fredag',
        'højskoleaften',
        'fællesmøde',
        'teammøde',
        'fagfordybelse',
        'buffer'
      ].includes(t);
    }
    return t === target;
  }

  return false;
}

/**
 * Finder den strukturelle kobling mellem en skemabrik i en konkret uge og indholdsplanens fag/hold på netop den dato:
 * - `kind: 'single'`   -> 1-til-1 Fællesfag (fx Højskoleaften, Fællessang, Connected, Morgensamling, Fællesmøde, Teammøde, Fælles Rytme)
 * - `kind: 'parallel'` -> 1-til-Mange Holdblokke (fx DGL-holdene, Idræt 1-holdene, Idræt 2-holdene, Kompetencefagene, Inspirationsfagene)
 */
/**
 * @param {{ start: number, end: number } | null} a
 * @param {{ start: number, end: number } | null} b
 * @returns {number}
 */
function getOverlapMinutes(a, b) {
  if (!a || !b) return 0;
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

export function resolveScheduleBlockLink(
  semester,
  weekNum,
  block,
  scheduleBlocks = /** @type {any[] | null} */ (null)
) {
  if (!semester || !block || block.type === 'pause' || block._isDisruption) return null;
  const datesMap = getWeekDatesMap(semester, weekNum);
  const isoDate = isCompleteIsoDate(block.day) ? block.day : datesMap[block.day];
  if (!isoDate) return null;

  const periodsMap = new Map((semester.periods || []).map((p) => [p.id, p]));
  const activeOfferings = (semester.offerings || []).filter((o) => {
    if (o.archived) return false;
    const p = periodsMap.get(o.periodId);
    if (p && (Number(weekNum) < Number(p.startWeek) || Number(weekNum) > Number(p.endWeek))) {
      return false;
    }
    return blockMatchesOfferingGroup(block.title, o.group, o.title, o.scheduleBlockTitle || '');
  });

  if (activeOfferings.length === 0) return null;

  const blkStart = parseTimeToMin(block.start);
  const blkEnd = parseTimeToMin(block.end);
  const blkRange = blkStart !== null && blkEnd !== null ? { start: blkStart, end: blkEnd } : null;

  /** @type {any[]} */
  let rawWeekBlocks = [];
  if (Array.isArray(scheduleBlocks)) {
    rawWeekBlocks = scheduleBlocks;
  } else {
    const wObj = (semester.weeks || []).find((w) => Number(w.week) === Number(weekNum)) || null;
    const tpls = semester.scheduleTemplates || [];
    const tplMatch = wObj ? tpls.find((t) => t.id === wObj.scheduleTemplateId) || null : null;
    rawWeekBlocks =
      wObj && Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0
        ? wObj.overrideSchedule
        : (tplMatch && tplMatch.schedule) || tpls[0]?.schedule || semester.baseSchedule || [];
  }

  const candidateDayBlocks = rawWeekBlocks.filter(
    (b) => b && b.day === block.day && b.type !== 'pause' && !b._isDisruption && !b._isOverwritten
  );
  const hasCurrentInCandidates = candidateDayBlocks.some(
    (b) =>
      b === block ||
      (block.id && b.id === block.id) ||
      (b.day === block.day &&
        b.start === block.start &&
        b.end === block.end &&
        String(b.title || '') === String(block.title || ''))
  );
  if (!hasCurrentInCandidates) candidateDayBlocks.push(block);

  const findMatchingLesson = (offering) => {
    const sameDayLessons = (offering.lessons || []).filter(
      (l) => !l.archived && !l.benched && l.date === isoDate
    );
    if (sameDayLessons.length === 0) return null;

    const matchingDayBlocks = candidateDayBlocks.filter((cand) =>
      blockMatchesOfferingGroup(cand.title, offering.group, offering.title, offering.scheduleBlockTitle || '')
    );

    if (matchingDayBlocks.length <= 1) {
      if (sameDayLessons.length === 1) return sameDayLessons[0];
      const exactMatch = blkRange
        ? sameDayLessons.find((l) => {
            const r = parseRange(l.time);
            return Boolean(r && r.start === blkRange.start && r.end === blkRange.end);
          })
        : null;
      if (exactMatch) return exactMatch;
      const overlapMatch = blkRange
        ? sameDayLessons.find((l) => rangesOverlap(parseRange(l.time), blkRange))
        : null;
      return overlapMatch || sameDayLessons[0];
    }

    const sortedBlocks = [...matchingDayBlocks].sort((a, b2) => {
      const sa = parseTimeToMin(a.start) ?? 0;
      const sb = parseTimeToMin(b2.start) ?? 0;
      if (sa !== sb) return sa - sb;
      const ea = parseTimeToMin(a.end) ?? 0;
      const eb = parseTimeToMin(b2.end) ?? 0;
      if (ea !== eb) return ea - eb;
      return String(a.id || '').localeCompare(String(b2.id || ''));
    });
    const sortedLessons = [...sameDayLessons].sort((a, b2) => {
      const ra = parseRange(a.time);
      const rb = parseRange(b2.time);
      const sa = ra ? ra.start : 9999;
      const sb = rb ? rb.start : 9999;
      if (sa !== sb) return sa - sb;
      return String(a.id || '').localeCompare(String(b2.id || ''));
    });

    /** @type {Map<number, any>} */
    const assignedByBlockIdx = new Map();
    /** @type {Set<string>} */
    const usedLessonKeys = new Set();
    const getLessonKey = (l, idx) => String(l.id || `idx_${idx}`);

    sortedBlocks.forEach((bk, bi) => {
      const bs = parseTimeToMin(bk.start);
      const be = parseTimeToMin(bk.end);
      if (bs === null || be === null) return;
      for (let li = 0; li < sortedLessons.length; li++) {
        const l = sortedLessons[li];
        const lKey = getLessonKey(l, li);
        if (usedLessonKeys.has(lKey)) continue;
        const lr = parseRange(l.time);
        if (lr && lr.start === bs && lr.end === be) {
          assignedByBlockIdx.set(bi, l);
          usedLessonKeys.add(lKey);
          break;
        }
      }
    });

    sortedBlocks.forEach((bk, bi) => {
      if (assignedByBlockIdx.has(bi)) return;
      const bs = parseTimeToMin(bk.start);
      const be = parseTimeToMin(bk.end);
      if (bs === null || be === null) return;
      const br = { start: bs, end: be };
      let bestLi = -1;
      let bestOv = 0;
      for (let li = 0; li < sortedLessons.length; li++) {
        const l = sortedLessons[li];
        const lKey = getLessonKey(l, li);
        if (usedLessonKeys.has(lKey)) continue;
        const ov = getOverlapMinutes(parseRange(l.time), br);
        if (ov > bestOv) {
          bestOv = ov;
          bestLi = li;
        }
      }
      if (bestLi !== -1) {
        const chosen = sortedLessons[bestLi];
        assignedByBlockIdx.set(bi, chosen);
        usedLessonKeys.add(getLessonKey(chosen, bestLi));
      }
    });

    sortedBlocks.forEach((_bk, bi) => {
      if (assignedByBlockIdx.has(bi)) return;
      for (let li = 0; li < sortedLessons.length; li++) {
        const l = sortedLessons[li];
        const lKey = getLessonKey(l, li);
        if (usedLessonKeys.has(lKey)) continue;
        if (!parseRange(l.time)) {
          assignedByBlockIdx.set(bi, l);
          usedLessonKeys.add(lKey);
          break;
        }
      }
    });

    const targetBlockIdx = sortedBlocks.findIndex(
      (bk) =>
        bk === block ||
        (block.id && bk.id === block.id) ||
        (bk.day === block.day &&
          bk.start === block.start &&
          bk.end === block.end &&
          String(bk.title || '') === String(block.title || ''))
    );
    if (targetBlockIdx === -1) return null;
    return assignedByBlockIdx.get(targetBlockIdx) || null;
  };

  if (activeOfferings.length === 1 && activeOfferings[0].group === 'faelles') {
    const offering = activeOfferings[0];
    return {
      kind: 'single',
      isoDate,
      offering,
      lesson: findMatchingLesson(offering)
    };
  }

  return {
    kind: 'parallel',
    isoDate,
    blockTitle: block.title,
    items: activeOfferings.map((off) => ({
      offering: off,
      lesson: findMatchingLesson(off)
    }))
  };
}

export function getAvailableScheduleBlockTitles(semester) {
  const defaults = [
    'Morgensamling',
    'Connected',
    'Fællessang',
    'Fælles Rytme',
    'Højskoleaften',
    'Fællesmøde',
    'Teammøde',
    'Fagfordybelse',
    'BUFFER'
  ];
  const fromSched = new Set(defaults);
  const templates = semester?.scheduleTemplates || [];
  const base = templates[0]?.schedule || semester?.baseSchedule || [];
  for (const b of base) {
    if (b.type !== 'pause' && b.title) {
      const low = b.title.toLowerCase().trim();
      if (!['idræt 1', 'idræt 2', 'kompetencefag', 'inspirationsfag', 'dgl'].includes(low)) {
        fromSched.add(b.title.trim());
      }
    }
  }
  return [...fromSched];
}

function buildSemesterScheduleLookup(semester) {
  const templates = semester.scheduleTemplates || [];
  return {
    weeksMap: new Map((semester.weeks || []).map((w) => [w.week, w])),
    templates,
    defaultSched: templates[0]?.schedule || semester.baseSchedule || []
  };
}

function resolveWeekBaseAndOverride(lookup, wObj) {
  const tpl = lookup.templates.find((t) => t.id === wObj.scheduleTemplateId);
  const baseSched = (tpl && tpl.schedule) || lookup.defaultSched;
  const hasOverride = Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0;
  return { baseSched, hasOverride };
}

export function generateLessonsForOffering(semester, offering) {
  const period = (semester.periods || []).find((p) => p.id === offering.periodId);
  if (!period) return [];

  const schedLookup = buildSemesterScheduleLookup(semester);
  const { weeksMap } = schedLookup;
  const targetBlock = offering.scheduleBlockTitle || '';

  const existingDates = new Set(
    (offering.lessons || []).filter((l) => !l.archived && !l.benched).map((l) => `${l.date}|${l.time}`)
  );

  const defaultTeachers = offering.teachers ? [...offering.teachers] : [];
  const defaultTeacher = defaultTeachers[0] || '';
  /** @type {any[]} */
  const generated = [];

  const pushSlot = (iso, timeStr) => {
    if (!iso || iso < semester.startDate || iso > semester.endDate) return;
    if (existingDates.has(`${iso}|${timeStr}`)) return;
    existingDates.add(`${iso}|${timeStr}`);
    generated.push({
      id: `les-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: iso,
      time: timeStr,
      teacher: defaultTeacher,
      teachers: defaultTeachers.length ? [defaultTeachers[0]] : [],
      status: 'ide',
      title: '',
      content: '',
      songs: '',
      cancelled: false,
      cancelReason: '',
      ubakPct: Number(offering.ubakPct || 20),
      archived: false
    });
  };

  for (let wk = Number(period.startWeek); wk <= Number(period.endWeek); wk++) {
    const wObj = weeksMap.get(wk);
    if (!wObj) continue;

    const datesMap = getWeekDatesMap(semester, wk);

    // Inddrag almindelige fagbrikker der er lagt eksplicit ind i en temauge, rejseuge eller særlig dag
    for (const dk of ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']) {
      const dIso = datesMap[dk];
      if (!dIso) continue;
      const cov = getSpecialWeekCoverageForDate(semester.specialWeeks, dIso, null, wObj);
      if (!cov?.sw) continue;
      const swMatches = getMatchingSpecialWeekBlocksForDate(
        cov.sw,
        dIso,
        offering.group,
        offering.title,
        targetBlock
      ).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
      for (const sb of swMatches) {
        if (sb.start && sb.end) pushSlot(dIso, `${sb.start}-${sb.end}`);
      }
    }

    // Dato-først: Spring kun normal-grundskemaet over hvis ALLE 5 hverdage Man–Fre faktisk er dækket af rejseuge/temauge!
    const weekdaysCovered = ['man', 'tir', 'ons', 'tor', 'fre'].every((dk) => {
      const dIso = datesMap[dk];
      if (!dIso) return true;
      const cov = getSpecialWeekCoverageForDate(semester.specialWeeks, dIso, null, wObj);
      return Boolean(cov && (cov.kind === 'rejseuge' || cov.kind === 'temauge'));
    });
    if (weekdaysCovered) continue;

    const { baseSched, hasOverride } = resolveWeekBaseAndOverride(schedLookup, wObj);
    const activeSched = hasOverride ? annotateWeekDisruptions(wObj.overrideSchedule, baseSched) : baseSched;

    const activeMatching = activeSched
      .filter(
        (b) =>
          !b._isDisruption && blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
      )
      .sort((a, b) => DAY_KEYS.indexOf(a.day) - DAY_KEYS.indexOf(b.day) || a.start.localeCompare(b.start));

    const baseMatching = baseSched
      .filter((b) => blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock))
      .sort((a, b) => DAY_KEYS.indexOf(a.day) - DAY_KEYS.indexOf(b.day) || a.start.localeCompare(b.start));

    for (const blk of activeMatching) {
      const iso = datesMap[blk.day];
      const bRange = { start: parseTimeToMin(blk.start) ?? 0, end: parseTimeToMin(blk.end) ?? 0 };
      const cov = getSpecialWeekCoverageForDate(semester.specialWeeks, iso, bRange, wObj);
      if (cov && (cov.kind === 'rejseuge' || cov.kind === 'temauge') && cov.source === 'specialuge') continue;
      pushSlot(iso, `${blk.start}-${blk.end}`);
    }

    if (hasOverride && activeMatching.length < baseMatching.length) {
      for (const bs of baseMatching) {
        const bRange = { start: parseTimeToMin(bs.start), end: parseTimeToMin(bs.end) };
        const stillPresent = activeMatching.some(
          (am) =>
            am.day === bs.day &&
            rangesOverlap(bRange, { start: parseTimeToMin(am.start), end: parseTimeToMin(am.end) })
        );
        if (stillPresent) continue;
        const iso = datesMap[bs.day];
        const cov = getSpecialWeekCoverageForDate(semester.specialWeeks, iso, bRange, wObj);
        if (cov && (cov.kind === 'rejseuge' || cov.kind === 'temauge') && cov.source === 'specialuge')
          continue;
        pushSlot(iso, `${bs.start}-${bs.end}`);
      }
    }
  }

  return generated.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

export function calculatePeriodBlockCounts(semester) {
  const holidayMap = new Map((semester.holidays || []).map((h) => [h.date, h.name]));
  const schedLookup = buildSemesterScheduleLookup(semester);
  const { weeksMap } = schedLookup;

  /** @type {any[]} */
  const results = [];
  for (const p of semester.periods || []) {
    for (const grp of p.groups || []) {
      let sessions = 0;
      let hours = 0;
      for (let wk = Number(p.startWeek); wk <= Number(p.endWeek); wk++) {
        const wObj = weeksMap.get(wk);
        if (!wObj) continue;

        const { baseSched, hasOverride } = resolveWeekBaseAndOverride(schedLookup, wObj);
        const rawWeekSched = hasOverride ? wObj.overrideSchedule : baseSched;
        const { blocks: activeSched } = buildEffectiveNormalWeekSchedule(
          semester,
          wObj,
          rawWeekSched,
          hasOverride ? baseSched : null
        );

        const datesMap = getWeekDatesMap(semester, wk);
        for (const blk of activeSched) {
          if (blk._isOverwritten || blk._isDisruption || blk._fromSpecialDayId) continue;
          if (!blockMatchesOfferingGroup(blk.title, grp, '', '')) continue;
          const iso = datesMap[blk.day];
          if (!iso || holidayMap.has(iso) || iso < semester.startDate || iso > semester.endDate) continue;

          const sMin = parseTimeToMin(blk.start);
          const eMin = parseTimeToMin(blk.end);
          if (sMin !== null && eMin !== null && eMin > sMin) {
            if (getSpecialWeekCoverageForDate(semester.specialWeeks, iso, { start: sMin, end: eMin }, wObj)) {
              continue;
            }
            sessions++;
            hours += (eMin - sMin) / 60;
          }
        }
      }
      results.push({
        periodId: p.id,
        periodName: p.name,
        startWeek: p.startWeek,
        endWeek: p.endWeek,
        group: grp,
        sessions,
        hours: Math.round(hours * 100) / 100
      });
    }
  }
  return results;
}

export function analyzeOfferingSchedule(semester, offering, activeLessons, periodObj) {
  const lessonAlerts = new Map();
  /** @type {any[]} */
  const unplannedEvents = [];

  const holidayMap = new Map((semester.holidays || []).map((h) => [h.date, h.name]));
  const templates = semester.scheduleTemplates || [];
  const defaultSchedule = templates[0]?.schedule || semester.baseSchedule || [];
  const weeksMap = new Map((semester.weeks || []).map((w) => [w.week, w]));
  const targetBlock = offering.scheduleBlockTitle || '';

  const getBaseForWeek = (wObj) => {
    if (!wObj) return defaultSchedule;
    const tpl = templates.find((t) => t.id === wObj.scheduleTemplateId);
    return (tpl && tpl.schedule) || defaultSchedule;
  };

  for (const les of activeLessons || []) {
    if (!les.date) continue;

    const wk = getIsoWeekNumber(les.date);
    const wObj = weeksMap.get(wk);
    const dayKey = getDayKeyFromIso(les.date);

    const dayModeEntry =
      wObj && dayKey && wObj.offDays ? normalizeWeekDayModeEntry(wObj.offDays[dayKey]) : null;
    if (dayModeEntry) {
      lessonAlerts.set(les.id, {
        type: 'auto_cancelled',
        source: dayModeEntry.mode === 'alt_program' ? 'alt_program' : 'fridag',
        text:
          dayModeEntry.mode === 'alt_program'
            ? `Normalfag udgår (Alternativt program: ${dayModeEntry.label})`
            : `Undervisningsfri: ${dayModeEntry.label}`
      });
      continue;
    }

    if (holidayMap.has(les.date) && !(wObj?.activeHolidayDays && dayKey && wObj.activeHolidayDays[dayKey])) {
      lessonAlerts.set(les.id, {
        type: 'auto_cancelled',
        source: 'helligdag',
        text: `Helligdag: ${holidayMap.get(les.date)}`
      });
      continue;
    }

    const lesRange = parseRange(les.time);

    // Dato-først tjek: Aflys KUN hvis selve datoen (og evt. tidspunktet) faktisk er dækket af rejseuge, temauge eller særlig dag
    // — og forløbet IKKE selv har lagt en matchende fagbrik ind i samme tidsrum!
    const dateCoverage = getSpecialWeekCoverageForDate(semester.specialWeeks, les.date, lesRange, wObj);
    if (dateCoverage) {
      const hasExplicitSwBlock =
        Boolean(dateCoverage.sw) &&
        getMatchingSpecialWeekBlocksForDate(
          dateCoverage.sw,
          les.date,
          offering.group,
          offering.title,
          targetBlock
        ).some((sb) => {
          if (!lesRange) return true;
          const sbRange = { start: parseTimeToMin(sb.start) ?? 0, end: parseTimeToMin(sb.end) ?? 0 };
          return rangesOverlap(lesRange, sbRange);
        });
      if (!hasExplicitSwBlock) {
        lessonAlerts.set(les.id, {
          type: 'auto_cancelled',
          source: dateCoverage.source,
          text: dateCoverage.text
        });
      }
      continue;
    }

    if (!wObj || !dayKey || !lesRange) continue;

    const baseSched = getBaseForWeek(wObj);

    if (Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0) {
      const annotated = annotateWeekDisruptions(wObj.overrideSchedule, baseSched);
      const sameDayBlocks = annotated.filter((b) => b.day === dayKey);
      const baseMine = baseSched.filter((b) =>
        blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
      );
      const inOverride = sameDayBlocks.find(
        (b) =>
          !b._isDisruption &&
          !b._isOverwritten &&
          blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock) &&
          rangesOverlap(lesRange, { start: parseTimeToMin(b.start), end: parseTimeToMin(b.end) })
      );

      const overlappingDisruption = inOverride
        ? null
        : sameDayBlocks.find((b) => {
            if (b._isOverwritten || b.staffOnly) return false;
            if (b.type === 'pause' || b.type === 'praktisk') return false;
            if (
              !b._isDisruption &&
              blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
            )
              return false;
            const bRange = { start: parseTimeToMin(b.start), end: parseTimeToMin(b.end) };
            return rangesOverlap(lesRange, bRange);
          });

      if (overlappingDisruption) {
        lessonAlerts.set(les.id, {
          type: 'auto_cancelled',
          source: 'forstyrrelse',
          text: `Overskrevet af: ${overlappingDisruption.title} (${overlappingDisruption.start}–${overlappingDisruption.end})`
        });
        continue;
      }
      const inBase = baseMine.find(
        (b) =>
          b.day === dayKey &&
          rangesOverlap(lesRange, { start: parseTimeToMin(b.start), end: parseTimeToMin(b.end) })
      );

      if (inBase && !inOverride) {
        const overMine = annotated.filter(
          (b) =>
            !b._isDisruption &&
            !b._isOverwritten &&
            blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
        );
        const movedTarget = overMine.find(
          (os) => !baseMine.some((bm) => bm.day === os.day && bm.start === os.start)
        );
        lessonAlerts.set(les.id, {
          type: 'auto_cancelled',
          source: 'skemaaendring',
          text: movedTarget
            ? `Skemaændring: Modulet er flyttet til ${DAY_LABELS[movedTarget.day]} ${movedTarget.start}–${movedTarget.end}`
            : `Skemaændring: Modulet udgår i uge ${wk}${wObj.notes ? ` (${wObj.notes})` : ''}`
        });
        continue;
      }

      if (inOverride && !inBase) {
        lessonAlerts.set(les.id, {
          type: 'moved',
          text: `Flyttet skematid i uge ${wk} (${DAY_LABELS[dayKey]} ${inOverride.start}–${inOverride.end})`
        });
      }
    }
  }

  const pStart = periodObj ? Number(periodObj.startWeek) : 1;
  const pEnd = periodObj ? Number(periodObj.endWeek) : 53;

  for (const wObj of semester.weeks || []) {
    if (wObj.week < pStart || wObj.week > pEnd || wObj.kind !== 'normal') continue;
    if (!Array.isArray(wObj.overrideSchedule) || wObj.overrideSchedule.length === 0) continue;

    const baseSched = getBaseForWeek(wObj);
    const annotated = annotateWeekDisruptions(wObj.overrideSchedule, baseSched);
    const baseMine = baseSched.filter((b) =>
      blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
    );
    const overMine = annotated.filter(
      (b) =>
        !b._isDisruption &&
        !b._isOverwritten &&
        blockMatchesOfferingGroup(b.title, offering.group, offering.title, targetBlock)
    );
    const datesMap = getWeekDatesMap(semester, wObj.week);

    for (const bs of baseMine) {
      const bRange = { start: parseTimeToMin(bs.start), end: parseTimeToMin(bs.end) };
      const stillThere = overMine.some(
        (os) =>
          os.day === bs.day &&
          rangesOverlap(bRange, { start: parseTimeToMin(os.start), end: parseTimeToMin(os.end) })
      );
      if (stillThere) continue;

      const iso = datesMap[bs.day];
      if (!iso) continue;
      if (wObj.offDays && normalizeWeekDayModeEntry(wObj.offDays[bs.day])) continue;
      if (holidayMap.has(iso) && !(wObj.activeHolidayDays && wObj.activeHolidayDays[bs.day])) continue;

      const hasLesson = (activeLessons || []).some(
        (l) => l.date === iso && rangesOverlap(parseRange(l.time), bRange)
      );
      if (hasLesson) continue;

      const replacer = annotated.find(
        (b) =>
          b.day === bs.day &&
          b._isDisruption &&
          rangesOverlap(bRange, { start: parseTimeToMin(b.start), end: parseTimeToMin(b.end) })
      );
      const movedTarget = overMine.find(
        (os) => !baseMine.some((bm) => bm.day === os.day && bm.start === os.start)
      );

      unplannedEvents.push({
        wk: wObj.week,
        date: iso,
        time: `${bs.start}-${bs.end}`,
        kind: movedTarget ? 'moved_slot' : 'displaced',
        title: movedTarget
          ? `Faget er flyttet i uge ${wObj.week}: normalt ${DAY_LABELS[bs.day]} ${bs.start}–${bs.end} → nu ${DAY_LABELS[movedTarget.day]} ${movedTarget.start}–${movedTarget.end}`
          : replacer
            ? `Aflyst i skema (${DAY_LABELS[bs.day]} ${bs.start}–${bs.end}) — overskrevet af: ${replacer.title}`
            : `Aflyst i skema (${DAY_LABELS[bs.day]} ${bs.start}–${bs.end}) — udgår i uge ${wObj.week}`,
        detail: replacer
          ? `${replacer.start}–${replacer.end}${replacer.note ? ' · ' + replacer.note : ''}`
          : wObj.notes || ''
      });
    }
  }

  return { lessonAlerts, unplannedEvents };
}

export function isLessonEffectivelyCancelled(les, alert) {
  if (!les) return false;
  if (les.cancelled) return true;
  if (alert?.type === 'auto_cancelled' && !les.ignoreAutoCancel) return true;
  return false;
}

export function cloneSemesterData(sourceSemester, newId, newTitle, newStartDate, newEndDate) {
  const copy = JSON.parse(JSON.stringify(sourceSemester));
  copy.id = newId;
  copy.title = newTitle;
  copy.startDate = newStartDate;
  copy.endDate = newEndDate;
  copy.approvalDates = 'Afventer forstander-godkendelse';
  copy.snapshots = [];
  copy.flyttedage = [];
  copy.teacherEmploymentOverrides = {};
  delete copy.teacherEmploymentOverridesUpdatedAt;
  if (copy.fagcafeShare && typeof copy.fagcafeShare === 'object') {
    copy.fagcafeShare = {
      enabled: false,
      shareId: '',
      activePeriodIds: [],
      enabledGroups: Array.isArray(copy.fagcafeShare.enabledGroups)
        ? [...copy.fagcafeShare.enabledGroups]
        : ['inspiration'],
      updatedAt: new Date().toISOString()
    };
  }
  if (copy.schoolDocs && typeof copy.schoolDocs === 'object') {
    delete copy.schoolDocs.schoolValuesWebsiteCheckedAt;
    delete copy.schoolDocs.schoolValuesWebsiteCheckedBy;
    delete copy.schoolDocs.guidanceWebsiteCheckedAt;
    delete copy.schoolDocs.guidanceWebsiteCheckedBy;
    delete copy.schoolDocs.mentorWebsiteCheckedAt;
    delete copy.schoolDocs.mentorWebsiteCheckedBy;
  }

  const sParts = newStartDate.split('-').map(Number);
  const eParts = newEndDate.split('-').map(Number);
  /** @type {any[]} */
  const newIsoWeeks = [];
  if (sParts.length === 3 && eParts.length === 3) {
    const startDt = new Date(Date.UTC(sParts[0], sParts[1] - 1, sParts[2]));
    const sDow = startDt.getUTCDay() || 7;
    const cursor = new Date(startDt);
    cursor.setUTCDate(startDt.getUTCDate() - (sDow - 1));
    const endDt = new Date(Date.UTC(eParts[0], eParts[1] - 1, eParts[2]));
    while (cursor <= endDt && newIsoWeeks.length < 40) {
      newIsoWeeks.push(getIsoWeekInfo(formatIsoDate(cursor)).week);
      cursor.setUTCDate(cursor.getUTCDate() + 7);
    }
  }

  const oldFirstWeek = copy.weeks?.[0]?.week || 1;
  const newFirstWeek = newIsoWeeks[0] || oldFirstWeek;
  const weekOffset = newFirstWeek - oldFirstWeek;

  if (newIsoWeeks.length > 0) {
    copy.totalWeeks = newIsoWeeks.length;
    copy.weeks = newIsoWeeks.map((wkNum, idx) => {
      const srcW = copy.weeks?.[idx];
      if (srcW) return { ...srcW, week: wkNum, overrideSchedule: null, flyttedag: false };
      return {
        week: wkNum,
        title: idx === newIsoWeeks.length - 1 ? 'OUTROUGE' : 'NORMAL',
        kind: idx === newIsoWeeks.length - 1 ? 'temauge' : 'normal',
        teachingDays: 5,
        teachingHours: 23.1,
        ubakHours: 11.7,
        overnightNights: 0,
        flyttedag: false,
        notes: ''
      };
    });

    const clampWk = (w) =>
      Math.max(newIsoWeeks[0], Math.min(newIsoWeeks[newIsoWeeks.length - 1], Number(w) + weekOffset));
    if (weekOffset !== 0) {
      copy.periods = (copy.periods || []).map((p) => ({
        ...p,
        startWeek: clampWk(p.startWeek),
        endWeek: clampWk(p.endWeek)
      }));
      copy.specialWeeks = (copy.specialWeeks || []).map((sw) => ({ ...sw, week: clampWk(sw.week) }));
      copy.crossThemes = (copy.crossThemes || []).map((ct) => ({ ...ct, week: clampWk(ct.week) }));
    }
    copy.checklist = (copy.checklist || []).map((item) => ({
      ...item,
      week: weekOffset !== 0 ? clampWk(item.week) : item.week,
      weekEnd: weekOffset !== 0 ? clampWk(item.weekEnd || item.week) : item.weekEnd || item.week,
      done: false,
      linkedPlacement: null
    }));
  } else {
    copy.checklist = (copy.checklist || []).map((item) => ({ ...item, done: false, linkedPlacement: null }));
  }

  copy.lawChecklist = (copy.lawChecklist || []).map((item) => ({ ...item, checked: false }));
  copy.offerings = (copy.offerings || [])
    .filter((o) => !o.archived)
    .map((o) => {
      const {
        lastReviewedAt: _lrAt,
        lastReviewedBy: _lrBy,
        websiteStatus: _wSt,
        websiteNote: _wNote,
        websiteCheckedAt: _wAt,
        websiteCheckedBy: _wBy,
        studentShare: _sShare,
        ...restOff
      } = o;
      return {
        ...restOff,
        id: `${newId.toLowerCase()}-${o.id.split('-').slice(1).join('-')}`,
        previousLessons: (o.lessons || []).filter((l) => !l.archived && !l.benched && !l.cancelled),
        lessons: [],
        updatedAt: new Date().toISOString(),
        revisions: [
          {
            id: `rev-clone-${Date.now()}`,
            timestamp: new Date().toISOString(),
            user: 'system',
            note: `Klonet fra ${sourceSemester.id}`,
            snapshot: { ubakPct: o.ubakPct, teachers: o.teachers, lessons: [] }
          }
        ]
      };
    });
  return copy;
}

const FULL_DANISH_WEEKDAYS = ['Søndag', 'Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag'];
const SHORT_WD_KEYS = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'];

export function buildDateRangeColumns(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const sParts = String(startDate).split('-').map(Number);
  const eParts = String(endDate).split('-').map(Number);
  if (sParts.length !== 3 || eParts.length !== 3 || sParts.some(Number.isNaN) || eParts.some(Number.isNaN))
    return null;

  const sDt = new Date(Date.UTC(sParts[0], sParts[1] - 1, sParts[2]));
  const eDt = new Date(Date.UTC(eParts[0], eParts[1] - 1, eParts[2]));
  if (eDt < sDt) return null;

  const diffDays = Math.round((eDt.getTime() - sDt.getTime()) / 86400000) + 1;
  if (diffDays < 1 || diffDays > 16) return null;

  /** @type {any[]} */
  const cols = [];
  const cursor = new Date(sDt);
  for (let i = 0; i < diffDays; i++) {
    const iso = formatIsoDate(cursor);
    const utcDay = cursor.getUTCDay();
    cols.push({
      key: iso,
      isoDate: iso,
      weekdayKey: SHORT_WD_KEYS[utcDay],
      label: FULL_DANISH_WEEKDAYS[utcDay],
      shortDate: formatShortDayMonth(iso)
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return cols;
}

export function normalizeScheduleForColumns(schedule, customDays) {
  if (!Array.isArray(schedule)) return [];
  if (!Array.isArray(customDays) || customDays.length === 0) return schedule;
  const validKeys = new Set(customDays.map((c) => c.key));
  return schedule.map((b) => {
    if (validKeys.has(b.day)) return b;
    if (typeof b.day === 'string' && b.day.startsWith('d_') && validKeys.has(b.day.slice(2))) {
      return { ...b, day: b.day.slice(2) };
    }
    const match = customDays.find((c) => c.weekdayKey === b.day);
    return match ? { ...b, day: match.key } : { ...b, day: customDays[0].key };
  });
}

export function cloneBaseScheduleOntoColumns(
  baseSchedule,
  customDays = /** @type {any} */ (null),
  dayCount = 5
) {
  const src = Array.isArray(baseSchedule) ? baseSchedule : [];
  const stamp = Date.now().toString(36);
  /** @type {any[]} */
  const out = [];

  if (Array.isArray(customDays) && customDays.length > 0) {
    customDays.forEach((col, cIdx) => {
      const wd = col.weekdayKey;
      const matching = src.filter((b) => b.day === wd);
      if (matching.length > 0) {
        matching.forEach((b, bIdx) => {
          out.push({
            ...JSON.parse(JSON.stringify(b)),
            id: `propblk-${stamp}-${cIdx}-${bIdx}`,
            day: col.key
          });
        });
      } else if (wd === 'lor' || wd === 'son') {
        out.push(
          {
            id: `propblk-${stamp}-${cIdx}-m1`,
            day: col.key,
            title: 'Morgenmad / Brunch',
            start: '08:30',
            end: '09:15',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          },
          {
            id: `propblk-${stamp}-${cIdx}-m2`,
            day: col.key,
            title: 'Frokost',
            start: '12:00',
            end: '12:45',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          },
          {
            id: `propblk-${stamp}-${cIdx}-m3`,
            day: col.key,
            title: 'Aftensmad',
            start: '17:30',
            end: '18:15',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          }
        );
      }
    });
    return out;
  }

  src.forEach((b, idx) => {
    out.push({
      ...JSON.parse(JSON.stringify(b)),
      id: `propblk-${stamp}-${idx}`
    });
  });
  if (dayCount === 7) {
    ['lor', 'son'].forEach((wd, wIdx) => {
      if (!out.some((b) => b.day === wd)) {
        out.push(
          {
            id: `propblk-${stamp}-w${wIdx}-1`,
            day: wd,
            title: 'Morgenmad / Brunch',
            start: '08:30',
            end: '09:15',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          },
          {
            id: `propblk-${stamp}-w${wIdx}-2`,
            day: wd,
            title: 'Frokost',
            start: '12:00',
            end: '12:45',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          },
          {
            id: `propblk-${stamp}-w${wIdx}-3`,
            day: wd,
            title: 'Aftensmad',
            start: '17:30',
            end: '18:15',
            color: '#e2e8f0',
            textColor: '#334155',
            type: 'pause',
            ubakPct: 0,
            note: ''
          }
        );
      }
    });
  }
  return out;
}

export function buildMealsOnlySchedule(customDays = /** @type {any} */ (null), dayCount = 5) {
  const stamp = Date.now().toString(36);
  const keys =
    Array.isArray(customDays) && customDays.length > 0
      ? customDays.map((c) => c.key)
      : dayCount === 7
        ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']
        : ['man', 'tir', 'ons', 'tor', 'fre'];
  /** @type {any[]} */
  const out = [];
  keys.forEach((dk, idx) => {
    out.push(
      {
        id: `meal-${stamp}-${idx}-1`,
        day: dk,
        title: 'Morgenmad',
        start: '07:30',
        end: '08:00',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      },
      {
        id: `meal-${stamp}-${idx}-2`,
        day: dk,
        title: 'Frokost',
        start: '12:00',
        end: '12:30',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      },
      {
        id: `meal-${stamp}-${idx}-3`,
        day: dk,
        title: 'Aftensmad',
        start: '17:30',
        end: '18:15',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      }
    );
  });
  return out;
}

/**
 * Vurderer om en konkret kalenderdag i skemaet afviger fra standard-grundskemaet
 * (og derfor skal lægges ind / opdateres i Viggo), samt om den allerede er markeret som lagt i Viggo.
 *
 * - Normale, urørte grundskema-dage returnerer `showDot: false` (normalskemaet ligger altid fast i Viggo).
 * - Alle dage med særlige tilrettelser (helligdage, restitutions-/fridage, alternativt program, særlige dage,
 *   forstyrrelsesbrikker, flyttede/ændrede moduler, skemaskift samt alle rejse- og temauger) returnerer `showDot: true`
 *   med `status: 'pending' | 'synced' | 'changed'`.
 */
export function evaluateDayViggoStatus({
  mode = 'week_override',
  dayKey = '',
  isoDate = '',
  fallbackViggoKey = '',
  dayStatus = /** @type {any} */ (null),
  annotatedDayBlocks = [],
  baseDayBlocks = [],
  isAlternateTemplate = false,
  viggoSyncedDates = {}
}) {
  if (mode === 'base') {
    return { showDot: false, needsViggo: false, status: 'none', viggoKey: '', sig: '', record: null };
  }

  const viggoKey = isoDate || fallbackViggoKey || dayKey;
  const visibleBlocks = (annotatedDayBlocks || [])
    .filter((b) => !b._isOverwritten && !b._underDisruptionMeal)
    .sort(
      (a, b) => (a.start || '').localeCompare(b.start || '') || (a.title || '').localeCompare(b.title || '')
    );

  const sigParts = [
    dayStatus ? `${dayStatus.kind}:${dayStatus.label || ''}` : 'normal',
    ...visibleBlocks.map((b) => `${(b.title || '').trim()}@${b.start}-${b.end}`)
  ];
  const sig = sigParts.join('|');

  let needsViggo = false;
  if (mode === 'special') {
    needsViggo = true;
  } else {
    if (dayStatus?.kind === 'outside_semester') {
      needsViggo = visibleBlocks.length > 0;
    } else if (dayStatus) {
      needsViggo = true;
    } else if (isAlternateTemplate) {
      needsViggo = true;
    } else if (
      (annotatedDayBlocks || []).some(
        (b) => b._isDisruption || b._isOverwritten || b._fromSpecialDayId || b.keepOnOffDay
      )
    ) {
      needsViggo = true;
    } else {
      const baseSorted = (baseDayBlocks || [])
        .slice()
        .sort(
          (a, b) =>
            (a.start || '').localeCompare(b.start || '') || (a.title || '').localeCompare(b.title || '')
        );
      if (visibleBlocks.length !== baseSorted.length) {
        needsViggo = true;
      } else {
        for (let i = 0; i < visibleBlocks.length; i++) {
          const vb = visibleBlocks[i];
          const bb = baseSorted[i];
          if (
            (vb.title || '').trim() !== (bb.title || '').trim() ||
            vb.start !== bb.start ||
            vb.end !== bb.end
          ) {
            needsViggo = true;
            break;
          }
        }
      }
    }
  }

  const record = viggoKey && viggoSyncedDates ? viggoSyncedDates[viggoKey] || null : null;
  const isSynced = Boolean(record && record.synced);

  if (!needsViggo && !isSynced) {
    return { showDot: false, needsViggo: false, status: 'none', viggoKey, sig, record: null };
  }

  let status = 'pending';
  if (isSynced) {
    status = record.sig && record.sig !== sig ? 'changed' : 'synced';
  }

  return {
    showDot: true,
    needsViggo,
    status, // 'pending' (grå) | 'synced' (blå) | 'changed' (blå med advarselsring)
    viggoKey,
    sig,
    record
  };
}

/**
 * Genererer alle ISO-datoer (`YYYY-MM-DD`) mellem `startIso` og `endIso` (begge inkl.).
 */
export function enumerateIsoDates(startIso, endIso, maxDays = 800) {
  if (!startIso || !endIso || endIso < startIso) return [];
  const sParts = startIso.split('-').map(Number);
  const eParts = endIso.split('-').map(Number);
  if (sParts.length !== 3 || eParts.length !== 3) return [];
  const cur = new Date(Date.UTC(sParts[0], sParts[1] - 1, sParts[2]));
  const end = new Date(Date.UTC(eParts[0], eParts[1] - 1, eParts[2]));
  /** @type {any[]} */
  const out = [];
  let guard = 0;
  while (cur <= end && guard < maxDays) {
    out.push(formatIsoDate(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return out;
}

/**
 * Finder om en dato dækkes af et oprettet semester + evt. et `specialWeek`-forløb i det semester.
 */
export function resolveMasterDateSemesterContext(semestersObj, isoDate) {
  if (!semestersObj || !isoDate) return { semester: null, weekObj: null, specialWeeks: [] };
  const sems = Object.values(semestersObj);
  const matchingSem =
    sems.find((s) => s.startDate && s.endDate && isoDate >= s.startDate && isoDate <= s.endDate) || null;
  const wkNum = getIsoWeekNumber(isoDate);
  const weekObj = matchingSem ? (matchingSem.weeks || []).find((w) => w.week === wkNum) || null : null;

  /** @type {any[]} */
  const specialWeeks = [];
  for (const s of sems) {
    for (const sw of s.specialWeeks || []) {
      if (sw.startDate) {
        const eDate = sw.endDate || sw.startDate;
        if (isoDate >= sw.startDate && isoDate <= eDate) {
          specialWeeks.push({ semId: s.id, sw });
        }
      } else if (s === matchingSem && sw.week === wkNum && sw.category !== 'saerlig_dag') {
        specialWeeks.push({ semId: s.id, sw });
      }
    }
  }
  return { semester: matchingSem, weekObj, specialWeeks };
}

/**
 * Udregner det automatiske Weekend-kvoteregnskab på VIH i et givet datointerval
 * (præcis som optællingsboksen på VIH_E2026 og VIH_F2027 arkene:
 * Aktivitetsweekender inkl. introweekend, Restitution, Åbne weekender, Introfest, Weekendarrangementer, Rejseweekender).
 */
export function computeVihWeekendQuotaSummary(masterCalendar, semestersObj, startIso, endIso) {
  const counts = {
    aktivitetsweekend: 0,
    restitution: 0,
    aaben_weekend: 0,
    introfest: 0,
    weekendarrangement: 0,
    rejseweekend: 0
  };
  const dates = enumerateIsoDates(startIso, endIso, 400);
  const daysMap = masterCalendar?.days || {};
  const sems = Object.values(semestersObj || {});

  // Gruppér fredag-lørdag-søndag pr. ISO-uge
  const weekendsByWeek = new Map(); // `${isoYear}-W${wk}` -> { hasCourseActive, explicitTypes: Set }
  for (const iso of dates) {
    const parts = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dow = dt.getUTCDay() || 7; // 1=Man..7=Søn
    if (dow < 5) continue; // Kun Fre (5), Lør (6), Søn (7)

    // Find uge-nøgle via torsdagen i samme ISO-uge
    const thu = new Date(dt);
    thu.setUTCDate(dt.getUTCDate() + 4 - dow);
    const wkKey = `${thu.getUTCFullYear()}-W${String(getIsoWeekNumber(iso)).padStart(2, '0')}`;

    if (!weekendsByWeek.has(wkKey)) {
      weekendsByWeek.set(wkKey, {
        inCourseRange: false,
        explicitTypes: new Set(),
        isArrivalOrLastDayOnly: true
      });
    }
    const bucket = weekendsByWeek.get(wkKey);
    const inSem = sems.some((s) => s.startDate && s.endDate && iso >= s.startDate && iso < s.endDate);
    if (inSem) bucket.inCourseRange = true;

    const vihItems = getCalendarTrackItems(daysMap[iso], 'vih');
    if (vihItems.length > 0) {
      for (const vih of vihItems) {
        const tLow = vih.title.toLowerCase();
        if (!tLow.includes('sidste dag') && !tLow.includes('farvel')) {
          bucket.isArrivalOrLastDayOnly = false;
        }
        if (vih.weekendType && vih.weekendType in counts) {
          bucket.explicitTypes.add(vih.weekendType);
        } else {
          const inferred = autoInferVihMetaFromTitle(vih.title);
          if (inferred.weekendType && inferred.weekendType in counts) {
            bucket.explicitTypes.add(inferred.weekendType);
          }
        }
      }
    } else {
      bucket.isArrivalOrLastDayOnly = false;
    }
  }

  // Prioritetsorden hvis en weekend spænder over fx fredags-rejse eller introfest + andet
  const priority = [
    'introfest',
    'rejseweekend',
    'weekendarrangement',
    'aktivitetsweekend',
    'restitution',
    'aaben_weekend'
  ];
  for (const bucket of weekendsByWeek.values()) {
    if (bucket.explicitTypes.size > 0) {
      const chosen = priority.find((k) => bucket.explicitTypes.has(k)) || [...bucket.explicitTypes][0];
      counts[chosen]++;
    } else if (bucket.inCourseRange && !bucket.isArrivalOrLastDayOnly) {
      // En tom weekend midt i et højskolekursus er per definition en Åben weekend
      counts.aaben_weekend++;
    }
  }

  return counts;
}

/**
 * Henter ugens kalender-highlights fra `masterCalendar` til visning i Indholdsplanens `Uge-for-uge`!
 */
export function getMasterCalendarWeekDigest(masterCalendar, semester, weekNum) {
  if (!masterCalendar?.days || !semester || !weekNum)
    return { vihItems: [], campusItems: [], coordNotes: [] };
  const wkDates = getWeekDatesMap(semester, weekNum);
  const dayOrder = ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'];
  const dayShort = { man: 'Man', tir: 'Tir', ons: 'Ons', tor: 'Tor', fre: 'Fre', lor: 'Lør', son: 'Søn' };

  /** @type {any[]} */
  const vihItems = [];
  /** @type {any[]} */
  const campusItems = [];
  /** @type {any[]} */
  const coordNotes = [];

  for (const dk of dayOrder) {
    const iso = wkDates[dk];
    if (!iso) continue;
    const dEntry = masterCalendar.days[iso];
    if (!dEntry) continue;

    for (const vihIt of getCalendarTrackItems(dEntry, 'vih')) {
      vihItems.push({
        dayKey: dk,
        dayLabel: dayShort[dk],
        isoDate: iso,
        ...vihIt
      });
    }
    for (const viesIt of getCalendarTrackItems(dEntry, 'vies')) {
      campusItems.push({ track: 'vies', dayLabel: dayShort[dk], isoDate: iso, title: viesIt.title });
    }
    for (const kursusIt of getCalendarTrackItems(dEntry, 'kursus')) {
      campusItems.push({ track: 'kursus', dayLabel: dayShort[dk], isoDate: iso, title: kursusIt.title });
    }
    if ((dEntry.coordNote || '').trim()) {
      coordNotes.push({ dayLabel: dayShort[dk], isoDate: iso, note: dEntry.coordNote.trim() });
    }
  }

  return { vihItems, campusItems, coordNotes };
}

export { parseOversigtCsvText } from './calendar-oversigt-csv.js';

/**
 * Eksporterer et datointerval fra `masterCalendar` til en Google Sheets-kompatibel `OVERSIGT`-CSV!
 */
export function exportOversigtCsvText(masterCalendar, startIso, endIso) {
  const dates = enumerateIsoDates(startIso, endIso, 800);
  const esc = (val) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const wdShort = ['Sø', 'Ma', 'Ti', 'On', 'To', 'Fr', 'Lø'];
  const lines = [',,🔵 VIH,🟠 VIES,🟣 KURSUS,Uge,UDFORDRING / LØSNING,Viggo (VIH)'];

  for (const iso of dates) {
    const parts = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dow = dt.getUTCDay();
    const wk = dow === 1 ? String(getIsoWeekNumber(iso)) : '';
    const dEntry = masterCalendar?.days?.[iso] || {};
    const vihList = getCalendarTrackItems(dEntry, 'vih');
    const vihTitle = vihList.map((x) => x.title).join(' / ');
    const viesTitle = getCalendarTrackItems(dEntry, 'vies')
      .map((x) => x.title)
      .join(' / ');
    const kursusTitle = getCalendarTrackItems(dEntry, 'kursus')
      .map((x) => x.title)
      .join(' / ');
    const coord = dEntry.coordNote || '';
    const viggoTxt =
      vihList.length > 0 ? (vihList.every((x) => Boolean(x.viggo?.synced)) ? 'Lagt i Viggo' : 'Mangler') : '';

    lines.push(
      [wdShort[dow], iso, esc(vihTitle), esc(viesTitle), esc(kursusTitle), wk, esc(coord), viggoTxt].join(',')
    );
  }

  return lines.join('\n');
}

/**
 * Beregner UV-timer, Pæd. samvær-timer, UBAK og hele aktivitetsdage for et ugeskema.
 * Ignorerer overskrevne normal-moduler (`_isOverwritten`) og fratrækker måltidspause-overlap (`_mealOverlapMin`).
 */
export function computeVisualScheduleStats(
  schedule,
  dayKeys = ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'],
  baseSchedule = /** @type {any} */ (null),
  customDays = /** @type {any} */ (null),
  semester = /** @type {any} */ (null),
  weekObj = /** @type {any} */ (null)
) {
  const normSched = customDays ? normalizeScheduleForColumns(schedule, customDays) : schedule || [];
  const effKeys = customDays ? customDays.map((c) => c.key) : dayKeys;
  let annotated = baseSchedule ? annotateWeekDisruptions(normSched, baseSchedule) : normSched;
  let dayStatusMap = {};
  if (!customDays && semester && weekObj && weekObj.kind === 'normal') {
    const eff = buildEffectiveNormalWeekSchedule(semester, weekObj, normSched, baseSchedule);
    annotated = eff.blocks;
    dayStatusMap = eff.dayStatusMap;
  }

  let hours = 0;
  let ubakHours = 0;
  let samvaerHours = 0;
  const dayChecks = {};
  for (const dk of effKeys) {
    dayChecks[dk] = { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
  }

  /** @type {Map<string, any[]>} */
  const blocksByDay = new Map();
  for (const b of annotated) {
    if (!b || !b.day) continue;
    if (!blocksByDay.has(b.day)) blocksByDay.set(b.day, []);
    blocksByDay.get(b.day)?.push(b);
  }

  for (const [dk, dayBlocks] of blocksByDay.entries()) {
    const mealMask = new Uint8Array(1440);
    const uvCount = new Uint8Array(1440);
    const uvUbakSum = new Float32Array(1440);
    const samMask = new Uint8Array(1440);

    for (const b of dayBlocks) {
      if (b.type === 'pause' && MEAL_REGEX.test((b.title || '').trim())) {
        const sM = Math.max(0, Math.min(1440, parseTimeToMin(b.start || '08:00') ?? 0));
        const eM = Math.max(0, Math.min(1440, parseTimeToMin(b.end || '08:00') ?? 0));
        for (let m = sM; m < eM; m++) mealMask[m] = 1;
      }
    }

    for (const b of dayBlocks) {
      if (b._isOverwritten || b.staffOnly) continue;
      const sMin = Math.max(0, Math.min(1440, parseTimeToMin(b.start || '08:00') ?? 0));
      const eMin = Math.max(0, Math.min(1440, parseTimeToMin(b.end || '08:00') ?? 0));
      const netMin = Math.max(0, eMin - sMin - (b._mealOverlapMin || 0));

      if ((b.type === 'undervisning' || b.type === 'samvaer') && netMin > 0) {
        if (!dayChecks[dk]) {
          dayChecks[dk] = { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
        }
        if (sMin < 12 * 60) dayChecks[dk].morning = true;
        if (eMin > 12 * 60 + 30 && sMin < 17 * 60 + 30) dayChecks[dk].afternoon = true;
        if (eMin > 18 * 60 || sMin >= 18 * 60) dayChecks[dk].evening = true;
      }

      if (b.type === 'undervisning') {
        const ubakVal = Number(b.ubakPct || 0);
        for (let m = sMin; m < eMin; m++) {
          if (b._isDisruption && mealMask[m]) continue;
          uvCount[m] += 1;
          uvUbakSum[m] += ubakVal;
        }
      } else if (b.type === 'samvaer') {
        for (let m = sMin; m < eMin; m++) {
          if (b._isDisruption && mealMask[m]) continue;
          samMask[m] = 1;
        }
      }
    }

    let dayUvMin = 0;
    let dayUbakMin = 0;
    let daySamMin = 0;
    for (let m = 0; m < 1440; m++) {
      if (uvCount[m] > 0) {
        dayUvMin += 1;
        dayUbakMin += uvUbakSum[m] / uvCount[m] / 100;
      } else if (samMask[m] > 0) {
        daySamMin += 1;
      }
    }
    hours += dayUvMin / 60;
    ubakHours += dayUbakMin / 60;
    samvaerHours += daySamMin / 60;
  }

  let fullDaysCount = 0;
  for (const dk of Object.keys(dayChecks)) {
    const dc = dayChecks[dk];
    dc.count = (dc.morning ? 1 : 0) + (dc.afternoon ? 1 : 0) + (dc.evening ? 1 : 0);
    dc.fullDay = dc.count >= 2;
    if (dc.fullDay) fullDaysCount++;
  }

  return {
    hours: Math.round(hours * 10) / 10,
    ubakHours: Math.round(ubakHours * 10) / 10,
    samvaerHours: Math.round(samvaerHours * 10) / 10,
    ubakPct: hours > 0 ? Math.round((ubakHours / hours) * 100) : 0,
    daysCount: fullDaysCount,
    dayChecks,
    annotated,
    dayStatusMap
  };
}

/**
 * Udtrækker frie undervisnings-/samværs-/frivillige indslag på en normaluge,
 * som IKKE er koblet til et fag i fagkataloget (fx "Fest & Festkultur", "Teammøde" eller weekendprogram),
 * så de kan beskrives med UBAK og medtages i den officielle PDF-indholdsplan.
 *
 * @param {any} semester
 * @param {number} weekNum
 * @param {Array<any> | null | undefined} schedule
 * @param {Array<any> | null | undefined} [baseSchedule]
 * @returns {Array<any>}
 */
export function extractNormalWeekStandaloneModules(semester, weekNum, schedule, baseSchedule = null) {
  if (!Array.isArray(schedule) || schedule.length === 0) return [];
  const weekObj = (semester?.weeks || []).find((w) => Number(w.week) === Number(weekNum)) || null;
  const eff =
    semester && weekObj && weekObj.kind === 'normal'
      ? buildEffectiveNormalWeekSchedule(semester, weekObj, schedule, baseSchedule).blocks
      : baseSchedule
        ? annotateWeekDisruptions(schedule, baseSchedule)
        : schedule;

  return eff.filter((b) => {
    if (!b || b._isOverwritten || b._underDisruptionMeal || b._fromSpecialDayId) return false;
    if (b.staffOnly || b._isStaffOverlay || b.type === 'pause' || b.type === 'praktisk') return false;
    if (b._isDisruption) return true;
    const link = semester && weekNum ? resolveScheduleBlockLink(semester, weekNum, b, eff) : null;
    return !link;
  });
}
