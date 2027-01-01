import { normalizePersonNameForMatch } from './teacher-dedup.js';
/**
 * Lov-, UBAK-, Timelærer- & Flyttedags-motor
 * (Højskoleloven § 1, § 14, § 15 og Tilskudsbekendtgørelsen § 12 stk. 4 & § 17)
 */

import {
  buildDateRangeColumns,
  computeVisualScheduleStats,
  formatShortDayMonth,
  getWeekDatesMap
} from './calendar-engine.js';
import { calculateLessonPlanWeightedUbak } from './lesson-ubak.js';
import { summarizeSubTracksHoursAndUbak } from './special-week-tracks.js';

/**
 * Returnerer fagets effektive UBAK-procent.
 * Når `offering.useLessonAvgUbak` er slået til, bruges den varigheds-vægtede UBAK-% fra lektionsplanen.
 * @param {any} offering
 * @param {Set<string> | null} [cancelledIds]
 * @returns {number}
 */
export function getEffectiveUbakPct(offering, cancelledIds = null) {
  if (offering.useLessonAvgUbak) {
    const summary = calculateLessonPlanWeightedUbak(offering.lessons || [], {
      defaultUbakPct: Number(offering.ubakPct || 0),
      cancelledIds: cancelledIds || new Set()
    });
    if (summary.filledCount > 0) {
      return summary.filledWeightedUbakPct;
    }
    if (summary.activeCount > 0) {
      return summary.weightedUbakPct;
    }
  }
  return Number(offering.ubakPct || 0);
}

/**
 * Bygger case-insensitivt opslag fra e-mail/id, alias-e-mails, initialer og fulde navn til underviser-objektet.
 * Foretrækker altid aktive lærere frem for arkiverede historiske dubletter.
 * @param {Array<any>} teachersList
 */
export function buildTeacherLookup(teachersList) {
  /** @type {Map<string, any>} */
  const byLowId = new Map();
  /** @type {Map<string, any>} */
  const byUpInit = new Map();
  /** @type {Map<string, any>} */
  const byNormName = new Map();

  for (const t of teachersList || []) {
    if (!t || !t.id || t.mergedInto) continue;
    const lowId = String(t.id).toLowerCase().trim();
    byLowId.set(lowId, t);
    if (Array.isArray(t.aliases)) {
      for (const al of t.aliases) {
        const alLow = String(al || '')
          .toLowerCase()
          .trim();
        if (alLow && (!byLowId.has(alLow) || !t.archived)) {
          byLowId.set(alLow, t);
        }
      }
    }
    if (t.initials) {
      const initKey = String(t.initials).toUpperCase().trim();
      if (initKey && (!byUpInit.has(initKey) || !t.archived)) {
        byUpInit.set(initKey, t);
      }
    }
    const normNm = normalizePersonNameForMatch(t.name);
    if (normNm && normNm.length > 3 && (!byNormName.has(normNm) || !t.archived)) {
      byNormName.set(normNm, t);
    }
  }

  /** @param {any} rawToken */
  const resolve = (rawToken) => {
    const tok = String(rawToken || '').trim();
    if (!tok) return null;
    const low = tok.toLowerCase();
    const direct =
      byLowId.get(low) || byUpInit.get(tok.toUpperCase()) || byNormName.get(normalizePersonNameForMatch(tok));
    if (direct) return direct;
    if (low.includes('@')) {
      const localName = normalizePersonNameForMatch(low.split('@')[0]);
      if (localName) {
        return byNormName.get(localName) || byUpInit.get(localName.toUpperCase()) || null;
      }
    }
    return null;
  };

  return {
    byLowId,
    byUpInit,
    byNormName,
    resolve,
    /** @param {any} rawToken */
    resolveId(rawToken) {
      const tok = String(rawToken || '').trim();
      if (!tok) return '';
      const found = resolve(tok);
      return found ? String(found.id) : tok;
    }
  };
}

/**
 * Tjekker om en liste af lærer-tokens (e-mail, alias-e-mail eller initialer) matcher brugeren.
 * @param {Array<any> | null | undefined} rawTokens
 * @param {any} user
 * @param {any} [lookup]
 * @returns {boolean}
 */
export function teacherTokensMatchUser(rawTokens, user, lookup = null) {
  if (!user || !Array.isArray(rawTokens) || rawTokens.length === 0) return false;
  const uidLow = String(user.id || '')
    .toLowerCase()
    .trim();
  const uInitUp = String(user.initials || '')
    .toUpperCase()
    .trim();
  const uNormName = normalizePersonNameForMatch(user.name);
  const uAliases = new Set(
    (Array.isArray(user.aliases) ? user.aliases : []).map((x) =>
      String(x || '')
        .toLowerCase()
        .trim()
    )
  );

  for (const raw of rawTokens) {
    const tok = String(raw || '').trim();
    if (!tok) continue;
    const low = tok.toLowerCase();
    if (uidLow && (low === uidLow || uAliases.has(low))) return true;
    if (uInitUp && tok.toUpperCase() === uInitUp) return true;
    if (lookup) {
      const resolved = lookup.resolve(tok);
      if (resolved && String(resolved.id).toLowerCase().trim() === uidLow) return true;
    }
    if (uNormName && low.includes('@')) {
      const localNm = normalizePersonNameForMatch(low.split('@')[0]);
      if (localNm && localNm === uNormName) return true;
    }
  }
  return false;
}

/**
 * Finder en undervisers effektive ansættelsesforhold på et specifikt langt kursus.
 * Respekterer evt. kursusspecifik overstyring (semester.teacherEmploymentOverrides),
 * og falder ellers tilbage til underviserens generelle ansættelse fra Lærere-kartoteket.
 * @param {any} semester
 * @param {any} teacherObj
 * @param {string} [fallbackToken='']
 * @returns {{ employment: 'fast' | 'timelaerer', defaultEmployment: 'fast' | 'timelaerer', overrideEmployment: 'fast' | 'timelaerer' | '', isOverridden: boolean }}
 */
export function resolveSemesterTeacherEmployment(semester, teacherObj, fallbackToken = '') {
  /** @type {'fast' | 'timelaerer'} */
  const defaultEmployment = teacherObj?.employment === 'timelaerer' ? 'timelaerer' : 'fast';
  const rawOverrides =
    semester && typeof semester.teacherEmploymentOverrides === 'object' && semester.teacherEmploymentOverrides
      ? semester.teacherEmploymentOverrides
      : null;
  if (!rawOverrides) {
    return {
      employment: defaultEmployment,
      defaultEmployment,
      overrideEmployment: '',
      isOverridden: false
    };
  }

  /** @type {string[]} */
  const candidateKeys = [];
  if (teacherObj?.id) candidateKeys.push(String(teacherObj.id));
  if (Array.isArray(teacherObj?.aliases)) {
    for (const al of teacherObj.aliases) {
      if (al) candidateKeys.push(String(al));
    }
  }
  if (fallbackToken) candidateKeys.push(String(fallbackToken));

  /** @type {'fast' | 'timelaerer' | ''} */
  let foundOverride = '';
  for (const cand of candidateKeys) {
    const direct = rawOverrides[cand] || rawOverrides[cand.toLowerCase()];
    if (direct === 'fast' || direct === 'timelaerer') {
      foundOverride = direct;
      break;
    }
  }
  if (!foundOverride) {
    const lowSet = new Set(candidateKeys.map((k) => k.toLowerCase().trim()).filter(Boolean));
    for (const [k, v] of Object.entries(rawOverrides)) {
      if ((v === 'fast' || v === 'timelaerer') && lowSet.has(k.toLowerCase().trim())) {
        foundOverride = v;
        break;
      }
    }
  }

  /** @type {'fast' | 'timelaerer'} */
  const effective = foundOverride || defaultEmployment;
  return {
    employment: effective,
    defaultEmployment,
    overrideEmployment: foundOverride,
    isOverridden: Boolean(foundOverride && foundOverride !== defaultEmployment)
  };
}

export function calculateTeacherHoursBreakdown(semester, teachersList) {
  const activeOfferings = (semester?.offerings || []).filter((o) => !o.archived);
  const activeTeachers = (teachersList || []).filter(
    (t) => !t.archived && !String(t.role || '').startsWith('calendar_')
  );
  const teacherLookup = buildTeacherLookup(teachersList);

  let totalCourseHours = 0;
  let fastTeacherHours = 0;
  let hourlyTeacherHours = 0;
  /** @type {any[]} */
  const hourlyCoursesBreakdown = [];
  const perTeacherMap = new Map();

  for (const t of activeTeachers) {
    perTeacherMap.set(t.id, { hours: 0, courses: [], specialWeeks: [] });
  }

  for (const o of activeOfferings) {
    const hrs = Number(o.plannedHours || 0);
    const ts = o.teachers || [];
    if (ts.length === 0) continue;

    if (hrs > 0) totalCourseHours += hrs;
    const share = hrs > 0 ? hrs / ts.length : 0;
    let courseHourlyHrs = 0;
    /** @type {any[]} */
    const courseHourlyTeachers = [];

    for (const email of ts) {
      const t = teacherLookup.resolve(email);
      const keyId = t ? String(t.id) : String(email);
      if (!perTeacherMap.has(keyId)) {
        perTeacherMap.set(keyId, { hours: 0, courses: [], specialWeeks: [] });
      }
      const pt = perTeacherMap.get(keyId);
      if (pt) {
        if (hrs > 0) {
          pt.hours = Math.round((pt.hours + share) * 100) / 100;
        }
        if (!pt.courses.includes(o)) pt.courses.push(o);
      }

      if (hrs > 0) {
        const empInfo = resolveSemesterTeacherEmployment(semester, t, String(email));
        if (empInfo.employment === 'timelaerer') {
          hourlyTeacherHours += share;
          courseHourlyHrs += share;
          courseHourlyTeachers.push(
            t || {
              id: String(email),
              name: String(email),
              initials: String(email).slice(0, 3).toUpperCase(),
              employment: 'timelaerer'
            }
          );
        } else {
          fastTeacherHours += share;
        }
      }
    }

    if (courseHourlyHrs > 0) {
      hourlyCoursesBreakdown.push({
        offering: o,
        totalHours: Math.round(hrs * 10) / 10,
        hourlyHours: Math.round(courseHourlyHrs * 10) / 10,
        hourlyTeachers: courseHourlyTeachers
      });
    }
  }

  for (const sw of semester?.specialWeeks || []) {
    if (!sw) continue;
    /** @type {any[]} */
    const swTokens = Array.isArray(sw.leaders) ? [...sw.leaders] : [];
    for (const tr of sw.subTracks || []) {
      if (tr && Array.isArray(tr.leaders)) swTokens.push(...tr.leaders);
    }
    for (const tok of swTokens) {
      const t = teacherLookup.resolve(tok);
      const keyId = t ? String(t.id) : String(tok || '').trim();
      if (!keyId) continue;
      if (!perTeacherMap.has(keyId)) {
        perTeacherMap.set(keyId, { hours: 0, courses: [], specialWeeks: [] });
      }
      const pt = perTeacherMap.get(keyId);
      if (pt && !pt.specialWeeks.includes(sw)) pt.specialWeeks.push(sw);
    }
  }

  const hourlyTeacherPct =
    totalCourseHours > 0 ? Math.round((hourlyTeacherHours / totalCourseHours) * 1000) / 10 : 0;
  const fastTeacherPct = totalCourseHours > 0 ? Math.round((100 - hourlyTeacherPct) * 10) / 10 : 100;

  const fastStaff = activeTeachers.filter(
    (t) => resolveSemesterTeacherEmployment(semester, t, t.id).employment !== 'timelaerer'
  );
  const hourlyStaff = activeTeachers.filter(
    (t) => resolveSemesterTeacherEmployment(semester, t, t.id).employment === 'timelaerer'
  );

  return {
    totalCourseHours: Math.round(totalCourseHours * 10) / 10,
    fastTeacherHours: Math.round(fastTeacherHours * 10) / 10,
    hourlyTeacherHours: Math.round(hourlyTeacherHours * 10) / 10,
    fastTeacherPct,
    hourlyTeacherPct,
    fastStaffCount: fastStaff.length,
    hourlyStaffCount: hourlyStaff.length,
    activeFastCount: fastStaff.filter((t) => (perTeacherMap.get(t.id)?.courses.length || 0) > 0).length,
    activeHourlyCount: hourlyStaff.filter((t) => (perTeacherMap.get(t.id)?.courses.length || 0) > 0).length,
    hourlyCoursesBreakdown,
    perTeacherMap
  };
}

/** @type {WeakMap<object, { sig: string, result: any }>} */
const _complianceMemoCache = new WeakMap();

function buildComplianceSignature(sem, teachersList) {
  if (!sem || typeof sem !== 'object') return '';
  const wks = sem.weeks || [];
  let wkSig = '';
  for (let i = 0; i < wks.length; i++) {
    const w = wks[i];
    const offK = w.offDays ? Object.keys(w.offDays).length : 0;
    const ovL = Array.isArray(w.overrideSchedule) ? w.overrideSchedule.length : -1;
    wkSig += `${w.week}:${w.kind}:${w.teachingHours}:${w.ubakHours}:${w.teachingDays}:${w.overnightNights || 0}:${offK}:${ovL}:${w.updatedAt || ''}|`;
  }
  const offs = sem.offerings || [];
  let offSig = '';
  for (let i = 0; i < offs.length; i++) {
    const o = offs[i];
    offSig += `${o.id}:${o.archived ? 1 : 0}:${o.ubakPct}:${o.useLessonAvgUbak ? 1 : 0}:${o.plannedHours}:${o.language || ''}:${(o.teachers || []).join(',')}:${(o.lessons || []).length}:${o.updatedAt || ''}:${o.lessonsUpdatedAt || ''}|`;
  }
  const sws = sem.specialWeeks || [];
  let swSig = '';
  for (let i = 0; i < sws.length; i++) {
    const s = sws[i];
    swSig += `${s.id}:${s.week}:${s.startDate || ''}:${s.endDate || ''}:${s.overnightNights ?? ''}:${(s.schedule || []).length}:${(s.subTracks || []).length}:${s.updatedAt || ''}|`;
  }
  const flytSig = (sem.flyttedage || [])
    .map((f) => `${f.id}:${f.fromWeek}:${f.toWeek}:${f.fromDayKey || ''}:${f.toDayKey || ''}`)
    .join('|');
  const tSig = (teachersList || []).map((t) => `${t.id}:${t.employment}:${t.updatedAt || ''}`).join('|');
  const empOv = sem.teacherEmploymentOverrides ? JSON.stringify(sem.teacherEmploymentOverrides) : '';
  return `${sem.id}::${sem.startDate}::${sem.endDate}::${sem.totalWeeks}::${sem.metaUpdatedAt || ''}::${sem.baseScheduleUpdatedAt || ''}::${(sem.baseSchedule || []).length}::${(sem.holidays || []).length}::${flytSig}::${empOv}::${wkSig}::${offSig}::${swSig}::${tSig}`;
}

export function calculateCompliance(semester, teachersList) {
  if (semester && typeof semester === 'object') {
    const sig = buildComplianceSignature(semester, teachersList);
    const cached = _complianceMemoCache.get(semester);
    if (sig && cached && cached.sig === sig) return cached.result;
    const computed = _calculateComplianceUncached(semester, teachersList);
    if (sig) _complianceMemoCache.set(semester, { sig, result: computed });
    return computed;
  }
  return _calculateComplianceUncached(semester, teachersList);
}

function _calculateComplianceUncached(semester, teachersList) {
  const activeOfferings = (semester.offerings || []).filter((o) => !o.archived);
  const weeks = semester.weeks || [];
  const flyttedage = semester.flyttedage || [];

  const commonWeeklyHours = (semester.commonWeeklySubjects || []).reduce(
    (s, c) => s + Number(c.weeklyHours || 0),
    0
  );
  const commonWeeklyUbak = (semester.commonWeeklySubjects || []).reduce(
    (s, c) => s + Number(c.weeklyHours || 0) * (Number(c.ubakPct || 0) / 100),
    0
  );

  const groupStats = (group, periodId) => {
    const items = activeOfferings.filter((o) => o.group === group && (!periodId || o.periodId === periodId));
    if (items.length === 0) return { count: 0, min: 0, avg: 0, minCourse: null };
    let minVal = Infinity,
      minCourse = /** @type {any} */ (null),
      sum = 0;
    for (const o of items) {
      const pct = getEffectiveUbakPct(o);
      sum += pct;
      if (pct < minVal) {
        minVal = pct;
        minCourse = o.title;
      }
    }
    return { count: items.length, min: minVal, avg: sum / items.length, minCourse };
  };

  const slotHours = (group) =>
    (semester.scheduleSlots?.[group] || []).reduce((s, sl) => s + Number(sl.hours || 0), 0);
  const b1H = slotHours('idraet_b1') || 4.3;
  const b2H = slotHours('idraet_b2') || 4.3;
  const kompH = slotHours('kompetence') || 4.25;
  const inspH = slotHours('inspiration') || 1.75;

  let totalStudentHours = 0;
  let avgStudentUbakHours = 0;
  let worstStudentUbakHours = 0;

  const reducedByWeek = new Map();
  const increasedByWeek = new Map();
  for (const fd of flyttedage) {
    reducedByWeek.set(Number(fd.fromWeek), fd);
    increasedByWeek.set(Number(fd.toWeek), fd);
  }

  const weekReports = weeks.map((w, idx) => {
    const isFirstOrLast = (idx === 0 || idx === weeks.length - 1) && weeks.length >= 12;
    const isReduced = reducedByWeek.has(w.week);
    const isIncreased = increasedByWeek.has(w.week);

    // Ugedato-spænd til dokumentationstabel
    const dMap = getWeekDatesMap(semester, w.week);
    const startIso = dMap.man && dMap.man < semester.startDate ? semester.startDate : dMap.man || '';
    const endIso =
      dMap.son && dMap.son <= semester.endDate
        ? w.kind !== 'normal' || idx === 0 || idx === weeks.length - 1
          ? dMap.son
          : dMap.fre || dMap.son
        : semester.endDate || dMap.fre || '';
    const dateSpanLabel =
      startIso && endIso ? `${formatShortDayMonth(startIso)}–${formatShortDayMonth(endIso)}` : '';

    let reqDays = 5;
    let reqHours = 21;
    let flytLabel = '';
    if (isReduced) {
      reqDays = 4;
      reqHours = 17;
      flytLabel = `Flyttedag §12 stk. 4 (-1 dag → Uge ${reducedByWeek.get(w.week).toWeek})`;
    } else if (isIncreased) {
      reqDays = 6;
      reqHours = 25;
      flytLabel = `Flyttedag §12 stk. 4 (+1 dag ← Uge ${increasedByWeek.get(w.week).fromWeek})`;
    } else if (isFirstOrLast) {
      reqDays = 4;
      reqHours = 17;
      flytLabel = 'Start-/slutuge (§ 14 stk. 3: min. 4 dage / 17 t.)';
    } else if (w.flyttedag) {
      reqDays = 4;
      reqHours = 17;
      flytLabel = 'Helligdags-/flyttedagsuge';
    }

    let th = Number(w.teachingHours || 0);
    let uh = Number(w.ubakHours || 0);
    let days = Number(w.teachingDays || 0);

    let weekAvgUbakH = uh;
    let weekWorstUbakH = typeof w.worstTrackUbakHours === 'number' ? Number(w.worstTrackUbakHours) : uh;

    if (w.kind !== 'normal') {
      const swInWeek = (semester.specialWeeks || []).filter(
        (s) =>
          Number(s.week) === Number(w.week) &&
          s.category !== 'saerlig_dag' &&
          Array.isArray(s.subTracks) &&
          s.subTracks.length > 0
      );
      if (swInWeek.length > 0) {
        const evals = swInWeek
          .map((s) => {
            const cDays = buildDateRangeColumns(s.startDate, s.endDate);
            return summarizeSubTracksHoursAndUbak(s.schedule || [], s.subTracks, (sched) =>
              computeVisualScheduleStats(sched, undefined, null, cDays)
            );
          })
          .filter((ev) => ev.avgHours > 0);
        if (evals.length > 0) {
          th = evals[0].avgHours;
          uh = evals[0].avgUbakHours;
          days = Math.max(days, evals[0].maxDays);
          weekAvgUbakH = uh;
          weekWorstUbakH = Math.min(...evals.map((ev) => ev.worstUbakHours));
        }
      }
    }

    if (w.kind === 'normal') {
      const findPer = (grp) =>
        (semester.periods || []).find(
          (p) =>
            (p.groups || []).includes(grp) && w.week >= Number(p.startWeek) && w.week <= Number(p.endWeek)
        )?.id;
      const sB1 = groupStats('idraet_b1', findPer('idraet_b1') || 'P1');
      const sB2 = groupStats('idraet_b2', findPer('idraet_b2') || 'P1');
      const sK = groupStats('kompetence', findPer('kompetence') || 'K1');
      const sI = groupStats('inspiration', findPer('inspiration') || 'K1');

      const denom = commonWeeklyHours + b1H + b2H + kompH + inspH;
      const scale = denom > 0 ? th / denom : 1;
      weekAvgUbakH =
        (commonWeeklyUbak +
          b1H * ((sB1.count ? sB1.avg : 20) / 100) +
          b2H * ((sB2.count ? sB2.avg : 20) / 100) +
          kompH * ((sK.count ? sK.avg : 40) / 100) +
          inspH * ((sI.count ? sI.avg : 10) / 100)) *
        scale;
      weekWorstUbakH =
        (commonWeeklyUbak +
          b1H * ((sB1.count ? sB1.min : 20) / 100) +
          b2H * ((sB2.count ? sB2.min : 20) / 100) +
          kompH * ((sK.count ? sK.min : 40) / 100) +
          inspH * ((sI.count ? sI.min : 10) / 100)) *
        scale;

      // Hvis ugen har eksplicitte særforløb (fx 5. klasses-dag med højere UBAK end normalskema), tag det højeste af skemaets faktiske UBAK og model-snittet
      if (uh > weekAvgUbakH) {
        const diff = uh - weekAvgUbakH;
        weekAvgUbakH = uh;
        weekWorstUbakH = Math.min(th, weekWorstUbakH + diff * 0.85);
      }
    }

    totalStudentHours += th;
    avgStudentUbakHours += weekAvgUbakH;
    worstStudentUbakHours += weekWorstUbakH;

    const avgPctWk = th > 0 ? round1((weekAvgUbakH / th) * 100) : 0;
    const worstPctWk = th > 0 ? round1((weekWorstUbakH / th) * 100) : 0;

    /** @type {any[]} */
    const warnings = [];
    if (th < reqHours) warnings.push(`Mangler ${round1(reqHours - th)} UV-timer (krav: ${reqHours} t.)`);
    if (days < reqDays) warnings.push(`Mangler ${reqDays - days} aktivitetsdag(e) (krav: ${reqDays})`);

    const text = `${w.title || ''} ${w.notes || ''}`.toLowerCase();
    if (
      (text.includes('restitution') || text.includes('hjemrejse')) &&
      !isReduced &&
      !w.flyttedag &&
      (days < 5 || th < 21)
    ) {
      warnings.push('Restitutionsdag kræver flyttedag eller weekendaktivitet i samme uge!');
    }

    return {
      week: w.week,
      dateSpanLabel,
      title: w.title,
      notes: w.notes || '',
      kind: w.kind,
      teachingDays: days,
      reqDays,
      teachingHours: round1(th),
      reqHours,
      ubakHours: round1(weekAvgUbakH),
      ubakPct: avgPctWk,
      worstUbakHours: round1(weekWorstUbakH),
      worstUbakPct: worstPctWk,
      overnightNights: Number(w.overnightNights || 0),
      flytLabel,
      ok: warnings.length === 0,
      warnings
    };
  });

  const avgUbakPct = totalStudentHours > 0 ? (avgStudentUbakHours / totalStudentHours) * 100 : 0;
  const worstCaseUbakPct = totalStudentHours > 0 ? (worstStudentUbakHours / totalStudentHours) * 100 : 0;
  const avgWeeklyHours = weeks.length > 0 ? round1(totalStudentHours / weeks.length) : 0;
  const avgWeeklyUbakHours = weeks.length > 0 ? round1(avgStudentUbakHours / weeks.length) : 0;

  const failingWeeks = weekReports.filter((r) => !r.ok);
  const flyttedageCount = flyttedage.length;
  const flyttedageOk = flyttedageCount <= 4;

  const start = new Date(semester.startDate);
  const end = new Date(semester.endDate);
  const totalCourseDays = Math.max(
    1,
    Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1
  );
  const maxAllowedOvernights = Math.min(28, Math.floor(totalCourseDays / 7));
  const plannedWeekOvernights = weeks.reduce((s, w) => s + Number(w.overnightNights || 0), 0);
  const totalOvernights = plannedWeekOvernights + Number(semester.bivuakMaxNights || 0);
  const maxConsecutiveNights = Math.max(0, ...weeks.map((w) => Number(w.overnightNights || 0)));

  const tBreak = calculateTeacherHoursBreakdown(semester, teachersList);

  return {
    totalStudentHours: round1(totalStudentHours),
    avgStudentUbakHours: round1(avgStudentUbakHours),
    worstStudentUbakHours: round1(worstStudentUbakHours),
    avgUbakPct: round1(avgUbakPct),
    worstCaseUbakPct: round1(worstCaseUbakPct),
    avgWeeklyHours,
    avgWeeklyUbakHours,
    ubakOk: worstCaseUbakPct >= 50,
    weekReports,
    failingWeeks,
    weeklyOk: failingWeeks.length === 0 && flyttedageOk,
    flyttedageCount,
    flyttedageOk,
    totalCourseDays,
    totalOvernights,
    maxAllowedOvernights,
    maxConsecutiveNights,
    overnightsOk: totalOvernights <= maxAllowedOvernights && maxConsecutiveNights <= 16,
    hourlyTeacherPct: round1(tBreak.hourlyTeacherPct),
    fastTeacherPct: round1(tBreak.fastTeacherPct),
    hourlyTeacherOk: tBreak.hourlyTeacherPct <= 25,
    activeCourseCount: activeOfferings.length,
    missingTeachers: activeOfferings.filter((o) => !o.teachers || o.teachers.length === 0),
    missingLessons: activeOfferings.filter(
      (o) => (o.lessons || []).filter((l) => !l.archived && !l.benched).length === 0
    ),
    missingLanguage: activeOfferings.filter((o) => !o.language || !o.language.trim())
  };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
