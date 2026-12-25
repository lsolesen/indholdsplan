/**
 * Ren domænemotor for Korte Højskolekurser (`src/domain/short-courses-engine.js`).
 *
 * Implementerer lov- og tilskudsreglerne for korte kurser (Højskoleloven § 1, § 12–15 & Tilskudsbekendtgørelsen § 12 & § 17):
 * - Standard-indholdsplan på skoleårsniveau (`yearDocs`) med valgfri overstyring på det enkelte kursus (`docOverrides`).
 * - Fælles ugeramme (`sharedWeekFrames`) for sideløbende kurser i samme kalenderuge + kursets eget `🌐 Fællesskema` og `🔀 Spor` (fx Familiehøjskole Voksne/Børn).
 * - Eksakt Krydsskema-beregning på 3 dagsafsnit (Formiddag kl. 06–12, Eftermiddag kl. 12–18, Aften kl. 18–24) med krav om ≥ 90 min. (1,5 t.) netto-aktivitet pr. kryds, samt sammentælling af 2 halve ankomst-/afrejsedage til 1,0 hel dag.
 * - UBAK- og modulbeskrivelsestjek (inkl. worst-case spor og 14-timers regel ved > 28 UV-timer).
 * - Fastansatte højskolelærere vs. timelærere samt 10-punkts Ministerie-tjekliste.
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
import { calculateTeacherHoursBreakdown } from './ubak-engine.js';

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

/**
 * Udleder standard-afdeling (fx "Sommerkurser 2027") ud fra kursets startdato.
 * @param {string} startDate
 * @returns {string}
 */
export function inferDepartmentFromStartDate(startDate) {
  if (!startDate || startDate.length < 7) return 'Sommerkurser';
  const yr = startDate.slice(0, 4);
  const mo = Number(startDate.slice(5, 7));
  if (mo >= 5 && mo <= 8) return `Sommerkurser ${yr}`;
  if (mo >= 9 && mo <= 11) return `Efterårskurser ${yr}`;
  return `Vinter- & Forårskurser ${yr}`;
}

/**
 * Nøgle for fælles ugeramme mellem sideløbende korte kurser (fx `2027-U27`).
 * @param {string} startDate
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
 * Synkroniserer korte kurser (`courseType === 'short'` eller `'medium'`) fra skoleårets Årsplan
 * ind i `shortCourseYearDoc.courses` uden at overskrive eksisterende skemaer eller beskrivelser.
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {any} annualPlanYear
 * @returns {{ updatedYearDoc: import('../types.js').ShortCourseYearDoc, addedCount: number, updatedDatesCount: number }}
 */
export function syncShortCoursesFromAnnualPlan(yearDoc, annualPlanYear) {
  const nextDoc = structuredCloneSafe(yearDoc);
  if (!Array.isArray(nextDoc.courses)) nextDoc.courses = [];
  if (!Array.isArray(nextDoc.departments)) nextDoc.departments = [];
  const deletedIds = nextDoc.deletedIds || {};

  const annualShortList = (annualPlanYear?.courses || []).filter(
    (c) => c && (c.courseType === 'short' || c.courseType === 'medium')
  );

  let addedCount = 0;
  let updatedDatesCount = 0;

  for (const ac of annualShortList) {
    const existing = nextDoc.courses.find((sc) => sc.annualCourseId === ac.id || sc.id === `sc-${ac.id}`);
    const dept = inferDepartmentFromStartDate(ac.startDate);
    if (!nextDoc.departments.includes(dept)) {
      nextDoc.departments.push(dept);
    }

    if (existing) {
      if (
        (ac.startDate && existing.startDate !== ac.startDate) ||
        (ac.endDate && existing.endDate !== ac.endDate)
      ) {
        existing.startDate = ac.startDate;
        existing.endDate = ac.endDate;
        updatedDatesCount += 1;
      }
      if (ac.expectedStudents && !existing.expectedStudents) {
        existing.expectedStudents = Number(ac.expectedStudents || 0);
      }
      continue;
    }

    const candidateId = `sc-${ac.id}`;
    if (deletedIds[candidateId]) continue;

    const isFam = /familie/i.test(ac.title || '');
    nextDoc.courses.push({
      id: candidateId,
      annualCourseId: ac.id,
      department: dept,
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

  return { updatedYearDoc: nextDoc, addedCount, updatedDatesCount };
}

/**
 * Opløser gældende generelle rammetekster for et kort kursus (arver skoleårets `yearDocs`, medmindre kurset overstyrer feltet).
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {import('../types.js').ShortCourseDoc} course
 * @returns {Array<{ key: string, title: string, lawRef: string, hint: string, html: string, isOverridden: boolean, hasContent: boolean }>}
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
 * Sammenfletter den valgfrie `🏡 Fælles ugeramme` (fra sideløbende sommerkurser i samme uge) med kursets eget `🌐 Fællesskema`.
 *
 * @param {import('../types.js').ShortCourseDoc} course
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {Array<any> | null} [customDays]
 * @param {Array<any> | null} [overrideCourseCommonSchedule]
 * @returns {{ mergedCommon: Array<any>, sharedWeekBlocks: Array<any>, excludedSharedBlocks: Array<any>, weekKey: string }}
 */
export function buildCourseCommonWithSharedWeekFrame(
  course,
  yearDoc,
  customDays = null,
  overrideCourseCommonSchedule = null
) {
  const cols = customDays || buildDateRangeColumns(course?.startDate, course?.endDate);
  const weekKey = computeShortCourseWeekKey(course?.startDate || '', course?.endDate || '');
  const rawShared =
    weekKey && yearDoc?.sharedWeekFrames?.[weekKey]?.schedule
      ? yearDoc.sharedWeekFrames[weekKey].schedule
      : [];
  const normShared = cols
    ? normalizeScheduleForColumns(
        rawShared.map((b) => ({ ...b })),
        cols
      )
    : rawShared.map((b) => ({ ...b }));

  const validColKeys = cols ? new Set(cols.map((c) => c.key)) : null;
  const inRangeShared = validColKeys ? normShared.filter((b) => validColKeys.has(b.day)) : normShared;

  const excludedSet = new Set((course?.excludedSharedWeekIds || []).map(String));
  const inheritShared = course?.inheritSharedWeekFrame !== false && inRangeShared.length > 0;

  const inheritedShared = inheritShared
    ? inRangeShared
        .filter((b) => !excludedSet.has(String(b.id)))
        .map((b) => ({
          ...b,
          id: `inh::wkframe::${b.id}`,
          _isInheritedCommon: true,
          _isFromSharedWeekFrame: true,
          _commonBlockId: String(b.id)
        }))
    : [];

  const excludedSharedBlocks = inheritShared
    ? inRangeShared.filter((b) => excludedSet.has(String(b.id)))
    : [];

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
    sharedWeekBlocks: inRangeShared,
    excludedSharedBlocks,
    weekKey
  };
}

function overlapMinutes(startMin, endMin, winStart, winEnd) {
  const s = Math.max(startMin, winStart);
  const e = Math.min(endMin, winEnd);
  return Math.max(0, e - s);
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
    const pauses = dayBlocks
      .filter((b) => b.type === 'pause')
      .map((p) => [timeToMinutes(p.start), timeToMinutes(p.end)]);

    let morningMin = 0;
    let afternoonMin = 0;
    let eveningMin = 0;
    let dayUvMin = 0;
    let daySamvaerMin = 0;

    for (const b of dayBlocks) {
      if (b.type !== 'undervisning' && b.type !== 'samvaer') continue;
      const bStart = timeToMinutes(b.start);
      const bEnd = timeToMinutes(b.end);
      if (bEnd <= bStart) continue;

      const windows = [
        { key: 'morning', wStart: 0, wEnd: 12 * 60 },
        { key: 'afternoon', wStart: 12 * 60, wEnd: 18 * 60 },
        { key: 'evening', wStart: 18 * 60, wEnd: 24 * 60 }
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
        dayUvMin += netBlockMin;
        uvMinutesTotal += netBlockMin;
        ubakMinutesWeighted += netBlockMin * (Number(b.ubakPct ?? 0) / 100);
      } else {
        daySamvaerMin += netBlockMin;
        samvaerMinutesTotal += netBlockMin;
      }
    }

    const morningCross = morningMin >= 90;
    const afternoonCross = afternoonMin >= 90;
    const eveningCross = eveningMin >= 90;
    const crossCount = (morningCross ? 1 : 0) + (afternoonCross ? 1 : 0) + (eveningCross ? 1 : 0);

    let dayCredit = 0;
    if (crossCount >= 2) {
      dayCredit = 1.0;
    } else if (crossCount === 1 && isBoundaryDay) {
      dayCredit = 0.5;
    }

    return {
      key: col.key,
      label: col.label,
      isoDate: col.isoDate || '',
      isBoundaryDay,
      morningMin,
      afternoonMin,
      eveningMin,
      morningCross,
      afternoonCross,
      eveningCross,
      crossCount,
      dayCredit,
      uvHours: round1(dayUvMin / 60),
      samvaerHours: round1(daySamvaerMin / 60)
    };
  });

  const rawDayCredits = dayRows.reduce((s, r) => s + r.dayCredit, 0);
  const halfDaysCount = dayRows.filter((r) => r.dayCredit === 0.5).length;
  const fullDaysOnly = dayRows.filter((r) => r.dayCredit === 1.0).length;
  const pairedFromHalves = Math.floor(halfDaysCount / 2);
  const effectiveTeachingDays = fullDaysOnly + pairedFromHalves;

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
  const courseDays = validDates ? Math.round((eDt.getTime() - sDt.getTime()) / 86400000) + 1 : 0;

  const isWholeWeekOrMore = courseDays >= 7;
  const meetsMinDuration = courseDays >= 4 && courseDays <= 13;
  const subsidyWeeks = courseDays >= 7 ? 1.0 : courseDays >= 4 ? 0.65 : 0;
  const reqHours = isWholeWeekOrMore ? round1(21 * Math.max(1, Math.floor(courseDays / 7))) : 17;
  const reqDays = isWholeWeekOrMore ? 5 * Math.max(1, Math.floor(courseDays / 7)) : 4;

  const customDays = buildDateRangeColumns(course?.startDate, course?.endDate) || [];
  const { mergedCommon, sharedWeekBlocks, excludedSharedBlocks, weekKey } =
    buildCourseCommonWithSharedWeekFrame(course, yearDoc, customDays);

  const subTracks = normalizeSpecialWeekSubTracks(course?.subTracks);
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
  const uvModules = combinedAllBlocks.filter((b) => b && b.type === 'undervisning');
  const describedUvModules = uvModules.filter((b) => Boolean(String(b.content || '').trim()));
  const allModulesDescribed = uvModules.length > 0 && describedUvModules.length === uvModules.length;

  const hasOverviewDesc = stripHtmlPlain(course?.overviewHtml).length >= 25;
  const effectiveDocs = resolveEffectiveShortCourseDocs(yearDoc, course);
  const allFrameworkDocsReady = effectiveDocs.every((d) => d.hasContent);

  const tMap = new Map((teachersList || []).map((t) => [String(t.id).toLowerCase(), t]));
  const tInitMap = new Map(
    (teachersList || []).filter((t) => t?.initials).map((t) => [String(t.initials).toUpperCase(), t])
  );
  const resolveT = (tok) =>
    tMap.get(String(tok || '').toLowerCase()) || tInitMap.get(String(tok || '').toUpperCase()) || null;

  let fastHours = 0;
  let hourlyHours = 0;
  const fallbackLeaders = Array.isArray(course?.leaders) ? course.leaders : [];

  for (const m of uvModules) {
    const dur = Math.max(0, (timeToMinutes(m.end) - timeToMinutes(m.start)) / 60);
    if (dur <= 0) continue;
    const assigned = Array.isArray(m.teachers) && m.teachers.length > 0 ? m.teachers : fallbackLeaders;
    if (assigned.length === 0) {
      fastHours += dur;
      continue;
    }
    const share = dur / assigned.length;
    for (const tid of assigned) {
      const tObj = resolveT(tid);
      if (tObj && tObj.employment === 'timelaerer') hourlyHours += share;
      else fastHours += share;
    }
  }
  const totalEvaluatedModHours = fastHours + hourlyHours;
  const fastTeacherPct =
    totalEvaluatedModHours > 0 ? round1((fastHours / totalEvaluatedModHours) * 100) : 100;
  const hourlyTeacherPct = round1(100 - fastTeacherPct);
  const hasAssignedLeaders = fallbackLeaders.length > 0;
  const ownTeachingAtLeast25Pct = fastTeacherPct >= 25;

  const approverName = String(course?.approvedBy || yearDoc?.defaultApprover || '').trim();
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
        ? `Godkendt af ${approverName} den ${formatDanishDate(approvedDate)}${yearDoc?.boardDelegationDate ? ` (bemyndiget af bestyrelsen ${formatDanishDate(yearDoc.boardDelegationDate)})` : ''}${!approvedBeforeStart ? ' — OBS: Dato ligger efter kursusstart!' : ''}.`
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
      evidence: `${minDaysTrack.kryds.effectiveTeachingDays} hele dage dokumenteret (${minDaysTrack.kryds.fullDaysOnly} fulde dage${minDaysTrack.kryds.halfDaysCount >= 2 ? ' + 2 halve ankomst-/afrejsedage = 1 hel dag' : ''}).`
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
      evidence: hasAssignedLeaders
        ? `Fastansatte højskolelærere: ${fastTeacherPct}% (${round1(fastHours)} t.) · Timelærere/eksterne: ${hourlyTeacherPct}% (${round1(hourlyHours)} t.).`
        : 'Mangler påsætning af ansvarlige lærere på kurset.'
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
      detail: hasAssignedLeaders ? `${fallbackLeaders.length} påsat` : 'Mangler'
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
 * Opsummerer alle korte kurser i et skoleår inkl. samlet fastansat vs. timelærer-andel
 * (både isoleret på korte kurser og kombineret med skoleårets indlæste lange kurser).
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

  // Medtag indlæste lange semestre der hører til dette skoleår (fx E2026 + F2027 i 2026/2027)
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
