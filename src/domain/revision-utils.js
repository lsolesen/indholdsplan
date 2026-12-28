/**
 * Ren domænelogik til snapshots, versionsbeskæring, dags-backups, katalog-stubs og tombstones (src/domain/).
 * Udskilt fra `store.js` for at holde versions- og kataloglogik 100 % testbar og fri for lagringskobling.
 */

const MAX_PINNED_REVISIONS = 15;
const MAX_DAILY_REVISIONS = 7;
const MAX_AUTO_REVISIONS = 10;

const META_ONLY_KEYS = new Set([
  'updatedAt',
  'updatedBy',
  'updatedByName',
  'updatedByInitials',
  'lessonsUpdatedAt',
  'lessonsUpdatedBy',
  'lessonsUpdatedByName',
  'lessonsUpdatedByInitials',
  'lessonsLastAction',
  'revisions'
]);

/**
 * Tjekker om `updates` indeholder reelle indholdsændringer i forhold til `current`.
 * @param {any} current
 * @param {Record<string, any>} updates
 * @returns {boolean}
 */
export function hasMeaningfulUpdates(current, updates) {
  if (!current || !updates) return false;
  for (const [k, v] of Object.entries(updates)) {
    if (META_ONLY_KEYS.has(k)) continue;
    if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) {
      return true;
    }
  }
  return false;
}

/**
 * Sammenligner et fag eller snapshot med et andet snapshot.
 * @param {any} courseOrSnapA
 * @param {any} snapB
 * @param {boolean} [compareProse=false]
 * @returns {boolean}
 */
export function snapshotsAreEqual(courseOrSnapA, snapB, compareProse = false) {
  if (!courseOrSnapA || !snapB) return false;
  if (JSON.stringify(courseOrSnapA.lessons || []) !== JSON.stringify(snapB.lessons || [])) return false;
  if (
    courseOrSnapA.title !== snapB.title ||
    courseOrSnapA.ubakPct !== snapB.ubakPct ||
    courseOrSnapA.plannedHours !== snapB.plannedHours
  ) {
    return false;
  }
  if (JSON.stringify(courseOrSnapA.teachers || []) !== JSON.stringify(snapB.teachers || [])) return false;
  if (compareProse && snapB.purpose !== undefined) {
    if ((courseOrSnapA.purpose || '') !== (snapB.purpose || '')) return false;
    if ((courseOrSnapA.ubakExamples || '') !== (snapB.ubakExamples || '')) return false;
    if ((courseOrSnapA.practiceStory || '') !== (snapB.practiceStory || '')) return false;
  }
  return true;
}

/**
 * Opretter et slankt snapshot af et fag (medtager kun tunge HTML-tekster når `includeProse = true`).
 * @param {any} course
 * @param {boolean} [includeProse=false]
 * @returns {Record<string, any>}
 */
export function makeCourseSnapshot(course, includeProse = false) {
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
 * Beskærer et fags revisionsliste så op til 15 låste, 7 dags-backups og 10 auto-trin bevares.
 * @param {Array<any>} revs
 * @returns {Array<any>}
 */
export function pruneCourseRevisions(revs) {
  /** @type {any[]} */
  const pinned = [];
  /** @type {any[]} */
  const daily = [];
  /** @type {any[]} */
  const auto = [];
  const seenDailyDates = new Set();

  for (const r of revs || []) {
    if (r.pinned) {
      if (pinned.length < MAX_PINNED_REVISIONS) pinned.push(r);
    } else if (r.kind === 'daily') {
      const dayKey = r.dayKey || (r.timestamp || '').slice(0, 10);
      if (!seenDailyDates.has(dayKey) && daily.length < MAX_DAILY_REVISIONS) {
        seenDailyDates.add(dayKey);
        daily.push(r);
      }
    } else if (auto.length < MAX_AUTO_REVISIONS) {
      auto.push(r);
    }
  }

  return [...pinned, ...daily, ...auto].sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
}

/**
 * Indskyder automatisk én dags-backup før dagens første rettelse på et fag.
 * @param {any} currentCourse
 * @param {Array<any>} existingRevs
 * @param {string} nowIso
 * @param {{ email: string, name: string, initials: string }} userMeta
 * @returns {Array<any>}
 */
export function maybePrependDailyBackup(currentCourse, existingRevs, nowIso, userMeta) {
  const todayKey = nowIso.slice(0, 10);
  const hasTodayBackup = existingRevs.some(
    (r) =>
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

/**
 * Bygger letvægts katalog-opslag for et semester (til hurtig semestervælger uden at indlæse alle fag).
 * @param {any} sem
 * @returns {Record<string, any>}
 */
export function buildSemesterCatalogEntry(sem) {
  return {
    id: sem.id,
    title: sem.title || sem.id,
    startDate: sem.startDate || '',
    endDate: sem.endDate || '',
    totalWeeks: sem.totalWeeks || 25,
    ...(typeof sem.isClosed === 'boolean' ? { isClosed: sem.isClosed } : {}),
    specialWeeksSummary: (sem.specialWeeks || []).map((sw) => ({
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

/**
 * Bygger et letvægts stub-semester ud fra en katalog-post indtil brugeren vælger semesteret.
 * @param {any} entry
 * @returns {Record<string, any>}
 */
export function buildStubFromCatalogEntry(entry) {
  return {
    id: entry.id,
    title: entry.title || entry.id,
    startDate: entry.startDate || '',
    endDate: entry.endDate || '',
    totalWeeks: entry.totalWeeks || 25,
    ...(typeof entry.isClosed === 'boolean' ? { isClosed: entry.isClosed } : {}),
    specialWeeks: entry.specialWeeksSummary || [],
    weeks: [],
    offerings: [],
    checklist: [],
    _isStub: true
  };
}

/**
 * Registrerer tombstone ved sletning, så slettede elementer aldrig genopstår under granulær fletning.
 * @param {any} holderObj
 * @param {string} deletedId
 * @param {string} [nowIso]
 */
export function stampTombstone(holderObj, deletedId, nowIso = new Date().toISOString()) {
  if (!holderObj || !deletedId) return;
  if (!holderObj.deletedIds) holderObj.deletedIds = {};
  holderObj.deletedIds[deletedId] = nowIso;
}
