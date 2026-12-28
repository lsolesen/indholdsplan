import {
  buildDateRangeColumns,
  computeRelativeTouchpointWeeks,
  computeVisualScheduleStats,
  enumerateIsoDates,
  getIsoWeekNumber,
  getWeekDatesMap,
  resolveScheduleBlockLink
} from '../domain/calendar-engine.js';
import { cleanSpecialWeekCalendarTitle } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { isPlanClosed } from '../domain/pulse-status-engine.js';
import {
  buildSemesterCatalogEntry,
  buildStubFromCatalogEntry,
  hasMeaningfulUpdates,
  makeCourseSnapshot,
  maybePrependDailyBackup,
  pruneCourseRevisions,
  snapshotsAreEqual,
  stampTombstone
} from '../domain/revision-utils.js';
import { computeContrastTextColor, DISRUPTION_PALETTE } from '../domain/schedule-palette.js';
import {
  buildSingleSemesterExportPackage,
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport
} from '../domain/semester-importer.js';
import { healSemesterIntegrity, healShortCourseYearIntegrity } from '../domain/semester-integrity.js';
import { buildCombinedShortCourseTeachers } from '../domain/short-courses-engine.js';
import { inferPrimaryWeekForDateRange } from '../domain/special-week-dates.js';
import {
  normalizeSpecialWeekSubTracks,
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import {
  buildSingleTeacherUpgradeMap,
  canonicalizeSemesterTeacherRefs,
  canonicalizeShortCourseYearTeacherRefs,
  dedupeTeachersAndBuildAliasMap,
  sanitizeCanonicalTeacherTokens
} from '../domain/teacher-dedup.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { USE_FIREBASE } from '../firebase-config.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { createInitialAnnualPlans } from './seed-aarsplan.js';
import { createInitialShortCourseYears } from './seed-short-courses.js';
import { calendarAnnualStoreSlice } from './store-calendar-annual.js';
import { firestoreStoreSlice } from './store-firestore.js';
import {
  calcScheduleStats,
  deriveSlotsFromBaseSchedule,
  loadSeedsLazy,
  migrateAndNormalizeState,
  SCHEMA_VERSION
} from './store-migration.js';
import { scheduleProposalsStoreSlice } from './store-schedule-proposals.js';
import {
  activeTeacherAliasMap,
  buildShortCourseCatalogEntry,
  buildShortCourseStubFromCatalogEntry,
  stampScheduleBlocksAndRecordRemovals
} from './store-shared-helpers.js';
import { shortCoursesStoreSlice } from './store-short-courses.js';
import { trashAndSharesStoreSlice } from './store-trash-and-shares.js';
import {
  mergeAnnualPlansGranular,
  mergeCourseGranular,
  mergeMasterCalendarsGranular,
  mergeSemesterMetaGranular,
  mergeShortCourseYearGranular,
  syncEngine
} from './sync-engine.js';

/** @type {Promise<boolean> | null} */
let openPlansLoadPromise = null;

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
            this.state.masterCalendar = mergeMasterCalendarsGranular(
              rec.masterCalendar,
              this.state.masterCalendar
            );
          }
          if (rec.annualPlans) {
            this.state.annualPlans = mergeAnnualPlansGranular(rec.annualPlans, this.state.annualPlans);
          }
          if (rec.settings && (rec.settings.updatedAt || '') > (this.state.settings?.updatedAt || '')) {
            this.state.settings = rec.settings;
          }
          if (Array.isArray(rec.teachers)) {
            this.state.teachers = rec.teachers;
            this._reconcileTeachersAndLoadedPlans({ persist: false });
          }
          if (rec.semesterCatalog) {
            this._semesterCatalog = { ...this._semesterCatalog, ...rec.semesterCatalog };
            for (const [sId, entry] of Object.entries(this._semesterCatalog)) {
              if (!this.state.semesters[sId]) {
                this.state.semesters[sId] = buildStubFromCatalogEntry(entry);
              }
            }
          }
          this._notify('remote', { area: 'global' });
        } else if (msg.scope === 'short_courses' && msg.yearId) {
          if (msg.yearId !== this.currentShortYearId && this.state.shortCourseYears?.[msg.yearId]?._isStub) {
            return;
          }
          const rec = await idbStorage.getRecord('shortCourseYears', msg.yearId);
          if (rec) {
            if (!this.state.shortCourseYears) this.state.shortCourseYears = {};
            const curLocal = this.state.shortCourseYears[msg.yearId];
            this.state.shortCourseYears[msg.yearId] =
              !curLocal || curLocal._isStub ? rec : mergeShortCourseYearGranular(rec, curLocal);
            this._notify('remote', { area: 'short', shortYearId: msg.yearId });
          }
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
            const rOffMap = new Map((remoteSem.offerings || []).map((o) => [o.id, o]));
            const lOffMap = new Map((localSem.offerings || []).map((o) => [o.id, o]));
            const allIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
            mergedMeta.offerings = [...allIds].map((id) =>
              mergeCourseGranular(rOffMap.get(id), lOffMap.get(id))
            );
            this.state.semesters[msg.semId] = mergedMeta;
          }
          this._notify('remote', { area: 'long_meta', semId: msg.semId });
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
    const next = prev
      .then(() => asyncTaskFn())
      .catch((err) => {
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
        const calOps = ops.filter((o) => o.kind === 'master_calendar');
        if (calOps.length > 0) {
          const yrs = [
            ...new Set(
              calOps.map((o) => String(o.entityId || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y))
            )
          ];
          const needsMeta = calOps.some((o) => !/^\d{4}$/.test(String(o.entityId || '').slice(0, 4)));
          await this._syncMasterCalendarToFirestore({
            years: yrs.length && !needsMeta ? yrs : null,
            syncMeta: needsMeta || !yrs.length
          });
        }
        if (ops.some((o) => o.kind === 'annual_plans') && this.isAdmin())
          await this._syncAnnualPlansToFirestore();
        if (ops.some((o) => o.kind === 'teacher')) await this._syncTeachersToFirestore();
        if (ops.some((o) => o.kind === 'settings') && this.isAdmin()) await this._syncSettingsToFirestore();

        const touchedCourses = new Set(
          ops.filter((o) => o.kind === 'course').map((o) => `${o.semId}::${o.entityId}`)
        );
        const touchedSw = new Set(
          ops.filter((o) => o.kind === 'special_week').map((o) => `${o.semId}::${o.entityId}`)
        );
        const touchedChk = new Set(
          ops.filter((o) => o.kind === 'checklist').map((o) => `${o.semId}::${o.entityId}`)
        );
        const shortOps = ops.filter((o) => o.kind === 'short_course_year' || o.kind === 'short_course');
        const touchedShortYears = new Set(shortOps.map((o) => o.semId).filter(Boolean));
        for (const yId of touchedShortYears) {
          await this.ensureShortCourseYearLoaded(yId);
          const deletedCourseIds = shortOps
            .filter((o) => o.semId === yId && o.kind === 'short_course' && o.subId === 'deleted')
            .map((o) => o.entityId)
            .filter(Boolean);
          for (const delId of deletedCourseIds) {
            await this._syncShortCourseYearToFirestore(yId, { deletedCourseId: delId });
          }
          await this._syncShortCourseYearToFirestore(yId, { syncAllCourses: true });
        }

        const touchedSemMeta = new Set(
          ops
            .filter(
              (o) =>
                ![
                  'course',
                  'special_week',
                  'checklist',
                  'master_calendar',
                  'annual_plans',
                  'teacher',
                  'settings',
                  'short_course_year',
                  'short_course'
                ].includes(o.kind)
            )
            .map((o) => o.semId)
            .filter(Boolean)
        );
        for (const key of touchedCourses) {
          const [semId, offId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const localOff = this.state.semesters?.[semId]?.offerings?.find((x) => x.id === offId);
          if (localOff) await this._syncOfferingGranularToFirestore(semId, localOff);
        }
        for (const key of touchedSw) {
          const [semId, swId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const swObj = this.state.semesters?.[semId]?.specialWeeks?.find((x) => x.id === swId);
          if (swObj) await this._syncSingleSpecialWeekToFirestore(semId, swObj);
          else await this._deleteSpecialWeekFromFirestore(semId, swId);
        }
        for (const key of touchedChk) {
          const [semId, chkId] = key.split('::');
          await this.ensureSemesterLoaded(semId);
          const chkObj = this.state.semesters?.[semId]?.checklist?.find((x) => x.id === chkId);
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
      syncEngine.clearSyncedOps(ops.map((o) => o.opId));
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
    const globalsRec = await idbStorage.getRecord('globals', 'app_globals');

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
        for (const snap of semObj.snapshots || []) {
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
      this.currentSemesterId =
        prefs.currentSemesterId && catalog[prefs.currentSemesterId]
          ? prefs.currentSemesterId
          : catalog.F2027
            ? 'F2027'
            : semIds[0];

      // Behold kun det aktive semester fuldt i RAM, resten som letvægts-stubbe!
      const lazySemMap = {};
      for (const [sId, entry] of Object.entries(catalog)) {
        lazySemMap[sId] =
          sId === this.currentSemesterId ? fullInitialState.semesters[sId] : buildStubFromCatalogEntry(entry);
      }
      const shortCat = {};
      for (const scYr of Object.values(fullInitialState.shortCourseYears || {})) {
        shortCat[scYr.id] = buildShortCourseCatalogEntry(scYr);
        await idbStorage.putRecord('shortCourseYears', scYr);
      }
      this._shortCourseCatalog = shortCat;
      this.currentShortYearId =
        prefs.currentShortYearId && shortCat[prefs.currentShortYearId]
          ? prefs.currentShortYearId
          : shortCat['2026/2027']
            ? '2026/2027'
            : Object.keys(shortCat)[0] || '2026/2027';
      const lazyShortMap = {};
      for (const [yId, entry] of Object.entries(shortCat)) {
        lazyShortMap[yId] =
          yId === this.currentShortYearId
            ? fullInitialState.shortCourseYears[yId]
            : buildShortCourseStubFromCatalogEntry(entry);
      }
      this.state = {
        ...fullInitialState,
        shortCourseYears: lazyShortMap,
        semesters: lazySemMap
      };
    } else {
      // Lynhurtig $O(1)$ opstart direkte fra IndexedDB: Indlæs KUN globals + det ene aktive semester!
      this._semesterCatalog = globalsRec.semesterCatalog || {};
      const semIds = Object.keys(this._semesterCatalog);
      this.currentSemesterId =
        prefs.currentSemesterId && this._semesterCatalog[prefs.currentSemesterId]
          ? prefs.currentSemesterId
          : this._semesterCatalog.F2027
            ? 'F2027'
            : semIds[0] || 'F2027';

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
        try {
          const normalized = migrateAndNormalizeState(tempStateForMig, seeds);
          activeSem = normalized.semesters[this.currentSemesterId] || activeSem;
          finalSettings = normalized.settings || finalSettings;
          finalTeachers = normalized.teachers || finalTeachers;
          finalMasterCal = normalized.masterCalendar || finalMasterCal;
          finalAnnualPlans = normalized.annualPlans || finalAnnualPlans;
        } catch (migErr) {
          console.warn('Skemamigrering sprunget over — bevarer eksisterende lokale data:', migErr);
          if (!finalMasterCal) finalMasterCal = seeds.createInitialMasterCalendar();
        }
      }

      const semHeal = healSemesterIntegrity(activeSem);
      if (semHeal.repairedCount > 0) {
        for (const sw of activeSem.specialWeeks || []) {
          if (sw?.week) this._recalcWeekFromSpecialWeeks(activeSem, sw.week);
        }
        this._recalcAllNormalWeeksStats(activeSem);
      }
      this._semesterCatalog[this.currentSemesterId] = buildSemesterCatalogEntry(activeSem);
      const lazySemMap = {};
      for (const [sId, entry] of Object.entries(this._semesterCatalog)) {
        lazySemMap[sId] = sId === this.currentSemesterId ? activeSem : buildStubFromCatalogEntry(entry);
      }

      this._deletedShortYearIds = new Set(globalsRec.deletedShortYearIds || []);
      this._shortCourseCatalog = globalsRec.shortCourseCatalog || {};
      for (const yId of Object.keys(this._shortCourseCatalog)) {
        if (this._deletedShortYearIds.has(yId)) delete this._shortCourseCatalog[yId];
      }
      for (const yId of Object.keys(finalAnnualPlans || {})) {
        if (this._deletedShortYearIds.has(yId)) continue;
        if (!this._shortCourseCatalog[yId]) {
          this._shortCourseCatalog[yId] = {
            id: yId,
            label: finalAnnualPlans[yId]?.label || `Skoleåret ${yId}`,
            coursesCount: 0,
            updatedAt: ''
          };
        }
      }
      const syIds = Object.keys(this._shortCourseCatalog);
      this.currentShortYearId =
        prefs.currentShortYearId && this._shortCourseCatalog[prefs.currentShortYearId]
          ? prefs.currentShortYearId
          : this._shortCourseCatalog['2026/2027']
            ? '2026/2027'
            : syIds[0] || '2026/2027';

      let activeShortYr = await idbStorage.getRecord('shortCourseYears', this.currentShortYearId);
      if (!activeShortYr || activeShortYr._isStub) {
        const seededShort = createInitialShortCourseYears(finalAnnualPlans);
        for (const [yId, sDoc] of Object.entries(seededShort)) {
          this._shortCourseCatalog[yId] = buildShortCourseCatalogEntry(sDoc);
          await idbStorage.putRecord('shortCourseYears', sDoc);
        }
        activeShortYr = seededShort[this.currentShortYearId] || Object.values(seededShort)[0];
      }
      activeShortYr._isStub = false;
      const scHeal = healShortCourseYearIntegrity(activeShortYr);
      this._shortCourseCatalog[this.currentShortYearId] = buildShortCourseCatalogEntry(activeShortYr);

      const finalShortYears = {};
      for (const [yId, entry] of Object.entries(this._shortCourseCatalog)) {
        finalShortYears[yId] =
          yId === this.currentShortYearId ? activeShortYr : buildShortCourseStubFromCatalogEntry(entry);
      }

      this.state = {
        schemaVersion: SCHEMA_VERSION,
        settings: finalSettings,
        teachers: finalTeachers,
        masterCalendar: finalMasterCal,
        annualPlans: finalAnnualPlans,
        shortCourseYears: finalShortYears,
        semesters: lazySemMap
      };

      if ((globalsRec.schemaVersion || 0) < SCHEMA_VERSION || semHeal.repairedCount > 0) {
        this._persistGlobalsToIdb(true);
        this._persistSemesterToIdb(activeSem, true);
      }
      if (scHeal.repairedCount > 0) {
        await idbStorage.putRecord('shortCourseYears', structuredCloneSafe(activeShortYr));
      }
    }

    this._reconcileTeachersAndLoadedPlans({ persist: true });
    const prefEmail = prefs.demoUserEmail
      ? activeTeacherAliasMap.get(String(prefs.demoUserEmail).toLowerCase().trim()) || prefs.demoUserEmail
      : '';
    const savedUser = prefEmail && this.state.teachers.find((t) => t.id === prefEmail && !t.archived);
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
      3500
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
      healSemesterIntegrity(loaded);
      if (
        activeTeacherAliasMap.size > 0 &&
        canonicalizeSemesterTeacherRefs(loaded, activeTeacherAliasMap) > 0
      ) {
        await idbStorage.putRecord('semesters', structuredCloneSafe(loaded));
      }
      this.state.semesters[semId] = loaded;
      archiveService.indexSemester(loaded);
      this._semesterCatalog[semId] = buildSemesterCatalogEntry(loaded);
      return loaded;
    }
    return cur || null;
  }

  _mergeFullSemesters(remoteSem, localSem) {
    const mergedMeta = mergeSemesterMetaGranular(remoteSem, localSem);
    const rOffMap = new Map((remoteSem.offerings || []).map((o) => [o.id, o]));
    const lOffMap = new Map((localSem.offerings || []).map((o) => [o.id, o]));
    const allIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
    mergedMeta.offerings = [...allIds].map((id) => mergeCourseGranular(rOffMap.get(id), lOffMap.get(id)));
    mergedMeta._isStub = false;
    return mergedMeta;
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
  _reconcileTeachersAndLoadedPlans({ persist = false } = {}) {
    if (!this.state || !Array.isArray(this.state.teachers)) return false;
    const { canonicalTeachers, aliasToCanonicalId, mergedDuplicateDocs, didChange } =
      dedupeTeachersAndBuildAliasMap(this.state.teachers);

    for (const [al, can] of aliasToCanonicalId.entries()) {
      activeTeacherAliasMap.set(al, can);
    }
    this.state.teachers = canonicalTeachers;

    if (this.currentUser?.id) {
      const mappedMe =
        activeTeacherAliasMap.get(String(this.currentUser.id).toLowerCase().trim()) || this.currentUser.id;
      const freshMe = this.state.teachers.find((t) => t.id === mappedMe);
      if (freshMe) this.currentUser = freshMe;
    }

    const touchedSemesters = [];
    for (const sem of Object.values(this.state.semesters || {})) {
      if (sem && !sem._isStub) {
        const fixes = canonicalizeSemesterTeacherRefs(sem, activeTeacherAliasMap);
        if (fixes > 0) touchedSemesters.push(sem);
      }
    }

    const touchedShortYears = [];
    for (const yr of Object.values(this.state.shortCourseYears || {})) {
      if (yr && !yr._isStub) {
        const fixes = canonicalizeShortCourseYearTeacherRefs(yr, activeTeacherAliasMap);
        if (fixes > 0) touchedShortYears.push(yr);
      }
    }

    if (persist && (didChange || touchedSemesters.length > 0 || touchedShortYears.length > 0)) {
      this._persistGlobalsToIdb(false);
      for (const sem of touchedSemesters) {
        idbStorage.putRecord('semesters', structuredCloneSafe(sem)).catch(() => {});
      }
      for (const yr of touchedShortYears) {
        idbStorage.putRecord('shortCourseYears', structuredCloneSafe(yr)).catch(() => {});
      }
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && this.isAdmin()) {
        const { doc, setDoc } = this._fb || {};
        if (doc && setDoc) {
          const nowIso = new Date().toISOString();
          for (const dup of mergedDuplicateDocs) {
            setDoc(doc(this.db, 'teachers', dup.id), { ...dup, updatedAt: nowIso }).catch(() => {});
          }
          this._syncTeachersToFirestore().catch(() => {});
        }
      }
    }

    return didChange || touchedSemesters.length > 0 || touchedShortYears.length > 0;
  }

  _sanitizeShortCourseTeachers(rawList, yrDoc = null, { allowPlainInitials = false } = {}) {
    const pool = buildCombinedShortCourseTeachers(this.state?.teachers || [], yrDoc);
    return sanitizeCanonicalTeacherTokens(rawList, pool, { allowPlainInitials });
  }

  _sanitizeTeacherEmails(rawList, { allowPlainInitials = false } = {}) {
    return sanitizeCanonicalTeacherTokens(rawList, this.state?.teachers || [], { allowPlainInitials });
  }

  async _cascadeTeacherRemapAcrossAllPlans(winnerTeacher, extraOldTokens = [], oldFirestoreTombstone = null) {
    if (!winnerTeacher?.id) return;
    const remap = buildSingleTeacherUpgradeMap(winnerTeacher, this.state.teachers || [], extraOldTokens);
    for (const [k, v] of remap.entries()) {
      if (!k.startsWith('norm::')) activeTeacherAliasMap.set(k, v);
    }

    if (this.currentUser?.id) {
      const curLow = String(this.currentUser.id).toLowerCase().trim();
      if (remap.get(curLow) === winnerTeacher.id || curLow === String(winnerTeacher.id).toLowerCase()) {
        this.currentUser = winnerTeacher;
        idbStorage.savePrefs({ demoUserEmail: winnerTeacher.id });
      }
    }

    let updatedAnySem = false;
    const allSemIds = new Set([
      ...Object.keys(this.state.semesters || {}),
      ...Object.keys(this._semesterCatalog || {})
    ]);

    if (remap.size > 0) {
      for (const sId of allSemIds) {
        const semObj = await this.ensureSemesterLoaded(sId);
        if (semObj && !semObj._isStub) {
          const fixes = canonicalizeSemesterTeacherRefs(semObj, remap);
          if (fixes > 0) {
            updatedAnySem = true;
            await idbStorage.putRecord('semesters', structuredCloneSafe(semObj));
            archiveService.indexSemester(semObj);
            for (const o of semObj.offerings || []) {
              if (o?.studentShare?.enabled) this._syncPublicShareForOfferingObj(semObj, o);
            }
            for (const sw of semObj.specialWeeks || []) {
              if (sw?.studentShare?.enabled || sw?.staffShare?.enabled)
                this._syncPublicShareForSpecialWeekObj(semObj, sw);
            }
            if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
              await this._saveWholeSemesterToFirestore(semObj);
            }
          }
        }
      }

      for (const yId of this.getShortCourseYearIdsSorted()) {
        const yrObj = await this.ensureShortCourseYearLoaded(yId);
        if (yrObj && !yrObj._isStub) {
          const fixes = canonicalizeShortCourseYearTeacherRefs(yrObj, remap);
          if (fixes > 0) {
            await idbStorage.putRecord('shortCourseYears', structuredCloneSafe(yrObj));
            for (const sc of yrObj.courses || []) {
              this._syncPublicSharesForShortCourseObj(yrObj, sc);
            }
            if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
              await this._syncShortCourseYearToFirestore(yId, { syncAllCourses: true });
            }
          }
        }
      }
    }

    if (updatedAnySem) {
      this._persistArchiveIndexToIdb();
    }
    this._persistGlobalsToIdb(true);

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      const { doc, setDoc } = this._fb || {};
      if (oldFirestoreTombstone?.id && doc && setDoc) {
        await setDoc(
          doc(this.db, 'teachers', oldFirestoreTombstone.id),
          structuredCloneSafe(oldFirestoreTombstone)
        ).catch(() => {});
      }
      await this._syncTeachersToFirestore(winnerTeacher.id);
    }
  }

  async updateTeacherEmail(oldId, newEmail, { allowMerge = false } = {}) {
    if (!this.isAdmin()) return false;
    const cleanOld = String(oldId || '')
      .trim()
      .toLowerCase();
    const cleanNew = String(newEmail || '')
      .trim()
      .toLowerCase();
    if (!cleanOld || !cleanNew || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNew)) {
      throw new Error('Angiv en gyldig e-mailadresse (fx navn@vih.dk).');
    }
    if (cleanOld === cleanNew) return false;

    const source = (this.state.teachers || []).find((t) => String(t.id).toLowerCase() === cleanOld);
    if (!source) return false;

    const existingTarget = (this.state.teachers || []).find(
      (t) => t !== source && String(t.id).toLowerCase() === cleanNew
    );

    const nowIso = new Date().toISOString();
    const oldWasCloudEmail = cleanOld.includes('@') && !cleanOld.startsWith('hist:');
    const oldFirestoreTombstone = oldWasCloudEmail
      ? {
          ...structuredCloneSafe(source),
          id: source.id,
          archived: true,
          mergedInto: cleanNew,
          updatedAt: nowIso
        }
      : null;

    if (existingTarget) {
      if (!allowMerge) {
        const err = /** @type {any} */ (
          new Error(`E-mailen ${cleanNew} tilhører allerede ${existingTarget.name}.`)
        );
        err.code = 'EMAIL_EXISTS';
        err.existingName = existingTarget.name;
        throw err;
      }

      const mergedAliases = [
        ...new Set([
          ...(Array.isArray(existingTarget.aliases) ? existingTarget.aliases : []),
          ...(Array.isArray(source.aliases) ? source.aliases : []),
          cleanOld
        ])
      ].filter((a) => a && a !== cleanNew);

      existingTarget.aliases = mergedAliases;
      if (!source.archived) existingTarget.archived = false;
      existingTarget.updatedAt = nowIso;

      this.state.teachers = (this.state.teachers || []).filter((t) => t !== source);
      await this._cascadeTeacherRemapAcrossAllPlans(
        existingTarget,
        [cleanOld, ...mergedAliases],
        oldFirestoreTombstone
      );
      this._markSaved();
      this._notify('local');
      return true;
    }

    const prevAliases = Array.isArray(source.aliases) ? source.aliases : [];
    const wasPlaceholderHist = cleanOld.startsWith('hist:');
    source.id = cleanNew;
    source.aliases = [...new Set([...prevAliases, cleanOld])].filter((a) => a && a !== cleanNew);
    if (wasPlaceholderHist) {
      source.archived = false;
    }
    source.updatedAt = nowIso;

    await this._cascadeTeacherRemapAcrossAllPlans(
      source,
      [cleanOld, ...source.aliases],
      oldFirestoreTombstone
    );
    this._markSaved();
    this._notify('local');
    return true;
  }

  async updateTeacherProfile(teacherId, { name = '', initials = '' } = {}) {
    if (!this.isAdmin() || !teacherId) return false;
    const t = (this.state.teachers || []).find(
      (x) => String(x.id).toLowerCase() === String(teacherId).toLowerCase()
    );
    if (!t) return false;
    if (typeof name === 'string' && name.trim()) t.name = name.trim();
    if (typeof initials === 'string' && initials.trim()) t.initials = initials.trim().toUpperCase();
    t.updatedAt = new Date().toISOString();

    if (String(t.id).includes('@')) {
      await this._cascadeTeacherRemapAcrossAllPlans(t, [], null);
    } else {
      this._persistGlobalsToIdb(true);
    }
    this._markSaved();
    this._notify('local');
    return true;
  }

  async setTeacherArchived(teacherId, archived) {
    if (!this.isAdmin() || !teacherId) return false;
    const t = (this.state.teachers || []).find(
      (x) => String(x.id).toLowerCase() === String(teacherId).toLowerCase()
    );
    if (!t) return false;
    t.archived = Boolean(archived);
    t.updatedAt = new Date().toISOString();
    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && String(t.id).includes('@')) {
      await this._syncTeachersToFirestore(t.id);
    }
    this._markSaved();
    this._notify('local');
    return true;
  }

  async createApprovedShortCourseSnapshot(yearId, versionLabel, note, stats = {}) {
    if (!this.isAdmin()) return null;
    const yrDoc = await this.ensureShortCourseYearLoaded(yearId);
    if (!yrDoc || yrDoc._isStub) return null;

    const nowIso = new Date().toISOString();
    const snapId = `scsnap-${Date.now()}`;
    const activeCourses = (yrDoc.courses || []).filter((c) => !c.archived);

    const frozenData = {
      kind: 'vih-short-course-year-snapshot',
      yearId: yrDoc.id,
      label: yrDoc.label,
      departments: structuredCloneSafe(yrDoc.departments || []),
      yearDocs: structuredCloneSafe(yrDoc.yearDocs || {}),
      defaultApprover: yrDoc.defaultApprover || '',
      boardDelegationDate: yrDoc.boardDelegationDate || '',
      sharedWeekFrames: structuredCloneSafe(yrDoc.sharedWeekFrames || {}),
      courses: structuredCloneSafe(activeCourses)
    };

    const slimHeader = {
      id: snapId,
      planKind: 'short',
      yearId: yrDoc.id,
      version: versionLabel,
      createdAt: nowIso,
      updatedAt: nowIso,
      approvedBy: this.currentUser?.name || 'Admin',
      note,
      courseCount: activeCourses.length,
      stats: {
        readyCount: Number(stats.readyCount ?? 0),
        totalCourses: Number(stats.totalCourses ?? activeCourses.length),
        fastTeacherPct: Number(stats.fastTeacherPct ?? 100),
        hourlyTeacherPct: Number(stats.hourlyTeacherPct ?? 0)
      }
    };

    await idbStorage.putRecord('snapshots', {
      id: snapId,
      shortYearId: yrDoc.id,
      header: slimHeader,
      frozenData
    });

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      try {
        const { doc, writeBatch } = this._fb;
        const safeKey = this._firestoreSafeShortYearKey(yrDoc.id);
        const jsonPayload = JSON.stringify(frozenData);
        const CHUNK_SIZE = 600000;
        const chunkCount = Math.ceil(jsonPayload.length / CHUNK_SIZE);
        const batch = writeBatch(this.db);
        const snapDocRef = doc(this.db, 'shortCourseYears', safeKey, 'snapshots', snapId);
        batch.set(snapDocRef, { ...slimHeader, chunkCount, totalChars: jsonPayload.length });
        for (let i = 0; i < chunkCount; i++) {
          const part = jsonPayload.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          batch.set(doc(this.db, 'shortCourseYears', safeKey, 'snapshots', snapId, 'chunks', String(i)), {
            idx: i,
            data: part
          });
        }
        await batch.commit();
      } catch (err) {
        console.error('Fejl ved skrivning af kortkursus-snapshot til Firestore:', err);
      }
    }

    yrDoc.snapshots = [slimHeader, ...(yrDoc.snapshots || [])];
    yrDoc.metaUpdatedAt = nowIso;
    this._persistShortCourseYear(yrDoc.id);
    this._markSaved();
    this._notify('local');
    return slimHeader;
  }

  async getApprovedShortCourseSnapshotBlob(yearId, snapId) {
    const localBlob = await idbStorage.getRecord('snapshots', snapId);
    if (localBlob?.frozenData) return localBlob;

    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      try {
        const { doc, getDoc, collection, getDocs } = this._fb;
        const safeKey = this._firestoreSafeShortYearKey(yearId);
        const [hdrDoc, chunksSnap] = await Promise.all([
          getDoc(doc(this.db, 'shortCourseYears', safeKey, 'snapshots', snapId)),
          getDocs(collection(this.db, 'shortCourseYears', safeKey, 'snapshots', snapId, 'chunks'))
        ]);
        if (hdrDoc.exists() && !chunksSnap.empty) {
          const sorted = chunksSnap.docs.map((d) => d.data()).sort((a, b) => a.idx - b.idx);
          const frozenData = JSON.parse(sorted.map((c) => c.data).join(''));
          const record = { id: snapId, shortYearId: yearId, header: hdrDoc.data(), frozenData };
          await idbStorage.putRecord('snapshots', record);
          return record;
        }
      } catch (err) {
        console.error('Kunne ikke hente kortkursus-snapshot fra Firestore:', err);
      }
    }
    return null;
  }

  async exportSingleShortCourseYearJson(yearId = this.currentShortYearId) {
    const fullYr = await this.ensureShortCourseYearLoaded(yearId);
    if (!fullYr || fullYr._isStub) {
      throw new Error(`Kunne ikke indlæse kortkursus-skoleåret ${yearId} til eksport.`);
    }
    const cleanYr = structuredCloneSafe(fullYr);
    delete cleanYr._isStub;
    const pkg = {
      kind: 'vih-single-short-course-year',
      exportedAt: new Date().toISOString(),
      app: 'VIH Indholdsplan',
      schemaVersion: SCHEMA_VERSION,
      shortCourseYear: cleanYr
    };
    return JSON.stringify(pkg, null, 2);
  }

  async importSingleShortCourseYearJson(rawPkg, { switchToImported = true } = {}) {
    if (!this.isAdmin()) return null;
    const yrRaw = rawPkg?.shortCourseYear || rawPkg;
    const yearId = String(yrRaw?.id || '').trim();
    if (!yearId) throw new Error('Mangler skoleårs-ID (fx 2026/2027) i kortkursus-filen.');

    const cleanYr = structuredCloneSafe(yrRaw);
    cleanYr._isStub = false;
    delete cleanYr._deleted;
    for (const sc of cleanYr.courses || []) {
      if (sc && Array.isArray(sc.leaders)) {
        sc.leaders = this._sanitizeShortCourseTeachers(sc.leaders, cleanYr, { allowPlainInitials: true });
      }
    }

    if (!this._deletedShortYearIds) this._deletedShortYearIds = new Set();
    this._deletedShortYearIds.delete(yearId);

    const map = this.getShortCourseYearsMap();
    map[yearId] = cleanYr;
    this._shortCourseCatalog[yearId] = buildShortCourseCatalogEntry(cleanYr);
    await idbStorage.putRecord('shortCourseYears', cleanYr);
    if (switchToImported) {
      this.currentShortYearId = yearId;
      idbStorage.savePrefs({ currentShortYearId: yearId });
    }
    this._persistGlobalsToIdb(true);
    this._persistShortCourseYear(yearId, null, null, true);
    this._markSaved();
    this._notify('local');
    return yearId;
  }

  async deleteShortCourseYear(yearId) {
    if (!this.isAdmin() || !yearId) return false;
    const map = this.getShortCourseYearsMap();
    if (!map[yearId] && !this._shortCourseCatalog?.[yearId]) return false;

    try {
      const fullBeforeDel = await this.ensureShortCourseYearLoaded(yearId);
      if (fullBeforeDel && !fullBeforeDel._isStub) {
        await idbStorage.putRecord('snapshots', {
          id: `safety-shortyr-${this._firestoreSafeShortYearKey(yearId)}-${Date.now()}`,
          kind: 'safety_shortyear_backup',
          shortYearId: yearId,
          semId: yearId,
          title: fullBeforeDel.label || `Korte kurser ${yearId}`,
          deletedAt: new Date().toISOString(),
          deletedBy: this._getUserMeta().initials,
          frozenData: structuredCloneSafe(fullBeforeDel)
        });
      }
    } catch {}

    if (!this._deletedShortYearIds) this._deletedShortYearIds = new Set();
    this._deletedShortYearIds.add(yearId);

    delete this.state.shortCourseYears[yearId];
    delete this._shortCourseCatalog[yearId];
    await idbStorage.deleteRecord('shortCourseYears', yearId);

    const remainingIds = Object.keys(this.state.shortCourseYears || {}).sort();
    if (this.currentShortYearId === yearId) {
      this.currentShortYearId = remainingIds[0] || '2026/2027';
      idbStorage.savePrefs({ currentShortYearId: this.currentShortYearId });
    }

    this._persistGlobalsToIdb(true);
    this._markSaved();
    this._notify('local');
    return true;
  }

  getAllSemesters() {
    return Object.values(this.state.semesters);
  }

  isSemesterClosed(semId = this.currentSemesterId) {
    const sem = this.state?.semesters?.[semId] || this._semesterCatalog?.[semId] || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    return isPlanClosed(sem, todayIso);
  }

  isShortCourseYearClosed(yearId = this.currentShortYearId) {
    const yr = this.getShortCourseYearsMap()?.[yearId] || this._shortCourseCatalog?.[yearId] || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    return isPlanClosed(yr, todayIso);
  }

  async setSemesterClosed(semId, isClosed) {
    if (!this.isAdmin() || !semId) return;
    const sem = await this.ensureSemesterLoaded(semId);
    if (!sem) return;
    const now = new Date().toISOString();
    sem.isClosed = Boolean(isClosed);
    sem.metaUpdatedAt = now;
    sem.updatedAt = now;
    this._semesterCatalog[semId] = buildSemesterCatalogEntry(sem);
    await idbStorage.putRecord('semesters', structuredCloneSafe(sem));
    if (semId === this.currentSemesterId) {
      this._persistLocal({ kind: 'semester_meta' });
    } else {
      this._persistGlobalsToIdb(false);
      await this._syncSemesterMetaGranularToFirestore(sem);
    }
    this._markSaved();
    this._notify('local');
  }

  async setShortCourseYearClosed(yearId, isClosed) {
    if (!this.isAdmin() || !yearId) return;
    const yrDoc = await this.ensureShortCourseYearLoaded(yearId);
    if (!yrDoc) return;
    yrDoc.isClosed = Boolean(isClosed);
    yrDoc.metaUpdatedAt = new Date().toISOString();
    if (this._shortCourseCatalog[yearId]) {
      this._shortCourseCatalog[yearId].isClosed = Boolean(isClosed);
    }
    this._persistShortCourseYear(yearId);
    this._markSaved();
    this._notify('local');
  }

  async ensureOpenPlansLoadedForPulse() {
    if (openPlansLoadPromise) return openPlansLoadPromise;
    openPlansLoadPromise = (async () => {
      const todayIso = new Date().toISOString().slice(0, 10);
      let loadedAny = false;
      for (const s of this.getAllSemesters()) {
        if (s && s._isStub && !isPlanClosed(s, todayIso)) {
          const res = await this.ensureSemesterLoaded(s.id);
          if (res && !res._isStub) loadedAny = true;
        }
      }
      for (const yId of this.getShortCourseYearIdsSorted()) {
        const yDoc = this.getShortCourseYear(yId);
        if (yDoc && yDoc._isStub && !isPlanClosed(yDoc, todayIso)) {
          const res = await this.ensureShortCourseYearLoaded(yId);
          if (res && !res._isStub) loadedAny = true;
        }
      }
      if (loadedAny) {
        this._notify('local');
      }
      return loadedAny;
    })().finally(() => {
      openPlansLoadPromise = null;
    });
    return openPlansLoadPromise;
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

  async saveOfferingWithHistory(
    offeringId,
    updates,
    changeNote = 'Opdateret fagbeskrivelse',
    { pinSnapshot = false } = {}
  ) {
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex((o) => o.id === offeringId);
    if (idx === -1) return;

    if (updates && Array.isArray(updates.teachers)) {
      updates = { ...updates, teachers: this._sanitizeTeacherEmails(updates.teachers) };
    }
    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const touchesProse = Boolean(
      updates &&
        ('purpose' in updates ||
          'description' in updates ||
          'ubakExamples' in updates ||
          'practiceStory' in updates ||
          'practiceStories' in updates)
    );
    const touchesLessons = Boolean(
      updates &&
        'lessons' in updates &&
        JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || [])
    );

    const baseRevs = maybePrependDailyBackup(current, [...(current.revisions || [])], now, uMeta);
    let nextRevisions = baseRevs;

    const alreadyIdentical =
      !pinSnapshot && baseRevs.length > 0 && snapshotsAreEqual(current, baseRevs[0].snapshot, touchesProse);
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
        if (baseRevs[0]?.kind === 'daily')
          this._syncSingleRevisionToFirestore(sem.id, offeringId, baseRevs[0]);
      }
    }

    const lessonAudit = touchesLessons
      ? {
          lessonsUpdatedAt: now,
          lessonsUpdatedBy: uMeta.email,
          lessonsUpdatedByName: uMeta.name,
          lessonsUpdatedByInitials: uMeta.initials,
          lessonsLastAction: changeNote
        }
      : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'description', 'ubakExamples', 'practiceStory', 'internalNotes']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = now;
    }
    if (updates && 'practiceStories' in updates) nextFieldTimes.practiceStories = now;
    if (
      updates &&
      ('title' in updates ||
        'teachers' in updates ||
        'ubakPct' in updates ||
        'plannedHours' in updates ||
        'language' in updates ||
        'archived' in updates)
    ) {
      nextFieldTimes.meta = now;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map((l) => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map((l) =>
          prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: now } : l
        )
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
    this._syncPublicShareForOfferingObj(sem, updated);
    this._markSaved();
    this._notify();
  }

  /**
   * 2-vejs live-opdatering fra ugeskemaet (både 1-til-1 Fællesfag og 1-til-Mange Holdblokke som DGL / Idræt 1)!
   */
  async upsertLinkedLessonFromSchedule(
    offeringId,
    { lessonId, isoDate, timeStr, title, content, status, songs },
    silent = false
  ) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !isoDate) return;

    const lessons = [...(offering.lessons || [])];
    let idx = lessonId ? lessons.findIndex((l) => l.id === lessonId) : -1;
    if (idx === -1) {
      idx = lessons.findIndex((l) => !l.archived && !l.benched && l.date === isoDate);
    }

    if (idx !== -1) {
      lessons[idx] = {
        ...lessons[idx],
        date: isoDate,
        time: timeStr || lessons[idx].time,
        title: title ?? lessons[idx].title,
        content: content !== undefined ? content : lessons[idx].content,
        status: status || lessons[idx].status || 'ide',
        songs: songs !== undefined ? songs : lessons[idx].songs || ''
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
    if (oldBlock.day === newBlock.day && oldBlock.start === newBlock.start && oldBlock.end === newBlock.end)
      return;

    const sem = this.getSemester();
    const link = resolveScheduleBlockLink(sem, weekNum, oldBlock);
    if (!link || link.kind !== 'single' || !link.lesson) return;

    const datesMap = getWeekDatesMap(sem, weekNum);
    const newIso = datesMap[newBlock.day];
    if (!newIso) return;

    const offering = link.offering;
    const lessons = (offering.lessons || []).map((l) =>
      l.id === link.lesson.id ? { ...l, date: newIso, time: `${newBlock.start}-${newBlock.end}` } : l
    );
    this.autoSaveOffering(
      offering.id,
      { lessons },
      `Flyttede skemabrik i uge ${weekNum} til ${newIso}`,
      true
    );
  }

  async createOffering(newOffering) {
    if (newOffering && Array.isArray(newOffering.teachers)) {
      newOffering = { ...newOffering, teachers: this._sanitizeTeacherEmails(newOffering.teachers) };
    }
    const sem = this.getSemester();
    const now = new Date().toISOString();
    const userEmail = this.currentUser?.id || 'ukendt@vih.dk';
    const item = {
      id: `${sem.id.toLowerCase()}-${Date.now()}`,
      lessons: [],
      archived: false,
      updatedAt: now,
      updatedBy: userEmail,
      revisions: [
        {
          id: `rev-${Date.now()}`,
          timestamp: now,
          user: userEmail,
          note: 'Oprettet nyt fag',
          snapshot: { ...newOffering, lessons: [] }
        }
      ],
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
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return null;

    const existingRevs = offering.revisions || [];
    const latestPinned = existingRevs.find((r) => r.pinned);
    if (latestPinned && snapshotsAreEqual(offering, latestPinned.snapshot, true)) {
      return { unchanged: true, existing: latestPinned };
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const cleanLabel =
      (label || '').trim() || `Manuelt gemt version (${new Date().toLocaleDateString('da-DK')})`;

    if (
      existingRevs.length > 0 &&
      !existingRevs[0].pinned &&
      snapshotsAreEqual(offering, existingRevs[0].snapshot, false)
    ) {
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
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find((r) => r.id === revisionId);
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
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return null;
    const targetRev = (offering.revisions || []).find((r) => r.id === revisionId);
    const nowIso = new Date().toISOString();
    const trash = targetRev
      ? recordTrashItem(sem, {
          kind: 'offering_revision',
          title: `${offering.title} — ${targetRev.note || 'Version'}`,
          subtitle: new Date(targetRev.timestamp || nowIso).toLocaleString('da-DK'),
          payload: { offeringId, revision: targetRev },
          userMeta: this._getUserMeta(),
          nowIso
        })
      : null;
    stampTombstone(offering, revisionId, nowIso);
    offering.revisions = (offering.revisions || []).filter((r) => r.id !== revisionId);
    if (this.mode === 'firebase' && this.db && this._fb?.deleteDoc) {
      const { doc, deleteDoc } = this._fb;
      deleteDoc(doc(this.db, 'semesters', sem.id, 'offerings', offeringId, 'revisions', revisionId)).catch(
        () => {}
      );
    }
    this._persistLocal({ kind: 'course', entityId: offeringId });
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify('local');
    return trash;
  }

  async restoreOfferingRevision(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find((r) => r.id === revisionId);
    if (!rev || !rev.snapshot) return;
    // Gendan både lektioner og (hvis gemt i snapshottet) fagtekster; udeladte slanke tekstfelter bevarer nuværende tekst
    const restoredPayload = {
      ...rev.snapshot,
      purpose: rev.snapshot.purpose !== undefined ? rev.snapshot.purpose : offering.purpose,
      description: rev.snapshot.description !== undefined ? rev.snapshot.description : offering.description,
      ubakExamples:
        rev.snapshot.ubakExamples !== undefined ? rev.snapshot.ubakExamples : offering.ubakExamples,
      practiceStory:
        rev.snapshot.practiceStory !== undefined ? rev.snapshot.practiceStory : offering.practiceStory,
      ...(rev.snapshot.practiceStories !== undefined
        ? { practiceStories: rev.snapshot.practiceStories }
        : offering.practiceStories !== undefined
          ? { practiceStories: offering.practiceStories }
          : {})
    };
    await this.saveOfferingWithHistory(
      offeringId,
      restoredPayload,
      `↺ Før gendannelse af version fra ${new Date(rev.timestamp).toLocaleString('da-DK')}`
    );
  }

  async setOfferingArchived(offeringId, archived) {
    await this.saveOfferingWithHistory(
      offeringId,
      { archived },
      archived ? 'Arkiveret fag (soft delete)' : 'Gendannet arkiveret fag'
    );
  }

  async deleteOffering(offeringId) {
    const sem = this.getSemester();
    const target = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!target) return null;
    const nowIso = new Date().toISOString();
    const trash = recordTrashItem(sem, {
      kind: 'offering',
      title: target.title,
      subtitle: `${target.periodId || ''} · ${(target.lessons || []).filter((l) => !l.archived).length} lektioner`,
      payload: { offeringId: target.id },
      userMeta: this._getUserMeta(),
      nowIso
    });
    await this.saveOfferingWithHistory(offeringId, { archived: true }, 'Flyttet fag til arkiv / papirkurv');
    this._persistLocal({ kind: 'semester_meta' });
    return trash;
  }

  async upsertLessons(offeringId, lessonsArray, note = 'Opdateret lektionsplan', options = {}) {
    await this.saveOfferingWithHistory(offeringId, { lessons: lessonsArray }, note, options);
  }

  async updateWeek(weekNum, updates, silent = false) {
    const sem = this.getSemester();
    const w = sem.weeks.find((x) => x.week === weekNum);
    if (!w) return;
    Object.assign(w, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal({ kind: 'week', entityId: String(weekNum) });
    this._markSaved();
    if (!silent) this._notify();
  }

  async setWeekOffDay(weekNum, dayKey, entryOrLabel) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find((x) => x.week === Number(weekNum));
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
    const stats = calcScheduleStats(
      w.overrideSchedule || tpl.schedule || [],
      w.overrideSchedule ? tpl.schedule : null,
      sem,
      w
    );
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(0, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async toggleWeekHolidayTeaching(weekNum, dayKey) {
    const sem = this.getSemester();
    const w = (sem.weeks || []).find((x) => x.week === Number(weekNum));
    if (!w) return;
    if (!w.activeHolidayDays) w.activeHolidayDays = {};
    w.updatedAt = new Date().toISOString();
    if (w.activeHolidayDays[dayKey]) delete w.activeHolidayDays[dayKey];
    else w.activeHolidayDays[dayKey] = true;
    const tpl = this.getTemplateForWeek(sem, w);
    const stats = calcScheduleStats(
      w.overrideSchedule || tpl.schedule || [],
      w.overrideSchedule ? tpl.schedule : null,
      sem,
      w
    );
    w.teachingHours = stats.hours;
    w.ubakHours = stats.ubakHours;
    w.teachingDays = Math.max(0, stats.daysCount);
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  _recalcAllNormalWeeksStats(sem) {
    for (const w of sem.weeks || []) {
      if (w.kind === 'normal') {
        const tpl = this.getTemplateForWeek(sem, w);
        const stats = calcScheduleStats(
          w.overrideSchedule || tpl.schedule || [],
          w.overrideSchedule ? tpl.schedule : null,
          sem,
          w
        );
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
    const existing = sem.holidays.findIndex((h) => h.date === isoDate);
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
    if (!Array.isArray(sem.holidays)) return null;
    const target = sem.holidays.find((h) => h.date === isoDate);
    const nowIso = new Date().toISOString();
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'holiday',
          title: target.name,
          subtitle: isoDate,
          payload: target,
          userMeta: this._getUserMeta(),
          nowIso
        })
      : null;
    sem.holidays = sem.holidays.filter((h) => h.date !== isoDate);
    sem.holidaysUpdatedAt = nowIso;
    this._recalcAllNormalWeeksStats(sem);
    this._persistLocal({ kind: 'holidays' });
    this._markSaved();
    this._notify();
    return trash;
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
      await this.setWeekOffDay(wk, dayKey, {
        mode,
        label: label || (mode === 'alt_program' ? 'Alternativt program' : 'Undervisningsfri')
      });
    }
    return true;
  }

  _recalcWeekFromSpecialWeeks(sem, weekNum) {
    const wk = (sem.weeks || []).find((w) => w.week === Number(weekNum));
    if (!wk) return;
    const sameWk = (sem.specialWeeks || []).filter(
      (s) => s.week === Number(weekNum) && s.category !== 'saerlig_dag'
    );
    if (sameWk.length === 0) {
      wk.kind = 'normal';
      wk.overnightNights = 0;
      const tpl = this.getTemplateForWeek(sem, wk);
      const stats = calcScheduleStats(
        wk.overrideSchedule || tpl.schedule || [],
        wk.overrideSchedule ? tpl.schedule : null,
        sem,
        wk
      );
      if (stats.hours > 0) {
        wk.teachingHours = stats.hours;
        wk.ubakHours = stats.ubakHours;
        wk.teachingDays = Math.max(5, stats.daysCount);
      }
      return;
    }
    const hasRejse = sameWk.some((s) => s.category === 'rejseuge');
    wk.kind = hasRejse ? 'rejseuge' : 'temauge';
    wk.overnightNights = Math.max(
      0,
      ...sameWk.filter((s) => s.category !== 'hjemmespor').map((s) => Number(s.overnightNights || 0))
    );

    const swEvaluations = sameWk.map((s) => {
      const cDays = buildDateRangeColumns(s.startDate, s.endDate);
      return summarizeSubTracksHoursAndUbak(s.schedule || [], s.subTracks, (sched) =>
        computeVisualScheduleStats(sched, undefined, null, cDays)
      );
    });
    const activeEvals = swEvaluations.filter((ev) => ev.avgHours > 0);
    if (activeEvals.length > 0) {
      const primaryEval = activeEvals[0];
      wk.teachingHours = primaryEval.avgHours;
      wk.ubakHours = primaryEval.avgUbakHours;
      wk.worstTrackUbakHours = Math.min(...activeEvals.map((ev) => ev.worstUbakHours));
      wk.teachingDays = Math.max(1, primaryEval.maxDays);
    }
  }

  /**
   * Holder Årskalenderen (`masterCalendar.days`) automatisk i takt med en Rejseuge, Temauge eller Særlig dag:
   * - Rydder gamle koblede kalenderdage (`linkedPlan.refId === sw.id`), hvis forløbets datoer flyttes eller slettes.
   * - Udfylder tomme/koblede kalenderdage i det aktuelle datospænd (og overskriver eksisterende ved `overwriteExisting: true`).
   */
  _syncSpecialWeekInMasterCalendar(
    sem,
    sw,
    { deleted = false, overwriteExisting = false, targetStatus = null } = {}
  ) {
    if (!sem || !sw || sw.category === 'hjemmespor') return [];
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const nowIso = new Date().toISOString();
    const touchedYears = new Set();

    const validRange =
      !deleted && sw.startDate
        ? enumerateIsoDates(
            sw.startDate,
            sw.endDate && sw.endDate >= sw.startDate ? sw.endDate : sw.startDate,
            31
          )
        : [];
    const validSet = new Set(validRange);

    // 1) Ryd tidligere koblede datoer uden for det nye datospænd (eller alle ved sletning)
    for (const [iso, dObj] of Object.entries(cal.days)) {
      const vih = dObj?.vih;
      if (
        vih &&
        !vih._cleared &&
        vih.linkedPlan?.kind === 'special_week' &&
        vih.linkedPlan?.refId === sw.id
      ) {
        if (deleted || !validSet.has(iso)) {
          dObj.vih = {
            _cleared: true,
            title: '',
            viggo: { synced: false, sig: '', by: '', at: '' },
            updatedAt: nowIso
          };
          touchedYears.add(iso.slice(0, 4));
        }
      }
    }

    if (deleted || validRange.length === 0) {
      return [...touchedYears];
    }

    // 2) Opdatér datoer i forløbets datospænd
    const cleanTitle = cleanSpecialWeekCalendarTitle(sw.title);
    const calCategory = sw.category === 'saerlig_dag' ? 'fagdag' : 'rejse_tema';
    const wkndType = sw.category === 'rejseuge' ? 'rejseweekend' : '';

    for (const iso of validRange) {
      if (!cal.days[iso]) cal.days[iso] = {};
      const prev = cal.days[iso].vih;
      const isEmpty = !prev || prev._cleared || !String(prev.title || '').trim();
      const isLinkedToThis = prev?.linkedPlan?.kind === 'special_week' && prev?.linkedPlan?.refId === sw.id;

      if (overwriteExisting || isEmpty || isLinkedToThis) {
        const preservedStatus = targetStatus
          ? normalizeCalendarStatus(targetStatus, cleanTitle)
          : !isEmpty && prev?.status
            ? normalizeCalendarStatus(prev.status, prev.title)
            : 'planned';

        cal.days[iso].vih = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanTitle,
          category: calCategory,
          customCategoryLocked: true,
          weekendType: prev?.weekendType || wkndType,
          status: preservedStatus,
          audience: 'all',
          linkedPlan: { kind: 'special_week', semId: sem.id, refId: sw.id },
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
        touchedYears.add(iso.slice(0, 4));
      }
    }

    return [...touchedYears];
  }

  async syncSpecialWeekToMasterCalendar(swId, { targetStatus = null, overwriteExisting = true } = {}) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !sw.startDate) return 0;
    const years = this._syncSpecialWeekInMasterCalendar(sem, sw, { overwriteExisting, targetStatus });
    if (years.length > 0) {
      this._persistLocal({ kind: 'master_calendar', years, syncMeta: false });
      this._markSaved();
      this._notify();
    }
    const endIso = sw.endDate && sw.endDate >= sw.startDate ? sw.endDate : sw.startDate;
    return enumerateIsoDates(sw.startDate, endIso, 31).length;
  }

  async updateSpecialWeek(swId, updates, silent = false) {
    if (updates && Array.isArray(updates.leaders)) {
      updates = { ...updates, leaders: this._sanitizeTeacherEmails(updates.leaders) };
    }
    const sem = this.getSemester();
    const idx = (sem.specialWeeks || []).findIndex((s) => s.id === swId);
    if (idx === -1) return;
    const prevSw = sem.specialWeeks[idx];
    const prevWeekNum = prevSw.week;
    const nowIso = new Date().toISOString();
    const metaChanged =
      (updates.title !== undefined && updates.title !== prevSw.title) ||
      (updates.startDate !== undefined && updates.startDate !== prevSw.startDate) ||
      (updates.endDate !== undefined && updates.endDate !== prevSw.endDate) ||
      (updates.category !== undefined && updates.category !== prevSw.category);

    const nextSw = { ...prevSw, ...updates, updatedAt: nowIso };
    const nextFt = { ...(prevSw.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'scheduleNotes', 'internalNotes', 'links', 'studentShare', 'staffShare']) {
      if (fk in updates) nextFt[fk] = nowIso;
    }
    if (
      'title' in updates ||
      'startDate' in updates ||
      'endDate' in updates ||
      'category' in updates ||
      'leaders' in updates ||
      'week' in updates
    ) {
      nextFt.meta = nowIso;
    }
    if (Array.isArray(updates.schedule)) {
      nextFt.schedule = nowIso;
      nextSw.schedule = stampScheduleBlocksAndRecordRemovals(
        nextSw,
        prevSw.schedule,
        updates.schedule,
        nowIso
      );
    }
    nextSw.fieldTimestamps = nextFt;
    sem.specialWeeks[idx] = nextSw;
    sem.specialWeeks.sort((a, b) => a.week - b.week);

    const sw = sem.specialWeeks.find((s) => s.id === swId);
    if (prevWeekNum !== sw.week) {
      // Opdatér automatisk alle relative touchpoints ("2-3 uger før"), når begivenhedens uge flyttes!
      const totalWks = (sem.weeks || []).length || 53;
      for (const c of sem.checklist || []) {
        if (
          !c.archived &&
          c.sourceType === 'special' &&
          c.sourceId === sw.id &&
          c.timingMode === 'relative' &&
          typeof c.relOffsetStart === 'number'
        ) {
          const calc = computeRelativeTouchpointWeeks(
            sw.week,
            c.relOffsetStart,
            c.relOffsetEnd ?? c.relOffsetStart,
            1,
            totalWks
          );
          c.week = calc.week;
          c.weekEnd = calc.weekEnd;
        }
      }
      sem.checklist.sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
      this._recalcWeekFromSpecialWeeks(sem, prevWeekNum);
    }
    this._recalcWeekFromSpecialWeeks(sem, sw.week);

    if (metaChanged) {
      const calYears = this._syncSpecialWeekInMasterCalendar(sem, sw, { overwriteExisting: false });
      if (calYears.length > 0) {
        this._persistLocal({ kind: 'master_calendar', years: calYears, syncMeta: false });
      }
    }

    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: prevWeekNum !== sw.week });
    this._syncPublicShareForSpecialWeekObj(sem, sw);
    this._markSaved();
    if (!silent) this._notify();
  }

  async addSpecialWeek(newSw) {
    if (newSw && Array.isArray(newSw.leaders)) {
      newSw = { ...newSw, leaders: this._sanitizeTeacherEmails(newSw.leaders) };
    }
    const sem = this.getSemester();
    if (!sem.specialWeeks) sem.specialWeeks = [];
    const inferredWk = newSw.startDate
      ? inferPrimaryWeekForDateRange(
          newSw.startDate,
          newSw.endDate || newSw.startDate,
          Number(newSw.week || 15)
        ).primaryWeek
      : Number(newSw.week || 15);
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
      week: Number(newSw.week || inferredWk || 15)
    };
    sem.specialWeeks.push(created);
    sem.specialWeeks.sort((a, b) => a.week - b.week);
    this._recalcWeekFromSpecialWeeks(sem, created.week);

    if (created.startDate) {
      const calYears = this._syncSpecialWeekInMasterCalendar(sem, created, { overwriteExisting: false });
      if (calYears.length > 0) {
        this._persistLocal({ kind: 'master_calendar', years: calYears, syncMeta: false });
      }
    }

    this._persistLocal({ kind: 'special_week', entityId: created.id, alsoSyncSemMeta: true });
    this._markSaved();
    this._notify('local');
    return created;
  }

  async deleteSpecialWeek(swId) {
    const sem = this.getSemester();
    const target = (sem.specialWeeks || []).find((s) => s.id === swId);
    if (!target) return null;
    const wkNum = target.week;
    const trash = recordTrashItem(sem, {
      kind: 'special_week',
      title: target.title,
      subtitle: `Uge ${wkNum}${target.startDate ? ` · ${target.startDate}` : ''}`,
      payload: target,
      userMeta: this._getUserMeta()
    });
    const calYears = this._syncSpecialWeekInMasterCalendar(sem, target, { deleted: true });
    if (calYears.length > 0) {
      this._persistLocal({ kind: 'master_calendar', years: calYears, syncMeta: false });
    }
    stampTombstone(sem, swId);
    sem.specialWeeks = (sem.specialWeeks || []).filter((s) => s.id !== swId);
    this._recalcWeekFromSpecialWeeks(sem, wkNum);
    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: true });
    if (target?.studentShare?.shareId) {
      this._publishOrUnpublishPublicShareDoc(target.studentShare.shareId, false, null);
    }
    if (target?.staffShare?.shareId) {
      this._publishOrUnpublishPublicShareDoc(target.staffShare.shareId, false, null);
    }
    this._markSaved();
    this._notify('local');
    return trash;
  }

  /**
   * @param {string} swId
   * @param {{ name?: string, icon?: string, color?: string, leaders?: string[] }} [opts]
   */
  async addSpecialWeekSubTrack(swId, { name = '', icon = '🎯', color = '#0284c7', leaders = [] } = {}) {
    leaders = Array.isArray(leaders) ? this._sanitizeTeacherEmails(leaders) : [];
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const nowIso = new Date().toISOString();
    const created = {
      id: `swtrk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: String(name || `Spor ${curTracks.length + 1}`).trim() || `Spor ${curTracks.length + 1}`,
      icon: String(icon || '🎯').trim() || '🎯',
      color: String(color || '#0284c7'),
      leaders: Array.isArray(leaders) ? [...leaders] : [],
      schedule: [],
      excludedCommonIds: [],
      updatedAt: nowIso
    };
    sw.subTracks = [...curTracks, created];
    sw.updatedAt = nowIso;
    this._recalcWeekFromSpecialWeeks(sem, sw.week);
    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: true });
    this._syncPublicShareForSpecialWeekObj(sem, sw);
    this._markSaved();
    this._notify('local');
    return created;
  }

  async updateSpecialWeekSubTrack(swId, trackId, updates, silent = false) {
    if (updates && Array.isArray(updates.leaders)) {
      updates = { ...updates, leaders: this._sanitizeTeacherEmails(updates.leaders) };
    }
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const idx = curTracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const nowIso = new Date().toISOString();
    const cleanUpdates = { ...updates };
    if (cleanUpdates.schedule !== undefined) {
      const stripped = stripInheritedBlocksForTrackSave(cleanUpdates.schedule);
      cleanUpdates.schedule = stampScheduleBlocksAndRecordRemovals(
        sw,
        curTracks[idx].schedule,
        stripped,
        nowIso
      );
    }
    curTracks[idx] = {
      ...curTracks[idx],
      ...cleanUpdates,
      updatedAt: nowIso
    };
    sw.subTracks = curTracks;
    sw.updatedAt = nowIso;
    this._recalcWeekFromSpecialWeeks(sem, sw.week);
    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: true });
    this._syncPublicShareForSpecialWeekObj(sem, sw);
    this._markSaved();
    if (!silent) this._notify('local');
  }

  async deleteSpecialWeekSubTrack(swId, trackId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;
    const allTrks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const targetTrk = allTrks.find((t) => t.id === trackId);
    const trash = targetTrk
      ? recordTrashItem(sem, {
          kind: 'sub_track',
          title: `${targetTrk.icon || '🎯'} ${targetTrk.name}`,
          subtitle: `Spor på ${sw.title}`,
          payload: { swId, track: targetTrk },
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(sem, trackId);
    sw.subTracks = allTrks.filter((t) => t.id !== trackId);
    sw.updatedAt = new Date().toISOString();
    this._recalcWeekFromSpecialWeeks(sem, sw.week);
    this._persistLocal({ kind: 'special_week', entityId: swId, alsoSyncSemMeta: true });
    this._syncPublicShareForSpecialWeekObj(sem, sw);
    this._markSaved();
    this._notify('local');
    return trash;
  }

  async excludeCommonBlockOnSubTrack(swId, trackId, commonBlockId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    await this.updateSpecialWeekSubTrack(swId, trackId, { excludedCommonIds: nextEx }, false);
  }

  async restoreCommonBlockOnSubTrack(swId, trackId, commonBlockId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = tr.excludedCommonIds.filter((id) => id !== String(commonBlockId));
    await this.updateSpecialWeekSubTrack(swId, trackId, { excludedCommonIds: nextEx }, false);
  }

  async customizeCommonBlockOnSubTrack(swId, trackId, commonBlockId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !commonBlockId) return null;
    const commonBlk = (sw.schedule || []).find((b) => String(b.id) === String(commonBlockId));
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!commonBlk || !tr) return null;

    const clonedBlk = {
      ...JSON.parse(JSON.stringify(commonBlk)),
      id: `trkblk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    };
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    const nextSched = [...tr.schedule, clonedBlk];
    await this.updateSpecialWeekSubTrack(
      swId,
      trackId,
      {
        excludedCommonIds: nextEx,
        schedule: nextSched
      },
      false
    );
    return clonedBlk.id;
  }

  async toggleChecklistItem(itemId) {
    const sem = this.getSemester();
    const item = sem.checklist.find((c) => c.id === itemId);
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
    const item = (sem.checklist || []).find((c) => c.id === itemId);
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
    const item = (sem.checklist || []).find((c) => c.id === itemId);
    if (!item) return null;
    const nowIso = new Date().toISOString();
    item.archived = true;
    item.updatedAt = nowIso;
    const trash = recordTrashItem(sem, {
      kind: 'checklist_item',
      title: item.title,
      subtitle: `Uge ${item.week}`,
      payload: { itemId: item.id, snapshot: item },
      userMeta: this._getUserMeta(),
      nowIso
    });
    this._persistLocal({ kind: 'checklist', entityId: itemId });
    this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify();
    return trash;
  }

  async placeChecklistItemOnLesson(checklistId, offeringId, lessonId, placementRole = 'topic') {
    const sem = this.getSemester();
    const chk = (sem.checklist || []).find((c) => c.id === checklistId);
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!chk || !offering) return null;

    const lesIdx = (offering.lessons || []).findIndex((l) => l.id === lessonId);
    if (lesIdx === -1) return null;
    const les = offering.lessons[lesIdx];

    let sourceBadge = null;
    if (chk.sourceType === 'special' && chk.sourceId) {
      const sw = (sem.specialWeeks || []).find((s) => s.id === chk.sourceId);
      if (sw)
        sourceBadge = { kind: 'special', id: sw.id, label: sw.title, week: sw.week, icon: sw.icon || '✈️' };
    } else if (chk.sourceType === 'course' && chk.sourceId && chk.sourceId !== offering.id) {
      const srcOff = (sem.offerings || []).find((o) => o.id === chk.sourceId);
      if (srcOff) sourceBadge = { kind: 'course', id: srcOff.id, group: srcOff.group, label: srcOff.title };
    }

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const existingTitle = (les.title || '').trim();
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];

    if (placementRole === 'orientation') {
      if (!curAgenda.some((a) => a.checklistItemId === chk.id || a.title === chk.title)) {
        curAgenda.push({
          id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: chk.title,
          checklistItemId: chk.id,
          ...(sourceBadge ? { source: sourceBadge } : {})
        });
      }
      offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda, updatedAt: nowIso };
    } else {
      const nextTitle =
        existingTitle && !existingTitle.includes(chk.title) ? `${existingTitle} + ${chk.title}` : chk.title;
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
    offering.lessonsLastAction =
      placementRole === 'orientation'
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
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !title?.trim()) return;
    const lesIdx = (offering.lessons || []).findIndex((l) => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    curAgenda.push({
      id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title.trim(),
      checklistItemId: null
    });
    offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda, updatedAt: nowIso };
    await this.autoSaveOffering(
      offeringId,
      { lessons: offering.lessons },
      `Tilføjede punkt på dagsorden: ${title.trim()}`,
      false
    );
  }

  async removeLessonAgendaItem(offeringId, lessonId, agendaItemId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering) return;
    const lesIdx = (offering.lessons || []).findIndex((l) => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    const target = curAgenda.find((a) => a.id === agendaItemId);
    if (target?.checklistItemId) {
      const chk = (sem.checklist || []).find((c) => c.id === target.checklistItemId);
      if (chk) {
        chk.done = false;
        chk.linkedPlacement = null;
        chk.updatedAt = nowIso;
      }
    }
    offering.lessons[lesIdx] = {
      ...les,
      agendaItems: curAgenda.filter((a) => a.id !== agendaItemId),
      updatedAt: nowIso
    };
    await this.autoSaveOffering(
      offeringId,
      { lessons: offering.lessons },
      'Fjernede punkt fra dagsorden',
      false
    );
  }

  async addCourseTodo(offeringId, { title, date = '', owner = '' }) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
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
    todos.sort(
      (a, b) => Number(a.done) - Number(b.done) || (a.date || '9999').localeCompare(b.date || '9999')
    );
    offering.todos = todos;
    offering.updatedAt = nowIso;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async toggleCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map((t) =>
      t.id === todoId ? { ...t, done: !t.done, updatedAt: nowIso } : t
    );
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }

  async updateCourseTodo(offeringId, todoId, updates, silent = true) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map((t) =>
      t.id === todoId ? { ...t, ...updates, updatedAt: nowIso } : t
    );
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return null;
    const target = offering.todos.find((t) => t.id === todoId);
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'course_todo',
          title: target.title,
          subtitle: `Huskeliste på ${offering.title}`,
          payload: { offeringId, todo: target },
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(offering, todoId);
    offering.todos = offering.todos.filter((t) => t.id !== todoId);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify();
    return trash;
  }

  async markOfferingReviewed(offeringId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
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
    const chk = (sem.checklist || []).find((c) => c.id === checklistId);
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
    const chk = (sem.checklist || []).find((c) => c.id === checklistId);
    if (!chk) return;
    const nowIso = new Date().toISOString();
    const lp = chk.linkedPlacement;
    if (lp && lp.kind === 'lesson' && lp.offeringId && lp.lessonId) {
      const off = (sem.offerings || []).find((o) => o.id === lp.offeringId);
      const lIdx = off ? (off.lessons || []).findIndex((l) => l.id === lp.lessonId) : -1;
      if (off && lIdx !== -1) {
        const les = off.lessons[lIdx];
        off.lessons[lIdx] = {
          ...les,
          ...(les.checklistItemId === checklistId ? { checklistItemId: null, leadUpSource: null } : {}),
          ...(Array.isArray(les.agendaItems)
            ? { agendaItems: les.agendaItems.filter((a) => a.checklistItemId !== checklistId) }
            : {}),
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
    const item = (sem.lawChecklist || []).find((x) => x.id === id);
    if (!item) return;
    item.note = note;
    item.updatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
  }

  async toggleLawChecklist(id) {
    const sem = this.getSemester();
    const item = sem.lawChecklist.find((x) => x.id === id);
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
    const target = (sem.crossThemes || []).find((t) => t.id === id);
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'cross_theme',
          title: target.title,
          subtitle: `Uge ${target.week}`,
          payload: target,
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(sem, id);
    sem.crossThemes = (sem.crossThemes || []).filter((t) => t.id !== id);
    this._persistLocal();
    this._markSaved();
    this._notify();
    return trash;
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
    const cleanEmail = String(teacher?.id || '')
      .trim()
      .toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Angiv en gyldig e-mailadresse.');
    }
    const nowIso = new Date().toISOString();
    const existingByEmail = (this.state.teachers || []).find(
      (t) => String(t.id).toLowerCase() === cleanEmail
    );
    if (existingByEmail) {
      existingByEmail.name = String(teacher.name || existingByEmail.name).trim();
      existingByEmail.initials = String(teacher.initials || existingByEmail.initials)
        .trim()
        .toUpperCase();
      existingByEmail.employment = teacher.employment || existingByEmail.employment || 'fast';
      existingByEmail.role = teacher.role || existingByEmail.role || 'teacher';
      existingByEmail.archived = false;
      delete existingByEmail.mergedInto;
      existingByEmail.updatedAt = nowIso;
      await this._cascadeTeacherRemapAcrossAllPlans(existingByEmail, [], null);
      this._markSaved();
      this._notify('local');
      return existingByEmail;
    }

    const created = {
      archived: false,
      updatedAt: nowIso,
      ...teacher,
      id: cleanEmail,
      name: String(teacher.name || cleanEmail).trim(),
      initials: String(teacher.initials || '')
        .trim()
        .toUpperCase()
    };
    this.state.teachers.push(created);
    await this._cascadeTeacherRemapAcrossAllPlans(created, [], null);
    this._markSaved();
    this._notify('local');
    return created;
  }

  async updateTeacherEmployment(email, employment) {
    const t = this.state.teachers.find((x) => x.id === email);
    if (!t) return;
    t.employment = employment;
    t.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'teacher', entityId: email });
    this._markSaved();
    this._notify();
  }

  async updateTeacherRole(email, role) {
    const t = this.state.teachers.find((x) => x.id === email);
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
      .filter((o) => !o.archived)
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
          batch.set(doc(this.db, 'semesters', sem.id, 'snapshots', snapId, 'chunks', String(i)), {
            idx: i,
            data: part
          });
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
          const sorted = chunksSnap.docs.map((d) => d.data()).sort((a, b) => a.idx - b.idx);
          const frozenData = JSON.parse(sorted.map((c) => c.data).join(''));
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
      const enriched = jsonObj.schedule.map((b) => {
        const t = (b.title || '').toLowerCase();
        let color = '#64748b',
          textColor = '#ffffff',
          type = 'samvaer',
          ubakPct = 50;
        if (t.includes('idræt 1')) {
          color = '#38bdf8';
          textColor = '#0f172a';
          type = 'undervisning';
          ubakPct = 20;
        } else if (t.includes('idræt 2')) {
          color = '#2563eb';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 20;
        } else if (t.includes('kompetence')) {
          color = '#22c55e';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 40;
        } else if (t.includes('inspiration')) {
          color = '#eab308';
          textColor = '#0f172a';
          type = 'undervisning';
          ubakPct = 50;
        } else if (t.includes('dgl')) {
          color = '#f97316';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 100;
        } else if (t.includes('morgensamling')) {
          color = '#c084fc';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 100;
        } else if (t.includes('fællessang')) {
          color = '#e879f9';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 60;
        } else if (t.includes('connected')) {
          color = '#a855f7';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 100;
        } else if (t.includes('rytme') || t.includes('fælles fredag')) {
          color = '#ec4899';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 60;
        } else if (t.includes('højskoleaften')) {
          color = '#7c3aed';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 90;
        } else if (t.includes('fællesmøde')) {
          color = '#ef4444';
          textColor = '#ffffff';
          type = 'undervisning';
          ubakPct = 100;
        } else if (t.includes('teammøde')) {
          color = '#0d9488';
          textColor = '#ffffff';
          type = 'samvaer';
          ubakPct = 100;
        } else if (t.includes('morgenmad') || t.includes('frokost') || t.includes('aftensmad')) {
          color = '#e2e8f0';
          textColor = '#334155';
          type = 'pause';
          ubakPct = 0;
        }
        return {
          id: b.id || `imp-${Math.random().toString(36).slice(2, 7)}`,
          day: b.day,
          title: b.title,
          start: b.start,
          end: b.end,
          color: b.color || color,
          textColor: b.textColor || textColor,
          type: b.type || type,
          ubakPct: b.ubakPct ?? ubakPct,
          note: b.note || ''
        };
      });
      await this.saveBaseSchedule(enriched);
      msgs.push(`Importerede visuelt grundskema "${jsonObj.name || 'Skema'}" (${enriched.length} blokke)`);
    }
    if (Array.isArray(jsonObj.weeks)) {
      let count = 0;
      for (const w of jsonObj.weeks) {
        const wkNum = Number(w.week || w.weekNumber);
        const existing = (sem.weeks || []).find((x) => x.week === wkNum);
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
    return tpls.find((t) => t.id === id) || tpls[0];
  }

  async saveScheduleTemplate(tplId, newSchedule, newName) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const tpl = tpls.find((t) => t.id === tplId);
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
    const src = tpls.find((t) => t.id === copyFromTplId) || tpls[0];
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
    for (const w of sem.weeks || []) {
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
    const w = (sem.weeks || []).find((x) => x.week === weekNum);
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
    const w = (sem.weeks || []).find((x) => x.week === weekNum);
    if (!w) return null;
    const trash =
      Array.isArray(w.overrideSchedule) && w.overrideSchedule.length > 0
        ? recordTrashItem(sem, {
            kind: 'week_override',
            title: `Uge ${weekNum} — Tilpasset ugeskema`,
            subtitle: `${w.overrideSchedule.length} skemabrikker`,
            payload: { weekNum, overrideSchedule: w.overrideSchedule },
            userMeta: this._getUserMeta()
          })
        : null;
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
    return trash;
  }

  async autoSaveOffering(offeringId, updates, changeNote = 'Auto-gemt ændring', silent = true) {
    if (updates && Array.isArray(updates.teachers)) {
      updates = { ...updates, teachers: this._sanitizeTeacherEmails(updates.teachers) };
    }
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex((o) => o.id === offeringId);
    if (idx === -1) return;

    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const uMeta = this._getUserMeta();

    const touchesProse = Boolean(
      updates &&
        ('purpose' in updates ||
          'description' in updates ||
          'ubakExamples' in updates ||
          'practiceStory' in updates ||
          'practiceStories' in updates)
    );
    const touchesLessons = Boolean(
      updates &&
        'lessons' in updates &&
        JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || [])
    );

    const prevTopRevId = (current.revisions || [])[0]?.id || null;
    const revs = maybePrependDailyBackup(current, [...(current.revisions || [])], nowIso, uMeta);
    if (this.mode === 'firebase' && revs[0]?.kind === 'daily' && revs[0].id !== prevTopRevId) {
      this._syncSingleRevisionToFirestore(sem.id, offeringId, revs[0]);
    }
    const latestAuto = revs.find((r) => !r.pinned && r.kind !== 'daily');
    const sameUserRecent =
      latestAuto &&
      latestAuto.user === uMeta.email &&
      now.getTime() - new Date(latestAuto.timestamp).getTime() < 120000;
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

    const lessonAudit = touchesLessons
      ? {
          lessonsUpdatedAt: nowIso,
          lessonsUpdatedBy: uMeta.email,
          lessonsUpdatedByName: uMeta.name,
          lessonsUpdatedByInitials: uMeta.initials,
          lessonsLastAction: changeNote
        }
      : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'description', 'ubakExamples', 'practiceStory', 'internalNotes']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = nowIso;
    }
    if (updates && 'practiceStories' in updates) nextFieldTimes.practiceStories = nowIso;
    if (
      updates &&
      ('title' in updates ||
        'teachers' in updates ||
        'ubakPct' in updates ||
        'plannedHours' in updates ||
        'language' in updates)
    ) {
      nextFieldTimes.meta = nowIso;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map((l) => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map((l) =>
          prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: nowIso } : l
        )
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
    this._syncPublicShareForOfferingObj(sem, sem.offerings[idx]);
    this._markSaved();
    if (!silent) this._notify();
  }

  async saveGroupMeta(groupKey, updates, silent = true) {
    const sem = this.getSemester();
    if (!sem.groupMeta) sem.groupMeta = {};
    sem.groupMeta[groupKey] = {
      ...(sem.groupMeta[groupKey] || {}),
      ...updates,
      updatedAt: new Date().toISOString()
    };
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
    const p = (sem.periods || []).find((x) => x.id === periodId);
    if (!p) return;
    Object.assign(p, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async deletePeriod(periodId) {
    const sem = this.getSemester();
    const target = (sem.periods || []).find((x) => x.id === periodId);
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'period',
          title: `${target.id} — ${target.name}`,
          subtitle: `Uge ${target.startWeek}–${target.endWeek}`,
          payload: target,
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(sem, periodId);
    sem.periods = (sem.periods || []).filter((x) => x.id !== periodId);
    this._persistLocal();
    this._markSaved();
    this._notify();
    return trash;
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
    const wFrom = (sem.weeks || []).find((w) => w.week === Number(fromWeek));
    if (wFrom) wFrom.flyttedag = true;
    this._persistLocal();
    this._markSaved();
    this._notify();
  }

  async deleteFlyttedag(id) {
    const sem = this.getSemester();
    const removed = (sem.flyttedage || []).find((f) => f.id === id);
    const trash = removed
      ? recordTrashItem(sem, {
          kind: 'flyttedag',
          title: `Flyttedag Uge ${removed.fromWeek} → Uge ${removed.toWeek}`,
          subtitle: removed.note || '',
          payload: removed,
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(sem, id);
    sem.flyttedage = (sem.flyttedage || []).filter((f) => f.id !== id);
    if (removed) {
      const stillUsed = sem.flyttedage.some((f) => f.fromWeek === removed.fromWeek);
      const wFrom = (sem.weeks || []).find((w) => w.week === removed.fromWeek);
      if (wFrom && !stillUsed) wFrom.flyttedag = false;
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
    return trash;
  }

  getSettings() {
    if (!this.state.settings) {
      this.state.settings = {
        schoolName: 'Vejle Idrætshøjskole',
        shortCode: 'VIH',
        footerText: 'Ørnebjergvej 28 · 7100 Vejle · vih.dk',
        logoSvg: '',
        activeSongbookId: 'hsb-19',
        customSongs: []
      };
    }
    return this.state.settings;
  }

  getDisruptionPalette() {
    const s = this.getSettings();
    const list =
      Array.isArray(s.customDisruptionPalette) && s.customDisruptionPalette.length > 0
        ? s.customDisruptionPalette
        : DISRUPTION_PALETTE;
    return list.map((item) => ({
      defaultStart: '10:00',
      quickOnOffDay: false,
      ...item,
      textColor: item.textColor || computeContrastTextColor(item.color || '#0d9488')
    }));
  }

  async moveScheduleBlockToIsoDate({
    targetIso = '',
    updatedBlock = null,
    preferSpecial = false,
    excludeSwId = ''
  } = {}) {
    const sem = this.getSemester();
    if (!sem || !updatedBlock || !/^\d{4}-\d{2}-\d{2}$/.test(targetIso)) {
      return { ok: false, reason: 'invalid_date' };
    }

    const newBlkId = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const cleanClone = (extra) => {
      const copy = { ...structuredCloneSafe(updatedBlock), id: newBlkId, keepOnOffDay: true, ...extra };
      delete copy._isOverwritten;
      delete copy._overwrites;
      delete copy._isDisruption;
      delete copy._mealOverlapMin;
      delete copy._underDisruptionMeal;
      return copy;
    };

    const swCandidates = (sem.specialWeeks || [])
      .filter((sw) => sw && sw.id !== excludeSwId && sw.startDate && sw.endDate)
      .sort((a, b) => Number(a.category === 'saerlig_dag') - Number(b.category === 'saerlig_dag'));

    let swHit = null;
    for (const sw of swCandidates) {
      const cols = buildDateRangeColumns(sw.startDate, sw.endDate) || [];
      const col = cols.find((c) => c.isoDate === targetIso);
      if (col) {
        swHit = { sw, colKey: col.key };
        break;
      }
    }

    let wkHit = null;
    for (const w of sem.weeks || []) {
      const wMap = getWeekDatesMap(sem, w.week) || {};
      const entry = Object.entries(wMap).find(([, iso]) => iso === targetIso);
      if (entry) {
        wkHit = { weekObj: w, dayKey: entry[0] };
        break;
      }
    }

    const isWeekendDay = wkHit && (wkHit.dayKey === 'lor' || wkHit.dayKey === 'son');
    if (swHit && (preferSpecial || !wkHit || wkHit.weekObj.kind !== 'normal' || isWeekendDay)) {
      const placed = cleanClone({ day: swHit.colKey });
      await this.updateSpecialWeek(swHit.sw.id, { schedule: [...(swHit.sw.schedule || []), placed] }, true);
      return {
        ok: true,
        targetLabel: swHit.sw.title,
        weekNum: swHit.sw.week
      };
    }

    if (wkHit && !isWeekendDay) {
      const tpl = this.getTemplateForWeek(sem, wkHit.weekObj);
      const baseBlocks = Array.isArray(wkHit.weekObj.overrideSchedule)
        ? structuredCloneSafe(wkHit.weekObj.overrideSchedule)
        : structuredCloneSafe(tpl?.schedule || []);
      const placed = cleanClone({
        day: wkHit.dayKey,
        isDisruption: updatedBlock.isDisruption ?? true,
        parallelWithNormal: updatedBlock.parallelWithNormal ?? false
      });
      await this.saveWeekOverrideSchedule(wkHit.weekObj.week, [...baseBlocks, placed], true);
      return {
        ok: true,
        targetLabel: `Uge ${wkHit.weekObj.week}`,
        weekNum: wkHit.weekObj.week
      };
    }

    return { ok: false, reason: 'outside_semester' };
  }

  async saveDisruptionPalette(newPaletteList) {
    const cleaned = (newPaletteList || [])
      .filter((x) => x && String(x.title || '').trim())
      .map((x, idx) => {
        const color = x.color || '#0d9488';
        return {
          id: x.id || `d_custom_${Date.now()}_${idx}`,
          title: String(x.title).trim(),
          color,
          textColor: computeContrastTextColor(color),
          duration: Math.max(15, Math.min(600, Number(x.duration) || 90)),
          defaultStart: x.defaultStart || '10:00',
          type: ['undervisning', 'samvaer', 'frivillig', 'praktisk', 'pause'].includes(x.type)
            ? x.type
            : 'samvaer',
          ubakPct: x.type === 'undervisning' ? Math.max(0, Math.min(100, Number(x.ubakPct ?? 50))) : 0,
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
        sig: synced ? sig || '' : '',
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
    for (const o of sem.offerings || []) {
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
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: 'VIH Indholdsplan',
        schemaVersion: SCHEMA_VERSION,
        data: {
          ...this.state,
          semesters: fullSemesters
        }
      },
      null,
      2
    );
  }

  // ============================================================================
  // ISOLERET ENKELT-SEMESTER IMPORT & EKSPORT (RØRER INTET ANDET I SYSTEMET!)
  // ============================================================================
  parseSingleSemesterCandidates(rawText) {
    return extractCandidateSemestersFromJson(rawText);
  }

  previewSingleSemesterImport(
    rawSem,
    {
      rawTeachers = [],
      overrideId = '',
      overrideTitle = '',
      archiveUnknownTeachers = true,
      createUnknownTeachers = false
    } = {}
  ) {
    const fallbackSem = this.getSemester();
    const normalized = normalizeSingleSemesterForImport(rawSem, {
      overrideId,
      overrideTitle,
      existingTeachers: this.state.teachers || [],
      rawTeachers,
      archiveUnknownTeachers,
      createUnknownTeachers,
      templateFallbackSem: fallbackSem && !fallbackSem._isStub ? fallbackSem : null
    });
    const targetId = normalized.semester.id;
    const alreadyExists = Boolean(this.state.semesters?.[targetId] || this._semesterCatalog?.[targetId]);
    return {
      ...normalized,
      alreadyExists
    };
  }

  async commitSingleSemesterImport(
    normalizedResult,
    { switchToImported = true, allowOverwrite = false } = {}
  ) {
    if (!normalizedResult?.semester?.id) {
      throw new Error('Mangler gyldigt normaliseret semester til import.');
    }
    const sem = structuredCloneSafe(normalizedResult.semester);
    const semId = sem.id;
    const exists = Boolean(this.state.semesters?.[semId] || this._semesterCatalog?.[semId]);
    if (exists && !allowOverwrite) {
      throw new Error(
        `Semesteret "${semId}" findes allerede. Vælg en ny semesterkode eller bekræft overskrivning af netop dette semester.`
      );
    }

    // 1) Tilføj KUN eventuelle helt nye historiske undervisere (rører ALDRIG eksisterende underviseres roller eller ansættelse!)
    const existingEmails = new Set((this.state.teachers || []).map((t) => t.id.toLowerCase()));
    const newTeachers = (normalizedResult.addedTeachers || []).filter(
      (t) => t?.id && !existingEmails.has(t.id.toLowerCase())
    );
    if (newTeachers.length > 0) {
      this.state.teachers.push(...newTeachers);
    }

    // 2) Udskil evt. tunge frozenData på snapshots til IndexedDB `snapshots`-store
    for (const snap of sem.snapshots || []) {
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

    try {
      const fullBeforeDel = await this.ensureSemesterLoaded(semId);
      if (fullBeforeDel && !fullBeforeDel._isStub) {
        await idbStorage.putRecord('snapshots', {
          id: `safety-sem-${semId}-${Date.now()}`,
          kind: 'safety_semester_backup',
          semId,
          title: fullBeforeDel.title || semId,
          deletedAt: new Date().toISOString(),
          deletedBy: this._getUserMeta().initials,
          frozenData: structuredCloneSafe(fullBeforeDel)
        });
      }
    } catch {}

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
      await setDoc(doc(this.db, 'appConfig', 'semesterCatalog'), { semesters: this._semesterCatalog }).catch(
        () => {}
      );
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
      for (const snap of semObj.snapshots || []) {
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
      lazyMap[sId] =
        sId === this.currentSemesterId ? normalized.semesters[sId] : buildStubFromCatalogEntry(entry);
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

  async syncCatalogFromSeedPreservingSchedule() {
    await this.ensureSemesterLoaded(this.currentSemesterId);
    const seeds = await loadSeedsLazy();
    const curSem = this.getSemester();
    const temp = {
      ...this.state,
      semesters: { [this.currentSemesterId]: curSem }
    };
    const normalized = migrateAndNormalizeState(temp, seeds);
    this.state.semesters[this.currentSemesterId] = {
      ...normalized.semesters[this.currentSemesterId],
      _isStub: false
    };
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

  async resetDemoData() {
    let preservedSafetyRec = null;
    try {
      const curSem = this.getSemester();
      if (curSem && !curSem._isStub) {
        preservedSafetyRec = {
          id: `safety-sem-${curSem.id}-${Date.now()}`,
          kind: 'safety_semester_backup',
          semId: curSem.id,
          title: `${curSem.title || curSem.id} (før nulstilling)`,
          deletedAt: new Date().toISOString(),
          deletedBy: this._getUserMeta().initials,
          frozenData: structuredCloneSafe(curSem)
        };
      }
    } catch {}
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
    for (const scYr of Object.values(fresh.shortCourseYears || {})) {
      await idbStorage.putRecord('shortCourseYears', scYr);
    }
    if (preservedSafetyRec) {
      await idbStorage.putRecord('snapshots', preservedSafetyRec).catch(() => {});
    }
    this._persistGlobalsToIdb(true);
    this._notify('local');
  }
}

export const store = new IndholdsplanStore();
