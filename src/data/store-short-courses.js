/**
 * Korte højskolekurser, fælles ugerammer, eksterne timelærere, Firestore-sync & multi-track import.
 */

import { structuredCloneSafe } from '../domain/clone-utils.js';
import { stampTombstone } from '../domain/revision-utils.js';
import { healShortCourseYearIntegrity } from '../domain/semester-integrity.js';
import {
  computeShortCourseWeekKey,
  getNormalizedWeekSharedFrames,
  parseShortCourseWeekNumber,
  resolveActiveSharedFrameIdsForCourse,
  syncShortCoursesFromAnnualPlan
} from '../domain/short-courses-engine.js';
import {
  normalizeSpecialWeekSubTracks,
  stripInheritedBlocksForTrackSave
} from '../domain/special-week-tracks.js';
import {
  buildPublicShortCourseShareDoc,
  buildPublicShortCourseTeacherWeekShareDoc,
  generateRandomShareId,
  normalizeShortCourseSharesMap,
  normalizeTeacherWeekShareConfig
} from '../domain/student-share.js';
import { canonicalizeShortCourseYearTeacherRefs } from '../domain/teacher-dedup.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { idbStorage } from './idb-storage.js';
import { buildEmptyShortCourseYearDoc, createInitialShortCourseYears } from './seed-short-courses.js';
import {
  activeTeacherAliasMap,
  buildShortCourseCatalogEntry,
  buildShortCourseStubFromCatalogEntry,
  stampScheduleBlocksAndRecordRemovals
} from './store-shared-helpers.js';
import { mergeShortCourseYearGranular, mergeSingleShortCourseGranular, syncEngine } from './sync-engine.js';

/** @type {any} */
export const shortCoursesStoreSlice = {
  _firestoreSafeShortYearKey(yearId) {
    return String(yearId || '2026_2027').replace(/\//g, '_');
  },

  getShortCourseYearsMap() {
    if (!this.state.shortCourseYears || typeof this.state.shortCourseYears !== 'object') {
      this.state.shortCourseYears = createInitialShortCourseYears(this.getAnnualPlansMap());
    }
    const delShortSet = this._deletedShortYearIds || new Set();
    for (const [yId, ap] of Object.entries(this.getAnnualPlansMap())) {
      if (delShortSet.has(yId)) continue;
      if (!this.state.shortCourseYears[yId]) {
        const stubOrEmpty =
          yId === this.currentShortYearId
            ? buildEmptyShortCourseYearDoc(yId, ap)
            : buildShortCourseStubFromCatalogEntry(
                this._shortCourseCatalog[yId] || {
                  id: yId,
                  label: ap?.label || `Skoleåret ${yId}`,
                  coursesCount: 0,
                  updatedAt: ''
                }
              );
        this.state.shortCourseYears[yId] = stubOrEmpty;
      }
    }
    return this.state.shortCourseYears;
  },

  getShortCourseYearIdsSorted() {
    return Object.keys(this.getShortCourseYearsMap()).sort();
  },

  getShortCourseYear(yearId = this.currentShortYearId) {
    const map = this.getShortCourseYearsMap();
    if (map[yearId]) return map[yearId];
    const first = Object.keys(map).sort()[0] || '2026/2027';
    this.currentShortYearId = first;
    return map[first];
  },

  _autoSyncShortYearWithAnnualPlan(yearId, { persist = true } = {}) {
    const ap = this.getAnnualPlansMap()?.[yearId];
    const yrDoc = this.state?.shortCourseYears?.[yearId];
    if (!ap || !yrDoc || yrDoc._isStub) return false;
    const { updatedYearDoc, addedCount, updatedDatesCount, updatedMetaCount } =
      syncShortCoursesFromAnnualPlan(yrDoc, ap);
    if (addedCount === 0 && updatedDatesCount === 0 && !updatedMetaCount) return false;
    this.state.shortCourseYears[yearId] = updatedYearDoc;
    if (persist) {
      this._persistShortCourseYear(yearId, null, null, true);
    }
    return true;
  },

  async ensureShortCourseYearLoaded(yearId) {
    if (!yearId) return null;
    const map = this.getShortCourseYearsMap();
    const cur = map[yearId];
    if (cur && !cur._isStub) {
      this._autoSyncShortYearWithAnnualPlan(yearId);
      return this.state.shortCourseYears[yearId];
    }

    let loaded = await idbStorage.getRecord('shortCourseYears', yearId);
    if (!loaded || loaded._isStub) {
      loaded = buildEmptyShortCourseYearDoc(yearId, this.getAnnualPlansMap()[yearId] || null);
      await idbStorage.putRecord('shortCourseYears', loaded);
    }
    loaded._isStub = false;
    const scLazyHeal = healShortCourseYearIntegrity(loaded);
    if (
      scLazyHeal.repairedCount > 0 ||
      (activeTeacherAliasMap.size > 0 &&
        canonicalizeShortCourseYearTeacherRefs(loaded, activeTeacherAliasMap) > 0)
    ) {
      await idbStorage.putRecord('shortCourseYears', structuredCloneSafe(loaded));
    }
    map[yearId] = loaded;
    this._shortCourseCatalog[yearId] = buildShortCourseCatalogEntry(loaded);

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && !this.isCalendarOnlyUser()) {
      await this._loadShortCourseYearFromFirestore(yearId);
    }
    this._autoSyncShortYearWithAnnualPlan(yearId);
    return this.state.shortCourseYears[yearId];
  },

  async setCurrentShortYear(yearId) {
    this.currentShortYearId = yearId;
    idbStorage.savePrefs({ currentShortYearId: yearId });
    await this.ensureShortCourseYearLoaded(yearId);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && !this.isCalendarOnlyUser()) {
      this._attachShortCourseYearFirestoreListeners(yearId);
    }
    this._notify('local');
  },

  _persistShortCourseYear(
    yearId = this.currentShortYearId,
    singleCourseId = null,
    deletedCourseId = null,
    syncAllCourses = false
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || yrDoc._isStub) return;
    yrDoc.updatedAt = new Date().toISOString();

    const prevCatJson = JSON.stringify(this._shortCourseCatalog[yrDoc.id] || null);
    const nextCat = buildShortCourseCatalogEntry(yrDoc);
    this._shortCourseCatalog[yrDoc.id] = nextCat;
    if (prevCatJson !== JSON.stringify(nextCat)) {
      this._persistGlobalsToIdb(false);
    }

    idbStorage.schedulePut(
      `shortYr::${yrDoc.id}`,
      'shortCourseYears',
      () => {
        const latest = this.getShortCourseYear(yrDoc.id);
        return latest && !latest._isStub ? structuredCloneSafe(latest) : null;
      },
      { scope: 'short_courses', yearId: yrDoc.id },
      160
    );

    if (!syncEngine.isOnline) {
      syncEngine.enqueueMutation({
        semId: yrDoc.id,
        userEmail: this.currentUser?.id || '',
        kind: singleCourseId || deletedCourseId ? 'short_course' : 'short_course_year',
        entityId: singleCourseId || deletedCourseId || yrDoc.id,
        subId: deletedCourseId ? 'deleted' : ''
      });
      return;
    }

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && !this.isCalendarOnlyUser()) {
      this._syncShortCourseYearToFirestore(yrDoc.id, {
        singleCourseId,
        deletedCourseId,
        syncAllCourses
      }).catch(console.error);
    }
  },

  async _loadShortCourseYearFromFirestore(yearId) {
    if (this.mode !== 'firebase' || !this.db || !yearId || this.isCalendarOnlyUser()) return;
    const { doc, getDoc, collection, getDocs } = this._fb;
    const safeKey = this._firestoreSafeShortYearKey(yearId);
    try {
      const [metaSnap, coursesSnap] = await Promise.all([
        getDoc(doc(this.db, 'shortCourseYears', safeKey)),
        getDocs(collection(this.db, 'shortCourseYears', safeKey, 'courses'))
      ]);
      const localYr = this.getShortCourseYear(yearId);
      if (!metaSnap.exists() && coursesSnap.empty) {
        await this._syncShortCourseYearToFirestore(yearId, { syncAllCourses: true });
        return;
      }
      const remoteYr = metaSnap.exists() ? metaSnap.data() : { id: yearId, label: localYr.label };
      remoteYr.courses = coursesSnap.docs.map((d) => d.data());
      const merged = mergeShortCourseYearGranular(remoteYr, localYr);
      this.state.shortCourseYears[yearId] = merged;
      await idbStorage.putRecord('shortCourseYears', merged);
    } catch (err) {
      console.warn('Kunne ikke hente korte kurser fra Firestore:', err);
    }
  },

  _attachShortCourseYearFirestoreListeners(yearId) {
    if (this.mode !== 'firebase' || !this.db || !this._fb?.onSnapshot || !yearId || this.isCalendarOnlyUser())
      return;
    if (this._attachedShortYearId === yearId && this._unsubShortCourseSnapshots.length > 0) return;

    this._unsubShortCourseSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubShortCourseSnapshots = [];
    this._attachedShortYearId = yearId;

    const { doc, collection, onSnapshot } = this._fb;
    const safeKey = this._firestoreSafeShortYearKey(yearId);

    const unsubMeta = onSnapshot(
      doc(this.db, 'shortCourseYears', safeKey),
      (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        const localYr = this.getShortCourseYear(yearId);
        const keepCourses = localYr.courses || [];
        const merged = mergeShortCourseYearGranular({ ...snap.data(), courses: keepCourses }, localYr);
        this.state.shortCourseYears[yearId] = merged;
        idbStorage.putRecord('shortCourseYears', merged).catch(() => {});
        this._notify('remote', { area: 'short', shortYearId: yearId });
      },
      () => {}
    );

    const unsubCourses = onSnapshot(
      collection(this.db, 'shortCourseYears', safeKey, 'courses'),
      (snap) => {
        if (snap.metadata.hasPendingWrites || snap.empty) return;
        const localYr = this.getShortCourseYear(yearId);
        let changed = false;
        snap.docChanges().forEach((chg) => {
          const rSc = chg.doc.data();
          if (
            chg.type === 'removed' ||
            (localYr.deletedIds?.[rSc.id] && localYr.deletedIds[rSc.id] >= (rSc.updatedAt || ''))
          ) {
            const before = (localYr.courses || []).length;
            localYr.courses = (localYr.courses || []).filter((c) => c.id !== rSc.id);
            if (localYr.courses.length !== before) changed = true;
            return;
          }
          const idx = (localYr.courses || []).findIndex((c) => c.id === rSc.id);
          if (idx === -1) {
            localYr.courses.push(rSc);
            changed = true;
          } else if ((rSc.updatedAt || '') !== (localYr.courses[idx].updatedAt || '')) {
            localYr.courses[idx] = mergeSingleShortCourseGranular(
              rSc,
              localYr.courses[idx],
              localYr.deletedIds || {}
            );
            changed = true;
          }
        });
        if (changed) {
          localYr.courses.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
          idbStorage.putRecord('shortCourseYears', localYr).catch(() => {});
          this._notify('remote', { area: 'short', shortYearId: yearId });
        }
      },
      () => {}
    );

    this._unsubShortCourseSnapshots.push(unsubMeta, unsubCourses);
  },

  async _syncShortCourseYearToFirestore(
    yearId,
    { singleCourseId = null, deletedCourseId = null, syncAllCourses = false } = {}
  ) {
    if (this.mode !== 'firebase' || !this.db || this.isCalendarOnlyUser()) return;
    const safeKey = this._firestoreSafeShortYearKey(yearId);
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc) return;

    await this._enqueueFirestoreWrite(`shortYrMeta::${safeKey}`, async () => {
      const { doc, runTransaction } = this._fb;
      const metaRef = doc(this.db, 'shortCourseYears', safeKey);
      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(metaRef);
        const latestLocal = this.getShortCourseYear(yearId);
        const { courses: _lc, ...localMeta } = latestLocal;
        const merged = snap.exists()
          ? mergeShortCourseYearGranular(snap.data(), localMeta)
          : structuredCloneSafe(localMeta);
        if (snap.exists() && !this.isAdmin()) {
          merged.isClosed = snap.data().isClosed;
        }
        delete merged.courses;
        if (Array.isArray(merged.snapshots)) {
          merged.snapshots = merged.snapshots.map(({ frozenData, ...slim }) => slim);
        }
        tx.set(metaRef, merged);
      });
    });

    if (deletedCourseId) {
      await this._enqueueFirestoreWrite(`shortCourse::${safeKey}::${deletedCourseId}`, async () => {
        const { doc, deleteDoc } = this._fb;
        await deleteDoc(doc(this.db, 'shortCourseYears', safeKey, 'courses', deletedCourseId)).catch(
          () => {}
        );
      });
    }

    const coursesToSync = syncAllCourses
      ? yrDoc.courses || []
      : singleCourseId
        ? (yrDoc.courses || []).filter((c) => c.id === singleCourseId)
        : [];

    for (const scObj of coursesToSync) {
      await this._enqueueFirestoreWrite(`shortCourse::${safeKey}::${scObj.id}`, async () => {
        const { doc, runTransaction } = this._fb;
        const cRef = doc(this.db, 'shortCourseYears', safeKey, 'courses', scObj.id);
        await runTransaction(this.db, async (tx) => {
          const snap = await tx.get(cRef);
          const latestYr = this.getShortCourseYear(yearId);
          const latestSc = (latestYr?.courses || []).find((c) => c.id === scObj.id) || scObj;
          const finalSc = snap.exists()
            ? mergeSingleShortCourseGranular(snap.data(), latestSc, latestYr?.deletedIds || {})
            : structuredCloneSafe(latestSc);
          tx.set(cRef, finalSc);
        });
      });
    }
  },

  _syncPublicTeacherSharesForShortYear(yrDoc, onlyWeekKey = '') {
    if (!yrDoc || !yrDoc.teacherWeekShares) return;
    const globalTeachers = this.state?.teachers || [];
    const settings = this.getSettings();
    for (const [shareKey, rawCfg] of Object.entries(yrDoc.teacherWeekShares)) {
      const sepIdx = shareKey.indexOf('::');
      if (sepIdx === -1) continue;
      const wkKey = shareKey.slice(0, sepIdx);
      const tid = shareKey.slice(sepIdx + 2);
      if (onlyWeekKey && wkKey !== onlyWeekKey) continue;
      const cfg = normalizeTeacherWeekShareConfig(rawCfg);
      if (!cfg.shareId) continue;
      if (!cfg.enabled) {
        this._publishOrUnpublishPublicShareDoc(cfg.shareId, false, null);
      } else {
        const pubDoc = buildPublicShortCourseTeacherWeekShareDoc(yrDoc, wkKey, tid, globalTeachers, settings);
        if (pubDoc) this._publishOrUnpublishPublicShareDoc(cfg.shareId, true, pubDoc);
      }
    }
  },

  async addShortCourseExternalTeacher(
    yearId = this.currentShortYearId,
    /** @type {Record<string, any>} */ teacherData = {}
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    const cleanName = String(teacherData.name || '').trim();
    const cleanInits = String(teacherData.initials || '')
      .trim()
      .toUpperCase();
    if (!yrDoc || !cleanName || !cleanInits) return null;
    const nowIso = new Date().toISOString();
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 18) || 'ext';
    const created = {
      id: `ext:${slug}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      initials: cleanInits,
      season: String(teacherData.season || '').trim(),
      note: String(teacherData.note || '').trim(),
      employment: /** @type {const} */ ('timelaerer'),
      isSeasonExternal: true,
      archived: false,
      updatedAt: nowIso
    };
    if (!Array.isArray(yrDoc.externalTeachers)) yrDoc.externalTeachers = [];
    yrDoc.externalTeachers.push(created);
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    this._markSaved();
    this._notify('local');
    return created;
  },

  async updateShortCourseExternalTeacher(yearId, teacherId, /** @type {Record<string, any>} */ updates = {}) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !Array.isArray(yrDoc.externalTeachers)) return null;
    const idx = yrDoc.externalTeachers.findIndex((t) => t && t.id === teacherId);
    if (idx === -1) return null;
    const prev = yrDoc.externalTeachers[idx];
    const nowIso = new Date().toISOString();
    const updated = {
      ...prev,
      ...(typeof updates.name === 'string' && updates.name.trim() ? { name: updates.name.trim() } : {}),
      ...(typeof updates.initials === 'string' && updates.initials.trim()
        ? { initials: updates.initials.trim().toUpperCase() }
        : {}),
      ...(updates.season !== undefined ? { season: String(updates.season || '').trim() } : {}),
      ...(updates.note !== undefined ? { note: String(updates.note || '').trim() } : {}),
      employment: /** @type {const} */ ('timelaerer'),
      isSeasonExternal: true,
      updatedAt: nowIso
    };
    yrDoc.externalTeachers[idx] = updated;
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    for (const sc of yrDoc.courses || []) {
      this._syncPublicSharesForShortCourseObj(yrDoc, sc);
    }
    this._syncPublicTeacherSharesForShortYear(yrDoc);
    this._markSaved();
    this._notify('local');
    return updated;
  },

  async deleteShortCourseExternalTeacher(yearId, teacherId) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !teacherId || !Array.isArray(yrDoc.externalTeachers)) return false;
    const nowIso = new Date().toISOString();
    stampTombstone(yrDoc, teacherId, nowIso);
    yrDoc.externalTeachers = yrDoc.externalTeachers.filter((t) => t && t.id !== teacherId);
    if (yrDoc.teacherWeekShares) {
      for (const [sk, cfg] of Object.entries(yrDoc.teacherWeekShares)) {
        if (sk.endsWith(`::${teacherId}`) && cfg?.shareId) {
          this._publishOrUnpublishPublicShareDoc(cfg.shareId, false, null);
          delete yrDoc.teacherWeekShares[sk];
        }
      }
    }
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    this._markSaved();
    this._notify('local');
    return true;
  },

  async saveShortCourseTeacherWeekShare(
    yearId,
    weekKey,
    teacherId,
    /** @type {Record<string, any>} */ configPatch = {},
    { regenerateToken = false } = {}
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !weekKey || !teacherId) return null;
    if (!yrDoc.teacherWeekShares) yrDoc.teacherWeekShares = {};
    const shareKey = `${weekKey}::${teacherId}`;
    const prev = normalizeTeacherWeekShareConfig(yrDoc.teacherWeekShares[shareKey]);
    const oldShareId = prev.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;
    const nowIso = new Date().toISOString();
    const nextCfg = normalizeTeacherWeekShareConfig({
      ...prev,
      ...configPatch,
      shareId: nextShareId,
      updatedAt: nowIso
    });
    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }
    yrDoc.teacherWeekShares[shareKey] = nextCfg;
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    this._syncPublicTeacherSharesForShortYear(yrDoc, weekKey);
    this._markSaved();
    this._notify('local');
    return nextCfg;
  },

  _syncPublicSharesForShortCourseObj(yrDoc, course) {
    if (!yrDoc || !course) return;
    const shares = normalizeShortCourseSharesMap(course.shares);
    const teachers = this.state?.teachers || [];
    const settings = this.getSettings();

    for (const pKey of /** @type {const} */ (['schedule', 'lessons', 'ministry'])) {
      const cfg = shares[pKey];
      if (!cfg?.shareId) continue;
      if (!cfg.enabled) {
        this._publishOrUnpublishPublicShareDoc(cfg.shareId, false, null);
      } else {
        const pubDoc = buildPublicShortCourseShareDoc(yrDoc, course, pKey, teachers, settings);
        if (pubDoc) this._publishOrUnpublishPublicShareDoc(cfg.shareId, true, pubDoc);
      }
    }
  },

  async syncShortCoursesWithAnnualPlan(yearId = this.currentShortYearId) {
    const yrDoc = this.getShortCourseYear(yearId);
    const ap = this.getAnnualPlansMap()[yearId];
    if (!yrDoc || !ap) return { addedCount: 0, updatedDatesCount: 0 };
    const { updatedYearDoc, addedCount, updatedDatesCount } = syncShortCoursesFromAnnualPlan(yrDoc, ap);
    this.state.shortCourseYears[yearId] = updatedYearDoc;
    this._persistShortCourseYear(yearId);
    if (addedCount > 0 || updatedDatesCount > 0) {
      this._syncShortCourseYearToFirestore(yearId, { syncAllCourses: true }).catch(() => {});
    }
    this._markSaved();
    this._notify('local');
    return { addedCount, updatedDatesCount };
  },

  async saveShortCourseYearFrameworkDocs(yearId, docUpdates = {}, metaUpdates = {}, silent = true) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || yrDoc._isStub) return;
    const nowIso = new Date().toISOString();
    yrDoc.yearDocs = { ...(yrDoc.yearDocs || {}), ...docUpdates };
    if (!yrDoc.yearDocsTimestamps) yrDoc.yearDocsTimestamps = {};
    for (const k of Object.keys(docUpdates || {})) {
      yrDoc.yearDocsTimestamps[k] = nowIso;
    }
    if (metaUpdates && Object.keys(metaUpdates).length > 0) {
      Object.assign(yrDoc, metaUpdates, { metaUpdatedAt: nowIso });
    }
    this._persistShortCourseYear(yearId);
    for (const sc of yrDoc.courses || []) {
      if (sc.shares?.ministry?.enabled) {
        this._syncPublicSharesForShortCourseObj(yrDoc, sc);
      }
    }
    this._markSaved();
    if (!silent) this._notify('local');
  },

  async addShortCourseDepartment(yearId, deptName) {
    const yrDoc = this.getShortCourseYear(yearId);
    const clean = String(deptName || '').trim();
    if (!yrDoc || !clean) return;
    if (!Array.isArray(yrDoc.departments)) yrDoc.departments = [];
    if (!yrDoc.departments.includes(clean)) {
      const nowIso = new Date().toISOString();
      yrDoc.departments.push(clean);
      yrDoc.departmentsUpdatedAt = nowIso;
      yrDoc.metaUpdatedAt = nowIso;
      this._persistShortCourseYear(yearId);
      this._markSaved();
      this._notify('local');
    }
  },

  async renameShortCourseDepartment(yearId, oldName, newName) {
    const yrDoc = this.getShortCourseYear(yearId);
    const cleanOld = String(oldName || '').trim();
    const cleanNew = String(newName || '').trim();
    if (!yrDoc || !cleanOld || !cleanNew || cleanOld === cleanNew) return false;

    const currentDepts = [
      ...new Set([
        ...(yrDoc.departments || []),
        ...(yrDoc.courses || []).map((c) => c?.department).filter(Boolean)
      ])
    ];
    /** @type {string[]} */
    const nextDepts = [];
    for (const d of currentDepts) {
      const mapped = d === cleanOld ? cleanNew : d;
      if (mapped && !nextDepts.includes(mapped)) nextDepts.push(mapped);
    }
    if (!nextDepts.includes(cleanNew)) nextDepts.push(cleanNew);

    const nowIso = new Date().toISOString();
    yrDoc.departments = nextDepts;
    yrDoc.departmentsUpdatedAt = nowIso;
    yrDoc.metaUpdatedAt = nowIso;
    if (yrDoc.seasonDocs?.[cleanOld]) {
      if (!yrDoc.seasonDocs[cleanNew]) {
        yrDoc.seasonDocs[cleanNew] = { ...yrDoc.seasonDocs[cleanOld], updatedAt: nowIso };
      }
      delete yrDoc.seasonDocs[cleanOld];
    }
    if (Array.isArray(yrDoc.externalTeachers)) {
      for (const ext of yrDoc.externalTeachers) {
        if (ext && ext.season === cleanOld) {
          ext.season = cleanNew;
          ext.updatedAt = nowIso;
        }
      }
    }
    if (Array.isArray(yrDoc.plannedWeeks)) {
      for (const pw of yrDoc.plannedWeeks) {
        if (pw && pw.season === cleanOld) {
          pw.season = cleanNew;
          pw.updatedAt = nowIso;
        }
      }
    }

    let touchedCourses = false;
    for (const c of yrDoc.courses || []) {
      if (c && c.department === cleanOld) {
        c.department = cleanNew;
        c.fieldTimestamps = { ...(c.fieldTimestamps || {}), meta: nowIso };
        c.updatedAt = nowIso;
        touchedCourses = true;
        this._syncPublicSharesForShortCourseObj(yrDoc, c);
      }
    }

    this._persistShortCourseYear(yearId, null, null, touchedCourses);
    this._markSaved();
    this._notify('local');
    return true;
  },

  async deleteShortCourseDepartment(yearId, deptName, fallbackDept = '') {
    const yrDoc = this.getShortCourseYear(yearId);
    const cleanTarget = String(deptName || '').trim();
    if (!yrDoc || !cleanTarget) return false;

    const currentDepts = [
      ...new Set([
        ...(yrDoc.departments || []),
        ...(yrDoc.courses || []).map((c) => c?.department).filter(Boolean)
      ])
    ];
    const remaining = currentDepts.filter((d) => d !== cleanTarget);
    const cleanFallback = String(fallbackDept || '').trim() || remaining[0] || '';

    const nowIso = new Date().toISOString();
    let touchedCourses = false;
    for (const c of yrDoc.courses || []) {
      if (c && c.department === cleanTarget) {
        c.department = cleanFallback;
        c.fieldTimestamps = { ...(c.fieldTimestamps || {}), meta: nowIso };
        c.updatedAt = nowIso;
        touchedCourses = true;
        this._syncPublicSharesForShortCourseObj(yrDoc, c);
      }
    }

    if (touchedCourses && cleanFallback && !remaining.includes(cleanFallback)) {
      remaining.push(cleanFallback);
    }

    yrDoc.departments = remaining;
    yrDoc.departmentsUpdatedAt = nowIso;
    yrDoc.metaUpdatedAt = nowIso;
    if (Array.isArray(yrDoc.externalTeachers)) {
      for (const ext of yrDoc.externalTeachers) {
        if (ext && ext.season === cleanTarget) {
          ext.season = cleanFallback;
          ext.updatedAt = nowIso;
        }
      }
    }
    if (yrDoc.seasonDocs?.[cleanTarget]) {
      if (cleanFallback && !yrDoc.seasonDocs[cleanFallback]) {
        yrDoc.seasonDocs[cleanFallback] = { ...yrDoc.seasonDocs[cleanTarget], updatedAt: nowIso };
      }
      delete yrDoc.seasonDocs[cleanTarget];
    }
    if (Array.isArray(yrDoc.plannedWeeks)) {
      if (cleanFallback) {
        for (const pw of yrDoc.plannedWeeks) {
          if (pw && pw.season === cleanTarget) {
            pw.season = cleanFallback;
            pw.updatedAt = nowIso;
          }
        }
      } else {
        for (const pw of yrDoc.plannedWeeks) {
          if (pw && pw.season === cleanTarget) stampTombstone(yrDoc, pw.id, nowIso);
        }
        yrDoc.plannedWeeks = yrDoc.plannedWeeks.filter((pw) => pw && pw.season !== cleanTarget);
      }
    }

    this._persistShortCourseYear(yearId, null, null, touchedCourses);
    this._markSaved();
    this._notify('local');
    return true;
  },

  async addShortCoursePlannedWeek(yearId, /** @type {Record<string, any>} */ opts = {}) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc) return null;
    const startDate = String(opts.startDate || '').trim();
    const endDate = String(opts.endDate || startDate).trim();
    const season = String(opts.season || '').trim();
    const weekKey = computeShortCourseWeekKey(startDate, endDate);
    if (!weekKey) return null;
    const weekNum = parseShortCourseWeekNumber(weekKey, startDate, endDate) || 27;
    const nowIso = new Date().toISOString();

    if (!Array.isArray(yrDoc.departments)) yrDoc.departments = [];
    if (season && !yrDoc.departments.includes(season)) {
      yrDoc.departments.push(season);
      yrDoc.departmentsUpdatedAt = nowIso;
    }
    if (!Array.isArray(yrDoc.plannedWeeks)) yrDoc.plannedWeeks = [];

    const existing = yrDoc.plannedWeeks.find((pw) => pw && pw.season === season && pw.weekKey === weekKey);
    if (existing) {
      existing.startDate = startDate;
      existing.endDate = endDate;
      existing.weekNum = weekNum;
      existing.updatedAt = nowIso;
      this._persistShortCourseYear(yearId);
      this._markSaved();
      this._notify('local');
      return existing;
    }

    const created = {
      id: `scwk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      weekKey,
      weekNum,
      season,
      startDate,
      endDate,
      updatedAt: nowIso
    };
    yrDoc.plannedWeeks.push(created);
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    this._markSaved();
    this._notify('local');
    return created;
  },

  async deleteShortCoursePlannedWeek(yearId, plannedWeekId) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !plannedWeekId || !Array.isArray(yrDoc.plannedWeeks)) return false;
    const nowIso = new Date().toISOString();
    stampTombstone(yrDoc, plannedWeekId, nowIso);
    yrDoc.plannedWeeks = yrDoc.plannedWeeks.filter((pw) => pw && pw.id !== plannedWeekId);
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yearId);
    this._markSaved();
    this._notify('local');
    return true;
  },

  async saveShortCourseWeekNamedFrame(
    yearId,
    weekKey,
    /** @type {Record<string, any>} */ opts = {},
    silent = false
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !weekKey) return null;
    if (!yrDoc.sharedWeekFrames) yrDoc.sharedWeekFrames = {};

    const nowIso = new Date().toISOString();
    const curFrames = getNormalizedWeekSharedFrames(yrDoc, weekKey);
    const reqId = String(opts.frameId || '').trim();
    const idx = reqId ? curFrames.findIndex((f) => f.id === reqId) : -1;
    const prevFrame =
      idx !== -1
        ? curFrames[idx]
        : {
            id: reqId || `wfr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            name: String(opts.name || 'Fællesramme').trim() || 'Fællesramme',
            icon: String(opts.icon || '🏡').trim() || '🏡',
            defaultForAll:
              opts.defaultForAll !== undefined ? Boolean(opts.defaultForAll) : curFrames.length === 0,
            schedule: [],
            updatedAt: nowIso
          };

    const nextSchedule = Array.isArray(opts.schedule)
      ? stampScheduleBlocksAndRecordRemovals(
          yrDoc,
          prevFrame.schedule,
          stripInheritedBlocksForTrackSave(opts.schedule),
          nowIso
        )
      : prevFrame.schedule;

    const savedFrame = {
      ...prevFrame,
      ...(opts.name !== undefined ? { name: String(opts.name).trim() || prevFrame.name } : {}),
      ...(opts.icon !== undefined ? { icon: String(opts.icon).trim() || prevFrame.icon } : {}),
      ...(opts.defaultForAll !== undefined ? { defaultForAll: Boolean(opts.defaultForAll) } : {}),
      schedule: nextSchedule,
      updatedAt: nowIso
    };

    const nextFrames =
      idx !== -1 ? curFrames.map((f, i) => (i === idx ? savedFrame : f)) : [...curFrames, savedFrame];
    const wkNum = Number(opts.week || parseShortCourseWeekNumber(weekKey) || 27);

    yrDoc.sharedWeekFrames[weekKey] = {
      week: wkNum,
      frames: nextFrames,
      updatedAt: nowIso
    };

    this._persistShortCourseYear(yearId);
    for (const sc of yrDoc.courses || []) {
      this._syncPublicSharesForShortCourseObj(yrDoc, sc);
    }
    this._syncPublicTeacherSharesForShortYear(yrDoc, weekKey);
    this._markSaved();
    if (!silent) this._notify('local');
    return savedFrame;
  },

  async deleteShortCourseWeekNamedFrame(yearId, weekKey, frameId) {
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc || !weekKey || !frameId) return null;
    const curFrames = getNormalizedWeekSharedFrames(yrDoc, weekKey);
    const target = curFrames.find((f) => f.id === frameId);
    if (!target) return null;

    const nowIso = new Date().toISOString();
    const sem = this.getSemester();
    const trash = sem
      ? recordTrashItem(sem, {
          kind: 'schedule_blocks',
          title: `Fællesramme: ${target.name}`,
          subtitle: `Korte kurser ${yearId} (${weekKey})`,
          payload: {
            scopeKind: 'short_week_named_frame',
            yearId,
            weekKey,
            frame: structuredCloneSafe(target),
            previousSchedule: structuredCloneSafe(target.schedule || [])
          },
          userMeta: this._getUserMeta()
        })
      : null;

    stampTombstone(yrDoc, frameId, nowIso);
    const remaining = curFrames.filter((f) => f.id !== frameId);
    yrDoc.sharedWeekFrames[weekKey] = {
      week: parseShortCourseWeekNumber(weekKey) || 27,
      frames: remaining,
      updatedAt: nowIso
    };

    let touchedCourses = false;
    for (const sc of yrDoc.courses || []) {
      if (Array.isArray(sc.activeSharedFrameIds) && sc.activeSharedFrameIds.includes(frameId)) {
        sc.activeSharedFrameIds = sc.activeSharedFrameIds.filter((id) => id !== frameId);
        sc.fieldTimestamps = { ...(sc.fieldTimestamps || {}), meta: nowIso };
        sc.updatedAt = nowIso;
        touchedCourses = true;
      }
      this._syncPublicSharesForShortCourseObj(yrDoc, sc);
    }

    this._syncPublicTeacherSharesForShortYear(yrDoc, weekKey);
    this._persistShortCourseYear(yearId, null, null, touchedCourses);
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify('local');
    return { trash, frame: target };
  },

  async toggleShortCourseSharedFrame(
    courseId,
    weekKey,
    frameId,
    /** @type {boolean | undefined} */ forceActive = undefined,
    yearId = this.currentShortYearId
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    const course = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !course || !weekKey || !frameId) return null;

    const weekFrames = getNormalizedWeekSharedFrames(yrDoc, weekKey);
    const curActive = resolveActiveSharedFrameIdsForCourse(course, weekFrames);
    const nextOn = forceActive !== undefined ? Boolean(forceActive) : !curActive.includes(frameId);
    const nextIds = nextOn ? [...new Set([...curActive, frameId])] : curActive.filter((id) => id !== frameId);

    return this.updateShortCourse(
      courseId,
      {
        activeSharedFrameIds: nextIds,
        inheritSharedWeekFrame: nextIds.length > 0
      },
      false,
      yearId
    );
  },

  async saveShortCourseSharedWeekFrame(
    yearId,
    weekKey,
    /** @type {Record<string, any>} */ opts = {},
    silent = false
  ) {
    const yrDoc = this.getShortCourseYear(yearId);
    const curFrames = getNormalizedWeekSharedFrames(yrDoc, weekKey);
    const targetId = curFrames[0]?.id || 'default';
    return this.saveShortCourseWeekNamedFrame(
      yearId,
      weekKey,
      {
        frameId: targetId,
        ...(opts.title !== undefined ? { name: opts.title } : {}),
        ...(opts.week !== undefined ? { week: opts.week } : {}),
        ...(opts.schedule !== undefined ? { schedule: opts.schedule } : {})
      },
      silent
    );
  },

  async addShortCourse(yearId = this.currentShortYearId, courseData = {}) {
    const yrDocForSanitize = this.getShortCourseYear(yearId);
    if (courseData && Array.isArray(courseData.leaders)) {
      courseData = {
        ...courseData,
        leaders: this._sanitizeShortCourseTeachers(courseData.leaders, yrDocForSanitize)
      };
    }
    const yrDoc = this.getShortCourseYear(yearId);
    if (!yrDoc) return null;
    const nowIso = new Date().toISOString();
    const sDate = courseData.startDate || `${yearId.slice(-4)}-07-03`;
    const eDate = courseData.endDate || `${yearId.slice(-4)}-07-09`;
    const dept = String(courseData.department || '').trim();

    const isFam = Boolean(courseData.isFamilyCourse || /familie/i.test(courseData.title || ''));
    const created = {
      id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      annualCourseId: courseData.annualCourseId || '',
      department: dept,
      title: String(courseData.title || 'Nyt kort kursus').trim(),
      subtitle: courseData.subtitle || '',
      icon: courseData.icon || (isFam ? '👨‍👩‍👧‍👦' : '☀️'),
      startDate: sDate,
      endDate: eDate,
      startTime: courseData.startTime || '15:00',
      endTime: courseData.endTime || '10:00',
      isFamilyCourse: isFam,
      expectedStudents: Number(courseData.expectedStudents || 35),
      leaders: Array.isArray(courseData.leaders)
        ? courseData.leaders
        : this.currentUser && !this.isCalendarOnlyUser()
          ? [this.currentUser.id]
          : [],
      overviewHtml: courseData.overviewHtml || '',
      scheduleNotes: '',
      internalNotes: '',
      docOverrides: {},
      inheritSharedWeekFrame: true,
      excludedSharedWeekIds: [],
      links: [],
      schedule: [],
      subTracks: isFam
        ? [
            {
              id: `trk-vok-${Date.now()}`,
              name: 'Voksne',
              icon: '🧑',
              color: '#0284c7',
              leaders: [],
              schedule: [],
              excludedCommonIds: []
            },
            {
              id: `trk-brn-${Date.now() + 1}`,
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
      updatedAt: nowIso
    };

    yrDoc.courses.push(created);
    yrDoc.courses.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
    this._persistShortCourseYear(yearId, created.id);
    this._markSaved();
    this._notify('local');
    return created;
  },

  async updateShortCourse(courseId, updates, silent = false, yearId = this.currentShortYearId) {
    const yrDocForSanitize = this.getShortCourseYear(yearId);
    if (updates && Array.isArray(updates.leaders)) {
      updates = { ...updates, leaders: this._sanitizeShortCourseTeachers(updates.leaders, yrDocForSanitize) };
    }
    const yrDoc = this.getShortCourseYear(yearId);
    const idx = (yrDoc?.courses || []).findIndex((c) => c.id === courseId);
    if (!yrDoc || idx === -1) return null;
    const prev = yrDoc.courses[idx];
    const nowIso = new Date().toISOString();
    const cleanUpdates = { ...updates };
    const holderCopy = { ...prev };

    const nextFt = { ...(prev.fieldTimestamps || {}) };
    for (const fk of ['overviewHtml', 'scheduleNotes', 'internalNotes', 'links', 'shares']) {
      if (fk in cleanUpdates) nextFt[fk] = nowIso;
    }
    if (
      'title' in cleanUpdates ||
      'department' in cleanUpdates ||
      'startDate' in cleanUpdates ||
      'endDate' in cleanUpdates ||
      'leaders' in cleanUpdates ||
      'approvedBy' in cleanUpdates ||
      'approvedDate' in cleanUpdates ||
      'isFamilyCourse' in cleanUpdates ||
      'activeSharedFrameIds' in cleanUpdates ||
      'inheritSharedWeekFrame' in cleanUpdates ||
      'excludedSharedWeekIds' in cleanUpdates
    ) {
      nextFt.meta = nowIso;
    }

    let nextDocOvTs = prev.docOverridesTimestamps ? { ...prev.docOverridesTimestamps } : undefined;
    if (cleanUpdates.docOverrides && typeof cleanUpdates.docOverrides === 'object') {
      nextDocOvTs = { ...(prev.docOverridesTimestamps || {}) };
      const prevOv = prev.docOverrides || {};
      const allOvKeys = new Set([...Object.keys(prevOv), ...Object.keys(cleanUpdates.docOverrides)]);
      for (const ok of allOvKeys) {
        if (prevOv[ok] !== cleanUpdates.docOverrides[ok]) {
          nextDocOvTs[ok] = nowIso;
        }
      }
    }

    if (cleanUpdates.schedule !== undefined) {
      nextFt.schedule = nowIso;
      const stripped = stripInheritedBlocksForTrackSave(cleanUpdates.schedule);
      cleanUpdates.schedule = stampScheduleBlocksAndRecordRemovals(
        holderCopy,
        prev.schedule,
        stripped,
        nowIso
      );
    }
    if (cleanUpdates.department && !yrDoc.departments.includes(cleanUpdates.department)) {
      yrDoc.departments.push(cleanUpdates.department);
    }
    const updated = {
      ...prev,
      ...(holderCopy.deletedIds ? { deletedIds: holderCopy.deletedIds } : {}),
      ...cleanUpdates,
      fieldTimestamps: nextFt,
      ...(nextDocOvTs ? { docOverridesTimestamps: nextDocOvTs } : {}),
      updatedAt: nowIso
    };
    yrDoc.courses[idx] = updated;
    yrDoc.courses.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
    if (updated.annualCourseId && (this.isAdmin() || this.mode !== 'firebase')) {
      const ap = this.getAnnualPlansMap()?.[yearId];
      const apIdx = (ap?.courses || []).findIndex((ac) => ac.id === updated.annualCourseId);
      if (ap && apIdx !== -1) {
        const curAc = ap.courses[apIdx];
        if (
          curAc.title !== updated.title ||
          curAc.startDate !== updated.startDate ||
          curAc.endDate !== updated.endDate ||
          Number(curAc.expectedStudents || 0) !== Number(updated.expectedStudents || 0)
        ) {
          ap.courses[apIdx] = {
            ...curAc,
            title: updated.title,
            startDate: updated.startDate,
            endDate: updated.endDate,
            expectedStudents: Number(updated.expectedStudents || curAc.expectedStudents || 0),
            updatedAt: nowIso
          };
          ap.updatedAt = nowIso;
          this._persistLocal({ kind: 'annual_plans', entityId: yearId });
        }
      }
    }
    this._persistShortCourseYear(yearId, courseId);
    this._syncPublicSharesForShortCourseObj(yrDoc, updated);
    this._syncPublicTeacherSharesForShortYear(yrDoc);
    this._markSaved();
    if (!silent) this._notify('local');
    return updated;
  },

  async deleteShortCourse(courseId, yearId = this.currentShortYearId, { skipAnnualSync = false } = {}) {
    const yrDoc = this.getShortCourseYear(yearId);
    const target = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !target) return null;

    const sem = this.getSemester();
    const trash = sem
      ? recordTrashItem(sem, {
          kind: 'short_course',
          title: target.title,
          subtitle: `${target.department || yearId} (${target.startDate || ''})`,
          payload: { yearId, course: target },
          userMeta: this._getUserMeta()
        })
      : null;

    const shares = normalizeShortCourseSharesMap(target.shares);
    for (const pKey of /** @type {const} */ (['schedule', 'lessons', 'ministry'])) {
      if (shares[pKey]?.shareId) {
        this._publishOrUnpublishPublicShareDoc(shares[pKey].shareId, false, null);
      }
    }

    stampTombstone(yrDoc, courseId);
    yrDoc.courses = (yrDoc.courses || []).filter((c) => c.id !== courseId);
    if (!skipAnnualSync && target.annualCourseId && (this.isAdmin() || this.mode !== 'firebase')) {
      const ap = this.getAnnualPlansMap()?.[yearId];
      if (ap && Array.isArray(ap.courses) && ap.courses.some((ac) => ac.id === target.annualCourseId)) {
        const nowIso = new Date().toISOString();
        stampTombstone(ap, target.annualCourseId, nowIso);
        ap.courses = ap.courses.filter((ac) => ac.id !== target.annualCourseId);
        ap.updatedAt = nowIso;
        this._persistLocal({ kind: 'annual_plans', entityId: yearId });
      }
    }
    this._syncPublicTeacherSharesForShortYear(yrDoc);
    this._persistShortCourseYear(yearId, null, courseId);
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify('local');
    return trash;
  },

  /**
   * @param {string} courseId
   * @param {{ name?: string, icon?: string, color?: string, staffOnly?: boolean, leaders?: string[] }} [opts]
   */
  async addShortCourseSubTrack(
    courseId,
    { name = '', icon = '🎯', color = '#0284c7', staffOnly = false, leaders = [] } = {}
  ) {
    leaders = Array.isArray(leaders)
      ? this._sanitizeShortCourseTeachers(leaders, this.getShortCourseYear())
      : [];
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc) return null;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const nowIso = new Date().toISOString();
    const created = {
      id: `sctrk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: String(name || `Spor ${curTracks.length + 1}`).trim() || `Spor ${curTracks.length + 1}`,
      icon: String(icon || (staffOnly ? '🔒' : '🎯')).trim() || '🎯',
      color: String(color || (staffOnly ? '#475569' : '#0284c7')),
      staffOnly: Boolean(staffOnly),
      leaders: Array.isArray(leaders) ? [...leaders] : [],
      schedule: [],
      excludedCommonIds: [],
      updatedAt: nowIso
    };
    await this.updateShortCourse(courseId, { subTracks: [...curTracks, created] }, false);
    return created;
  },

  async updateShortCourseSubTrack(courseId, trackId, updates, silent = false) {
    if (updates && Array.isArray(updates.leaders)) {
      updates = {
        ...updates,
        leaders: this._sanitizeShortCourseTeachers(updates.leaders, this.getShortCourseYear())
      };
    }
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc) return;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const idx = curTracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const cleanUpdates = { ...updates };
    const nowIso = new Date().toISOString();
    if (cleanUpdates.schedule !== undefined) {
      const stripped = stripInheritedBlocksForTrackSave(cleanUpdates.schedule);
      cleanUpdates.schedule = stampScheduleBlocksAndRecordRemovals(
        sc,
        curTracks[idx].schedule,
        stripped,
        nowIso
      );
    }
    curTracks[idx] = { ...curTracks[idx], ...cleanUpdates, updatedAt: nowIso };
    await this.updateShortCourse(courseId, { subTracks: curTracks }, silent);
  },

  async deleteShortCourseSubTrack(courseId, trackId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc) return null;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    stampTombstone(yrDoc, trackId);
    await this.updateShortCourse(courseId, { subTracks: curTracks.filter((t) => t.id !== trackId) }, false);
    return null;
  },

  async excludeCommonBlockOnShortCourseTrack(courseId, trackId, commonBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    await this.updateShortCourseSubTrack(courseId, trackId, { excludedCommonIds: nextEx }, false);
  },

  async restoreCommonBlockOnShortCourseTrack(courseId, trackId, commonBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = tr.excludedCommonIds.filter((id) => id !== String(commonBlockId));
    await this.updateShortCourseSubTrack(courseId, trackId, { excludedCommonIds: nextEx }, false);
  },

  async customizeCommonBlockOnShortCourseTrack(courseId, trackId, commonBlockId, mergedCommonPool = []) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !commonBlockId) return null;
    const commonBlk =
      (mergedCommonPool || []).find(
        (b) =>
          String(b._commonBlockId || b.id) === String(commonBlockId) || String(b.id) === String(commonBlockId)
      ) || (sc.schedule || []).find((b) => String(b.id) === String(commonBlockId));
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!commonBlk || !tr) return null;

    const cleanSrc =
      stripInheritedBlocksForTrackSave([
        { ...commonBlk, _isInheritedCommon: false, _isFromSharedWeekFrame: false, id: 'tmp' }
      ])[0] || commonBlk;
    const clonedBlk = {
      ...JSON.parse(JSON.stringify(cleanSrc)),
      id: `sctrkblk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    };
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    await this.updateShortCourseSubTrack(
      courseId,
      trackId,
      {
        excludedCommonIds: nextEx,
        schedule: [...tr.schedule, clonedBlk]
      },
      false
    );
    return clonedBlk.id;
  },

  async excludeSharedWeekBlockOnShortCourse(courseId, sharedBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!sc || !sharedBlockId) return;
    const nextEx = [...new Set([...(sc.excludedSharedWeekIds || []), String(sharedBlockId)])];
    await this.updateShortCourse(courseId, { excludedSharedWeekIds: nextEx }, false);
  },

  async restoreSharedWeekBlockOnShortCourse(courseId, sharedBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!sc || !sharedBlockId) return;
    const nextEx = (sc.excludedSharedWeekIds || []).filter((id) => id !== String(sharedBlockId));
    await this.updateShortCourse(courseId, { excludedSharedWeekIds: nextEx }, false);
  },

  async saveShortCourseShareProfile(
    courseId,
    profileKey,
    configPatch = {},
    { regenerateToken = false } = {}
  ) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !['schedule', 'lessons', 'ministry'].includes(profileKey)) return null;

    const prevMap = normalizeShortCourseSharesMap(sc.shares);
    const prevProfile = prevMap[profileKey];
    const oldShareId = prevProfile.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;

    const nextMap = normalizeShortCourseSharesMap({
      ...prevMap,
      [profileKey]: {
        ...prevProfile,
        ...configPatch,
        shareId: nextShareId,
        updatedAt: new Date().toISOString()
      }
    });

    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }

    await this.updateShortCourse(courseId, { shares: nextMap }, false);
    return nextMap[profileKey];
  },

  /**
   * Importerer både `[Fælles]` og `[Spor: ...]` atomart på en Rejseuge / Temauge / Særlig dag.
   * Ved `importMode === 'replace'` gemmes eksisterende skema i Papirkurven til 1-klik fortrydelse.
   */
  async importMultiTrackToSpecialWeek(swId, { commonBlocks = [], tracks = [], importMode = 'replace' } = {}) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;

    const prevSnapshot = {
      schedule: structuredCloneSafe(sw.schedule || []),
      subTracks: structuredCloneSafe(sw.subTracks || [])
    };
    const trash =
      importMode === 'replace' && (prevSnapshot.schedule.length > 0 || prevSnapshot.subTracks.length > 0)
        ? this.recordCustomSemesterTrash('schedule_blocks', `Før tekst-import på ${sw.title}`, sw.title, {
            scopeKind: 'special',
            swId: sw.id,
            previousSchedule: prevSnapshot.schedule
          })
        : null;

    const nowIso = new Date().toISOString();
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const nextTracks = [...curTracks];

    for (const impTr of tracks) {
      const matchIdx = nextTracks.findIndex(
        (t) => t.name.trim().toLowerCase() === impTr.name.trim().toLowerCase()
      );
      if (matchIdx !== -1) {
        const existing = nextTracks[matchIdx];
        nextTracks[matchIdx] = {
          ...existing,
          icon: impTr.icon || existing.icon,
          schedule:
            importMode === 'merge' ? [...(existing.schedule || []), ...impTr.schedule] : [...impTr.schedule],
          updatedAt: nowIso
        };
      } else {
        nextTracks.push({
          id: `swtrk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: impTr.name,
          icon: impTr.icon || '🎯',
          color: impTr.color || '#0284c7',
          leaders: this.currentUser && !this.isCalendarOnlyUser() ? [this.currentUser.id] : [],
          schedule: [...impTr.schedule],
          excludedCommonIds: [],
          updatedAt: nowIso
        });
      }
    }

    const nextCommon =
      importMode === 'merge'
        ? [...(sw.schedule || []), ...commonBlocks]
        : commonBlocks.length > 0 || importMode === 'replace'
          ? [...commonBlocks]
          : [...(sw.schedule || [])];

    await this.updateSpecialWeek(swId, {
      schedule: nextCommon,
      subTracks: nextTracks
    });

    return { trash, prevSnapshot };
  },

  /**
   * Importerer både `[Fælles]` og `[Spor: ...]` atomart på et Kort Højskolekursus (fx Familiehøjskole Voksne/Børn).
   */
  async importMultiTrackToShortCourse(
    courseId,
    { commonBlocks = [], tracks = [], importMode = 'replace' } = {}
  ) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc) return null;

    const prevSnapshot = {
      schedule: structuredCloneSafe(sc.schedule || []),
      subTracks: structuredCloneSafe(sc.subTracks || [])
    };
    const trash =
      importMode === 'replace' && (prevSnapshot.schedule.length > 0 || prevSnapshot.subTracks.length > 0)
        ? this.recordCustomSemesterTrash('schedule_blocks', `Før tekst-import på ${sc.title}`, sc.title, {
            scopeKind: 'short_course',
            courseId: sc.id,
            previousSchedule: prevSnapshot.schedule
          })
        : null;

    const nowIso = new Date().toISOString();
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const nextTracks = [...curTracks];

    for (const impTr of tracks) {
      const matchIdx = nextTracks.findIndex(
        (t) => t.name.trim().toLowerCase() === impTr.name.trim().toLowerCase()
      );
      if (matchIdx !== -1) {
        const existing = nextTracks[matchIdx];
        nextTracks[matchIdx] = {
          ...existing,
          icon: impTr.icon || existing.icon,
          schedule:
            importMode === 'merge' ? [...(existing.schedule || []), ...impTr.schedule] : [...impTr.schedule],
          updatedAt: nowIso
        };
      } else {
        nextTracks.push({
          id: `sctrk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: impTr.name,
          icon: impTr.icon || '🎯',
          color: impTr.color || '#0284c7',
          leaders: this.currentUser && !this.isCalendarOnlyUser() ? [this.currentUser.id] : [],
          schedule: [...impTr.schedule],
          excludedCommonIds: [],
          updatedAt: nowIso
        });
      }
    }

    const nextCommon =
      importMode === 'merge'
        ? [...(sc.schedule || []), ...commonBlocks]
        : commonBlocks.length > 0 || importMode === 'replace'
          ? [...commonBlocks]
          : [...(sc.schedule || [])];

    await this.updateShortCourse(courseId, {
      schedule: nextCommon,
      subTracks: nextTracks
    });

    return { trash, prevSnapshot };
  }
};
