/**
 * Tilskuds- & Årsplan-beregningsmotor for Folkehøjskoler
 * (Højskolelovens § 9 stk. 5, § 12–15 og Tilskudsbekendtgørelsen § 12 & § 20 / Slots- og Kulturstyrelsen):
 *
 * - Lange kurser (≥ 12 uger, Takst 3):
 *   7 sammenhængende døgn = 1,00 hel kursusuge (krav: ≥ 5 aktivitetsdage / 21 UV-timer).
 *   På kurser over 12 uger kan første og/eller sidste kursusuge afkortes til mindst 4 kursusdøgn (4–6 døgn)
 *   med mindst 4 undervisningsdage / 17 UV-timer -> medregnes i årselevtallet med 0,65 uge (65 %).
 *   Restdage på 1–3 døgn udløser 0,00 ekstra tilskudsuge ("spilddage").
 *
 * - Mellemlange kurser (2–11 uger, Takst 2):
 *   Kun hele gennemførte 7-døgns kursusuger tæller (1,00 uge pr. 7 døgn). Afkortede uger udløser ikke 0,65 på selve kurset.
 *
 * - Korte højskolekurser (4 døgn til < 2 uger, Takst 1):
 *   - 7–13 døgn: 1,00 hel kursusuge (evt. overskydende 1–6 døgn ud over 1 uge giver ikke ekstra 0,65).
 *   - 4–6 døgn (mindst 4 kursusdøgn / 17 UV-timer): Korte kurser under 1 uge medregnes med 0,65 kursusuge (65 %).
 *   - 1–3 døgn: Opfylder IKKE minimumskravet på 4 kursusdøgn for tilskudsberettigede højskolekurser.
 *
 * - Øvrig kursusvirksomhed / Udlejning (commercial):
 *   Uden for højskoleloven -> 0,00 tilskudsuger (indtægter over lovgrænsen påvirker grundtilskuddet).
 *
 * - Skoleårs-aktivitetskrav (§ 9, stk. 5):
 *   Mindst 20 uger med længerevarende kurser (≥ 4 uger), hvoraf mindst ét kursus varer ≥ 12 uger.
 *   Sideløbende kurser i samme uge tæller kun én gang. Kursusuger der krydser 31. juli / 1. august
 *   regnes med til det skoleår, hvori kursusugen starter.
 */

import { ANNUAL_COURSE_TYPES } from './aarsplan-types.js';
import { enumerateIsoDates, formatDanishDate, getIsoWeekNumber } from './calendar-engine.js';
import { formatUtcIso, parseIsoUtc } from './iso-date-utils.js';

const SHORT_WD_DA = ['Sø', 'Ma', 'Ti', 'On', 'To', 'Fr', 'Lø'];

function addDaysIso(iso, deltaDays) {
  const dt = parseIsoUtc(iso);
  if (!dt) return '';
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatUtcIso(dt);
}

function diffDaysInclusive(startIso, endIso) {
  const s = parseIsoUtc(startIso);
  const e = parseIsoUtc(endIso);
  if (!s || !e || e < s) return 0;
  return Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Evaluerer ét kursus i årsplanen efter tilskudsreglerne.
 */
export function evaluateAnnualCourseRow(course, schoolYearPlan = /** @type {any} */ (null)) {
  const cType = ANNUAL_COURSE_TYPES[course.courseType] ? course.courseType : 'long';
  const typeMeta = ANNUAL_COURSE_TYPES[cType];
  const sDt = parseIsoUtc(course.startDate);
  const eDt = parseIsoUtc(course.endDate);

  if (!sDt || !eDt || eDt < sDt) {
    return {
      courseId: course.id,
      validDates: false,
      courseType: cType,
      typeMeta,
      grossDays: 0,
      breakDays: 0,
      netDays: 0,
      wholeWeeks: 0,
      shortenedWeeks: 0,
      subsidyWeeks: 0,
      wasteDays: 0,
      slksDurationText: 'Angiv gyldig start- og slutdato',
      warnings: ['Start- eller slutdato mangler eller slutdato ligger før startdato.'],
      tips: [],
      status: 'error',
      expectedStudents: Number(course.expectedStudents || 0),
      wholeStudentWeeks: 0,
      shortStudentWeeks: 0,
      effectiveStudentWeeks: 0,
      estimatedYearStudents: 0,
      crossesSchoolYearNote: ''
    };
  }

  const startWd = SHORT_WD_DA[sDt.getUTCDay()];
  const endWd = SHORT_WD_DA[eDt.getUTCDay()];
  const grossDays = diffDaysInclusive(course.startDate, course.endDate);

  // Eventuel afbrydelse inden for kurset
  let breakDays = 0;
  let breakLabel = '';
  if (course.breakStart && course.breakEnd) {
    const bs = course.breakStart < course.startDate ? course.startDate : course.breakStart;
    const be = course.breakEnd > course.endDate ? course.endDate : course.breakEnd;
    if (be >= bs) {
      breakDays = diffDaysInclusive(bs, be);
      breakLabel = `${formatDanishDate(bs)} – ${formatDanishDate(be)} (${breakDays} døgn${course.breakNote ? ': ' + course.breakNote : ''})`;
    }
  }

  const netDays = Math.max(0, grossDays - breakDays);
  /** @type {any[]} */
  const warnings = [];
  /** @type {any[]} */
  const tips = [];

  let wholeWeeks = 0;
  let shortenedWeeks = 0; // antal 0,65-uger (0, 1 eller 2)
  let wasteDays = 0;
  let slksDurationText = '';

  if (cType === 'commercial') {
    wholeWeeks = Math.floor(netDays / 7);
    wasteDays = 0;
    slksDurationText = `${netDays} døgn (Uden for højskoleloven · 0 tilskudsuger)`;
  } else if (cType === 'long') {
    if (course.weekSplitMode === 'mon_sun' && breakDays === 0) {
      // Kalenderuge-forankret Man–Søn (muliggør afkortet uge i BÅDE start og slut på kurser > 12 uger!)
      const sIsoDow = sDt.getUTCDay() || 7; // 1=Man..7=Søn
      const eIsoDow = eDt.getUTCDay() || 7;
      const firstMonIso = sIsoDow === 1 ? course.startDate : addDaysIso(course.startDate, 8 - sIsoDow);
      const lastSunIso = eIsoDow === 7 ? course.endDate : addDaysIso(course.endDate, -eIsoDow);

      if (lastSunIso >= firstMonIso) {
        const startPartDays = sIsoDow === 1 ? 0 : 8 - sIsoDow;
        const midDays = diffDaysInclusive(firstMonIso, lastSunIso);
        const midWhole = Math.floor(midDays / 7);
        const endPartDays = eIsoDow === 7 ? 0 : eIsoDow;

        wholeWeeks = midWhole;
        /** @type {any[]} */
        const partsDesc = [];
        if (startPartDays >= 4) {
          shortenedWeeks += 1;
          partsDesc.push(`1 afkortet startuge (${startPartDays} døgn)`);
        } else if (startPartDays > 0) {
          wasteDays += startPartDays;
        }
        partsDesc.push(`${wholeWeeks} hele uger`);
        if (endPartDays >= 4) {
          shortenedWeeks += 1;
          partsDesc.push(`1 afkortet slutuge (${endPartDays} døgn)`);
        } else if (endPartDays > 0) {
          wasteDays += endPartDays;
        }
        slksDurationText = partsDesc.join(' + ');
      } else {
        wholeWeeks = Math.floor(netDays / 7);
        const rem = netDays % 7;
        if (rem >= 4 && wholeWeeks >= 12) shortenedWeeks = 1;
        else wasteDays = rem;
        slksDurationText = `${wholeWeeks} hele uger${shortenedWeeks ? ` + 1 afkortet uge (${rem} døgn)` : ''}`;
      }
    } else {
      // Standard 7-døgns kursusuger (med intelligent registrering af om en afkortet uge ligger ved opstart eller afslutning)
      wholeWeeks = Math.floor(netDays / 7);
      const rem = netDays % 7;
      if (rem >= 4 && (wholeWeeks >= 12 || (wholeWeeks === 11 && rem >= 4))) {
        if (wholeWeeks < 12) {
          warnings.push(
            `Kurset har kun ${wholeWeeks} hele uger + ${rem} døgn (${netDays} døgn). Et langt kursus på Takst 3 skal vare mindst 12 uger (afkortet uge medregnes kun på kurser over 12 uger).`
          );
          wasteDays = rem;
        } else {
          shortenedWeeks = 1;
        }
      } else if (rem > 0) {
        wasteDays = rem;
      }

      // Afgør om den afkortede uge naturligt ligger ved start (fx Ons–Søn start -> Søn slut som F2027) eller ved slut
      const sIsoDow = sDt.getUTCDay() || 7;
      const eIsoDow = eDt.getUTCDay() || 7;
      if (shortenedWeeks === 1) {
        const startToSun = 8 - sIsoDow;
        if (eIsoDow === 7 && startToSun === rem) {
          slksDurationText = `1 afkortet uge til start (${rem} døgn) + ${wholeWeeks} hele uger`;
        } else {
          slksDurationText = `${wholeWeeks} hele uger + 1 afkortet uge (${rem} døgn)`;
        }
      } else {
        slksDurationText = `${wholeWeeks} hele uger${wasteDays > 0 ? ` (+ ${wasteDays} overskydende døgn uden tilskud)` : ''}`;
      }
    }

    if (wholeWeeks < 12) {
      warnings.push(
        `Under 12 hele uger (${wholeWeeks} uger / ${netDays} døgn) — skift kategori til Mellemlangt kursus (Takst 2) eller forlæng kurset til mindst 84 døgn (12 hele uger).`
      );
    }
    if (wasteDays > 0) {
      warnings.push(
        `${wasteDays} restdøgn udløser 0,00 ekstra tilskud (kræver mindst 4 døgn for en afkortet 0,65-uge).`
      );
      if (wasteDays <= 3) {
        tips.push(
          `Forlæng med ${4 - wasteDays} døgn (fx slut ${formatDanishDate(addDaysIso(course.endDate, 4 - wasteDays))}) for at opnå +0,65 afkortet tilskudsuge — eller afkort med ${wasteDays} døgn.`
        );
      }
    }
  } else if (cType === 'medium') {
    // 2–11 uger (Takst 2): kun hele uger tæller
    wholeWeeks = Math.floor(netDays / 7);
    wasteDays = netDays % 7;
    slksDurationText = `${wholeWeeks} hele uger${wasteDays ? ` (+ ${wasteDays} døgn uden tilskud)` : ''}`;
    if (wholeWeeks < 2) {
      warnings.push(
        'Mellemlange kurser (Takst 2) skal vare mindst 2 hele uger (14 døgn) — skift evt. til Kort kursus (Takst 1).'
      );
    } else if (wholeWeeks >= 12) {
      tips.push('Kurset varer 12 uger eller mere og kan oprykkes til Langt kursus (Takst 3).');
    }
    if (wasteDays > 0) {
      warnings.push(
        `På kurser af 2–11 ugers varighed medregnes kun hele 7-døgns kursusuger — ${wasteDays} restdøgn giver 0,00 tilskud.`
      );
    }
  } else if (cType === 'short') {
    // Korte kurser: 4 døgn til < 2 uger (Takst 1)
    if (netDays < 4) {
      wholeWeeks = 0;
      shortenedWeeks = 0;
      wasteDays = netDays;
      slksDurationText = `${netDays} døgn (Under lovkrav på min. 4 døgn!)`;
      warnings.push(
        `Kurset varer kun ${netDays} døgn — et tilskudsberettiget kort højskolekursus skal vare mindst 4 sammenhængende døgn (17 UV-timer / 4 undervisningsdage).`
      );
    } else if (netDays < 7) {
      wholeWeeks = 0;
      shortenedWeeks = 1;
      wasteDays = 0;
      slksDurationText = `Kort kursus under 1 uge (${netDays} døgn · 0,65 uge)`;
    } else if (netDays < 14) {
      wholeWeeks = 1;
      shortenedWeeks = 0;
      wasteDays = netDays - 7;
      slksDurationText = `1 hel uge (${netDays} døgn)`;
      if (wasteDays > 0) {
        warnings.push(
          `${wasteDays} overskydende døgn ud over 1 uge udløser ikke ekstra 0,65-uge på korte kurser (kun hele uger eller kurser < 1 uge på 4–6 døgn).`
        );
      }
    } else {
      wholeWeeks = Math.floor(netDays / 7);
      wasteDays = netDays % 7;
      slksDurationText = `${wholeWeeks} hele uger`;
      tips.push(
        'Kurset varer 2 uger eller mere — overvej kategorien Mellemlangt kursus (2–11 uger, Takst 2).'
      );
    }
  }

  const subsidyWeeks = cType === 'commercial' ? 0 : round2(wholeWeeks + shortenedWeeks * 0.65);
  const expectedStudents = Math.max(0, Number(course.expectedStudents || 0));
  const wholeStudentWeeks = wholeWeeks * expectedStudents;
  const shortStudentWeeks = shortenedWeeks * expectedStudents;
  const effectiveStudentWeeks = round2(subsidyWeeks * expectedStudents);
  const estimatedYearStudents = cType === 'commercial' ? 0 : round2(effectiveStudentWeeks / 40);

  // Tjek om kurset krydser skoleårsgrænsen (31. juli / 1. august)
  let crossesSchoolYearNote = '';
  if (schoolYearPlan?.startDate && schoolYearPlan?.endDate) {
    if (course.startDate <= schoolYearPlan.endDate && course.endDate > schoolYearPlan.endDate) {
      crossesSchoolYearNote = `Krydser 31. juli (${schoolYearPlan.endDate}): Kursusuger der påbegyndes senest 31. juli tæller med i ${schoolYearPlan.id}, mens uger der starter 1. august eller senere tæller i næste skoleår.`;
    } else if (course.startDate < schoolYearPlan.startDate || course.startDate > schoolYearPlan.endDate) {
      warnings.push(
        `Kursets startdato (${course.startDate}) ligger uden for skoleåret ${schoolYearPlan.id} (${schoolYearPlan.startDate} – ${schoolYearPlan.endDate}).`
      );
    }
  }

  const hasHardError =
    (cType === 'short' && netDays < 4) ||
    (cType === 'long' && wholeWeeks < 12) ||
    (cType === 'medium' && wholeWeeks < 2);
  const status = hasHardError ? 'error' : warnings.length > 0 ? 'warn' : 'ok';

  return {
    courseId: course.id,
    validDates: true,
    courseType: cType,
    typeMeta,
    startWd,
    endWd,
    startWeekIso: getIsoWeekNumber(course.startDate),
    endWeekIso: getIsoWeekNumber(course.endDate),
    grossDays,
    breakDays,
    breakLabel,
    netDays,
    wholeWeeks,
    shortenedWeeks,
    subsidyWeeks,
    wasteDays,
    slksDurationText,
    warnings,
    tips,
    status,
    expectedStudents,
    wholeStudentWeeks,
    shortStudentWeeks,
    effectiveStudentWeeks,
    estimatedYearStudents,
    crossesSchoolYearNote
  };
}

/**
 * Evaluerer en hel Årsplan (eller et Forslag) inkl. § 9 stk. 5 20-ugers aktivitetskravet,
 * SLKS-gruppering pr. kursuslængde samt konflikt-tjek mod VIES & Kursus i Årskalenderen.
 */
export function evaluateSchoolYearPlan(
  schoolYearObj,
  activeProposalId = /** @type {any} */ (null),
  masterCalendar = /** @type {any} */ (null),
  semestersObj = {}
) {
  if (!schoolYearObj) return null;
  const activeProposal = activeProposalId
    ? (schoolYearObj.proposals || []).find((p) => p.id === activeProposalId) || null
    : null;
  const rawCourses = activeProposal ? activeProposal.courses || [] : schoolYearObj.courses || [];
  const sortedCourses = [...rawCourses].sort(
    (a, b) =>
      (a.startDate || '').localeCompare(b.startDate || '') ||
      (a.title || '').localeCompare(b.title || '', 'da')
  );

  const courseReports = sortedCourses.map((c) => {
    const ev = evaluateAnnualCourseRow(c, schoolYearObj);

    // Tjek mod oprettet Indholdsplan-semester
    const linkedSem =
      c.linkedSemesterId && semestersObj?.[c.linkedSemesterId] ? semestersObj[c.linkedSemesterId] : null;
    let semSyncStatus = 'none'; // 'none' | 'matched' | 'date_mismatch' | 'can_create'
    if (ev.courseType === 'long') {
      if (linkedSem) {
        semSyncStatus =
          linkedSem.startDate === c.startDate && linkedSem.endDate === c.endDate
            ? 'matched'
            : 'date_mismatch';
      } else {
        semSyncStatus = 'can_create';
      }
    }

    // Tjek sammenfald mod 🟠 VIES og 🟣 KURSUS i Årskalenderen
    /** @type {any[]} */
    const campusOverlaps = [];
    if (ev.validDates && masterCalendar?.days) {
      const spanDates = enumerateIsoDates(c.startDate, c.endDate, 220);
      const seenLabels = new Set();
      for (const iso of spanDates) {
        const dEntry = masterCalendar.days[iso];
        if (!dEntry) continue;
        // For lange kurser er det kun interessant med KURSUS-bookinger (eller VIES på selve ankomst-/slutdagen); for korte kurser er både VIES og KURSUS vigtige!
        const isEdgeDay = iso === c.startDate || iso === c.endDate;
        if (dEntry.kursus && !dEntry.kursus._cleared && dEntry.kursus.title) {
          const key = `🟣 Kursus: ${dEntry.kursus.title}`;
          if (!seenLabels.has(key)) {
            seenLabels.add(key);
            campusOverlaps.push({ track: 'kursus', date: iso, label: dEntry.kursus.title });
          }
        }
        if (
          (ev.courseType !== 'long' || isEdgeDay) &&
          dEntry.vies &&
          !dEntry.vies._cleared &&
          dEntry.vies.title
        ) {
          const key = `🟠 VIES: ${dEntry.vies.title}`;
          if (!seenLabels.has(key)) {
            seenLabels.add(key);
            campusOverlaps.push({ track: 'vies', date: iso, label: dEntry.vies.title });
          }
        }
      }
    }

    return {
      course: c,
      eval: ev,
      linkedSem,
      semSyncStatus,
      campusOverlaps: campusOverlaps.slice(0, 4)
    };
  });

  // Opsummering pr. kategori / takst
  let longWholeWeeks = 0,
    longShortWeeks = 0,
    longSubsidyWeeks = 0,
    longWasteDays = 0;
  let medWholeWeeks = 0,
    shortWholeWeeks = 0,
    shortUnder1WkCount = 0,
    shortSubsidyWeeks = 0;
  const byTakst = {
    1: { wholeUgeelever: 0, shortUgeelever: 0, aarselever: 0, coursesCount: 0 },
    2: { wholeUgeelever: 0, shortUgeelever: 0, aarselever: 0, coursesCount: 0 },
    3: { wholeUgeelever: 0, shortUgeelever: 0, aarselever: 0, coursesCount: 0 }
  };

  let hasAtLeastOne12WkCourse = false;

  // § 9, stk. 5: Unikke uger med kursusaktivitet på kurser ≥ 4 uger (28 døgn)
  // Hver ISO-uge nøgle (`YYYY-Www`) kan højst bidrage med 1,00 hel uge (eller 0,65 hvis kun en afkortet uge dækker ugen)
  const qualifyingWeekMap = new Map(); // wkKey -> 1.0 | 0.65
  const allActiveWeekMap = new Map(); // inkl. korte kurser til samlet aktivitetsstatistik

  for (const r of courseReports) {
    const ev = r.eval;
    if (!ev.validDates || ev.courseType === 'commercial') continue;

    const tk = ev.typeMeta.takstNum;
    if (byTakst[tk]) {
      byTakst[tk].coursesCount++;
      byTakst[tk].wholeUgeelever += ev.wholeStudentWeeks;
      byTakst[tk].shortUgeelever += ev.shortStudentWeeks;
      byTakst[tk].aarselever = round2(byTakst[tk].aarselever + ev.estimatedYearStudents);
    }

    if (ev.courseType === 'long') {
      longWholeWeeks += ev.wholeWeeks;
      longShortWeeks += ev.shortenedWeeks;
      longSubsidyWeeks = round2(longSubsidyWeeks + ev.subsidyWeeks);
      longWasteDays += ev.wasteDays;
      if (ev.wholeWeeks >= 12) hasAtLeastOne12WkCourse = true;
    } else if (ev.courseType === 'medium') {
      medWholeWeeks += ev.wholeWeeks;
    } else if (ev.courseType === 'short') {
      shortWholeWeeks += ev.wholeWeeks;
      shortUnder1WkCount += ev.shortenedWeeks;
      shortSubsidyWeeks = round2(shortSubsidyWeeks + ev.subsidyWeeks);
    }

    // Mål dækning pr. kalenderuge (man–søn) inden for skoleåret
    const dates = enumerateIsoDates(r.course.startDate, r.course.endDate, 260);
    const daysPerWeekKey = new Map();
    const weekStartIsoMap = new Map();
    for (const iso of dates) {
      const dt = parseIsoUtc(iso);
      if (!dt) continue;
      const dow = dt.getUTCDay() || 7;
      const mon = new Date(dt);
      mon.setUTCDate(dt.getUTCDate() - (dow - 1));
      const monIso = `${mon.getUTCFullYear()}-${String(mon.getUTCMonth() + 1).padStart(2, '0')}-${String(mon.getUTCDate()).padStart(2, '0')}`;
      daysPerWeekKey.set(monIso, (daysPerWeekKey.get(monIso) || 0) + 1);
      weekStartIsoMap.set(monIso, monIso);
    }

    const is4WeeksOrMore = ev.netDays >= 28 && (ev.courseType === 'long' || ev.courseType === 'medium');
    for (const [monIso, coveredDays] of daysPerWeekKey.entries()) {
      // Kursusuger der går fra et skoleår til et andet regnes med til det skoleår hvori ugen starter
      if (schoolYearObj.endDate && monIso > schoolYearObj.endDate) continue;
      const weight = coveredDays >= 7 ? 1.0 : coveredDays >= 4 ? 0.65 : 0;
      if (weight > 0) {
        allActiveWeekMap.set(monIso, Math.max(allActiveWeekMap.get(monIso) || 0, weight));
        if (is4WeeksOrMore) {
          qualifyingWeekMap.set(monIso, Math.max(qualifyingWeekMap.get(monIso) || 0, weight));
        }
      }
    }
  }

  const qualifyingActivityWeeks = round2([...qualifyingWeekMap.values()].reduce((a, b) => a + b, 0));
  const totalUniqueActivityWeeks = round2([...allActiveWeekMap.values()].reduce((a, b) => a + b, 0));
  const meets20WeekRule = qualifyingActivityWeeks >= 20 && hasAtLeastOne12WkCourse;
  const totalEstimatedYearStudents = round2(
    byTakst[1].aarselever + byTakst[2].aarselever + byTakst[3].aarselever
  );

  // SLKS "Kursusaktivitet jf. årsplan" — grupperet pr. kursuslængde (hele uger) + afkortede uger + kurser < 1 uge
  const lengthBuckets = new Map(); // wholeWeeks -> { wholeWeeks, coursesCount, participants }
  let slksShortenedOnLongParticipants = 0;
  let slksShortenedOnLongCount = 0;
  let slksUnder1WeekParticipants = 0;
  let slksUnder1WeekCount = 0;

  for (const r of courseReports) {
    const ev = r.eval;
    if (!ev.validDates || ev.courseType === 'commercial' || ev.status === 'error') continue;
    if (ev.wholeWeeks >= 1) {
      const prev = lengthBuckets.get(ev.wholeWeeks) || {
        wholeWeeks: ev.wholeWeeks,
        coursesCount: 0,
        participants: 0
      };
      prev.coursesCount += 1;
      prev.participants += ev.expectedStudents;
      lengthBuckets.set(ev.wholeWeeks, prev);
    }
    if (ev.courseType === 'long' && ev.shortenedWeeks > 0) {
      slksShortenedOnLongCount += ev.shortenedWeeks;
      slksShortenedOnLongParticipants += ev.expectedStudents * ev.shortenedWeeks;
    }
    if (ev.courseType === 'short' && ev.wholeWeeks === 0 && ev.shortenedWeeks > 0) {
      slksUnder1WeekCount += 1;
      slksUnder1WeekParticipants += ev.expectedStudents;
    }
  }

  const slksLengthRows = [...lengthBuckets.values()].sort((a, b) => b.wholeWeeks - a.wholeWeeks);

  return {
    schoolYear: schoolYearObj,
    activeProposal,
    courseReports,
    longWholeWeeks,
    longShortWeeks,
    longSubsidyWeeks,
    longWasteDays,
    medWholeWeeks,
    shortWholeWeeks,
    shortUnder1WkCount,
    shortSubsidyWeeks,
    qualifyingActivityWeeks,
    totalUniqueActivityWeeks,
    hasAtLeastOne12WkCourse,
    meets20WeekRule,
    byTakst,
    totalEstimatedYearStudents,
    slksLengthRows,
    slksShortenedOnLongCount,
    slksShortenedOnLongParticipants,
    slksUnder1WeekCount,
    slksUnder1WeekParticipants,
    warningCount: courseReports.reduce((acc, r) => acc + r.eval.warnings.length, 0)
  };
}
