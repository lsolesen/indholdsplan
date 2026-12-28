/**
 * Tværgående Status-, Tidsvægtnings- & Rykkerliste-motor til Min Hverdag (src/domain/).
 *
 * - Scanner kun åbne indholdsplaner (lange kurser + korte kurser), så afsluttede/låste
 *   arkiver stadig kan læses frit uden at støje på forsiden.
 * - Vægter mangler efter tidshorisont:
 *     🔴 'overdue'  — Fagperioden, temaugen eller det korte kursus er afsluttet
 *     🟠 'active'   — I gang nu eller starter inden for 14 dage (eller mangler datoer)
 *     🟡 'upcoming' — Starter om 15–42 dage (2–6 uger)
 *     ⚪ 'later'    — Ligger mere end 6 uger ude i fremtiden
 * - Adskiller Redaktørens egne struktur-/datomangler fra Rykkerlisten pr. underviser.
 */

import {
  analyzeOfferingSchedule,
  getIsoWeekNumber,
  getWeekDatesMap,
  isLessonEffectivelyCancelled
} from './calendar-engine.js';
import { FAGGRUPPER } from './faggrupper.js';
import {
  evaluateShortCourseCompliance,
  parseShortCourseWeekNumber,
  SHORT_COURSE_DOC_SECTIONS
} from './short-courses-engine.js';
import { normalizeSpecialWeekSubTracks } from './special-week-tracks.js';
import { buildTeacherLookup, calculateCompliance, teacherTokensMatchUser } from './ubak-engine.js';

const SEED_IMPORT_CUTOFF = '2026-12-23T08:00:05Z';
const AUTO_CLOSE_AFTER_DAYS = 180;

const URGENCY_RANK = {
  overdue: 0,
  active: 1,
  upcoming: 2,
  later: 3
};

/**
 * @param {string} isoStr
 * @returns {number | null}
 */
function parseIsoEpochDay(isoStr) {
  if (!isoStr || typeof isoStr !== 'string' || isoStr.length < 10) return null;
  const parts = isoStr.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
}

/**
 * Returnerer antal dage fra fromIso til toIso (positiv når toIso > fromIso).
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {number}
 */
function diffDaysIso(fromIso, toIso) {
  const a = parseIsoEpochDay(fromIso);
  const b = parseIsoEpochDay(toIso);
  if (a === null || b === null) return 0;
  return b - a;
}

/**
 * @param {any} htmlStr
 * @returns {string}
 */
function stripHtml(htmlStr) {
  if (!htmlStr) return '';
  return String(htmlStr)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {any} htmlStr
 * @param {number} [minChars=25]
 * @returns {boolean}
 */
function hasRichContent(htmlStr, minChars = 25) {
  return stripHtml(htmlStr).length >= minChars;
}

/**
 * Afgør om et semester eller et kortkursus-skoleår er afsluttet/lukket på Min hverdag.
 * Respekterer eksplicit `isClosed` (true/false); falder ellers tilbage på > 180 dage efter slutdato.
 * @param {any} planDoc
 * @param {string} todayIso
 * @returns {boolean}
 */
export function isPlanClosed(planDoc, todayIso) {
  if (!planDoc) return false;
  if (typeof planDoc.isClosed === 'boolean') return planDoc.isClosed;

  let endIso = '';
  if (typeof planDoc.endDate === 'string' && planDoc.endDate.length >= 10) {
    endIso = planDoc.endDate.slice(0, 10);
  } else if (typeof planDoc.id === 'string' && /^\d{4}\/\d{4}$/.test(planDoc.id)) {
    endIso = `${planDoc.id.slice(5, 9)}-08-01`;
  }
  if (endIso && todayIso && diffDaysIso(endIso, todayIso) > AUTO_CLOSE_AFTER_DAYS) {
    return true;
  }
  return false;
}

/**
 * Klassificerer et forløbs tidshorisont ud fra start- og slutdato.
 * @param {string} startIso
 * @param {string} endIso
 * @param {string} todayIso
 * @returns {'overdue' | 'active' | 'upcoming' | 'later'}
 */
export function classifyTimelineUrgency(startIso, endIso, todayIso) {
  if (endIso && todayIso && endIso.slice(0, 10) < todayIso.slice(0, 10)) {
    return 'overdue';
  }
  if (!startIso || !todayIso) return 'active';
  const daysUntilStart = diffDaysIso(todayIso, startIso);
  if (daysUntilStart <= 14) return 'active';
  if (daysUntilStart <= 42) return 'upcoming';
  return 'later';
}

/**
 * Udleder start- og slutdato for en fagperiode på et semester.
 * @param {any} sem
 * @param {string} periodId
 * @param {Array<any>} activeLes
 */
function resolveOfferingDateSpan(sem, periodId, activeLes) {
  const pObj = (sem.periods || []).find((p) => p.id === periodId) || null;
  if (pObj?.startDate && pObj?.endDate) {
    return { startIso: String(pObj.startDate), endIso: String(pObj.endDate), pObj };
  }
  if (pObj?.startWeek && pObj?.endWeek) {
    const sMap = getWeekDatesMap(sem, Number(pObj.startWeek)) || {};
    const eMap = getWeekDatesMap(sem, Number(pObj.endWeek)) || {};
    const startIso = sMap.man || sem.startDate || '';
    const endIso = eMap.son || eMap.fre || sem.endDate || '';
    if (startIso || endIso) return { startIso, endIso, pObj };
  }
  const dated = activeLes
    .map((l) => l.date)
    .filter(Boolean)
    .sort();
  if (dated.length > 0) {
    return { startIso: dated[0], endIso: dated[dated.length - 1], pObj };
  }
  return { startIso: sem.startDate || '', endIso: sem.endDate || '', pObj };
}

/**
 * Opløser unikke aktive undervisere (ekskl. rene kalender-roller) fra rå tokens.
 * @param {Array<any>} rawTokens
 * @param {ReturnType<typeof buildTeacherLookup>} lookup
 * @returns {Array<any>}
 */
function resolveUniqueTeachers(rawTokens, lookup) {
  /** @type {Array<any>} */
  const out = [];
  const seen = new Set();
  for (const tok of rawTokens || []) {
    const t = lookup.resolve(tok);
    if (!t || t.archived || String(t.role || '').startsWith('calendar_')) continue;
    if (!seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

/**
 * @param {Map<string, any>} nudgeMap
 * @param {Array<any>} teachers
 * @param {Record<string, any>} item
 */
function registerItemOnTeachers(nudgeMap, teachers, item) {
  for (const t of teachers) {
    if (!nudgeMap.has(t.id)) {
      nudgeMap.set(t.id, {
        teacher: t,
        items: [],
        overdueCount: 0,
        activeCount: 0,
        urgentCount: 0
      });
    }
    const bucket = nudgeMap.get(t.id);
    bucket.items.push(item);
    if (item.urgency === 'overdue') bucket.overdueCount += 1;
    if (item.urgency === 'active') bucket.activeCount += 1;
    if (item.urgency === 'overdue' || item.urgency === 'active') bucket.urgentCount += 1;
  }
}

/**
 * @param {Array<Record<string, any>>} items
 */
function sortStatusItems(items) {
  return [...items].sort((a, b) => {
    const rDiff = (URGENCY_RANK[a.urgency] ?? 9) - (URGENCY_RANK[b.urgency] ?? 9);
    if (rDiff !== 0) return rDiff;
    const dDiff = String(a.endIso || a.startIso || '9999').localeCompare(
      String(b.endIso || b.startIso || '9999')
    );
    if (dDiff !== 0) return dDiff;
    return String(a.title || '').localeCompare(String(b.title || ''), 'da');
  });
}

/**
 * Evaluerer alle åbne semestre og åbne kortkursus-år til Min Hverdag.
 * @param {{
 *   semesters: Array<any>,
 *   shortCourseYears: Array<any>,
 *   teachersList: Array<any>,
 *   user: any,
 *   isAdmin: boolean,
 *   activeSem: any,
 *   focusWeek: number,
 *   nextWeek: number,
 *   todayIso: string
 * }} params
 */
export function evaluateCrossPlanPulseStatus({
  semesters = [],
  shortCourseYears = [],
  teachersList = [],
  user = null,
  isAdmin = false,
  activeSem = null,
  focusWeek = 1,
  nextWeek = 1,
  todayIso = ''
}) {
  const teacherLookup = buildTeacherLookup(teachersList);
  /** @type {Array<Record<string, any>>} */
  const myItemsRaw = [];
  /** @type {Array<Record<string, any>>} */
  const editorItemsRaw = [];
  /** @type {Map<string, any>} */
  const nudgeMap = new Map();
  /** @type {Array<Record<string, any>>} */
  const openPlansSummary = [];
  let hasUnloadedOpenPlans = false;

  const sortedSems = [...(semesters || [])].sort((a, b) =>
    String(a?.startDate || a?.id || '').localeCompare(String(b?.startDate || b?.id || ''))
  );

  for (const sem of sortedSems) {
    if (!sem || isPlanClosed(sem, todayIso)) continue;
    if (sem._isStub) {
      hasUnloadedOpenPlans = true;
      openPlansSummary.push({ kind: 'long', id: sem.id, label: sem.title || sem.id, isStub: true });
      continue;
    }
    openPlansSummary.push({ kind: 'long', id: sem.id, label: sem.title || sem.id, isStub: false });

    const offerings = (sem.offerings || []).filter((o) => o && !o.archived);
    for (const o of offerings) {
      const pInitial = (sem.periods || []).find((p) => p.id === o.periodId) || null;
      const rawLes = (o.lessons || []).filter((l) => !l.archived && !l.benched);
      const { lessonAlerts } = analyzeOfferingSchedule(sem, o, rawLes, pInitial);
      const activeLes = rawLes.filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
      const filledLes = activeLes.filter((l) =>
        Boolean((l.title || '').trim() || (l.content || '').trim() || l.agendaItems?.length)
      );
      const emptyCount = Math.max(0, activeLes.length - filledLes.length);

      const { startIso, endIso } = resolveOfferingDateSpan(sem, o.periodId, activeLes);
      const urgency = classifyTimelineUrgency(startIso, endIso, todayIso);
      const isStartedOrOver = urgency === 'overdue' || Boolean(startIso && todayIso >= startIso);

      const hasPurpose = hasRichContent(o.purpose, 25) || hasRichContent(o.description, 25);
      const hasUbak = hasRichContent(o.ubakExamples, 25);
      const hasPractice =
        hasRichContent(o.practiceStory, 25) ||
        (Array.isArray(o.practiceStories) && o.practiceStories.some((ps) => hasRichContent(ps?.content, 25)));

      /** @type {string[]} */
      const missingParts = [];
      if (activeLes.length === 0) {
        missingParts.push('Ingen undervisningsdatoer oprettet');
      } else if (filledLes.length === 0) {
        missingParts.push(`0 af ${activeLes.length} gange har emne`);
      } else if (emptyCount > 0 && (urgency === 'overdue' || urgency === 'active')) {
        missingParts.push(`${emptyCount} af ${activeLes.length} gange mangler emne`);
      }

      if (!hasPurpose) missingParts.push('Formål');
      if (!hasUbak) missingParts.push('UBAK-eksempler');
      if (o.group !== 'faelles' && !hasPractice && isStartedOrOver) {
        missingParts.push('Praksisfortælling');
      }

      const untouchedSinceSeed = (!o.updatedAt || o.updatedAt <= SEED_IMPORT_CUTOFF) && !o.lastReviewedAt;
      const staleAfterStart =
        sem.startDate &&
        todayIso >= sem.startDate &&
        (o.updatedAt || '') < sem.startDate &&
        (!o.lastReviewedAt || o.lastReviewedAt < sem.startDate);
      const needsSignOff =
        missingParts.length === 0 &&
        activeLes.length > 0 &&
        emptyCount === 0 &&
        urgency !== 'later' &&
        (untouchedSinceSeed || staleAfterStart);

      if (needsSignOff) {
        missingParts.push(`Mangler bekræftelse for ${sem.id}`);
      }

      const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#64748b' };
      const assignedTeachers = resolveUniqueTeachers(o.teachers || [], teacherLookup);

      if (isAdmin) {
        if ((o.teachers || []).length === 0) {
          editorItemsRaw.push({
            uid: `ed-notchr::${sem.id}::${o.id}`,
            kind: 'course',
            planKind: 'long',
            planId: sem.id,
            planLabel: sem.id,
            entityId: o.id,
            group: o.group,
            icon: '👤',
            title: o.title,
            scopeBadge: o.periodId || grp.label,
            urgency,
            startIso,
            endIso,
            reason: 'Ingen underviser er påsat faget endnu',
            primaryAction: 'open_course',
            ctaLabel: 'Sæt lærer på →'
          });
        }
        if (activeLes.length === 0) {
          editorItemsRaw.push({
            uid: `ed-nodates::${sem.id}::${o.id}`,
            kind: 'course',
            planKind: 'long',
            planId: sem.id,
            planLabel: sem.id,
            entityId: o.id,
            group: o.group,
            icon: '📅',
            title: o.title,
            scopeBadge: o.periodId || grp.label,
            urgency,
            startIso,
            endIso,
            reason: 'Faget har 0 oprettede undervisningsdatoer i planen',
            primaryAction: 'autogen_dates',
            ctaLabel: '⚡ Opret datoer'
          });
        }
      }

      if (missingParts.length > 0) {
        const primaryAction =
          activeLes.length === 0 ? 'autogen_dates' : needsSignOff ? 'confirm_reviewed' : 'open_course';
        const ctaLabel =
          primaryAction === 'autogen_dates'
            ? '⚡ Opret datoer'
            : primaryAction === 'confirm_reviewed'
              ? `✓ Bekræft ${sem.id}`
              : 'Åbn fag →';
        const item = {
          uid: `crs::${sem.id}::${o.id}`,
          kind: 'course',
          planKind: 'long',
          planId: sem.id,
          planLabel: sem.id,
          entityId: o.id,
          group: o.group,
          icon: urgency === 'overdue' ? '🔴' : activeLes.length === 0 ? '📅' : '📚',
          title: o.title,
          scopeBadge: `${o.periodId}${endIso && urgency === 'overdue' ? ' · Afsluttet' : ''}`,
          urgency,
          startIso,
          endIso,
          missingParts,
          reason: missingParts.join(' · '),
          primaryAction,
          ctaLabel
        };

        if (teacherTokensMatchUser(o.teachers || [], user, teacherLookup)) {
          myItemsRaw.push(item);
        }
        registerItemOnTeachers(nudgeMap, assignedTeachers, item);
      }
    }

    // Temauger, rejser & særlige dage på semestret
    for (const sw of sem.specialWeeks || []) {
      if (!sw) continue;
      const wkMap = getWeekDatesMap(sem, Number(sw.week)) || {};
      const startIso = sw.startDate || wkMap.man || sem.startDate || '';
      const endIso = sw.endDate || sw.startDate || wkMap.son || sem.endDate || '';
      const urgency = classifyTimelineUrgency(startIso, endIso, todayIso);

      const commonMods = (sw.schedule || []).filter((b) => b && b.type !== 'pause');
      const subTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
      const trackMods = subTracks.flatMap((tr) => (tr.schedule || []).filter((b) => b && b.type !== 'pause'));
      const allMods = [...commonMods, ...trackMods];
      const uvMods = allMods.filter((b) => b.type === 'undervisning');
      const undescribedUv = uvMods.filter((m) => !String(m.content || m.note || '').trim()).length;

      /** @type {string[]} */
      const missingParts = [];
      if (!sw.startDate) missingParts.push('Mangler datoer');
      if (allMods.length === 0) missingParts.push('Mangler skema/moduler');
      if (!hasRichContent(sw.purpose, 20) && !hasRichContent(sw.description, 20)) {
        missingParts.push('Mangler formål & UBAK-beskrivelse');
      }
      if (
        uvMods.length > 0 &&
        undescribedUv > 0 &&
        (urgency === 'overdue' || urgency === 'active' || undescribedUv === uvMods.length)
      ) {
        missingParts.push(`${undescribedUv}/${uvMods.length} moduler mangler beskrivelse`);
      }

      const rawLeaders = [...(sw.leaders || []), ...subTracks.flatMap((tr) => tr.leaders || [])];
      const assignedLeaders = resolveUniqueTeachers(rawLeaders, teacherLookup);

      if (isAdmin && (!sw.startDate || rawLeaders.length === 0)) {
        editorItemsRaw.push({
          uid: `ed-sw::${sem.id}::${sw.id}`,
          kind: 'special',
          planKind: 'long',
          planId: sem.id,
          planLabel: sem.id,
          entityId: sw.id,
          group: '',
          icon: sw.icon || '✈️',
          title: sw.title,
          scopeBadge: `Uge ${sw.week}`,
          urgency,
          startIso,
          endIso,
          reason:
            !sw.startDate && rawLeaders.length === 0
              ? 'Mangler både datoer og tovholder/ansvarlig'
              : !sw.startDate
                ? 'Mangler konkret start- og slutdato'
                : 'Mangler ansvarlig lærer på forløbet',
          primaryAction: 'open_special',
          ctaLabel: 'Åbn forløb →'
        });
      }

      if (missingParts.length > 0) {
        const swItem = {
          uid: `sw::${sem.id}::${sw.id}`,
          kind: 'special',
          planKind: 'long',
          planId: sem.id,
          planLabel: sem.id,
          entityId: sw.id,
          group: '',
          icon: sw.icon || '✈️',
          title: sw.title,
          scopeBadge: `Uge ${sw.week}${urgency === 'overdue' ? ' · Afsluttet' : ''}`,
          urgency,
          startIso,
          endIso,
          missingParts,
          reason: missingParts.join(' · '),
          primaryAction: 'open_special',
          ctaLabel: allMods.length === 0 ? '🗓️ Byg skema →' : 'Åbn forløb →'
        };
        if (teacherTokensMatchUser(rawLeaders, user, teacherLookup)) {
          myItemsRaw.push(swItem);
        }
        registerItemOnTeachers(nudgeMap, assignedLeaders, swItem);
      }
    }

    // Redaktørens lov-, UBAK- og fællesfags-tjek på åbne semestre
    if (isAdmin) {
      const comp = calculateCompliance(sem, teachersList);
      if (!comp.ubakOk || !comp.weeklyOk || !comp.overnightsOk) {
        const semUrg = classifyTimelineUrgency(sem.startDate || '', sem.endDate || '', todayIso);
        /** @type {string[]} */
        const lawWarns = [];
        if (!comp.ubakOk) lawWarns.push(`Worst-case UBAK er ${comp.worstCaseUbakPct}% (krav ≥ 50%)`);
        if (!comp.weeklyOk) lawWarns.push(`${comp.failingWeeks.length} uger under ugekrav`);
        if (!comp.overnightsOk) lawWarns.push(`Overnatninger overstiger 24 døgn`);
        editorItemsRaw.push({
          uid: `ed-law::${sem.id}`,
          kind: 'compliance',
          planKind: 'long',
          planId: sem.id,
          planLabel: sem.id,
          entityId: sem.id,
          group: '',
          icon: '⚖️',
          title: `Lov- & UBAK-tjek (${sem.title || sem.id})`,
          scopeBadge: 'Tilsyn',
          urgency: semUrg === 'later' ? 'upcoming' : semUrg,
          startIso: sem.startDate || '',
          endIso: sem.endDate || '',
          reason: lawWarns.join(' · '),
          primaryAction: 'open_compliance',
          ctaLabel: 'Tjek lovkrav →'
        });
      }

      if (activeSem && sem.id === activeSem.id) {
        for (const fo of offerings.filter((x) => x.group === 'faelles')) {
          for (const les of fo.lessons || []) {
            if (les.archived || les.benched || !les.date || les.cancelled) continue;
            const wk = getIsoWeekNumber(les.date);
            if ((wk === focusWeek || wk === nextWeek) && les.status !== 'bekraeftet') {
              editorItemsRaw.push({
                uid: `ed-unconf::${sem.id}::${fo.id}::${les.id}`,
                kind: 'lesson_unconfirmed',
                planKind: 'long',
                planId: sem.id,
                planLabel: sem.id,
                entityId: fo.id,
                lessonId: les.id,
                group: fo.group,
                icon: les.status === 'forespurgt' ? '📩' : '💡',
                title: `${fo.title}: ${les.title || '(Mangler emne)'}`,
                scopeBadge: `Uge ${wk}`,
                urgency: 'active',
                startIso: les.date,
                endIso: les.date,
                reason: `Fællesfag står stadig som "${les.status === 'forespurgt' ? 'Forespurgt' : 'Idé'}" (${les.date})`,
                primaryAction: 'open_course',
                ctaLabel: 'Bekræft →'
              });
            }
          }
        }
      }
    }
  }

  // Korte højskolekurser (åbne skoleår)
  const sortedShortYears = [...(shortCourseYears || [])].sort((a, b) =>
    String(a?.id || '').localeCompare(String(b?.id || ''))
  );

  for (const yearDoc of sortedShortYears) {
    if (!yearDoc || isPlanClosed(yearDoc, todayIso)) continue;
    if (yearDoc._isStub) {
      hasUnloadedOpenPlans = true;
      openPlansSummary.push({
        kind: 'short',
        id: yearDoc.id,
        label: yearDoc.label || `Korte kurser ${yearDoc.id}`,
        isStub: true
      });
      continue;
    }
    openPlansSummary.push({
      kind: 'short',
      id: yearDoc.id,
      label: yearDoc.label || `Korte kurser ${yearDoc.id}`,
      isStub: false
    });

    if (isAdmin) {
      const missingDocs = SHORT_COURSE_DOC_SECTIONS.filter(
        (sec) => stripHtml(yearDoc?.yearDocs?.[sec.key]).length < 15
      );
      if (missingDocs.length > 0) {
        editorItemsRaw.push({
          uid: `ed-scdocs::${yearDoc.id}`,
          kind: 'short_framework',
          planKind: 'short',
          planId: yearDoc.id,
          planLabel: `☀️ ${yearDoc.id}`,
          entityId: yearDoc.id,
          group: '',
          icon: '🏛️',
          title: `Standard-indholdsplan (${yearDoc.id})`,
          scopeBadge: 'Årsramme',
          urgency: 'upcoming',
          startIso: '',
          endIso: '',
          reason: `Mangler ${missingDocs.length} generelle rammeafsnit: ${missingDocs.map((d) => d.title).join(', ')}`,
          primaryAction: 'open_short_framework',
          ctaLabel: 'Udfyld ramme →'
        });
      }
    }

    for (const course of yearDoc.courses || []) {
      if (!course || course.archived) continue;
      const startIso = course.startDate || '';
      const endIso = course.endDate || course.startDate || '';
      const urgency = classifyTimelineUrgency(startIso, endIso, todayIso);
      const comp = /** @type {any} */ (evaluateShortCourseCompliance(course, yearDoc, teachersList));

      /** @type {string[]} */
      const missingParts = [];
      if (!course.startDate || !course.endDate) {
        missingParts.push('Mangler start-/slutdato');
      }
      if (!hasRichContent(course.overviewHtml, 25)) {
        missingParts.push('Mangler kursusbeskrivelse');
      }
      if (!comp.hoursOk || !comp.daysOk) {
        missingParts.push('Krydsskema opfylder ikke time-/dagskrav endnu');
      }
      if (!comp.ubakOk) {
        missingParts.push('Mangler ≥ 50% UBAK på skemaet');
      }
      if (comp.allModulesDescribed === false) {
        missingParts.push('UV-moduler mangler kort indholdsbeskrivelse');
      }

      const subTracks = normalizeSpecialWeekSubTracks(course.subTracks);
      const rawLeaders = [...(course.leaders || []), ...subTracks.flatMap((tr) => tr.leaders || [])];
      const assignedLeaders = resolveUniqueTeachers(rawLeaders, teacherLookup);
      const wkNum = parseShortCourseWeekNumber(comp.weekKey, startIso, endIso);
      const wkBadge = wkNum ? `Uge ${wkNum}` : 'Kort kursus';

      if (isAdmin) {
        if (!course.startDate || !course.endDate || rawLeaders.length === 0) {
          editorItemsRaw.push({
            uid: `ed-scmeta::${yearDoc.id}::${course.id}`,
            kind: 'short_course',
            planKind: 'short',
            planId: yearDoc.id,
            planLabel: `☀️ ${yearDoc.id}`,
            entityId: course.id,
            group: '',
            icon: '☀️',
            title: course.title,
            scopeBadge: wkBadge,
            urgency,
            startIso,
            endIso,
            reason:
              !course.startDate || !course.endDate
                ? 'Mangler start- eller slutdato på kurset'
                : 'Mangler påsat kursusleder',
            primaryAction: 'open_short_course',
            ctaLabel: 'Åbn kursus →'
          });
        } else if (
          missingParts.length === 0 &&
          (!String(course.approvedBy || '').trim() || !String(course.approvedDate || '').trim())
        ) {
          editorItemsRaw.push({
            uid: `ed-scappr::${yearDoc.id}::${course.id}`,
            kind: 'short_course',
            planKind: 'short',
            planId: yearDoc.id,
            planLabel: `☀️ ${yearDoc.id}`,
            entityId: course.id,
            group: '',
            icon: '✍️',
            title: course.title,
            scopeBadge: wkBadge,
            urgency: urgency === 'later' ? 'upcoming' : urgency,
            startIso,
            endIso,
            reason: 'Indhold og krydsskema er klar — mangler forstandergodkendelse',
            primaryAction: 'open_short_course',
            ctaLabel: 'Godkend →'
          });
        }
      }

      if (missingParts.length > 0) {
        const scItem = {
          uid: `sc::${yearDoc.id}::${course.id}`,
          kind: 'short_course',
          planKind: 'short',
          planId: yearDoc.id,
          planLabel: `☀️ ${yearDoc.id}`,
          entityId: course.id,
          group: '',
          icon: '☀️',
          title: course.title,
          scopeBadge: `${wkBadge}${urgency === 'overdue' ? ' · Afsluttet' : ''}`,
          urgency,
          startIso,
          endIso,
          missingParts,
          reason: missingParts.join(' · '),
          primaryAction: 'open_short_course',
          ctaLabel: 'Åbn kort kursus →'
        };
        if (teacherTokensMatchUser(rawLeaders, user, teacherLookup)) {
          myItemsRaw.push(scItem);
        }
        registerItemOnTeachers(nudgeMap, assignedLeaders, scItem);
      }
    }
  }

  const myItems = sortStatusItems(myItemsRaw);
  const editorStructureItems = sortStatusItems(editorItemsRaw);

  const teacherNudgeGroups = [...nudgeMap.values()]
    .map((grp) => ({
      ...grp,
      items: sortStatusItems(grp.items)
    }))
    .sort((a, b) => {
      if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      return String(a.teacher.name || '').localeCompare(String(b.teacher.name || ''), 'da');
    });

  const myOverdue = myItems.filter((x) => x.urgency === 'overdue');
  const myActive = myItems.filter((x) => x.urgency === 'active');
  const myUpcoming = myItems.filter((x) => x.urgency === 'upcoming');
  const myLater = myItems.filter((x) => x.urgency === 'later');

  const urgentTeacherGroupsCount = teacherNudgeGroups.filter((g) => g.urgentCount > 0).length;
  const urgentEditorCount = editorStructureItems.filter(
    (x) => x.urgency === 'overdue' || x.urgency === 'active'
  ).length;

  return {
    openPlansSummary,
    hasUnloadedOpenPlans,
    myItems,
    myTiers: {
      overdue: myOverdue,
      active: myActive,
      upcoming: myUpcoming,
      later: myLater
    },
    myUrgentCount: myOverdue.length + myActive.length,
    myOverdueCount: myOverdue.length,
    editorStructureItems,
    urgentEditorCount,
    teacherNudgeGroups,
    urgentTeacherGroupsCount
  };
}

/**
 * Bygger en venlig, konkret rykkerbesked til én underviser klar til mail/Teams/Viggo.
 * @param {any} group
 * @param {'urgent' | 'all'} [mode='urgent']
 * @returns {string}
 */
export function formatTeacherNudgeMessage(group, mode = 'urgent') {
  if (!group || !group.teacher) return '';
  const firstName = String(group.teacher.name || 'kollega')
    .trim()
    .split(/\s+/)[0];
  const filtered =
    mode === 'urgent'
      ? (group.items || []).filter((x) => x.urgency === 'overdue' || x.urgency === 'active')
      : group.items || [];
  const list = filtered.length > 0 ? filtered : group.items || [];

  const lines = list.map((it) => {
    const tag = it.urgency === 'overdue' ? 'Afsluttet forløb' : it.scopeBadge || '';
    return `• [${it.planLabel}${tag ? ` · ${tag}` : ''}] ${it.title}: ${it.reason}`;
  });

  return [
    `Hej ${firstName},`,
    '',
    'Her er et hurtigt overblik over punkter, der mangler i Indholdsplanen:',
    ...lines,
    '',
    'Sig endelig til, hvis datoer eller rammer driller — så hjælper jeg gerne!'
  ].join('\n');
}

/**
 * Bygger en samlet tekstoversigt over alle undervisere på rykkerlisten.
 * @param {Array<any>} groups
 * @param {'urgent' | 'all'} [mode='urgent']
 * @returns {string}
 */
export function formatAllTeachersNudgeOverview(groups, mode = 'urgent') {
  /** @type {any[]} */
  const blocks = [];
  for (const g of groups || []) {
    const items =
      mode === 'urgent'
        ? (g.items || []).filter((x) => x.urgency === 'overdue' || x.urgency === 'active')
        : g.items || [];
    if (items.length === 0) continue;
    blocks.push(
      `${g.teacher.name} (${g.teacher.initials}) — ${items.length} ${items.length === 1 ? 'punkt' : 'punkter'}:`
    );
    for (const it of items) {
      const urgLbl = it.urgency === 'overdue' ? ' [AFSLUTTET]' : '';
      blocks.push(`  - [${it.planLabel}] ${it.title} (${it.scopeBadge})${urgLbl}: ${it.reason}`);
    }
    blocks.push('');
  }
  return blocks.join('\n').trim();
}
