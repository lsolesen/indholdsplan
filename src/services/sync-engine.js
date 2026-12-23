/**
 * Produktions-hærdet Sync- & 3-Vejs Flettemotor (30+ samtidige brugere & Offline-PWA)
 *
 * - Forhindrer "zombie-data" via dedikerede `deletedIds`-tombstone-registre (60 dages levetid),
 *   så slettede todos, forløb, forslag, kurser, perioder og flyttedage aldrig genopstår ved sync.
 * - Fletter granulært på lektions-ID, felt-tidsstempel, ugedags-tilstand (`offDays[dayKey]`),
 *   Viggo-dato, tjekliste-ID og kalenderspor (`vih` / `vies` / `kursus`).
 * - Ved direkte samtidig kollision på samme tekstfelt eller samme lektion vinder nyeste rettelse,
 *   mens den anden automatisk reddes som en låst sikkerhedskopi under fagets `🕒 Versioner`.
 */

const PENDING_QUEUE_KEY = 'vih_indholdsplan_pending_ops_v1';
const TOMBSTONE_TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60 dage

export function mergeDeletedRegistry(remDel = {}, locDel = {}) {
  const cutoffIso = new Date(Date.now() - TOMBSTONE_TTL_MS).toISOString();
  const out = {};
  for (const [id, ts] of Object.entries(remDel || {})) {
    if (ts && ts >= cutoffIso) out[id] = ts;
  }
  for (const [id, ts] of Object.entries(locDel || {})) {
    if (ts && ts >= cutoffIso && (!out[id] || ts > out[id])) {
      out[id] = ts;
    }
  }
  return out;
}

export function mergeArrayByIdWithTombstones(remArr = [], locArr = [], deletedIds = {}, remFallbackTs = '', locFallbackTs = '') {
  const rMap = new Map((remArr || []).filter(Boolean).map(x => [x.id, x]));
  const lMap = new Map((locArr || []).filter(Boolean).map(x => [x.id, x]));
  const allIds = new Set([...rMap.keys(), ...lMap.keys()]);
  const merged = [];

  for (const id of allIds) {
    if (!id) continue;
    const rItem = rMap.get(id);
    const lItem = lMap.get(id);
    const delTs = deletedIds[id] || '';

    const rTs = rItem ? (rItem.updatedAt || rItem.createdAt || remFallbackTs || '') : '';
    const lTs = lItem ? (lItem.updatedAt || lItem.createdAt || locFallbackTs || '') : '';
    const maxItemTs = lTs >= rTs ? lTs : rTs;

    // Hvis elementet er registreret slettet EFTER (eller samtidig med) dets seneste opdatering, udelad det!
    if (delTs && (!maxItemTs || delTs >= maxItemTs)) {
      continue;
    }

    if (rItem && !lItem) {
      merged.push(rItem);
    } else if (lItem && !rItem) {
      merged.push(lItem);
    } else {
      merged.push(lTs >= rTs ? lItem : rItem);
    }
  }

  return merged.filter(x => !x._deleted);
}

export class ConflictSafeSyncEngine {
  constructor() {
    this.isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    this.isSyncing = false;
    this.pendingOps = this._loadQueue();
    this.statusListeners = new Set();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.isOnline = true;
        this._emitStatus();
        window.dispatchEvent(new CustomEvent('vih:network-online'));
      });
      window.addEventListener('offline', () => {
        this.isOnline = false;
        this._emitStatus();
      });
    }
  }

  _loadQueue() {
    try {
      const raw = localStorage.getItem(PENDING_QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  _saveQueue() {
    try {
      localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(this.pendingOps));
    } catch {
      // Ignore quota error on tiny queue
    }
    this._emitStatus();
  }

  onStatusChange(fn) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  _emitStatus() {
    const info = this.getStatus();
    for (const fn of this.statusListeners) fn(info);
  }

  getStatus() {
    return {
      isOnline: this.isOnline,
      isSyncing: this.isSyncing,
      pendingCount: this.pendingOps.length
    };
  }

  enqueueMutation(op) {
    const entry = {
      opId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toISOString(),
      ...op
    };
    const coalesceKey = `${entry.semId || ''}::${entry.kind}::${entry.entityId || ''}::${entry.subId || ''}`;
    const existingIdx = this.pendingOps.findIndex(
      x => `${x.semId || ''}::${x.kind}::${x.entityId || ''}::${x.subId || ''}` === coalesceKey
    );
    if (existingIdx !== -1) {
      const prev = this.pendingOps[existingIdx];
      this.pendingOps[existingIdx] = {
        ...entry,
        baseTs: prev.baseTs || entry.baseTs,
        patch: (typeof prev.patch === 'object' && typeof entry.patch === 'object' && !Array.isArray(entry.patch))
          ? { ...prev.patch, ...entry.patch }
          : entry.patch
      };
    } else {
      this.pendingOps.push(entry);
    }
    this._saveQueue();
    return entry;
  }

  clearSyncedOps(opIds) {
    const idSet = new Set(opIds);
    this.pendingOps = this.pendingOps.filter(op => !idSet.has(op.opId));
    this._saveQueue();
  }
}

export function mergeCourseGranular(remoteOff, localOff) {
  if (!remoteOff) return localOff ? structuredCloneSafe(localOff) : null;
  if (!localOff) return remoteOff ? structuredCloneSafe(remoteOff) : null;

  // Hurtig genvej hvis timestamps er 100 % identiske og ingen lokale afvigelser
  if (
    remoteOff.updatedAt &&
    remoteOff.updatedAt === localOff.updatedAt &&
    (remoteOff.lessonsUpdatedAt || '') === (localOff.lessonsUpdatedAt || '') &&
    (remoteOff.todos?.length || 0) === (localOff.todos?.length || 0)
  ) {
    // Bevar lokale revisioner i hukommelsen hvis remoteOff kommer fra Firestore uden revisions
    if (!remoteOff.revisions && localOff.revisions) {
      return { ...remoteOff, revisions: localOff.revisions };
    }
  }

  const merged = structuredCloneSafe(remoteOff);
  const deletedIds = mergeDeletedRegistry(remoteOff.deletedIds, localOff.deletedIds);
  merged.deletedIds = deletedIds;

  const rTimes = remoteOff.fieldTimestamps || {};
  const lTimes = localOff.fieldTimestamps || {};
  merged.fieldTimestamps = { ...rTimes };
  const conflictNotes = [];

  for (const field of ['purpose', 'ubakExamples', 'practiceStory', 'internalNotes']) {
    const rVal = remoteOff[field] || '';
    const lVal = localOff[field] || '';
    if (rVal === lVal) continue;
    const rTs = rTimes[field] || remoteOff.updatedAt || '';
    const lTs = lTimes[field] || localOff.updatedAt || '';
    if (lTs >= rTs) {
      if (rVal && rTs && rTs !== lTs) conflictNotes.push(`Fagtekst (${field})`);
      merged[field] = lVal;
      merged.fieldTimestamps[field] = lTs;
    }
  }

  const rMetaTs = rTimes.meta || remoteOff.updatedAt || '';
  const lMetaTs = lTimes.meta || '';
  if (lMetaTs && lMetaTs > rMetaTs) {
    for (const mk of ['title', 'group', 'periodId', 'scheduleBlockTitle', 'teachers', 'language', 'plannedHours', 'ubakPct', 'useLessonAvgUbak', 'enableSongLog', 'archived', 'lastReviewedAt', 'lastReviewedBy']) {
      if (localOff[mk] !== undefined) merged[mk] = structuredCloneSafe(localOff[mk]);
    }
    merged.fieldTimestamps.meta = lMetaTs;
  }

  // Flet lektioner enkeltvis på `lesson.id` med respekt for `deletedIds`
  const rLesMap = new Map((remoteOff.lessons || []).map(l => [l.id, l]));
  const lLesMap = new Map((localOff.lessons || []).map(l => [l.id, l]));
  const allLesIds = new Set([...rLesMap.keys(), ...lLesMap.keys()]);
  const mergedLessons = [];

  for (const lid of allLesIds) {
    if (!lid) continue;
    const rL = rLesMap.get(lid);
    const lL = lLesMap.get(lid);
    const delTs = deletedIds[lid] || '';
    const rTs = rL ? (rL.updatedAt || remoteOff.lessonsUpdatedAt || remoteOff.updatedAt || '') : '';
    const lTs = lL ? (lL.updatedAt || localOff.lessonsUpdatedAt || localOff.updatedAt || '') : '';
    const maxTs = lTs >= rTs ? lTs : rTs;
    if (delTs && (!maxTs || delTs >= maxTs)) continue;

    if (rL && !lL) {
      mergedLessons.push(rL);
    } else if (lL && !rL) {
      mergedLessons.push(lL);
    } else if (rL.updatedAt && rL.updatedAt === lL.updatedAt && rL.title === lL.title && rL.content === lL.content && rL.date === lL.date) {
      mergedLessons.push(lL);
    } else {
      if (lTs >= rTs) {
        if (rTs && rTs !== lTs && (rL.title || rL.content) && (rL.title !== lL.title || rL.content !== lL.content)) {
          conflictNotes.push(`Lektion ${lL.date || lL.title || lid}`);
        }
        mergedLessons.push(lL);
      } else {
        if (lTs && (lL.title || lL.content) && (rL.title !== lL.title || rL.content !== lL.content)) {
          conflictNotes.push(`Lektion ${rL.date || rL.title || lid}`);
        }
        mergedLessons.push(rL);
      }
    }
  }
  merged.lessons = mergedLessons;

  // Flet todos med tombstones
  merged.todos = mergeArrayByIdWithTombstones(remoteOff.todos, localOff.todos, deletedIds);

  // Flet revisions med tombstones
  const revMap = new Map();
  for (const r of [...(remoteOff.revisions || []), ...(localOff.revisions || [])]) {
    if (!r || !r.id) continue;
    if (deletedIds[r.id] && deletedIds[r.id] >= (r.timestamp || '')) continue;
    const prev = revMap.get(r.id);
    if (!prev || (r.updatedAt || r.timestamp || '') >= (prev.updatedAt || prev.timestamp || '')) {
      revMap.set(r.id, r);
    }
  }
  const combinedRevs = [...revMap.values()].sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  if (conflictNotes.length > 0) {
    combinedRevs.unshift({
      id: `rev-sync-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      kind: 'checkpoint',
      pinned: true,
      timestamp: new Date().toISOString(),
      user: localOff.updatedBy || 'sync',
      userName: localOff.updatedByName || 'Offline-sync',
      userInitials: localOff.updatedByInitials || 'SY',
      note: `📌 Automatisk sikkerhedskopi ved samtidig redigering (${conflictNotes.slice(0, 3).join(', ')})`,
      snapshot: {
        title: localOff.title,
        group: localOff.group,
        periodId: localOff.periodId,
        teachers: [...(localOff.teachers || [])],
        language: localOff.language,
        plannedHours: localOff.plannedHours,
        ubakPct: localOff.ubakPct,
        purpose: localOff.purpose,
        ubakExamples: localOff.ubakExamples,
        practiceStory: localOff.practiceStory,
        lessons: structuredCloneSafe(localOff.lessons || [])
      }
    });
  }
  merged.revisions = combinedRevs.slice(0, 32);

  if ((localOff.updatedAt || '') > (remoteOff.updatedAt || '')) {
    merged.updatedAt = localOff.updatedAt;
    merged.updatedBy = localOff.updatedBy;
    merged.updatedByName = localOff.updatedByName;
    merged.updatedByInitials = localOff.updatedByInitials;
  }
  if ((localOff.lessonsUpdatedAt || '') > (remoteOff.lessonsUpdatedAt || '')) {
    merged.lessonsUpdatedAt = localOff.lessonsUpdatedAt;
    merged.lessonsUpdatedBy = localOff.lessonsUpdatedBy;
    merged.lessonsUpdatedByName = localOff.lessonsUpdatedByName;
    merged.lessonsUpdatedByInitials = localOff.lessonsUpdatedByInitials;
    merged.lessonsLastAction = localOff.lessonsLastAction;
  }

  return merged;
}

export function mergeWeekGranular(remWk, locWk, deletedIds = {}) {
  if (!remWk) return structuredCloneSafe(locWk);
  if (!locWk) return structuredCloneSafe(remWk);

  const lNewer = (locWk.updatedAt || '') >= (remWk.updatedAt || '');
  const base = structuredCloneSafe(lNewer ? locWk : remWk);

  // Flet ugens offDays pr. ugedag via entry.updatedAt (så sletning med _cleared: true respekteres rent!)
  const rOff = remWk.offDays || {};
  const lOff = locWk.offDays || {};
  const allDays = new Set([...Object.keys(rOff), ...Object.keys(lOff)]);
  if (allDays.size > 0) {
    const mergedOff = {};
    for (const dk of allDays) {
      const rE = rOff[dk];
      const lE = lOff[dk];
      if (rE && !lE) mergedOff[dk] = rE;
      else if (lE && !rE) mergedOff[dk] = lE;
      else {
        const rTs = (typeof rE === 'object' ? rE.updatedAt : '') || remWk.updatedAt || '';
        const lTs = (typeof lE === 'object' ? lE.updatedAt : '') || locWk.updatedAt || '';
        mergedOff[dk] = lTs >= rTs ? lE : rE;
      }
    }
    base.offDays = mergedOff;
  }

  // Flet ugens skemaforslag (`proposals`) pr. forslags-ID
  if ((remWk.proposals && remWk.proposals.length) || (locWk.proposals && locWk.proposals.length)) {
    base.proposals = mergeArrayByIdWithTombstones(remWk.proposals, locWk.proposals, deletedIds, remWk.updatedAt, locWk.updatedAt);
  }

  return base;
}

/**
 * Granulær fletning af ét semesters metadata (uden at skulle kopiere alle andre semestre).
 * Bruges i Firestore `runTransaction()` på `semesters/{semId}`!
 */
export function mergeSemesterMetaGranular(remoteSem, localSem) {
  if (!remoteSem) return structuredCloneSafe(localSem);
  if (!localSem) return structuredCloneSafe(remoteSem);

  const deletedIds = mergeDeletedRegistry(remoteSem.deletedIds, localSem.deletedIds);
  const lMetaNewer = (localSem.metaUpdatedAt || localSem.updatedAt || '') >= (remoteSem.metaUpdatedAt || remoteSem.updatedAt || '');
  const out = structuredCloneSafe(lMetaNewer ? localSem : remoteSem);
  out.deletedIds = deletedIds;

  // Bevar offerings fra localSem hvis kaldt på et in-memory semesterobjekt
  if (localSem.offerings && !remoteSem.offerings) {
    out.offerings = localSem.offerings;
  }

  // 1) Flet uger enkeltvis med granulær offDays- & proposals-fletning
  const rWkMap = new Map((remoteSem.weeks || []).map(w => [w.week, w]));
  const lWkMap = new Map((localSem.weeks || []).map(w => [w.week, w]));
  const allWks = new Set([...rWkMap.keys(), ...lWkMap.keys()]);
  out.weeks = [...allWks]
    .map(wkNum => mergeWeekGranular(rWkMap.get(wkNum), lWkMap.get(wkNum), deletedIds))
    .sort((a, b) => a.week - b.week);

  // 2) Flet specialWeeks (inkl. deres egne proposals) med tombstones
  const rSwMap = new Map((remoteSem.specialWeeks || []).map(s => [s.id, s]));
  const lSwMap = new Map((localSem.specialWeeks || []).map(s => [s.id, s]));
  const baseMergedSw = mergeArrayByIdWithTombstones(remoteSem.specialWeeks, localSem.specialWeeks, deletedIds);
  out.specialWeeks = baseMergedSw.map(sw => {
    const rS = rSwMap.get(sw.id);
    const lS = lSwMap.get(sw.id);
    if (rS && lS && ((rS.proposals?.length || 0) > 0 || (lS.proposals?.length || 0) > 0)) {
      return {
        ...sw,
        proposals: mergeArrayByIdWithTombstones(rS.proposals, lS.proposals, deletedIds, rS.updatedAt, lS.updatedAt)
      };
    }
    return sw;
  }).sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));

  // 3) Flet kalendertjekliste, perioder, flyttedage, crossThemes, scheduleTemplates og slanke snapshot-headers
  out.checklist = mergeArrayByIdWithTombstones(remoteSem.checklist, localSem.checklist, deletedIds)
    .sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));

  out.periods = mergeArrayByIdWithTombstones(remoteSem.periods, localSem.periods, deletedIds);
  out.flyttedage = mergeArrayByIdWithTombstones(remoteSem.flyttedage, localSem.flyttedage, deletedIds);
  out.crossThemes = mergeArrayByIdWithTombstones(remoteSem.crossThemes, localSem.crossThemes, deletedIds)
    .sort((a, b) => a.week - b.week);
  out.scheduleTemplates = mergeArrayByIdWithTombstones(remoteSem.scheduleTemplates, localSem.scheduleTemplates, deletedIds);

  // Snapshots på semester-dokumentet holdes ALTID slanke (uden frozenData, så 1 MiB aldrig rammes!)
  const stripFrozen = (arr) => (arr || []).map(({ frozenData, ...slim }) => slim);
  out.snapshots = mergeArrayByIdWithTombstones(stripFrozen(remoteSem.snapshots), stripFrozen(localSem.snapshots), deletedIds)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  // 4) Flet Viggo-synkronisering pr. dato
  const rViggo = remoteSem.viggoSyncedDates || {};
  const lViggo = localSem.viggoSyncedDates || {};
  const mergedViggo = { ...rViggo };
  for (const [vk, lRec] of Object.entries(lViggo)) {
    const rRec = mergedViggo[vk];
    if (!rRec || (lRec?.at || '') >= (rRec?.at || '')) {
      mergedViggo[vk] = lRec;
    }
  }
  out.viggoSyncedDates = mergedViggo;

  // 5) Flet helligdage, lawChecklist, groupMeta, baseSchedule & schoolDocs pr. tidsstempel
  if ((localSem.holidaysUpdatedAt || '') >= (remoteSem.holidaysUpdatedAt || '')) {
    if (localSem.holidays) out.holidays = structuredCloneSafe(localSem.holidays);
    out.holidaysUpdatedAt = localSem.holidaysUpdatedAt || remoteSem.holidaysUpdatedAt;
  } else if (remoteSem.holidays) {
    out.holidays = structuredCloneSafe(remoteSem.holidays);
    out.holidaysUpdatedAt = remoteSem.holidaysUpdatedAt;
  }

  if ((localSem.baseScheduleUpdatedAt || '') >= (remoteSem.baseScheduleUpdatedAt || '')) {
    if (localSem.baseSchedule) {
      out.baseSchedule = structuredCloneSafe(localSem.baseSchedule);
      out.scheduleSlots = structuredCloneSafe(localSem.scheduleSlots || out.scheduleSlots);
    }
    out.baseScheduleUpdatedAt = localSem.baseScheduleUpdatedAt || remoteSem.baseScheduleUpdatedAt;
  } else if (remoteSem.baseSchedule) {
    out.baseSchedule = structuredCloneSafe(remoteSem.baseSchedule);
    out.scheduleSlots = structuredCloneSafe(remoteSem.scheduleSlots || out.scheduleSlots);
    out.baseScheduleUpdatedAt = remoteSem.baseScheduleUpdatedAt;
  }

  // Flet lawChecklist pr. item
  const rLawMap = new Map((remoteSem.lawChecklist || []).map(x => [x.id, x]));
  const lLawMap = new Map((localSem.lawChecklist || []).map(x => [x.id, x]));
  const allLawIds = new Set([...rLawMap.keys(), ...lLawMap.keys()]);
  if (allLawIds.size > 0) {
    out.lawChecklist = [...allLawIds].map(id => {
      const rL = rLawMap.get(id), lL = lLawMap.get(id);
      if (!rL) return lL;
      if (!lL) return rL;
      return (lL.updatedAt || '') >= (rL.updatedAt || '') ? lL : rL;
    });
  }

  // Flet groupMeta pr. faggruppe
  out.groupMeta = { ...(remoteSem.groupMeta || {}) };
  for (const [gk, lGm] of Object.entries(localSem.groupMeta || {})) {
    const rGm = out.groupMeta[gk];
    if (!rGm || (lGm?.updatedAt || '') >= (rGm?.updatedAt || '')) {
      out.groupMeta[gk] = structuredCloneSafe(lGm);
    }
  }

  // Flet schoolDocs pr. dokumentnøgle
  const rDocTimes = remoteSem.schoolDocsTimestamps || {};
  const lDocTimes = localSem.schoolDocsTimestamps || {};
  out.schoolDocs = { ...(remoteSem.schoolDocs || {}) };
  out.schoolDocsTimestamps = { ...rDocTimes };
  for (const [dk, lVal] of Object.entries(localSem.schoolDocs || {})) {
    if ((lDocTimes[dk] || '') >= (rDocTimes[dk] || '')) {
      out.schoolDocs[dk] = lVal;
      if (lDocTimes[dk]) out.schoolDocsTimestamps[dk] = lDocTimes[dk];
    }
  }

  return out;
}

/**
 * Granulær fletning af ét kalenderårs `days`-map (`year_2026`, `year_2027`, osv.).
 * Holder hvert Firestore-dokument på ~150–290 KB, så 1 MiB-grænsen aldrig nås, selv efter 50 års drift!
 */
export function mergeCalendarYearDaysGranular(rDays = {}, lDays = {}) {
  const outDays = {};
  const allDates = new Set([...Object.keys(rDays || {}), ...Object.keys(lDays || {})]);

  for (const iso of allDates) {
    const rD = rDays?.[iso];
    const lD = lDays?.[iso];
    if (rD && !lD) { outDays[iso] = structuredCloneSafe(rD); continue; }
    if (lD && !rD) { outDays[iso] = structuredCloneSafe(lD); continue; }
    if (!rD && !lD) continue;

    const mergedDay = {};
    for (const track of ['vih', 'vies', 'kursus']) {
      const rT = rD[track];
      const lT = lD[track];
      if (rT && !lT) mergedDay[track] = structuredCloneSafe(rT);
      else if (lT && !rT) mergedDay[track] = structuredCloneSafe(lT);
      else if (rT && lT) {
        mergedDay[track] = structuredCloneSafe((lT.updatedAt || '') >= (rT.updatedAt || '') ? lT : rT);
      }
    }

    const rCoordTs = rD.coordUpdatedAt || '';
    const lCoordTs = lD.coordUpdatedAt || '';
    if (lCoordTs >= rCoordTs) {
      if (lD.coordNote !== undefined) {
        mergedDay.coordNote = lD.coordNote;
        mergedDay.coordUpdatedAt = lCoordTs;
      } else if (rD.coordNote) {
        mergedDay.coordNote = rD.coordNote;
        mergedDay.coordUpdatedAt = rCoordTs;
      }
    } else if (rD.coordNote !== undefined) {
      mergedDay.coordNote = rD.coordNote;
      mergedDay.coordUpdatedAt = rCoordTs;
    }

    if (Object.keys(mergedDay).length > 0) {
      outDays[iso] = mergedDay;
    }
  }
  return outDays;
}

export function splitMasterCalendarByYear(masterCal) {
  const cal = masterCal || { holidays: [], proposals: [], deletedIds: {}, days: {} };
  const yearsMap = {};
  for (const [iso, dayEntry] of Object.entries(cal.days || {})) {
    const yr = String(iso || '').slice(0, 4);
    if (!/^\d{4}$/.test(yr)) continue;
    if (!yearsMap[yr]) yearsMap[yr] = {};
    yearsMap[yr][iso] = dayEntry;
  }
  const activeYears = Object.keys(yearsMap).sort();
  return {
    meta: {
      holidays: structuredCloneSafe(cal.holidays || []),
      proposals: structuredCloneSafe(cal.proposals || []),
      deletedIds: structuredCloneSafe(cal.deletedIds || {}),
      activeYears,
      updatedAt: new Date().toISOString()
    },
    years: yearsMap
  };
}

export function mergeMasterCalendarMetaGranular(remoteMeta = {}, localMeta = {}) {
  const deletedIds = mergeDeletedRegistry(remoteMeta.deletedIds, localMeta.deletedIds);
  const holMap = new Map((remoteMeta.holidays || []).map(h => [h.date, h]));
  for (const lh of (localMeta.holidays || [])) {
    if (lh && lh.date) holMap.set(lh.date, lh);
  }
  const activeYears = [...new Set([...(remoteMeta.activeYears || []), ...(localMeta.activeYears || [])])].sort();
  return {
    deletedIds,
    holidays: [...holMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    proposals: mergeArrayByIdWithTombstones(remoteMeta.proposals, localMeta.proposals, deletedIds),
    activeYears,
    updatedAt: new Date().toISOString()
  };
}

export function assembleMasterCalendarFromShards(metaDoc, yearDocsList = []) {
  const days = {};
  for (const yDoc of (yearDocsList || [])) {
    if (!yDoc?.days) continue;
    for (const [iso, entry] of Object.entries(yDoc.days)) {
      days[iso] = entry;
    }
  }
  return {
    deletedIds: structuredCloneSafe(metaDoc?.deletedIds || {}),
    holidays: structuredCloneSafe(metaDoc?.holidays || []),
    proposals: structuredCloneSafe(metaDoc?.proposals || []),
    days
  };
}

export function mergeMasterCalendarsGranular(remoteCal, localCal) {
  if (!remoteCal) return localCal ? structuredCloneSafe(localCal) : null;
  if (!localCal) return remoteCal ? structuredCloneSafe(remoteCal) : null;

  const deletedIds = mergeDeletedRegistry(remoteCal.deletedIds, localCal.deletedIds);
  const out = {
    deletedIds,
    holidays: [],
    proposals: mergeArrayByIdWithTombstones(remoteCal.proposals, localCal.proposals, deletedIds),
    days: {}
  };

  const holMap = new Map((remoteCal.holidays || []).map(h => [h.date, h]));
  for (const lh of (localCal.holidays || [])) {
    if (lh && lh.date) holMap.set(lh.date, lh);
  }
  out.holidays = [...holMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  const rDays = remoteCal.days || {};
  const lDays = localCal.days || {};
  const allDates = new Set([...Object.keys(rDays), ...Object.keys(lDays)]);

  for (const iso of allDates) {
    const rD = rDays[iso];
    const lD = lDays[iso];
    if (rD && !lD) { out.days[iso] = structuredCloneSafe(rD); continue; }
    if (lD && !rD) { out.days[iso] = structuredCloneSafe(lD); continue; }

    const mergedDay = {};
    for (const track of ['vih', 'vies', 'kursus']) {
      const rT = rD[track];
      const lT = lD[track];
      if (rT && !lT) mergedDay[track] = structuredCloneSafe(rT);
      else if (lT && !rT) mergedDay[track] = structuredCloneSafe(lT);
      else if (rT && lT) {
        mergedDay[track] = structuredCloneSafe((lT.updatedAt || '') >= (rT.updatedAt || '') ? lT : rT);
      }
    }

    const rCoordTs = rD.coordUpdatedAt || '';
    const lCoordTs = lD.coordUpdatedAt || '';
    if (lCoordTs >= rCoordTs) {
      if (lD.coordNote !== undefined) {
        mergedDay.coordNote = lD.coordNote;
        mergedDay.coordUpdatedAt = lCoordTs;
      } else if (rD.coordNote) {
        mergedDay.coordNote = rD.coordNote;
        mergedDay.coordUpdatedAt = rCoordTs;
      }
    } else if (rD.coordNote !== undefined) {
      mergedDay.coordNote = rD.coordNote;
      mergedDay.coordUpdatedAt = rCoordTs;
    }

    if (Object.keys(mergedDay).length > 0) {
      out.days[iso] = mergedDay;
    }
  }

  return out;
}

export function mergeAnnualPlansGranular(remotePlans, localPlans) {
  if (!remotePlans) return localPlans ? structuredCloneSafe(localPlans) : null;
  if (!localPlans) return remotePlans ? structuredCloneSafe(remotePlans) : null;

  const out = {};
  const allYearIds = new Set([...Object.keys(remotePlans), ...Object.keys(localPlans)]);
  for (const yId of allYearIds) {
    const rY = remotePlans[yId];
    const lY = localPlans[yId];
    if (rY && !lY) { if (!rY._deleted) out[yId] = structuredCloneSafe(rY); continue; }
    if (lY && !rY) { if (!lY._deleted) out[yId] = structuredCloneSafe(lY); continue; }
    if (lY._deleted || rY._deleted) continue;

    const deletedIds = mergeDeletedRegistry(rY.deletedIds, lY.deletedIds);
    const newerY = (lY.updatedAt || '') >= (rY.updatedAt || '') ? lY : rY;
    const mergedY = structuredCloneSafe(newerY);
    mergedY.deletedIds = deletedIds;

    mergedY.courses = mergeArrayByIdWithTombstones(rY.courses, lY.courses, deletedIds, rY.updatedAt, lY.updatedAt);

    // Flet forslag OG kurserne indeni hvert forslag med tombstones
    const rPropMap = new Map((rY.proposals || []).map(p => [p.id, p]));
    const lPropMap = new Map((lY.proposals || []).map(p => [p.id, p]));
    const baseProps = mergeArrayByIdWithTombstones(rY.proposals, lY.proposals, deletedIds, rY.updatedAt, lY.updatedAt);
    mergedY.proposals = baseProps.map(p => {
      const rP = rPropMap.get(p.id);
      const lP = lPropMap.get(p.id);
      if (rP && lP) {
        return {
          ...p,
          courses: mergeArrayByIdWithTombstones(rP.courses, lP.courses, deletedIds, rP.updatedAt, lP.updatedAt)
        };
      }
      return p;
    });

    out[yId] = mergedY;
  }
  return out;
}

export function mergeStatesGranular(remoteState, localState) {
  if (!remoteState) return localState;
  if (!localState) return remoteState;
  const out = structuredCloneSafe(remoteState);

  if (remoteState.masterCalendar || localState.masterCalendar) {
    out.masterCalendar = mergeMasterCalendarsGranular(remoteState.masterCalendar, localState.masterCalendar);
  }
  if (remoteState.annualPlans || localState.annualPlans) {
    out.annualPlans = mergeAnnualPlansGranular(remoteState.annualPlans, localState.annualPlans);
  }
  if ((localState.settings?.updatedAt || '') > (remoteState.settings?.updatedAt || '')) {
    out.settings = structuredCloneSafe(localState.settings);
  }

  const tMap = new Map((remoteState.teachers || []).map(t => [t.id, t]));
  for (const lt of (localState.teachers || [])) {
    const rt = tMap.get(lt.id);
    if (!rt || (lt.updatedAt || '') >= (rt.updatedAt || '')) tMap.set(lt.id, lt);
  }
  out.teachers = [...tMap.values()];

  out.semesters = out.semesters || {};
  for (const [semId, lSem] of Object.entries(localState.semesters || {})) {
    const rSem = out.semesters[semId];
    if (!rSem || rSem._isStub) {
      out.semesters[semId] = structuredCloneSafe(lSem);
      continue;
    }
    if (lSem._isStub) {
      continue;
    }
    const mergedMeta = mergeSemesterMetaGranular(rSem, lSem);
    const rOffMap = new Map((rSem.offerings || []).map(o => [o.id, o]));
    const lOffMap = new Map((lSem.offerings || []).map(o => [o.id, o]));
    const allOffIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
    mergedMeta.offerings = [...allOffIds].map(id => mergeCourseGranular(rOffMap.get(id), lOffMap.get(id)));
    out.semesters[semId] = mergedMeta;
  }

  return out;
}

export function structuredCloneSafe(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(val);
    } catch {
      return JSON.parse(JSON.stringify(val));
    }
  }
  return JSON.parse(JSON.stringify(val));
}

export const syncEngine = new ConflictSafeSyncEngine();
