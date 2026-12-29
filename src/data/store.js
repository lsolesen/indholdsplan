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

  _setupSyncListeners(...args) {
    return localPersistenceStoreSlice._setupSyncListeners.call(this, ...args);
  }
  _enqueueFirestoreWrite(...args) {
    return localPersistenceStoreSlice._enqueueFirestoreWrite.call(this, ...args);
  }
  _recordOfflineOpIfNeeded(...args) {
    return localPersistenceStoreSlice._recordOfflineOpIfNeeded.call(this, ...args);
  }
  async flushOfflineQueue(...args) {
    return localPersistenceStoreSlice.flushOfflineQueue.call(this, ...args);
  }
  async _initLocal(...args) {
    return localPersistenceStoreSlice._initLocal.call(this, ...args);
  }
  _persistArchiveIndexToIdb(...args) {
    return localPersistenceStoreSlice._persistArchiveIndexToIdb.call(this, ...args);
  }
  async _indexAllStoredSemestersInBackground(...args) {
    return localPersistenceStoreSlice._indexAllStoredSemestersInBackground.call(this, ...args);
  }
  async ensureSemesterLoaded(...args) {
    return localPersistenceStoreSlice.ensureSemesterLoaded.call(this, ...args);
  }
  _mergeFullSemesters(...args) {
    return localPersistenceStoreSlice._mergeFullSemesters.call(this, ...args);
  }
  // === FIREBASE MULTI-USER MOTOR (TRANSAKTIONER, LAZY-LOAD & GOOGLE WORKSPACE AUTH) ===
  async _initFirebase(...args) {
    return firestoreStoreSlice._initFirebase.call(this, ...args);
  }
  async signInWithGoogle(...args) {
    return firestoreStoreSlice.signInWithGoogle.call(this, ...args);
  }
  async signOutUser(...args) {
    return firestoreStoreSlice.signOutUser.call(this, ...args);
  }
  _detachAllFirestoreListeners(...args) {
    return firestoreStoreSlice._detachAllFirestoreListeners.call(this, ...args);
  }
  _attachGlobalFirestoreListeners(...args) {
    return firestoreStoreSlice._attachGlobalFirestoreListeners.call(this, ...args);
  }
  _attachSemesterFirestoreListeners(...args) {
    return firestoreStoreSlice._attachSemesterFirestoreListeners.call(this, ...args);
  }
  async _fetchSingleSemesterFromFirestore(...args) {
    return firestoreStoreSlice._fetchSingleSemesterFromFirestore.call(this, ...args);
  }
  async _loadFromFirestore(...args) {
    return firestoreStoreSlice._loadFromFirestore.call(this, ...args);
  }
  async _syncOfferingGranularToFirestore(...args) {
    return firestoreStoreSlice._syncOfferingGranularToFirestore.call(this, ...args);
  }
  async _syncSingleRevisionToFirestore(...args) {
    return firestoreStoreSlice._syncSingleRevisionToFirestore.call(this, ...args);
  }
  async _syncSingleSpecialWeekToFirestore(...args) {
    return firestoreStoreSlice._syncSingleSpecialWeekToFirestore.call(this, ...args);
  }
  async _deleteSpecialWeekFromFirestore(...args) {
    return firestoreStoreSlice._deleteSpecialWeekFromFirestore.call(this, ...args);
  }
  async _syncSingleChecklistItemToFirestore(...args) {
    return firestoreStoreSlice._syncSingleChecklistItemToFirestore.call(this, ...args);
  }
  async ensureOfferingRevisionsLoaded(...args) {
    return firestoreStoreSlice.ensureOfferingRevisionsLoaded.call(this, ...args);
  }
  async _syncSemesterMetaGranularToFirestore(...args) {
    return firestoreStoreSlice._syncSemesterMetaGranularToFirestore.call(this, ...args);
  }
  async _syncMasterCalendarToFirestore(...args) {
    return firestoreStoreSlice._syncMasterCalendarToFirestore.call(this, ...args);
  }
  async _syncAnnualPlansToFirestore(...args) {
    return firestoreStoreSlice._syncAnnualPlansToFirestore.call(this, ...args);
  }
  async _syncTeachersToFirestore(...args) {
    return firestoreStoreSlice._syncTeachersToFirestore.call(this, ...args);
  }
  async _syncSettingsToFirestore(...args) {
    return firestoreStoreSlice._syncSettingsToFirestore.call(this, ...args);
  }
  async _saveWholeSemesterToFirestore(...args) {
    return firestoreStoreSlice._saveWholeSemesterToFirestore.call(this, ...args);
  }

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

  _reconcileTeachersAndLoadedPlans(...args) {
    return teachersStoreSlice._reconcileTeachersAndLoadedPlans.call(this, ...args);
  }
  _sanitizeShortCourseTeachers(...args) {
    return teachersStoreSlice._sanitizeShortCourseTeachers.call(this, ...args);
  }
  _sanitizeTeacherEmails(...args) {
    return teachersStoreSlice._sanitizeTeacherEmails.call(this, ...args);
  }
  async _cascadeTeacherRemapAcrossAllPlans(...args) {
    return teachersStoreSlice._cascadeTeacherRemapAcrossAllPlans.call(this, ...args);
  }
  async updateTeacherEmail(...args) {
    return teachersStoreSlice.updateTeacherEmail.call(this, ...args);
  }
  async updateTeacherProfile(...args) {
    return teachersStoreSlice.updateTeacherProfile.call(this, ...args);
  }
  async setTeacherArchived(...args) {
    return teachersStoreSlice.setTeacherArchived.call(this, ...args);
  }
  async createApprovedShortCourseSnapshot(...args) {
    return backupsAndSnapshotsStoreSlice.createApprovedShortCourseSnapshot.call(this, ...args);
  }
  async getApprovedShortCourseSnapshotBlob(...args) {
    return backupsAndSnapshotsStoreSlice.getApprovedShortCourseSnapshotBlob.call(this, ...args);
  }
  async exportSingleShortCourseYearJson(...args) {
    return backupsAndSnapshotsStoreSlice.exportSingleShortCourseYearJson.call(this, ...args);
  }
  async importSingleShortCourseYearJson(...args) {
    return backupsAndSnapshotsStoreSlice.importSingleShortCourseYearJson.call(this, ...args);
  }
  async deleteShortCourseYear(...args) {
    return backupsAndSnapshotsStoreSlice.deleteShortCourseYear.call(this, ...args);
  }

  getAllSemesters() {
    return Object.values(this.state.semesters);
  }

  isSemesterClosed(...args) {
    return checklistAndDocsStoreSlice.isSemesterClosed.call(this, ...args);
  }
  isShortCourseYearClosed(...args) {
    return checklistAndDocsStoreSlice.isShortCourseYearClosed.call(this, ...args);
  }
  async setSemesterClosed(...args) {
    return checklistAndDocsStoreSlice.setSemesterClosed.call(this, ...args);
  }
  async setShortCourseYearClosed(...args) {
    return checklistAndDocsStoreSlice.setShortCourseYearClosed.call(this, ...args);
  }
  async ensureOpenPlansLoadedForPulse(...args) {
    return checklistAndDocsStoreSlice.ensureOpenPlansLoadedForPulse.call(this, ...args);
  }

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

  async saveBaseSchedule(...args) {
    return weeksAndTemplatesStoreSlice.saveBaseSchedule.call(this, ...args);
  }
  async saveOfferingWithHistory(...args) {
    return offeringsStoreSlice.saveOfferingWithHistory.call(this, ...args);
  }
  async upsertLinkedLessonFromSchedule(...args) {
    return offeringsStoreSlice.upsertLinkedLessonFromSchedule.call(this, ...args);
  }
  syncLinkedLessonOnBlockMove(...args) {
    return offeringsStoreSlice.syncLinkedLessonOnBlockMove.call(this, ...args);
  }
  async createOffering(...args) {
    return offeringsStoreSlice.createOffering.call(this, ...args);
  }
  async createOfferingCheckpoint(...args) {
    return offeringRevisionsAndTodosStoreSlice.createOfferingCheckpoint.call(this, ...args);
  }
  async toggleOfferingRevisionPin(...args) {
    return offeringRevisionsAndTodosStoreSlice.toggleOfferingRevisionPin.call(this, ...args);
  }
  async deleteOfferingRevision(...args) {
    return offeringRevisionsAndTodosStoreSlice.deleteOfferingRevision.call(this, ...args);
  }
  async restoreOfferingRevision(...args) {
    return offeringRevisionsAndTodosStoreSlice.restoreOfferingRevision.call(this, ...args);
  }
  async setOfferingArchived(...args) {
    return offeringsStoreSlice.setOfferingArchived.call(this, ...args);
  }
  async deleteOffering(...args) {
    return offeringsStoreSlice.deleteOffering.call(this, ...args);
  }
  async upsertLessons(...args) {
    return offeringsStoreSlice.upsertLessons.call(this, ...args);
  }
  async updateWeek(...args) {
    return weeksAndTemplatesStoreSlice.updateWeek.call(this, ...args);
  }
  async setWeekOffDay(...args) {
    return weeksAndTemplatesStoreSlice.setWeekOffDay.call(this, ...args);
  }
  async toggleWeekHolidayTeaching(...args) {
    return weeksAndTemplatesStoreSlice.toggleWeekHolidayTeaching.call(this, ...args);
  }
  _recalcAllNormalWeeksStats(...args) {
    return weeksAndTemplatesStoreSlice._recalcAllNormalWeeksStats.call(this, ...args);
  }
  async addSemesterHoliday(...args) {
    return weeksAndTemplatesStoreSlice.addSemesterHoliday.call(this, ...args);
  }
  async deleteSemesterHoliday(...args) {
    return weeksAndTemplatesStoreSlice.deleteSemesterHoliday.call(this, ...args);
  }
  async setDayModeByIsoDate(...args) {
    return weeksAndTemplatesStoreSlice.setDayModeByIsoDate.call(this, ...args);
  }
  _recalcWeekFromSpecialWeeks(...args) {
    return specialWeeksStoreSlice._recalcWeekFromSpecialWeeks.call(this, ...args);
  }
  _syncSpecialWeekInMasterCalendar(...args) {
    return specialWeeksStoreSlice._syncSpecialWeekInMasterCalendar.call(this, ...args);
  }
  async syncSpecialWeekToMasterCalendar(...args) {
    return specialWeeksStoreSlice.syncSpecialWeekToMasterCalendar.call(this, ...args);
  }
  async updateSpecialWeek(...args) {
    return specialWeeksStoreSlice.updateSpecialWeek.call(this, ...args);
  }
  async addSpecialWeek(...args) {
    return specialWeeksStoreSlice.addSpecialWeek.call(this, ...args);
  }
  async deleteSpecialWeek(...args) {
    return specialWeeksStoreSlice.deleteSpecialWeek.call(this, ...args);
  }
  async addSpecialWeekSubTrack(...args) {
    return specialWeeksStoreSlice.addSpecialWeekSubTrack.call(this, ...args);
  }
  async updateSpecialWeekSubTrack(...args) {
    return specialWeeksStoreSlice.updateSpecialWeekSubTrack.call(this, ...args);
  }
  async deleteSpecialWeekSubTrack(...args) {
    return specialWeeksStoreSlice.deleteSpecialWeekSubTrack.call(this, ...args);
  }
  async excludeCommonBlockOnSubTrack(...args) {
    return specialWeeksStoreSlice.excludeCommonBlockOnSubTrack.call(this, ...args);
  }
  async restoreCommonBlockOnSubTrack(...args) {
    return specialWeeksStoreSlice.restoreCommonBlockOnSubTrack.call(this, ...args);
  }
  async customizeCommonBlockOnSubTrack(...args) {
    return specialWeeksStoreSlice.customizeCommonBlockOnSubTrack.call(this, ...args);
  }
  async toggleChecklistItem(...args) {
    return checklistAndDocsStoreSlice.toggleChecklistItem.call(this, ...args);
  }
  async addChecklistItem(...args) {
    return checklistAndDocsStoreSlice.addChecklistItem.call(this, ...args);
  }
  async updateChecklistItem(...args) {
    return checklistAndDocsStoreSlice.updateChecklistItem.call(this, ...args);
  }
  async deleteChecklistItem(...args) {
    return checklistAndDocsStoreSlice.deleteChecklistItem.call(this, ...args);
  }
  async placeChecklistItemOnLesson(...args) {
    return checklistAndDocsStoreSlice.placeChecklistItemOnLesson.call(this, ...args);
  }
  async addLessonAgendaItem(...args) {
    return offeringRevisionsAndTodosStoreSlice.addLessonAgendaItem.call(this, ...args);
  }
  async removeLessonAgendaItem(...args) {
    return offeringRevisionsAndTodosStoreSlice.removeLessonAgendaItem.call(this, ...args);
  }
  async addCourseTodo(...args) {
    return offeringRevisionsAndTodosStoreSlice.addCourseTodo.call(this, ...args);
  }
  async toggleCourseTodo(...args) {
    return offeringRevisionsAndTodosStoreSlice.toggleCourseTodo.call(this, ...args);
  }
  async updateCourseTodo(...args) {
    return offeringRevisionsAndTodosStoreSlice.updateCourseTodo.call(this, ...args);
  }
  async deleteCourseTodo(...args) {
    return offeringRevisionsAndTodosStoreSlice.deleteCourseTodo.call(this, ...args);
  }
  async markOfferingReviewed(...args) {
    return offeringRevisionsAndTodosStoreSlice.markOfferingReviewed.call(this, ...args);
  }
  async markChecklistPlacedOnSchedule(...args) {
    return checklistAndDocsStoreSlice.markChecklistPlacedOnSchedule.call(this, ...args);
  }
  async unlinkChecklistPlacement(...args) {
    return checklistAndDocsStoreSlice.unlinkChecklistPlacement.call(this, ...args);
  }
  async updateLawChecklistNote(...args) {
    return checklistAndDocsStoreSlice.updateLawChecklistNote.call(this, ...args);
  }
  async toggleLawChecklist(...args) {
    return checklistAndDocsStoreSlice.toggleLawChecklist.call(this, ...args);
  }
  async addCrossTheme(...args) {
    return checklistAndDocsStoreSlice.addCrossTheme.call(this, ...args);
  }
  async deleteCrossTheme(...args) {
    return checklistAndDocsStoreSlice.deleteCrossTheme.call(this, ...args);
  }
  async saveSchoolDocs(...args) {
    return checklistAndDocsStoreSlice.saveSchoolDocs.call(this, ...args);
  }
  async addTeacher(...args) {
    return teachersStoreSlice.addTeacher.call(this, ...args);
  }
  async updateTeacherEmployment(...args) {
    return teachersStoreSlice.updateTeacherEmployment.call(this, ...args);
  }
  async updateTeacherRole(...args) {
    return teachersStoreSlice.updateTeacherRole.call(this, ...args);
  }
  async saveTeacherMasterProfile(...args) {
    return teachersStoreSlice.saveTeacherMasterProfile.call(this, ...args);
  }
  async setSemesterTeacherEmploymentOverride(...args) {
    return teachersStoreSlice.setSemesterTeacherEmploymentOverride.call(this, ...args);
  }
  async createApprovedSnapshot(...args) {
    return backupsAndSnapshotsStoreSlice.createApprovedSnapshot.call(this, ...args);
  }
  async getApprovedSnapshotBlob(...args) {
    return backupsAndSnapshotsStoreSlice.getApprovedSnapshotBlob.call(this, ...args);
  }
  async addClonedSemester(...args) {
    return backupsAndSnapshotsStoreSlice.addClonedSemester.call(this, ...args);
  }
  async importFromScheduleAppJson(...args) {
    return weeksAndTemplatesStoreSlice.importFromScheduleAppJson.call(this, ...args);
  }

  _markSaved() {
    window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
  }

  ensureScheduleTemplates(...args) {
    return weeksAndTemplatesStoreSlice.ensureScheduleTemplates.call(this, ...args);
  }
  getTemplateForWeek(...args) {
    return weeksAndTemplatesStoreSlice.getTemplateForWeek.call(this, ...args);
  }
  async saveScheduleTemplate(...args) {
    return weeksAndTemplatesStoreSlice.saveScheduleTemplate.call(this, ...args);
  }
  async createScheduleTemplate(...args) {
    return weeksAndTemplatesStoreSlice.createScheduleTemplate.call(this, ...args);
  }
  async deleteScheduleTemplate(...args) {
    return weeksAndTemplatesStoreSlice.deleteScheduleTemplate.call(this, ...args);
  }
  async assignTemplateToWeekRange(...args) {
    return weeksAndTemplatesStoreSlice.assignTemplateToWeekRange.call(this, ...args);
  }
  async saveWeekOverrideSchedule(...args) {
    return weeksAndTemplatesStoreSlice.saveWeekOverrideSchedule.call(this, ...args);
  }
  async resetWeekOverride(...args) {
    return weeksAndTemplatesStoreSlice.resetWeekOverride.call(this, ...args);
  }
  async autoSaveOffering(...args) {
    return offeringsStoreSlice.autoSaveOffering.call(this, ...args);
  }
  async saveGroupMeta(...args) {
    return offeringsStoreSlice.saveGroupMeta.call(this, ...args);
  }
  async addPeriod(...args) {
    return weeksAndTemplatesStoreSlice.addPeriod.call(this, ...args);
  }
  async updatePeriod(...args) {
    return weeksAndTemplatesStoreSlice.updatePeriod.call(this, ...args);
  }
  async deletePeriod(...args) {
    return weeksAndTemplatesStoreSlice.deletePeriod.call(this, ...args);
  }
  async addFlyttedag(...args) {
    return weeksAndTemplatesStoreSlice.addFlyttedag.call(this, ...args);
  }
  async deleteFlyttedag(...args) {
    return weeksAndTemplatesStoreSlice.deleteFlyttedag.call(this, ...args);
  }
  getSettings(...args) {
    return checklistAndDocsStoreSlice.getSettings.call(this, ...args);
  }
  getDisruptionPalette(...args) {
    return checklistAndDocsStoreSlice.getDisruptionPalette.call(this, ...args);
  }
  async moveScheduleBlockToIsoDate(...args) {
    return weeksAndTemplatesStoreSlice.moveScheduleBlockToIsoDate.call(this, ...args);
  }
  async saveDisruptionPalette(...args) {
    return checklistAndDocsStoreSlice.saveDisruptionPalette.call(this, ...args);
  }
  async resetDisruptionPalette(...args) {
    return checklistAndDocsStoreSlice.resetDisruptionPalette.call(this, ...args);
  }
  async toggleViggoDaySync(...args) {
    return checklistAndDocsStoreSlice.toggleViggoDaySync.call(this, ...args);
  }
  async setViggoDaysBatch(...args) {
    return checklistAndDocsStoreSlice.setViggoDaysBatch.call(this, ...args);
  }
  async updateSettings(...args) {
    return checklistAndDocsStoreSlice.updateSettings.call(this, ...args);
  }
  async updateSemesterMeta(...args) {
    return checklistAndDocsStoreSlice.updateSemesterMeta.call(this, ...args);
  }
  async syncGroupPlannedHours(...args) {
    return offeringsStoreSlice.syncGroupPlannedHours.call(this, ...args);
  }
  async exportBackupJson(...args) {
    return backupsAndSnapshotsStoreSlice.exportBackupJson.call(this, ...args);
  }
  parseSingleSemesterCandidates(...args) {
    return backupsAndSnapshotsStoreSlice.parseSingleSemesterCandidates.call(this, ...args);
  }
  previewSingleSemesterImport(...args) {
    return backupsAndSnapshotsStoreSlice.previewSingleSemesterImport.call(this, ...args);
  }
  async commitSingleSemesterImport(...args) {
    return backupsAndSnapshotsStoreSlice.commitSingleSemesterImport.call(this, ...args);
  }
  async exportSingleSemesterJson(...args) {
    return backupsAndSnapshotsStoreSlice.exportSingleSemesterJson.call(this, ...args);
  }
  async deleteSingleSemester(...args) {
    return backupsAndSnapshotsStoreSlice.deleteSingleSemester.call(this, ...args);
  }
  async importBackupJson(...args) {
    return backupsAndSnapshotsStoreSlice.importBackupJson.call(this, ...args);
  }
  _getProposalHost(...args) {
    return scheduleProposalsStoreSlice._getProposalHost.call(this, ...args);
  }
  async createScheduleProposal(...args) {
    return scheduleProposalsStoreSlice.createScheduleProposal.call(this, ...args);
  }
  async updateScheduleProposal(...args) {
    return scheduleProposalsStoreSlice.updateScheduleProposal.call(this, ...args);
  }
  async deleteScheduleProposal(...args) {
    return scheduleProposalsStoreSlice.deleteScheduleProposal.call(this, ...args);
  }
  async loadBaseScheduleIntoProposal(...args) {
    return scheduleProposalsStoreSlice.loadBaseScheduleIntoProposal.call(this, ...args);
  }
  async applyBaseScheduleToSpecialWeek(...args) {
    return scheduleProposalsStoreSlice.applyBaseScheduleToSpecialWeek.call(this, ...args);
  }
  async applyScheduleProposalAsActive(...args) {
    return scheduleProposalsStoreSlice.applyScheduleProposalAsActive.call(this, ...args);
  }
  async syncCatalogFromSeedPreservingSchedule(...args) {
    return backupsAndSnapshotsStoreSlice.syncCatalogFromSeedPreservingSchedule.call(this, ...args);
  }
  getMasterCalendar(...args) {
    return calendarAnnualStoreSlice.getMasterCalendar.call(this, ...args);
  }
  _computeMasterViggoSig(...args) {
    return calendarAnnualStoreSlice._computeMasterViggoSig.call(this, ...args);
  }
  async upsertMasterCalendarCell(...args) {
    return calendarAnnualStoreSlice.upsertMasterCalendarCell.call(this, ...args);
  }
  async updateMasterCalendarVihDetail(...args) {
    return calendarAnnualStoreSlice.updateMasterCalendarVihDetail.call(this, ...args);
  }
  async updateMasterCalendarOtherTrackSpan(...args) {
    return calendarAnnualStoreSlice.updateMasterCalendarOtherTrackSpan.call(this, ...args);
  }
  async batchConfirmPlannedInRange(...args) {
    return calendarAnnualStoreSlice.batchConfirmPlannedInRange.call(this, ...args);
  }
  async toggleMasterCalendarViggo(...args) {
    return calendarAnnualStoreSlice.toggleMasterCalendarViggo.call(this, ...args);
  }
  async batchMasterCalendarViggo(...args) {
    return calendarAnnualStoreSlice.batchMasterCalendarViggo.call(this, ...args);
  }
  async addMasterCalendarProposal(...args) {
    return calendarAnnualStoreSlice.addMasterCalendarProposal.call(this, ...args);
  }
  async deleteMasterCalendarProposal(...args) {
    return calendarAnnualStoreSlice.deleteMasterCalendarProposal.call(this, ...args);
  }
  async placeMasterCalendarProposalOnDates(...args) {
    return calendarAnnualStoreSlice.placeMasterCalendarProposalOnDates.call(this, ...args);
  }
  async pushCalendarItemToWeekScheduleBlock(...args) {
    return calendarAnnualStoreSlice.pushCalendarItemToWeekScheduleBlock.call(this, ...args);
  }
  async pushCalendarRangeToSpecialWeek(...args) {
    return calendarAnnualStoreSlice.pushCalendarRangeToSpecialWeek.call(this, ...args);
  }
  async pushCalendarDayToWeekMode(...args) {
    return calendarAnnualStoreSlice.pushCalendarDayToWeekMode.call(this, ...args);
  }
  async pushCalendarItemToChecklist(...args) {
    return calendarAnnualStoreSlice.pushCalendarItemToChecklist.call(this, ...args);
  }
  async importMasterCalendarCsv(...args) {
    return calendarAnnualStoreSlice.importMasterCalendarCsv.call(this, ...args);
  }
  getAnnualPlansMap(...args) {
    return calendarAnnualStoreSlice.getAnnualPlansMap.call(this, ...args);
  }
  getAnnualPlanYearsSorted(...args) {
    return calendarAnnualStoreSlice.getAnnualPlanYearsSorted.call(this, ...args);
  }
  async createAnnualPlanYear(...args) {
    return calendarAnnualStoreSlice.createAnnualPlanYear.call(this, ...args);
  }
  async updateAnnualPlanMeta(...args) {
    return calendarAnnualStoreSlice.updateAnnualPlanMeta.call(this, ...args);
  }
  _getAnnualCoursesContainer(...args) {
    return calendarAnnualStoreSlice._getAnnualCoursesContainer.call(this, ...args);
  }
  async addAnnualPlanCourse(...args) {
    return calendarAnnualStoreSlice.addAnnualPlanCourse.call(this, ...args);
  }
  async updateAnnualPlanCourse(...args) {
    return calendarAnnualStoreSlice.updateAnnualPlanCourse.call(this, ...args);
  }
  async deleteAnnualPlanCourse(...args) {
    return calendarAnnualStoreSlice.deleteAnnualPlanCourse.call(this, ...args);
  }
  async createAnnualPlanProposal(...args) {
    return calendarAnnualStoreSlice.createAnnualPlanProposal.call(this, ...args);
  }
  async updateAnnualPlanProposalMeta(...args) {
    return calendarAnnualStoreSlice.updateAnnualPlanProposalMeta.call(this, ...args);
  }
  async deleteAnnualPlanProposal(...args) {
    return calendarAnnualStoreSlice.deleteAnnualPlanProposal.call(this, ...args);
  }
  async activateAnnualPlanProposal(...args) {
    return calendarAnnualStoreSlice.activateAnnualPlanProposal.call(this, ...args);
  }
  async syncAnnualPlanToMasterCalendar(...args) {
    return calendarAnnualStoreSlice.syncAnnualPlanToMasterCalendar.call(this, ...args);
  }
  async syncOrCreateSemesterFromAnnualCourse(...args) {
    return calendarAnnualStoreSlice.syncOrCreateSemesterFromAnnualCourse.call(this, ...args);
  }
  recordCustomSemesterTrash(...args) {
    return trashAndSharesStoreSlice.recordCustomSemesterTrash.call(this, ...args);
  }
  getAllTrashItems(...args) {
    return trashAndSharesStoreSlice.getAllTrashItems.call(this, ...args);
  }
  async restoreTrashItem(...args) {
    return trashAndSharesStoreSlice.restoreTrashItem.call(this, ...args);
  }
  async listDeletedSemesterBackups(...args) {
    return trashAndSharesStoreSlice.listDeletedSemesterBackups.call(this, ...args);
  }
  async restoreDeletedSemesterBackup(...args) {
    return trashAndSharesStoreSlice.restoreDeletedSemesterBackup.call(this, ...args);
  }
  async _publishOrUnpublishPublicShareDoc(...args) {
    return trashAndSharesStoreSlice._publishOrUnpublishPublicShareDoc.call(this, ...args);
  }
  _syncPublicShareForSpecialWeekObj(...args) {
    return trashAndSharesStoreSlice._syncPublicShareForSpecialWeekObj.call(this, ...args);
  }
  _syncPublicShareForOfferingObj(...args) {
    return trashAndSharesStoreSlice._syncPublicShareForOfferingObj.call(this, ...args);
  }
  async saveSpecialWeekStudentShareConfig(...args) {
    return trashAndSharesStoreSlice.saveSpecialWeekStudentShareConfig.call(this, ...args);
  }
  async saveSpecialWeekStaffShareConfig(...args) {
    return trashAndSharesStoreSlice.saveSpecialWeekStaffShareConfig.call(this, ...args);
  }
  async saveCourseStudentShareConfig(...args) {
    return trashAndSharesStoreSlice.saveCourseStudentShareConfig.call(this, ...args);
  }
  async subscribeToPublicShareDoc(...args) {
    return trashAndSharesStoreSlice.subscribeToPublicShareDoc.call(this, ...args);
  }
  _firestoreSafeShortYearKey(...args) {
    return shortCoursesStoreSlice._firestoreSafeShortYearKey.call(this, ...args);
  }
  getShortCourseYearsMap(...args) {
    return shortCoursesStoreSlice.getShortCourseYearsMap.call(this, ...args);
  }
  getShortCourseYearIdsSorted(...args) {
    return shortCoursesStoreSlice.getShortCourseYearIdsSorted.call(this, ...args);
  }
  getShortCourseYear(...args) {
    return shortCoursesStoreSlice.getShortCourseYear.call(this, ...args);
  }
  _autoSyncShortYearWithAnnualPlan(...args) {
    return shortCoursesStoreSlice._autoSyncShortYearWithAnnualPlan.call(this, ...args);
  }
  async ensureShortCourseYearLoaded(...args) {
    return shortCoursesStoreSlice.ensureShortCourseYearLoaded.call(this, ...args);
  }
  async setCurrentShortYear(...args) {
    return shortCoursesStoreSlice.setCurrentShortYear.call(this, ...args);
  }
  _persistShortCourseYear(...args) {
    return shortCoursesStoreSlice._persistShortCourseYear.call(this, ...args);
  }
  async _loadShortCourseYearFromFirestore(...args) {
    return shortCoursesStoreSlice._loadShortCourseYearFromFirestore.call(this, ...args);
  }
  _attachShortCourseYearFirestoreListeners(...args) {
    return shortCoursesStoreSlice._attachShortCourseYearFirestoreListeners.call(this, ...args);
  }
  async _syncShortCourseYearToFirestore(...args) {
    return shortCoursesStoreSlice._syncShortCourseYearToFirestore.call(this, ...args);
  }
  _syncPublicTeacherSharesForShortYear(...args) {
    return shortCoursesStoreSlice._syncPublicTeacherSharesForShortYear.call(this, ...args);
  }
  async addShortCourseExternalTeacher(...args) {
    return shortCoursesStoreSlice.addShortCourseExternalTeacher.call(this, ...args);
  }
  async updateShortCourseExternalTeacher(...args) {
    return shortCoursesStoreSlice.updateShortCourseExternalTeacher.call(this, ...args);
  }
  async deleteShortCourseExternalTeacher(...args) {
    return shortCoursesStoreSlice.deleteShortCourseExternalTeacher.call(this, ...args);
  }
  async saveShortCourseTeacherWeekShare(...args) {
    return shortCoursesStoreSlice.saveShortCourseTeacherWeekShare.call(this, ...args);
  }
  _syncPublicSharesForShortCourseObj(...args) {
    return shortCoursesStoreSlice._syncPublicSharesForShortCourseObj.call(this, ...args);
  }
  async syncShortCoursesWithAnnualPlan(...args) {
    return shortCoursesStoreSlice.syncShortCoursesWithAnnualPlan.call(this, ...args);
  }
  async saveShortCourseYearFrameworkDocs(...args) {
    return shortCoursesStoreSlice.saveShortCourseYearFrameworkDocs.call(this, ...args);
  }
  async addShortCourseDepartment(...args) {
    return shortCoursesStoreSlice.addShortCourseDepartment.call(this, ...args);
  }
  async renameShortCourseDepartment(...args) {
    return shortCoursesStoreSlice.renameShortCourseDepartment.call(this, ...args);
  }
  async deleteShortCourseDepartment(...args) {
    return shortCoursesStoreSlice.deleteShortCourseDepartment.call(this, ...args);
  }
  async addShortCoursePlannedWeek(...args) {
    return shortCoursesStoreSlice.addShortCoursePlannedWeek.call(this, ...args);
  }
  async deleteShortCoursePlannedWeek(...args) {
    return shortCoursesStoreSlice.deleteShortCoursePlannedWeek.call(this, ...args);
  }
  async saveShortCourseWeekNamedFrame(...args) {
    return shortCoursesStoreSlice.saveShortCourseWeekNamedFrame.call(this, ...args);
  }
  async deleteShortCourseWeekNamedFrame(...args) {
    return shortCoursesStoreSlice.deleteShortCourseWeekNamedFrame.call(this, ...args);
  }
  async toggleShortCourseSharedFrame(...args) {
    return shortCoursesStoreSlice.toggleShortCourseSharedFrame.call(this, ...args);
  }
  async saveShortCourseSharedWeekFrame(...args) {
    return shortCoursesStoreSlice.saveShortCourseSharedWeekFrame.call(this, ...args);
  }
  async addShortCourse(...args) {
    return shortCoursesStoreSlice.addShortCourse.call(this, ...args);
  }
  async updateShortCourse(...args) {
    return shortCoursesStoreSlice.updateShortCourse.call(this, ...args);
  }
  async deleteShortCourse(...args) {
    return shortCoursesStoreSlice.deleteShortCourse.call(this, ...args);
  }
  async addShortCourseSubTrack(...args) {
    return shortCoursesStoreSlice.addShortCourseSubTrack.call(this, ...args);
  }
  async updateShortCourseSubTrack(...args) {
    return shortCoursesStoreSlice.updateShortCourseSubTrack.call(this, ...args);
  }
  async deleteShortCourseSubTrack(...args) {
    return shortCoursesStoreSlice.deleteShortCourseSubTrack.call(this, ...args);
  }
  async excludeCommonBlockOnShortCourseTrack(...args) {
    return shortCoursesStoreSlice.excludeCommonBlockOnShortCourseTrack.call(this, ...args);
  }
  async restoreCommonBlockOnShortCourseTrack(...args) {
    return shortCoursesStoreSlice.restoreCommonBlockOnShortCourseTrack.call(this, ...args);
  }
  async customizeCommonBlockOnShortCourseTrack(...args) {
    return shortCoursesStoreSlice.customizeCommonBlockOnShortCourseTrack.call(this, ...args);
  }
  async excludeSharedWeekBlockOnShortCourse(...args) {
    return shortCoursesStoreSlice.excludeSharedWeekBlockOnShortCourse.call(this, ...args);
  }
  async restoreSharedWeekBlockOnShortCourse(...args) {
    return shortCoursesStoreSlice.restoreSharedWeekBlockOnShortCourse.call(this, ...args);
  }
  async saveShortCourseShareProfile(...args) {
    return shortCoursesStoreSlice.saveShortCourseShareProfile.call(this, ...args);
  }
  async importMultiTrackToSpecialWeek(...args) {
    return shortCoursesStoreSlice.importMultiTrackToSpecialWeek.call(this, ...args);
  }
  async importMultiTrackToShortCourse(...args) {
    return shortCoursesStoreSlice.importMultiTrackToShortCourse.call(this, ...args);
  }
  async resetDemoData(...args) {
    return backupsAndSnapshotsStoreSlice.resetDemoData.call(this, ...args);
  }
}

export const store = new IndholdsplanStore();
