/**
 * Kerne-store & samlet metode-facade for VIH Indholdsplan (src/data/store.js).
 * Domænelogik og persistens er opdelt i fokuserede src/data/store-*.js slices.
 */
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { buildSemesterCatalogEntry } from '../domain/revision-utils.js';
import { healSemesterIntegrity } from '../domain/semester-integrity.js';
import { USE_FIREBASE } from '../firebase-config.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { backupsAndSnapshotsStoreSlice } from './store-backups-and-snapshots.js';
import { calendarAnnualStoreSlice } from './store-calendar-annual.js';
import { checklistAndDocsStoreSlice } from './store-checklist-and-docs.js';
import { firestoreStoreSlice } from './store-firestore.js';
import { localPersistenceStoreSlice } from './store-local-persistence.js';
import { SCHEMA_VERSION } from './store-migration.js';
import { offeringRevisionsAndTodosStoreSlice } from './store-offering-revisions-and-todos.js';
import { offeringsStoreSlice } from './store-offerings.js';
import { scheduleProposalsStoreSlice } from './store-schedule-proposals.js';
import { shortCoursesStoreSlice } from './store-short-courses.js';
import { specialWeeksStoreSlice } from './store-special-weeks.js';
import { teachersStoreSlice } from './store-teachers.js';
import { trashAndSharesStoreSlice } from './store-trash-and-shares.js';
import { weeksAndTemplatesStoreSlice } from './store-weeks-and-templates.js';
import { syncEngine } from './sync-engine.js';

class IndholdsplanStore {
  constructor() {
    this.mode = USE_FIREBASE ? 'firebase' : 'local';
    this.state = null;
    this.currentSemesterId = 'F2027';
    this.currentShortYearId = '2026/2027';
    this.currentUser = null;
    this.authStatus = this.mode === 'firebase' ? 'loading' : 'ready'; // 'loading' | 'signed_out' | 'unauthorized' | 'ready'
    this.authError = '';
    this.listeners = new Set();
    this.db = null;
    this.auth = null;
    /** @type {any} */
    this._fb = null;
    this.migratedFromKey = null;
    this.migratedToIndexedDb = false;
    this._notifyFrame = null;
    this._pendingNotifySource = 'local';
    this._pendingNotifyScope = null;
    this._unsubGlobalSnapshots = [];
    this._unsubSemesterSnapshots = [];
    this._unsubShortCourseSnapshots = [];
    this._attachedShortYearId = null;
    this._attachedLiveSemId = null;
    this._txQueues = new Map();
    this._semesterCatalog = {};
    this._shortCourseCatalog = {};
    /** @type {Set<string>} */
    this._deletedShortYearIds = new Set();
    this.needsInitialSetup = false;
    this.storageOpenFailed = false;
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
    const loadedCount = allSems.filter((s) => !s._isStub).length;
    const allShortYrs = Object.values(this.state?.shortCourseYears || {});
    const loadedShortCount = allShortYrs.filter((y) => !y._isStub).length;
    return {
      mode: this.mode,
      engine:
        this.mode === 'firebase'
          ? 'IndexedDB + Live Firestore (Transaktioner)'
          : 'IndexedDB (Asynkron Højkapacitet)',
      totalSemesters: allSems.length,
      loadedSemestersInRam: loadedCount,
      lazyStubSemesters: allSems.length - loadedCount,
      totalShortCourseYears: allShortYrs.length,
      loadedShortYearsInRam: loadedShortCount,
      pendingOfflineOps: syncEngine.pendingOps.length,
      isOnline: syncEngine.isOnline
    };
  }

  async init(opts = {}) {
    const isTestEnv = Boolean(
      /** @type {any} */ (import.meta).env?.MODE === 'test' ||
        /** @type {any} */ (globalThis).__vitest_worker__
    );
    const autoSeedIfEmpty = opts.autoSeedIfEmpty ?? isTestEnv;
    this.needsInitialSetup = false;
    this.storageOpenFailed = false;
    if (this.mode === 'firebase') {
      await this._initFirebase({ autoSeedIfEmpty });
    } else {
      await this._initLocal({ autoSeedIfEmpty });
    }
    if (!this.storageOpenFailed && !this.needsInitialSetup) {
      this._setupSyncListeners();
      this._indexAllStoredSemestersInBackground();
    }
    this._notifyImmediate('local');
  }

  /** @type {typeof localPersistenceStoreSlice._setupSyncListeners} */
  _setupSyncListeners = localPersistenceStoreSlice._setupSyncListeners;
  /** @type {typeof localPersistenceStoreSlice._enqueueFirestoreWrite} */
  _enqueueFirestoreWrite = localPersistenceStoreSlice._enqueueFirestoreWrite;
  /** @type {typeof localPersistenceStoreSlice._recordOfflineOpIfNeeded} */
  _recordOfflineOpIfNeeded = localPersistenceStoreSlice._recordOfflineOpIfNeeded;
  /** @type {typeof localPersistenceStoreSlice.flushOfflineQueue} */
  flushOfflineQueue = localPersistenceStoreSlice.flushOfflineQueue;
  /** @type {typeof localPersistenceStoreSlice._initLocal} */
  _initLocal = localPersistenceStoreSlice._initLocal;
  /** @type {typeof localPersistenceStoreSlice.initializeWithSeedData} */
  initializeWithSeedData = localPersistenceStoreSlice.initializeWithSeedData;
  /** @type {typeof localPersistenceStoreSlice.importInitialBackupJson} */
  importInitialBackupJson = localPersistenceStoreSlice.importInitialBackupJson;
  /** @type {typeof localPersistenceStoreSlice._persistArchiveIndexToIdb} */
  _persistArchiveIndexToIdb = localPersistenceStoreSlice._persistArchiveIndexToIdb;
  /** @type {typeof localPersistenceStoreSlice._indexAllStoredSemestersInBackground} */
  _indexAllStoredSemestersInBackground = localPersistenceStoreSlice._indexAllStoredSemestersInBackground;
  /** @type {typeof localPersistenceStoreSlice.ensureSemesterLoaded} */
  ensureSemesterLoaded = localPersistenceStoreSlice.ensureSemesterLoaded;
  /** @type {typeof localPersistenceStoreSlice._mergeFullSemesters} */
  _mergeFullSemesters = localPersistenceStoreSlice._mergeFullSemesters;
  // === FIREBASE MULTI-USER MOTOR (TRANSAKTIONER, LAZY-LOAD & GOOGLE WORKSPACE AUTH) ===
  /** @type {typeof firestoreStoreSlice._initFirebase} */
  _initFirebase = firestoreStoreSlice._initFirebase;
  /** @type {typeof firestoreStoreSlice.signInWithGoogle} */
  signInWithGoogle = firestoreStoreSlice.signInWithGoogle;
  /** @type {typeof firestoreStoreSlice.signOutUser} */
  signOutUser = firestoreStoreSlice.signOutUser;
  /** @type {typeof firestoreStoreSlice._detachAllFirestoreListeners} */
  _detachAllFirestoreListeners = firestoreStoreSlice._detachAllFirestoreListeners;
  /** @type {typeof firestoreStoreSlice._attachGlobalFirestoreListeners} */
  _attachGlobalFirestoreListeners = firestoreStoreSlice._attachGlobalFirestoreListeners;
  /** @type {typeof firestoreStoreSlice._attachSemesterFirestoreListeners} */
  _attachSemesterFirestoreListeners = firestoreStoreSlice._attachSemesterFirestoreListeners;
  /** @type {typeof firestoreStoreSlice._fetchSingleSemesterFromFirestore} */
  _fetchSingleSemesterFromFirestore = firestoreStoreSlice._fetchSingleSemesterFromFirestore;
  /** @type {typeof firestoreStoreSlice._loadFromFirestore} */
  _loadFromFirestore = firestoreStoreSlice._loadFromFirestore;
  /** @type {typeof firestoreStoreSlice._syncOfferingGranularToFirestore} */
  _syncOfferingGranularToFirestore = firestoreStoreSlice._syncOfferingGranularToFirestore;
  /** @type {typeof firestoreStoreSlice._syncSingleRevisionToFirestore} */
  _syncSingleRevisionToFirestore = firestoreStoreSlice._syncSingleRevisionToFirestore;
  /** @type {typeof firestoreStoreSlice._syncSingleSpecialWeekToFirestore} */
  _syncSingleSpecialWeekToFirestore = firestoreStoreSlice._syncSingleSpecialWeekToFirestore;
  /** @type {typeof firestoreStoreSlice._deleteSpecialWeekFromFirestore} */
  _deleteSpecialWeekFromFirestore = firestoreStoreSlice._deleteSpecialWeekFromFirestore;
  /** @type {typeof firestoreStoreSlice._syncSingleChecklistItemToFirestore} */
  _syncSingleChecklistItemToFirestore = firestoreStoreSlice._syncSingleChecklistItemToFirestore;
  /** @type {typeof firestoreStoreSlice.ensureOfferingRevisionsLoaded} */
  ensureOfferingRevisionsLoaded = firestoreStoreSlice.ensureOfferingRevisionsLoaded;
  /** @type {typeof firestoreStoreSlice._syncSemesterMetaGranularToFirestore} */
  _syncSemesterMetaGranularToFirestore = firestoreStoreSlice._syncSemesterMetaGranularToFirestore;
  /** @type {typeof firestoreStoreSlice._syncMasterCalendarToFirestore} */
  _syncMasterCalendarToFirestore = firestoreStoreSlice._syncMasterCalendarToFirestore;
  /** @type {typeof firestoreStoreSlice._syncAnnualPlansToFirestore} */
  _syncAnnualPlansToFirestore = firestoreStoreSlice._syncAnnualPlansToFirestore;
  /** @type {typeof firestoreStoreSlice._syncTeachersToFirestore} */
  _syncTeachersToFirestore = firestoreStoreSlice._syncTeachersToFirestore;
  /** @type {typeof firestoreStoreSlice._syncSettingsToFirestore} */
  _syncSettingsToFirestore = firestoreStoreSlice._syncSettingsToFirestore;
  /** @type {typeof firestoreStoreSlice._saveWholeSemesterToFirestore} */
  _saveWholeSemesterToFirestore = firestoreStoreSlice._saveWholeSemesterToFirestore;

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _accumulateNotifyScope(scope) {
    if (!scope) {
      this._pendingNotifyScope = {
        wildcard: true,
        areas: new Set(),
        semIds: new Set(),
        shortYearIds: new Set(),
        offeringIds: new Set()
      };
      return;
    }
    if (!this._pendingNotifyScope) {
      this._pendingNotifyScope = {
        wildcard: false,
        areas: new Set(),
        semIds: new Set(),
        shortYearIds: new Set(),
        offeringIds: new Set()
      };
    }
    if (this._pendingNotifyScope.wildcard) return;
    if (scope.area) this._pendingNotifyScope.areas.add(scope.area);
    if (scope.semId) this._pendingNotifyScope.semIds.add(scope.semId);
    if (scope.shortYearId) this._pendingNotifyScope.shortYearIds.add(scope.shortYearId);
    if (Array.isArray(scope.offeringIds)) {
      for (const oid of scope.offeringIds) this._pendingNotifyScope.offeringIds.add(oid);
    }
  }

  _notifyImmediate(source = 'local', scope = null) {
    if (this._notifyFrame) {
      cancelAnimationFrame(this._notifyFrame);
      this._notifyFrame = null;
    }
    this._pendingNotifyScope = null;
    const meta = { source, scope };
    for (const fn of this.listeners) fn(this.state, meta);
  }

  _notify(source = 'local', scope = null) {
    if (source === 'local') {
      this._pendingNotifySource = 'local';
      this._accumulateNotifyScope(null);
    } else {
      if (!this._notifyFrame) {
        this._pendingNotifySource = 'remote';
      }
      this._accumulateNotifyScope(scope);
    }

    if (typeof requestAnimationFrame === 'undefined') {
      const snapScope = this._pendingNotifyScope;
      this._notifyImmediate(this._pendingNotifySource, snapScope);
      return;
    }
    if (this._notifyFrame) return;
    this._notifyFrame = requestAnimationFrame(() => {
      const effSource = this._pendingNotifySource || 'local';
      const effScope = this._pendingNotifyScope;
      this._notifyFrame = null;
      this._pendingNotifySource = 'local';
      this._pendingNotifyScope = null;
      for (const fn of this.listeners) fn(this.state, { source: effSource, scope: effScope });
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
        semesterCatalog: this._semesterCatalog,
        shortCourseCatalog: this._shortCourseCatalog,
        deletedShortYearIds: [...(this._deletedShortYearIds || [])]
      }),
      broadcast ? { scope: 'globals' } : null,
      160
    );
  }

  _externalizeTrashPayloadsInHost(hostObj, scope = 'semester', semId = '') {
    if (!hostObj || !Array.isArray(hostObj.trashBin) || hostObj.trashBin.length === 0) return;
    for (const item of hostObj.trashBin) {
      if (!item || !item.id || item.payload === undefined || item._payloadPersisted) continue;
      item._payloadPersisted = true;
      const payloadCopy = structuredCloneSafe(item.payload);
      idbStorage
        .putRecord('snapshots', {
          id: `trashpayload::${item.id}`,
          deletedAt: item.deletedAt || '',
          payload: payloadCopy
        })
        .catch(() => {});
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && this._fb?.setDoc) {
        const { doc, setDoc } = this._fb;
        const ref =
          scope === 'calendar'
            ? doc(this.db, 'masterCalendar', 'meta', 'trash', item.id)
            : doc(this.db, 'semesters', semId || this.currentSemesterId, 'trash', item.id);
        setDoc(ref, { id: item.id, deletedAt: item.deletedAt || '', payload: payloadCopy }).catch(() => {});
      }
    }
  }

  _persistSemesterToIdb(
    sem,
    broadcast = true,
    { singleOfferingId = '', singleOfferingOnly = false, skipCatalogCheck = false } = {}
  ) {
    if (!sem || sem._isStub) return;

    this._externalizeTrashPayloadsInHost(sem, 'semester', sem.id);

    let catalogChanged = false;
    if (!singleOfferingOnly && !skipCatalogCheck) {
      const prevEntryJson = JSON.stringify(this._semesterCatalog[sem.id] || null);
      const nextEntry = buildSemesterCatalogEntry(sem);
      this._semesterCatalog[sem.id] = nextEntry;
      catalogChanged = prevEntryJson !== JSON.stringify(nextEntry);
    }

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

    if (singleOfferingId) {
      const off = (sem.offerings || []).find((o) => o.id === singleOfferingId);
      if (off) {
        archiveService.indexSingleOffering(sem, off);
        this._persistArchiveIndexToIdb();
      }
    } else if (!singleOfferingOnly && !skipCatalogCheck) {
      archiveService.indexSemester(sem);
      this._persistArchiveIndexToIdb();
    }

    if (catalogChanged) {
      this._persistGlobalsToIdb(false);
    }
  }

  _persistLocal(syncTarget = { kind: 'semester_meta' }) {
    const kind = syncTarget.kind || 'semester_meta';
    const isGlobalKind = ['master_calendar', 'annual_plans', 'teacher', 'settings'].includes(kind);

    if (isGlobalKind) {
      if (kind === 'master_calendar' && this.state?.masterCalendar) {
        this._externalizeTrashPayloadsInHost(this.state.masterCalendar, 'calendar', '');
      }
      this._persistGlobalsToIdb(true);
    } else {
      const targetSemId = syncTarget.semId || this.currentSemesterId;
      const sem = this.state.semesters?.[targetSemId];
      if (sem && !sem._isStub) {
        const touchesSemMeta =
          !['course', 'special_week', 'checklist'].includes(kind) || Boolean(syncTarget.alsoSyncSemMeta);
        if (touchesSemMeta) {
          sem.metaUpdatedAt = new Date().toISOString();
        }
        this._persistSemesterToIdb(sem, true, {
          singleOfferingId: kind === 'course' ? syncTarget.entityId || '' : '',
          singleOfferingOnly: kind === 'course',
          skipCatalogCheck: kind === 'checklist'
        });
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
        const yrs =
          syncTarget.years ||
          (/^\d{4}/.test(syncTarget.entityId || '') ? [String(syncTarget.entityId).slice(0, 4)] : null);
        const syncMeta = Boolean(syncTarget.syncMeta || !yrs);
        this._syncMasterCalendarToFirestore({ years: yrs, syncMeta }).catch(console.error);
      } else if (kind === 'teacher') {
        this._syncTeachersToFirestore(syncTarget.entityId || null).catch(console.error);
      } else if (kind === 'settings') {
        this._syncSettingsToFirestore().catch(console.error);
      } else if (kind === 'course' && syncTarget.entityId) {
        const off = sem?.offerings?.find((o) => o.id === syncTarget.entityId);
        if (off) this._syncOfferingGranularToFirestore(sem.id, off).catch(console.error);
      } else if (kind === 'special_week' && syncTarget.entityId && sem && !sem._isStub) {
        const sw = (sem.specialWeeks || []).find((s) => s.id === syncTarget.entityId);
        if (sw) this._syncSingleSpecialWeekToFirestore(sem.id, sw).catch(console.error);
        else this._deleteSpecialWeekFromFirestore(sem.id, syncTarget.entityId).catch(console.error);
        if (syncTarget.alsoSyncSemMeta) this._syncSemesterMetaGranularToFirestore(sem).catch(console.error);
      } else if (kind === 'checklist' && syncTarget.entityId && sem && !sem._isStub) {
        const chk = (sem.checklist || []).find((c) => c.id === syncTarget.entityId);
        if (chk) this._syncSingleChecklistItemToFirestore(sem.id, chk).catch(console.error);
      } else if (sem && !sem._isStub) {
        this._syncSemesterMetaGranularToFirestore(sem).catch(console.error);
      }
    }
  }

  getSemester() {
    const sems = this.state?.semesters || {};
    if (sems[this.currentSemesterId]) return sems[this.currentSemesterId];
    const firstKey = Object.keys(sems)[0];
    if (firstKey) {
      this.currentSemesterId = firstKey;
      return sems[firstKey];
    }
    return null;
  }

  runSemesterIntegrityCheck() {
    const sem = this.getSemester();
    if (!sem) return 0;
    const { repairedCount } = healSemesterIntegrity(sem);
    if (repairedCount > 0) {
      this._persistLocal({ kind: 'semester_meta' });
      this._notify('local');
    }
    return repairedCount;
  }

  /** @type {typeof teachersStoreSlice._reconcileTeachersAndLoadedPlans} */
  _reconcileTeachersAndLoadedPlans = teachersStoreSlice._reconcileTeachersAndLoadedPlans;
  /** @type {typeof teachersStoreSlice._sanitizeShortCourseTeachers} */
  _sanitizeShortCourseTeachers = teachersStoreSlice._sanitizeShortCourseTeachers;
  /** @type {typeof teachersStoreSlice._sanitizeTeacherEmails} */
  _sanitizeTeacherEmails = teachersStoreSlice._sanitizeTeacherEmails;
  /** @type {typeof teachersStoreSlice._cascadeTeacherRemapAcrossAllPlans} */
  _cascadeTeacherRemapAcrossAllPlans = teachersStoreSlice._cascadeTeacherRemapAcrossAllPlans;
  /** @type {typeof teachersStoreSlice.updateTeacherEmail} */
  updateTeacherEmail = teachersStoreSlice.updateTeacherEmail;
  /** @type {typeof teachersStoreSlice.updateTeacherProfile} */
  updateTeacherProfile = teachersStoreSlice.updateTeacherProfile;
  /** @type {typeof teachersStoreSlice.setTeacherArchived} */
  setTeacherArchived = teachersStoreSlice.setTeacherArchived;
  /** @type {typeof backupsAndSnapshotsStoreSlice.createApprovedShortCourseSnapshot} */
  createApprovedShortCourseSnapshot = backupsAndSnapshotsStoreSlice.createApprovedShortCourseSnapshot;
  /** @type {typeof backupsAndSnapshotsStoreSlice.getApprovedShortCourseSnapshotBlob} */
  getApprovedShortCourseSnapshotBlob = backupsAndSnapshotsStoreSlice.getApprovedShortCourseSnapshotBlob;
  /** @type {typeof backupsAndSnapshotsStoreSlice.exportSingleShortCourseYearJson} */
  exportSingleShortCourseYearJson = backupsAndSnapshotsStoreSlice.exportSingleShortCourseYearJson;
  /** @type {typeof backupsAndSnapshotsStoreSlice.importSingleShortCourseYearJson} */
  importSingleShortCourseYearJson = backupsAndSnapshotsStoreSlice.importSingleShortCourseYearJson;
  /** @type {typeof backupsAndSnapshotsStoreSlice.deleteShortCourseYear} */
  deleteShortCourseYear = backupsAndSnapshotsStoreSlice.deleteShortCourseYear;

  getAllSemesters() {
    return Object.values(this.state.semesters);
  }

  /** @type {typeof checklistAndDocsStoreSlice.isSemesterClosed} */
  isSemesterClosed = checklistAndDocsStoreSlice.isSemesterClosed;
  /** @type {typeof checklistAndDocsStoreSlice.isShortCourseYearClosed} */
  isShortCourseYearClosed = checklistAndDocsStoreSlice.isShortCourseYearClosed;
  /** @type {typeof checklistAndDocsStoreSlice.setSemesterClosed} */
  setSemesterClosed = checklistAndDocsStoreSlice.setSemesterClosed;
  /** @type {typeof checklistAndDocsStoreSlice.setShortCourseYearClosed} */
  setShortCourseYearClosed = checklistAndDocsStoreSlice.setShortCourseYearClosed;
  /** @type {typeof checklistAndDocsStoreSlice.ensureOpenPlansLoadedForPulse} */
  ensureOpenPlansLoadedForPulse = checklistAndDocsStoreSlice.ensureOpenPlansLoadedForPulse;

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
    const t = this.state.teachers.find((x) => x.id === email);
    if (t) {
      this.currentUser = t;
      idbStorage.savePrefs({ demoUserEmail: email });
      this._notify('local');
    }
  }

  /** @type {typeof weeksAndTemplatesStoreSlice.saveBaseSchedule} */
  saveBaseSchedule = weeksAndTemplatesStoreSlice.saveBaseSchedule;
  /** @type {typeof offeringsStoreSlice.saveOfferingWithHistory} */
  saveOfferingWithHistory = offeringsStoreSlice.saveOfferingWithHistory;
  /** @type {typeof offeringsStoreSlice.upsertLinkedLessonFromSchedule} */
  upsertLinkedLessonFromSchedule = offeringsStoreSlice.upsertLinkedLessonFromSchedule;
  /** @type {typeof offeringsStoreSlice.syncLinkedLessonOnBlockMove} */
  syncLinkedLessonOnBlockMove = offeringsStoreSlice.syncLinkedLessonOnBlockMove;
  /** @type {typeof offeringsStoreSlice.createOffering} */
  createOffering = offeringsStoreSlice.createOffering;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.createOfferingCheckpoint} */
  createOfferingCheckpoint = offeringRevisionsAndTodosStoreSlice.createOfferingCheckpoint;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.toggleOfferingRevisionPin} */
  toggleOfferingRevisionPin = offeringRevisionsAndTodosStoreSlice.toggleOfferingRevisionPin;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.deleteOfferingRevision} */
  deleteOfferingRevision = offeringRevisionsAndTodosStoreSlice.deleteOfferingRevision;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.restoreOfferingRevision} */
  restoreOfferingRevision = offeringRevisionsAndTodosStoreSlice.restoreOfferingRevision;
  /** @type {typeof offeringsStoreSlice.setOfferingArchived} */
  setOfferingArchived = offeringsStoreSlice.setOfferingArchived;
  /** @type {typeof offeringsStoreSlice.deleteOffering} */
  deleteOffering = offeringsStoreSlice.deleteOffering;
  /** @type {typeof offeringsStoreSlice.upsertLessons} */
  upsertLessons = offeringsStoreSlice.upsertLessons;
  /** @type {typeof weeksAndTemplatesStoreSlice.updateWeek} */
  updateWeek = weeksAndTemplatesStoreSlice.updateWeek;
  /** @type {typeof weeksAndTemplatesStoreSlice.setWeekOffDay} */
  setWeekOffDay = weeksAndTemplatesStoreSlice.setWeekOffDay;
  /** @type {typeof weeksAndTemplatesStoreSlice.toggleWeekHolidayTeaching} */
  toggleWeekHolidayTeaching = weeksAndTemplatesStoreSlice.toggleWeekHolidayTeaching;
  /** @type {typeof weeksAndTemplatesStoreSlice._recalcAllNormalWeeksStats} */
  _recalcAllNormalWeeksStats = weeksAndTemplatesStoreSlice._recalcAllNormalWeeksStats;
  /** @type {typeof weeksAndTemplatesStoreSlice.addSemesterHoliday} */
  addSemesterHoliday = weeksAndTemplatesStoreSlice.addSemesterHoliday;
  /** @type {typeof weeksAndTemplatesStoreSlice.deleteSemesterHoliday} */
  deleteSemesterHoliday = weeksAndTemplatesStoreSlice.deleteSemesterHoliday;
  /** @type {typeof weeksAndTemplatesStoreSlice.setDayModeByIsoDate} */
  setDayModeByIsoDate = weeksAndTemplatesStoreSlice.setDayModeByIsoDate;
  /** @type {typeof weeksAndTemplatesStoreSlice.convertNormalWeekToSpecialWeek} */
  convertNormalWeekToSpecialWeek = weeksAndTemplatesStoreSlice.convertNormalWeekToSpecialWeek;
  /** @type {typeof specialWeeksStoreSlice._recalcWeekFromSpecialWeeks} */
  _recalcWeekFromSpecialWeeks = specialWeeksStoreSlice._recalcWeekFromSpecialWeeks;
  /** @type {typeof specialWeeksStoreSlice._syncSpecialWeekInMasterCalendar} */
  _syncSpecialWeekInMasterCalendar = specialWeeksStoreSlice._syncSpecialWeekInMasterCalendar;
  /** @type {typeof specialWeeksStoreSlice.syncSpecialWeekToMasterCalendar} */
  syncSpecialWeekToMasterCalendar = specialWeeksStoreSlice.syncSpecialWeekToMasterCalendar;
  /** @type {typeof specialWeeksStoreSlice.updateSpecialWeek} */
  updateSpecialWeek = specialWeeksStoreSlice.updateSpecialWeek;
  /** @type {typeof specialWeeksStoreSlice.addSpecialWeek} */
  addSpecialWeek = specialWeeksStoreSlice.addSpecialWeek;
  /** @type {typeof specialWeeksStoreSlice.deleteSpecialWeek} */
  deleteSpecialWeek = specialWeeksStoreSlice.deleteSpecialWeek;
  /** @type {typeof specialWeeksStoreSlice.addSpecialWeekSubTrack} */
  addSpecialWeekSubTrack = specialWeeksStoreSlice.addSpecialWeekSubTrack;
  /** @type {typeof specialWeeksStoreSlice.updateSpecialWeekSubTrack} */
  updateSpecialWeekSubTrack = specialWeeksStoreSlice.updateSpecialWeekSubTrack;
  /** @type {typeof specialWeeksStoreSlice.deleteSpecialWeekSubTrack} */
  deleteSpecialWeekSubTrack = specialWeeksStoreSlice.deleteSpecialWeekSubTrack;
  /** @type {typeof specialWeeksStoreSlice.excludeCommonBlockOnSubTrack} */
  excludeCommonBlockOnSubTrack = specialWeeksStoreSlice.excludeCommonBlockOnSubTrack;
  /** @type {typeof specialWeeksStoreSlice.restoreCommonBlockOnSubTrack} */
  restoreCommonBlockOnSubTrack = specialWeeksStoreSlice.restoreCommonBlockOnSubTrack;
  /** @type {typeof specialWeeksStoreSlice.customizeCommonBlockOnSubTrack} */
  customizeCommonBlockOnSubTrack = specialWeeksStoreSlice.customizeCommonBlockOnSubTrack;
  /** @type {typeof checklistAndDocsStoreSlice.toggleChecklistItem} */
  toggleChecklistItem = checklistAndDocsStoreSlice.toggleChecklistItem;
  /** @type {typeof checklistAndDocsStoreSlice.addChecklistItem} */
  addChecklistItem = checklistAndDocsStoreSlice.addChecklistItem;
  /** @type {typeof checklistAndDocsStoreSlice.updateChecklistItem} */
  updateChecklistItem = checklistAndDocsStoreSlice.updateChecklistItem;
  /** @type {typeof checklistAndDocsStoreSlice.deleteChecklistItem} */
  deleteChecklistItem = checklistAndDocsStoreSlice.deleteChecklistItem;
  /** @type {typeof checklistAndDocsStoreSlice.placeChecklistItemOnLesson} */
  placeChecklistItemOnLesson = checklistAndDocsStoreSlice.placeChecklistItemOnLesson;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.addLessonAgendaItem} */
  addLessonAgendaItem = offeringRevisionsAndTodosStoreSlice.addLessonAgendaItem;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.removeLessonAgendaItem} */
  removeLessonAgendaItem = offeringRevisionsAndTodosStoreSlice.removeLessonAgendaItem;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.addCourseTodo} */
  addCourseTodo = offeringRevisionsAndTodosStoreSlice.addCourseTodo;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.toggleCourseTodo} */
  toggleCourseTodo = offeringRevisionsAndTodosStoreSlice.toggleCourseTodo;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.updateCourseTodo} */
  updateCourseTodo = offeringRevisionsAndTodosStoreSlice.updateCourseTodo;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.deleteCourseTodo} */
  deleteCourseTodo = offeringRevisionsAndTodosStoreSlice.deleteCourseTodo;
  /** @type {typeof offeringRevisionsAndTodosStoreSlice.markOfferingReviewed} */
  markOfferingReviewed = offeringRevisionsAndTodosStoreSlice.markOfferingReviewed;
  /** @type {typeof checklistAndDocsStoreSlice.markChecklistPlacedOnSchedule} */
  markChecklistPlacedOnSchedule = checklistAndDocsStoreSlice.markChecklistPlacedOnSchedule;
  /** @type {typeof checklistAndDocsStoreSlice.unlinkChecklistPlacement} */
  unlinkChecklistPlacement = checklistAndDocsStoreSlice.unlinkChecklistPlacement;
  /** @type {typeof checklistAndDocsStoreSlice.updateLawChecklistNote} */
  updateLawChecklistNote = checklistAndDocsStoreSlice.updateLawChecklistNote;
  /** @type {typeof checklistAndDocsStoreSlice.toggleLawChecklist} */
  toggleLawChecklist = checklistAndDocsStoreSlice.toggleLawChecklist;
  /** @type {typeof checklistAndDocsStoreSlice.addCrossTheme} */
  addCrossTheme = checklistAndDocsStoreSlice.addCrossTheme;
  /** @type {typeof checklistAndDocsStoreSlice.deleteCrossTheme} */
  deleteCrossTheme = checklistAndDocsStoreSlice.deleteCrossTheme;
  /** @type {typeof checklistAndDocsStoreSlice.saveSchoolDocs} */
  saveSchoolDocs = checklistAndDocsStoreSlice.saveSchoolDocs;
  /** @type {typeof teachersStoreSlice.addTeacher} */
  addTeacher = teachersStoreSlice.addTeacher;
  /** @type {typeof teachersStoreSlice.updateTeacherEmployment} */
  updateTeacherEmployment = teachersStoreSlice.updateTeacherEmployment;
  /** @type {typeof teachersStoreSlice.updateTeacherRole} */
  updateTeacherRole = teachersStoreSlice.updateTeacherRole;
  /** @type {typeof teachersStoreSlice.saveTeacherMasterProfile} */
  saveTeacherMasterProfile = teachersStoreSlice.saveTeacherMasterProfile;
  /** @type {typeof teachersStoreSlice.setSemesterTeacherEmploymentOverride} */
  setSemesterTeacherEmploymentOverride = teachersStoreSlice.setSemesterTeacherEmploymentOverride;
  /** @type {typeof backupsAndSnapshotsStoreSlice.createApprovedSnapshot} */
  createApprovedSnapshot = backupsAndSnapshotsStoreSlice.createApprovedSnapshot;
  /** @type {typeof backupsAndSnapshotsStoreSlice.getApprovedSnapshotBlob} */
  getApprovedSnapshotBlob = backupsAndSnapshotsStoreSlice.getApprovedSnapshotBlob;
  /** @type {typeof backupsAndSnapshotsStoreSlice.addClonedSemester} */
  addClonedSemester = backupsAndSnapshotsStoreSlice.addClonedSemester;
  /** @type {typeof weeksAndTemplatesStoreSlice.importFromScheduleAppJson} */
  importFromScheduleAppJson = weeksAndTemplatesStoreSlice.importFromScheduleAppJson;

  _markSaved() {
    window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
  }

  /** @type {typeof weeksAndTemplatesStoreSlice.ensureScheduleTemplates} */
  ensureScheduleTemplates = weeksAndTemplatesStoreSlice.ensureScheduleTemplates;
  /** @type {typeof weeksAndTemplatesStoreSlice.getTemplateForWeek} */
  getTemplateForWeek = weeksAndTemplatesStoreSlice.getTemplateForWeek;
  /** @type {typeof weeksAndTemplatesStoreSlice.saveScheduleTemplate} */
  saveScheduleTemplate = weeksAndTemplatesStoreSlice.saveScheduleTemplate;
  /** @type {typeof weeksAndTemplatesStoreSlice.createScheduleTemplate} */
  createScheduleTemplate = weeksAndTemplatesStoreSlice.createScheduleTemplate;
  /** @type {typeof weeksAndTemplatesStoreSlice.deleteScheduleTemplate} */
  deleteScheduleTemplate = weeksAndTemplatesStoreSlice.deleteScheduleTemplate;
  /** @type {typeof weeksAndTemplatesStoreSlice.assignTemplateToWeekRange} */
  assignTemplateToWeekRange = weeksAndTemplatesStoreSlice.assignTemplateToWeekRange;
  /** @type {typeof weeksAndTemplatesStoreSlice.saveWeekOverrideSchedule} */
  saveWeekOverrideSchedule = weeksAndTemplatesStoreSlice.saveWeekOverrideSchedule;
  /** @type {typeof weeksAndTemplatesStoreSlice.resetWeekOverride} */
  resetWeekOverride = weeksAndTemplatesStoreSlice.resetWeekOverride;
  /** @type {typeof offeringsStoreSlice.autoSaveOffering} */
  autoSaveOffering = offeringsStoreSlice.autoSaveOffering;
  /** @type {typeof offeringsStoreSlice.saveGroupMeta} */
  saveGroupMeta = offeringsStoreSlice.saveGroupMeta;
  /** @type {typeof weeksAndTemplatesStoreSlice.addPeriod} */
  addPeriod = weeksAndTemplatesStoreSlice.addPeriod;
  /** @type {typeof weeksAndTemplatesStoreSlice.updatePeriod} */
  updatePeriod = weeksAndTemplatesStoreSlice.updatePeriod;
  /** @type {typeof weeksAndTemplatesStoreSlice.deletePeriod} */
  deletePeriod = weeksAndTemplatesStoreSlice.deletePeriod;
  /** @type {typeof weeksAndTemplatesStoreSlice.addFlyttedag} */
  addFlyttedag = weeksAndTemplatesStoreSlice.addFlyttedag;
  /** @type {typeof weeksAndTemplatesStoreSlice.deleteFlyttedag} */
  deleteFlyttedag = weeksAndTemplatesStoreSlice.deleteFlyttedag;
  /** @type {typeof checklistAndDocsStoreSlice.getSettings} */
  getSettings = checklistAndDocsStoreSlice.getSettings;
  /** @type {typeof checklistAndDocsStoreSlice.getDisruptionPalette} */
  getDisruptionPalette = checklistAndDocsStoreSlice.getDisruptionPalette;
  /** @type {typeof weeksAndTemplatesStoreSlice.moveScheduleBlockToIsoDate} */
  moveScheduleBlockToIsoDate = weeksAndTemplatesStoreSlice.moveScheduleBlockToIsoDate;
  /** @type {typeof checklistAndDocsStoreSlice.saveDisruptionPalette} */
  saveDisruptionPalette = checklistAndDocsStoreSlice.saveDisruptionPalette;
  /** @type {typeof checklistAndDocsStoreSlice.resetDisruptionPalette} */
  resetDisruptionPalette = checklistAndDocsStoreSlice.resetDisruptionPalette;
  /** @type {typeof checklistAndDocsStoreSlice.toggleViggoDaySync} */
  toggleViggoDaySync = checklistAndDocsStoreSlice.toggleViggoDaySync;
  /** @type {typeof checklistAndDocsStoreSlice.setViggoDaysBatch} */
  setViggoDaysBatch = checklistAndDocsStoreSlice.setViggoDaysBatch;
  /** @type {typeof checklistAndDocsStoreSlice.updateSettings} */
  updateSettings = checklistAndDocsStoreSlice.updateSettings;
  /** @type {typeof checklistAndDocsStoreSlice.updateSemesterMeta} */
  updateSemesterMeta = checklistAndDocsStoreSlice.updateSemesterMeta;
  /** @type {typeof offeringsStoreSlice.syncGroupPlannedHours} */
  syncGroupPlannedHours = offeringsStoreSlice.syncGroupPlannedHours;
  /** @type {typeof backupsAndSnapshotsStoreSlice.exportBackupJson} */
  exportBackupJson = backupsAndSnapshotsStoreSlice.exportBackupJson;
  /** @type {typeof backupsAndSnapshotsStoreSlice.parseSingleSemesterCandidates} */
  parseSingleSemesterCandidates = backupsAndSnapshotsStoreSlice.parseSingleSemesterCandidates;
  /** @type {typeof backupsAndSnapshotsStoreSlice.previewSingleSemesterImport} */
  previewSingleSemesterImport = backupsAndSnapshotsStoreSlice.previewSingleSemesterImport;
  /** @type {typeof backupsAndSnapshotsStoreSlice.commitSingleSemesterImport} */
  commitSingleSemesterImport = backupsAndSnapshotsStoreSlice.commitSingleSemesterImport;
  /** @type {typeof backupsAndSnapshotsStoreSlice.exportSingleSemesterJson} */
  exportSingleSemesterJson = backupsAndSnapshotsStoreSlice.exportSingleSemesterJson;
  /** @type {typeof backupsAndSnapshotsStoreSlice.deleteSingleSemester} */
  deleteSingleSemester = backupsAndSnapshotsStoreSlice.deleteSingleSemester;
  /** @type {typeof backupsAndSnapshotsStoreSlice.importBackupJson} */
  importBackupJson = backupsAndSnapshotsStoreSlice.importBackupJson;
  /** @type {typeof scheduleProposalsStoreSlice._getProposalHost} */
  _getProposalHost = scheduleProposalsStoreSlice._getProposalHost;
  /** @type {typeof scheduleProposalsStoreSlice.createScheduleProposal} */
  createScheduleProposal = scheduleProposalsStoreSlice.createScheduleProposal;
  /** @type {typeof scheduleProposalsStoreSlice.updateScheduleProposal} */
  updateScheduleProposal = scheduleProposalsStoreSlice.updateScheduleProposal;
  /** @type {typeof scheduleProposalsStoreSlice.deleteScheduleProposal} */
  deleteScheduleProposal = scheduleProposalsStoreSlice.deleteScheduleProposal;
  /** @type {typeof scheduleProposalsStoreSlice.loadBaseScheduleIntoProposal} */
  loadBaseScheduleIntoProposal = scheduleProposalsStoreSlice.loadBaseScheduleIntoProposal;
  /** @type {typeof scheduleProposalsStoreSlice.applyBaseScheduleToSpecialWeek} */
  applyBaseScheduleToSpecialWeek = scheduleProposalsStoreSlice.applyBaseScheduleToSpecialWeek;
  /** @type {typeof scheduleProposalsStoreSlice.applyScheduleProposalAsActive} */
  applyScheduleProposalAsActive = scheduleProposalsStoreSlice.applyScheduleProposalAsActive;
  /** @type {typeof scheduleProposalsStoreSlice.renameActiveLiveSchedule} */
  renameActiveLiveSchedule = scheduleProposalsStoreSlice.renameActiveLiveSchedule;
  /** @type {typeof backupsAndSnapshotsStoreSlice.syncCatalogFromSeedPreservingSchedule} */
  syncCatalogFromSeedPreservingSchedule = backupsAndSnapshotsStoreSlice.syncCatalogFromSeedPreservingSchedule;
  /** @type {typeof calendarAnnualStoreSlice.getMasterCalendar} */
  getMasterCalendar = calendarAnnualStoreSlice.getMasterCalendar;
  /** @type {typeof calendarAnnualStoreSlice._computeMasterViggoSig} */
  _computeMasterViggoSig = calendarAnnualStoreSlice._computeMasterViggoSig;
  /** @type {typeof calendarAnnualStoreSlice.upsertMasterCalendarCell} */
  upsertMasterCalendarCell = calendarAnnualStoreSlice.upsertMasterCalendarCell;
  /** @type {typeof calendarAnnualStoreSlice.updateMasterCalendarVihDetail} */
  updateMasterCalendarVihDetail = calendarAnnualStoreSlice.updateMasterCalendarVihDetail;
  /** @type {typeof calendarAnnualStoreSlice.updateMasterCalendarOtherTrackSpan} */
  updateMasterCalendarOtherTrackSpan = calendarAnnualStoreSlice.updateMasterCalendarOtherTrackSpan;
  /** @type {typeof calendarAnnualStoreSlice.batchConfirmPlannedInRange} */
  batchConfirmPlannedInRange = calendarAnnualStoreSlice.batchConfirmPlannedInRange;
  /** @type {typeof calendarAnnualStoreSlice.toggleMasterCalendarViggo} */
  toggleMasterCalendarViggo = calendarAnnualStoreSlice.toggleMasterCalendarViggo;
  /** @type {typeof calendarAnnualStoreSlice.batchMasterCalendarViggo} */
  batchMasterCalendarViggo = calendarAnnualStoreSlice.batchMasterCalendarViggo;
  /** @type {typeof calendarAnnualStoreSlice.addMasterCalendarProposal} */
  addMasterCalendarProposal = calendarAnnualStoreSlice.addMasterCalendarProposal;
  /** @type {typeof calendarAnnualStoreSlice.deleteMasterCalendarProposal} */
  deleteMasterCalendarProposal = calendarAnnualStoreSlice.deleteMasterCalendarProposal;
  /** @type {typeof calendarAnnualStoreSlice.placeMasterCalendarProposalOnDates} */
  placeMasterCalendarProposalOnDates = calendarAnnualStoreSlice.placeMasterCalendarProposalOnDates;
  /** @type {typeof calendarAnnualStoreSlice.pushCalendarItemToWeekScheduleBlock} */
  pushCalendarItemToWeekScheduleBlock = calendarAnnualStoreSlice.pushCalendarItemToWeekScheduleBlock;
  /** @type {typeof calendarAnnualStoreSlice.pushCalendarRangeToSpecialWeek} */
  pushCalendarRangeToSpecialWeek = calendarAnnualStoreSlice.pushCalendarRangeToSpecialWeek;
  /** @type {typeof calendarAnnualStoreSlice.pushCalendarDayToWeekMode} */
  pushCalendarDayToWeekMode = calendarAnnualStoreSlice.pushCalendarDayToWeekMode;
  /** @type {typeof calendarAnnualStoreSlice.pushCalendarItemToChecklist} */
  pushCalendarItemToChecklist = calendarAnnualStoreSlice.pushCalendarItemToChecklist;
  /** @type {typeof calendarAnnualStoreSlice.importMasterCalendarCsv} */
  importMasterCalendarCsv = calendarAnnualStoreSlice.importMasterCalendarCsv;
  /** @type {typeof calendarAnnualStoreSlice.getAnnualPlansMap} */
  getAnnualPlansMap = calendarAnnualStoreSlice.getAnnualPlansMap;
  /** @type {typeof calendarAnnualStoreSlice.getAnnualPlanYearsSorted} */
  getAnnualPlanYearsSorted = calendarAnnualStoreSlice.getAnnualPlanYearsSorted;
  /** @type {typeof calendarAnnualStoreSlice.createAnnualPlanYear} */
  createAnnualPlanYear = calendarAnnualStoreSlice.createAnnualPlanYear;
  /** @type {typeof calendarAnnualStoreSlice.updateAnnualPlanMeta} */
  updateAnnualPlanMeta = calendarAnnualStoreSlice.updateAnnualPlanMeta;
  /** @type {typeof calendarAnnualStoreSlice._getAnnualCoursesContainer} */
  _getAnnualCoursesContainer = calendarAnnualStoreSlice._getAnnualCoursesContainer;
  /** @type {typeof calendarAnnualStoreSlice.addAnnualPlanCourse} */
  addAnnualPlanCourse = calendarAnnualStoreSlice.addAnnualPlanCourse;
  /** @type {typeof calendarAnnualStoreSlice.updateAnnualPlanCourse} */
  updateAnnualPlanCourse = calendarAnnualStoreSlice.updateAnnualPlanCourse;
  /** @type {typeof calendarAnnualStoreSlice.deleteAnnualPlanCourse} */
  deleteAnnualPlanCourse = calendarAnnualStoreSlice.deleteAnnualPlanCourse;
  /** @type {typeof calendarAnnualStoreSlice.createAnnualPlanProposal} */
  createAnnualPlanProposal = calendarAnnualStoreSlice.createAnnualPlanProposal;
  /** @type {typeof calendarAnnualStoreSlice.updateAnnualPlanProposalMeta} */
  updateAnnualPlanProposalMeta = calendarAnnualStoreSlice.updateAnnualPlanProposalMeta;
  /** @type {typeof calendarAnnualStoreSlice.deleteAnnualPlanProposal} */
  deleteAnnualPlanProposal = calendarAnnualStoreSlice.deleteAnnualPlanProposal;
  /** @type {typeof calendarAnnualStoreSlice.activateAnnualPlanProposal} */
  activateAnnualPlanProposal = calendarAnnualStoreSlice.activateAnnualPlanProposal;
  /** @type {typeof calendarAnnualStoreSlice.syncAnnualPlanToMasterCalendar} */
  syncAnnualPlanToMasterCalendar = calendarAnnualStoreSlice.syncAnnualPlanToMasterCalendar;
  /** @type {typeof calendarAnnualStoreSlice.syncOrCreateSemesterFromAnnualCourse} */
  syncOrCreateSemesterFromAnnualCourse = calendarAnnualStoreSlice.syncOrCreateSemesterFromAnnualCourse;
  /** @type {typeof trashAndSharesStoreSlice.recordCustomSemesterTrash} */
  recordCustomSemesterTrash = trashAndSharesStoreSlice.recordCustomSemesterTrash;
  /** @type {typeof trashAndSharesStoreSlice.getAllTrashItems} */
  getAllTrashItems = trashAndSharesStoreSlice.getAllTrashItems;
  /** @type {typeof trashAndSharesStoreSlice.restoreTrashItem} */
  restoreTrashItem = trashAndSharesStoreSlice.restoreTrashItem;
  /** @type {typeof trashAndSharesStoreSlice.listDeletedSemesterBackups} */
  listDeletedSemesterBackups = trashAndSharesStoreSlice.listDeletedSemesterBackups;
  /** @type {typeof trashAndSharesStoreSlice.restoreDeletedSemesterBackup} */
  restoreDeletedSemesterBackup = trashAndSharesStoreSlice.restoreDeletedSemesterBackup;
  /** @type {typeof trashAndSharesStoreSlice._publishOrUnpublishPublicShareDoc} */
  _publishOrUnpublishPublicShareDoc = trashAndSharesStoreSlice._publishOrUnpublishPublicShareDoc;
  /** @type {typeof trashAndSharesStoreSlice._syncPublicShareForSpecialWeekObj} */
  _syncPublicShareForSpecialWeekObj = trashAndSharesStoreSlice._syncPublicShareForSpecialWeekObj;
  /** @type {typeof trashAndSharesStoreSlice._syncPublicShareForOfferingObj} */
  _syncPublicShareForOfferingObj = trashAndSharesStoreSlice._syncPublicShareForOfferingObj;
  /** @type {typeof trashAndSharesStoreSlice.saveSpecialWeekStudentShareConfig} */
  saveSpecialWeekStudentShareConfig = trashAndSharesStoreSlice.saveSpecialWeekStudentShareConfig;
  /** @type {typeof trashAndSharesStoreSlice.saveSpecialWeekStaffShareConfig} */
  saveSpecialWeekStaffShareConfig = trashAndSharesStoreSlice.saveSpecialWeekStaffShareConfig;
  /** @type {typeof trashAndSharesStoreSlice.saveCourseStudentShareConfig} */
  saveCourseStudentShareConfig = trashAndSharesStoreSlice.saveCourseStudentShareConfig;
  /** @type {typeof trashAndSharesStoreSlice._syncPublicShareForFagcafe} */
  _syncPublicShareForFagcafe = trashAndSharesStoreSlice._syncPublicShareForFagcafe;
  /** @type {typeof trashAndSharesStoreSlice.saveSemesterFagcafeShareConfig} */
  saveSemesterFagcafeShareConfig = trashAndSharesStoreSlice.saveSemesterFagcafeShareConfig;
  /** @type {typeof trashAndSharesStoreSlice.subscribeToPublicShareDoc} */
  subscribeToPublicShareDoc = trashAndSharesStoreSlice.subscribeToPublicShareDoc;
  /** @type {typeof shortCoursesStoreSlice._firestoreSafeShortYearKey} */
  _firestoreSafeShortYearKey = shortCoursesStoreSlice._firestoreSafeShortYearKey;
  /** @type {typeof shortCoursesStoreSlice.getShortCourseYearsMap} */
  getShortCourseYearsMap = shortCoursesStoreSlice.getShortCourseYearsMap;
  /** @type {typeof shortCoursesStoreSlice.getShortCourseYearIdsSorted} */
  getShortCourseYearIdsSorted = shortCoursesStoreSlice.getShortCourseYearIdsSorted;
  /** @type {typeof shortCoursesStoreSlice.getShortCourseYear} */
  getShortCourseYear = shortCoursesStoreSlice.getShortCourseYear;
  /** @type {typeof shortCoursesStoreSlice._autoSyncShortYearWithAnnualPlan} */
  _autoSyncShortYearWithAnnualPlan = shortCoursesStoreSlice._autoSyncShortYearWithAnnualPlan;
  /** @type {typeof shortCoursesStoreSlice.ensureShortCourseYearLoaded} */
  ensureShortCourseYearLoaded = shortCoursesStoreSlice.ensureShortCourseYearLoaded;
  /** @type {typeof shortCoursesStoreSlice.setCurrentShortYear} */
  setCurrentShortYear = shortCoursesStoreSlice.setCurrentShortYear;
  /** @type {typeof shortCoursesStoreSlice._persistShortCourseYear} */
  _persistShortCourseYear = shortCoursesStoreSlice._persistShortCourseYear;
  /** @type {typeof shortCoursesStoreSlice._loadShortCourseYearFromFirestore} */
  _loadShortCourseYearFromFirestore = shortCoursesStoreSlice._loadShortCourseYearFromFirestore;
  /** @type {typeof shortCoursesStoreSlice._attachShortCourseYearFirestoreListeners} */
  _attachShortCourseYearFirestoreListeners = shortCoursesStoreSlice._attachShortCourseYearFirestoreListeners;
  /** @type {typeof shortCoursesStoreSlice._syncShortCourseYearToFirestore} */
  _syncShortCourseYearToFirestore = shortCoursesStoreSlice._syncShortCourseYearToFirestore;
  /** @type {typeof shortCoursesStoreSlice._syncPublicTeacherSharesForShortYear} */
  _syncPublicTeacherSharesForShortYear = shortCoursesStoreSlice._syncPublicTeacherSharesForShortYear;
  /** @type {typeof shortCoursesStoreSlice.addShortCourseExternalTeacher} */
  addShortCourseExternalTeacher = shortCoursesStoreSlice.addShortCourseExternalTeacher;
  /** @type {typeof shortCoursesStoreSlice.updateShortCourseExternalTeacher} */
  updateShortCourseExternalTeacher = shortCoursesStoreSlice.updateShortCourseExternalTeacher;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCourseExternalTeacher} */
  deleteShortCourseExternalTeacher = shortCoursesStoreSlice.deleteShortCourseExternalTeacher;
  /** @type {typeof shortCoursesStoreSlice.saveShortCourseTeacherWeekShare} */
  saveShortCourseTeacherWeekShare = shortCoursesStoreSlice.saveShortCourseTeacherWeekShare;
  /** @type {typeof shortCoursesStoreSlice._syncPublicSharesForShortCourseObj} */
  _syncPublicSharesForShortCourseObj = shortCoursesStoreSlice._syncPublicSharesForShortCourseObj;
  /** @type {typeof shortCoursesStoreSlice.syncShortCoursesWithAnnualPlan} */
  syncShortCoursesWithAnnualPlan = shortCoursesStoreSlice.syncShortCoursesWithAnnualPlan;
  /** @type {typeof shortCoursesStoreSlice.saveShortCourseYearFrameworkDocs} */
  saveShortCourseYearFrameworkDocs = shortCoursesStoreSlice.saveShortCourseYearFrameworkDocs;
  /** @type {typeof shortCoursesStoreSlice.addShortCourseDepartment} */
  addShortCourseDepartment = shortCoursesStoreSlice.addShortCourseDepartment;
  /** @type {typeof shortCoursesStoreSlice.renameShortCourseDepartment} */
  renameShortCourseDepartment = shortCoursesStoreSlice.renameShortCourseDepartment;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCourseDepartment} */
  deleteShortCourseDepartment = shortCoursesStoreSlice.deleteShortCourseDepartment;
  /** @type {typeof shortCoursesStoreSlice.addShortCoursePlannedWeek} */
  addShortCoursePlannedWeek = shortCoursesStoreSlice.addShortCoursePlannedWeek;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCoursePlannedWeek} */
  deleteShortCoursePlannedWeek = shortCoursesStoreSlice.deleteShortCoursePlannedWeek;
  /** @type {typeof shortCoursesStoreSlice.saveShortCourseWeekNamedFrame} */
  saveShortCourseWeekNamedFrame = shortCoursesStoreSlice.saveShortCourseWeekNamedFrame;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCourseWeekNamedFrame} */
  deleteShortCourseWeekNamedFrame = shortCoursesStoreSlice.deleteShortCourseWeekNamedFrame;
  /** @type {typeof shortCoursesStoreSlice.toggleShortCourseSharedFrame} */
  toggleShortCourseSharedFrame = shortCoursesStoreSlice.toggleShortCourseSharedFrame;
  /** @type {typeof shortCoursesStoreSlice.saveShortCourseSharedWeekFrame} */
  saveShortCourseSharedWeekFrame = shortCoursesStoreSlice.saveShortCourseSharedWeekFrame;
  /** @type {typeof shortCoursesStoreSlice.addShortCourse} */
  addShortCourse = shortCoursesStoreSlice.addShortCourse;
  /** @type {typeof shortCoursesStoreSlice.updateShortCourse} */
  updateShortCourse = shortCoursesStoreSlice.updateShortCourse;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCourse} */
  deleteShortCourse = shortCoursesStoreSlice.deleteShortCourse;
  /** @type {typeof shortCoursesStoreSlice.addShortCourseSubTrack} */
  addShortCourseSubTrack = shortCoursesStoreSlice.addShortCourseSubTrack;
  /** @type {typeof shortCoursesStoreSlice.updateShortCourseSubTrack} */
  updateShortCourseSubTrack = shortCoursesStoreSlice.updateShortCourseSubTrack;
  /** @type {typeof shortCoursesStoreSlice.deleteShortCourseSubTrack} */
  deleteShortCourseSubTrack = shortCoursesStoreSlice.deleteShortCourseSubTrack;
  /** @type {typeof shortCoursesStoreSlice.excludeCommonBlockOnShortCourseTrack} */
  excludeCommonBlockOnShortCourseTrack = shortCoursesStoreSlice.excludeCommonBlockOnShortCourseTrack;
  /** @type {typeof shortCoursesStoreSlice.restoreCommonBlockOnShortCourseTrack} */
  restoreCommonBlockOnShortCourseTrack = shortCoursesStoreSlice.restoreCommonBlockOnShortCourseTrack;
  /** @type {typeof shortCoursesStoreSlice.customizeCommonBlockOnShortCourseTrack} */
  customizeCommonBlockOnShortCourseTrack = shortCoursesStoreSlice.customizeCommonBlockOnShortCourseTrack;
  /** @type {typeof shortCoursesStoreSlice.excludeSharedWeekBlockOnShortCourse} */
  excludeSharedWeekBlockOnShortCourse = shortCoursesStoreSlice.excludeSharedWeekBlockOnShortCourse;
  /** @type {typeof shortCoursesStoreSlice.restoreSharedWeekBlockOnShortCourse} */
  restoreSharedWeekBlockOnShortCourse = shortCoursesStoreSlice.restoreSharedWeekBlockOnShortCourse;
  /** @type {typeof shortCoursesStoreSlice.saveShortCourseShareProfile} */
  saveShortCourseShareProfile = shortCoursesStoreSlice.saveShortCourseShareProfile;
  /** @type {typeof shortCoursesStoreSlice.importMultiTrackToSpecialWeek} */
  importMultiTrackToSpecialWeek = shortCoursesStoreSlice.importMultiTrackToSpecialWeek;
  /** @type {typeof shortCoursesStoreSlice.importMultiTrackToShortCourse} */
  importMultiTrackToShortCourse = shortCoursesStoreSlice.importMultiTrackToShortCourse;
  /** @type {typeof backupsAndSnapshotsStoreSlice.resetDemoData} */
  resetDemoData = backupsAndSnapshotsStoreSlice.resetDemoData;
}

export const store = new IndholdsplanStore();
