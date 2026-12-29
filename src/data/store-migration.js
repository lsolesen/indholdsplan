/**
 * Skemamigrering, datanormalisering og doven (lazy) indlæsning af seed-data (src/data/).
 * Udskilt fra `store.js` for at adskille opstartsmigrering fra den daglige Firestore/IndexedDB-store.
 */

import { computeVisualScheduleStats } from '../domain/calendar-engine.js';
import { pruneCourseRevisions } from '../domain/revision-utils.js';
import { DISRUPTION_PALETTE } from '../domain/schedule-palette.js';
import { healSemesterIntegrity, healShortCourseYearIntegrity } from '../domain/semester-integrity.js';
import { createInitialAnnualPlans } from './seed-aarsplan.js';
import { createInitialShortCourseYears } from './seed-short-courses.js';
import {
  mergeAnnualPlansGranular,
  mergeMasterCalendarsGranular,
  mergeShortCourseYearGranular
} from './sync-engine.js';

export const SCHEMA_VERSION = 42;

function timeToMin(t) {
  const [h, m] = (t || '08:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Beregner ugens effektive UV-timer, UBAK og hele dage —
 * ignorerer overskrevne normal-moduler (`_isOverwritten`) og fratrækker måltidspause-overlap (`_mealOverlapMin`)!
 */
export function calcScheduleStats(schedule, baseSchedule = null, semester = null, weekObj = null) {
  return computeVisualScheduleStats(
    schedule,
    ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'],
    baseSchedule,
    null,
    semester,
    weekObj
  );
}

export function deriveSlotsFromBaseSchedule(schedule) {
  const dayMap = { man: 1, tir: 2, ons: 3, tor: 4, fre: 5 };
  const slots = { idraet_b1: [], idraet_b2: [], kompetence: [], inspiration: [], dgl: [], faelles: [] };
  for (const item of schedule || []) {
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
    else if (
      [
        'morgensamling',
        'connected',
        'fællessang',
        'fælles rytme',
        'højskoleaften',
        'fællesmøde',
        'teammøde',
        'buffer'
      ].some((k) => t.includes(k))
    ) {
      slots.faelles.push(slot);
    }
  }
  return slots;
}

/** @type {Promise<{ createInitialSeed: () => any, createInitialMasterCalendar: () => any }> | null} */
let _cachedSeedsPromise = null;

/**
 * @param {string} fileName
 * @returns {string}
 */
function resolvePublicSeedUrl(fileName) {
  const rawBase = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${base}seeds/${fileName}`;
}

/**
 * @param {string} fileName
 * @returns {Promise<string>}
 */
async function fetchSeedJsonText(fileName) {
  const url = resolvePublicSeedUrl(fileName);
  const res = await fetch(url);
  if (!res || !res.ok) {
    throw new Error(`Kunne ikke hente seed-fil (${url}): HTTP ${res ? res.status : 'ukendt'}`);
  }
  const text = await res.text();
  JSON.parse(text);
  return text;
}

export async function loadSeedsLazy() {
  if (!_cachedSeedsPromise) {
    _cachedSeedsPromise = Promise.all([
      fetchSeedJsonText('f2027.json'),
      fetchSeedJsonText('master-calendar.json')
    ])
      .then(([f27Text, calText]) => ({
        createInitialSeed: () => JSON.parse(f27Text),
        createInitialMasterCalendar: () => JSON.parse(calText)
      }))
      .catch((err) => {
        _cachedSeedsPromise = null;
        throw err;
      });
  }
  return _cachedSeedsPromise;
}

export function migrateAndNormalizeState(rawState, seeds) {
  const seed = seeds.createInitialSeed();
  if (!rawState || typeof rawState !== 'object' || !rawState.semesters) {
    const initialAnnual = seed.annualPlans || createInitialAnnualPlans();
    return {
      ...seed,
      annualPlans: initialAnnual,
      shortCourseYears: createInitialShortCourseYears(initialAnnual),
      schemaVersion: SCHEMA_VERSION
    };
  }

  const st = JSON.parse(JSON.stringify(rawState));
  st.settings = { ...seed.settings, ...(st.settings || {}) };
  if (!Array.isArray(st.teachers) || st.teachers.length === 0) {
    st.teachers = seed.teachers;
  }

  const seedF27 = seed.semesters.F2027;
  if (st.shortCourseYears && typeof st.shortCourseYears === 'object') {
    for (const scYr of Object.values(st.shortCourseYears)) {
      healShortCourseYearIntegrity(scYr);
    }
  }
  for (const sem of Object.values(st.semesters)) {
    healSemesterIntegrity(sem);
    if (!Array.isArray(sem.periods) || sem.periods.length === 0) sem.periods = seedF27.periods;
    if (!sem.groupMeta) sem.groupMeta = seedF27.groupMeta;
    if (!sem.schoolDocs) sem.schoolDocs = seedF27.schoolDocs;
    if (!Array.isArray(sem.lawChecklist)) sem.lawChecklist = seedF27.lawChecklist;
    for (const lw of sem.lawChecklist || []) {
      if (lw && lw.id === 'law-15' && lw.targetView === 'teachers') {
        lw.targetView = 'courseteachers';
      }
    }
    if (!Array.isArray(sem.flyttedage)) sem.flyttedage = [];
    if (!Array.isArray(sem.checklist)) sem.checklist = [];
    if (!sem.viggoSyncedDates) sem.viggoSyncedDates = {};

    sem.checklist = sem.checklist.map((c) => ({
      ...c,
      week: Number(c.week || 2),
      weekEnd: Math.max(Number(c.week || 2), Number(c.weekEnd || c.week || 2))
    }));

    // Genberegn uge-timer på uger med overrideSchedule så gammel dobbelttælling (fx 36.4 t.) rettes automatisk!
    const tpls = sem.scheduleTemplates || [];
    const defBase = tpls[0]?.schedule || sem.baseSchedule || [];
    for (const w of sem.weeks || []) {
      if (w.kind === 'normal' && Array.isArray(w.overrideSchedule) && w.overrideSchedule.length > 0) {
        const wBase = tpls.find((t) => t.id === w.scheduleTemplateId)?.schedule || defBase;
        const stats = calcScheduleStats(w.overrideSchedule, wBase, sem, w);
        w.teachingHours = stats.hours;
        w.ubakHours = stats.ubakHours;
        w.teachingDays = Math.max(1, stats.daysCount);
      }
    }

    if (Array.isArray(sem.offerings)) {
      const legacyMorgenIdx = sem.offerings.findIndex(
        (o) => o.id === 'f2027-faelles-morgen' || o.title === 'Morgensamling & Connected'
      );
      const hasConnected = sem.offerings.some(
        (o) => o.title === 'Connected' || o.scheduleBlockTitle === 'Connected'
      );
      if (legacyMorgenIdx !== -1 && !hasConnected) {
        const leg = sem.offerings[legacyMorgenIdx];
        const connLessons = [];
        const morgLessons = [];
        for (const l of leg.lessons || []) {
          const isConn =
            (l.title || '').toLowerCase().includes('connected') ||
            (l.date && new Date(`${l.date}T12:00:00Z`).getUTCDay() === 3);
          if (isConn) connLessons.push(l);
          else morgLessons.push(l);
        }
        leg.title = 'Morgensamling';
        leg.scheduleBlockTitle = 'Morgensamling';
        leg.lessons = morgLessons;

        const seedConn = seedF27.offerings.find((o) => o.id === 'f2027-faelles-connected');
        if (seedConn) {
          sem.offerings.splice(legacyMorgenIdx + 1, 0, {
            ...JSON.parse(JSON.stringify(seedConn)),
            lessons: connLessons.length > 0 ? connLessons : seedConn.lessons
          });
        }
      }

      // Hvis der kun ligger 1 DGL-hold fra ældre seed, tilføj Hold 2 og Hold 3 så parallelle DGL-hold kan opleves
      const dglOfferings = sem.offerings.filter((o) => o.group === 'dgl');
      if (sem.id === 'F2027' && dglOfferings.length === 1) {
        for (const extraId of ['f2027-dgl-hold2', 'f2027-dgl-hold3']) {
          const seedExtra = seedF27.offerings.find((o) => o.id === extraId);
          if (seedExtra && !sem.offerings.some((o) => o.id === extraId)) {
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
        if (Array.isArray(o.revisions)) {
          o.revisions = pruneCourseRevisions(o.revisions);
        }
        if (!Array.isArray(o.todos)) o.todos = [];
        if (!o.fieldTimestamps) o.fieldTimestamps = {};
      }
    }
  }

  const existingTeacherIds = new Set((st.teachers || []).map((t) => t.id));
  for (const seedT of seed.teachers) {
    if (!existingTeacherIds.has(seedT.id)) {
      st.teachers.push(JSON.parse(JSON.stringify(seedT)));
    }
  }

  const f27 = st.semesters?.F2027;
  if (f27) {
    for (const docKey of [
      'purposeAndValues',
      'pedagogicalCommunity',
      'guidanceAndMentors',
      'internalNotes'
    ]) {
      const curVal = f27.schoolDocs?.[docKey] || '';
      const seedVal = seedF27.schoolDocs?.[docKey] || '';
      if (curVal.length < 900 && seedVal.length > curVal.length) {
        f27.schoolDocs[docKey] = seedVal;
      }
    }
    for (const gKey of Object.keys(seedF27.groupMeta || {})) {
      if (!f27.groupMeta[gKey]) {
        f27.groupMeta[gKey] = JSON.parse(JSON.stringify(seedF27.groupMeta[gKey]));
      } else if (
        (f27.groupMeta[gKey].description || '').length < 700 &&
        (seedF27.groupMeta[gKey].description || '').length > (f27.groupMeta[gKey].description || '').length
      ) {
        f27.groupMeta[gKey].description = seedF27.groupMeta[gKey].description;
      }
    }

    const curOffById = new Map((f27.offerings || []).map((o) => [o.id, o]));
    for (const seedOff of seedF27.offerings) {
      const existing = curOffById.get(seedOff.id);
      if (!existing) {
        f27.offerings.push(JSON.parse(JSON.stringify(seedOff)));
      } else {
        if (
          (!existing.purpose || existing.purpose.length < 280) &&
          seedOff.purpose.length > (existing.purpose || '').length
        ) {
          existing.purpose = seedOff.purpose;
        }
        if (
          (!existing.ubakExamples || existing.ubakExamples.length < 280) &&
          seedOff.ubakExamples.length > (existing.ubakExamples || '').length
        ) {
          existing.ubakExamples = seedOff.ubakExamples;
        }
        if (
          (!existing.practiceStory || existing.practiceStory.length < 280) &&
          seedOff.practiceStory.length > (existing.practiceStory || '').length
        ) {
          existing.practiceStory = seedOff.practiceStory;
        }
        if (!existing.internalNotes && seedOff.internalNotes) {
          existing.internalNotes = seedOff.internalNotes;
        }
      }
    }

    if (!Array.isArray(f27.specialWeeks)) f27.specialWeeks = [];
    const curSwById = new Map(f27.specialWeeks.map((s) => [s.id, s]));
    for (const seedSw of seedF27.specialWeeks) {
      if (seedSw.id === 'sw-udfordring' && curSwById.has('sw-paaske') && !curSwById.has('sw-udfordring')) {
        const oldP = curSwById.get('sw-paaske');
        if (!oldP.schedule || oldP.schedule.length === 0) {
          const pIdx = f27.specialWeeks.findIndex((x) => x.id === 'sw-paaske');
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
        if (
          (!exSw.purpose || exSw.purpose.length < 220) &&
          (seedSw.purpose || '').length > (exSw.purpose || '').length
        ) {
          exSw.purpose = seedSw.purpose;
        }
      }
    }
    f27.specialWeeks.sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));

    const curChkIds = new Set((f27.checklist || []).map((c) => c.id));
    const curChkTitles = new Set((f27.checklist || []).map((c) => (c.title || '').toLowerCase().trim()));
    for (const seedChk of seedF27.checklist) {
      if (!curChkIds.has(seedChk.id) && !curChkTitles.has(seedChk.title.toLowerCase().trim())) {
        f27.checklist.push(JSON.parse(JSON.stringify(seedChk)));
      }
    }
    f27.checklist = f27.checklist.map((c) => ({ sourceType: 'general', sourceId: '', ...c }));
    f27.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));

    // v25: Tilføj startTime, endTime, links & modul-content på specialWeeks + opgradér Gensynsweekend fra "fridag" til alternativt program!
    const seedSwMap = new Map((seedF27.specialWeeks || []).map((s) => [s.id, s]));
    for (const sw of f27.specialWeeks || []) {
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
        const refBlkMap = new Map(sRef.schedule.map((b) => [b.id, b]));
        for (const blk of sw.schedule) {
          if (!blk.content && refBlkMap.get(blk.id)?.content) {
            blk.content = refBlkMap.get(blk.id).content;
          }
          if (!Array.isArray(blk.links)) blk.links = [];
        }
      }
    }
    for (const w of f27.weeks || []) {
      if (w.week === 7 && !w.offDays) {
        w.offDays = { fre: { mode: 'off_day', label: 'Restitutionsfredag' } };
      }
      // Hvis Uge 18 stod med gammel 'Gensynsweekend' som offDay, lad i stedet det nye sw-gensyn (Alternativt program) styre fredagen!
      if (
        w.week === 18 &&
        w.offDays &&
        (w.offDays.fre === 'Gensynsweekend' || w.offDays.fre?.label === 'Gensynsweekend')
      ) {
        if ((f27.specialWeeks || []).some((s) => s.id === 'sw-gensyn')) {
          delete w.offDays.fre;
        }
      }
      if (w.kind === 'normal') {
        const wBase =
          (f27.scheduleTemplates || []).find((t) => t.id === w.scheduleTemplateId)?.schedule ||
          f27.scheduleTemplates?.[0]?.schedule ||
          f27.baseSchedule ||
          [];
        const effStats = calcScheduleStats(
          w.overrideSchedule || wBase,
          w.overrideSchedule ? wBase : null,
          f27,
          w
        );
        w.teachingHours = effStats.hours;
        w.ubakHours = effStats.ubakHours;
        w.teachingDays = Math.max(1, effStats.daysCount);
      }
    }
    // Opgradér relative offsets på kendte touchpoints hvis de endnu ikke har timingMode
    const seedChkMap = new Map((seedF27.checklist || []).map((c) => [c.id, c]));
    f27.checklist = f27.checklist.map((c) => {
      const sc = seedChkMap.get(c.id);
      if (sc && sc.timingMode === 'relative' && !c.timingMode) {
        return {
          ...c,
          timingMode: 'relative',
          relOffsetStart: sc.relOffsetStart,
          relOffsetEnd: sc.relOffsetEnd
        };
      }
      return c;
    });
  }

  if (f27) {
    for (const docKey of ['teachingLanguage', 'teachersStatement']) {
      const curVal = f27.schoolDocs?.[docKey] || '';
      const seedVal = seedF27.schoolDocs?.[docKey] || '';
      if (curVal.length < 40 && seedVal) f27.schoolDocs[docKey] = seedVal;
    }
    for (const lw of f27.lawChecklist || []) {
      if (lw.id === 'law-14') lw.targetView = 'about';
    }
    for (const off of f27.offerings || []) {
      if (off.id === 'f2027-p1-adventure360' && off.todos.length === 0) {
        const seedAdv = (seedF27.offerings || []).find((x) => x.id === 'f2027-p1-adventure360');
        if (seedAdv?.todos?.length) off.todos = JSON.parse(JSON.stringify(seedAdv.todos));
      }
    }
    f27.checklist = (f27.checklist || []).filter(
      (c) => c.id !== 'chk-adv360-mad1' && c.id !== 'chk-adv360-mad2'
    );
  }
  if (st.settings && Array.isArray(st.settings.customDisruptionPalette)) {
    const hasTeamdyst = st.settings.customDisruptionPalette.some((x) => /teamdyst/i.test(x.title || ''));
    const hasFaelles = st.settings.customDisruptionPalette.some((x) => /fællesskab/i.test(x.title || ''));
    if (!hasTeamdyst)
      st.settings.customDisruptionPalette.unshift(JSON.parse(JSON.stringify(DISRUPTION_PALETTE[0])));
    if (!hasFaelles)
      st.settings.customDisruptionPalette.splice(1, 0, JSON.parse(JSON.stringify(DISRUPTION_PALETTE[1])));
  }

  // v29: First-class Tværgående Årskalender (`st.masterCalendar` for VIH · VIES · KURSUS + Helligdage 2026–2030) + Kalender-kun roller
  const seedCal = seeds.createInitialMasterCalendar();
  if (!st.masterCalendar) {
    st.masterCalendar = seedCal;
  } else {
    st.masterCalendar = mergeMasterCalendarsGranular(seedCal, st.masterCalendar);
  }
  if (f27 && Array.isArray(st.masterCalendar?.holidays)) {
    const hMap = new Map((f27.holidays || []).map((h) => [h.date, h]));
    for (const mh of st.masterCalendar.holidays) {
      if (mh.date && mh.date.startsWith('2027') && !hMap.has(mh.date)) {
        hMap.set(mh.date, { ...mh });
      }
    }
    f27.holidays = [...hMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  // Tilføj VIES & Kursus kalender-adgang konti i brugerlisten så tværgående kalender-login kan testes direkte
  const calUsers = [
    {
      id: 'kalender@vies.dk',
      name: 'VIES Kalender',
      initials: 'VIES',
      employment: 'fast',
      role: 'calendar_vies',
      archived: false
    },
    {
      id: 'kursus@vih.dk',
      name: 'Kursuscenter Kalender',
      initials: 'KURS',
      employment: 'fast',
      role: 'calendar_kursus',
      archived: false
    }
  ];
  for (const cu of calUsers) {
    if (!st.teachers.some((t) => t.id === cu.id)) {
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

  const seedShortYears = createInitialShortCourseYears(st.annualPlans);
  if (!st.shortCourseYears || typeof st.shortCourseYears !== 'object') {
    st.shortCourseYears = seedShortYears;
  } else {
    const mergedShort = { ...st.shortCourseYears };
    for (const [yId, seedYr] of Object.entries(seedShortYears)) {
      mergedShort[yId] = mergedShort[yId] ? mergeShortCourseYearGranular(seedYr, mergedShort[yId]) : seedYr;
    }
    st.shortCourseYears = mergedShort;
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
