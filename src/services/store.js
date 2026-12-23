import { USE_FIREBASE, firebaseConfig } from '../firebase-config.js';
import { autoInferVihMetaFromTitle, CALENDAR_CATEGORIES } from '../data/calendar-meta.js';
import { createInitialAnnualPlans, buildEmptySchoolYearPlan } from '../data/seed-aarsplan.js';
import { DISRUPTION_PALETTE, computeContrastTextColor } from '../data/schedule-palette.js';
import { idbStorage } from './idb-storage.js';
import { archiveService } from './archive-service.js';
import {
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport,
  buildSingleSemesterExportPackage
} from './semester-importer.js';
import {
  syncEngine,
  mergeCourseGranular,
  mergeSemesterMetaGranular,
  mergeStatesGranular,
  mergeMasterCalendarsGranular,
  mergeCalendarYearDaysGranular,
  splitMasterCalendarByYear,
  mergeMasterCalendarMetaGranular,
  assembleMasterCalendarFromShards,
  mergeAnnualPlansGranular,
  mergeArrayByIdWithTombstones,
  structuredCloneSafe
} from './sync-engine.js';
import {
  getWeekDatesMap,
  resolveScheduleBlockLink,
  annotateWeekDisruptions,
  buildDateRangeColumns,
  cloneBaseScheduleOntoColumns,
  buildMealsOnlySchedule,
  buildEffectiveNormalWeekSchedule,
  computeRelativeTouchpointWeeks,
  getIsoWeekNumber,
  enumerateIsoDates,
  parseOversigtCsvText
} from './calendar-engine.js';

const STORAGE_KEY = 'vih_indholdsplan_state';
const LEGACY_KEYS = [
  'vih_indholdsplan_state_v12',
  'vih_indholdsplan_state_v11',
  'vih_indholdsplan_state_v10',
  'vih_indholdsplan_state_v9',
  'vih_indholdsplan_state_v8',
  'vih_indholdsplan_state_v7',
  'vih_indholdsplan_state_v6',
  'vih_indholdsplan_state_v5',
  'vih_indholdsplan_state_v4',
  'vih_indholdsplan_state_v3',
  'vih_indholdsplan_state_v2',
  'vih_indholdsplan_state_v1'
];

const SCHEMA_VERSION = 40;
const MAX_PINNED_REVISIONS = 15;
const MAX_DAILY_REVISIONS = 7;
const MAX_AUTO_REVISIONS = 10;
const MAX_REVISIONS_PER_COURSE = 32;

function timeToMin(t) {
  const [h, m] = (t || '08:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Beregner ugens effektive UV-timer, UBAK og hele dage —
 * ignorerer overskrevne normal-moduler (`_isOverwritten`) og fratrækker måltidspause-overlap (`_mealOverlapMin`)!
 */
export function calcScheduleStats(schedule, baseSchedule = null, semester = null, weekObj = null) {
  const annotated = (semester && weekObj && weekObj.kind === 'normal')
    ? buildEffectiveNormalWeekSchedule(semester, weekObj, schedule, baseSchedule).blocks
    : (baseSchedule ? annotateWeekDisruptions(schedule, baseSchedule) : (schedule || []));
  let hours = 0;
  let ubakHours = 0;
  let samvaerHours = 0;
  const dayPeriods = {};

  for (const b of annotated) {
    if (b._isOverwritten) continue;
    const sMin = timeToMin(b.start);
    const eMin = timeToMin(b.end);
    const rawMin = Math.max(0, eMin - sMin);
    const netMin = Math.max(0, rawMin - (b._mealOverlapMin || 0));
    const dur = netMin / 60;

    if ((b.type === 'undervisning' || b.type === 'samvaer') && netMin > 0) {
      if (!dayPeriods[b.day]) dayPeriods[b.day] = { m: false, e: false, a: false };
      if (sMin < 12 * 60) dayPeriods[b.day].m = true;
      if (eMin > 12 * 60 + 30 && sMin < 17 * 60 + 30) dayPeriods[b.day].e = true;
      if (eMin > 18 * 60 || sMin >= 18 * 60) dayPeriods[b.day].a = true;
    }
    if (b.type === 'undervisning') {
      hours += dur;
      ubakHours += dur * (Number(b.ubakPct || 0) / 100);
    } else if (b.type === 'samvaer') {
      samvaerHours += dur;
    }
  }

  let fullDays = 0;
  for (const dp of Object.values(dayPeriods)) {
    const cnt = (dp.m ? 1 : 0) + (dp.e ? 1 : 0) + (dp.a ? 1 : 0);
    if (cnt >= 2) fullDays++;
  }
  return {
    hours: Math.round(hours * 10) / 10,
    ubakHours: Math.round(ubakHours * 10) / 10,
    samvaerHours: Math.round(samvaerHours * 10) / 10,
    ubakPct: hours > 0 ? Math.round((ubakHours / hours) * 100) : 0,
    daysCount: fullDays
  };
}

function deriveSlotsFromBaseSchedule(schedule) {
  const dayMap = { man: 1, tir: 2, ons: 3, tor: 4, fre: 5 };
  const slots = { idraet_b1: [], idraet_b2: [], kompetence: [], inspiration: [], dgl: [], faelles: [] };
  for (const item of (schedule || [])) {
    const wd = dayMap[(item.day || '').toLowerCase().slice(0, 3)];
    if (!wd || !item.start || !item.end) continue;
    const dur = Math.max(0.25, Math.round(((timeToMin(item.end) - timeToMin(item.start)) / 60) * 100) / 100);
    const t = (item.title || '').toLowerCase().trim();
    const slot = { weekday: wd, start: item.start, end: item.end, hours: dur };
    if (t === 'idræt 1' || t === 'idræt blok 1') slots.idraet_b1.push(slot);
    else if (t === 'idræt 2' || t === 'idræt blok 2') slots.idraet_b2.push(slot);
    else if (t.includes('kompetence')) slots.kompetence.push(slot);
    else if (t.includes('inspiration')) slots.inspiration.push(slot);
    else if (t.includes('dgl') || t.includes('det gælder livet')) slots.dgl.push(slot);
    else if (['morgensamling', 'connected', 'fællessang', 'fælles rytme', 'højskoleaften', 'fællesmøde', 'teammøde', 'buffer'].some(k => t.includes(k))) {
      slots.faelles.push(slot);
    }
  }
  return slots;
}

let _cachedSeedsPromise = null;
async function loadSeedsLazy() {
  if (!_cachedSeedsPromise) {
    _cachedSeedsPromise = Promise.all([
      import('../data/seed-f2027.js'),
      import('../data/seed-calendar.js')
    ]).then(([f27Mod, calMod]) => ({
      createInitialSeed: f27Mod.createInitialSeed,
      createInitialMasterCalendar: calMod.createInitialMasterCalendar
    }));
  }
  return _cachedSeedsPromise;
}

function migrateAndNormalizeState(rawState, seeds) {
  const seed = seeds.createInitialSeed();
  if (!rawState || typeof rawState !== 'object' || !rawState.semesters) {
    return { ...seed, schemaVersion: SCHEMA_VERSION };
  }

  const st = JSON.parse(JSON.stringify(rawState));
  st.settings = { ...seed.settings, ...(st.settings || {}) };
  if (!Array.isArray(st.teachers) || st.teachers.length === 0) {
    st.teachers = seed.teachers;
  }

  const seedF27 = seed.semesters.F2027;
  for (const sem of Object.values(st.semesters)) {
    if (!Array.isArray(sem.periods) || sem.periods.length === 0) sem.periods = seedF27.periods;
    if (!sem.groupMeta) sem.groupMeta = seedF27.groupMeta;
    if (!sem.schoolDocs) sem.schoolDocs = seedF27.schoolDocs;
    if (!Array.isArray(sem.lawChecklist)) sem.lawChecklist = seedF27.lawChecklist;
    if (!Array.isArray(sem.flyttedage)) sem.flyttedage = [];
    if (!Array.isArray(sem.checklist)) sem.checklist = [];

    sem.checklist = sem.checklist.map(c => ({
      ...c,
      week: Number(c.week || 2),
      weekEnd: Math.max(Number(c.week || 2), Number(c.weekEnd || c.week || 2))
    }));

    // Genberegn uge-timer på uger med overrideSchedule så gammel dobbelttælling (fx 36.4 t.) rettes automatisk!
    const tpls = sem.scheduleTemplates || [];
    const defBase = (tpls[0]?.schedule) || sem.baseSchedule || [];
    for (const w of (sem.weeks || [])) {
      if (w.kind === 'normal' && Array.isArray(w.overrideSchedule) && w.overrideSchedule.length > 0) {
        const wBase = (tpls.find(t => t.id === w.scheduleTemplateId)?.schedule) || defBase;
        const stats = calcScheduleStats(w.overrideSchedule, wBase, sem, w);
        w.teachingHours = stats.hours;
        w.ubakHours = stats.ubakHours;
        w.teachingDays = Math.max(1, stats.daysCount);
      }
    }

    if (Array.isArray(sem.offerings)) {
      const legacyMorgenIdx = sem.offerings.findIndex(o => o.id === 'f2027-faelles-morgen' || o.title === 'Morgensamling & Connected');
      const hasConnected = sem.offerings.some(o => o.title === 'Connected' || o.scheduleBlockTitle === 'Connected');
      if (legacyMorgenIdx !== -1 && !hasConnected) {
        const leg = sem.offerings[legacyMorgenIdx];
        const connLessons = [];
        const morgLessons = [];
        for (const l of (leg.lessons || [])) {
          const isConn = (l.title || '').toLowerCase().includes('connected') ||
            (l.date && new Date(`${l.date}T12:00:00Z`).getUTCDay() === 3);
          if (isConn) connLessons.push(l);
          else morgLessons.push(l);
        }
        leg.title = 'Morgensamling';
        leg.scheduleBlockTitle = 'Morgensamling';
        leg.lessons = morgLessons;

        const seedConn = seedF27.offerings.find(o => o.id === 'f2027-faelles-connected');
        if (seedConn) {
          sem.offerings.splice(legacyMorgenIdx + 1, 0, {
            ...JSON.parse(JSON.stringify(seedConn)),
            lessons: connLessons.length > 0 ? connLessons : seedConn.lessons
          });
        }
      }

      // Hvis der kun ligger 1 DGL-hold fra ældre seed, tilføj Hold 2 og Hold 3 så parallelle DGL-hold kan opleves
      const dglOfferings = sem.offerings.filter(o => o.group === 'dgl');
      if (sem.id === 'F2027' && dglOfferings.length === 1) {
        for (const extraId of ['f2027-dgl-hold2', 'f2027-dgl-hold3']) {
          const seedExtra = seedF27.offerings.find(o => o.id === extraId);
          if (seedExtra && !sem.offerings.some(o => o.id === extraId)) {
            sem.offerings.push(JSON.parse(JSON.stringify(seedExtra)));
          }
        }
      }

      for (const o of sem.offerings) {
        if (o.group === 'dgl' && /^Det Gælder Livet.*Hold \d+ \([^)]+\)$/.test(o.title || '')) {
          o.title = o.title.replace(/\s*\([^)]+\)$/, '');
        }
        if (o.group === 'faelles' && !o.scheduleBlockTitle) {
          if (o.title.toLowerCase().includes('højskoleaften')) o.scheduleBlockTitle = 'Højskoleaften';
          else if (o.title.toLowerCase().includes('møde')) o.scheduleBlockTitle = 'Fællesmøde';
          else o.scheduleBlockTitle = o.title;
        }
        if (Array.isArray(o.revisions) && o.revisions.length > MAX_REVISIONS_PER_COURSE) {
          o.revisions = o.revisions.slice(0, MAX_REVISIONS_PER_COURSE);
        }
      }
    }
  }

  const existingTeacherIds = new Set((st.teachers || []).map(t => t.id));
  for (const seedT of seed.teachers) {
    if (!existingTeacherIds.has(seedT.id)) {
      st.teachers.push(JSON.parse(JSON.stringify(seedT)));
    }
  }

  const f27 = st.semesters?.F2027;
  if (f27) {
    for (const docKey of ['purposeAndValues', 'pedagogicalCommunity', 'guidanceAndMentors', 'internalNotes']) {
      const curVal = f27.schoolDocs?.[docKey] || '';
      const seedVal = seedF27.schoolDocs?.[docKey] || '';
      if (curVal.length < 900 && seedVal.length > curVal.length) {
        f27.schoolDocs[docKey] = seedVal;
      }
    }
    for (const gKey of Object.keys(seedF27.groupMeta || {})) {
      if (!f27.groupMeta[gKey]) {
        f27.groupMeta[gKey] = JSON.parse(JSON.stringify(seedF27.groupMeta[gKey]));
      } else if ((f27.groupMeta[gKey].description || '').length < 700 && (seedF27.groupMeta[gKey].description || '').length > (f27.groupMeta[gKey].description || '').length) {
        f27.groupMeta[gKey].description = seedF27.groupMeta[gKey].description;
      }
    }

    const curOffById = new Map((f27.offerings || []).map(o => [o.id, o]));
    for (const seedOff of seedF27.offerings) {
      const existing = curOffById.get(seedOff.id);
      if (!existing) {
        f27.offerings.push(JSON.parse(JSON.stringify(seedOff)));
      } else {
        if ((!existing.purpose || existing.purpose.length < 280) && seedOff.purpose.length > (existing.purpose || '').length) {
          existing.purpose = seedOff.purpose;
        }
        if ((!existing.ubakExamples || existing.ubakExamples.length < 280) && seedOff.ubakExamples.length > (existing.ubakExamples || '').length) {
          existing.ubakExamples = seedOff.ubakExamples;
        }
        if ((!existing.practiceStory || existing.practiceStory.length < 280) && seedOff.practiceStory.length > (existing.practiceStory || '').length) {
          existing.practiceStory = seedOff.practiceStory;
        }
        if (!existing.internalNotes && seedOff.internalNotes) {
          existing.internalNotes = seedOff.internalNotes;
        }
      }
    }

    if (!Array.isArray(f27.specialWeeks)) f27.specialWeeks = [];
    const curSwById = new Map(f27.specialWeeks.map(s => [s.id, s]));
    for (const seedSw of seedF27.specialWeeks) {
      if (seedSw.id === 'sw-udfordring' && curSwById.has('sw-paaske') && !curSwById.has('sw-udfordring')) {
        const oldP = curSwById.get('sw-paaske');
        if (!oldP.schedule || oldP.schedule.length === 0) {
          const pIdx = f27.specialWeeks.findIndex(x => x.id === 'sw-paaske');
          if (pIdx !== -1) f27.specialWeeks[pIdx] = JSON.parse(JSON.stringify(seedSw));
          continue;
        }
      }
      const exSw = curSwById.get(seedSw.id);
      if (!exSw) {
        f27.specialWeeks.push(JSON.parse(JSON.stringify(seedSw)));
      } else {
        if (!exSw.startDate && seedSw.startDate) exSw.startDate = seedSw.startDate;
        if (!exSw.endDate && seedSw.endDate) exSw.endDate = seedSw.endDate;
        if (!exSw.internalNotes && seedSw.internalNotes) exSw.internalNotes = seedSw.internalNotes;
        if ((!exSw.purpose || exSw.purpose.length < 220) && (seedSw.purpose || '').length > (exSw.purpose || '').length) {
          exSw.purpose = seedSw.purpose;
        }
      }
    }
    f27.specialWeeks.sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));

    const curChkIds = new Set((f27.checklist || []).map(c => c.id));
    const curChkTitles = new Set((f27.checklist || []).map(c => (c.title || '').toLowerCase().trim()));
    for (const seedChk of seedF27.checklist) {
      if (!curChkIds.has(seedChk.id) && !curChkTitles.has(seedChk.title.toLowerCase().trim())) {
        f27.checklist.push(JSON.parse(JSON.stringify(seedChk)));
      }
    }
    f27.checklist = f27.checklist.map(c => ({ sourceType: 'general', sourceId: '', ...c }));
    f27.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));

    // v25: Tilføj startTime, endTime, links & modul-content på specialWeeks + opgradér Gensynsweekend fra "fridag" til alternativt program!
    const seedSwMap = new Map((seedF27.specialWeeks || []).map(s => [s.id, s]));
    for (const sw of (f27.specialWeeks || [])) {
      if (sw.category === 'saerlig_dag' && !sw.weekIntegration) {
        sw.weekIntegration = 'replace_daytime';
      }
      const sRef = seedSwMap.get(sw.id);
      if (!sw.startTime && sRef?.startTime) sw.startTime = sRef.startTime;
      if (!sw.endTime && sRef?.endTime) sw.endTime = sRef.endTime;
      if (!Array.isArray(sw.links)) {
        sw.links = sRef?.links ? JSON.parse(JSON.stringify(sRef.links)) : [];
      } else if (sw.links.length === 0 && sRef?.links?.length > 0) {
        sw.links = JSON.parse(JSON.stringify(sRef.links));
      }
      if (Array.isArray(sw.schedule) && sRef?.schedule) {
        const refBlkMap = new Map(sRef.schedule.map(b => [b.id, b]));
        for (const blk of sw.schedule) {
          if (!blk.content && refBlkMap.get(blk.id)?.content) {
            blk.content = refBlkMap.get(blk.id).content;
          }
          if (!Array.isArray(blk.links)) blk.links = [];
        }
      }
    }
    for (const w of (f27.weeks || [])) {
      if (w.week === 7 && !w.offDays) {
        w.offDays = { fre: { mode: 'off_day', label: 'Restitutionsfredag' } };
      }
      // Hvis Uge 18 stod med gammel 'Gensynsweekend' som offDay, lad i stedet det nye sw-gensyn (Alternativt program) styre fredagen!
      if (w.week === 18 && w.offDays && (w.offDays.fre === 'Gensynsweekend' || w.offDays.fre?.label === 'Gensynsweekend')) {
        if ((f27.specialWeeks || []).some(s => s.id === 'sw-gensyn')) {
          delete w.offDays.fre;
        }
      }
      if (w.kind === 'normal') {
        const wBase = ((f27.scheduleTemplates || []).find(t => t.id === w.scheduleTemplateId)?.schedule) || (f27.scheduleTemplates?.[0]?.schedule) || f27.baseSchedule || [];
        const effStats = calcScheduleStats(w.overrideSchedule || wBase, w.overrideSchedule ? wBase : null, f27, w);
        w.teachingHours = effStats.hours;
        w.ubakHours = effStats.ubakHours;
        w.teachingDays = Math.max(1, effStats.daysCount);
      }
    }
    // Opgradér relative offsets på kendte touchpoints hvis de endnu ikke har timingMode
    const seedChkMap = new Map((seedF27.checklist || []).map(c => [c.id, c]));
    f27.checklist = f27.checklist.map(c => {
      const sc = seedChkMap.get(c.id);
      if (sc && sc.timingMode === 'relative' && !c.timingMode) {
        return { ...c, timingMode: 'relative', relOffsetStart: sc.relOffsetStart, relOffsetEnd: sc.relOffsetEnd };
      }
      return c;
    });
  }


    // v26: Tilføj teachingLanguage & teachersStatement, flyt banale madpakker til Fagets Huskeliste, sikr todos[]
    for (const docKey of ['teachingLanguage', 'teachersStatement']) {
      const curVal = f27.schoolDocs?.[docKey] || '';
      const seedVal = seedF27.schoolDocs?.[docKey] || '';
      if (curVal.length < 40 && seedVal) f27.schoolDocs[docKey] = seedVal;
    }
    for (const lw of (f27.lawChecklist || [])) {
      if (lw.id === 'law-14') lw.targetView = 'about';
    }
    for (const off of (f27.offerings || [])) {
      if (!Array.isArray(off.todos)) off.todos = [];
      if (!off.fieldTimestamps) off.fieldTimestamps = {};
      if (off.id === 'f2027-p1-adventure360' && off.todos.length === 0) {
        const seedAdv = (seedF27.offerings || []).find(x => x.id === 'f2027-p1-adventure360');
        if (seedAdv?.todos?.length) off.todos = JSON.parse(JSON.stringify(seedAdv.todos));
      }
    }
    f27.checklist = (f27.checklist || []).filter(c => c.id !== 'chk-adv360-mad1' && c.id !== 'chk-adv360-mad2');


    // v27: Sikr viggoSyncedDates på semesteret og customDisruptionPalette med Teamdyst & Fællesskab i settings
    if (!f27.viggoSyncedDates) f27.viggoSyncedDates = {};
    if (st.settings && Array.isArray(st.settings.customDisruptionPalette)) {
      const hasTeamdyst = st.settings.customDisruptionPalette.some(x => /teamdyst/i.test(x.title || ''));
      const hasFaelles = st.settings.customDisruptionPalette.some(x => /fællesskab/i.test(x.title || ''));
      if (!hasTeamdyst) st.settings.customDisruptionPalette.unshift(JSON.parse(JSON.stringify(DISRUPTION_PALETTE[0])));
      if (!hasFaelles) st.settings.customDisruptionPalette.splice(1, 0, JSON.parse(JSON.stringify(DISRUPTION_PALETTE[1])));
    }


    // v29: First-class Tværgående Årskalender (`st.masterCalendar` for VIH · VIES · KURSUS + Helligdage 2026–2030) + Kalender-kun roller
    const seedCal = seeds.createInitialMasterCalendar();
    if (!st.masterCalendar) {
      st.masterCalendar = seedCal;
    } else {
      st.masterCalendar = mergeMasterCalendarsGranular(seedCal, st.masterCalendar);
    }
    // Sørg for at semestrets helligdage også får gavn af masterCalendar.holidays (2026-2030)
    if (Array.isArray(st.masterCalendar?.holidays)) {
      const hMap = new Map((f27.holidays || []).map(h => [h.date, h]));
      for (const mh of st.masterCalendar.holidays) {
        if (mh.date && mh.date.startsWith('2027') && !hMap.has(mh.date)) {
          hMap.set(mh.date, { ...mh });
        }
      }
      f27.holidays = [...hMap.values()].sort((a, b) => a.date.localeCompare(b.date));
    }
    // Tilføj VIES & Kursus kalender-adgang konti i brugerlisten så tværgående kalender-login kan testes direkte
    const calUsers = [
      { id: 'kalender@vies.dk', name: 'VIES Kalender', initials: 'VIES', employment: 'fast', role: 'calendar_vies', archived: false },
      { id: 'kursus@vih.dk', name: 'Kursuscenter Kalender', initials: 'KURS', employment: 'fast', role: 'calendar_kursus', archived: false }
    ];
    for (const cu of calUsers) {
      if (!st.teachers.some(t => t.id === cu.id)) {
        st.teachers.push(cu);
      }
    }


    // v30: Skolens Årsplan-modul (`st.annualPlans` for lange kurser, korte kurser, tilskudsuger 1,00 / 0,65 & forslag)
    const seedAnnual = createInitialAnnualPlans();
    if (!st.annualPlans) {
      st.annualPlans = seedAnnual;
    } else {
      st.annualPlans = mergeAnnualPlansGranular(seedAnnual, st.annualPlans);
    }

  st.schemaVersion = SCHEMA_VERSION;
  return st;
}

/**
 * Slank snapshot-funktion:
 * Inkluderer kun de tunge HTML-fagtekster (purpose, ubakExamples, practiceStory) når `includeProse = true`
 * (fx ved låste manuelle checkpoints eller når selve fagteksterne ændres).
 * Ved almindelige lektionsændringer spares ~60% lagerplads i localStorage/Firestore!
 */
function hasMeaningfulUpdates(current, updates) {
  if (!current || !updates) return false;
  for (const [k, v] of Object.entries(updates)) {
    if (k === 'updatedAt' || k === 'updatedBy' || k === 'updatedByName' || k === 'updatedByInitials' ||
        k === 'lessonsUpdatedAt' || k === 'lessonsUpdatedBy' || k === 'lessonsUpdatedByName' ||
        k === 'lessonsUpdatedByInitials' || k === 'lessonsLastAction' || k === 'revisions') {
      continue;
    }
    if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) {
      return true;
    }
  }
  return false;
}

function snapshotsAreEqual(courseOrSnapA, snapB, compareProse = false) {
  if (!courseOrSnapA || !snapB) return false;
  if (JSON.stringify(courseOrSnapA.lessons || []) !== JSON.stringify(snapB.lessons || [])) return false;
  if (courseOrSnapA.title !== snapB.title || courseOrSnapA.ubakPct !== snapB.ubakPct || courseOrSnapA.plannedHours !== snapB.plannedHours) return false;
  if (JSON.stringify(courseOrSnapA.teachers || []) !== JSON.stringify(snapB.teachers || [])) return false;
  if (compareProse && snapB.purpose !== undefined) {
    if ((courseOrSnapA.purpose || '') !== (snapB.purpose || '')) return false;
    if ((courseOrSnapA.ubakExamples || '') !== (snapB.ubakExamples || '')) return false;
    if ((courseOrSnapA.practiceStory || '') !== (snapB.practiceStory || '')) return false;
  }
  return true;
}

function makeCourseSnapshot(course, includeProse = false) {
  const snap = {
    title: course.title,
    group: course.group,
    periodId: course.periodId,
    scheduleBlockTitle: course.scheduleBlockTitle || '',
    teachers: [...(course.teachers || [])],
    language: course.language,
    plannedHours: course.plannedHours,
    ubakPct: course.ubakPct,
    useLessonAvgUbak: course.useLessonAvgUbak,
    enableSongLog: course.enableSongLog,
    lessons: JSON.parse(JSON.stringify(course.lessons || []))
  };
  if (includeProse) {
    snap.purpose = course.purpose;
    if (course.description !== undefined) snap.description = course.description;
    snap.ubakExamples = course.ubakExamples;
    snap.practiceStory = course.practiceStory;
    if (Array.isArray(course.practiceStories)) {
      snap.practiceStories = JSON.parse(JSON.stringify(course.practiceStories));
    }
  }
  return snap;
}

/**
 * Bevarer:
 * 1) Låste / manuelt gemte versioner (pinned: true, op til 15) — slettes ALDRIG af auto-gem!
 * 2) Automatiske dags-backups (kind: 'daily', 1 pr. redigeringsdag, op til 7 dage tilbage)
 * 3) Seneste rullende auto-trin (op til 10) til hurtig fortrydelse
 */
function pruneCourseRevisions(revs) {
  const pinned = [];
  const daily = [];
  const auto = [];
  const seenDailyDates = new Set();

  for (const r of (revs || [])) {
    if (r.pinned) {
      if (pinned.length < MAX_PINNED_REVISIONS) pinned.push(r);
    } else if (r.kind === 'daily') {
      const dayKey = (r.dayKey || (r.timestamp || '').slice(0, 10));
      if (!seenDailyDates.has(dayKey) && daily.length < MAX_DAILY_REVISIONS) {
        seenDailyDates.add(dayKey);
        daily.push(r);
      }
    } else {
      if (auto.length < MAX_AUTO_REVISIONS) auto.push(r);
    }
  }

  return [...pinned, ...daily, ...auto].sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
}

function maybePrependDailyBackup(currentCourse, existingRevs, nowIso, userMeta) {
  const todayKey = nowIso.slice(0, 10);
  const hasTodayBackup = existingRevs.some(r =>
    (r.kind === 'daily' && (r.dayKey === todayKey || (r.timestamp || '').slice(0, 10) === todayKey)) ||
    (r.pinned && (r.timestamp || '').slice(0, 10) === todayKey)
  );
  if (hasTodayBackup || !Array.isArray(currentCourse.lessons) || currentCourse.lessons.length === 0) {
    return existingRevs;
  }
  if (existingRevs.length > 0 && snapshotsAreEqual(currentCourse, existingRevs[0].snapshot, false)) {
    return existingRevs;
  }
  const dailyRev = {
    id: `rev-day-${todayKey}-${Math.random().toString(36).slice(2, 5)}`,
    kind: 'daily',
    dayKey: todayKey,
    pinned: false,
    timestamp: nowIso,
    user: userMeta.email,
    userName: userMeta.name,
    userInitials: userMeta.initials,
    note: `📅 Automatisk dags-backup (før dagens første rettelse ${todayKey})`,
    snapshot: makeCourseSnapshot(currentCourse, false)
  };
  return [dailyRev, ...existingRevs];
}

function buildSemesterCatalogEntry(sem) {
  return {
    id: sem.id,
    title: sem.title || sem.id,
    startDate: sem.startDate || '',
    endDate: sem.endDate || '',
    totalWeeks: sem.totalWeeks || 25,
    specialWeeksSummary: (sem.specialWeeks || []).map(sw => ({
      id: sw.id,
      week: sw.week,
      startDate: sw.startDate || '',
      endDate: sw.endDate || '',
      category: sw.category || 'temauge',
      icon: sw.icon || '✈️',
      title: sw.title || ''
    })),
    updatedAt: sem.metaUpdatedAt || sem.updatedAt || new Date().toISOString()
  };
}

function buildStubFromCatalogEntry(entry) {
  return {
    id: entry.id,
    title: entry.title || entry.id,
    startDate: entry.startDate || '',
    endDate: entry.endDate || '',
    totalWeeks: entry.totalWeeks || 25,
    specialWeeks: entry.specialWeeksSummary || [],
    weeks: [],
    offerings: [],
    checklist: [],
    _isStub: true
  };
}

function stampTombstone(holderObj, deletedId, nowIso = new Date().toISOString()) {
  if (!holderObj || !deletedId) return;
  if (!holderObj.deletedIds) holderObj.deletedIds = {};
  holderObj.deletedIds[deletedId] = nowIso;
}

class IndholdsplanStore {
  constructor() {
    this.mode = USE_FIREBASE ? 'firebase' : 'local';
    this.state = null;
    this.currentSemesterId = 'F2027';
    this.currentUser = null;
    this.authStatus = this.mode === 'firebase' ? 'loading' : 'ready'; // 'loading' | 'signed_out' | 'unauthorized' | 'ready'
    this.authError = '';
    this.listeners = new Set();
    this.db = null;
    this.auth = null;
    this.migratedFromKey = null;
    this.migratedToIndexedDb = false;
    this._notifyFrame = null;
    this._pendingNotifySource = 'local';
    this._unsubGlobalSnapshots = [];
    this._unsubSemesterSnapshots = [];
    this._attachedLiveSemId = null;
    this._txQueues = new Map(); // docKey -> Promise chain for serial per-doc transactions
    this._semesterCatalog = {}; // semId -> catalogEntry
  }

  isAdmin() {
    return this.currentUser?.role === 'admin';
  }

  isCalendarOnlyUser() {
    return String(this.currentUser?.role || '').startsWith('calendar_');
  }

  getUserPrimaryTrack() {
    const r = this.currentUser?.role || '';
    if (r === 'calendar_vies') return 'vies';
    if (r === 'calendar_kursus') return 'kursus';
    return 'vih';
  }

  getStorageDiagnostics() {
    const allSems = Object.values(this.state?.semesters || {});
    const loadedCount = allSems.filter(s => !s._isStub).length;
    return {
      mode: this.mode,
      engine: this.mode === 'firebase' ? 'IndexedDB + Live Firestore (Transaktioner)' : 'IndexedDB (Asynkron Højkapacitet)',
      totalSemesters: allSems.length,
      loadedSemestersInRam: loadedCount,
      lazyStubSemesters: allSems.length - loadedCount,
      pendingOfflineOps: syncEngine.pendingOps.length,
      isOnline: syncEngine.isOnline
    };
  }

  async init() {
    if (this.mode === 'firebase') {
      await this._initFirebase();
    } else {
      await this._initLocal();
    }
    this._setupSyncListeners();
    this._indexAllStoredSemestersInBackground();
    this._notifyImmediate('local');
  }

  _setupSyncListeners() {
    if (typeof window === 'undefined') return;

    // 1) Lynhurtig Multi-Tab synkronisering via BroadcastChannel + IndexedDB (nul 50 MB localStorage-blokering!)
    idbStorage.onTabSync(async (msg) => {
      if (!this.state) return;
      try {
        if (msg.scope === 'globals') {
          const rec = await idbStorage.getRecord('globals', 'app_globals');
          if (!rec) return;
          if (rec.masterCalendar) {
            this.state.masterCalendar = mergeMasterCalendarsGranular(rec.masterCalendar, this.state.masterCalendar);
          }
          if (rec.annualPlans) {
            this.state.annualPlans = mergeAnnualPlansGranular(rec.annualPlans, this.state.annualPlans);
          }
          if (rec.settings && (rec.settings.updatedAt || '') > (this.state.settings?.updatedAt || '')) {
            this.state.settings = rec.settings;
          }
          if (Array.isArray(rec.teachers)) {
            const tMap = new Map(this.state.teachers.map(t => [t.id, t]));
            for (const rt of rec.teachers) {
              const lt = tMap.get(rt.id);
              if (!lt || (rt.updatedAt || '') >= (lt.updatedAt || '')) tMap.set(rt.id, rt);
            }
            this.state.teachers = [...tMap.values()];
          }
          if (rec.semesterCatalog) {
            this._semesterCatalog = { ...this._semesterCatalog, ...rec.semesterCatalog };
            for (const [sId, entry] of Object.entries(this._semesterCatalog)) {
              if (!this.state.semesters[sId]) {
                this.state.semesters[sId] = buildStubFromCatalogEntry(entry);
              }
            }
          }
          this._notify('remote');
        } else if (msg.scope === 'semester' && msg.semId) {
          if (msg.semId !== this.currentSemesterId && this.state.semesters[msg.semId]?._isStub) {
            return; // Ignorér inaktive stub-semestre indtil brugeren åbner dem
          }
          const remoteSem = await idbStorage.getRecord('semesters', msg.semId);
          if (!remoteSem) return;
          const localSem = this.state.semesters[msg.semId];
          if (!localSem || localSem._isStub) {
            this.state.semesters[msg.semId] = remoteSem;
          } else {
            const mergedMeta = mergeSemesterMetaGranular(remoteSem, localSem);
            const rOffMap = new Map((remoteSem.offerings || []).map(o => [o.id, o]));
            const lOffMap = new Map((localSem.offerings || []).map(o => [o.id, o]));
            const allIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
            mergedMeta.offerings = [...allIds].map(id => mergeCourseGranular(rOffMap.get(id), lOffMap.get(id)));
            this.state.semesters[msg.semId] = mergedMeta;
          }
          this._notify('remote');
        }
      } catch (err) {
        console.warn('Tab-sync fletning sprunget over:', err);
      }
    });

    // 2) Automatisk konfliktfri synkronisering når netforbindelsen vender tilbage
    window.addEventListener('vih:network-online', () => {
      this.flushOfflineQueue();
    });
  }

  _enqueueFirestoreWrite(docKey, asyncTaskFn) {
    const prev = this._txQueues.get(docKey) || Promise.resolve();
    const next = prev.then(() => asyncTaskFn()).catch((err) => {
      console.error(`Firestore transaktionsfejl på ${docKey}:`, err);
    });
    this._txQueues.set(docKey, next);
    return next;
  }

  _recordOfflineOpIfNeeded(kind, entityId = '', subId = '', patch = {}) {
    if (!syncEngine.isOnline || this.mode === 'firebase') {
      syncEngine.enqueueMutation({
        semId: this.currentSemesterId,
        userEmail: this.currentUser?.id || '',
        kind,
        entityId,
        subId,
        patch
      });
    }
  }

  async flushOfflineQueue() {
    if (!syncEngine.isOnline || syncEngine.isSyncing) return;
    const ops = [...syncEngine.pendingOps];
    if (ops.length === 0) return;

    syncEngine.isSyncing = true;
    syncEngine._emitStatus();
    try {
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
        const calOps = ops.filter(o => o.kind === 'master_calendar');
        if (calOps.length > 0) {
          const yrs = [...new Set(calOps.map(o => String(o.entityId || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))];
          const needsMeta = calOps.some(o => !/^\d{4}$/.test(String(o.entityId || '').slice(0, 4)));
          await this._syncMasterCalendarToFirestore({ years: yrs.length && !needsMeta ? yrs : null, syncMeta: needsMeta || !yrs.length });
        }
        if (ops.some(o => o.kind === 'annual_plans') && this.isAdmin()) await this._syncAnnualPlansToFirestore();
        if (ops.some(o => o.kind === 'teacher')) await this._syncTeachersToFirestore();
        if (ops.some(o => o.kind === 'settings') && this.isAdmin()) await this._syncSettingsToFirestore();

        const touchedCourses = new Set(ops.filter(o => o.kind === 'course').map(o => `${o.semId}::${o.entityId}`));
        const touchedSw = new Set(ops.filter(o => o.kind === 'special_week').map(o => `${o.semId}::${o.entityId}`));
        const touchedChk = new Set(ops.filter(o => o.kind === 'checklist').map(o => `${o.semId}::${o.entityId}`));
        const touchedSemMeta = new Set(
          ops.filter(o => !['course', 'special_week', 'checklist', 'master_calendar', 'annual_plans', 'teacher', 'settings'].includes(o.kind))
             .map(o => o.semId)
             .filter(Boolean)
        );
        for (const key of touchedCourses) {
          const [semId, offId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const localOff = this.state.semesters?.[semId]?.offerings?.find(x => x.id === offId);
          if (localOff) await this._syncOfferingGranularToFirestore(semId, localOff);
        }
        for (const key of touchedSw) {
          const [semId, swId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const swObj = this.state.semesters?.[semId]?.specialWeeks?.find(x => x.id === swId);
          if (swObj) await this._syncSingleSpecialWeekToFirestore(semId, swObj);
          else await this._deleteSpecialWeekFromFirestore(semId, swId);
        }
        for (const key of touchedChk) {
          const [semId, chkId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const chkObj = this.state.semesters?.[semId]?.checklist?.find(x => x.id === chkId);
          if (chkObj) await this._syncSingleChecklistItemToFirestore(semId, chkObj);
        }
        for (const semId of touchedSemMeta) {
          await this.ensureSemesterLoaded(semId);
          const localSem = this.state.semesters?.[semId];
          if (localSem && !localSem._isStub) await this._syncSemesterMetaGranularToFirestore(localSem);
        }
      } else {
        this._persistGlobalsToIdb(true);
        const curSem = this.getSemester();
        if (curSem && !curSem._isStub) this._persistSemesterToIdb(curSem, true);
      }
      syncEngine.clearSyncedOps(ops.map(o => o.opId));
      window.dispatchEvent(new CustomEvent('vih:sync-complete', { detail: { count: ops.length } }));
      this._notify('local');
    } catch (err) {
      console.error('Offline-sync udskudt:', err);
    } finally {
      syncEngine.isSyncing = false;
      syncEngine._emitStatus();
    }
  }

  async _initLocal() {
    await idbStorage.open();
    const prefs = idbStorage.loadPrefs();
    let globalsRec = await idbStorage.getRecord('globals', 'app_globals');

    if (!globalsRec) {
      // 1-gangs migrering fra gammel localStorage (eller helt frisk start fra seed)
      let legacyRaw = null;
      try {
        legacyRaw = localStorage.getItem(STORAGE_KEY);
        if (!legacyRaw) {
          for (const oldKey of LEGACY_KEYS) {
            const candidate = localStorage.getItem(oldKey);
            if (candidate) {
              legacyRaw = candidate;
              this.migratedFromKey = oldKey;
              break;
            }
          }
        }
      } catch {
        legacyRaw = null;
      }

      const seeds = await loadSeedsLazy();
      let fullInitialState = null;
      if (legacyRaw) {
        try {
          fullInitialState = migrateAndNormalizeState(JSON.parse(legacyRaw), seeds);
          this.migratedToIndexedDb = true;
        } catch {
          fullInitialState = migrateAndNormalizeState(null, seeds);
        }
      } else {
        fullInitialState = migrateAndNormalizeState(null, seeds);
      }

      // Udskil eventuelle tunge frozenData fra snapshots til egen IndexedDB store og gem hvert semester isoleret
      const catalog = {};
      for (const [sId, semObj] of Object.entries(fullInitialState.semesters || {})) {
        for (const snap of (semObj.snapshots || [])) {
          if (snap.frozenData) {
            await idbStorage.putRecord('snapshots', { id: snap.id, semId: sId, frozenData: snap.frozenData });
            delete snap.frozenData;
          }
        }
        catalog[sId] = buildSemesterCatalogEntry(semObj);
        await idbStorage.putRecord('semesters', semObj);
      }

      this._semesterCatalog = catalog;
      await idbStorage.putRecord('globals', {
        id: 'app_globals',
        schemaVersion: SCHEMA_VERSION,
        settings: fullInitialState.settings,
        teachers: fullInitialState.teachers,
        masterCalendar: fullInitialState.masterCalendar,
        annualPlans: fullInitialState.annualPlans,
        semesterCatalog: catalog
      });

      // Frigør browserens 5 MB localStorage når IndexedDB har overtaget data sikkert!
      if (legacyRaw) {
        try {
          localStorage.removeItem(STORAGE_KEY);
          for (const oldKey of LEGACY_KEYS) localStorage.removeItem(oldKey);
        } catch {
          // Ignore
        }
      }

      const semIds = Object.keys(catalog);
      this.currentSemesterId = (prefs.currentSemesterId && catalog[prefs.currentSemesterId])
        ? prefs.currentSemesterId
        : (catalog.F2027 ? 'F2027' : semIds[0]);

      // Behold kun det aktive semester fuldt i RAM, resten som letvægts-stubbe!
      const lazySemMap = {};
      for (const [sId, entry] of Object.entries(catalog)) {
        lazySemMap[sId] = sId === this.currentSemesterId
          ? fullInitialState.semesters[sId]
          : buildStubFromCatalogEntry(entry);
      }
      this.state = {
        ...fullInitialState,
        semesters: lazySemMap
      };
    } else {
      // Lynhurtig $O(1)$ opstart direkte fra IndexedDB: Indlæs KUN globals + det ene aktive semester!
      this._semesterCatalog = globalsRec.semesterCatalog || {};
      const semIds = Object.keys(this._semesterCatalog);
      this.currentSemesterId = (prefs.currentSemesterId && this._semesterCatalog[prefs.currentSemesterId])
        ? prefs.currentSemesterId
        : (this._semesterCatalog.F2027 ? 'F2027' : (semIds[0] || 'F2027'));

      let activeSem = await idbStorage.getRecord('semesters', this.currentSemesterId);
      if (!activeSem) {
        const seeds = await loadSeedsLazy();
        const fallbackSeed = migrateAndNormalizeState(null, seeds);
        activeSem = fallbackSeed.semesters.F2027;
        this.currentSemesterId = 'F2027';
        this._semesterCatalog.F2027 = buildSemesterCatalogEntry(activeSem);
        await idbStorage.putRecord('semesters', activeSem);
      }

      let finalSettings = globalsRec.settings;
      let finalTeachers = globalsRec.teachers;
      let finalMasterCal = globalsRec.masterCalendar;
      let finalAnnualPlans = globalsRec.annualPlans || createInitialAnnualPlans();

      // Indlæs KUN de tunge seed-filer hvis schemaVersion faktisk er opgraderet!
      if ((globalsRec.schemaVersion || 0) < SCHEMA_VERSION || !finalMasterCal) {
        const seeds = await loadSeedsLazy();
        const tempStateForMig = {
          schemaVersion: globalsRec.schemaVersion || SCHEMA_VERSION,
          settings: finalSettings,
          teachers: finalTeachers,
          masterCalendar: finalMasterCal,
          annualPlans: finalAnnualPlans,
          semesters: { [this.currentSemesterId]: activeSem }
        };
        const normalized = migrateAndNormalizeState(tempStateForMig, seeds);
        activeSem = normalized.semesters[this.currentSemesterId];
        finalSettings = normalized.settings;
        finalTeachers = normalized.teachers;
        finalMasterCal = normalized.masterCalendar;
        finalAnnualPlans = normalized.annualPlans;
      }

      this._semesterCatalog[this.currentSemesterId] = buildSemesterCatalogEntry(activeSem);
      const lazySemMap = {};
      for (const [sId, entry] of Object.entries(this._semesterCatalog)) {
        lazySemMap[sId] = sId === this.currentSemesterId
          ? activeSem
          : buildStubFromCatalogEntry(entry);
      }

      this.state = {
        schemaVersion: SCHEMA_VERSION,
        settings: finalSettings,
        teachers: finalTeachers,
        masterCalendar: finalMasterCal,
        annualPlans: finalAnnualPlans,
        semesters: lazySemMap
      };

      if ((globalsRec.schemaVersion || 0) < SCHEMA_VERSION) {
        this._persistGlobalsToIdb(true);
        this._persistSemesterToIdb(activeSem, true);
      }
    }

    const savedUser = prefs.demoUserEmail && this.state.teachers.find(t => t.id === prefs.demoUserEmail && !t.archived);
    this.currentUser = savedUser || this.state.teachers[0];
    this.authStatus = 'ready';
  }

  _persistArchiveIndexToIdb() {
    idbStorage.schedulePut(
      'archive_index',
      'globals',
      () => ({
        id: 'archive_index',
        updatedAt: new Date().toISOString(),
        semesters: archiveService.exportIndexSnapshot()
      }),
      null,
      350
    );
  }

  async _indexAllStoredSemestersInBackground() {
    try {
      // O(1) lyn-opstart: Hent færdigbygget lektions-indeks fra IndexedDB i stedet for at læse 20 fulde semester-blobs!
      const cachedIdx = await idbStorage.getRecord('globals', 'archive_index');
      if (cachedIdx?.semesters) {
        archiveService.hydrateIndexSnapshot(cachedIdx.semesters);
        const cur = this.getSemester();
        if (cur && !cur._isStub) archiveService.indexSemester(cur);
        return;
      }
      const cur = this.getSemester();
      if (cur && !cur._isStub) archiveService.indexSemester(cur);
      const allRecords = await idbStorage.getAllRecords('semesters');
      for (const sRec of allRecords) {
        if (sRec && !sRec._isStub) {
          archiveService.indexSemester(sRec);
        }
      }
      this._persistArchiveIndexToIdb();
    } catch {
      // Ignore background archive index error
    }
  }

  async ensureSemesterLoaded(semId) {
    if (!semId || !this.state?.semesters) return null;
    const cur = this.state.semesters[semId];
    if (cur && !cur._isStub) return cur;

    // 1) Prøv IndexedDB først
    let loaded = await idbStorage.getRecord('semesters', semId);

    // 2) Hvis Firebase er aktiv, hent friske data for netop dette semester fra Firestore
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      const fbSem = await this._fetchSingleSemesterFromFirestore(semId);
      if (fbSem) {
        loaded = loaded ? this._mergeFullSemesters(fbSem, loaded) : fbSem;
        await idbStorage.putRecord('semesters', loaded);
      }
    }

    if (loaded) {
      loaded._isStub = false;
      this.state.semesters[semId] = loaded;
      archiveService.indexSemester(loaded);
      this._semesterCatalog[semId] = buildSemesterCatalogEntry(loaded);
      return loaded;
    }
    return cur || null;
  }

  _mergeFullSemesters(remoteSem, localSem) {
    const mergedMeta = mergeSemesterMetaGranular(remoteSem, localSem);
    const rOffMap = new Map((remoteSem.offerings || []).map(o => [o.id, o]));
    const lOffMap = new Map((localSem.offerings || []).map(o => [o.id, o]));
    const allIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
    mergedMeta.offerings = [...allIds].map(id => mergeCourseGranular(rOffMap.get(id), lOffMap.get(id)));
    mergedMeta._isStub = false;
    return mergedMeta;
  }

  // === FIREBASE MULTI-USER MOTOR (TRANSAKTIONER, LAZY-LOAD & GOOGLE WORKSPACE AUTH) ===
  async _initFirebase() {
    await idbStorage.open();
    // Indlæs lokal IndexedDB cache som øjeblikkelig baseline så appen også starter offline
    await this._initLocal();
    this.authStatus = 'loading';

    try {
      const { initializeApp } = await import('firebase/app');
      const { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } = await import('firebase/auth');
      const fbStore = await import('firebase/firestore');
      const {
        initializeFirestore, persistentLocalCache, doc, getDoc, setDoc,
        collection, getDocs, writeBatch, onSnapshot, runTransaction, deleteDoc
      } = fbStore;

      const app = initializeApp(firebaseConfig);
      this.auth = getAuth(app);
      const cacheOpts = fbStore.persistentMultipleTabManager
        ? { tabManager: fbStore.persistentMultipleTabManager() }
        : undefined;
      this.db = initializeFirestore(app, { localCache: persistentLocalCache(cacheOpts) });
      this._fb = {
        GoogleAuthProvider, signInWithPopup, signOut, doc, getDoc, setDoc,
        collection, getDocs, writeBatch, onSnapshot, runTransaction, deleteDoc
      };

      onAuthStateChanged(this.auth, async (user) => {
        if (!user || !user.email) {
          this._detachAllFirestoreListeners();
          this.authStatus = 'signed_out';
          this.authError = '';
          this._notify('local');
          return;
        }

        const email = user.email.toLowerCase();
        const isVih = email.endsWith('@vih.dk');
        const isVies = email.endsWith('@vies.dk');
        if (!isVih && !isVies) {
          this._detachAllFirestoreListeners();
          this.authStatus = 'unauthorized';
          this.authError = `Kontoen ${email} har ikke adgang. Log venligst ind med din @vih.dk eller @vies.dk Google-konto.`;
          await signOut(this.auth).catch(() => {});
          this._notify('local');
          return;
        }

        this.authStatus = 'loading';
        this.authError = '';
        this._notify('local');

        await this._loadFromFirestore(isVies && !isVih);
        const match = this.state.teachers.find(t => t.id === email);
        this.currentUser = match || {
          id: email,
          name: user.displayName || email,
          initials: (user.displayName || email).slice(0, 2).toUpperCase(),
          employment: 'fast',
          role: isVies ? 'calendar_vies' : 'teacher'
        };
        this.authStatus = 'ready';
        this._attachGlobalFirestoreListeners();
        if (!this.isCalendarOnlyUser()) {
          this._attachSemesterFirestoreListeners(this.currentSemesterId);
        }
        // Afvikl eventuelle offline-ændringer der lå i kø før login
        this.flushOfflineQueue();
        this._notify('local');
      });
    } catch (err) {
      console.error('Firebase initialiseringsfejl:', err);
      this.authStatus = 'signed_out';
      this.authError = 'Kunne ikke forbinde til Firebase — tjek at nøglerne i src/firebase-config.js er udfyldt korrekt.';
    }
  }

  async signInWithGoogle() {
    if (this.mode !== 'firebase' || !this.auth || !this._fb) return;
    const { GoogleAuthProvider, signInWithPopup } = this._fb;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    this.authError = '';
    try {
      await signInWithPopup(this.auth, provider);
    } catch (err) {
      this.authError = err?.message || 'Google-login blev afbrudt.';
      this._notify('local');
    }
  }

  async signOutUser() {
    if (this.mode !== 'firebase' || !this.auth || !this._fb?.signOut) return;
    this._detachAllFirestoreListeners();
    await this._fb.signOut(this.auth);
    this.authStatus = 'signed_out';
    this._notify('local');
  }

  _detachAllFirestoreListeners() {
    this._unsubGlobalSnapshots.forEach(u => { try { u(); } catch {} });
    this._unsubGlobalSnapshots = [];
    this._unsubSemesterSnapshots.forEach(u => { try { u(); } catch {} });
    this._unsubSemesterSnapshots = [];
    this._attachedLiveSemId = null;
  }

  _attachGlobalFirestoreListeners() {
    if (this.mode !== 'firebase' || !this.db || !this._fb?.onSnapshot) return;
    this._unsubGlobalSnapshots.forEach(u => { try { u(); } catch {} });
    this._unsubGlobalSnapshots = [];
    const { doc, collection, onSnapshot } = this._fb;
    const isViesOnly = this.currentUser?.role === 'calendar_vies';

    // Lyt på hele /masterCalendar kollektionen (meta + year_2026, year_2027, year_2028...) — ekskl. annualPlans for VIES!
    // For VIES lytter vi specifikt på meta + kendte år for at overholde firestore.rules (`docId != 'annualPlans'`)
    const activeCalYears = [...new Set([
      ...Object.keys(splitMasterCalendarByYear(this.state.masterCalendar).years),
      String(new Date().getFullYear()),
      String(new Date().getFullYear() + 1),
      String(new Date().getFullYear() + 2)
    ])];

    const unsubCalMeta = onSnapshot(doc(this.db, 'masterCalendar', 'meta'), (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const mergedMeta = mergeMasterCalendarMetaGranular(snap.data(), this.state.masterCalendar);
      this.state.masterCalendar = {
        ...this.state.masterCalendar,
        holidays: mergedMeta.holidays,
        proposals: mergedMeta.proposals,
        deletedIds: mergedMeta.deletedIds
      };
      this._persistGlobalsToIdb(false);
      this._notify('remote');
    });
    this._unsubGlobalSnapshots.push(unsubCalMeta);

    for (const yr of activeCalYears) {
      const unsubYr = onSnapshot(doc(this.db, 'masterCalendar', `year_${yr}`), (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        const remoteYearDays = snap.data().days || {};
        const curDays = this.state.masterCalendar?.days || {};
        const localYearDays = {};
        const otherDays = {};
        for (const [iso, entry] of Object.entries(curDays)) {
          if (iso.startsWith(`${yr}-`)) localYearDays[iso] = entry;
          else otherDays[iso] = entry;
        }
        const mergedYearDays = mergeCalendarYearDaysGranular(remoteYearDays, localYearDays);
        this.state.masterCalendar.days = { ...otherDays, ...mergedYearDays };
        this._persistGlobalsToIdb(false);
        this._notify('remote');
      });
      this._unsubGlobalSnapshots.push(unsubYr);
    }

    if (!isViesOnly) {
      const unsubAnnual = onSnapshot(doc(this.db, 'masterCalendar', 'annualPlans'), (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        this.state.annualPlans = mergeAnnualPlansGranular(snap.data().plans || {}, this.state.annualPlans);
        this._persistGlobalsToIdb(false);
        this._notify('remote');
      });
      this._unsubGlobalSnapshots.push(unsubAnnual);

      const unsubCatalog = onSnapshot(doc(this.db, 'appConfig', 'semesterCatalog'), (snap) => {
        if (!snap.exists()) return;
        const remoteCat = snap.data().semesters || {};
        let added = false;
        for (const [sId, entry] of Object.entries(remoteCat)) {
          this._semesterCatalog[sId] = entry;
          if (!this.state.semesters[sId]) {
            this.state.semesters[sId] = buildStubFromCatalogEntry(entry);
            added = true;
          }
        }
        if (added) {
          this._persistGlobalsToIdb(false);
          this._notify('remote');
        }
      });
      this._unsubGlobalSnapshots.push(unsubCatalog);
    }

    const unsubTeachers = onSnapshot(collection(this.db, 'teachers'), (snap) => {
      if (snap.empty) return;
      const tMap = new Map((this.state.teachers || []).map(t => [t.id, t]));
      let changed = false;
      snap.docChanges().forEach((chg) => {
        const rt = chg.doc.data();
        const lt = tMap.get(rt.id);
        if (!lt || (rt.updatedAt || '') > (lt.updatedAt || '')) {
          tMap.set(rt.id, rt);
          changed = true;
        }
      });
      if (changed) {
        this.state.teachers = [...tMap.values()];
        if (this.currentUser) {
          const freshMe = tMap.get(this.currentUser.id);
          if (freshMe) this.currentUser = freshMe;
        }
        this._persistGlobalsToIdb(false);
        this._notify('remote');
      }
    });
    this._unsubGlobalSnapshots.push(unsubTeachers);
  }

  _attachSemesterFirestoreListeners(semId) {
    if (this.mode !== 'firebase' || !this.db || !this._fb?.onSnapshot || !semId) return;
    if (this._attachedLiveSemId === semId && this._unsubSemesterSnapshots.length > 0) return;

    this._unsubSemesterSnapshots.forEach(u => { try { u(); } catch {} });
    this._unsubSemesterSnapshots = [];
    this._attachedLiveSemId = semId;

    const { collection, doc, onSnapshot } = this._fb;

    // 1) Subcollection: offerings (88 uafhængige fagdokumenter)
    const unsubOff = onSnapshot(collection(this.db, 'semesters', semId, 'offerings'), (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      const sem = this.state.semesters?.[semId];
      if (!sem || sem._isStub) return;
      let changed = false;
      snap.docChanges().forEach((chg) => {
        const remoteOff = chg.doc.data();
        const idx = (sem.offerings || []).findIndex(o => o.id === remoteOff.id);
        if (idx === -1) {
          sem.offerings.push(remoteOff);
          changed = true;
        } else {
          const prevOff = sem.offerings[idx];
          if ((remoteOff.updatedAt || '') !== (prevOff.updatedAt || '') || (remoteOff.lessonsUpdatedAt || '') !== (prevOff.lessonsUpdatedAt || '')) {
            sem.offerings[idx] = mergeCourseGranular(remoteOff, prevOff);
            changed = true;
          }
        }
      });
      if (changed) {
        this._persistSemesterToIdb(sem, false);
        this._notify('remote');
      }
    });

    // 2) Subcollection: specialWeeks (Rejser, Temauger & Særlige dage som egne dokumenter -> nul flaskehals!)
    const unsubSw = onSnapshot(collection(this.db, 'semesters', semId, 'specialWeeks'), (snap) => {
      if (snap.metadata.hasPendingWrites || snap.empty) return;
      const sem = this.state.semesters?.[semId];
      if (!sem || sem._isStub) return;
      let changed = false;
      snap.docChanges().forEach((chg) => {
        const rSw = chg.doc.data();
        if (chg.type === 'removed' || rSw._deleted || (sem.deletedIds?.[rSw.id] && sem.deletedIds[rSw.id] >= (rSw.updatedAt || ''))) {
          const before = (sem.specialWeeks || []).length;
          sem.specialWeeks = (sem.specialWeeks || []).filter(s => s.id !== rSw.id);
          if (sem.specialWeeks.length !== before) changed = true;
          return;
        }
        const idx = (sem.specialWeeks || []).findIndex(s => s.id === rSw.id);
        if (idx === -1) {
          sem.specialWeeks.push(rSw);
          changed = true;
        } else if ((rSw.updatedAt || '') > (sem.specialWeeks[idx].updatedAt || '')) {
          sem.specialWeeks[idx] = rSw;
          changed = true;
        }
      });
      if (changed) {
        sem.specialWeeks.sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));
        this._persistSemesterToIdb(sem, false);
        this._notify('remote');
      }
    });

    // 3) Subcollection: checklist (Kalendertjekliste & Touchpoints som egne dokumenter -> 30 lærere kan krydse af samtidigt!)
    const unsubChk = onSnapshot(collection(this.db, 'semesters', semId, 'checklist'), (snap) => {
      if (snap.metadata.hasPendingWrites || snap.empty) return;
      const sem = this.state.semesters?.[semId];
      if (!sem || sem._isStub) return;
      let changed = false;
      snap.docChanges().forEach((chg) => {
        const rChk = chg.doc.data();
        const idx = (sem.checklist || []).findIndex(c => c.id === rChk.id);
        if (idx === -1) {
          sem.checklist.push(rChk);
          changed = true;
        } else if ((rChk.updatedAt || '') > (sem.checklist[idx].updatedAt || '')) {
          sem.checklist[idx] = rChk;
          changed = true;
        }
      });
      if (changed) {
        sem.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
        this._persistSemesterToIdb(sem, false);
        this._notify('remote');
      }
    });

    // 4) Semester-topdokument (uger, grundskema, rammetekster, Viggo-status)
    const unsubSem = onSnapshot(doc(this.db, 'semesters', semId), (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const remoteMeta = snap.data();
      const localSem = this.state.semesters?.[semId];
      if (!localSem || localSem._isStub) return;
      const keepSw = localSem.specialWeeks;
      const keepChk = localSem.checklist;
      const keepOff = localSem.offerings;
      const merged = mergeSemesterMetaGranular(remoteMeta, localSem);
      if (remoteMeta.subcollectionsV32) {
        merged.specialWeeks = mergeArrayByIdWithTombstones(keepSw, keepSw, merged.deletedIds);
        merged.checklist = keepChk;
      }
      merged.offerings = keepOff;
      merged._isStub = false;
      this.state.semesters[semId] = merged;
      this._semesterCatalog[semId] = buildSemesterCatalogEntry(merged);
      this._persistSemesterToIdb(merged, false);
      this._notify('remote');
    });

    this._unsubSemesterSnapshots.push(unsubOff, unsubSw, unsubChk, unsubSem);
  }

  async _fetchSingleSemesterFromFirestore(semId) {
    if (this.mode !== 'firebase' || !this.db || !semId) return null;
    const { doc, getDoc, collection, getDocs } = this._fb;
    const [semDoc, offSnap, swSnap, chkSnap] = await Promise.all([
      getDoc(doc(this.db, 'semesters', semId)),
      getDocs(collection(this.db, 'semesters', semId, 'offerings')),
      getDocs(collection(this.db, 'semesters', semId, 'specialWeeks')),
      getDocs(collection(this.db, 'semesters', semId, 'checklist'))
    ]);
    if (!semDoc.exists()) return null;
    const semData = semDoc.data();
    semData.offerings = offSnap.docs.map(d => d.data());
    if (!swSnap.empty) {
      semData.specialWeeks = mergeArrayByIdWithTombstones(swSnap.docs.map(d => d.data()), semData.specialWeeks || [], semData.deletedIds || {})
        .sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));
    }
    if (!chkSnap.empty) {
      semData.checklist = mergeArrayByIdWithTombstones(chkSnap.docs.map(d => d.data()), semData.checklist || [], semData.deletedIds || {})
        .sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
    }
    semData._isStub = false;
    return semData;
  }

  async _loadFromFirestore(calendarOnlyUser = false) {
    if (this.mode !== 'firebase' || !this.db) return;
    const { collection, getDocs, doc, getDoc, setDoc } = this._fb;
    try {
      // 1) Hent Årskalender-meta, Lærere & Indstillinger parallelt
      const basePromises = [
        getDoc(doc(this.db, 'masterCalendar', 'meta')),
        getDocs(collection(this.db, 'teachers')),
        getDoc(doc(this.db, 'appConfig', 'settings'))
      ];
      if (!calendarOnlyUser) {
        basePromises.push(
          getDoc(doc(this.db, 'masterCalendar', 'annualPlans')),
          getDoc(doc(this.db, 'appConfig', 'semesterCatalog'))
        );
      }
      const results = await Promise.all(basePromises);
      const calMetaDoc = results[0];
      const teachersSnap = results[1];
      const settingsDoc = results[2];
      const annualDoc = !calendarOnlyUser ? results[3] : null;
      const catDoc = !calendarOnlyUser ? results[4] : null;

      // 1A) Indlæs års-opdelt Årskalender (meta + year_2026, year_2027...) — med automatisk migrering fra evt. legacy 'main'
      if (calMetaDoc.exists()) {
        const metaData = calMetaDoc.data();
        const localSplit = splitMasterCalendarByYear(this.state.masterCalendar);
        const yearsToFetch = [...new Set([...(metaData.activeYears || []), ...Object.keys(localSplit.years)])];
        const yearSnaps = await Promise.all(yearsToFetch.map(yr => getDoc(doc(this.db, 'masterCalendar', `year_${yr}`))));
        const remoteAssembled = assembleMasterCalendarFromShards(metaData, yearSnaps.filter(s => s.exists()).map(s => s.data()));
        this.state.masterCalendar = mergeMasterCalendarsGranular(remoteAssembled, this.state.masterCalendar);
      } else {
        const legacyMainDoc = await getDoc(doc(this.db, 'masterCalendar', 'main'));
        if (legacyMainDoc.exists()) {
          this.state.masterCalendar = mergeMasterCalendarsGranular(legacyMainDoc.data(), this.state.masterCalendar);
        }
        await this._syncMasterCalendarToFirestore({ years: null, syncMeta: true });
      }

      if (!calendarOnlyUser && annualDoc) {
        if (annualDoc.exists() && annualDoc.data()?.plans) {
          this.state.annualPlans = mergeAnnualPlansGranular(annualDoc.data().plans, this.state.annualPlans);
        } else {
          await this._syncAnnualPlansToFirestore();
        }
      }

      if (!teachersSnap.empty) {
        const tMap = new Map((this.state.teachers || []).map(t => [t.id, t]));
        teachersSnap.docs.forEach(d => {
          const rt = d.data();
          const lt = tMap.get(rt.id);
          if (!lt || (rt.updatedAt || '') >= (lt.updatedAt || '')) tMap.set(rt.id, rt);
        });
        this.state.teachers = [...tMap.values()];
      } else if (!calendarOnlyUser) {
        await this._syncTeachersToFirestore();
      }

      if (settingsDoc.exists()) {
        const rs = settingsDoc.data();
        if ((rs.updatedAt || '') > (this.state.settings?.updatedAt || '')) {
          this.state.settings = rs;
        }
      }

      if (calendarOnlyUser) {
        this._persistGlobalsToIdb(false);
        return;
      }

      // 2) Lazy-load KUN kataloget + det ene aktive semester
      let catalog = catDoc?.exists() ? (catDoc.data().semesters || {}) : {};
      if (Object.keys(catalog).length === 0) {
        const semSnap = await getDocs(collection(this.db, 'semesters'));
        if (semSnap.empty) {
          // Første opstart på tom Firestore-database: Seed F2027 og lås /appConfig/bootstrap!
          const f27 = this.state.semesters.F2027;
          await this._saveWholeSemesterToFirestore(f27);
          this._semesterCatalog[f27.id] = buildSemesterCatalogEntry(f27);
          await setDoc(doc(this.db, 'appConfig', 'semesterCatalog'), { semesters: this._semesterCatalog });
          await setDoc(doc(this.db, 'appConfig', 'bootstrap'), {
            lockedAt: new Date().toISOString(),
            initializedBy: this.auth?.currentUser?.email || 'admin@vih.dk'
          });
          return;
        }
        for (const sDoc of semSnap.docs) {
          catalog[sDoc.id] = buildSemesterCatalogEntry(sDoc.data());
        }
        await setDoc(doc(this.db, 'appConfig', 'semesterCatalog'), { semesters: catalog }, { merge: true });
      }

      this._semesterCatalog = { ...this._semesterCatalog, ...catalog };
      for (const [sId, entry] of Object.entries(this._semesterCatalog)) {
        if (!this.state.semesters[sId]) {
          this.state.semesters[sId] = buildStubFromCatalogEntry(entry);
        }
      }

      if (!this._semesterCatalog[this.currentSemesterId]) {
        this.currentSemesterId = this._semesterCatalog.F2027 ? 'F2027' : Object.keys(this._semesterCatalog)[0];
      }

      const fbActive = await this._fetchSingleSemesterFromFirestore(this.currentSemesterId);
      if (fbActive) {
        const curLocal = this.state.semesters[this.currentSemesterId];
        const mergedActive = (curLocal && !curLocal._isStub)
          ? this._mergeFullSemesters(fbActive, curLocal)
          : fbActive;
        this.state.semesters[this.currentSemesterId] = mergedActive;
        this._persistSemesterToIdb(mergedActive, false);
      }
      this._persistGlobalsToIdb(false);
    } catch (err) {
      console.error('Fejl ved indlæsning fra Firestore:', err);
    }
  }

  async _syncOfferingGranularToFirestore(semId, localOff) {
    if (this.mode !== 'firebase' || !this.db || !localOff) return;
    const offId = localOff.id;
    return this._enqueueFirestoreWrite(`off::${semId}::${offId}`, async () => {
      const { doc, runTransaction } = this._fb;
      const offRef = doc(this.db, 'semesters', semId, 'offerings', offId);
      let finalMerged = null;

      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(offRef);
        const latestLocal = this.state.semesters?.[semId]?.offerings?.find(o => o.id === offId) || localOff;
        finalMerged = snap.exists() ? mergeCourseGranular(snap.data(), latestLocal) : structuredCloneSafe(latestLocal);
        const { revisions, _revsLoadedFromCloud, ...cleanDoc } = finalMerged;
        tx.set(offRef, cleanDoc);
      });

      if (finalMerged) {
        const sem = this.state.semesters?.[semId];
        const idx = sem?.offerings?.findIndex(o => o.id === offId) ?? -1;
        if (idx !== -1) {
          finalMerged.revisions = sem.offerings[idx].revisions || finalMerged.revisions || [];
          sem.offerings[idx] = finalMerged;
        }
      }
    });
  }

  async _syncSingleRevisionToFirestore(semId, offeringId, revObj) {
    if (this.mode !== 'firebase' || !this.db || !revObj?.id) return;
    try {
      const { doc, setDoc } = this._fb;
      const revRef = doc(this.db, 'semesters', semId, 'offerings', offeringId, 'revisions', revObj.id);
      await setDoc(revRef, revObj);
    } catch (err) {
      console.warn('Kunne ikke gemme revision i Firestore:', err);
    }
  }

  async _syncSingleSpecialWeekToFirestore(semId, swObj) {
    if (this.mode !== 'firebase' || !this.db || !swObj?.id) return;
    return this._enqueueFirestoreWrite(`sw::${semId}::${swObj.id}`, async () => {
      const { doc, setDoc } = this._fb;
      await setDoc(doc(this.db, 'semesters', semId, 'specialWeeks', swObj.id), structuredCloneSafe(swObj));
    });
  }

  async _deleteSpecialWeekFromFirestore(semId, swId) {
    if (this.mode !== 'firebase' || !this.db || !swId) return;
    return this._enqueueFirestoreWrite(`sw::${semId}::${swId}`, async () => {
      const { doc, deleteDoc } = this._fb;
      await deleteDoc(doc(this.db, 'semesters', semId, 'specialWeeks', swId)).catch(() => {});
    });
  }

  async _syncSingleChecklistItemToFirestore(semId, chkObj) {
    if (this.mode !== 'firebase' || !this.db || !chkObj?.id) return;
    return this._enqueueFirestoreWrite(`chk::${semId}::${chkObj.id}`, async () => {
      const { doc, setDoc } = this._fb;
      await setDoc(doc(this.db, 'semesters', semId, 'checklist', chkObj.id), structuredCloneSafe(chkObj));
    });
  }

  async ensureOfferingRevisionsLoaded(offeringId) {
    const sem = this.getSemester();
    const offering = sem?.offerings?.find(o => o.id === offeringId);
    if (!offering) return [];
    if (this.mode !== 'firebase' || !this.db || this.authStatus !== 'ready' || offering._revsLoadedFromCloud) {
      return offering.revisions || [];
    }
    try {
      const { collection, getDocs } = this._fb;
      const snap = await getDocs(collection(this.db, 'semesters', sem.id, 'offerings', offeringId, 'revisions'));
      if (!snap.empty) {
        const cloudRevs = snap.docs.map(d => d.data());
        const merged = mergeCourseGranular({ ...offering, revisions: cloudRevs }, offering);
        offering.revisions = pruneCourseRevisions(merged.revisions || []);
        this._persistSemesterToIdb(sem, false);
      }
      offering._revsLoadedFromCloud = true;
    } catch (err) {
      console.warn('Kunne ikke hente sky-revisioner:', err);
    }
    return offering.revisions || [];
  }

  async _syncSemesterMetaGranularToFirestore(localSem) {
    if (this.mode !== 'firebase' || !this.db || !localSem || localSem._isStub) return;
    const semId = localSem.id;
    return this._enqueueFirestoreWrite(`sem::${semId}`, async () => {
      const { doc, runTransaction, setDoc } = this._fb;
      const semRef = doc(this.db, 'semesters', semId);
      let finalMeta = null;

      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(semRef);
        const latestLocal = this.state.semesters?.[semId] || localSem;
        const { offerings: _lo, _isStub, ...localMetaOnly } = latestLocal;
        const existingRemote = snap.exists() ? snap.data() : null;
        finalMeta = existingRemote
          ? mergeSemesterMetaGranular(existingRemote, localMetaOnly)
          : structuredCloneSafe(localMetaOnly);

        // Når en Ikke-Admin lærer gemmer uge-tilpasninger, bevares låste Admin-felter altid uændrede jf. firestore.rules!
        if (existingRemote && !this.isAdmin()) {
          finalMeta.schoolDocs = existingRemote.schoolDocs;
          finalMeta.baseSchedule = existingRemote.baseSchedule;
          finalMeta.approver = existingRemote.approver;
          finalMeta.approvalDates = existingRemote.approvalDates;
        }

        // Udskil offerings, specialWeeks, checklist og tunge snapshot-blobs fra selve semester-topdokumentet (~20 KB i alt!)
        delete finalMeta.offerings;
        delete finalMeta._isStub;
        if (existingRemote?.subcollectionsV32 || localMetaOnly.subcollectionsV32) {
          delete finalMeta.specialWeeks;
          delete finalMeta.checklist;
          finalMeta.subcollectionsV32 = true;
        }
        if (Array.isArray(finalMeta.snapshots)) {
          finalMeta.snapshots = finalMeta.snapshots.map(({ frozenData, ...slim }) => slim);
        }
        tx.set(semRef, finalMeta);
      });

      if (finalMeta) {
        const cur = this.state.semesters?.[semId];
        if (cur && !cur._isStub) {
          this.state.semesters[semId] = {
            ...finalMeta,
            specialWeeks: cur.specialWeeks,
            checklist: cur.checklist,
            offerings: cur.offerings,
            _isStub: false
          };
        }
        this._semesterCatalog[semId] = buildSemesterCatalogEntry(cur || finalMeta);
        await setDoc(doc(this.db, 'appConfig', 'semesterCatalog'), {
          semesters: { [semId]: this._semesterCatalog[semId] }
        }, { merge: true }).catch(() => {});
      }
    });
  }

  /**
   * Års-opdelt synkronisering af Årskalenderen (`/masterCalendar/meta` + `/masterCalendar/year_2026`, `year_2027`...).
   * Intet enkelt dokument vokser over ~290 KB — uanset hvor mange årtier systemet kører!
   */
  async _syncMasterCalendarToFirestore({ years = null, syncMeta = true } = {}) {
    if (this.mode !== 'firebase' || !this.db || !this.state.masterCalendar) return;
    const split = splitMasterCalendarByYear(this.state.masterCalendar);
    const targetYears = Array.isArray(years) && years.length > 0 ? years : Object.keys(split.years);

    if (syncMeta) {
      await this._enqueueFirestoreWrite('global::masterCalMeta', async () => {
        const { doc, runTransaction } = this._fb;
        const metaRef = doc(this.db, 'masterCalendar', 'meta');
        let mergedMeta = null;
        await runTransaction(this.db, async (tx) => {
          const snap = await tx.get(metaRef);
          const curSplit = splitMasterCalendarByYear(this.state.masterCalendar);
          mergedMeta = snap.exists()
            ? mergeMasterCalendarMetaGranular(snap.data(), curSplit.meta)
            : curSplit.meta;
          tx.set(metaRef, mergedMeta);
        });
        if (mergedMeta) {
          this.state.masterCalendar.holidays = mergedMeta.holidays;
          this.state.masterCalendar.proposals = mergedMeta.proposals;
          this.state.masterCalendar.deletedIds = mergedMeta.deletedIds;
        }
      });
    }

    for (const yr of targetYears) {
      if (!/^\d{4}$/.test(yr)) continue;
      await this._enqueueFirestoreWrite(`global::masterCalYear::${yr}`, async () => {
        const { doc, runTransaction } = this._fb;
        const yrRef = doc(this.db, 'masterCalendar', `year_${yr}`);
        let mergedDays = null;
        await runTransaction(this.db, async (tx) => {
          const snap = await tx.get(yrRef);
          const curSplit = splitMasterCalendarByYear(this.state.masterCalendar);
          const localYrDays = curSplit.years[yr] || {};
          const remoteYrDays = snap.exists() ? (snap.data().days || {}) : {};
          mergedDays = mergeCalendarYearDaysGranular(remoteYrDays, localYrDays);
          tx.set(yrRef, { year: yr, days: mergedDays, updatedAt: new Date().toISOString() });
        });
        if (mergedDays) {
          const otherDays = {};
          for (const [iso, entry] of Object.entries(this.state.masterCalendar.days || {})) {
            if (!iso.startsWith(`${yr}-`)) otherDays[iso] = entry;
          }
          this.state.masterCalendar.days = { ...otherDays, ...mergedDays };
        }
      });
    }
  }

  async _syncAnnualPlansToFirestore() {
    if (this.mode !== 'firebase' || !this.db || !this.state.annualPlans || !this.isAdmin()) return;
    return this._enqueueFirestoreWrite('global::annualPlans', async () => {
      const { doc, runTransaction } = this._fb;
      const ref = doc(this.db, 'masterCalendar', 'annualPlans');
      let mergedPlans = null;
      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(ref);
        const remotePlans = (snap.exists() && snap.data()?.plans) ? snap.data().plans : {};
        mergedPlans = mergeAnnualPlansGranular(remotePlans, this.state.annualPlans);
        tx.set(ref, { plans: mergedPlans, updatedAt: new Date().toISOString() });
      });
      if (mergedPlans) this.state.annualPlans = mergedPlans;
    });
  }

  async _syncTeachersToFirestore(singleEmail = null) {
    if (this.mode !== 'firebase' || !this.db) return;
    const { doc, setDoc } = this._fb;
    const list = singleEmail
      ? this.state.teachers.filter(t => t.id === singleEmail)
      : this.state.teachers;
    for (const t of list) {
      await setDoc(doc(this.db, 'teachers', t.id), t).catch(console.error);
    }
  }

  async _syncSettingsToFirestore() {
    if (this.mode !== 'firebase' || !this.db || !this.state.settings || !this.isAdmin()) return;
    const { doc, setDoc } = this._fb;
    await setDoc(doc(this.db, 'appConfig', 'settings'), this.state.settings).catch(console.error);
  }

  async _saveWholeSemesterToFirestore(sem) {
    if (this.mode !== 'firebase' || !this.db || !sem || sem._isStub) return;
    sem.subcollectionsV32 = true;
    await this._syncSemesterMetaGranularToFirestore(sem);

    const { doc, writeBatch } = this._fb;
    // 1) Skriv offerings i batches
    const offerings = sem.offerings || [];
    for (let i = 0; i < offerings.length; i += 20) {
      const batch = writeBatch(this.db);
      for (const off of offerings.slice(i, i + 20)) {
        const { revisions, _revsLoadedFromCloud, ...cleanDoc } = off;
        batch.set(doc(this.db, 'semesters', sem.id, 'offerings', off.id), cleanDoc);
      }
      await batch.commit();
    }

    // 2) Skriv specialWeeks til egen subcollection
    const swList = sem.specialWeeks || [];
    for (let i = 0; i < swList.length; i += 25) {
      const batch = writeBatch(this.db);
      for (const sw of swList.slice(i, i + 25)) {
        batch.set(doc(this.db, 'semesters', sem.id, 'specialWeeks', sw.id), structuredCloneSafe(sw));
      }
      await batch.commit();
    }

    // 3) Skriv checklist til egen subcollection
    const chkList = sem.checklist || [];
    for (let i = 0; i < chkList.length; i += 40) {
      const batch = writeBatch(this.db);
      for (const chk of chkList.slice(i, i + 40)) {
        batch.set(doc(this.db, 'semesters', sem.id, 'checklist', chk.id), structuredCloneSafe(chk));
      }
      await batch.commit();
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _notifyImmediate(source = 'local') {
    if (this._notifyFrame) {
      cancelAnimationFrame(this._notifyFrame);
      this._notifyFrame = null;
    }
    const meta = { source };
    for (const fn of this.listeners) fn(this.state, meta);
  }

  _notify(source = 'local') {
    // Hvis et lokalt bruger-notify og et remote-notify falder i samme frame, har 'local' forrang
    if (source === 'local') {
      this._pendingNotifySource = 'local';
    } else if (!this._notifyFrame) {
      this._pendingNotifySource = 'remote';
    }

    if (typeof requestAnimationFrame === 'undefined') {
      this._notifyImmediate(this._pendingNotifySource);
      return;
    }
    if (this._notifyFrame) return;
    this._notifyFrame = requestAnimationFrame(() => {
      const effSource = this._pendingNotifySource || 'local';
      this._notifyFrame = null;
      this._pendingNotifySource = 'local';
      for (const fn of this.listeners) fn(this.state, { source: effSource });
    });
  }

  _persistGlobalsToIdb(broadcast = true) {
    if (!this.state) return;
    idbStorage.schedulePut(
      'globals',
      'globals',
      () => ({
        id: 'app_globals',
        schemaVersion: SCHEMA_VERSION,
        settings: this.state.settings,
        teachers: this.state.teachers,
        masterCalendar: this.state.masterCalendar,
        annualPlans: this.state.annualPlans,
        semesterCatalog: this._semesterCatalog
      }),
      broadcast ? { scope: 'globals' } : null,
      140
    );
  }

  _persistSemesterToIdb(sem, broadcast = true) {
    if (!sem || sem._isStub) return;
    this._semesterCatalog[sem.id] = buildSemesterCatalogEntry(sem);
    idbStorage.schedulePut(
      `sem::${sem.id}`,
      'semesters',
      () => {
        const latest = this.state.semesters?.[sem.id] || sem;
        if (!latest || latest._isStub) return null;
        return latest;
      },
      broadcast ? { scope: 'semester', semId: sem.id } : null,
      180
    );
    archiveService.indexSemester(sem);
    this._persistArchiveIndexToIdb();
    // Opdatér også kataloget i globals stille
    this._persistGlobalsToIdb(false);
  }

  _persistLocal(syncTarget = { kind: 'semester_meta' }) {
    const kind = syncTarget.kind || 'semester_meta';
    const isGlobalKind = ['master_calendar', 'annual_plans', 'teacher', 'settings'].includes(kind);

    if (isGlobalKind) {
      this._persistGlobalsToIdb(true);
    } else {
      const targetSemId = syncTarget.semId || this.currentSemesterId;
      const sem = this.state.semesters?.[targetSemId];
      if (sem && !sem._isStub) {
        this._persistSemesterToIdb(sem, true);
      }
    }

    if (!syncEngine.isOnline) {
      this._recordOfflineOpIfNeeded(kind, syncTarget.entityId || '', syncTarget.subId || '');
      return;
    }

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      const sem = this.getSemester();
      if (kind === 'annual_plans') {
        this._syncAnnualPlansToFirestore().catch(console.error);
      } else if (kind === 'master_calendar') {
        const yrs = syncTarget.years || (/^\d{4}/.test(syncTarget.entityId || '') ? [String(syncTarget.entityId).slice(0, 4)] : null);
        const syncMeta = Boolean(syncTarget.syncMeta || !yrs);
        this._syncMasterCalendarToFirestore({ years: yrs, syncMeta }).catch(console.error);
      } else if (kind === 'teacher') {
        this._syncTeachersToFirestore(syncTarget.entityId || null).catch(console.error);
      } else if (kind === 'settings') {
        this._syncSettingsToFirestore().catch(console.error);
      } else if (kind === 'course' && syncTarget.entityId) {
        const off = sem?.offerings?.find(o => o.id === syncTarget.entityId);
        if (off) this._syncOfferingGranularToFirestore(sem.id, off).catch(console.error);
      } else if (kind === 'special_week' && syncTarget.entityId && sem && !sem._isStub) {
        const sw = (sem.specialWeeks || []).find(s => s.id === syncTarget.entityId);
        if (sw) this._syncSingleSpecialWeekToFirestore(sem.id, sw).catch(console.error);
        else this._deleteSpecialWeekFromFirestore(sem.id, syncTarget.entityId).catch(console.error);
        if (syncTarget.alsoSyncSemMeta) this._syncSemesterMetaGranularToFirestore(sem).catch(console.error);
      } else if (kind === 'checklist' && syncTarget.entityId && sem && !sem._isStub) {
        const chk = (sem.checklist || []).find(c => c.id === syncTarget.entityId);
        if (chk) this._syncSingleChecklistItemToFirestore(sem.id, chk).catch(console.error);
      } else if (sem && !sem._isStub) {
        this._syncSemesterMetaGranularToFirestore(sem).catch(console.error);
      }
    }
  }

  getSemester() { return this.state.semesters[this.currentSemesterId]; }
  getAllSemesters() { return Object.values(this.state.semesters); }

  async setCurrentSemester(semId) {
    if (!this.state?.semesters?.[semId] && !this._semesterCatalog?.[semId]) return;
    this.currentSemesterId = semId;
    idbStorage.savePrefs({ currentSemesterId: semId });
    await this.ensureSemesterLoaded(semId);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && !this.isCalendarOnlyUser()) {
      this._attachSemesterFirestoreListeners(semId);
    }
    this._notify('local');
  }

  _getUserMeta() {
    const u = this.currentUser;
    return {
      email: u?.id || 'ukendt@vih.dk',
      name: u?.name || u?.id || 'Ukendt bruger',
      initials: u?.initials || '??'
    };
  }

  setDemoUser(email) {
    const t = this.state.teachers.find(x => x.id === email);
    if (t) {
      this.currentUser = t;
      idbStorage.savePrefs({ demoUserEmail: email });
      this._notify('local');
    }
  }

  async saveBaseSchedule(newSchedule) {
    const sem = this.getSemester();
    sem.baseSchedule = newSchedule;
    sem.baseScheduleUpdatedAt = new Date().toISOString();
    const derived = deriveSlotsFromBaseSchedule(newSchedule);
    for (const k of Object.keys(derived)) {
      if (derived[k].length > 0) sem.scheduleSlots[k] = derived[k];
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async saveOfferingWithHistory(offeringId, updates, changeNote = 'Opdateret fagbeskrivelse', { pinSnapshot = false } = {}) {
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex(o => o.id === offeringId);
    if (idx === -1) return;

    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const touchesProse = Boolean(updates && ('purpose' in updates || 'ubakExamples' in updates || 'practiceStory' in updates));
    const touchesLessons = Boolean(updates && 'lessons' in updates && JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || []));

    let baseRevs = maybePrependDailyBackup(current, [...(current.revisions || [])], now, uMeta);
    let nextRevisions = baseRevs;

    const alreadyIdentical = !pinSnapshot && baseRevs.length > 0 && snapshotsAreEqual(current, baseRevs[0].snapshot, touchesProse);
    if (!alreadyIdentical) {
      const revision = {
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: pinSnapshot ? 'checkpoint' : 'auto',
        pinned: Boolean(pinSnapshot),
        timestamp: now,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: changeNote,
        snapshot: makeCourseSnapshot(current, touchesProse || pinSnapshot)
      };
      nextRevisions = pruneCourseRevisions([revision, ...baseRevs]);
      if (this.mode === 'firebase' && (pinSnapshot || baseRevs[0]?.kind === 'daily')) {
        this._syncSingleRevisionToFirestore(sem.id, offeringId, revision);
        if (baseRevs[0]?.kind === 'daily') this._syncSingleRevisionToFirestore(sem.id, offeringId, baseRevs[0]);
      }
    }

    const lessonAudit = touchesLessons ? {
      lessonsUpdatedAt: now,
      lessonsUpdatedBy: uMeta.email,
      lessonsUpdatedByName: uMeta.name,
      lessonsUpdatedByInitials: uMeta.initials,
      lessonsLastAction: changeNote
    } : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'ubakExamples', 'practiceStory', 'internalNotes']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = now;
    }
    if (updates && ('title' in updates || 'teachers' in updates || 'ubakPct' in updates || 'plannedHours' in updates || 'language' in updates || 'archived' in updates)) {
      nextFieldTimes.meta = now;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map(l => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map(l => prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: now } : l)
      };
    }

    const updated = {
      ...current,
      ...stampedUpdates,
      ...lessonAudit,
      fieldTimestamps: nextFieldTimes,
      updatedAt: now,
      updatedBy: uMeta.email,
      updatedByName: uMeta.name,
      updatedByInitials: uMeta.initials,
      revisions: nextRevisions
    };
    sem.offerings[idx] = updated;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  /**
   * 2-vejs live-opdatering fra ugeskemaet (både 1-til-1 Fællesfag og 1-til-Mange Holdblokke som DGL / Idræt 1)!
   */
  async upsertLinkedLessonFromSchedule(offeringId, { lessonId, isoDate, timeStr, title, content, status, songs }, silent = false) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !isoDate) return;

    const lessons = [...(offering.lessons || [])];
    let idx = lessonId ? lessons.findIndex(l => l.id === lessonId) : -1;
    if (idx === -1) {
      idx = lessons.findIndex(l => !l.archived && !l.benched && l.date === isoDate);
    }

    if (idx !== -1) {
      lessons[idx] = {
        ...lessons[idx],
        date: isoDate,
        time: timeStr || lessons[idx].time,
        title: title ?? lessons[idx].title,
        content: content !== undefined ? content : lessons[idx].content,
        status: status || lessons[idx].status || 'ide',
        songs: songs !== undefined ? songs : (lessons[idx].songs || '')
      };
    } else {
      const defTeacher = (offering.teachers && offering.teachers[0]) || '';
      lessons.push({
        id: `les-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: isoDate,
        time: timeStr || '08:45-10:15',
        teacher: defTeacher,
        teachers: defTeacher ? [defTeacher] : [],
        status: status || 'ide',
        title: title || '',
        content: content || '',
        songs: songs || '',
        cancelled: false,
        cancelReason: '',
        ubakPct: Number(offering.ubakPct || 100),
        archived: false
      });
    }

    await this.autoSaveOffering(offering.id, { lessons }, `Opdateret fra ugeskema (${isoDate})`, silent);
  }

  syncLinkedLessonOnBlockMove(weekNum, oldBlock, newBlock) {
    if (!oldBlock || !newBlock) return;
    if (oldBlock.day === newBlock.day && oldBlock.start === newBlock.start && oldBlock.end === newBlock.end) return;

    const sem = this.getSemester();
    const link = resolveScheduleBlockLink(sem, weekNum, oldBlock);
    if (!link || link.kind !== 'single' || !link.lesson) return;

    const datesMap = getWeekDatesMap(sem, weekNum);
    const newIso = datesMap[newBlock.day];
    if (!newIso) return;

    const offering = link.offering;
    const lessons = (offering.lessons || []).map(l =>
      l.id === link.lesson.id
        ? { ...l, date: newIso, time: `${newBlock.start}-${newBlock.end}` }
        : l
    );
    this.autoSaveOffering(offering.id, { lessons }, `Flyttede skemabrik i uge ${weekNum} til ${newIso}`, true);
  }

  async createOffering(newOffering) {
    const sem = this.getSemester();
    const now = new Date().toISOString();
    const userEmail = this.currentUser?.id || 'ukendt@vih.dk';
    const item = {
      id: `${sem.id.toLowerCase()}-${Date.now()}`,
      lessons: [], archived: false, updatedAt: now, updatedBy: userEmail,
      revisions: [{ id: `rev-${Date.now()}`, timestamp: now, user: userEmail, note: 'Oprettet nyt fag', snapshot: { ...newOffering, lessons: [] } }],
      ...newOffering
    };
    sem.offerings.push(item);
    this._persistLocal({ kind: 'course', entityId: item.id });
    this._markSaved();
    this._notify();
    return item;
  }

  /**
   * Gemmer et låst, navngivet gendannelsespunkt af fagets NUVÆRENDE tilstand (slettes aldrig af auto-gem!).
   */
  async createOfferingCheckpoint(offeringId, label = '') {
    const sem = this.getSemester();
    const offering = sem.offerings.find(o => o.id === offeringId);
    if (!offering) return null;

    const existingRevs = offering.revisions || [];
    const latestPinned = existingRevs.find(r => r.pinned);
    if (latestPinned && snapshotsAreEqual(offering, latestPinned.snapshot, true)) {
      return { unchanged: true, existing: latestPinned };
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const cleanLabel = (label || '').trim() || `Manuelt gemt version (${new Date().toLocaleDateString('da-DK')})`;

    if (existingRevs.length > 0 && !existingRevs[0].pinned && snapshotsAreEqual(offering, existingRevs[0].snapshot, false)) {
      existingRevs[0] = {
        ...existingRevs[0],
        kind: 'checkpoint',
        pinned: true,
        timestamp: now,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: `📌 ${cleanLabel}`,
        snapshot: makeCourseSnapshot(offering, true)
      };
      offering.revisions = pruneCourseRevisions(existingRevs);
      this._syncSingleRevisionToFirestore(sem.id, offeringId, existingRevs[0]);
      this._persistLocal({ kind: 'course', entityId: offeringId });
      this._markSaved();
      this._notify('local');
      return { unchanged: false, rev: existingRevs[0] };
    }

    const rev = {
      id: `rev-pin-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      kind: 'checkpoint',
      pinned: true,
      timestamp: now,
      user: uMeta.email,
      userName: uMeta.name,
      userInitials: uMeta.initials,
      note: `📌 ${cleanLabel}`,
      snapshot: makeCourseSnapshot(offering, true)
    };

    offering.revisions = pruneCourseRevisions([rev, ...existingRevs]);
    this._syncSingleRevisionToFirestore(sem.id, offeringId, rev);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify('local');
    return { unchanged: false, rev };
  }

  async toggleOfferingRevisionPin(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find(o => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find(r => r.id === revisionId);
    if (!rev) return;
    rev.pinned = !rev.pinned;
    rev.updatedAt = new Date().toISOString();
    offering.revisions = pruneCourseRevisions(offering.revisions);
    this._syncSingleRevisionToFirestore(sem.id, offeringId, rev);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify('local');
  }

  async deleteOfferingRevision(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find(o => o.id === offeringId);
    if (!offering) return;
    const nowIso = new Date().toISOString();
    stampTombstone(offering, revisionId, nowIso);
    offering.revisions = (offering.revisions || []).filter(r => r.id !== revisionId);
    if (this.mode === 'firebase' && this.db && this._fb?.deleteDoc) {
      const { doc, deleteDoc } = this._fb;
      deleteDoc(doc(this.db, 'semesters', sem.id, 'offerings', offeringId, 'revisions', revisionId)).catch(() => {});
    }
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify('local');
  }

  async restoreOfferingRevision(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find(o => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find(r => r.id === revisionId);
    if (!rev || !rev.snapshot) return;
    // Gendan både lektioner og (hvis gemt i snapshottet) fagtekster; udeladte slanke tekstfelter bevarer nuværende tekst
    const restoredPayload = {
      ...rev.snapshot,
      purpose: rev.snapshot.purpose !== undefined ? rev.snapshot.purpose : offering.purpose,
      ubakExamples: rev.snapshot.ubakExamples !== undefined ? rev.snapshot.ubakExamples : offering.ubakExamples,
      practiceStory: rev.snapshot.practiceStory !== undefined ? rev.snapshot.practiceStory : offering.practiceStory
    };
    await this.saveOfferingWithHistory(offeringId, restoredPayload, `↺ Før gendannelse af version fra ${new Date(rev.timestamp).toLocaleString('da-DK')}`);
  }

  async setOfferingArchived(offeringId, archived) {
    await this.saveOfferingWithHistory(offeringId, { archived }, archived ? 'Arkiveret fag (soft delete)' : 'Gendannet arkiveret fag');
  }

  async deleteOffering(offeringId) {
    const sem = this.getSemester();
    const idx = (sem.offerings || []).findIndex(o => o.id === offeringId);
    if (idx === -1) return false;
    sem.offerings.splice(idx, 1);
    this._persistLocal({ kind: 'semester_meta', entityId: sem.id });
    this._markSaved();
    this._notify();
    return true;
  }

  async upsertLessons(offeringId, lessonsArray, note = 'Opdateret lektionsplan', options = {}) {
    await this.saveOfferingWithHistory(offeringId, { lessons: lessonsArray }, note, options);
  }

  async updateWeek(weekNum, updates, silent = false) {
    const sem = this.getSemester();
    const w = sem.weeks.find(x => x.week === weekNum);
    if (!w) return;
    Object.assign(w, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal({ kind: 'week', entityId: String(weekNum) });
    this._markSaved();
    if (!silent) this._notify();
  }

  async setWeekOffDay(weekNum, dayKey, entryOrLabel) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find(x => x.week === Number(weekNum));
    if (!w) return;
    if (!w.offDays) w.offDays = {};
    const nowIso = new Date().toISOString();
    w.updatedAt = nowIso;
    if (!entryOrLabel) {
      w.offDays[dayKey] = { _cleared: true, updatedAt: nowIso };
    } else if (typeof entryOrLabel === 'object') {
      const cleanLbl = String(entryOrLabel.label || '').trim();
      if (cleanLbl) {
        w.offDays[dayKey] = {
          mode: entryOrLabel.mode === 'alt_program' ? 'alt_program' : 'off_day',
          label: cleanLbl,
          updatedAt: nowIso
        };
      } else {
        w.offDays[dayKey] = { _cleared: true, updatedAt: nowIso };
      }
    } else {
      const clean = String(entryOrLabel).trim();
      if (clean) w.offDays[dayKey] = { mode: 'off_day', label: clean, updatedAt: nowIso };
      else w.offDays[dayKey] = { _cleared: true, updatedAt: nowIso };
    }
    const tpl = this.getTemplateForWeek(sem, w);
    const stats = calcScheduleStats(w.overrideSchedule || tpl.schedule || [], w.overrideSchedule ? tpl.schedule : null, sem, w);
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(0, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async toggleWeekHolidayTeaching(weekNum, dayKey) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find(x => x.week === Number(weekNum));
    if (!w) return;
    if (!w.activeHolidayDays) w.activeHolidayDays = {};
    w.updatedAt = new Date().toISOString();
    if (w.activeHolidayDays[dayKey]) delete w.activeHolidayDays[dayKey];
    else w.activeHolidayDays[dayKey] = true;
    const tpl = this.getTemplateForWeek(sem, w);
    const stats = calcScheduleStats(w.overrideSchedule || tpl.schedule || [], w.overrideSchedule ? tpl.schedule : null, sem, w);
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(0, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  _recalcAllNormalWeeksStats(sem) {
    for (const w of (sem.weeks || [])) {
      if (w.kind === 'normal') {
        const tpl = this.getTemplateForWeek(sem, w);
        const stats = calcScheduleStats(w.overrideSchedule || tpl.schedule || [], w.overrideSchedule ? tpl.schedule : null, sem, w);
        w.teachingHours = stats.hours;
        w.ubakHours = stats.ubakHours;
        w.teachingDays = Math.max(0, stats.daysCount);
      }
    }
  }

  async addSemesterHoliday(isoDate, name) {
    const sem = this.getSemester();
    if (!isoDate || !name?.trim()) return;
    if (!Array.isArray(sem.holidays)) sem.holidays = [];
    const existing = sem.holidays.findIndex(h => h.date === isoDate);
    if (existing !== -1) sem.holidays[existing].name = name.trim();
    else sem.holidays.push({ date: isoDate, name: name.trim() });
    sem.holidays.sort((a, b) => a.date.localeCompare(b.date));
    sem.holidaysUpdatedAt = new Date().toISOString();
    this._recalcAllNormalWeeksStats(sem);
    this._persistLocal({ kind: 'holidays' });
    this._markSaved();
    this._notify();
  }

  async deleteSemesterHoliday(isoDate) {
    const sem = this.getSemester();
    if (!Array.isArray(sem.holidays)) return;
    sem.holidays = sem.holidays.filter(h => h.date !== isoDate);
    sem.holidaysUpdatedAt = new Date().toISOString();
    this._recalcAllNormalWeeksStats(sem);
    this._persistLocal({ kind: 'holidays' });
    this._markSaved();
    this._notify();
  }

  async setDayModeByIsoDate(isoDate, mode, label) {
    const sem = this.getSemester();
    const wk = getIsoWeekNumber(isoDate);
    if (!wk) return false;
    const parts = String(isoDate).split('-').map(Number);
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const keys = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'];
    const dayKey = keys[d.getUTCDay()];
    if (!dayKey || dayKey === 'lor' || dayKey === 'son') return false;
    if (!mode || mode === 'normal') {
      await this.setWeekOffDay(wk, dayKey, '');
    } else {
      await this.setWeekOffDay(wk, dayKey, { mode, label: label || (mode === 'alt_program' ? 'Alternativt program' : 'Undervisningsfri') });
    }
    return true;
  }

  _recalcWeekFromSpecialWeeks(sem, weekNum) {
    const wk = (sem.weeks || []).find(w => w.week === Number(weekNum));
    if (!wk) return;
    const sameWk = (sem.specialWeeks || []).filter(s => s.week === Number(weekNum) && s.category !== 'saerlig_dag');
    if (sameWk.length === 0) {
      wk.kind = 'normal';
      wk.overnightNights = 0;
      const tpl = this.getTemplateForWeek(sem, wk);
      const stats = calcScheduleStats(wk.overrideSchedule || tpl.schedule || [], wk.overrideSchedule ? tpl.schedule : null, sem, wk);
      if (stats.hours > 0) {
        wk.teachingHours = stats.hours;
        wk.ubakHours = stats.ubakHours;
        wk.teachingDays = Math.max(5, stats.daysCount);
      }
      return;
    }
    const hasRejse = sameWk.some(s => s.category === 'rejseuge');
    wk.kind = hasRejse ? 'rejseuge' : 'temauge';
    wk.overnightNights = Math.max(0, ...sameWk.filter(s => s.category !== 'hjemmespor').map(s => Number(s.overnightNights || 0)));

    const withSched = sameWk.filter(s => Array.isArray(s.schedule) && s.schedule.length > 0);
    if (withSched.length > 0) {
      const statsList = withSched.map(s => calcScheduleStats(s.schedule));
      const best = statsList.find(st => st.hours > 0) || statsList[0];
      if (best && best.hours > 0) {
        wk.teachingHours = best.hours;
        wk.ubakHours = best.ubakHours;
        wk.teachingDays = Math.max(1, best.daysCount);
      }
    }
  }

  async updateSpecialWeek(swId, updates, silent = false) {
    const sem = this.getSemester();
    const idx = (sem.specialWeeks || []).findIndex(s => s.id === swId);
    if (idx === -1) return;
    const prevWeekNum = sem.specialWeeks[idx].week;
    sem.specialWeeks[idx] = { ...sem.specialWeeks[idx], ...updates, updatedAt: new Date().toISOString() };
    sem.specialWeeks.sort((a, b) => a.week - b.week);

    const sw = sem.specialWeeks.find(s => s.id === swId);
    if (prevWeekNum !== sw.week) {
      // Opdatér automatisk alle relative touchpoints ("2-3 uger før"), når begivenhedens uge flyttes!
      const totalWks = (sem.weeks || []).length || 53;
      for (const c of (sem.checklist || [])) {
        if (!c.archived && c.sourceType === 'special' && c.sourceId === sw.id && c.timingMode === 'relative' && typeof c.relOffsetStart === 'number') {
          const calc = computeRelativeTouchpointWeeks(sw.week, c.relOffsetStart, c.relOffsetEnd ?? c.relOffsetStart, 1, totalWks);
          c.week = calc.week;
          c.weekEnd = calc.weekEnd;
        }
      }
      sem.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
      this._recalcWeekFromSpecialWeeks(sem, prevWeekNum);
    }
    this._recalcWeekFromSpecialWeeks(sem, sw.week);

    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: prevWeekNum !== sw.week });
    this._markSaved();
    if (!silent) this._notify();
  }

  async addSpecialWeek(newSw) {
    const sem = this.getSemester();
    if (!sem.specialWeeks) sem.specialWeeks = [];
    const created = {
      id: `sw-${Date.now()}`,
      category: 'temauge',
      startTime: '08:30',
      endTime: '15:30',
      links: [],
      schedule: [],
      dayCount: 5,
      overnightNights: 0,
      ...newSw,
      week: Number(newSw.week || 15)
    };
    sem.specialWeeks.push(created);
    sem.specialWeeks.sort((a, b) => a.week - b.week);
    this._recalcWeekFromSpecialWeeks(sem, created.week);
    this._persistLocal({ kind: 'special_week', entityId: created.id, alsoSyncSemMeta: true });
    this._markSaved();
    this._notify('local');
    return created;
  }

  async deleteSpecialWeek(swId) {
    const sem = this.getSemester();
    const target = (sem.specialWeeks || []).find(s => s.id === swId);
    if (!target) return;
    const wkNum = target.week;
    stampTombstone(sem, swId);
    sem.specialWeeks = (sem.specialWeeks || []).filter(s => s.id !== swId);
    this._recalcWeekFromSpecialWeeks(sem, wkNum);
    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: true });
    this._markSaved();
    this._notify('local');
  }

  async toggleChecklistItem(itemId) {
    const sem = this.getSemester();
    const item = sem.checklist.find(c => c.id === itemId);
    if (!item) return;
    item.done = !item.done;
    item.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'checklist', entityId: itemId });
    this._markSaved();
    this._notify();
  }

  async addChecklistItem(item) {
    const sem = this.getSemester();
    const wk = Number(item.week || 2);
    const wkEnd = Math.max(wk, Number(item.weekEnd || wk));
    const newChk = {
      id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      done: false,
      archived: false,
      linkedPlacement: null,
      updatedAt: new Date().toISOString(),
      ...item,
      week: wk,
      weekEnd: wkEnd
    };
    sem.checklist.push(newChk);
    sem.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
    this._persistLocal({ kind: 'checklist', entityId: newChk.id });
    this._markSaved();
    this._notify();
  }

  async updateChecklistItem(itemId, updates, silent = false) {
    const sem = this.getSemester();
    const item = (sem.checklist || []).find(c => c.id === itemId);
    if (!item) return;
    Object.assign(item, updates);
    if (typeof item.week === 'number') {
      item.weekEnd = Math.max(item.week, Number(item.weekEnd || item.week));
    }
    item.updatedAt = new Date().toISOString();
    sem.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
    this._persistLocal({ kind: 'checklist', entityId: itemId });
    this._markSaved();
    if (!silent) this._notify('local');
  }

  async deleteChecklistItem(itemId) {
    const sem = this.getSemester();
    const item = (sem.checklist || []).find(c => c.id === itemId);
    if (!item) return;
    item.archived = true;
    item.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'checklist', entityId: itemId });
    this._markSaved();
    this._notify();
  }

  async placeChecklistItemOnLesson(checklistId, offeringId, lessonId, placementRole = 'topic') {
    const sem = this.getSemester();
    const chk = (sem.checklist || []).find(c => c.id === checklistId);
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!chk || !offering) return null;

    const lesIdx = (offering.lessons || []).findIndex(l => l.id === lessonId);
    if (lesIdx === -1) return null;
    const les = offering.lessons[lesIdx];

    let sourceBadge = null;
    if (chk.sourceType === 'special' && chk.sourceId) {
      const sw = (sem.specialWeeks || []).find(s => s.id === chk.sourceId);
      if (sw) sourceBadge = { kind: 'special', id: sw.id, label: sw.title, week: sw.week, icon: sw.icon || '✈️' };
    } else if (chk.sourceType === 'course' && chk.sourceId && chk.sourceId !== offering.id) {
      const srcOff = (sem.offerings || []).find(o => o.id === chk.sourceId);
      if (srcOff) sourceBadge = { kind: 'course', id: srcOff.id, group: srcOff.group, label: srcOff.title };
    }

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const existingTitle = (les.title || '').trim();
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];

    if (placementRole === 'orientation') {
      if (!curAgenda.some(a => a.checklistItemId === chk.id || a.title === chk.title)) {
        curAgenda.push({
          id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: chk.title,
          checklistItemId: chk.id,
          ...(sourceBadge ? { source: sourceBadge } : {})
        });
      }
      offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda, updatedAt: nowIso };
    } else {
      const nextTitle = existingTitle && !existingTitle.includes(chk.title)
        ? `${existingTitle} + ${chk.title}`
        : chk.title;
      offering.lessons[lesIdx] = {
        ...les,
        title: nextTitle,
        checklistItemId: chk.id,
        ...(sourceBadge ? { leadUpSource: sourceBadge } : {}),
        updatedAt: nowIso
      };
    }

    offering.lessonsUpdatedAt = nowIso;
    offering.lessonsUpdatedBy = uMeta.email;
    offering.lessonsUpdatedByName = uMeta.name;
    offering.lessonsUpdatedByInitials = uMeta.initials;
    offering.lessonsLastAction = placementRole === 'orientation'
      ? `Tilføjede orienteringspunkt: ${chk.title}`
      : `Indsatte emne fra tjekliste: ${chk.title}`;
    offering.updatedAt = nowIso;
    offering.updatedBy = uMeta.email;
    offering.updatedByName = uMeta.name;
    offering.updatedByInitials = uMeta.initials;

    const wk = getIsoWeekNumber(les.date) || chk.week;
    chk.done = true;
    chk.updatedAt = nowIso;
    chk.linkedPlacement = {
      kind: 'lesson',
      role: placementRole,
      offeringId: offering.id,
      offeringTitle: offering.title,
      group: offering.group,
      lessonId: les.id,
      date: les.date,
      week: wk
    };

    this._persistLocal({ kind: 'course', entityId: offering.id });
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      this._syncSingleChecklistItemToFirestore(sem.id, chk).catch(console.error);
    }
    this._markSaved();
    this._notify();
    return { offering, lesson: offering.lessons[lesIdx], chk };
  }

  async addLessonAgendaItem(offeringId, lessonId, title) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !title?.trim()) return;
    const lesIdx = (offering.lessons || []).findIndex(l => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    curAgenda.push({ id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, title: title.trim(), checklistItemId: null });
    offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda, updatedAt: nowIso };
    await this.autoSaveOffering(offeringId, { lessons: offering.lessons }, `Tilføjede punkt på dagsorden: ${title.trim()}`, false);
  }

  async removeLessonAgendaItem(offeringId, lessonId, agendaItemId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering) return;
    const lesIdx = (offering.lessons || []).findIndex(l => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    const target = curAgenda.find(a => a.id === agendaItemId);
    if (target?.checklistItemId) {
      const chk = (sem.checklist || []).find(c => c.id === target.checklistItemId);
      if (chk) { chk.done = false; chk.linkedPlacement = null; chk.updatedAt = nowIso; }
    }
    offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda.filter(a => a.id !== agendaItemId), updatedAt: nowIso };
    await this.autoSaveOffering(offeringId, { lessons: offering.lessons }, 'Fjernede punkt fra dagsorden', false);
  }

  async addCourseTodo(offeringId, { title, date = '', owner = '' }) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !title?.trim()) return;
    const nowIso = new Date().toISOString();
    const todos = Array.isArray(offering.todos) ? [...offering.todos] : [];
    todos.push({
      id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title.trim(),
      date: date || '',
      owner: owner || this.currentUser?.id || '',
      done: false,
      updatedAt: nowIso
    });
    todos.sort((a, b) => Number(a.done) - Number(b.done) || (a.date || '9999').localeCompare(b.date || '9999'));
    offering.todos = todos;
    offering.updatedAt = nowIso;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async toggleCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map(t => t.id === todoId ? { ...t, done: !t.done, updatedAt: nowIso } : t);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async updateCourseTodo(offeringId, todoId, updates, silent = true) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map(t => t.id === todoId ? { ...t, ...updates, updatedAt: nowIso } : t);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    stampTombstone(offering, todoId);
    offering.todos = offering.todos.filter(t => t.id !== todoId);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async markOfferingReviewed(offeringId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find(o => o.id === offeringId);
    if (!offering) return;
    const nowIso = new Date().toISOString();
    const uMeta = this._getUserMeta();
    offering.lastReviewedAt = nowIso;
    offering.lastReviewedBy = uMeta.name;
    offering.updatedAt = nowIso;
    offering.updatedBy = uMeta.email;
    offering.updatedByName = uMeta.name;
    offering.updatedByInitials = uMeta.initials;
    if (!offering.fieldTimestamps) offering.fieldTimestamps = {};
    offering.fieldTimestamps.meta = nowIso;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async markChecklistPlacedOnSchedule(checklistId, weekNum, dayKey) {
    const sem = this.getSemester();
    const chk = (sem.checklist || []).find(c => c.id === checklistId);
    if (!chk) return;
    chk.done = true;
    chk.updatedAt = new Date().toISOString();
    chk.linkedPlacement = { kind: 'schedule', week: Number(weekNum), day: dayKey || '' };
    this._persistLocal({ kind: 'checklist', entityId: checklistId });
    this._markSaved();
    this._notify();
  }

  async unlinkChecklistPlacement(checklistId) {
    const sem = this.getSemester();
    const chk = (sem.checklist || []).find(c => c.id === checklistId);
    if (!chk) return;
    const nowIso = new Date().toISOString();
    const lp = chk.linkedPlacement;
    if (lp && lp.kind === 'lesson' && lp.offeringId && lp.lessonId) {
      const off = (sem.offerings || []).find(o => o.id === lp.offeringId);
      const lIdx = off ? (off.lessons || []).findIndex(l => l.id === lp.lessonId) : -1;
      if (off && lIdx !== -1) {
        const les = off.lessons[lIdx];
        off.lessons[lIdx] = {
          ...les,
          ...(les.checklistItemId === checklistId ? { checklistItemId: null, leadUpSource: null } : {}),
          ...(Array.isArray(les.agendaItems) ? { agendaItems: les.agendaItems.filter(a => a.checklistItemId !== checklistId) } : {}),
          updatedAt: nowIso
        };
      }
    }
    chk.done = false;
    chk.linkedPlacement = null;
    chk.updatedAt = nowIso;
    this._persistLocal({ kind: 'checklist', entityId: checklistId });
    this._markSaved();
    this._notify();
  }

  async updateLawChecklistNote(id, note) {
    const sem = this.getSemester();
    const item = (sem.lawChecklist || []).find(x => x.id === id);
    if (!item) return;
    item.note = note;
    item.updatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
  }

  async toggleLawChecklist(id) {
    const sem = this.getSemester();
    const item = sem.lawChecklist.find(x => x.id === id);
    if (!item) return;
    item.checked = !item.checked;
    item.updatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async addCrossTheme(theme) {
    const sem = this.getSemester();
    if (!sem.crossThemes) sem.crossThemes = [];
    sem.crossThemes.push({ id: `ct-${Date.now()}`, updatedAt: new Date().toISOString(), ...theme });
    sem.crossThemes.sort((a, b) => a.week - b.week);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async deleteCrossTheme(id) {
    const sem = this.getSemester();
    stampTombstone(sem, id);
    sem.crossThemes = (sem.crossThemes || []).filter(t => t.id !== id);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async saveSchoolDocs(docs) {
    const sem = this.getSemester();
    const nowIso = new Date().toISOString();
    sem.schoolDocs = { ...(sem.schoolDocs || {}), ...docs };
    if (!sem.schoolDocsTimestamps) sem.schoolDocsTimestamps = {};
    for (const k of Object.keys(docs || {})) sem.schoolDocsTimestamps[k] = nowIso;
    this._persistLocal({ kind: 'school_doc' });
    this._markSaved();
  }

  async addTeacher(teacher) {
    const created = { archived: false, updatedAt: new Date().toISOString(), ...teacher };
    this.state.teachers.push(created);
    this._persistLocal({ kind: 'teacher', entityId: created.id });
    this._markSaved();
    this._notify('local');
  }

  async updateTeacherEmployment(email, employment) {
    const t = this.state.teachers.find(x => x.id === email);
    if (!t) return;
    t.employment = employment;
    t.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'teacher', entityId: email });
    this._markSaved();
    this._notify();
  }

  async updateTeacherRole(email, role) {
    const t = this.state.teachers.find(x => x.id === email);
    if (!t) return;
    t.role = ['admin', 'teacher', 'calendar_vies', 'calendar_kursus'].includes(role) ? role : 'teacher';
    t.updatedAt = new Date().toISOString();
    if (this.currentUser?.id === email) this.currentUser = t;
    this._persistLocal({ kind: 'teacher', entityId: email });
    this._markSaved();
    this._notify();
  }

  async createApprovedSnapshot(versionLabel, note, complianceStats) {
    const sem = this.getSemester();
    const nowIso = new Date().toISOString();
    const snapId = `snap-${Date.now()}`;

    // Rens alle fag for `revisions` før frysning, så snapshottet er ~10x slankere og helt rent
    const cleanFrozenOfferings = (sem.offerings || [])
      .filter(o => !o.archived)
      .map(({ revisions, _revsLoadedFromCloud, deletedIds, ...cleanOff }) => structuredCloneSafe(cleanOff));

    const frozenData = {
      semesterId: sem.id,
      semesterTitle: sem.title,
      startDate: sem.startDate,
      endDate: sem.endDate,
      schoolDocs: structuredCloneSafe(sem.schoolDocs || {}),
      weeks: structuredCloneSafe(sem.weeks || []),
      specialWeeks: structuredCloneSafe(sem.specialWeeks || []),
      offerings: cleanFrozenOfferings
    };

    // Slank header (< 500 bytes) på selve semester-dokumentet — sprænger ALDRIG Firestores 1 MiB grænse!
    const slimHeader = {
      id: snapId,
      version: versionLabel,
      createdAt: nowIso,
      updatedAt: nowIso,
      approvedBy: this.currentUser?.name || 'Admin',
      note,
      offeringCount: cleanFrozenOfferings.length,
      stats: {
        avgUbakPct: complianceStats.avgUbakPct,
        worstCaseUbakPct: complianceStats.worstCaseUbakPct,
        totalOvernights: complianceStats.totalOvernights,
        hourlyTeacherPct: complianceStats.hourlyTeacherPct
      }
    };

    // 1) Gem den tunge frozenData isoleret i IndexedDB `snapshots`-store
    await idbStorage.putRecord('snapshots', { id: snapId, semId: sem.id, header: slimHeader, frozenData });

    // 2) Hvis Firebase er aktiv: Gem i `/semesters/{semId}/snapshots/{snapId}` opdelt i 600 KB chunks under `/chunks/{i}`!
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      try {
        const { doc, writeBatch } = this._fb;
        const jsonPayload = JSON.stringify(frozenData);
        const CHUNK_SIZE = 600000; // ~600 KB pr. chunk -> altid sikkert under 1.048.576 bytes!
        const chunkCount = Math.ceil(jsonPayload.length / CHUNK_SIZE);
        const batch = writeBatch(this.db);
        const snapDocRef = doc(this.db, 'semesters', sem.id, 'snapshots', snapId);
        batch.set(snapDocRef, { ...slimHeader, chunkCount, totalChars: jsonPayload.length });
        for (let i = 0; i < chunkCount; i++) {
          const part = jsonPayload.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          batch.set(doc(this.db, 'semesters', sem.id, 'snapshots', snapId, 'chunks', String(i)), { idx: i, data: part });
        }
        await batch.commit();
      } catch (err) {
        console.error('Fejl ved skrivning af låst snapshot til Firestore:', err);
      }
    }

    sem.snapshots = [slimHeader, ...(sem.snapshots || [])];
    this._persistLocal();
    this._markSaved();
    this._notify('local');
    return slimHeader;
  }

  async getApprovedSnapshotBlob(semId, snapId) {
    // 1) Tjek lokal IndexedDB
    const localBlob = await idbStorage.getRecord('snapshots', snapId);
    if (localBlob?.frozenData) return localBlob;

    // 2) Hent og saml chunks fra Firestore on-demand
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      try {
        const { doc, getDoc, collection, getDocs } = this._fb;
        const [hdrDoc, chunksSnap] = await Promise.all([
          getDoc(doc(this.db, 'semesters', semId, 'snapshots', snapId)),
          getDocs(collection(this.db, 'semesters', semId, 'snapshots', snapId, 'chunks'))
        ]);
        if (hdrDoc.exists() && !chunksSnap.empty) {
          const sorted = chunksSnap.docs.map(d => d.data()).sort((a, b) => a.idx - b.idx);
          const frozenData = JSON.parse(sorted.map(c => c.data).join(''));
          const record = { id: snapId, semId, header: hdrDoc.data(), frozenData };
          await idbStorage.putRecord('snapshots', record);
          return record;
        }
      } catch (err) {
        console.error('Kunne ikke hente låst snapshot fra Firestore:', err);
      }
    }
    return null;
  }

  async addClonedSemester(newSem) {
    newSem._isStub = false;
    newSem.snapshots = [];
    this.state.semesters[newSem.id] = newSem;
    this._semesterCatalog[newSem.id] = buildSemesterCatalogEntry(newSem);
    this.currentSemesterId = newSem.id;
    idbStorage.savePrefs({ currentSemesterId: newSem.id });
    this._persistSemesterToIdb(newSem, true);
    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      await this._saveWholeSemesterToFirestore(newSem);
      this._attachSemesterFirestoreListeners(newSem.id);
    }
    this._markSaved();
    this._notify('local');
  }

  async importFromScheduleAppJson(jsonObj) {
    const sem = this.getSemester();
    const msgs = [];
    if (Array.isArray(jsonObj.schedule)) {
      const enriched = jsonObj.schedule.map(b => {
        const t = (b.title || '').toLowerCase();
        let color = '#64748b', textColor = '#ffffff', type = 'samvaer', ubakPct = 50;
        if (t.includes('idræt 1')) { color = '#38bdf8'; textColor = '#0f172a'; type = 'undervisning'; ubakPct = 20; }
        else if (t.includes('idræt 2')) { color = '#2563eb'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 20; }
        else if (t.includes('kompetence')) { color = '#22c55e'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 40; }
        else if (t.includes('inspiration')) { color = '#eab308'; textColor = '#0f172a'; type = 'undervisning'; ubakPct = 50; }
        else if (t.includes('dgl')) { color = '#f97316'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 100; }
        else if (t.includes('morgensamling')) { color = '#c084fc'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 100; }
        else if (t.includes('fællessang')) { color = '#e879f9'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 60; }
        else if (t.includes('connected')) { color = '#a855f7'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 100; }
        else if (t.includes('rytme') || t.includes('fælles fredag')) { color = '#ec4899'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 60; }
        else if (t.includes('højskoleaften')) { color = '#7c3aed'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 90; }
        else if (t.includes('fællesmøde')) { color = '#ef4444'; textColor = '#ffffff'; type = 'undervisning'; ubakPct = 100; }
        else if (t.includes('teammøde')) { color = '#0d9488'; textColor = '#ffffff'; type = 'samvaer'; ubakPct = 100; }
        else if (t.includes('morgenmad') || t.includes('frokost') || t.includes('aftensmad')) { color = '#e2e8f0'; textColor = '#334155'; type = 'pause'; ubakPct = 0; }
        return { id: b.id || `imp-${Math.random().toString(36).slice(2, 7)}`, day: b.day, title: b.title, start: b.start, end: b.end, color: b.color || color, textColor: b.textColor || textColor, type: b.type || type, ubakPct: b.ubakPct ?? ubakPct, note: b.note || '' };
      });
      await this.saveBaseSchedule(enriched);
      msgs.push(`Importerede visuelt grundskema "${jsonObj.name || 'Skema'}" (${enriched.length} blokke)`);
    }
    if (Array.isArray(jsonObj.weeks)) {
      let count = 0;
      for (const w of jsonObj.weeks) {
        const wkNum = Number(w.week || w.weekNumber);
        const existing = (sem.weeks || []).find(x => x.week === wkNum);
        if (existing) {
          if (w.title || w.label) existing.title = w.title || w.label;
          if (w.notes || w.disruption) existing.notes = w.notes || w.disruption;
          count++;
        }
      }
      msgs.push(`Opdaterede ${count} uger fra kalenderfil`);
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
    return msgs.join(' · ') || 'Filen indeholdt ingen kendte skema- eller ugefelter.';
  }

  _markSaved() {
    window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
  }

  ensureScheduleTemplates(sem) {
    if (!sem.scheduleTemplates || sem.scheduleTemplates.length === 0) {
      sem.scheduleTemplates = [
        {
          id: 'tpl-default',
          name: 'Grundskema Standard',
          notes: 'Gælder som udgangspunkt for alle normaluger',
          schedule: JSON.parse(JSON.stringify(sem.baseSchedule || []))
        }
      ];
    }
    return sem.scheduleTemplates;
  }

  getTemplateForWeek(sem, weekObj) {
    const tpls = this.ensureScheduleTemplates(sem);
    const id = weekObj?.scheduleTemplateId || tpls[0].id;
    return tpls.find(t => t.id === id) || tpls[0];
  }

  async saveScheduleTemplate(tplId, newSchedule, newName) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const tpl = tpls.find(t => t.id === tplId);
    if (!tpl) return;
    if (newSchedule) tpl.schedule = newSchedule;
    if (newName) tpl.name = newName;
    if (tplId === tpls[0].id && newSchedule) {
      sem.baseSchedule = newSchedule;
      sem.baseScheduleUpdatedAt = new Date().toISOString();
      const derived = deriveSlotsFromBaseSchedule(newSchedule);
      for (const k of Object.keys(derived)) {
        if (derived[k].length > 0) sem.scheduleSlots[k] = derived[k];
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async createScheduleTemplate(name, copyFromTplId) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const src = tpls.find(t => t.id === copyFromTplId) || tpls[0];
    const created = {
      id: `tpl-${Date.now()}`,
      name,
      notes: `Klonet fra ${src.name}`,
      schedule: JSON.parse(JSON.stringify(src.schedule || []))
    };
    tpls.push(created);
    this._persistLocal();
    this._markSaved();
    this._notify();
    return created;
  }

  async assignTemplateToWeekRange(fromWeek, toWeek, tplId) {
    const sem = this.getSemester();
    for (const w of (sem.weeks || [])) {
      if (w.week >= fromWeek && w.week <= toWeek && w.kind === 'normal') {
        w.scheduleTemplateId = tplId;
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async saveWeekOverrideSchedule(weekNum, newBlocks, silent = false) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find(x => x.week === weekNum);
    if (!w) return;
    const tpl = this.getTemplateForWeek(sem, w);
    w.overrideSchedule = newBlocks;
    w.updatedAt = new Date().toISOString();
    const stats = calcScheduleStats(newBlocks, tpl?.schedule || null, sem, w);
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(1, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }

  async resetWeekOverride(weekNum) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find(x => x.week === weekNum);
    if (!w) return;
    w.overrideSchedule = null;
    w.updatedAt = new Date().toISOString();
    const tpl = this.getTemplateForWeek(sem, w);
    const stats = calcScheduleStats(tpl.schedule, null, sem, w);
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(1, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async autoSaveOffering(offeringId, updates, changeNote = 'Auto-gemt ændring', silent = true) {
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex(o => o.id === offeringId);
    if (idx === -1) return;

    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const uMeta = this._getUserMeta();

    const touchesProse = Boolean(updates && ('purpose' in updates || 'ubakExamples' in updates || 'practiceStory' in updates));
    const touchesLessons = Boolean(updates && 'lessons' in updates && JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || []));

    const prevTopRevId = (current.revisions || [])[0]?.id || null;
    let revs = maybePrependDailyBackup(current, [...(current.revisions || [])], nowIso, uMeta);
    if (this.mode === 'firebase' && revs[0]?.kind === 'daily' && revs[0].id !== prevTopRevId) {
      this._syncSingleRevisionToFirestore(sem.id, offeringId, revs[0]);
    }
    const latestAuto = revs.find(r => !r.pinned && r.kind !== 'daily');
    const sameUserRecent = latestAuto && latestAuto.user === uMeta.email && (now - new Date(latestAuto.timestamp)) < 120000;
    const alreadyIdentical = revs.length > 0 && snapshotsAreEqual(current, revs[0].snapshot, touchesProse);

    if (!sameUserRecent && !alreadyIdentical) {
      revs.unshift({
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        kind: 'auto',
        pinned: false,
        timestamp: nowIso,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: changeNote,
        snapshot: makeCourseSnapshot(current, touchesProse)
      });
    } else if (sameUserRecent && latestAuto) {
      latestAuto.timestamp = nowIso;
      latestAuto.userName = uMeta.name;
      latestAuto.userInitials = uMeta.initials;
    }

    const lessonAudit = touchesLessons ? {
      lessonsUpdatedAt: nowIso,
      lessonsUpdatedBy: uMeta.email,
      lessonsUpdatedByName: uMeta.name,
      lessonsUpdatedByInitials: uMeta.initials,
      lessonsLastAction: changeNote
    } : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'ubakExamples', 'practiceStory', 'internalNotes']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = nowIso;
    }
    if (updates && ('title' in updates || 'teachers' in updates || 'ubakPct' in updates || 'plannedHours' in updates || 'language' in updates)) {
      nextFieldTimes.meta = nowIso;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map(l => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map(l => prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: nowIso } : l)
      };
    }

    sem.offerings[idx] = {
      ...current,
      ...stampedUpdates,
      ...lessonAudit,
      fieldTimestamps: nextFieldTimes,
      updatedAt: nowIso,
      updatedBy: uMeta.email,
      updatedByName: uMeta.name,
      updatedByInitials: uMeta.initials,
      revisions: pruneCourseRevisions(revs)
    };

    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    if (!silent) this._notify();
  }

  async saveGroupMeta(groupKey, updates, silent = true) {
    const sem = this.getSemester();
    if (!sem.groupMeta) sem.groupMeta = {};
    sem.groupMeta[groupKey] = { ...(sem.groupMeta[groupKey] || {}), ...updates, updatedAt: new Date().toISOString() };
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }

  async addPeriod(period) {
    const sem = this.getSemester();
    if (!sem.periods) sem.periods = [];
    const id = (period.id || `PER${sem.periods.length + 1}`).trim().toUpperCase();
    sem.periods.push({
      id,
      name: period.name.trim(),
      startWeek: Number(period.startWeek || 2),
      endWeek: Number(period.endWeek || 12),
      groups: period.groups || []
    });
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async updatePeriod(periodId, updates) {
    const sem = this.getSemester();
    const p = (sem.periods || []).find(x => x.id === periodId);
    if (!p) return;
    Object.assign(p, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async deletePeriod(periodId) {
    const sem = this.getSemester();
    stampTombstone(sem, periodId);
    sem.periods = (sem.periods || []).filter(x => x.id !== periodId);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async addFlyttedag(fromWeek, toWeek, note) {
    const sem = this.getSemester();
    if (!sem.flyttedage) sem.flyttedage = [];
    sem.flyttedage.push({
      id: `fd-${Date.now()}`,
      fromWeek: Number(fromWeek),
      toWeek: Number(toWeek),
      note: (note || '').trim()
    });
    const wFrom = (sem.weeks || []).find(w => w.week === Number(fromWeek));
    if (wFrom) wFrom.flyttedag = true;
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async deleteFlyttedag(id) {
    const sem = this.getSemester();
    const removed = (sem.flyttedage || []).find(f => f.id === id);
    stampTombstone(sem, id);
    sem.flyttedage = (sem.flyttedage || []).filter(f => f.id !== id);
    if (removed) {
      const stillUsed = sem.flyttedage.some(f => f.fromWeek === removed.fromWeek);
      const wFrom = (sem.weeks || []).find(w => w.week === removed.fromWeek);
      if (wFrom && !stillUsed) wFrom.flyttedag = false;
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  getSettings() {
    if (!this.state.settings) {
      this.state.settings = { schoolName: 'Vejle Idrætshøjskole', shortCode: 'VIH', footerText: 'Ørnebjergvej 28 · 7100 Vejle · vih.dk', logoSvg: '', activeSongbookId: 'hsb-19', customSongs: [] };
    }
    return this.state.settings;
  }

  getDisruptionPalette() {
    const s = this.getSettings();
    const list = Array.isArray(s.customDisruptionPalette) && s.customDisruptionPalette.length > 0
      ? s.customDisruptionPalette
      : DISRUPTION_PALETTE;
    return list.map(item => ({
      defaultStart: '10:00',
      quickOnOffDay: false,
      ...item,
      textColor: item.textColor || computeContrastTextColor(item.color || '#0d9488')
    }));
  }

  async saveDisruptionPalette(newPaletteList) {
    const cleaned = (newPaletteList || [])
      .filter(x => x && String(x.title || '').trim())
      .map((x, idx) => {
        const color = x.color || '#0d9488';
        return {
          id: x.id || `d_custom_${Date.now()}_${idx}`,
          title: String(x.title).trim(),
          color,
          textColor: computeContrastTextColor(color),
          duration: Math.max(15, Math.min(600, Number(x.duration) || 90)),
          defaultStart: x.defaultStart || '10:00',
          type: ['undervisning', 'samvaer', 'pause'].includes(x.type) ? x.type : 'samvaer',
          ubakPct: Math.max(0, Math.min(100, Number(x.ubakPct ?? 80))),
          quickOnOffDay: Boolean(x.quickOnOffDay)
        };
      });
    await this.updateSettings({
      customDisruptionPalette: cleaned,
      updatedAt: new Date().toISOString()
    });
  }

  async resetDisruptionPalette() {
    await this.updateSettings({
      customDisruptionPalette: JSON.parse(JSON.stringify(DISRUPTION_PALETTE)),
      updatedAt: new Date().toISOString()
    });
  }

  // === VIGGO SYNKRONISERINGS-MARKERING PÅ DAGSNIVEAU ===
  async toggleViggoDaySync(viggoKey, currentSig = '') {
    if (!viggoKey) return null;
    const sem = this.getSemester();
    if (!sem.viggoSyncedDates) sem.viggoSyncedDates = {};
    const cur = sem.viggoSyncedDates[viggoKey];
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();

    let nextState = false;
    if (!cur || !cur.synced) {
      // Grå -> Blå (Lagt i Viggo)
      sem.viggoSyncedDates[viggoKey] = {
        synced: true,
        sig: currentSig,
        by: uMeta.initials,
        byName: uMeta.name,
        at: nowIso
      };
      nextState = true;
    } else if (cur.sig && currentSig && cur.sig !== currentSig) {
      // Ændret siden sidst -> Opdatér bekræftelse til Blå med ny signatur
      sem.viggoSyncedDates[viggoKey] = {
        synced: true,
        sig: currentSig,
        by: uMeta.initials,
        byName: uMeta.name,
        at: nowIso
      };
      nextState = true;
    } else {
      // Blå -> Grå (Fjern Viggo-markering)
      sem.viggoSyncedDates[viggoKey] = {
        synced: false,
        sig: '',
        by: uMeta.initials,
        at: nowIso
      };
      nextState = false;
    }

    this._persistLocal({ kind: 'viggo', entityId: viggoKey });
    this._markSaved();
    this._notify();
    return nextState;
  }

  async setViggoDaysBatch(entries = [], synced = true) {
    const sem = this.getSemester();
    if (!sem.viggoSyncedDates) sem.viggoSyncedDates = {};
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    for (const { viggoKey, sig } of entries) {
      if (!viggoKey) continue;
      sem.viggoSyncedDates[viggoKey] = {
        synced: Boolean(synced),
        sig: synced ? (sig || '') : '',
        by: uMeta.initials,
        byName: uMeta.name,
        at: nowIso
      };
    }
    this._persistLocal({ kind: 'viggo' });
    this._markSaved();
    this._notify();
  }

  async updateSettings(updates) {
    this.state.settings = { ...this.getSettings(), ...updates, updatedAt: new Date().toISOString() };
    window.__vihSettings = this.state.settings;
    this._persistLocal({ kind: 'settings' });
    this._markSaved();
    this._notify('local');
  }

  async updateSemesterMeta(updates, silent = true) {
    const sem = this.getSemester();
    Object.assign(sem, updates, { metaUpdatedAt: new Date().toISOString() });
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }

  async syncGroupPlannedHours(periodId, group, newHours) {
    const sem = this.getSemester();
    for (const o of (sem.offerings || [])) {
      if (!o.archived && o.periodId === periodId && o.group === group) {
        o.plannedHours = newHours;
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async exportBackupJson() {
    // Indlæs alle semestre fra IndexedDB/Firestore før fuld eksport, så ingen lazy-stub eksporteres tom!
    const allSemIds = Object.keys(this.state.semesters || {});
    const fullSemesters = {};
    for (const sId of allSemIds) {
      const full = await this.ensureSemesterLoaded(sId);
      if (full) fullSemesters[sId] = full;
    }
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      app: 'VIH Indholdsplan',
      schemaVersion: SCHEMA_VERSION,
      data: {
        ...this.state,
        semesters: fullSemesters
      }
    }, null, 2);
  }

  // ============================================================================
  // ISOLERET ENKELT-SEMESTER IMPORT & EKSPORT (RØRER INTET ANDET I SYSTEMET!)
  // ============================================================================
  parseSingleSemesterCandidates(rawText) {
    return extractCandidateSemestersFromJson(rawText);
  }

  previewSingleSemesterImport(rawSem, {
    rawTeachers = [],
    overrideId = '',
    overrideTitle = '',
    archiveUnknownTeachers = true
  } = {}) {
    const fallbackSem = this.getSemester();
    const normalized = normalizeSingleSemesterForImport(rawSem, {
      overrideId,
      overrideTitle,
      existingTeachers: this.state.teachers || [],
      rawTeachers,
      archiveUnknownTeachers,
      templateFallbackSem: (fallbackSem && !fallbackSem._isStub) ? fallbackSem : null
    });
    const targetId = normalized.semester.id;
    const alreadyExists = Boolean(this.state.semesters?.[targetId] || this._semesterCatalog?.[targetId]);
    return {
      ...normalized,
      alreadyExists
    };
  }

  async commitSingleSemesterImport(normalizedResult, {
    switchToImported = true,
    allowOverwrite = false
  } = {}) {
    if (!normalizedResult?.semester?.id) {
      throw new Error('Mangler gyldigt normaliseret semester til import.');
    }
    const sem = structuredCloneSafe(normalizedResult.semester);
    const semId = sem.id;
    const exists = Boolean(this.state.semesters?.[semId] || this._semesterCatalog?.[semId]);
    if (exists && !allowOverwrite) {
      throw new Error(`Semesteret "${semId}" findes allerede. Vælg en ny semesterkode eller bekræft overskrivning af netop dette semester.`);
    }

    // 1) Tilføj KUN eventuelle helt nye historiske undervisere (rører ALDRIG eksisterende underviseres roller eller ansættelse!)
    const existingEmails = new Set((this.state.teachers || []).map(t => t.id.toLowerCase()));
    const newTeachers = (normalizedResult.addedTeachers || []).filter(t => t?.id && !existingEmails.has(t.id.toLowerCase()));
    if (newTeachers.length > 0) {
      this.state.teachers.push(...newTeachers);
    }

    // 2) Udskil evt. tunge frozenData på snapshots til IndexedDB `snapshots`-store
    for (const snap of (sem.snapshots || [])) {
      if (snap.frozenData) {
        await idbStorage.putRecord('snapshots', { id: snap.id, semId, frozenData: snap.frozenData });
        delete snap.frozenData;
      }
    }

    // 3) Gem KUN dette semester i RAM, Katalog, IndexedDB og evt. Firestore — rører hverken F2027, Årskalender eller Årsplan!
    sem._isStub = false;
    sem.subcollectionsV32 = true;
    this._semesterCatalog[semId] = buildSemesterCatalogEntry(sem);
    await idbStorage.putRecord('semesters', sem);

    if (switchToImported) {
      this.state.semesters[semId] = sem;
      this.currentSemesterId = semId;
      idbStorage.savePrefs({ currentSemesterId: semId });
    } else {
      // Behold brugerens nuværende aktive semester urørt og læg det importerede ind som klar katalog-reference (eller fuldt objekt)
      this.state.semesters[semId] = sem;
    }

    // Indeksér straks de historiske lektionsplaner så de kan bruges i `📖 Tidligere plan` på andre semestre!
    archiveService.indexSemester(sem);
    this._persistArchiveIndexToIdb();
    this._persistGlobalsToIdb(true);
    idbStorage.broadcastChange({ scope: 'semester', semId });

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      if (newTeachers.length > 0) {
        for (const nt of newTeachers) {
          await this._syncTeachersToFirestore(nt.id);
        }
      }
      await this._saveWholeSemesterToFirestore(sem);
      if (switchToImported && !this.isCalendarOnlyUser()) {
        this._attachSemesterFirestoreListeners(semId);
      }
    }

    this._markSaved();
    this._notify('local');
    return { semId, addedTeachersCount: newTeachers.length };
  }

  async exportSingleSemesterJson(semId = this.currentSemesterId) {
    const fullSem = await this.ensureSemesterLoaded(semId);
    if (!fullSem || fullSem._isStub) {
      throw new Error(`Kunne ikke indlæse semesteret ${semId} til eksport.`);
    }
    const pkg = buildSingleSemesterExportPackage(fullSem, this.state.teachers || [], SCHEMA_VERSION);
    return JSON.stringify(pkg, null, 2);
  }

  async deleteSingleSemester(semId) {
    const allIds = Object.keys(this.state.semesters || {});
    if (allIds.length <= 1) {
      throw new Error('Du kan ikke fjerne det sidste tilbageværende semester i systemet.');
    }
    if (!this.state.semesters?.[semId] && !this._semesterCatalog?.[semId]) return false;

    delete this.state.semesters[semId];
    delete this._semesterCatalog[semId];
    archiveService.removeSemesterIndex(semId);
    this._persistArchiveIndexToIdb();
    await idbStorage.deleteRecord('semesters', semId);

    if (this.currentSemesterId === semId) {
      const nextId = this.state.semesters.F2027 ? 'F2027' : Object.keys(this.state.semesters)[0];
      await this.setCurrentSemester(nextId);
    }

    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && this.isAdmin()) {
      const { doc, setDoc } = this._fb;
      await setDoc(doc(this.db, 'appConfig', 'semesterCatalog'), { semesters: this._semesterCatalog }).catch(() => {});
    }
    this._markSaved();
    this._notify('local');
    return true;
  }

  async importBackupJson(rawText) {
    const parsed = JSON.parse(rawText);
    const incoming = parsed?.data && parsed.data.semesters ? parsed.data : parsed;
    if (!incoming || !incoming.semesters) {
      throw new Error('Ugyldig backup-fil (mangler semesters).');
    }
    const seeds = await loadSeedsLazy();
    const normalized = migrateAndNormalizeState(incoming, seeds);
    const catalog = {};
    for (const [sId, semObj] of Object.entries(normalized.semesters || {})) {
      for (const snap of (semObj.snapshots || [])) {
        if (snap.frozenData) {
          await idbStorage.putRecord('snapshots', { id: snap.id, semId: sId, frozenData: snap.frozenData });
          delete snap.frozenData;
        }
      }
      semObj._isStub = false;
      catalog[sId] = buildSemesterCatalogEntry(semObj);
      await idbStorage.putRecord('semesters', semObj);
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
        await this._saveWholeSemesterToFirestore(semObj);
      }
    }
    this._semesterCatalog = catalog;
    const semIds = Object.keys(normalized.semesters);
    this.currentSemesterId = semIds.includes(this.currentSemesterId) ? this.currentSemesterId : semIds[0];

    const lazyMap = {};
    for (const [sId, entry] of Object.entries(catalog)) {
      lazyMap[sId] = sId === this.currentSemesterId ? normalized.semesters[sId] : buildStubFromCatalogEntry(entry);
    }
    this.state = { ...normalized, semesters: lazyMap };
    this.currentUser = this.state.teachers?.[0] || this.currentUser;
    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      await this._syncMasterCalendarToFirestore();
      await this._syncAnnualPlansToFirestore();
      await this._syncTeachersToFirestore();
      this._attachSemesterFirestoreListeners(this.currentSemesterId);
    }
    this._markSaved();
    this._notify('local');
  }

  _getProposalHost(sem, targetKind, targetId) {
    if (targetKind === 'special') {
      return (sem.specialWeeks || []).find(s => s.id === String(targetId)) || null;
    }
    return (sem.weeks || []).find(w => w.week === Number(targetId)) || null;
  }

  async createScheduleProposal({ targetKind = 'week', targetId, name = '', basis = 'current', sourceProposalId = null }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host) return null;
    if (!Array.isArray(host.proposals)) host.proposals = [];

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const weekObj = targetKind === 'special'
      ? (sem.weeks || []).find(w => w.week === Number(host.week))
      : host;
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const customDays = targetKind === 'special' ? buildDateRangeColumns(host.startDate, host.endDate) : null;
    const dayCount = targetKind === 'special' ? (customDays ? customDays.length : (host.dayCount || 5)) : 5;

    let initialSchedule = [];
    if (basis === 'duplicate' && sourceProposalId) {
      const srcP = host.proposals.find(p => p.id === sourceProposalId);
      initialSchedule = JSON.parse(JSON.stringify(srcP?.schedule || []));
    } else if (basis === 'base') {
      initialSchedule = cloneBaseScheduleOntoColumns(tpl?.schedule || sem.baseSchedule || [], customDays, dayCount);
    } else if (basis === 'meals') {
      initialSchedule = buildMealsOnlySchedule(customDays, dayCount);
    } else {
      const curActive = targetKind === 'special'
        ? (host.schedule || [])
        : (host.overrideSchedule || tpl?.schedule || []);
      initialSchedule = curActive.length > 0
        ? JSON.parse(JSON.stringify(curActive))
        : cloneBaseScheduleOntoColumns(tpl?.schedule || sem.baseSchedule || [], customDays, dayCount);
    }

    const defaultLabel = basis === 'base'
      ? `Forslag ${host.proposals.length + 1} (fra Grundskema)`
      : `Forslag ${host.proposals.length + 1}`;

    const created = {
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: (name || '').trim() || defaultLabel,
      basis,
      createdAt: nowIso,
      updatedAt: nowIso,
      authorEmail: uMeta.email,
      authorName: uMeta.name,
      authorInitials: uMeta.initials,
      notes: '',
      schedule: initialSchedule
    };

    host.proposals.push(created);
    this._persistLocal();
    this._markSaved();
    this._notify();
    return created;
  }

  async updateScheduleProposal({ targetKind = 'week', targetId, proposalId, updates }, silent = false) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return;
    const pIdx = host.proposals.findIndex(p => p.id === proposalId);
    if (pIdx === -1) return;

    const uMeta = this._getUserMeta();
    host.proposals[pIdx] = {
      ...host.proposals[pIdx],
      ...updates,
      updatedAt: new Date().toISOString(),
      authorEmail: uMeta.email,
      authorName: uMeta.name,
      authorInitials: uMeta.initials
    };
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteScheduleProposal({ targetKind = 'week', targetId, proposalId }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return;
    stampTombstone(sem, proposalId);
    host.updatedAt = new Date().toISOString();
    host.proposals = host.proposals.filter(p => p.id !== proposalId);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async loadBaseScheduleIntoProposal({ targetKind = 'week', targetId, proposalId }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return;
    const prop = host.proposals.find(p => p.id === proposalId);
    if (!prop) return;
    const weekObj = targetKind === 'special'
      ? (sem.weeks || []).find(w => w.week === Number(host.week))
      : host;
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const customDays = targetKind === 'special' ? buildDateRangeColumns(host.startDate, host.endDate) : null;
    const dayCount = targetKind === 'special' ? (customDays ? customDays.length : (host.dayCount || 5)) : 5;
    const cloned = cloneBaseScheduleOntoColumns(tpl?.schedule || sem.baseSchedule || [], customDays, dayCount);
    await this.updateScheduleProposal({ targetKind, targetId, proposalId, updates: { schedule: cloned } }, false);
  }

  async applyBaseScheduleToSpecialWeek(swId) {
    const sem = this.getSemester();
    const sw = (sem.specialWeeks || []).find(s => s.id === swId);
    if (!sw) return;
    const weekObj = (sem.weeks || []).find(w => w.week === Number(sw.week));
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
    const dayCount = customDays ? customDays.length : (sw.dayCount || 5);
    const cloned = cloneBaseScheduleOntoColumns(tpl?.schedule || sem.baseSchedule || [], customDays, dayCount);
    await this.updateSpecialWeek(swId, { schedule: cloned }, false);
  }

  async applyScheduleProposalAsActive({ targetKind = 'week', targetId, proposalId, savePreviousAsProposal = true }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return false;
    const prop = host.proposals.find(p => p.id === proposalId);
    if (!prop) return false;

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const chosenSchedule = JSON.parse(JSON.stringify(prop.schedule || []));

    if (targetKind === 'special') {
      const prevSched = host.schedule || [];
      if (savePreviousAsProposal && prevSched.length > 0 && JSON.stringify(prevSched) !== JSON.stringify(chosenSchedule)) {
        const alreadySaved = host.proposals.some(p => p.id !== proposalId && JSON.stringify(p.schedule || []) === JSON.stringify(prevSched));
        if (!alreadySaved) {
          host.proposals.push({
            id: `prop-prev-${Date.now().toString(36)}`,
            name: `Tidligere gældende (${new Date().toLocaleDateString('da-DK')})`,
            basis: 'backup',
            createdAt: nowIso,
            updatedAt: nowIso,
            authorEmail: uMeta.email,
            authorName: uMeta.name,
            authorInitials: uMeta.initials,
            notes: 'Automatisk gemt ved aktivering af nyt forslag',
            schedule: JSON.parse(JSON.stringify(prevSched))
          });
        }
      }
      await this.updateSpecialWeek(host.id, { schedule: chosenSchedule }, true);
    } else {
      const tpl = this.getTemplateForWeek(sem, host);
      const prevSched = host.overrideSchedule || [];
      if (savePreviousAsProposal && prevSched.length > 0 && JSON.stringify(prevSched) !== JSON.stringify(chosenSchedule)) {
        const alreadySaved = host.proposals.some(p => p.id !== proposalId && JSON.stringify(p.schedule || []) === JSON.stringify(prevSched));
        if (!alreadySaved) {
          host.proposals.push({
            id: `prop-prev-${Date.now().toString(36)}`,
            name: `Tidligere gældende (${new Date().toLocaleDateString('da-DK')})`,
            basis: 'backup',
            createdAt: nowIso,
            updatedAt: nowIso,
            authorEmail: uMeta.email,
            authorName: uMeta.name,
            authorInitials: uMeta.initials,
            notes: 'Automatisk gemt ved aktivering af nyt forslag',
            schedule: JSON.parse(JSON.stringify(prevSched))
          });
        }
      }
      host.overrideSchedule = chosenSchedule;
      const stats = calcScheduleStats(chosenSchedule, tpl?.schedule || null, sem, host);
      host.teachingHours = stats.hours;
      host.ubakHours = stats.ubakHours;
      host.teachingDays = Math.max(1, stats.daysCount);
    }

    const wkNum = Number(host.week);
    for (const blk of chosenSchedule) {
      if (blk.checklistId) {
        const chk = (sem.checklist || []).find(c => c.id === blk.checklistId);
        if (chk && !chk.done) {
          chk.done = true;
          chk.linkedPlacement = { kind: 'schedule', week: wkNum, day: blk.day || '' };
        }
      }
    }

    this._persistLocal();
    this._markSaved();
    this._notify();
    return true;
  }

  async syncCatalogFromSeedPreservingSchedule() {
    await this.ensureSemesterLoaded(this.currentSemesterId);
    const seeds = await loadSeedsLazy();
    const curSem = this.getSemester();
    const temp = {
      ...this.state,
      semesters: { [this.currentSemesterId]: curSem }
    };
    const normalized = migrateAndNormalizeState(temp, seeds);
    this.state.semesters[this.currentSemesterId] = { ...normalized.semesters[this.currentSemesterId], _isStub: false };
    this.state.masterCalendar = normalized.masterCalendar;
    this.state.annualPlans = normalized.annualPlans;
    this._persistSemesterToIdb(this.state.semesters[this.currentSemesterId], true);
    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      await this._saveWholeSemesterToFirestore(this.state.semesters[this.currentSemesterId]);
    }
    this._markSaved();
    this._notify('local');
  }

  getMasterCalendar() {
    if (!this.state.masterCalendar) {
      this.state.masterCalendar = { holidays: [], proposals: [], deletedIds: {}, days: {} };
    }
    return this.state.masterCalendar;
  }

  _computeMasterViggoSig(trackObj, isoDate) {
    if (!trackObj || !trackObj.title) return '';
    return `${isoDate}|${(trackObj.title || '').trim()}|${trackObj.time || ''}`;
  }

  /**
   * Lynhurtig Sheets-celle-opdatering på dato (`vih`, `vies`, `kursus` eller `coordNote`).
   */
  async upsertMasterCalendarCell(isoDate, fieldKey, rawValue, silent = true) {
    if (!isoDate) return;
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    if (!cal.days[isoDate]) cal.days[isoDate] = {};
    const dayObj = cal.days[isoDate];
    const nowIso = new Date().toISOString();
    const cleanVal = String(rawValue ?? '').trim();

    if (fieldKey === 'coordNote') {
      if ((dayObj.coordNote || '') === cleanVal) return;
      dayObj.coordNote = cleanVal;
      dayObj.coordUpdatedAt = nowIso;
    } else if (['vih', 'vies', 'kursus'].includes(fieldKey)) {
      const prev = dayObj[fieldKey] || null;
      const prevTitle = (!prev?._cleared && prev?.title) ? prev.title : '';
      if (prevTitle === cleanVal) return;

      if (!cleanVal) {
        dayObj[fieldKey] = {
          _cleared: true,
          title: '',
          viggo: { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      } else if (fieldKey === 'vih') {
        const inferred = autoInferVihMetaFromTitle(cleanVal, prev);
        dayObj.vih = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanVal,
          category: inferred.category,
          weekendType: inferred.weekendType,
          status: inferred.status,
          audience: inferred.audience,
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      } else {
        const isTent = cleanVal.includes('?') || /^evt\b/i.test(cleanVal);
        dayObj[fieldKey] = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanVal,
          status: isTent ? 'tentative' : 'confirmed',
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      }
    }

    this._persistLocal({ kind: 'master_calendar', entityId: isoDate, subId: fieldKey });
    this._markSaved();
    if (!silent) this._notify();
  }

  /**
   * Opdaterer detaljer på en `🔵 VIH`-kalenderbegivenhed (og udbreder over `startIso..endIso` ved flerdages spænd!).
   */
  async updateMasterCalendarVihDetail({ startIso, endIso, title, category, weekendType = '', status = 'confirmed', audience = 'all', time = '', notes = '', coordNote }) {
    if (!startIso) return;
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const effEnd = (endIso && endIso >= startIso) ? endIso : startIso;
    const dates = enumerateIsoDates(startIso, effEnd, 60);
    const nowIso = new Date().toISOString();
    const cleanTitle = String(title || '').trim();

    for (const iso of dates) {
      if (!cal.days[iso]) cal.days[iso] = {};
      const prev = cal.days[iso].vih;
      if (!cleanTitle) {
        cal.days[iso].vih = { _cleared: true, title: '', updatedAt: nowIso };
      } else {
        cal.days[iso].vih = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanTitle,
          category: category || 'faellesskab',
          customCategoryLocked: true,
          weekendType: weekendType || '',
          status: status || 'confirmed',
          audience: audience || 'all',
          time: String(time || '').trim(),
          notes: String(notes || '').trim(),
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      }
      if (coordNote !== undefined && iso === startIso) {
        cal.days[iso].coordNote = String(coordNote || '').trim();
        cal.days[iso].coordUpdatedAt = nowIso;
      }
    }

    const touchedYears = [...new Set(dates.map(d => d.slice(0, 4)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
  }

  async toggleMasterCalendarViggo(isoDate, track = 'vih') {
    const cal = this.getMasterCalendar();
    const item = cal.days?.[isoDate]?.[track];
    if (!item || item._cleared || !item.title) return null;

    const curSig = this._computeMasterViggoSig(item, isoDate);
    const prevViggo = item.viggo || { synced: false, sig: '' };
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();

    let nextSynced = false;
    if (!prevViggo.synced || (prevViggo.sig && prevViggo.sig !== curSig)) {
      item.viggo = { synced: true, sig: curSig, by: uMeta.initials, at: nowIso };
      nextSynced = true;
    } else {
      item.viggo = { synced: false, sig: '', by: uMeta.initials, at: nowIso };
      nextSynced = false;
    }
    item.updatedAt = nowIso;

    this._persistLocal({ kind: 'master_calendar', entityId: isoDate, subId: track });
    this._markSaved();
    this._notify();
    return nextSynced;
  }

  async batchMasterCalendarViggo(isoDates = [], track = 'vih', targetSynced = true) {
    const cal = this.getMasterCalendar();
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    let count = 0;

    for (const iso of isoDates) {
      const item = cal.days?.[iso]?.[track];
      if (!item || item._cleared || !item.title) continue;
      if (item.status !== 'confirmed' && targetSynced) continue;
      const curSig = this._computeMasterViggoSig(item, iso);
      item.viggo = targetSynced
        ? { synced: true, sig: curSig, by: uMeta.initials, at: nowIso }
        : { synced: false, sig: '', by: uMeta.initials, at: nowIso };
      item.updatedAt = nowIso;
      count++;
    }

    const touchedYears = [...new Set(isoDates.map(d => String(d || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify('local');
    return count;
  }

  // === FORSLAGS-BAKKE I ÅRSKALENDEREN ===
  async addMasterCalendarProposal({ track = 'vih', title, category = 'scene_kultur', audience = 'all', targetWindow = '', suggestedDate = '', notes = '' }) {
    const cal = this.getMasterCalendar();
    if (!Array.isArray(cal.proposals)) cal.proposals = [];
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const created = {
      id: `calprop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      track,
      title: String(title || '').trim(),
      category,
      audience,
      targetWindow: String(targetWindow || '').trim(),
      suggestedDate: suggestedDate || '',
      notes: String(notes || '').trim(),
      createdBy: uMeta.initials,
      updatedAt: nowIso
    };
    cal.proposals.unshift(created);
    this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    this._markSaved();
    this._notify();
    return created;
  }

  async deleteMasterCalendarProposal(propId) {
    const cal = this.getMasterCalendar();
    stampTombstone(cal, propId);
    cal.proposals = (cal.proposals || []).filter(p => p.id !== propId);
    this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    this._markSaved();
    this._notify();
  }

  async placeMasterCalendarProposalOnDates(propId, startIso, endIso, targetStatus = 'tentative') {
    const cal = this.getMasterCalendar();
    const prop = (cal.proposals || []).find(p => p.id === propId);
    if (!prop || !startIso) return false;

    const effEnd = (endIso && endIso >= startIso) ? endIso : startIso;
    if (prop.track === 'vih' || !prop.track) {
      await this.updateMasterCalendarVihDetail({
        startIso,
        endIso: effEnd,
        title: prop.title,
        category: prop.category || 'scene_kultur',
        status: targetStatus,
        audience: prop.audience || 'all',
        notes: prop.notes || ''
      });
    } else {
      const dates = enumerateIsoDates(startIso, effEnd, 30);
      for (const iso of dates) {
        await this.upsertMasterCalendarCell(iso, prop.track, prop.title, true);
      }
    }

    stampTombstone(cal, propId);
    cal.proposals = (cal.proposals || []).filter(p => p.id !== propId);
    const touchedYears = [...new Set([startIso.slice(0, 4), effEnd.slice(0, 4)])];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: true });
    this._markSaved();
    this._notify();
    return true;
  }

  // === TOP-DOWN PLANLÆGNING: FRA ÅRSKALENDEREN NED I INDHOLDSPLANEN & UGESKEMAET ===
  async pushCalendarItemToWeekScheduleBlock({ semId, isoDate, title, start = '16:00', end = '17:30', type = 'undervisning', ubakPct = 80, category = 'scene_kultur' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return null;
    const wkNum = getIsoWeekNumber(isoDate);
    const wObj = (sem.weeks || []).find(w => w.week === wkNum);
    if (!wObj) return null;

    const parts = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dayKey = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'][dt.getUTCDay()];
    const tpl = this.getTemplateForWeek(sem, wObj);
    const curBlocks = Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0
      ? JSON.parse(JSON.stringify(wObj.overrideSchedule))
      : JSON.parse(JSON.stringify(tpl?.schedule || sem.baseSchedule || []));

    const catColor = CALENDAR_CATEGORIES[category]?.color || '#7c3aed';
    const newBlock = {
      id: `calblk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      day: dayKey,
      title: String(title || 'Kalenderbegivenhed').trim(),
      start,
      end,
      color: catColor,
      textColor: computeContrastTextColor(catColor),
      type,
      ubakPct: Number(ubakPct ?? 80),
      note: 'Fra Årskalender',
      isDisruption: true,
      keepOnOffDay: true
    };
    curBlocks.push(newBlock);

    wObj.overrideSchedule = curBlocks;
    const stats = calcScheduleStats(curBlocks, tpl?.schedule || null, sem, wObj);
    wObj.teachingHours = stats.hours;
    wObj.ubakHours = stats.ubakHours;
    wObj.teachingDays = Math.max(1, stats.daysCount);
    wObj.updatedAt = new Date().toISOString();

    const cal = this.getMasterCalendar();
    if (cal.days?.[isoDate]?.vih) {
      cal.days[isoDate].vih.linkedPlan = { kind: 'schedule_block', semId, week: wkNum, blockId: newBlock.id };
      cal.days[isoDate].vih.time = `${start}-${end}`;
      cal.days[isoDate].vih.updatedAt = new Date().toISOString();
    }

    this._persistLocal();
    this._markSaved();
    this._notify();
    return { semId, week: wkNum, dayKey, block: newBlock };
  }

  async pushCalendarRangeToSpecialWeek({ semId, startIso, endIso, title, specialCategory = 'saerlig_dag', icon = '⭐' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !startIso) return null;
    const prevSemId = this.currentSemesterId;
    this.currentSemesterId = semId;

    const effEnd = (endIso && endIso >= startIso) ? endIso : startIso;
    const wk = getIsoWeekNumber(startIso) || 2;
    const cols = buildDateRangeColumns(startIso, effEnd);

    const created = await this.addSpecialWeek({
      week: wk,
      startDate: startIso,
      endDate: effEnd,
      category: specialCategory,
      weekIntegration: 'replace_daytime',
      icon,
      title: String(title || 'Særligt forløb').trim(),
      subtitle: '',
      dayCount: cols ? cols.length : 1,
      leaders: this.currentUser && !this.isCalendarOnlyUser() ? [this.currentUser.id] : [],
      overnightNights: 0,
      purpose: '',
      internalNotes: 'Oprettet direkte fra Årskalenderen'
    });

    const cal = this.getMasterCalendar();
    for (const iso of enumerateIsoDates(startIso, effEnd, 30)) {
      if (cal.days?.[iso]?.vih) {
        cal.days[iso].vih.linkedPlan = { kind: 'special_week', semId, refId: created.id };
        cal.days[iso].vih.updatedAt = new Date().toISOString();
      }
    }

    this.currentSemesterId = prevSemId;
    this._persistLocal();
    this._markSaved();
    this._notify();
    return created;
  }

  async pushCalendarDayToWeekMode({ semId, isoDate, mode = 'alt_program', label = '' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return false;
    const prevSemId = this.currentSemesterId;
    this.currentSemesterId = semId;
    const ok = await this.setDayModeByIsoDate(isoDate, mode, label);
    this.currentSemesterId = prevSemId;

    if (ok) {
      const cal = this.getMasterCalendar();
      if (cal.days?.[isoDate]?.vih) {
        cal.days[isoDate].vih.linkedPlan = { kind: 'day_mode', semId, mode };
        cal.days[isoDate].vih.updatedAt = new Date().toISOString();
      }
      this._persistLocal();
    }
    return ok;
  }

  async pushCalendarItemToChecklist({ semId, isoDate, title, weeksBefore = 2, targetOfferingId = '' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return null;
    const eventWk = getIsoWeekNumber(isoDate) || 2;
    const totalWeeks = (sem.weeks || []).length || 25;
    const calc = computeRelativeTouchpointWeeks(eventWk, -Math.abs(weeksBefore), -Math.max(0, Math.abs(weeksBefore) - 1), 1, totalWeeks);

    const prevSemId = this.currentSemesterId;
    this.currentSemesterId = semId;
    await this.addChecklistItem({
      week: calc.week,
      weekEnd: calc.weekEnd,
      timingMode: 'relative',
      relOffsetStart: -Math.abs(weeksBefore),
      relOffsetEnd: -Math.max(0, Math.abs(weeksBefore) - 1),
      category: 'Kalender-optakt',
      title: `${title} — forberedelse / orientering`,
      sourceType: 'general',
      sourceId: '',
      targetOfferingId,
      owner: this.currentUser?.id || ''
    });
    this.currentSemesterId = prevSemId;
    return calc;
  }

  async importMasterCalendarCsv(csvText) {
    const { outDays, importedCount } = parseOversigtCsvText(csvText);
    if (importedCount === 0) return 0;
    const cal = this.getMasterCalendar();
    cal.days = mergeMasterCalendarsGranular(cal, { days: outDays, holidays: [], proposals: [] }).days;
    this._persistLocal({ kind: 'master_calendar' });
    this._markSaved();
    this._notify();
    return importedCount;
  }

  // ============================================================================
  // SKOLENS ÅRSPLAN & TILSKUDSUGER (LANGE KURSER, KORTE KURSER & SCENARIER)
  // ============================================================================
  getAnnualPlansMap() {
    if (!this.state.annualPlans) {
      this.state.annualPlans = createInitialAnnualPlans();
    }
    return this.state.annualPlans;
  }

  getAnnualPlanYearsSorted() {
    return Object.values(this.getAnnualPlansMap())
      .filter(p => p && !p._deleted)
      .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id));
  }

  async createAnnualPlanYear(startYearNum) {
    const map = this.getAnnualPlansMap();
    const yr = Number(startYearNum) || 2028;
    const id = `${yr}/${yr + 1}`;
    if (map[id] && !map[id]._deleted) return map[id];
    map[id] = buildEmptySchoolYearPlan(yr);
    this._persistLocal({ kind: 'annual_plans', entityId: id });
    this._markSaved();
    this._notify();
    return map[id];
  }

  async updateAnnualPlanMeta(yearId, metaUpdates, silent = true) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return;
    Object.assign(plan, metaUpdates, { updatedAt: new Date().toISOString() });
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    if (!silent) this._notify();
  }

  _getAnnualCoursesContainer(yearId, proposalId = null) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return { plan: null, target: null };
    if (!proposalId) return { plan, target: plan };
    const prop = (plan.proposals || []).find(p => p.id === proposalId) || null;
    return { plan, target: prop };
  }

  async addAnnualPlanCourse(yearId, proposalId = null, courseData = {}) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target) return null;
    if (!Array.isArray(target.courses)) target.courses = [];
    const nowIso = new Date().toISOString();
    const startYear = (plan.startDate || '2027-08-01').slice(0, 4);
    const endYear = (plan.endDate || '2028-07-31').slice(0, 4);
    const cType = courseData.courseType || 'short';
    const defStart = cType === 'short' ? `${endYear}-07-03` : `${startYear}-08-09`;
    const defEnd = cType === 'short' ? `${endYear}-07-09` : `${startYear}-12-19`;

    const created = {
      id: `apc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: courseData.title || (cType === 'short' ? 'Nyt kort højskolekursus' : cType === 'commercial' ? 'Øvrigt kursus / Udlejning' : 'Nyt højskolekursus'),
      courseType: cType,
      startDate: courseData.startDate || defStart,
      endDate: courseData.endDate || defEnd,
      weekSplitMode: 'rolling',
      breakStart: '',
      breakEnd: '',
      breakNote: '',
      priceBoardWeekly: cType === 'short' ? 5195 : 2095,
      priceDayWeekly: cType === 'short' ? 3995 : 1465,
      expectedStudents: cType === 'short' ? 45 : 100,
      linkedSemesterId: '',
      notes: '',
      ...courseData,
      updatedAt: nowIso
    };
    target.courses.push(created);
    target.updatedAt = nowIso;
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
    return created;
  }

  async updateAnnualPlanCourse(yearId, proposalId = null, courseId, updates, silent = false) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target || !Array.isArray(target.courses)) return;
    const idx = target.courses.findIndex(c => c.id === courseId);
    if (idx === -1) return;
    const nowIso = new Date().toISOString();
    target.courses[idx] = { ...target.courses[idx], ...updates, updatedAt: nowIso };
    target.updatedAt = nowIso;
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteAnnualPlanCourse(yearId, proposalId = null, courseId) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target || !Array.isArray(target.courses)) return;
    const nowIso = new Date().toISOString();
    stampTombstone(plan, courseId, nowIso);
    target.courses = target.courses.filter(c => c.id !== courseId);
    target.updatedAt = nowIso;
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
  }

  // === ÅRSPLAN-FORSLAG / SCENARIER ===
  async createAnnualPlanProposal(yearId, name = '', sourceProposalId = null) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return null;
    if (!Array.isArray(plan.proposals)) plan.proposals = [];
    const srcCourses = sourceProposalId
      ? ((plan.proposals.find(p => p.id === sourceProposalId)?.courses) || plan.courses || [])
      : (plan.courses || []);
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const created = {
      id: `approp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: (name || '').trim() || `Forslag ${plan.proposals.length + 1}`,
      authorInitials: uMeta.initials,
      updatedAt: nowIso,
      notes: '',
      courses: JSON.parse(JSON.stringify(srcCourses))
    };
    plan.proposals.push(created);
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
    return created;
  }

  async updateAnnualPlanProposalMeta(yearId, proposalId, updates, silent = true) {
    const plan = this.getAnnualPlansMap()[yearId];
    const prop = (plan?.proposals || []).find(p => p.id === proposalId);
    if (!plan || !prop) return;
    const nowIso = new Date().toISOString();
    Object.assign(prop, updates, { updatedAt: nowIso });
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteAnnualPlanProposal(yearId, proposalId) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan || !Array.isArray(plan.proposals)) return;
    stampTombstone(plan, proposalId);
    plan.proposals = plan.proposals.filter(p => p.id !== proposalId);
    plan.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
  }

  async activateAnnualPlanProposal(yearId, proposalId) {
    const plan = this.getAnnualPlansMap()[yearId];
    const prop = (plan?.proposals || []).find(p => p.id === proposalId);
    if (!plan || !prop) return false;
    const nowIso = new Date().toISOString();
    const uMeta = this._getUserMeta();

    // Gem tidligere gældende som backup-forslag hvis det adskiller sig
    const prevCourses = plan.courses || [];
    if (prevCourses.length > 0 && JSON.stringify(prevCourses) !== JSON.stringify(prop.courses || [])) {
      plan.proposals.push({
        id: `approp-prev-${Date.now().toString(36)}`,
        name: `Tidligere gældende (${new Date().toLocaleDateString('da-DK')})`,
        authorInitials: uMeta.initials,
        updatedAt: nowIso,
        notes: 'Automatisk gemt ved aktivering af nyt årsplan-forslag',
        courses: JSON.parse(JSON.stringify(prevCourses))
      });
    }
    plan.courses = JSON.parse(JSON.stringify(prop.courses || []));
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
    return true;
  }

  /**
   * Skyder kurserne fra en Årsplan direkte ind på datoerne i den tværgående Årskalender (`masterCalendar`),
   * så Ankomst, Afslutning, Korte højskolekurser og Øvrige kurser står synligt i kalenderen!
   */
  async syncAnnualPlanToMasterCalendar(yearId, proposalId = null) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target) return 0;
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    let writtenDays = 0;

    for (const c of (target.courses || [])) {
      if (!c.startDate || !c.endDate || c.endDate < c.startDate) continue;
      if (c.courseType === 'long' || c.courseType === 'medium') {
        // Skriv Ankomst og Sidste dag på 🔵 VIH (uden at overskrive alle de mellemliggende ugers temaer)
        await this.updateMasterCalendarVihDetail({
          startIso: c.startDate,
          endIso: c.startDate,
          title: `Ankomst / Start: ${c.title.split('—')[0].trim()}`,
          category: 'hus_praktisk',
          status: 'confirmed',
          audience: 'all'
        });
        await this.updateMasterCalendarVihDetail({
          startIso: c.endDate,
          endIso: c.endDate,
          title: `Sidste dag / Afslutning: ${c.title.split('—')[0].trim()}`,
          category: 'hus_praktisk',
          status: 'confirmed',
          audience: 'all'
        });
        writtenDays += 2;
      } else if (c.courseType === 'short') {
        // Korte sommer-/ugekurser skrives på alle deres kursusdage (samler flere parallelle korte kurser samme dag på én pæn linje!)
        const dates = enumerateIsoDates(c.startDate, c.endDate, 21);
        const cleanShortName = c.title.replace(/\s*\([^)]*Uge\s*\d+[^)]*\)\s*/gi, '').trim();
        for (const iso of dates) {
          const existing = (!cal.days?.[iso]?.vih?._cleared && cal.days?.[iso]?.vih?.title) ? cal.days[iso].vih.title : '';
          let nextTitle = `Kort kursus: ${cleanShortName}`;
          if (existing && existing.startsWith('Kort kursus:') && !existing.includes(cleanShortName)) {
            nextTitle = `${existing} + ${cleanShortName}`;
          } else if (existing && !existing.startsWith('Kort kursus:')) {
            continue; // Respektér eksisterende sær-event
          }
          await this.updateMasterCalendarVihDetail({
            startIso: iso,
            endIso: iso,
            title: nextTitle,
            category: 'rejse_tema',
            status: 'confirmed',
            audience: 'all'
          });
          writtenDays++;
        }
      } else if (c.courseType === 'commercial') {
        const dates = enumerateIsoDates(c.startDate, c.endDate, 30);
        for (const iso of dates) {
          await this.upsertMasterCalendarCell(iso, 'kursus', c.title, true);
          writtenDays++;
        }
      }
    }

    this._persistLocal({ kind: 'master_calendar' });
    this._markSaved();
    this._notify();
    return writtenDays;
  }

  /**
   * Opretter (eller opdaterer start/slutdato på) en Indholdsplan-semesterskal ud fra et langt kursus i Årsplanen!
   */
  async syncOrCreateSemesterFromAnnualCourse(yearId, proposalId = null, courseId) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    const course = (target?.courses || []).find(c => c.id === courseId);
    if (!plan || !course || !course.startDate || !course.endDate) return null;

    const sMo = Number(course.startDate.slice(5, 7));
    const sYr = course.startDate.slice(0, 4);
    const semCode = (course.linkedSemesterId || `${sMo >= 7 ? 'E' : 'F'}${sYr}`).trim().toUpperCase();

    if (this.state.semesters[semCode]) {
      // Opdatér start- og slutdato på det eksisterende semester
      const existingSem = this.state.semesters[semCode];
      existingSem.startDate = course.startDate;
      existingSem.endDate = course.endDate;
      course.linkedSemesterId = semCode;
      this._persistLocal();
      this._markSaved();
      this._notify();
      return { action: 'updated', semId: semCode };
    }

    // Klon fra F2027 som skabelon med nye start-/slutdatoer og kursustitel
    const templateSem = this.state.semesters.F2027 || Object.values(this.state.semesters)[0];
    const cloned = JSON.parse(JSON.stringify(templateSem));
    const startWk = getIsoWeekNumber(course.startDate) || 1;
    const endWk = getIsoWeekNumber(course.endDate) || 25;
    const diffDays = Math.max(7, Math.round((new Date(course.endDate) - new Date(course.startDate)) / 86400000) + 1);
    const approxWeeksCount = Math.max(12, Math.min(28, Math.ceil(diffDays / 7)));

    cloned.id = semCode;
    cloned.title = course.title.split('—')[0].trim() || semCode;
    cloned.startDate = course.startDate;
    cloned.endDate = course.endDate;
    cloned.totalWeeks = approxWeeksCount;
    cloned.snapshots = [];
    cloned.viggoSyncedDates = {};

    // Byg ren ugerække ud fra kursets startdato
    const newWeeks = [];
    const curMon = new Date(course.startDate + 'T00:00:00Z');
    const dow = curMon.getUTCDay() || 7;
    curMon.setUTCDate(curMon.getUTCDate() - (dow - 1));
    for (let i = 0; i < approxWeeksCount; i++) {
      const iso = curMon.toISOString().slice(0, 10);
      const wk = getIsoWeekNumber(iso);
      newWeeks.push({
        week: wk,
        kind: i === 0 || i === approxWeeksCount - 1 ? 'temauge' : 'normal',
        title: i === 0 ? 'INTROUGE' : i === approxWeeksCount - 1 ? 'OUTROUGE' : 'NORMAL',
        teachingDays: i === 0 ? 4 : 5,
        teachingHours: i === 0 ? 18 : 26.8,
        ubakHours: i === 0 ? 14 : 15,
        overnightNights: 0,
        flyttedag: false,
        notes: ''
      });
      curMon.setUTCDate(curMon.getUTCDate() + 7);
    }
    cloned.weeks = newWeeks;
    cloned.specialWeeks = [];
    cloned.offerings = (cloned.offerings || []).map(o => ({
      ...o,
      id: `${semCode.toLowerCase()}-${o.id.replace(/^[ef]\d{4}-/i, '')}`,
      lessons: [],
      todos: [],
      revisions: []
    }));

    cloned._isStub = false;
    this.state.semesters[semCode] = cloned;
    this._semesterCatalog[semCode] = buildSemesterCatalogEntry(cloned);
    await idbStorage.putRecord('semesters', cloned);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      await this._saveWholeSemesterToFirestore(cloned);
    }
    course.linkedSemesterId = semCode;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    this._notify();
    return { action: 'created', semId: semCode, startWk, endWk };
  }

  async resetDemoData() {
    try {
      localStorage.removeItem(STORAGE_KEY);
      for (const oldKey of LEGACY_KEYS) localStorage.removeItem(oldKey);
    } catch {}
    await idbStorage.clearAllStores();
    const seeds = await loadSeedsLazy();
    const fresh = migrateAndNormalizeState(null, seeds);
    this._semesterCatalog = { F2027: buildSemesterCatalogEntry(fresh.semesters.F2027) };
    this.state = fresh;
    this.currentSemesterId = 'F2027';
    this.currentUser = this.state.teachers[0];
    await idbStorage.putRecord('semesters', fresh.semesters.F2027);
    this._persistGlobalsToIdb(true);
    this._notify('local');
  }
}

export const store = new IndholdsplanStore();
