/**
 * Ren domænemotor for Korte Højskolekurser (`src/domain/short-courses-engine.js`).
 *
 * Korte kurser hører direkte under det enkelte skoleårs Årsplan (uden ekstra sæson-mellemlag):
 * - Automatisk synkronisering af korte kurser fra Skolens Årsplan (`annualPlans[yearId]`).
 * - Standard-indholdsplan på skoleårsniveau (`yearDocs`) med valgfri overstyring på det enkelte kursus (`docOverrides`).
 * - 0, 1 eller flere navngivne Fællesrammer pr. kalenderuge (`sharedWeekFrames[weekKey].frames`), som hvert kursus i ugen kan klikke til/fra.
 * - Eksakt Krydsskema-beregning, UBAK-tjek, ≥ 25 % fastansat-krav (inkl. eksterne timelærere) og automatisk tværgående Lærerskema pr. uge.
 */

import {
  buildDateRangeColumns,
  formatDanishDate,
  getIsoWeekNumber,
  normalizeScheduleForColumns
} from './calendar-engine.js';
import { structuredCloneSafe } from './clone-utils.js';
import { parseIsoUtc } from './iso-date-utils.js';
import { timeToMinutes } from './schedule-time.js';
import {
  buildCombinedAllTracksSchedule,
  buildEffectiveSubTrackSchedule,
  normalizeSpecialWeekSubTracks
} from './special-week-tracks.js';
import { buildTeacherLookup, calculateTeacherHoursBreakdown, teacherTokensMatchUser } from './ubak-engine.js';

export const SHORT_COURSE_DOC_SECTIONS = [
  {
    key: 'purposeAndValues',
    title: '1. Skolens hovedsigte & værdigrundlag på korte kurser',
    lawRef: 'Højskoleloven § 1',
    hint: 'Livsoplysning, folkelig oplysning og demokratisk dannelse som ramme for skolens korte kurser.'
  },
  {
    key: 'pedagogicalCommunity',
    title: '2. Pædagogisk tilrettelagt samvær & kostskolefællesskab',
    lawRef: 'Højskoleloven § 1 & § 14',
    hint: 'Morgensamlinger, måltidsfællesskab, sang, foredrag og samvær på tværs af sideløbende hold.'
  },
  {
    key: 'opennessAndAdmission',
    title: '3. Åbenhedskriteriet, målgruppe & optagelse',
    lawRef: 'Højskoleloven § 12 & § 13',
    hint: 'Kurserne er åbne for alle, annonceres offentligt med direkte tilmelding til højskolen (inkl. aldersregler og familiekurser).'
  },
  {
    key: 'teachingLanguage',
    title: '4. Undervisningssprog',
    lawRef: 'Højskoleloven § 14',
    hint: 'Hovedsprog for undervisning og fællessamlinger på korte kurser (kan overstyres på internationale kurser).'
  },
  {
    key: 'teacherQualifications',
    title: '5. Lærerkræfter, fastansatte & brug af timelærere',
    lawRef: 'Tilskudsbekendtgørelsen § 17',
    hint: 'Samspil mellem skolens faste højskolelærere og eksterne gæsteundervisere/instruktører.'
  }
];

function stripHtmlPlain(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function inferShortCourseIcon(title) {
  const t = String(title || '').toLowerCase();
  if (/familie|børn/.test(t)) return '👨‍👩‍👧‍👦';
  if (/outdoor|adventure|vandr|kajak|natur/.test(t)) return '🥾';
  if (/yoga|dans|rytme|mind/.test(t)) return '🧘';
  if (/golf/.test(t)) return '⛳';
  if (/fitness|styrke|puls|cross|løb|cykl/.test(t)) return '💪';
  if (/nytår|vinter/.test(t)) return '✨';
  return '☀️';
}

function computeFallbackWeekDates(yearId, weekNum) {
  const wk = Math.max(1, Math.min(53, Number(weekNum) || 27));
  const parts = String(yearId || '2026/2027').split('/');
  const y1 = Number(parts[0]) || 2026;
  const y2 = Number(parts[1]) || y1 + 1;
  const targetYear = wk >= 31 ? y1 : y2;

  const jan4 = new Date(Date.UTC(targetYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1Mon = new Date(jan4.getTime() - (jan4Dow - 1) * 86400000);
  const targetMon = new Date(week1Mon.getTime() + (wk - 1) * 7 * 86400000);
  const satStart = new Date(targetMon.getTime() - 2 * 86400000);
  const friEnd = new Date(targetMon.getTime() + 4 * 86400000);

  return {
    startDate: satStart.toISOString().slice(0, 10),
    endDate: friEnd.toISOString().slice(0, 10)
  };
}

/**
 * Nøgle for fælles ugeramme mellem sideløbende korte kurser (fx `2027-U27`).
 * @param {string} startDate
 * @param {string} [endDate]
 * @returns {string}
 */
export function computeShortCourseWeekKey(startDate, endDate = '') {
  if (!startDate || startDate.length < 10) return '';
  const dt = parseIsoUtc(startDate);
  if (!dt) return '';
  if (endDate && endDate >= startDate) {
    const cols = buildDateRangeColumns(startDate, endDate) || [];
    if (cols.length > 0) {
      const counts = new Map();
      for (const col of cols) {
        const d = parseIsoUtc(col.isoDate);
        const wk = getIsoWeekNumber(col.isoDate);
        if (!d || !wk) continue;
        const isoDow = d.getUTCDay() || 7;
        const thu = new Date(d.getTime() + (4 - isoDow) * 86400000);
        const key = `${thu.getUTCFullYear()}-U${String(wk).padStart(2, '0')}`;
        counts.set(key, (counts.get(key) || 0) + (isoDow <= 5 ? 1.1 : 1));
      }
      let bestKey = '';
      let bestScore = -1;
      for (const [k, score] of counts.entries()) {
        if (score > bestScore) {
          bestScore = score;
          bestKey = k;
        }
      }
      if (bestKey) return bestKey;
    }
  }
  let anchorDt = dt;
  const dow = dt.getUTCDay();
  if (dow === 6) anchorDt = new Date(dt.getTime() + 2 * 86400000);
  else if (dow === 0) anchorDt = new Date(dt.getTime() + 86400000);
  const anchorIso = anchorDt.toISOString().slice(0, 10);
  const wk = getIsoWeekNumber(anchorIso);
  if (!wk) return '';
  const isoDow = anchorDt.getUTCDay() || 7;
  const thu = new Date(anchorDt.getTime() + (4 - isoDow) * 86400000);
  return `${thu.getUTCFullYear()}-U${String(wk).padStart(2, '0')}`;
}

/**
 * Udtrækker det korrekte kursus-ugenummer (fx 27 for `2027-U27`, også når ankomstdagen er lørdag i ISO-uge 26).
 * @param {string} [weekKey]
 * @param {string} [startDate]
 * @param {string} [endDate]
 * @returns {number | null}
 */
export function parseShortCourseWeekNumber(weekKey = '', startDate = '', endDate = '') {
  const key = weekKey || computeShortCourseWeekKey(startDate, endDate);
  const m = /^\d{4}-U(\d{2})$/.exec(String(key || ''));
  if (m) return Number(m[1]);
  if (startDate) return getIsoWeekNumber(startDate) || null;
  return null;
}

/**
 * Normaliserer alle fællesrammer på en uge (understøtter både 0, 1 og flere navngivne fællesrammer samt ældre single-frame format).
 * @param {any} yearDoc
 * @param {string} weekKey
 * @returns {Array<{ id: string, name: string, icon: string, defaultForAll: boolean, schedule: Array<any>, updatedAt: string }>}
 */
export function getNormalizedWeekSharedFrames(yearDoc, weekKey) {
  if (!yearDoc || !weekKey) return [];
  const rawEntry = yearDoc.sharedWeekFrames?.[weekKey];
  if (!rawEntry) return [];
  const deletedIds = yearDoc.deletedIds || {};

  if (Array.isArray(rawEntry.frames)) {
    return rawEntry.frames
      .filter((f) => f && f.id && !deletedIds[f.id])
      .map((f) => ({
        id: String(f.id),
        name: String(f.name || 'Fællesramme').trim() || 'Fællesramme',
        icon: String(f.icon || '🏡').trim() || '🏡',
        defaultForAll: f.defaultForAll !== false,
        schedule: Array.isArray(f.schedule) ? f.schedule : [],
        updatedAt: f.updatedAt || rawEntry.updatedAt || ''
      }));
  }

  if (Array.isArray(rawEntry.schedule) && rawEntry.schedule.length > 0 && !deletedIds.default) {
    const cleanTitle =
      String(rawEntry.title || 'Fælles ugeramme')
        .replace(/\s*[—–-]\s*Sommerkurser.*$/i, '')
        .trim() || 'Fælles ugeramme';
    return [
      {
        id: 'default',
        name: cleanTitle,
        icon: '🏡',
        defaultForAll: true,
        schedule: rawEntry.schedule,
        updatedAt: rawEntry.updatedAt || ''
      }
    ];
  }
  return [];
}

/**
 * Afgør om en given fællesramme er slået til på et kort kursus.
 * @param {any} course
 * @param {{ id: string, defaultForAll?: boolean }} frame
 * @returns {boolean}
 */
export function isSharedFrameActiveForCourse(course, frame) {
  if (!course || !frame) return false;
  if (Array.isArray(course.activeSharedFrameIds)) {
    return course.activeSharedFrameIds.includes(String(frame.id));
  }
  if (course.inheritSharedWeekFrame === false) return false;
  return frame.defaultForAll !== false;
}

/**
 * Returnerer listen af aktive fællesramme-ID'er for et kort kursus i sin uge.
 * @param {any} course
 * @param {Array<{ id: string, defaultForAll?: boolean }>} weekFrames
 * @returns {string[]}
 */
export function resolveActiveSharedFrameIdsForCourse(course, weekFrames) {
  return (weekFrames || []).filter((fr) => isSharedFrameActiveForCourse(course, fr)).map((fr) => fr.id);
}

/**
 * Returnerer normaliserede eksterne timelærere oprettet under skoleårets korte kurser.
 * @param {any} yearDoc
 */
export function getNormalizedSeasonExternalTeachers(yearDoc) {
  const raw = Array.isArray(yearDoc?.externalTeachers) ? yearDoc.externalTeachers : [];
  const deletedIds = yearDoc?.deletedIds || {};
  return raw
    .filter((t) => t && t.id && !t.archived && !deletedIds[t.id])
    .map((t) => ({
      id: String(t.id),
      name: String(t.name || t.initials || 'Ekstern underviser').trim(),
      initials: String(t.initials || 'EK')
        .trim()
        .toUpperCase(),
      note: String(t.note || '').trim(),
      employment: 'timelaerer',
      role: 'teacher',
      isSeasonExternal: true,
      archived: false,
      updatedAt: t.updatedAt || ''
    }));
}

/**
 * Kombinerer skolens faste lærere med skoleårets eksterne timelærere på korte kurser.
 * @param {Array<any>} [globalTeachers]
 * @param {any} [yearDoc]
 */
export function buildCombinedShortCourseTeachers(globalTeachers = [], yearDoc = null) {
  /** @type {any[]} */
  const out = [];
  const seen = new Set();
  for (const t of [...(globalTeachers || []), ...getNormalizedSeasonExternalTeachers(yearDoc)]) {
    if (!t || !t.id) continue;
    const key = String(t.id).toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/**
 * Synkroniserer korte kurser (`courseType === 'short'` eller `'medium'`) fra skoleårets Årsplan
 * ind i `shortCourseYearDoc.courses` uden at overskrive eksisterende skemaer eller beskrivelser.
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {any} annualPlanYear
 * @returns {{ updatedYearDoc: import('../types.js').ShortCourseYearDoc, addedCount: number, updatedDatesCount: number, updatedMetaCount: number }}
 */
export function syncShortCoursesFromAnnualPlan(yearDoc, annualPlanYear) {
  const nextDoc = structuredCloneSafe(yearDoc);
  if (!Array.isArray(nextDoc.courses)) nextDoc.courses = [];
  const deletedIds = nextDoc.deletedIds || {};

  const annualShortList = (annualPlanYear?.courses || []).filter(
    (c) => c && (c.courseType === 'short' || c.courseType === 'medium')
  );

  let addedCount = 0;
  let updatedDatesCount = 0;
  let updatedMetaCount = 0;

  for (const ac of annualShortList) {
    const existing = nextDoc.courses.find((sc) => sc.annualCourseId === ac.id || sc.id === `sc-${ac.id}`);

    if (existing) {
      if (!existing.annualCourseId) existing.annualCourseId = ac.id;
      if (
        (ac.startDate && existing.startDate !== ac.startDate) ||
        (ac.endDate && existing.endDate !== ac.endDate)
      ) {
        existing.startDate = ac.startDate;
        existing.endDate = ac.endDate;
        updatedDatesCount += 1;
      }
      const cleanTitle = String(ac.title || '').trim();
      if (cleanTitle && existing.title !== cleanTitle) {
        existing.title = cleanTitle;
        updatedMetaCount += 1;
      }
      if (ac.expectedStudents && Number(existing.expectedStudents || 0) !== Number(ac.expectedStudents)) {
        existing.expectedStudents = Number(ac.expectedStudents);
        updatedMetaCount += 1;
      }
      continue;
    }

    const candidateId = `sc-${ac.id}`;
    if (deletedIds[candidateId]) continue;

    const isFam = /familie/i.test(ac.title || '');
    nextDoc.courses.push({
      id: candidateId,
      annualCourseId: ac.id,
      department: '',
      title: String(ac.title || 'Kort kursus').trim(),
      subtitle: '',
      icon: inferShortCourseIcon(ac.title),
      startDate: ac.startDate || '',
      endDate: ac.endDate || ac.startDate || '',
      startTime: '15:00',
      endTime: '10:00',
      isFamilyCourse: isFam,
      expectedStudents: Number(ac.expectedStudents || 35),
      leaders: [],
      overviewHtml: '',
      scheduleNotes: '',
      internalNotes: ac.notes || '',
      docOverrides: {},
      inheritSharedWeekFrame: true,
      excludedSharedWeekIds: [],
      links: [],
      schedule: [],
      subTracks: isFam
        ? [
            {
              id: `trk-voksne-${ac.id}`,
              name: 'Voksne',
              icon: '🧑',
              color: '#0284c7',
              leaders: [],
              schedule: [],
              excludedCommonIds: []
            },
            {
              id: `trk-born-${ac.id}`,
              name: 'Børn (6–15 år)',
              icon: '🧒',
              color: '#059669',
              leaders: [],
              schedule: [],
              excludedCommonIds: []
            }
          ]
        : [],
      proposals: [],
      approvedBy: '',
      approvedDate: '',
      shares: {},
      updatedAt: new Date().toISOString()
    });
    addedCount += 1;
  }

  nextDoc.courses.sort(
    (a, b) =>
      (a.startDate || '').localeCompare(b.startDate || '') || (a.title || '').localeCompare(b.title || '')
  );

  return { updatedYearDoc: nextDoc, addedCount, updatedDatesCount, updatedMetaCount };
}

/**
 * Opløser gældende generelle rammetekster for et kort kursus (arver skoleårets `yearDocs`, medmindre kurset overstyrer feltet).
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {import('../types.js').ShortCourseDoc} course
 */
export function resolveEffectiveShortCourseDocs(yearDoc, course) {
  const baseDocs = yearDoc?.yearDocs || {};
  const overrides = course?.docOverrides || {};
  return SHORT_COURSE_DOC_SECTIONS.map((sec) => {
    const rawOverride = overrides[sec.key];
    const isOverridden = typeof rawOverride === 'string' && stripHtmlPlain(rawOverride).length > 0;
    const html = isOverridden ? rawOverride : baseDocs[sec.key] || '';
    return {
      key: sec.key,
      title: sec.title,
      lawRef: sec.lawRef,
      hint: sec.hint,
      html,
      isOverridden,
      hasContent: stripHtmlPlain(html).length >= 15
    };
  });
}

/**
 * Sammenfletter alle tilvalgte `🏡 Fællesrammer` fra kursets uge med kursets eget `🌐 Fællesskema`.
 *
 * @param {import('../types.js').ShortCourseDoc} course
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {Array<any> | null} [customDays]
 * @param {Array<any> | null} [overrideCourseCommonSchedule]
 */
export function buildCourseCommonWithSharedWeekFrame(
  course,
  yearDoc,
  customDays = null,
  overrideCourseCommonSchedule = null
) {
  const cols = customDays || buildDateRangeColumns(course?.startDate, course?.endDate);
  const weekKey = computeShortCourseWeekKey(course?.startDate || '', course?.endDate || '');
  const weekFrames = getNormalizedWeekSharedFrames(yearDoc, weekKey);
  const activeFrames = weekFrames.filter((fr) => isSharedFrameActiveForCourse(course, fr));
  const validColKeys = cols ? new Set(cols.map((c) => c.key)) : null;
  const excludedSet = new Set((course?.excludedSharedWeekIds || []).map(String));

  /** @type {Array<any>} */
  const allActiveFrameBlocks = [];
  /** @type {Array<any>} */
  const inheritedShared = [];
  /** @type {Array<any>} */
  const excludedSharedBlocks = [];

  for (const fr of activeFrames) {
    const normShared = cols
      ? normalizeScheduleForColumns(
          (fr.schedule || []).map((b) => ({ ...b })),
          cols
        )
      : (fr.schedule || []).map((b) => ({ ...b }));
    const inRange = validColKeys ? normShared.filter((b) => validColKeys.has(b.day)) : normShared;

    for (const b of inRange) {
      const compoundId = `${fr.id}::${b.id}`;
      const isExcl = excludedSet.has(compoundId) || excludedSet.has(String(b.id));
      allActiveFrameBlocks.push({
        ...b,
        _sharedFrameId: fr.id,
        _sharedFrameName: fr.name,
        _sharedFrameIcon: fr.icon || '🏡',
        _compoundSharedId: compoundId
      });

      if (isExcl) {
        excludedSharedBlocks.push({
          ...b,
          id: compoundId,
          _sharedFrameId: fr.id,
          _sharedFrameName: fr.name,
          _sharedFrameIcon: fr.icon || '🏡'
        });
      } else {
        inheritedShared.push({
          ...b,
          id: `inh::wkframe::${fr.id}::${b.id}`,
          _isInheritedCommon: true,
          _isFromSharedWeekFrame: true,
          _sharedFrameId: fr.id,
          _sharedFrameName: fr.name,
          _sharedFrameIcon: fr.icon || '🏡',
          _commonBlockId: compoundId,
          _rawSharedBlockId: String(b.id)
        });
      }
    }
  }

  const rawOwnCommon = Array.isArray(overrideCourseCommonSchedule)
    ? overrideCourseCommonSchedule
    : course?.schedule || [];
  const normOwnCommon = cols
    ? normalizeScheduleForColumns(
        rawOwnCommon.map((b) => ({ ...b })),
        cols
      )
    : rawOwnCommon.map((b) => ({ ...b }));

  const mergedCommon = [...inheritedShared, ...normOwnCommon].sort(
    (a, b) =>
      String(a.day || '').localeCompare(String(b.day || '')) ||
      timeToMinutes(a.start) - timeToMinutes(b.start)
  );

  return {
    mergedCommon,
    sharedWeekBlocks: allActiveFrameBlocks,
    excludedSharedBlocks,
    weekKey,
    weekFrames,
    activeFrameIds: activeFrames.map((f) => f.id)
  };
}

function overlapMinutes(startMin, endMin, winStart, winEnd) {
  return Math.max(0, Math.min(endMin, winEnd) - Math.max(startMin, winStart));
}

/**
 * Beregner det officielle Krydsskema + UV-timer + UBAK for ét effektivt kursusskema.
 *
 * @param {Array<any>} effectiveSchedule
 * @param {Array<{ key: string, label: string, isoDate?: string }>} dayColumns
 */
export function evaluateKrydsskemaForSchedule(effectiveSchedule, dayColumns) {
  const cols = Array.isArray(dayColumns) ? dayColumns : [];
  const blocks = Array.isArray(effectiveSchedule) ? effectiveSchedule : [];

  let uvMinutesTotal = 0;
  let ubakMinutesWeighted = 0;
  let samvaerMinutesTotal = 0;

  const dayRows = cols.map((col, idx) => {
    const isBoundaryDay = cols.length >= 4 && (idx === 0 || idx === cols.length - 1);
    const dayBlocks = blocks.filter((b) => b && b.day === col.key);
    const pauseBlocks = dayBlocks.filter((b) => b.type === 'pause');
    const pauses = pauseBlocks.map((p) => [timeToMinutes(p.start), timeToMinutes(p.end)]);

    const findMeal = (re, lo, hi) =>
      pauseBlocks.find((b) => re.test(String(b.title || ''))) ||
      pauseBlocks.find((b) => {
        const m = timeToMinutes(b.start);
        return m >= lo && m <= hi;
      });
    const lunchBlk = findMeal(/frokost|middagsmad|lunch/i, 660, 870);
    const dinnerBlk = findMeal(/aftensmad|dinner/i, 990, 1200);
    const lunchSplit = lunchBlk ? timeToMinutes(lunchBlk.start) : 12 * 60;
    const dinnerSplit = dinnerBlk ? timeToMinutes(dinnerBlk.start) : 18 * 60;

    let morningMin = 0;
    let afternoonMin = 0;
    let eveningMin = 0;
    let dayUvMin = 0;
    let dayUbakMin = 0;
    let daySamvaerMin = 0;

    for (const b of dayBlocks) {
      if (b.staffOnly || (b.type !== 'undervisning' && b.type !== 'samvaer')) continue;
      const bStart = timeToMinutes(b.start);
      const bEnd = timeToMinutes(b.end);
      if (bEnd <= bStart) continue;

      const windows = [
        { key: 'morning', wStart: 0, wEnd: lunchSplit },
        { key: 'afternoon', wStart: lunchSplit, wEnd: dinnerSplit },
        { key: 'evening', wStart: dinnerSplit, wEnd: 24 * 60 }
      ];

      let netBlockMin = 0;
      for (const win of windows) {
        let winGross = overlapMinutes(bStart, bEnd, win.wStart, win.wEnd);
        if (winGross > 0) {
          for (const [pS, pE] of pauses) {
            const pInBlockStart = Math.max(bStart, pS);
            const pInBlockEnd = Math.min(bEnd, pE);
            if (pInBlockEnd > pInBlockStart) {
              winGross -= overlapMinutes(pInBlockStart, pInBlockEnd, win.wStart, win.wEnd);
            }
          }
          const winNet = Math.max(0, winGross);
          netBlockMin += winNet;
          if (win.key === 'morning') morningMin += winNet;
          else if (win.key === 'afternoon') afternoonMin += winNet;
          else eveningMin += winNet;
        }
      }

      if (b.type === 'undervisning') {
        const wMin = netBlockMin * (Number(b.ubakPct ?? 0) / 100);
        dayUvMin += netBlockMin;
        dayUbakMin += wMin;
        uvMinutesTotal += netBlockMin;
        ubakMinutesWeighted += wMin;
      } else {
        daySamvaerMin += netBlockMin;
        samvaerMinutesTotal += netBlockMin;
      }
    }

    const morningCross = morningMin >= 90;
    const afternoonCross = afternoonMin >= 90;
    const eveningCross = eveningMin >= 90;
    const crossCount = (morningCross ? 1 : 0) + (afternoonCross ? 1 : 0) + (eveningCross ? 1 : 0);

    const dayCredit = crossCount >= 2 ? 1.0 : 0;
    const hasSharedActivity = dayBlocks.some(
      (b) => !b.staffOnly && (b.type === 'undervisning' || b.type === 'samvaer' || b.type === 'pause')
    );

    return {
      key: col.key,
      label: col.label,
      isoDate: col.isoDate || '',
      isBoundaryDay,
      hasSharedActivity,
      morningMin,
      afternoonMin,
      eveningMin,
      morningCross,
      afternoonCross,
      eveningCross,
      crossCount,
      dayCredit,
      uvHours: round1(dayUvMin / 60),
      ubakHours: round1(dayUbakMin / 60),
      ubakPct: dayUvMin > 0 ? round1((dayUbakMin / dayUvMin) * 100) : 0,
      samvaerHours: round1(daySamvaerMin / 60)
    };
  });

  const rawDayCredits = dayRows.reduce((s, r) => s + r.dayCredit, 0);
  const halfDaysCount = 0;
  const fullDaysOnly = dayRows.filter((r) => r.dayCredit === 1.0).length;
  const effectiveTeachingDays = fullDaysOnly;

  const uvHours = round1(uvMinutesTotal / 60);
  const ubakHours = round1(ubakMinutesWeighted / 60);
  const samvaerHours = round1(samvaerMinutesTotal / 60);
  const ubakPct = uvMinutesTotal > 0 ? round1((ubakMinutesWeighted / uvMinutesTotal) * 100) : 0;

  return {
    dayRows,
    uvHours,
    ubakHours,
    samvaerHours,
    ubakPct,
    fullDaysOnly,
    halfDaysCount,
    rawDayCredits,
    effectiveTeachingDays
  };
}

/**
 * Fuldt lov-, færdigheds- og timelærer-tjek for ét kort højskolekursus.
 *
 * @param {import('../types.js').ShortCourseDoc} course
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {Array<any>} [teachersList]
 */
export function evaluateShortCourseCompliance(course, yearDoc, teachersList = []) {
  const sDt = parseIsoUtc(course?.startDate || '');
  const eDt = parseIsoUtc(course?.endDate || '');
  const validDates = Boolean(sDt && eDt && eDt >= sDt);
  const courseDays =
    validDates && sDt && eDt ? Math.round((eDt.getTime() - sDt.getTime()) / 86400000) + 1 : 0;

  const isWholeWeekOrMore = courseDays >= 7;
  const meetsMinDuration = courseDays >= 4 && courseDays <= 13;
  const subsidyWeeks = courseDays >= 7 ? 1.0 : courseDays >= 4 ? 0.65 : 0;
  const reqHours = isWholeWeekOrMore ? round1(21 * Math.max(1, Math.floor(courseDays / 7))) : 17;
  const reqDays = isWholeWeekOrMore ? 5 * Math.max(1, Math.floor(courseDays / 7)) : 4;

  const customDays = buildDateRangeColumns(course?.startDate, course?.endDate) || [];
  const { mergedCommon, sharedWeekBlocks, excludedSharedBlocks, weekKey, weekFrames, activeFrameIds } =
    buildCourseCommonWithSharedWeekFrame(course, yearDoc, customDays);

  const subTracks = normalizeSpecialWeekSubTracks(course?.subTracks).filter((t) => !t.staffOnly);
  const trackReports =
    subTracks.length > 0
      ? subTracks.map((tr) => {
          const normTrSched = customDays.length
            ? normalizeScheduleForColumns(
                tr.schedule.map((b) => ({ ...b })),
                customDays
              )
            : tr.schedule.map((b) => ({ ...b }));
          const eff = buildEffectiveSubTrackSchedule(mergedCommon, { ...tr, schedule: normTrSched });
          return {
            trackId: tr.id,
            trackName: `${tr.icon} ${tr.name}`,
            trackObj: tr,
            schedule: eff,
            kryds: evaluateKrydsskemaForSchedule(eff, customDays)
          };
        })
      : [
          {
            trackId: '__common__',
            trackName: 'Hovedskema',
            trackObj: null,
            schedule: mergedCommon,
            kryds: evaluateKrydsskemaForSchedule(mergedCommon, customDays)
          }
        ];

  const primaryKryds = trackReports[0].kryds;
  let minHoursTrack = trackReports[0];
  let minDaysTrack = trackReports[0];
  let worstUbakTrack = trackReports[0];

  for (const trRep of trackReports.slice(1)) {
    if (trRep.kryds.uvHours < minHoursTrack.kryds.uvHours) minHoursTrack = trRep;
    if (trRep.kryds.effectiveTeachingDays < minDaysTrack.kryds.effectiveTeachingDays) minDaysTrack = trRep;
    if (trRep.kryds.ubakPct < worstUbakTrack.kryds.ubakPct) worstUbakTrack = trRep;
  }

  const trackMeetsUbak = (kr) =>
    kr.uvHours > 0 && (kr.ubakPct >= 50 || (kr.uvHours > 28 && kr.ubakHours >= 14));
  const ubakOk = trackReports.every((tr) => trackMeetsUbak(tr.kryds));
  const hoursOk = minHoursTrack.kryds.uvHours >= reqHours;
  const daysOk = minDaysTrack.kryds.effectiveTeachingDays >= reqDays;

  const combinedAllBlocks =
    subTracks.length > 0 ? buildCombinedAllTracksSchedule(mergedCommon, subTracks) : mergedCommon;
  const uvModules = combinedAllBlocks.filter((b) => b && !b.staffOnly && b.type === 'undervisning');
  const describedUvModules = uvModules.filter((b) => Boolean(String(b.content || '').trim()));
  const allModulesDescribed = uvModules.length > 0 && describedUvModules.length === uvModules.length;

  const hasOverviewDesc = stripHtmlPlain(course?.overviewHtml).length >= 25;
  const effectiveDocs = resolveEffectiveShortCourseDocs(yearDoc, course);
  const allFrameworkDocsReady = effectiveDocs.every((d) => d.hasContent);

  const combinedTeachers = buildCombinedShortCourseTeachers(teachersList, yearDoc);
  const teacherLookup = buildTeacherLookup(combinedTeachers);
  const subTrackById = new Map(subTracks.map((tr) => [tr.id, tr]));
  const pausesByDay = new Map();
  for (const blk of combinedAllBlocks) {
    if (blk && blk.type === 'pause') {
      const arr = pausesByDay.get(blk.day) || [];
      arr.push([timeToMinutes(blk.start), timeToMinutes(blk.end)]);
      pausesByDay.set(blk.day, arr);
    }
  }

  let fastHours = 0;
  let hourlyHours = 0;
  let unassignedHours = 0;
  const fallbackLeaders = Array.isArray(course?.leaders) ? course.leaders : [];

  for (const m of uvModules) {
    const mS = timeToMinutes(m.start);
    const mE = timeToMinutes(m.end);
    let netMin = Math.max(0, mE - mS);
    for (const [pS, pE] of pausesByDay.get(m.day) || []) {
      netMin -= overlapMinutes(mS, mE, pS, pE);
    }
    const dur = Math.max(0, netMin) / 60;
    if (dur <= 0) continue;
    const trackLeaders = m._fromSubTrackId ? subTrackById.get(m._fromSubTrackId)?.leaders || [] : [];
    const assigned =
      Array.isArray(m.teachers) && m.teachers.length > 0
        ? m.teachers
        : trackLeaders.length > 0
          ? trackLeaders
          : fallbackLeaders;
    if (assigned.length === 0) {
      unassignedHours += dur;
      continue;
    }
    const share = dur / assigned.length;
    for (const tid of assigned) {
      const tObj = teacherLookup.resolve(tid);
      if (tObj && tObj.employment === 'timelaerer') hourlyHours += share;
      else fastHours += share;
    }
  }

  const allLeaderTokens = [...new Set([...fallbackLeaders, ...subTracks.flatMap((tr) => tr.leaders || [])])];
  const totalEvaluatedModHours = fastHours + hourlyHours + unassignedHours;
  let fastTeacherPct = 0;
  let hourlyTeacherPct = 0;
  if (totalEvaluatedModHours > 0) {
    fastTeacherPct = round1((fastHours / totalEvaluatedModHours) * 100);
    hourlyTeacherPct = round1((hourlyHours / totalEvaluatedModHours) * 100);
  } else if (allLeaderTokens.length > 0) {
    const fastCnt = allLeaderTokens.filter(
      (tok) => teacherLookup.resolve(tok)?.employment !== 'timelaerer'
    ).length;
    fastTeacherPct = round1((fastCnt / allLeaderTokens.length) * 100);
    hourlyTeacherPct = round1(100 - fastTeacherPct);
  }
  const hasAssignedLeaders =
    fallbackLeaders.length > 0 ||
    (subTracks.length > 0 && subTracks.every((tr) => (tr.leaders || []).length > 0));
  const ownTeachingAtLeast25Pct = fastTeacherPct >= 25;

  const approverName = String(course?.approvedBy || yearDoc?.defaultApprover || '').trim();
  const delegationDate = String(yearDoc?.boardDelegationDate || '').trim();
  const approvedDate = String(course?.approvedDate || '').trim();
  const isApproved = Boolean(approverName && approvedDate);
  const approvedBeforeStart = Boolean(isApproved && (!course?.startDate || approvedDate <= course.startDate));
  const familyTracksOk = !course?.isFamilyCourse || subTracks.length >= 2;

  const ministryChecklist = [
    {
      id: 'sc-law-1',
      title: '1. Godkendelse af indholdsplan før kursusstart',
      lawRef: 'Højskoleloven § 14, stk. 1',
      ok: approvedBeforeStart,
      evidence: isApproved
        ? `Godkendt af ${approverName} den ${formatDanishDate(approvedDate)}${delegationDate ? ` (bemyndiget af bestyrelsen ${formatDanishDate(delegationDate)})` : ''}${!approvedBeforeStart ? ' — OBS: Dato ligger efter kursusstart!' : ''}.`
        : 'Mangler godkendelsesdato og godkender på kurset.'
    },
    {
      id: 'sc-law-2',
      title: '2. Kursusvarighed (mindst 4 sammenhængende døgn)',
      lawRef: 'Højskoleloven § 14, stk. 2–3',
      ok: meetsMinDuration,
      evidence: validDates
        ? `${formatDanishDate(course.startDate)} – ${formatDanishDate(course.endDate)} (${courseDays} kursusdøgn = ${String(subsidyWeeks).replace('.', ',')} tilskudsuge).`
        : 'Start- og slutdato mangler.'
    },
    {
      id: 'sc-law-3',
      title: '3. Overordnet beskrivelse af kursets indhold & sigte',
      lawRef: 'Tilskudsbekendtgørelsen § 12',
      ok: hasOverviewDesc,
      evidence: hasOverviewDesc
        ? 'Overordnet kursusbeskrivelse er udfyldt.'
        : 'Mangler overordnet beskrivelse af kursets indhold og almene perspektiv.'
    },
    {
      id: 'sc-law-4',
      title: `4. Undervisningsomfang (krav: min. ${reqHours} UV-timer ekskl. pauser)`,
      lawRef: 'Højskoleloven § 14, stk. 2–3',
      ok: hoursOk,
      evidence:
        subTracks.length > 1
          ? `Laveste spor (${minHoursTrack.trackName}): ${minHoursTrack.kryds.uvHours} UV-timer (+ ${minHoursTrack.kryds.samvaerHours} t. pæd. samvær).`
          : `Planlagt: ${primaryKryds.uvHours} UV-timer (+ ${primaryKryds.samvaerHours} t. pæd. samvær).`
    },
    {
      id: 'sc-law-5',
      title: `5. Krydsskema & hele undervisningsdage (krav: min. ${reqDays} hele dage á ≥ 2×1,5 t.)`,
      lawRef: 'Tilskudsbekendtgørelsen § 12, stk. 2',
      ok: daysOk,
      evidence: `${minDaysTrack.kryds.effectiveTeachingDays} hele dage dokumenteret (krav: min. ${reqDays} hele dage med ≥ 2 krydser på hver sin side af et måltid).`
    },
    {
      id: 'sc-law-6',
      title: '6. Bred almen karakter (UBAK ≥ 50 % eller min. 14 t.) for alle elever',
      lawRef: 'Højskoleloven § 1 & § 14',
      ok: ubakOk,
      evidence:
        subTracks.length > 1
          ? `Worst-case spor (${worstUbakTrack.trackName}): ${worstUbakTrack.kryds.ubakPct}% UBAK (${worstUbakTrack.kryds.ubakHours} t.).`
          : `${primaryKryds.ubakPct}% UBAK (${primaryKryds.ubakHours} af ${primaryKryds.uvHours} UV-timer).`
    },
    {
      id: 'sc-law-7',
      title: '7. Beskrivelse & UBAK-vurdering på skemaets enkelte moduler',
      lawRef: 'Slots- og Kulturstyrelsens vejledning',
      ok: allModulesDescribed,
      evidence:
        uvModules.length > 0
          ? `${describedUvModules.length} af ${uvModules.length} undervisningsmoduler har pædagogisk indholdsbeskrivelse.`
          : 'Ingen undervisningsmoduler lagt i skemaet endnu.'
    },
    {
      id: 'sc-law-8',
      title: '8. Skolens generelle rammer (værdigrundlag, pæd. samvær, åbenhed & sprog)',
      lawRef: 'Højskoleloven § 1, § 12–14',
      ok: allFrameworkDocsReady,
      evidence: `${effectiveDocs.filter((d) => d.hasContent).length}/5 fælles rammeafsnit udfyldt (${effectiveDocs.filter((d) => d.isOverridden).length} tilpasset specifikt på kurset).`
    },
    {
      id: 'sc-law-9',
      title: '9. Undervisere & højskolens egen undervisningsandel (min. 25 % egne timer)',
      lawRef: 'Tilskudsbekendtgørelsen § 17',
      ok: hasAssignedLeaders && ownTeachingAtLeast25Pct,
      evidence:
        fastHours + hourlyHours > 0
          ? `Fastansatte højskolelærere: ${fastTeacherPct}% (${round1(fastHours)} t.) · Timelærere/eksterne: ${hourlyTeacherPct}% (${round1(hourlyHours)} t.)${unassignedHours > 0 ? ` · Uden lærer: ${round1(unassignedHours)} t.` : ''}.`
          : '0% egne lærere — ingen lærere påsat kurset eller modulerne endnu.'
    },
    {
      id: 'sc-law-10',
      title: '10. Særregler ved familiekursus (særskilt voksen- og børneprogram)',
      lawRef: 'Højskoleloven § 13, stk. 2',
      ok: familyTracksOk,
      evidence: course?.isFamilyCourse
        ? `${subTracks.length} spor oprettet (${subTracks.map((t) => t.name).join(', ')}) med særskilt skema og UBAK.`
        : 'Almindeligt voksenkursus (17½+ år) — familiekursus-særregel ikke relevant.'
    }
  ];

  const readinessSteps = [
    {
      key: 'dates',
      label: 'Datoer',
      ok: meetsMinDuration,
      detail: `${courseDays}d (${String(subsidyWeeks).replace('.', ',')}u)`
    },
    {
      key: 'desc',
      label: 'Beskrivelse',
      ok: hasOverviewDesc,
      detail: hasOverviewDesc ? 'Udfyldt' : 'Mangler'
    },
    {
      key: 'sched',
      label: 'Skema & Kryds',
      ok: hoursOk && daysOk,
      detail: `${minHoursTrack.kryds.uvHours}/${reqHours}t · ${minDaysTrack.kryds.effectiveTeachingDays}/${reqDays}d`
    },
    {
      key: 'mods',
      label: 'Moduler & UBAK',
      ok: allModulesDescribed && ubakOk,
      detail: `${describedUvModules.length}/${uvModules.length} mod. · ${worstUbakTrack.kryds.ubakPct}%`
    },
    {
      key: 'teachers',
      label: 'Lærere',
      ok: hasAssignedLeaders && ownTeachingAtLeast25Pct,
      detail: !hasAssignedLeaders
        ? 'Mangler'
        : !ownTeachingAtLeast25Pct
          ? `${fastTeacherPct}% faste (<25%!)`
          : hourlyTeacherPct > 0
            ? `${fastTeacherPct}% faste`
            : `${allLeaderTokens.length} påsat`
    },
    {
      key: 'approval',
      label: 'Godkendt',
      ok: approvedBeforeStart,
      detail: approvedBeforeStart ? '✓ Låst' : 'Afventer'
    }
  ];

  const completedStepsCount = readinessSteps.filter((s) => s.ok).length;

  return {
    validDates,
    courseDays,
    subsidyWeeks,
    reqHours,
    reqDays,
    weekKey,
    weekNum: parseShortCourseWeekNumber(weekKey, course?.startDate || '', course?.endDate || ''),
    weekFrames,
    activeFrameIds,
    hasSharedWeekBlocks: sharedWeekBlocks.length > 0,
    sharedWeekBlocks,
    excludedSharedBlocks,
    customDays,
    mergedCommon,
    trackReports,
    primaryKryds,
    minHoursTrack,
    minDaysTrack,
    worstUbakTrack,
    uvModulesCount: uvModules.length,
    describedUvModulesCount: describedUvModules.length,
    hoursOk,
    daysOk,
    ubakOk,
    allModulesDescribed,
    hasOverviewDesc,
    effectiveDocs,
    fastHours: round1(fastHours),
    hourlyHours: round1(hourlyHours),
    fastTeacherPct,
    hourlyTeacherPct,
    isApproved,
    approvedBeforeStart,
    readinessSteps,
    completedStepsCount,
    allReadyForMinistry: ministryChecklist.every((m) => m.ok),
    ministryChecklist
  };
}

/**
 * Opsummerer alle korte kurser i et skoleår inkl. samlet fastansat vs. timelærer-andel.
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {Array<any>} [teachersList]
 * @param {Record<string, any>} [semestersMap]
 * @param {any} [annualPlanYear]
 */
export function summarizeShortCourseYearOverview(
  yearDoc,
  teachersList = [],
  semestersMap = {},
  annualPlanYear = null
) {
  const courses = Array.isArray(yearDoc?.courses) ? yearDoc.courses : [];
  const reports = courses.map((course) => ({
    course,
    comp: evaluateShortCourseCompliance(course, yearDoc, teachersList)
  }));

  const readyCount = reports.filter((r) => r.comp.allReadyForMinistry).length;
  let shortFastHours = 0;
  let shortHourlyHours = 0;
  for (const r of reports) {
    shortFastHours += r.comp.fastHours;
    shortHourlyHours += r.comp.hourlyHours;
  }
  const shortTotalHours = round1(shortFastHours + shortHourlyHours);
  const shortHourlyPct = shortTotalHours > 0 ? round1((shortHourlyHours / shortTotalHours) * 100) : 0;
  const shortFastPct = round1(100 - shortHourlyPct);

  let longFastHours = 0;
  let longHourlyHours = 0;
  const linkedSemIds = new Set(
    (annualPlanYear?.courses || [])
      .filter((c) => c.courseType === 'long' && c.linkedSemesterId)
      .map((c) => String(c.linkedSemesterId).toUpperCase())
  );
  if (linkedSemIds.size === 0 && yearDoc?.id?.includes('/')) {
    const [y1, y2] = yearDoc.id.split('/');
    linkedSemIds.add(`E${y1}`);
    linkedSemIds.add(`F${y2}`);
  }
  /** @type {any[]} */
  const includedLongSemesters = [];
  for (const sId of linkedSemIds) {
    const semObj = semestersMap?.[sId];
    if (semObj && !semObj._isStub && Array.isArray(semObj.offerings) && semObj.offerings.length > 0) {
      const tb = calculateTeacherHoursBreakdown(semObj, teachersList);
      longFastHours += tb.fastTeacherHours;
      longHourlyHours += tb.hourlyTeacherHours;
      includedLongSemesters.push({
        id: semObj.id,
        title: semObj.title,
        fastHours: tb.fastTeacherHours,
        hourlyHours: tb.hourlyTeacherHours
      });
    }
  }

  const combinedTotalHours = round1(shortFastHours + shortHourlyHours + longFastHours + longHourlyHours);
  const combinedHourlyPct =
    combinedTotalHours > 0 ? round1(((shortHourlyHours + longHourlyHours) / combinedTotalHours) * 100) : 0;
  const combinedFastPct = round1(100 - combinedHourlyPct);

  return {
    reports,
    totalCourses: courses.length,
    readyCount,
    pendingCount: courses.length - readyCount,
    shortFastHours: round1(shortFastHours),
    shortHourlyHours: round1(shortHourlyHours),
    shortTotalHours,
    shortFastPct,
    shortHourlyPct,
    includedLongSemesters,
    combinedTotalHours,
    combinedFastPct,
    combinedHourlyPct,
    combinedLawOk: combinedHourlyPct <= 25
  };
}

function shortCourseLabel(title) {
  return String(title || 'Kursus')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s*[—–-]\s*Uge\s*\d+.*$/i, '')
    .trim();
}

/**
 * Bygger det automatiske, tværgående ugeskema for én underviser (fast eller ekstern) i en kortkursus-uge.
 *
 * @param {any} yearDoc
 * @param {string} weekKey
 * @param {string} teacherId
 * @param {Array<any>} [globalTeachers]
 */
export function buildShortCourseTeacherWeekSchedule(yearDoc, weekKey, teacherId, globalTeachers = []) {
  const allTeachers = buildCombinedShortCourseTeachers(globalTeachers, yearDoc);
  const lookup = buildTeacherLookup(allTeachers);
  const teacher = lookup.resolve(teacherId) || {
    id: String(teacherId || ''),
    name: String(teacherId || 'Underviser'),
    initials: String(teacherId || 'UV')
      .slice(0, 2)
      .toUpperCase(),
    employment: 'fast',
    isSeasonExternal: false
  };

  const weekCourses = (yearDoc?.courses || []).filter(
    (c) => c && !c.archived && computeShortCourseWeekKey(c.startDate, c.endDate) === weekKey
  );

  let minStart = '';
  let maxEnd = '';
  for (const c of weekCourses) {
    if (c.startDate && (!minStart || c.startDate < minStart)) minStart = c.startDate;
    if (c.endDate && (!maxEnd || c.endDate > maxEnd)) maxEnd = c.endDate;
  }
  if (!minStart || !maxEnd) {
    const wk = parseShortCourseWeekNumber(weekKey) || 27;
    const def = computeFallbackWeekDates(yearDoc?.id || '2026/2027', wk);
    minStart = def.startDate;
    maxEnd = def.endDate;
  }

  const dayColumns = buildDateRangeColumns(minStart, maxEnd) || [];
  const validColKeys = new Set(dayColumns.map((c) => c.key));
  const weekFrames = getNormalizedWeekSharedFrames(yearDoc, weekKey);

  /** @type {Array<any>} */
  const blocks = [];
  /** @type {Array<any>} */
  const mealBlocks = [];
  const coursesInvolvedSet = new Set();
  /** @type {any[]} */
  const leaderCourseTitles = [];

  for (const fr of weekFrames) {
    const activeOnCourses = weekCourses.filter((c) => isSharedFrameActiveForCourse(c, fr));
    const normSched = dayColumns.length
      ? normalizeScheduleForColumns(
          (fr.schedule || []).map((b) => ({ ...b })),
          dayColumns
        )
      : (fr.schedule || []).map((b) => ({ ...b }));

    for (const b of normSched) {
      if (!b || (validColKeys.size > 0 && !validColKeys.has(b.day))) continue;
      if (b.type === 'pause') {
        if (activeOnCourses.length > 0 || weekCourses.length === 0) {
          if (!mealBlocks.some((m) => m.day === b.day && m.start === b.start && m.title === b.title)) {
            mealBlocks.push({
              ...b,
              id: `tmeal::${fr.id}::${b.id}`,
              _origTitle: b.title || 'Måltid',
              contextLabel: `${fr.icon || '🍽️'} ${fr.name}`
            });
          }
        }
        continue;
      }
      if (!teacherTokensMatchUser(b.teachers, teacher, lookup)) continue;
      const nonExcluding = activeOnCourses.filter((c) => {
        const ex = new Set((c.excludedSharedWeekIds || []).map(String));
        return !ex.has(`${fr.id}::${b.id}`) && !ex.has(String(b.id));
      });
      const ctxLbl =
        nonExcluding.length > 0
          ? `${fr.icon || '🏡'} ${fr.name} (${nonExcluding.length} ${nonExcluding.length === 1 ? 'kursus' : 'kurser'})`
          : `${fr.icon || '🏡'} ${fr.name}`;
      coursesInvolvedSet.add(fr.name);
      blocks.push({
        ...b,
        id: `tblk::frame::${fr.id}::${b.id}`,
        title: `${fr.icon || '🏡'} ${b.title || 'Fællesmodul'}`,
        _origTitle: b.title || 'Fællesmodul',
        sourceKind: 'shared_frame',
        frameId: fr.id,
        contextLabel: ctxLbl
      });
    }
  }

  for (const c of weekCourses) {
    const shortName = shortCourseLabel(c.title);
    if (teacherTokensMatchUser(c.leaders, teacher, lookup)) {
      leaderCourseTitles.push(shortName);
    }
    const normOwn = dayColumns.length
      ? normalizeScheduleForColumns(
          (c.schedule || []).map((b) => ({ ...b })),
          dayColumns
        )
      : (c.schedule || []).map((b) => ({ ...b }));
    for (const b of normOwn) {
      if (!b || b.type === 'pause' || (validColKeys.size > 0 && !validColKeys.has(b.day))) continue;
      if (!teacherTokensMatchUser(b.teachers, teacher, lookup)) continue;
      coursesInvolvedSet.add(shortName);
      blocks.push({
        ...b,
        id: `tblk::course::${c.id}::${b.id}`,
        title: `${c.icon || '☀️'} ${shortName}: ${b.title || 'Modul'}`,
        _origTitle: b.title || 'Modul',
        sourceKind: 'course',
        courseId: c.id,
        courseTitle: c.title,
        contextLabel: `${c.icon || '☀️'} ${shortName}`
      });
    }

    const tracks = normalizeSpecialWeekSubTracks(c.subTracks);
    for (const tr of tracks) {
      if (teacherTokensMatchUser(tr.leaders, teacher, lookup)) {
        leaderCourseTitles.push(`${shortName} (${tr.name})`);
      }
      const normTr = dayColumns.length
        ? normalizeScheduleForColumns(
            (tr.schedule || []).map((b) => ({ ...b })),
            dayColumns
          )
        : (tr.schedule || []).map((b) => ({ ...b }));
      for (const b of normTr) {
        if (!b || b.type === 'pause' || (validColKeys.size > 0 && !validColKeys.has(b.day))) continue;
        if (!teacherTokensMatchUser(b.teachers, teacher, lookup)) continue;
        coursesInvolvedSet.add(`${shortName} (${tr.name})`);
        blocks.push({
          ...b,
          id: `tblk::track::${c.id}::${tr.id}::${b.id}`,
          color: b.color || tr.color || '#0284c7',
          title: `${tr.icon || '🎯'} ${shortName} (${tr.name}): ${b.title || 'Modul'}`,
          _origTitle: b.title || 'Modul',
          sourceKind: 'subtrack',
          courseId: c.id,
          courseTitle: c.title,
          trackId: tr.id,
          trackName: tr.name,
          contextLabel: `${c.icon || '☀️'} ${shortName} · ${tr.icon || '🎯'} ${tr.name}`
        });
      }
    }
  }

  blocks.sort(
    (a, b) =>
      String(a.day || '').localeCompare(String(b.day || '')) ||
      timeToMinutes(a.start) - timeToMinutes(b.start)
  );

  /** @type {Array<{ day: string, dayLabel: string, overlapStart: string, overlapEnd: string, blockA: any, blockB: any }>} */
  const conflicts = [];
  const colByKey = new Map(dayColumns.map((c) => [c.key, c]));
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i];
      const b = blocks[j];
      if (a.day !== b.day) continue;
      const aS = timeToMinutes(a.start);
      const aE = timeToMinutes(a.end);
      const bS = timeToMinutes(b.start);
      const bE = timeToMinutes(b.end);
      if (aS < bE && bS < aE) {
        a._hasConflict = true;
        b._hasConflict = true;
        const col = colByKey.get(a.day);
        const dayLabel = col
          ? `${col.label} ${col.isoDate ? formatDanishDate(col.isoDate) : ''}`.trim()
          : a.day;
        conflicts.push({
          day: a.day,
          dayLabel,
          overlapStart: a.start >= b.start ? a.start : b.start,
          overlapEnd: a.end <= b.end ? a.end : b.end,
          blockA: a,
          blockB: b
        });
      }
    }
  }

  let uvMin = 0;
  let samvaerMin = 0;
  let otherMin = 0;
  for (const b of blocks) {
    const durMin = Math.max(0, timeToMinutes(b.end) - timeToMinutes(b.start));
    if (b.type === 'undervisning') uvMin += durMin;
    else if (b.type === 'samvaer') samvaerMin += durMin;
    else otherMin += durMin;
  }

  return {
    teacher,
    weekKey,
    weekNum: parseShortCourseWeekNumber(weekKey, minStart, maxEnd) || 27,
    minStart,
    maxEnd,
    dayColumns,
    blocks,
    mealBlocks,
    conflicts,
    uvHours: round1(uvMin / 60),
    samvaerHours: round1(samvaerMin / 60),
    totalActiveHours: round1((uvMin + samvaerMin + otherMin) / 60),
    coursesInvolved: [...coursesInvolvedSet],
    leaderCourseTitles: [...new Set(leaderCourseTitles)]
  };
}

/**
 * Finder alle undervisere (både faste og eksterne), der har timer, lederrolle eller QR-deling i en given kursusuge.
 * @param {any} yearDoc
 * @param {string} weekKey
 * @param {Array<any>} [globalTeachers]
 */
export function collectShortCourseWeekActiveTeachers(yearDoc, weekKey, globalTeachers = []) {
  if (!yearDoc || !weekKey) return [];
  const allTeachers = buildCombinedShortCourseTeachers(globalTeachers, yearDoc);
  const lookup = buildTeacherLookup(allTeachers);
  const candidateIds = new Set();

  const addTok = (tok) => {
    const t = lookup.resolve(tok);
    if (t && !t.mergedInto && !String(t.role || '').startsWith('calendar_')) candidateIds.add(String(t.id));
  };

  for (const fr of getNormalizedWeekSharedFrames(yearDoc, weekKey)) {
    for (const b of fr.schedule || []) {
      for (const tok of b?.teachers || []) addTok(tok);
    }
  }

  for (const c of yearDoc.courses || []) {
    if (!c || c.archived || computeShortCourseWeekKey(c.startDate, c.endDate) !== weekKey) continue;
    for (const tok of c.leaders || []) addTok(tok);
    for (const b of c.schedule || []) {
      for (const tok of b?.teachers || []) addTok(tok);
    }
    for (const tr of c.subTracks || []) {
      for (const tok of tr?.leaders || []) addTok(tok);
      for (const b of tr?.schedule || []) {
        for (const tok of b?.teachers || []) addTok(tok);
      }
    }
  }

  for (const sk of Object.keys(yearDoc.teacherWeekShares || {})) {
    if (sk.startsWith(`${weekKey}::`)) {
      addTok(sk.slice(weekKey.length + 2));
    }
  }

  /** @type {any[]} */
  const results = [];
  for (const tid of candidateIds) {
    const rep = buildShortCourseTeacherWeekSchedule(yearDoc, weekKey, tid, globalTeachers);
    results.push({
      teacher: rep.teacher,
      moduleCount: rep.blocks.length,
      uvHours: rep.uvHours,
      samvaerHours: rep.samvaerHours,
      totalActiveHours: rep.totalActiveHours,
      conflictsCount: rep.conflicts.length,
      report: rep
    });
  }

  return results.sort(
    (a, b) =>
      Number(b.moduleCount > 0) - Number(a.moduleCount > 0) ||
      String(a.teacher.name || '').localeCompare(String(b.teacher.name || ''), 'da')
  );
}
