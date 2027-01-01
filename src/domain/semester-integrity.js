/**
 * Selvreparerende datavalidering & Go-Live sundhedstjek (src/domain/).
 * Sikrer at et semester fra IndexedDB, Firestore eller JSON-import altid har gyldige strukturer
 * og aldrig vælter en visning ved manglende arrays, ugyldige procenter eller ødelagte/duplikerede brik-ID'er.
 */

import { healScheduleBlocksArray } from './schedule-block-id.js';

const REQUIRED_ARRAY_FIELDS = [
  'weeks',
  'periods',
  'offerings',
  'specialWeeks',
  'holidays',
  'checklist',
  'crossThemes',
  'lawChecklist',
  'baseSchedule',
  'scheduleTemplates',
  'snapshots',
  'flyttedage'
];

/**
 * @param {unknown} val
 * @param {number} fallback
 * @returns {number}
 */
function clampPct(val, fallback = 20) {
  const n = Number(val);
  if (val === '' || val === null || val === undefined || Number.isNaN(n)) return fallback;
  return Math.max(0, Math.min(100, n));
}

/**
 * Fjerner ugyldige poster og dubletter på `.id` uden at ændre rækkefølgen.
 * @param {Array<any>} arr
 * @returns {{ list: Array<any>, fixed: number }}
 */
function dedupeById(arr) {
  if (!Array.isArray(arr)) return { list: [], fixed: 1 };
  const seen = new Set();
  /** @type {any[]} */
  const out = [];
  let fixed = 0;

  for (const item of arr) {
    if (!item || typeof item !== 'object') {
      fixed += 1;
      continue;
    }
    if (item.id && seen.has(item.id)) {
      fixed += 1;
      continue;
    }
    if (item.id) seen.add(item.id);
    out.push(item);
  }
  return { list: out, fixed };
}

/**
 * @param {any} holder
 * @param {string} fieldName
 * @param {Record<string, any> | null | undefined} [deletedIdsMap=null]
 * @returns {number}
 */
function healScheduleFieldInPlace(holder, fieldName, deletedIdsMap = null) {
  if (!holder || !Array.isArray(holder[fieldName])) return 0;
  const res = healScheduleBlocksArray(holder[fieldName], deletedIdsMap);
  if (res.fixed > 0) {
    holder[fieldName] = res.list;
  }
  return res.fixed;
}

/**
 * @param {any} les
 * @param {number} fallbackUbak
 * @returns {number}
 */
function healSingleLesson(les, fallbackUbak) {
  let fixes = 0;
  if (les.ubakPct !== undefined) {
    const safeUbak = clampPct(les.ubakPct, fallbackUbak);
    if (les.ubakPct !== safeUbak) {
      les.ubakPct = safeUbak;
      fixes += 1;
    }
  }
  if (les.links !== undefined && !Array.isArray(les.links)) {
    les.links = [];
    fixes += 1;
  }
  if (les.agendaItems !== undefined && !Array.isArray(les.agendaItems)) {
    les.agendaItems = [];
    fixes += 1;
  }
  return fixes;
}

/**
 * @param {any} offering
 * @returns {number}
 */
function healOffering(offering) {
  let fixes = 0;
  for (const key of ['teachers', 'todos', 'revisions']) {
    if (!Array.isArray(offering[key])) {
      offering[key] = [];
      fixes += 1;
    }
  }
  const safeOffUbak = clampPct(offering.ubakPct, 20);
  if (offering.ubakPct !== safeOffUbak) {
    offering.ubakPct = safeOffUbak;
    fixes += 1;
  }

  const deduped = dedupeById(offering.lessons);
  if (deduped.fixed > 0 || !Array.isArray(offering.lessons)) {
    offering.lessons = deduped.list;
    fixes += deduped.fixed;
  }
  for (const les of offering.lessons) {
    fixes += healSingleLesson(les, safeOffUbak);
  }
  return fixes;
}

/**
 * @param {any} tr
 * @param {Record<string, any> | null | undefined} [deletedIdsMap=null]
 * @returns {number}
 */
function healSubTrackEntry(tr, deletedIdsMap = null) {
  let fixes = 0;
  for (const key of ['schedule', 'leaders', 'excludedCommonIds']) {
    if (!Array.isArray(tr[key])) {
      tr[key] = [];
      fixes += 1;
    }
  }
  fixes += healScheduleFieldInPlace(tr, 'schedule', deletedIdsMap);
  return fixes;
}

function healSpecialWeek(sw) {
  let fixes = 0;
  for (const key of ['schedule', 'leaders', 'links']) {
    if (!Array.isArray(sw[key])) {
      sw[key] = [];
      fixes += 1;
    }
  }
  fixes += healScheduleFieldInPlace(sw, 'schedule', sw.deletedIds);

  if (sw.subTracks !== undefined) {
    const dedupTracks = dedupeById(sw.subTracks);
    if (dedupTracks.fixed > 0 || !Array.isArray(sw.subTracks)) {
      sw.subTracks = dedupTracks.list;
      fixes += dedupTracks.fixed;
    }
    for (const tr of sw.subTracks) {
      fixes += healSubTrackEntry(tr, sw.deletedIds);
    }
  }
  if (Array.isArray(sw.proposals)) {
    for (const prop of sw.proposals) {
      if (prop && typeof prop === 'object') {
        fixes += healScheduleFieldInPlace(prop, 'schedule', sw.deletedIds);
      }
    }
  }
  const safeDayCount = Math.max(1, Math.min(14, Number(sw.dayCount) || 5));
  if (sw.dayCount !== safeDayCount) {
    sw.dayCount = safeDayCount;
    fixes += 1;
  }
  return fixes;
}

/**
 * @param {any} host
 * @param {string} field
 * @returns {number}
 */
function dedupeArrayFieldInPlace(host, field) {
  const res = dedupeById(host[field]);
  if (res.fixed > 0) {
    host[field] = res.list;
  }
  return res.fixed;
}

/**
 * Normaliserer og reparerer et semester-objekt in-place så alle forventede strukturer er til stede.
 * Springes over for letvægts-stubs (`_isStub === true`).
 *
 * @param {any} semester
 * @returns {{ repairedCount: number }}
 */
export function healSemesterIntegrity(semester) {
  if (!semester || typeof semester !== 'object' || semester._isStub) {
    return { repairedCount: 0 };
  }

  let repairedCount = 0;
  for (const key of REQUIRED_ARRAY_FIELDS) {
    if (!Array.isArray(semester[key])) {
      semester[key] = [];
      repairedCount += 1;
    }
  }
  for (const objKey of ['schoolDocs', 'groupMeta']) {
    if (!semester[objKey] || typeof semester[objKey] !== 'object') {
      semester[objKey] = {};
      repairedCount += 1;
    }
  }

  if (semester.deletedIds && typeof semester.deletedIds === 'object') {
    repairedCount += healScheduleBlocksArray([], semester.deletedIds).fixed;
  }
  repairedCount += healScheduleFieldInPlace(semester, 'baseSchedule', semester.deletedIds);

  for (const tpl of semester.scheduleTemplates) {
    if (tpl && typeof tpl === 'object') {
      repairedCount += healScheduleFieldInPlace(tpl, 'schedule', semester.deletedIds);
    }
  }

  for (const w of semester.weeks) {
    if (!w || typeof w !== 'object') continue;
    if (Array.isArray(w.overrideSchedule)) {
      repairedCount += healScheduleFieldInPlace(w, 'overrideSchedule', w.deletedIds || semester.deletedIds);
    }
    if (Array.isArray(w.proposals)) {
      for (const prop of w.proposals) {
        if (prop && typeof prop === 'object') {
          repairedCount += healScheduleFieldInPlace(prop, 'schedule');
        }
      }
    }
  }

  repairedCount += dedupeArrayFieldInPlace(semester, 'offerings');
  for (const off of semester.offerings) repairedCount += healOffering(off);

  repairedCount += dedupeArrayFieldInPlace(semester, 'specialWeeks');
  for (const sw of semester.specialWeeks) repairedCount += healSpecialWeek(sw);

  repairedCount += dedupeArrayFieldInPlace(semester, 'checklist');

  return { repairedCount };
}

/**
 * Reparerer skemabrik-ID'er, spøgelses-dubletter og forgiftede tombstones på et kortkursus-skoleår.
 * @param {any} yrDoc
 * @returns {{ repairedCount: number }}
 */
export function healShortCourseYearIntegrity(yrDoc) {
  if (!yrDoc || typeof yrDoc !== 'object' || yrDoc._isStub) {
    return { repairedCount: 0 };
  }
  let repairedCount = 0;
  if (yrDoc.deletedIds && typeof yrDoc.deletedIds === 'object') {
    repairedCount += healScheduleBlocksArray([], yrDoc.deletedIds).fixed;
  }
  for (const sc of yrDoc.courses || []) {
    if (!sc || typeof sc !== 'object') continue;
    repairedCount += healScheduleFieldInPlace(sc, 'schedule', sc.deletedIds || yrDoc.deletedIds);
    for (const tr of sc.subTracks || []) {
      if (tr && typeof tr === 'object') {
        repairedCount += healScheduleFieldInPlace(tr, 'schedule', sc.deletedIds || yrDoc.deletedIds);
      }
    }
    for (const prop of sc.proposals || []) {
      if (prop && typeof prop === 'object') {
        repairedCount += healScheduleFieldInPlace(prop, 'schedule');
      }
    }
  }
  for (const wfGroup of Object.values(yrDoc.sharedWeekFrames || {})) {
    if (!wfGroup || typeof wfGroup !== 'object') continue;
    if (Array.isArray(wfGroup.schedule)) {
      repairedCount += healScheduleFieldInPlace(wfGroup, 'schedule', yrDoc.deletedIds);
    }
    for (const fr of wfGroup.frames || []) {
      if (fr && typeof fr === 'object') {
        repairedCount += healScheduleFieldInPlace(fr, 'schedule', yrDoc.deletedIds);
      }
    }
  }
  return { repairedCount };
}

/**
 * @param {boolean} isCloud
 * @param {number} pendingOps
 * @returns {import('../types.js').GoLiveCheckItem}
 */
function buildCloudCheck(isCloud, pendingOps) {
  if (!isCloud) {
    return {
      id: 'gl-cloud',
      category: 'system',
      label: 'Driftstilstand & synkronisering',
      status: 'info',
      detail:
        'Kører i lokal tilstand (perfekt til klargøring/test — slå sky-synkronisering til ved fælles lancering).'
    };
  }
  return {
    id: 'gl-cloud',
    category: 'system',
    label: 'Driftstilstand & synkronisering',
    status: pendingOps === 0 ? 'ok' : 'warn',
    detail:
      pendingOps === 0
        ? 'Forbundet til delt Firestore-sky · 0 afventende offline-ændringer.'
        : `Forbundet til delt Firestore-sky · ${pendingOps} ændring(er) venter på synkronisering.`
  };
}

/**
 * Genererer en konkret Go-Live parathedsrapport for et semester før produktionsstart.
 *
 * @param {any} semester
 * @param {Array<any>} [teachers]
 * @param {{ isCloudMode?: boolean, pendingOfflineOps?: number }} [runtimeMeta]
 * @returns {import('../types.js').GoLiveAuditReport}
 */
export function auditGoLiveReadiness(semester, teachers = [], runtimeMeta = {}) {
  const activeOfferings = (semester?.offerings || []).filter((o) => !o.archived);
  const swList = semester?.specialWeeks || [];
  const undatedSw = swList.filter((s) => !s.startDate || !s.endDate);
  const noTeacherOfferings = activeOfferings.filter(
    (o) => !Array.isArray(o.teachers) || o.teachers.length === 0
  );
  const noLangOfferings = activeOfferings.filter((o) => !(o.language || '').trim());
  const noLessonsOfferings = activeOfferings.filter(
    (o) => !(o.lessons || []).some((l) => !l.archived && !l.benched)
  );
  const activeAdmins = (teachers || []).filter((t) => !t.archived && t.role === 'admin');
  const snapshotsCount = (semester?.snapshots || []).length;

  /** @type {Array<import('../types.js').GoLiveCheckItem>} */
  const checks = [
    buildCloudCheck(Boolean(runtimeMeta.isCloudMode), Number(runtimeMeta.pendingOfflineOps || 0)),
    {
      id: 'gl-admins',
      category: 'system',
      label: 'Redaktører / Admins oprettet',
      status: activeAdmins.length > 0 ? 'ok' : 'bad',
      targetView: 'teachers',
      detail:
        activeAdmins.length > 0
          ? `${activeAdmins.length} aktiv(e) administrator(er) registreret.`
          : 'Ingen aktive administratorer — opret mindst én admin under Lærere.'
    },
    {
      id: 'gl-sw-dates',
      category: 'semester',
      label: 'Datofastsatte rejser, temauger & særlige dage',
      status: undatedSw.length === 0 ? 'ok' : 'warn',
      targetView: 'special',
      detail:
        undatedSw.length === 0
          ? `Alle ${swList.length} rejser, temauger og særlige dage har start- og slutdato.`
          : `${undatedSw.length} af ${swList.length} mangler datoer (${undatedSw
              .map((s) => s.title)
              .slice(0, 3)
              .join(', ')}).`
    },
    {
      id: 'gl-teachers-lang',
      category: 'semester',
      label: 'Lærere & sprog på alle aktive fag',
      status: noTeacherOfferings.length === 0 && noLangOfferings.length === 0 ? 'ok' : 'warn',
      targetView: 'compliance',
      detail:
        noTeacherOfferings.length === 0 && noLangOfferings.length === 0
          ? `Alle ${activeOfferings.length} aktive fag har tilknyttet lærer og undervisningssprog.`
          : `${noTeacherOfferings.length} fag mangler lærer · ${noLangOfferings.length} mangler undervisningssprog.`
    },
    {
      id: 'gl-lessons',
      category: 'semester',
      label: 'Lektionsdatoer oprettet på fagene',
      status: noLessonsOfferings.length === 0 ? 'ok' : 'warn',
      targetView: 'compliance',
      detail:
        noLessonsOfferings.length === 0
          ? `Alle ${activeOfferings.length} aktive fag har oprettet lektionsdatoer.`
          : `${noLessonsOfferings.length} af ${activeOfferings.length} aktive fag mangler endnu lektionsdatoer.`
    },
    {
      id: 'gl-backup',
      category: 'system',
      label: 'Godkendelses-snapshot / sikkerhedskopi',
      status: snapshotsCount > 0 ? 'ok' : 'info',
      targetView: 'versions',
      detail:
        snapshotsCount > 0
          ? `${snapshotsCount} låst(e) snapshot(s) gemt under Versioner & Backup.`
          : 'Tip: Gem et første godkendelses-snapshot under Versioner & Backup lige før lærerne lukkes ind.'
    }
  ];

  const okCount = checks.filter((c) => c.status === 'ok').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const badCount = checks.filter((c) => c.status === 'bad').length;

  return {
    checks,
    okCount,
    warnCount,
    badCount,
    readyForLaunch: badCount === 0
  };
}
