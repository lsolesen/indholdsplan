import {
  buildSingleTeacherUpgradeMap,
  canonicalizeSemesterTeacherRefs,
  canonicalizeShortCourseYearTeacherRefs,
  dedupeTeachersAndBuildAliasMap,
  sanitizeCanonicalTeacherTokens
} from '../domain/teacher-dedup.js';

/** @type {Map<string, string>} */
const activeTeacherAliasMap = new Map();

import { isPlanClosed } from '../domain/pulse-status-engine.js';

/** @type {Promise<boolean> | null} */
let openPlansLoadPromise = null;

import {
  buildDateRangeColumns,
  buildMealsOnlySchedule,
  cloneBaseScheduleOntoColumns,
  computeRelativeTouchpointWeeks,
  computeVisualScheduleStats,
  enumerateIsoDates,
  getIsoWeekNumber,
  getWeekDatesMap,
  parseOversigtCsvText,
  resolveScheduleBlockLink
} from '../domain/calendar-engine.js';
import { autoInferVihMetaFromTitle, CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { cleanSpecialWeekCalendarTitle } from '../domain/calendar-plan-bridge.js';
import {
  computeOrphanedSpanDates,
  inferTypedCalendarStatus,
  normalizeCalendarStatus
} from '../domain/calendar-status.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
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
import { healSemesterIntegrity } from '../domain/semester-integrity.js';
import {
  buildCombinedShortCourseTeachers,
  computeShortCourseWeekKey,
  getNormalizedWeekSharedFrames,
  parseShortCourseWeekNumber,
  resolveActiveSharedFrameIdsForCourse,
  syncShortCoursesFromAnnualPlan
} from '../domain/short-courses-engine.js';
import { inferPrimaryWeekForDateRange } from '../domain/special-week-dates.js';
import {
  normalizeSpecialWeekSubTracks,
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import {
  buildPublicCourseShareDoc,
  buildPublicShortCourseShareDoc,
  buildPublicShortCourseTeacherWeekShareDoc,
  buildPublicSpecialWeekShareDoc,
  generateRandomShareId,
  normalizeCourseShareConfig,
  normalizeShortCourseSharesMap,
  normalizeSpecialWeekShareConfig,
  normalizeTeacherWeekShareConfig
} from '../domain/student-share.js';
import { clearTombstoneForRestore, recordTrashItem, stripTrashPayloadsForDoc } from '../domain/trash-bin.js';
import { firebaseConfig, USE_FIREBASE } from '../firebase-config.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { APP_CLIENT_VERSION, presenceService } from './presence-service.js';
import { buildEmptySchoolYearPlan, createInitialAnnualPlans } from './seed-aarsplan.js';
import { buildEmptyShortCourseYearDoc, createInitialShortCourseYears } from './seed-short-courses.js';
import {
  calcScheduleStats,
  deriveSlotsFromBaseSchedule,
  loadSeedsLazy,
  migrateAndNormalizeState,
  SCHEMA_VERSION
} from './store-migration.js';
import {
  assembleMasterCalendarFromShards,
  mergeAnnualPlansGranular,
  mergeArrayByIdWithTombstones,
  mergeCalendarYearDaysGranular,
  mergeCourseGranular,
  mergeMasterCalendarMetaGranular,
  mergeMasterCalendarsGranular,
  mergeSemesterMetaGranular,
  mergeShortCourseYearGranular,
  mergeSingleShortCourseGranular,
  mergeSpecialWeekGranular,
  splitMasterCalendarByYear,
  syncEngine
} from './sync-engine.js';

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

function buildShortCourseCatalogEntry(yrDoc) {
  return {
    id: yrDoc.id,
    label: yrDoc.label || `Skoleåret ${yrDoc.id}`,
    ...(typeof yrDoc.isClosed === 'boolean' ? { isClosed: yrDoc.isClosed } : {}),
    coursesCount: Array.isArray(yrDoc.courses) ? yrDoc.courses.length : Number(yrDoc._coursesCount || 0),
    updatedAt: yrDoc.updatedAt || new Date().toISOString()
  };
}

function buildShortCourseStubFromCatalogEntry(entry) {
  return {
    id: entry.id,
    label: entry.label || `Skoleåret ${entry.id}`,
    ...(typeof entry.isClosed === 'boolean' ? { isClosed: entry.isClosed } : {}),
    departments: [],
    yearDocs: {},
    defaultApprover: '',
    boardDelegationDate: '',
    sharedWeekFrames: {},
    courses: [],
    _coursesCount: Number(entry.coursesCount || 0),
    _isStub: true,
    updatedAt: entry.updatedAt || ''
  };
}

function stampScheduleBlocksAndRecordRemovals(
  holderObj,
  prevBlocks = [],
  nextBlocks = [],
  nowIso = new Date().toISOString()
) {
  const prevMap = new Map(
    (prevBlocks || []).filter(Boolean).map((b) => [b.id, JSON.stringify({ ...b, updatedAt: undefined })])
  );
  const nextIds = new Set((nextBlocks || []).filter(Boolean).map((b) => b.id));

  for (const oldId of prevMap.keys()) {
    if (oldId && !nextIds.has(oldId)) {
      stampTombstone(holderObj, oldId, nowIso);
    }
  }

  return (nextBlocks || []).map((b) => {
    if (!b) return b;
    const comparable = JSON.stringify({ ...b, updatedAt: undefined });
    const prevComparable = prevMap.get(b.id);
    if (prevComparable !== comparable || !b.updatedAt) {
      return { ...b, updatedAt: nowIso };
    }
    return b;
  });
}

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

      if ((globalsRec.schemaVersion || 0) < SCHEMA_VERSION) {
        this._persistGlobalsToIdb(true);
        this._persistSemesterToIdb(activeSem, true);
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
  async _initFirebase() {
    await idbStorage.open();
    // Indlæs lokal IndexedDB cache som øjeblikkelig baseline så appen også starter offline
    await this._initLocal();
    this.authStatus = 'loading';

    try {
      const { initializeApp } = await import('firebase/app');
      const { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } = await import(
        'firebase/auth'
      );
      const fbStore = await import('firebase/firestore');
      const {
        initializeFirestore,
        persistentLocalCache,
        doc,
        getDoc,
        setDoc,
        collection,
        getDocs,
        writeBatch,
        onSnapshot,
        runTransaction,
        deleteDoc
      } = fbStore;

      const app = initializeApp(firebaseConfig);
      this.auth = getAuth(app);
      const cacheOpts = fbStore.persistentMultipleTabManager
        ? { tabManager: fbStore.persistentMultipleTabManager() }
        : undefined;
      this.db = initializeFirestore(app, { localCache: persistentLocalCache(cacheOpts) });
      this._fb = {
        GoogleAuthProvider,
        signInWithPopup,
        signOut,
        doc,
        getDoc,
        setDoc,
        collection,
        getDocs,
        writeBatch,
        onSnapshot,
        runTransaction,
        deleteDoc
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
        const match = this.state.teachers.find(
          (t) =>
            !t.mergedInto &&
            (String(t.id).toLowerCase() === email ||
              (Array.isArray(t.aliases) && t.aliases.some((a) => String(a).toLowerCase() === email)))
        );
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
          this._attachShortCourseYearFirestoreListeners(this.currentShortYearId);
        }
        // Afvikl eventuelle offline-ændringer der lå i kø før login
        this.flushOfflineQueue();
        this._notify('local');
      });
    } catch (err) {
      console.error('Firebase initialiseringsfejl:', err);
      this.authStatus = 'signed_out';
      this.authError =
        'Kunne ikke forbinde til Firebase — tjek at nøglerne i src/firebase-config.js er udfyldt korrekt.';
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
    presenceService.clearMyPresence();
    if (this.mode !== 'firebase' || !this.auth || !this._fb?.signOut) return;
    this._detachAllFirestoreListeners();
    await this._fb.signOut(this.auth);
    this.authStatus = 'signed_out';
    this._notify('local');
  }

  _detachAllFirestoreListeners() {
    this._unsubGlobalSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubGlobalSnapshots = [];
    this._unsubSemesterSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubSemesterSnapshots = [];
    this._attachedLiveSemId = null;
    this._unsubShortCourseSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubShortCourseSnapshots = [];
    this._attachedShortYearId = null;
    presenceService.detachFirestore();
  }

  _attachGlobalFirestoreListeners() {
    if (this.mode !== 'firebase' || !this.db || !this._fb?.onSnapshot) return;
    this._unsubGlobalSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubGlobalSnapshots = [];
    const { doc, collection, onSnapshot } = this._fb;
    const isViesOnly = this.currentUser?.role === 'calendar_vies';

    // Lyt på hele /masterCalendar kollektionen (meta + year_2026, year_2027, year_2028...) — ekskl. annualPlans for VIES!
    // For VIES lytter vi specifikt på meta + kendte år for at overholde firestore.rules (`docId != 'annualPlans'`)
    const activeCalYears = [
      ...new Set([
        ...Object.keys(splitMasterCalendarByYear(this.state.masterCalendar).years),
        String(new Date().getFullYear()),
        String(new Date().getFullYear() + 1),
        String(new Date().getFullYear() + 2)
      ])
    ];

    const unsubCalMeta = onSnapshot(doc(this.db, 'masterCalendar', 'meta'), (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const mergedMeta = mergeMasterCalendarMetaGranular(snap.data(), this.state.masterCalendar);
      this.state.masterCalendar = {
        ...this.state.masterCalendar,
        holidays: mergedMeta.holidays,
        proposals: mergedMeta.proposals,
        trashBin: mergedMeta.trashBin,
        deletedIds: mergedMeta.deletedIds
      };
      this._persistGlobalsToIdb(false);
      this._notify('remote', { area: 'calendar' });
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
        this._notify('remote', { area: 'calendar' });
      });
      this._unsubGlobalSnapshots.push(unsubYr);
    }

    if (!isViesOnly) {
      const unsubAnnual = onSnapshot(doc(this.db, 'masterCalendar', 'annualPlans'), (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        this.state.annualPlans = mergeAnnualPlansGranular(snap.data().plans || {}, this.state.annualPlans);
        this._persistGlobalsToIdb(false);
        this._notify('remote', { area: 'annual' });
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
          this._notify('remote', { area: 'global' });
        }
      });
      this._unsubGlobalSnapshots.push(unsubCatalog);
    }

    const unsubTeachers = onSnapshot(collection(this.db, 'teachers'), (snap) => {
      if (snap.empty) return;
      const tMap = new Map((this.state.teachers || []).map((t) => [t.id, t]));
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
        this._reconcileTeachersAndLoadedPlans({ persist: true });
        if (this.currentUser) {
          const freshMe = tMap.get(this.currentUser.id);
          if (freshMe) this.currentUser = freshMe;
        }
        this._persistGlobalsToIdb(false);
        this._notify('remote', { area: 'global' });
      }
    });
    this._unsubGlobalSnapshots.push(unsubTeachers);
  }

  _attachSemesterFirestoreListeners(semId) {
    if (this.mode !== 'firebase' || !this.db || !this._fb?.onSnapshot || !semId) return;
    if (this._attachedLiveSemId === semId && this._unsubSemesterSnapshots.length > 0) return;

    this._unsubSemesterSnapshots.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this._unsubSemesterSnapshots = [];
    this._attachedLiveSemId = semId;

    const { collection, doc, onSnapshot } = this._fb;

    // 1) Subcollection: offerings (88 uafhængige fagdokumenter)
    const unsubOff = onSnapshot(collection(this.db, 'semesters', semId, 'offerings'), (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      const sem = this.state.semesters?.[semId];
      if (!sem || sem._isStub) return;
      const changedOffIds = [];
      snap.docChanges().forEach((chg) => {
        const remoteOff = chg.doc.data();
        const idx = (sem.offerings || []).findIndex((o) => o.id === remoteOff.id);
        if (idx === -1) {
          sem.offerings.push(remoteOff);
          archiveService.indexSingleOffering(sem, remoteOff);
          changedOffIds.push(remoteOff.id);
        } else {
          const prevOff = sem.offerings[idx];
          if (
            (remoteOff.updatedAt || '') !== (prevOff.updatedAt || '') ||
            (remoteOff.lessonsUpdatedAt || '') !== (prevOff.lessonsUpdatedAt || '')
          ) {
            const mergedOff = mergeCourseGranular(remoteOff, prevOff);
            sem.offerings[idx] = mergedOff;
            archiveService.indexSingleOffering(sem, mergedOff);
            changedOffIds.push(remoteOff.id);
          }
        }
      });
      if (changedOffIds.length > 0) {
        this._persistSemesterToIdb(sem, false, { singleOfferingOnly: true });
        this._notify('remote', { area: 'long_course', semId, offeringIds: changedOffIds });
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
        if (
          chg.type === 'removed' ||
          rSw._deleted ||
          (sem.deletedIds?.[rSw.id] && sem.deletedIds[rSw.id] >= (rSw.updatedAt || ''))
        ) {
          const before = (sem.specialWeeks || []).length;
          sem.specialWeeks = (sem.specialWeeks || []).filter((s) => s.id !== rSw.id);
          if (sem.specialWeeks.length !== before) changed = true;
          return;
        }
        const idx = (sem.specialWeeks || []).findIndex((s) => s.id === rSw.id);
        if (idx === -1) {
          sem.specialWeeks.push(rSw);
          changed = true;
        } else if ((rSw.updatedAt || '') !== (sem.specialWeeks[idx].updatedAt || '')) {
          sem.specialWeeks[idx] = mergeSpecialWeekGranular(rSw, sem.specialWeeks[idx], sem.deletedIds || {});
          changed = true;
        }
      });
      if (changed) {
        sem.specialWeeks.sort(
          (a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || '')
        );
        this._persistSemesterToIdb(sem, false);
        this._notify('remote', { area: 'long_special', semId });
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
        const idx = (sem.checklist || []).findIndex((c) => c.id === rChk.id);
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
        this._persistSemesterToIdb(sem, false, { skipCatalogCheck: true });
        this._notify('remote', { area: 'long_meta', semId });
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
      if (remoteMeta.lastClientVersion) {
        presenceService.noteRemoteClientVersion(remoteMeta.lastClientVersion);
      }
      this.state.semesters[semId] = merged;
      this._semesterCatalog[semId] = buildSemesterCatalogEntry(merged);
      this._persistSemesterToIdb(merged, false);
      this._notify('remote');
    });

    this._unsubSemesterSnapshots.push(unsubOff, unsubSw, unsubChk, unsubSem);
    presenceService.attachFirestore(this.db, this._fb, semId);
    presenceService.attachFirestore(this.db, this._fb, semId);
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
    semData.offerings = offSnap.docs.map((d) => d.data());
    if (!swSnap.empty) {
      semData.specialWeeks = mergeArrayByIdWithTombstones(
        swSnap.docs.map((d) => d.data()),
        semData.specialWeeks || [],
        semData.deletedIds || {}
      ).sort((a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || ''));
    }
    if (!chkSnap.empty) {
      semData.checklist = mergeArrayByIdWithTombstones(
        chkSnap.docs.map((d) => d.data()),
        semData.checklist || [],
        semData.deletedIds || {}
      ).sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));
    }
    semData._isStub = false;
    return semData;
  }

  async _loadFromFirestore(calendarOnlyUser = false) {
    if (this.mode !== 'firebase' || !this.db) return;
    const { collection, getDocs, doc, getDoc, setDoc } = this._fb;
    try {
      // 1) Hent Årskalender-meta, Lærere & Indstillinger parallelt
      const [calMetaDoc, teachersSnap, settingsDoc, annualDoc, catDoc] = await Promise.all([
        getDoc(doc(this.db, 'masterCalendar', 'meta')),
        getDocs(collection(this.db, 'teachers')),
        getDoc(doc(this.db, 'appConfig', 'settings')),
        calendarOnlyUser ? Promise.resolve(null) : getDoc(doc(this.db, 'masterCalendar', 'annualPlans')),
        calendarOnlyUser ? Promise.resolve(null) : getDoc(doc(this.db, 'appConfig', 'semesterCatalog'))
      ]);

      // 1A) Indlæs års-opdelt Årskalender (meta + year_2026, year_2027...) — med automatisk migrering fra evt. legacy 'main'
      if (calMetaDoc.exists()) {
        const metaData = calMetaDoc.data();
        const localSplit = splitMasterCalendarByYear(this.state.masterCalendar);
        const yearsToFetch = [
          ...new Set([...(metaData.activeYears || []), ...Object.keys(localSplit.years)])
        ];
        const yearSnaps = await Promise.all(
          yearsToFetch.map((yr) => getDoc(doc(this.db, 'masterCalendar', `year_${yr}`)))
        );
        const remoteAssembled = assembleMasterCalendarFromShards(
          metaData,
          yearSnaps.filter((s) => s.exists()).map((s) => s.data())
        );
        this.state.masterCalendar = mergeMasterCalendarsGranular(remoteAssembled, this.state.masterCalendar);
      } else {
        const legacyMainDoc = await getDoc(doc(this.db, 'masterCalendar', 'main'));
        if (legacyMainDoc.exists()) {
          this.state.masterCalendar = mergeMasterCalendarsGranular(
            legacyMainDoc.data(),
            this.state.masterCalendar
          );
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
        const tMap = new Map((this.state.teachers || []).map((t) => [t.id, t]));
        teachersSnap.docs.forEach((d) => {
          const rt = d.data();
          const lt = tMap.get(rt.id);
          if (!lt || (rt.updatedAt || '') >= (lt.updatedAt || '')) tMap.set(rt.id, rt);
        });
        this.state.teachers = [...tMap.values()];
        this._reconcileTeachersAndLoadedPlans({ persist: false });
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
      const catalog = catDoc?.exists() ? catDoc.data().semesters || {} : {};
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
        this.currentSemesterId = this._semesterCatalog.F2027
          ? 'F2027'
          : Object.keys(this._semesterCatalog)[0];
      }

      const fbActive = await this._fetchSingleSemesterFromFirestore(this.currentSemesterId);
      if (fbActive) {
        const curLocal = this.state.semesters[this.currentSemesterId];
        const mergedActive =
          curLocal && !curLocal._isStub ? this._mergeFullSemesters(fbActive, curLocal) : fbActive;
        this.state.semesters[this.currentSemesterId] = mergedActive;
        this._persistSemesterToIdb(mergedActive, false);
      }
      await this._loadShortCourseYearFromFirestore(this.currentShortYearId);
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
      /** @type {any} */
      let finalMerged = null;

      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(offRef);
        const latestLocal = this.state.semesters?.[semId]?.offerings?.find((o) => o.id === offId) || localOff;
        finalMerged = snap.exists()
          ? mergeCourseGranular(snap.data(), latestLocal)
          : structuredCloneSafe(latestLocal);
        const { revisions, _revsLoadedFromCloud, ...cleanDoc } = finalMerged;
        tx.set(offRef, cleanDoc);
      });

      if (finalMerged) {
        const sem = this.state.semesters?.[semId];
        const idx = sem?.offerings?.findIndex((o) => o.id === offId) ?? -1;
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
    const swId = swObj.id;
    return this._enqueueFirestoreWrite(`sw::${semId}::${swId}`, async () => {
      const { doc, runTransaction } = this._fb;
      const swRef = doc(this.db, 'semesters', semId, 'specialWeeks', swId);
      let finalSw = null;
      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(swRef);
        const sem = this.state.semesters?.[semId];
        const latestLocal = (sem?.specialWeeks || []).find((s) => s.id === swId) || swObj;
        finalSw = snap.exists()
          ? mergeSpecialWeekGranular(snap.data(), latestLocal, sem?.deletedIds || {})
          : structuredCloneSafe(latestLocal);
        tx.set(swRef, finalSw);
      });
      if (finalSw) {
        const sem = this.state.semesters?.[semId];
        const idx = sem?.specialWeeks?.findIndex((s) => s.id === swId) ?? -1;
        if (idx !== -1) sem.specialWeeks[idx] = finalSw;
      }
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
    const chkId = chkObj.id;
    return this._enqueueFirestoreWrite(`chk::${semId}::${chkId}`, async () => {
      const { doc, runTransaction } = this._fb;
      const chkRef = doc(this.db, 'semesters', semId, 'checklist', chkId);
      await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(chkRef);
        const latestLocal =
          (this.state.semesters?.[semId]?.checklist || []).find((c) => c.id === chkId) || chkObj;
        if (snap.exists() && (snap.data().updatedAt || '') > (latestLocal.updatedAt || '')) return;
        tx.set(chkRef, structuredCloneSafe(latestLocal));
      });
    });
  }

  async ensureOfferingRevisionsLoaded(offeringId) {
    const sem = this.getSemester();
    const offering = sem?.offerings?.find((o) => o.id === offeringId);
    if (!offering) return [];
    if (
      this.mode !== 'firebase' ||
      !this.db ||
      this.authStatus !== 'ready' ||
      offering._revsLoadedFromCloud
    ) {
      return offering.revisions || [];
    }
    try {
      const { collection, getDocs } = this._fb;
      const snap = await getDocs(
        collection(this.db, 'semesters', sem.id, 'offerings', offeringId, 'revisions')
      );
      if (!snap.empty) {
        const cloudRevs = snap.docs.map((d) => d.data());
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
      /** @type {any} */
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
          finalMeta.isClosed = existingRemote.isClosed;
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
        if (Array.isArray(finalMeta.trashBin)) {
          finalMeta.trashBin = stripTrashPayloadsForDoc(finalMeta.trashBin);
        }
        finalMeta.schemaVersion = Math.max(Number(existingRemote?.schemaVersion || 0), SCHEMA_VERSION);
        finalMeta.lastClientVersion = APP_CLIENT_VERSION;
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
        await setDoc(
          doc(this.db, 'appConfig', 'semesterCatalog'),
          {
            semesters: { [semId]: this._semesterCatalog[semId] }
          },
          { merge: true }
        ).catch(() => {});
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
        /** @type {any} */
        let mergedMeta = null;
        await runTransaction(this.db, async (tx) => {
          const snap = await tx.get(metaRef);
          const curSplit = splitMasterCalendarByYear(this.state.masterCalendar);
          mergedMeta = snap.exists()
            ? mergeMasterCalendarMetaGranular(snap.data(), curSplit.meta)
            : structuredCloneSafe(curSplit.meta);
          if (Array.isArray(mergedMeta.trashBin)) {
            mergedMeta.trashBin = stripTrashPayloadsForDoc(mergedMeta.trashBin);
          }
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
        /** @type {any} */
        let mergedDays = null;
        await runTransaction(this.db, async (tx) => {
          const snap = await tx.get(yrRef);
          const curSplit = splitMasterCalendarByYear(this.state.masterCalendar);
          const localYrDays = curSplit.years[yr] || {};
          const remoteYrDays = snap.exists() ? snap.data().days || {} : {};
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
        const remotePlans = snap.exists() && snap.data()?.plans ? snap.data().plans : {};
        mergedPlans = mergeAnnualPlansGranular(remotePlans, this.state.annualPlans);
        tx.set(ref, { plans: mergedPlans, updatedAt: new Date().toISOString() });
      });
      if (mergedPlans) this.state.annualPlans = mergedPlans;
    });
  }

  async _syncTeachersToFirestore(singleEmail = null) {
    if (this.mode !== 'firebase' || !this.db) return;
    const { doc, setDoc, runTransaction } = this._fb;
    const list = singleEmail ? this.state.teachers.filter((t) => t.id === singleEmail) : this.state.teachers;
    if (singleEmail && runTransaction) {
      for (const t of list) {
        await this._enqueueFirestoreWrite(`teacher::${t.id}`, async () => {
          const tRef = doc(this.db, 'teachers', t.id);
          await runTransaction(this.db, async (tx) => {
            const snap = await tx.get(tRef);
            const latestLocal = this.state.teachers.find((x) => x.id === t.id) || t;
            if (snap.exists() && (snap.data().updatedAt || '') > (latestLocal.updatedAt || '')) return;
            tx.set(tRef, structuredCloneSafe(latestLocal));
          });
        });
      }
      return;
    }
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

  _getProposalHost(sem, targetKind, targetId) {
    if (targetKind === 'short_course') {
      const yrDoc = this.getShortCourseYear();
      return (yrDoc?.courses || []).find((c) => c.id === String(targetId)) || null;
    }
    if (targetKind === 'special' || targetKind === 'short_course') {
      return (sem.specialWeeks || []).find((s) => s.id === String(targetId)) || null;
    }
    return (sem.weeks || []).find((w) => w.week === Number(targetId)) || null;
  }

  async createScheduleProposal({
    targetKind = 'week',
    targetId,
    name = '',
    basis = 'current',
    sourceProposalId = null,
    customSchedule = null
  }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host) return null;
    if (!Array.isArray(host.proposals)) host.proposals = [];

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const weekObj =
      targetKind === 'special' ? (sem.weeks || []).find((w) => w.week === Number(host.week)) : host;
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const isDateScoped = targetKind === 'special' || targetKind === 'short_course';
    const customDays = isDateScoped ? buildDateRangeColumns(host.startDate, host.endDate) : null;
    const dayCount = isDateScoped ? (customDays ? customDays.length : host.dayCount || 7) : 5;

    let initialSchedule = [];
    if (Array.isArray(customSchedule)) {
      initialSchedule = structuredCloneSafe(customSchedule);
    } else if (basis === 'duplicate' && sourceProposalId) {
      const srcP = host.proposals.find((p) => p.id === sourceProposalId);
      initialSchedule = JSON.parse(JSON.stringify(srcP?.schedule || []));
    } else if (basis === 'base') {
      initialSchedule = cloneBaseScheduleOntoColumns(
        tpl?.schedule || sem.baseSchedule || [],
        customDays,
        dayCount
      );
    } else if (basis === 'meals') {
      initialSchedule = buildMealsOnlySchedule(customDays, dayCount);
    } else {
      const curActive =
        targetKind === 'special' || targetKind === 'short_course'
          ? host.schedule || []
          : host.overrideSchedule || tpl?.schedule || [];
      initialSchedule =
        curActive.length > 0
          ? JSON.parse(JSON.stringify(curActive))
          : cloneBaseScheduleOntoColumns(tpl?.schedule || sem.baseSchedule || [], customDays, dayCount);
    }

    const defaultLabel =
      basis === 'base'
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
    if (targetKind === 'short_course') this._persistShortCourseYear(this.currentShortYearId, host.id);
    else this._persistLocal();
    this._markSaved();
    this._notify();
    return created;
  }

  async updateScheduleProposal({ targetKind = 'week', targetId, proposalId, updates }, silent = false) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return;
    const pIdx = host.proposals.findIndex((p) => p.id === proposalId);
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
    if (targetKind === 'short_course') this._persistShortCourseYear(this.currentShortYearId, host.id);
    else this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteScheduleProposal({ targetKind = 'week', targetId, proposalId }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return null;
    const target = host.proposals.find((p) => p.id === proposalId);
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'schedule_proposal',
          title: target.name,
          subtitle: targetKind === 'special' ? host.title || String(targetId) : `Uge ${targetId}`,
          payload: { targetKind, targetId, proposal: target },
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(sem, proposalId);
    host.updatedAt = new Date().toISOString();
    host.proposals = host.proposals.filter((p) => p.id !== proposalId);
    if (targetKind === 'short_course') {
      stampTombstone(this.getShortCourseYear(), proposalId);
      this._persistShortCourseYear(this.currentShortYearId, host.id);
    } else {
      this._persistLocal();
    }
    this._markSaved();
    this._notify();
    return trash;
  }

  async loadBaseScheduleIntoProposal({ targetKind = 'week', targetId, proposalId }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return;
    const prop = host.proposals.find((p) => p.id === proposalId);
    if (!prop) return;
    const weekObj =
      targetKind === 'special' ? (sem.weeks || []).find((w) => w.week === Number(host.week)) : host;
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const isDateScoped = targetKind === 'special' || targetKind === 'short_course';
    const customDays = isDateScoped ? buildDateRangeColumns(host.startDate, host.endDate) : null;
    const dayCount = isDateScoped ? (customDays ? customDays.length : host.dayCount || 7) : 5;
    const cloned = cloneBaseScheduleOntoColumns(
      tpl?.schedule || sem.baseSchedule || [],
      customDays,
      dayCount
    );
    await this.updateScheduleProposal(
      { targetKind, targetId, proposalId, updates: { schedule: cloned } },
      false
    );
  }

  async applyBaseScheduleToSpecialWeek(swId) {
    const sem = this.getSemester();
    const sw = (sem.specialWeeks || []).find((s) => s.id === swId);
    if (!sw) return;
    const weekObj = (sem.weeks || []).find((w) => w.week === Number(sw.week));
    const tpl = this.getTemplateForWeek(sem, weekObj);
    const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
    const dayCount = customDays ? customDays.length : sw.dayCount || 5;
    const cloned = cloneBaseScheduleOntoColumns(
      tpl?.schedule || sem.baseSchedule || [],
      customDays,
      dayCount
    );
    await this.updateSpecialWeek(swId, { schedule: cloned }, false);
  }

  async applyScheduleProposalAsActive({
    targetKind = 'week',
    targetId,
    proposalId,
    savePreviousAsProposal = true
  }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host || !Array.isArray(host.proposals)) return false;
    const prop = host.proposals.find((p) => p.id === proposalId);
    if (!prop) return false;

    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const chosenSchedule = JSON.parse(JSON.stringify(prop.schedule || []));

    if (targetKind === 'special' || targetKind === 'short_course') {
      const prevSched = host.schedule || [];
      if (
        savePreviousAsProposal &&
        prevSched.length > 0 &&
        JSON.stringify(prevSched) !== JSON.stringify(chosenSchedule)
      ) {
        const alreadySaved = host.proposals.some(
          (p) => p.id !== proposalId && JSON.stringify(p.schedule || []) === JSON.stringify(prevSched)
        );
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
      if (targetKind === 'short_course')
        await this.updateShortCourse(host.id, { schedule: chosenSchedule }, true);
      else await this.updateSpecialWeek(host.id, { schedule: chosenSchedule }, true);
    } else {
      const tpl = this.getTemplateForWeek(sem, host);
      const prevSched = host.overrideSchedule || [];
      if (
        savePreviousAsProposal &&
        prevSched.length > 0 &&
        JSON.stringify(prevSched) !== JSON.stringify(chosenSchedule)
      ) {
        const alreadySaved = host.proposals.some(
          (p) => p.id !== proposalId && JSON.stringify(p.schedule || []) === JSON.stringify(prevSched)
        );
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
        const chk = (sem.checklist || []).find((c) => c.id === blk.checklistId);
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
      const prevTitle = !prev?._cleared && prev?.title ? prev.title : '';
      if (prevTitle === cleanVal) return;

      if (!cleanVal) {
        if (prev && !prev._cleared && prevTitle) {
          recordTrashItem(cal, {
            kind: 'calendar_event',
            title: prevTitle,
            subtitle: `${isoDate} (${fieldKey.toUpperCase()})`,
            payload: { track: fieldKey, entries: [{ iso: isoDate, data: prev }] },
            userMeta: this._getUserMeta(),
            nowIso
          });
        }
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
        dayObj[fieldKey] = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanVal,
          status: inferTypedCalendarStatus(cleanVal, prev),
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
  async updateMasterCalendarVihDetail({
    startIso,
    endIso = '',
    origStartIso = '',
    origEndIso = '',
    title = '',
    category = 'faellesskab',
    weekendType = '',
    status = 'planned',
    audience = 'all',
    time = '',
    notes = '',
    coordNote = undefined
  }) {
    if (!startIso) return;
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
    const dates = enumerateIsoDates(startIso, effEnd, 60);
    const nowIso = new Date().toISOString();
    const cleanTitle = String(title || '').trim();
    const normStatus = normalizeCalendarStatus(status, cleanTitle);

    // Ryd evt. afkortede/flyttede rest-datoer fra det oprindelige flerdages-spænd
    const orphans = origStartIso
      ? computeOrphanedSpanDates(origStartIso, origEndIso || origStartIso, startIso, effEnd)
      : [];
    for (const oIso of orphans) {
      if (!cal.days[oIso]) cal.days[oIso] = {};
      cal.days[oIso].vih = {
        _cleared: true,
        title: '',
        viggo: { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      };
    }

    if (!cleanTitle) {
      const removedEntries = dates
        .map((iso) => ({ iso, data: cal.days?.[iso]?.vih }))
        .filter((x) => x.data && !x.data._cleared && x.data.title);
      if (removedEntries.length > 0) {
        recordTrashItem(cal, {
          kind: 'calendar_event',
          title: removedEntries[0].data.title,
          subtitle: `${dates[0]}${dates.length > 1 ? ` → ${dates[dates.length - 1]}` : ''} (VIH)`,
          payload: { track: 'vih', entries: removedEntries },
          userMeta: this._getUserMeta(),
          nowIso
        });
      }
    }

    for (const iso of dates) {
      if (!cal.days[iso]) cal.days[iso] = {};
      const prev = cal.days[iso].vih;
      if (!cleanTitle) {
        cal.days[iso].vih = {
          _cleared: true,
          title: '',
          viggo: { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      } else {
        cal.days[iso].vih = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanTitle,
          category: category || 'faellesskab',
          customCategoryLocked: true,
          weekendType: weekendType || '',
          status: normStatus,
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

    const allTouched = [...dates, ...orphans];
    const touchedYears = [...new Set(allTouched.map((d) => d.slice(0, 4)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
  }

  /**
   * Opdaterer eller rydder et enkelt- eller flerdages spænd på `vies` eller `kursus` (inkl. status & koordineringsnote).
   */
  async updateMasterCalendarOtherTrackSpan({
    track,
    startIso,
    endIso = '',
    origStartIso = '',
    origEndIso = '',
    title = '',
    status = 'planned',
    time = '',
    notes = '',
    coordNote = undefined
  }) {
    if (!startIso || !['vies', 'kursus'].includes(track)) return;
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
    const dates = enumerateIsoDates(startIso, effEnd, 60);
    const nowIso = new Date().toISOString();
    const cleanTitle = String(title || '').trim();
    const normStatus = normalizeCalendarStatus(status, cleanTitle);

    const orphans = origStartIso
      ? computeOrphanedSpanDates(origStartIso, origEndIso || origStartIso, startIso, effEnd)
      : [];
    for (const oIso of orphans) {
      if (!cal.days[oIso]) cal.days[oIso] = {};
      cal.days[oIso][track] = {
        _cleared: true,
        title: '',
        viggo: { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      };
    }

    if (!cleanTitle) {
      const removedEntries = dates
        .map((iso) => ({ iso, data: cal.days?.[iso]?.[track] }))
        .filter((x) => x.data && !x.data._cleared && x.data.title);
      if (removedEntries.length > 0) {
        recordTrashItem(cal, {
          kind: 'calendar_event',
          title: removedEntries[0].data.title,
          subtitle: `${dates[0]}${dates.length > 1 ? ` → ${dates[dates.length - 1]}` : ''} (${track.toUpperCase()})`,
          payload: { track, entries: removedEntries },
          userMeta: this._getUserMeta(),
          nowIso
        });
      }
    }

    for (const iso of dates) {
      if (!cal.days[iso]) cal.days[iso] = {};
      const prev = cal.days[iso][track];
      if (!cleanTitle) {
        cal.days[iso][track] = {
          _cleared: true,
          title: '',
          viggo: { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
      } else {
        cal.days[iso][track] = {
          ...(prev && !prev._cleared ? prev : {}),
          _cleared: false,
          title: cleanTitle,
          status: normStatus,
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

    const allTouched = [...dates, ...orphans];
    const touchedYears = [...new Set(allTouched.map((d) => d.slice(0, 4)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
  }

  /**
   * Låser alle 'planned' begivenheder i et datointerval til 'confirmed' (Fastlagt).
   */
  async batchConfirmPlannedInRange(isoDates = [], track = 'vih') {
    const cal = this.getMasterCalendar();
    const nowIso = new Date().toISOString();
    let count = 0;

    for (const iso of isoDates) {
      const item = cal.days?.[iso]?.[track];
      if (!item || item._cleared || !String(item.title || '').trim()) continue;
      const st = normalizeCalendarStatus(item.status, item.title);
      if (st !== 'planned') continue;
      item.status = 'confirmed';
      item.updatedAt = nowIso;
      count += 1;
    }
    if (count === 0) return 0;

    const touchedYears = [
      ...new Set(isoDates.map((d) => String(d || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
    ];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
    return count;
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

    const touchedYears = [
      ...new Set(isoDates.map((d) => String(d || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
    ];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify('local');
    return count;
  }

  // === FORSLAGS-BAKKE I ÅRSKALENDEREN ===
  async addMasterCalendarProposal({
    track = 'vih',
    title,
    category = 'scene_kultur',
    audience = 'all',
    targetWindow = '',
    suggestedDate = '',
    notes = ''
  }) {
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
    const target = (cal.proposals || []).find((p) => p.id === propId);
    const trash = target
      ? recordTrashItem(cal, {
          kind: 'calendar_proposal',
          title: target.title,
          subtitle: target.targetWindow || target.suggestedDate || 'Forslagsbakke',
          payload: target,
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(cal, propId);
    cal.proposals = (cal.proposals || []).filter((p) => p.id !== propId);
    this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    this._markSaved();
    this._notify();
    return trash;
  }

  async placeMasterCalendarProposalOnDates(propId, startIso, endIso, targetStatus = 'planned') {
    const cal = this.getMasterCalendar();
    const prop = (cal.proposals || []).find((p) => p.id === propId);
    if (!prop || !startIso) return false;

    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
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
    cal.proposals = (cal.proposals || []).filter((p) => p.id !== propId);
    const touchedYears = [...new Set([startIso.slice(0, 4), effEnd.slice(0, 4)])];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: true });
    this._markSaved();
    this._notify();
    return true;
  }

  // === TOP-DOWN PLANLÆGNING: FRA ÅRSKALENDEREN NED I INDHOLDSPLANEN & UGESKEMAET ===
  async pushCalendarItemToWeekScheduleBlock({
    semId,
    isoDate,
    title,
    start = '16:00',
    end = '17:30',
    type = 'undervisning',
    ubakPct = 80,
    category = 'scene_kultur'
  }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return null;
    const wkNum = getIsoWeekNumber(isoDate);
    const wObj = (sem.weeks || []).find((w) => w.week === wkNum);
    if (!wObj) return null;

    const parts = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dayKey = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'][dt.getUTCDay()];
    const tpl = this.getTemplateForWeek(sem, wObj);
    const curBlocks =
      Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0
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

  async pushCalendarRangeToSpecialWeek({
    semId,
    startIso,
    endIso,
    title,
    specialCategory = 'saerlig_dag',
    weekIntegration = 'replace_daytime',
    icon = '⭐'
  }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !startIso) return null;
    const prevSemId = this.currentSemesterId;
    this.currentSemesterId = semId;

    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
    const wk =
      inferPrimaryWeekForDateRange(startIso, effEnd, getIsoWeekNumber(startIso) || 2).primaryWeek ||
      getIsoWeekNumber(startIso) ||
      2;
    const cols = buildDateRangeColumns(startIso, effEnd);
    const daySpanCount = cols ? cols.length : 1;

    const created = await this.addSpecialWeek({
      week: wk,
      startDate: startIso,
      endDate: effEnd,
      category: specialCategory,
      weekIntegration,
      icon,
      title: String(title || 'Særligt forløb').trim(),
      subtitle: '',
      dayCount: daySpanCount,
      leaders: this.currentUser && !this.isCalendarOnlyUser() ? [this.currentUser.id] : [],
      overnightNights: specialCategory === 'rejseuge' ? Math.max(0, daySpanCount - 1) : 0,
      purpose: '',
      internalNotes: 'Oprettet direkte fra Semester- & Årskalenderen'
    });

    const cal = this.getMasterCalendar();
    const dates = enumerateIsoDates(startIso, effEnd, 31);
    for (const iso of dates) {
      if (cal.days?.[iso]?.vih) {
        cal.days[iso].vih.linkedPlan = { kind: 'special_week', semId, refId: created.id };
        cal.days[iso].vih.updatedAt = new Date().toISOString();
      }
    }

    const touchedYears = [...new Set(dates.map((d) => d.slice(0, 4)))];
    this.currentSemesterId = prevSemId;
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
    return created;
  }

  async pushCalendarDayToWeekMode({ semId, isoDate, endIso = '', mode = 'alt_program', label = '' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return false;
    const effEnd = endIso && endIso >= isoDate ? endIso : isoDate;
    const dates = enumerateIsoDates(isoDate, effEnd, 14);
    const prevSemId = this.currentSemesterId;
    this.currentSemesterId = semId;

    let appliedCount = 0;
    const cal = this.getMasterCalendar();
    for (const dIso of dates) {
      const ok = await this.setDayModeByIsoDate(dIso, mode, label);
      if (ok) {
        appliedCount += 1;
        if (cal.days?.[dIso]?.vih) {
          cal.days[dIso].vih.linkedPlan = { kind: 'day_mode', semId, mode };
          cal.days[dIso].vih.updatedAt = new Date().toISOString();
        }
      }
    }
    this.currentSemesterId = prevSemId;

    if (appliedCount > 0) {
      const touchedYears = [...new Set(dates.map((d) => d.slice(0, 4)))];
      this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    }
    return appliedCount > 0;
  }

  async pushCalendarItemToChecklist({ semId, isoDate, title, weeksBefore = 2, targetOfferingId = '' }) {
    const sem = this.state.semesters?.[semId];
    if (!sem || !isoDate) return null;
    const eventWk = getIsoWeekNumber(isoDate) || 2;
    const totalWeeks = (sem.weeks || []).length || 25;
    const calc = computeRelativeTouchpointWeeks(
      eventWk,
      -Math.abs(weeksBefore),
      -Math.max(0, Math.abs(weeksBefore) - 1),
      1,
      totalWeeks
    );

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
      .filter((p) => p && !p._deleted)
      .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id));
  }

  async createAnnualPlanYear(startYearNum) {
    const map = this.getAnnualPlansMap();
    const yr = Number(startYearNum) || 2028;
    const id = `${yr}/${yr + 1}`;
    if (this._deletedShortYearIds) this._deletedShortYearIds.delete(id);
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
    const prop = (plan.proposals || []).find((p) => p.id === proposalId) || null;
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
      title:
        courseData.title ||
        (cType === 'short'
          ? 'Nyt kort højskolekursus'
          : cType === 'commercial'
            ? 'Øvrigt kursus / Udlejning'
            : 'Nyt højskolekursus'),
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
    if (!proposalId && (created.courseType === 'short' || created.courseType === 'medium')) {
      await this.ensureShortCourseYearLoaded(yearId);
      this._autoSyncShortYearWithAnnualPlan(yearId);
    }
    this._markSaved();
    this._notify();
    return created;
  }

  async updateAnnualPlanCourse(yearId, proposalId = null, courseId, updates, silent = false) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target || !Array.isArray(target.courses)) return;
    const idx = target.courses.findIndex((c) => c.id === courseId);
    if (idx === -1) return;
    const nowIso = new Date().toISOString();
    target.courses[idx] = { ...target.courses[idx], ...updates, updatedAt: nowIso };
    target.updatedAt = nowIso;
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    if (!proposalId) {
      this._autoSyncShortYearWithAnnualPlan(yearId);
    }
    this._markSaved();
    if (!silent) this._notify();
  }

  async deleteAnnualPlanCourse(yearId, proposalId = null, courseId) {
    const { plan, target } = this._getAnnualCoursesContainer(yearId, proposalId);
    if (!plan || !target || !Array.isArray(target.courses)) return null;
    const removed = target.courses.find((c) => c.id === courseId);
    const nowIso = new Date().toISOString();
    const cal = this.getMasterCalendar();
    const trash = removed
      ? recordTrashItem(cal, {
          kind: 'annual_course',
          title: removed.title,
          subtitle: `Årsplan ${yearId}${proposalId ? ' (forslag)' : ''}`,
          payload: { yearId, proposalId, course: removed },
          userMeta: this._getUserMeta(),
          nowIso
        })
      : null;
    stampTombstone(plan, courseId, nowIso);
    target.courses = target.courses.filter((c) => c.id !== courseId);
    if (!proposalId && removed && (removed.courseType === 'short' || removed.courseType === 'medium')) {
      const yrDoc = this.state?.shortCourseYears?.[yearId];
      const linkedSc =
        yrDoc && !yrDoc._isStub
          ? (yrDoc.courses || []).find((sc) => sc.annualCourseId === courseId || sc.id === `sc-${courseId}`)
          : null;
      if (linkedSc) {
        await this.deleteShortCourse(linkedSc.id, yearId, { skipAnnualSync: true });
      }
    }
    target.updatedAt = nowIso;
    plan.updatedAt = nowIso;
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    if (trash) this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    this._markSaved();
    this._notify();
    return trash;
  }

  // === ÅRSPLAN-FORSLAG / SCENARIER ===
  async createAnnualPlanProposal(yearId, name = '', sourceProposalId = null) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return null;
    if (!Array.isArray(plan.proposals)) plan.proposals = [];
    const srcCourses = sourceProposalId
      ? plan.proposals.find((p) => p.id === sourceProposalId)?.courses || plan.courses || []
      : plan.courses || [];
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
    const prop = (plan?.proposals || []).find((p) => p.id === proposalId);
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
    if (!plan || !Array.isArray(plan.proposals)) return null;
    const removed = plan.proposals.find((p) => p.id === proposalId);
    const cal = this.getMasterCalendar();
    const trash = removed
      ? recordTrashItem(cal, {
          kind: 'annual_proposal',
          title: removed.name,
          subtitle: `Årsplan-scenarie (${yearId})`,
          payload: { yearId, proposal: removed },
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(plan, proposalId);
    plan.proposals = plan.proposals.filter((p) => p.id !== proposalId);
    plan.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    if (trash) this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    this._markSaved();
    this._notify();
    return trash;
  }

  async activateAnnualPlanProposal(yearId, proposalId) {
    const plan = this.getAnnualPlansMap()[yearId];
    const prop = (plan?.proposals || []).find((p) => p.id === proposalId);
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
    this._autoSyncShortYearWithAnnualPlan(yearId);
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

    for (const c of target.courses || []) {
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
          const existing =
            !cal.days?.[iso]?.vih?._cleared && cal.days?.[iso]?.vih?.title ? cal.days[iso].vih.title : '';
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
    const course = (target?.courses || []).find((c) => c.id === courseId);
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
    const diffDays = Math.max(
      7,
      Math.round((new Date(course.endDate).getTime() - new Date(course.startDate).getTime()) / 86400000) + 1
    );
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
    cloned.offerings = (cloned.offerings || []).map((o) => ({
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

  recordCustomSemesterTrash(kind, title, subtitle, payload) {
    const sem = this.getSemester();
    if (!sem) return null;
    const entry = recordTrashItem(sem, {
      kind,
      title,
      subtitle,
      payload,
      userMeta: this._getUserMeta()
    });
    this._persistLocal({ kind: 'semester_meta' });
    return entry;
  }

  /**
   * @returns {Array<import('../types.js').TrashEntry & { _scope: 'semester' | 'calendar' }>}
   */
  getAllTrashItems() {
    const sem = this.getSemester();
    const cal = this.getMasterCalendar();
    const semItems = (sem?.trashBin || []).map((t) => ({
      ...t,
      _scope: /** @type {'semester'} */ ('semester')
    }));
    const calItems = (cal?.trashBin || []).map((t) => ({
      ...t,
      _scope: /** @type {'calendar'} */ ('calendar')
    }));
    return [...semItems, ...calItems].sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  }

  /**
   * @param {string} trashId
   * @returns {Promise<boolean>}
   */
  async restoreTrashItem(trashId) {
    if (!trashId) return false;
    const sem = this.getSemester();
    const cal = this.getMasterCalendar();
    let entry = (sem?.trashBin || []).find((t) => t.id === trashId);
    let scope = 'semester';
    if (!entry) {
      entry = (cal?.trashBin || []).find((t) => t.id === trashId);
      scope = 'calendar';
    }
    if (!entry) return false;

    let resolvedPayload = entry.payload;
    if (resolvedPayload === undefined) {
      const idbRec = await idbStorage.getRecord('snapshots', `trashpayload::${trashId}`);
      if (idbRec?.payload !== undefined) {
        resolvedPayload = idbRec.payload;
      } else if (this.mode === 'firebase' && this.db && this._fb?.getDoc) {
        try {
          const { doc, getDoc } = this._fb;
          const ref =
            scope === 'calendar'
              ? doc(this.db, 'masterCalendar', 'meta', 'trash', trashId)
              : doc(this.db, 'semesters', sem?.id || this.currentSemesterId, 'trash', trashId);
          const snap = await getDoc(ref);
          if (snap.exists()) resolvedPayload = snap.data()?.payload;
        } catch {
          // Ignore
        }
      }
    }
    if (resolvedPayload === undefined) return false;
    const p = resolvedPayload || {};
    const nowIso = new Date().toISOString();

    if (entry.kind === 'offering' && sem) {
      const off = (sem.offerings || []).find((o) => o.id === p.offeringId);
      if (off) await this.setOfferingArchived(off.id, false);
    } else if (entry.kind === 'lesson' && sem) {
      const off = (sem.offerings || []).find((o) => o.id === p.offeringId);
      if (off) {
        const exists = (off.lessons || []).some((l) => l.id === p.lessonId);
        const nextLessons = exists
          ? (off.lessons || []).map((l) =>
              l.id === p.lessonId ? { ...l, archived: false, updatedAt: nowIso } : l
            )
          : [...(off.lessons || []), { ...p.lessonSnapshot, archived: false, updatedAt: nowIso }];
        await this.upsertLessons(off.id, nextLessons, `↺ Gendannede lektionen "${entry.title}"`);
      }
    } else if (entry.kind === 'practice_story' && sem) {
      const off = (sem.offerings || []).find((o) => o.id === p.offeringId);
      if (off && p.story) {
        clearTombstoneForRestore(off, p.story.id);
        const cur = Array.isArray(off.practiceStories) ? [...off.practiceStories] : [];
        if (!cur.some((s) => s.id === p.story.id)) cur.push({ ...p.story, updatedAt: nowIso });
        await this.autoSaveOffering(
          off.id,
          { practiceStories: cur },
          '↺ Gendannede praksisfortælling',
          false
        );
      }
    } else if (entry.kind === 'course_todo' && sem) {
      const off = (sem.offerings || []).find((o) => o.id === p.offeringId);
      if (off && p.todo) {
        clearTombstoneForRestore(off, p.todo.id);
        off.todos = [...(off.todos || []), { ...p.todo, updatedAt: nowIso }];
        this._persistLocal({ kind: 'course', entityId: off.id });
      }
    } else if (entry.kind === 'offering_revision' && sem) {
      const off = (sem.offerings || []).find((o) => o.id === p.offeringId);
      if (off && p.revision) {
        clearTombstoneForRestore(off, p.revision.id);
        off.revisions = pruneCourseRevisions([
          { ...p.revision, updatedAt: nowIso },
          ...(off.revisions || [])
        ]);
        this._syncSingleRevisionToFirestore(sem.id, off.id, p.revision);
        this._persistLocal({ kind: 'course', entityId: off.id });
      }
    } else if (entry.kind === 'special_week' && sem && p.id) {
      clearTombstoneForRestore(sem, p.id);
      const restoredSw = { ...structuredCloneSafe(p), updatedAt: nowIso };
      sem.specialWeeks = [...(sem.specialWeeks || []).filter((s) => s.id !== restoredSw.id), restoredSw].sort(
        (a, b) => a.week - b.week || (a.startDate || '').localeCompare(b.startDate || '')
      );
      this._recalcWeekFromSpecialWeeks(sem, restoredSw.week);
      const calYears = this._syncSpecialWeekInMasterCalendar(sem, restoredSw, { overwriteExisting: false });
      if (calYears.length > 0)
        this._persistLocal({ kind: 'master_calendar', years: calYears, syncMeta: false });
      this._persistLocal({ kind: 'special_week', entityId: restoredSw.id, alsoSyncSemMeta: true });
    } else if (entry.kind === 'sub_track' && sem && p.swId && p.track) {
      clearTombstoneForRestore(sem, p.track.id);
      const sw = (sem.specialWeeks || []).find((s) => s.id === p.swId);
      if (sw) {
        const curTrks = normalizeSpecialWeekSubTracks(sw.subTracks);
        if (!curTrks.some((t) => t.id === p.track.id)) {
          sw.subTracks = [...curTrks, { ...structuredCloneSafe(p.track), updatedAt: nowIso }];
          sw.updatedAt = nowIso;
          this._recalcWeekFromSpecialWeeks(sem, sw.week);
          this._persistLocal({ kind: 'special_week', entityId: sw.id, alsoSyncSemMeta: true });
        }
      }
    } else if (entry.kind === 'checklist_item' && sem) {
      const item = (sem.checklist || []).find((c) => c.id === p.itemId);
      if (item) {
        item.archived = false;
        item.updatedAt = nowIso;
        this._persistLocal({ kind: 'checklist', entityId: item.id });
      } else if (p.snapshot) {
        const restoredChk = { ...structuredCloneSafe(p.snapshot), archived: false, updatedAt: nowIso };
        sem.checklist = [...(sem.checklist || []), restoredChk];
        this._persistLocal({ kind: 'checklist', entityId: restoredChk.id });
      }
    } else if (entry.kind === 'schedule_proposal' && sem && p.proposal) {
      clearTombstoneForRestore(sem, p.proposal.id);
      const host = this._getProposalHost(sem, p.targetKind, p.targetId);
      if (host) {
        if (!Array.isArray(host.proposals)) host.proposals = [];
        if (!host.proposals.some((pr) => pr.id === p.proposal.id)) {
          host.proposals.push({ ...structuredCloneSafe(p.proposal), updatedAt: nowIso });
          host.updatedAt = nowIso;
        }
      }
    } else if (entry.kind === 'week_override' && sem && p.weekNum) {
      await this.saveWeekOverrideSchedule(p.weekNum, structuredCloneSafe(p.overrideSchedule || []), true);
    } else if (entry.kind === 'short_course' && p.yearId && p.course) {
      await this.ensureShortCourseYearLoaded(p.yearId);
      const yrDoc = this.getShortCourseYear(p.yearId);
      if (yrDoc) {
        clearTombstoneForRestore(yrDoc, p.course.id);
        yrDoc.courses = [
          ...(yrDoc.courses || []).filter((c) => c.id !== p.course.id),
          { ...structuredCloneSafe(p.course), updatedAt: nowIso }
        ].sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
        this._persistShortCourseYear(p.yearId, p.course.id);
      }
    } else if (entry.kind === 'schedule_blocks' && sem && Array.isArray(p.previousSchedule)) {
      if (p.scopeKind === 'short_course_track' && p.courseId && p.trackId) {
        await this.updateShortCourseSubTrack(
          p.courseId,
          p.trackId,
          { schedule: structuredCloneSafe(p.previousSchedule) },
          true
        );
      } else if (p.scopeKind === 'short_course' && p.courseId) {
        await this.updateShortCourse(p.courseId, { schedule: structuredCloneSafe(p.previousSchedule) }, true);
      } else if (p.scopeKind === 'short_week_named_frame' && p.yearId && p.weekKey && p.frame) {
        clearTombstoneForRestore(this.getShortCourseYear(p.yearId), p.frame.id);
        await this.saveShortCourseWeekNamedFrame(
          p.yearId,
          p.weekKey,
          {
            frameId: p.frame.id,
            name: p.frame.name,
            icon: p.frame.icon || '🏡',
            defaultForAll: p.frame.defaultForAll !== false,
            schedule: structuredCloneSafe(p.previousSchedule)
          },
          true
        );
      } else if (p.scopeKind === 'short_week_frame' && p.yearId && p.weekKey) {
        await this.saveShortCourseSharedWeekFrame(
          p.yearId,
          p.weekKey,
          { schedule: structuredCloneSafe(p.previousSchedule) },
          true
        );
      } else if (p.scopeKind === 'special_track' && p.swId && p.trackId) {
        await this.updateSpecialWeekSubTrack(
          p.swId,
          p.trackId,
          { schedule: structuredCloneSafe(p.previousSchedule) },
          true
        );
      } else if (p.scopeKind === 'special' && p.swId) {
        await this.updateSpecialWeek(p.swId, { schedule: structuredCloneSafe(p.previousSchedule) }, true);
      } else if (p.scopeKind === 'week' && p.weekNum) {
        await this.saveWeekOverrideSchedule(p.weekNum, structuredCloneSafe(p.previousSchedule), true);
      } else if (p.scopeKind === 'template' && p.tplId) {
        await this.saveScheduleTemplate(p.tplId, structuredCloneSafe(p.previousSchedule));
      }
    } else if (entry.kind === 'period' && sem && p.id) {
      clearTombstoneForRestore(sem, p.id);
      if (!(sem.periods || []).some((x) => x.id === p.id)) {
        sem.periods = [...(sem.periods || []), { ...structuredCloneSafe(p), updatedAt: nowIso }];
      }
    } else if (entry.kind === 'flyttedag' && sem && p.id) {
      clearTombstoneForRestore(sem, p.id);
      if (!(sem.flyttedage || []).some((x) => x.id === p.id)) {
        sem.flyttedage = [...(sem.flyttedage || []), { ...structuredCloneSafe(p), updatedAt: nowIso }];
        const wFrom = (sem.weeks || []).find((w) => w.week === Number(p.fromWeek));
        if (wFrom) wFrom.flyttedag = true;
      }
    } else if (entry.kind === 'cross_theme' && sem && p.id) {
      clearTombstoneForRestore(sem, p.id);
      if (!(sem.crossThemes || []).some((x) => x.id === p.id)) {
        sem.crossThemes = [...(sem.crossThemes || []), { ...structuredCloneSafe(p), updatedAt: nowIso }].sort(
          (a, b) => a.week - b.week
        );
      }
    } else if (entry.kind === 'holiday' && sem && p.date) {
      if (!(sem.holidays || []).some((h) => h.date === p.date)) {
        sem.holidays = [...(sem.holidays || []), structuredCloneSafe(p)].sort((a, b) =>
          a.date.localeCompare(b.date)
        );
        sem.holidaysUpdatedAt = nowIso;
        this._recalcAllNormalWeeksStats(sem);
      }
    } else if (entry.kind === 'calendar_event' && cal && Array.isArray(p.entries)) {
      if (!cal.days) cal.days = {};
      const touchedYears = new Set();
      for (const { iso, data } of p.entries) {
        if (!iso || !data) continue;
        if (!cal.days[iso]) cal.days[iso] = {};
        cal.days[iso][p.track || 'vih'] = {
          ...structuredCloneSafe(data),
          _cleared: false,
          updatedAt: nowIso
        };
        touchedYears.add(String(iso).slice(0, 4));
      }
      this._persistLocal({ kind: 'master_calendar', years: [...touchedYears], syncMeta: true });
    } else if (entry.kind === 'calendar_proposal' && cal && p.id) {
      clearTombstoneForRestore(cal, p.id);
      if (!(cal.proposals || []).some((pr) => pr.id === p.id)) {
        cal.proposals = [{ ...structuredCloneSafe(p), updatedAt: nowIso }, ...(cal.proposals || [])];
      }
    } else if (entry.kind === 'annual_course' && p.yearId && p.course) {
      const { plan, target } = this._getAnnualCoursesContainer(p.yearId, p.proposalId || null);
      if (plan && target) {
        clearTombstoneForRestore(plan, p.course.id);
        if (!(target.courses || []).some((c) => c.id === p.course.id)) {
          target.courses = [
            ...(target.courses || []),
            { ...structuredCloneSafe(p.course), updatedAt: nowIso }
          ];
          plan.updatedAt = nowIso;
          this._persistLocal({ kind: 'annual_plans', entityId: p.yearId });
        }
      }
    } else if (entry.kind === 'annual_proposal' && p.yearId && p.proposal) {
      const plan = this.getAnnualPlansMap()[p.yearId];
      if (plan) {
        clearTombstoneForRestore(plan, p.proposal.id);
        if (!(plan.proposals || []).some((pr) => pr.id === p.proposal.id)) {
          plan.proposals = [
            ...(plan.proposals || []),
            { ...structuredCloneSafe(p.proposal), updatedAt: nowIso }
          ];
          plan.updatedAt = nowIso;
          this._persistLocal({ kind: 'annual_plans', entityId: p.yearId });
        }
      }
    }

    idbStorage.deleteRecord('snapshots', `trashpayload::${trashId}`).catch(() => {});
    if (this.mode === 'firebase' && this.db && this._fb?.deleteDoc) {
      const { doc, deleteDoc } = this._fb;
      const tRef =
        scope === 'calendar'
          ? doc(this.db, 'masterCalendar', 'meta', 'trash', trashId)
          : doc(this.db, 'semesters', sem?.id || this.currentSemesterId, 'trash', trashId);
      deleteDoc(tRef).catch(() => {});
    }

    if (scope === 'semester' && sem) {
      stampTombstone(sem, trashId, nowIso);
      sem.trashBin = (sem.trashBin || []).filter((t) => t.id !== trashId);
      this._persistLocal({ kind: 'semester_meta' });
    } else if (cal) {
      stampTombstone(cal, trashId, nowIso);
      cal.trashBin = (cal.trashBin || []).filter((t) => t.id !== trashId);
      this._persistLocal({ kind: 'master_calendar', years: [], syncMeta: true });
    }

    this._markSaved();
    this._notify('local');
    return true;
  }

  async listDeletedSemesterBackups() {
    try {
      const allRecs = await idbStorage.getAllRecords('snapshots');
      return (allRecs || [])
        .filter(
          (r) =>
            r && (r.kind === 'safety_semester_backup' || r.kind === 'safety_shortyear_backup') && r.frozenData
        )
        .sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
    } catch {
      return [];
    }
  }

  async restoreDeletedSemesterBackup(backupId) {
    const rec = await idbStorage.getRecord('snapshots', backupId);
    if (!rec || !rec.frozenData) return false;
    if (rec.kind === 'safety_shortyear_backup' && rec.shortYearId) {
      const yId = rec.shortYearId;
      const restoredYr = structuredCloneSafe(rec.frozenData);
      restoredYr._isStub = false;
      delete restoredYr._deleted;
      if (!this._deletedShortYearIds) this._deletedShortYearIds = new Set();
      this._deletedShortYearIds.delete(yId);
      const map = this.getShortCourseYearsMap();
      map[yId] = restoredYr;
      this._shortCourseCatalog[yId] = buildShortCourseCatalogEntry(restoredYr);
      await idbStorage.putRecord('shortCourseYears', restoredYr);
      await idbStorage.deleteRecord('snapshots', backupId);
      this._persistGlobalsToIdb(true);
      this._persistShortCourseYear(yId, null, null, true);
      await this.setCurrentShortYear(yId);
      return true;
    }
    if (!rec.semId) return false;
    const restoredSem = structuredCloneSafe(rec.frozenData);
    restoredSem._isStub = false;
    healSemesterIntegrity(restoredSem);
    this.state.semesters[rec.semId] = restoredSem;
    this._semesterCatalog[rec.semId] = buildSemesterCatalogEntry(restoredSem);
    await idbStorage.putRecord('semesters', restoredSem);
    await idbStorage.deleteRecord('snapshots', backupId);
    this._persistGlobalsToIdb(true);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      await this._saveWholeSemesterToFirestore(restoredSem);
    }
    await this.setCurrentSemester(rec.semId);
    return true;
  }

  // ============================================================================
  // 📱 OFFENTLIG ELEV-DELING (QR-KODE & DIREKTE LINK UDEN LOGIN)
  // ============================================================================
  async _publishOrUnpublishPublicShareDoc(shareId, enabled, docPayload) {
    if (!shareId) return;
    if (enabled && docPayload) {
      await idbStorage.putRecord('publicShares', docPayload);
      idbStorage.broadcastChange({ scope: 'public_share', shareId });
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && this._fb?.setDoc) {
        const { doc, setDoc } = this._fb;
        await setDoc(doc(this.db, 'publicShares', shareId), structuredCloneSafe(docPayload)).catch((err) => {
          console.warn('Kunne ikke synkronisere elev-deling til Firestore:', err);
        });
      }
    } else {
      await idbStorage.deleteRecord('publicShares', shareId);
      idbStorage.broadcastChange({ scope: 'public_share', shareId });
      if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && this._fb?.deleteDoc) {
        const { doc, deleteDoc } = this._fb;
        await deleteDoc(doc(this.db, 'publicShares', shareId)).catch(() => {});
      }
    }
  }

  _syncPublicShareForSpecialWeekObj(sem, sw) {
    if (!sem || !sw) return;
    const teachers = this.state?.teachers || [];
    const settings = this.getSettings();
    if (sw.studentShare?.shareId) {
      const sCfg = normalizeSpecialWeekShareConfig(sw.studentShare);
      if (!sCfg.enabled) {
        this._publishOrUnpublishPublicShareDoc(sCfg.shareId, false, null);
      } else {
        const pubDoc = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, { audience: 'student' });
        if (pubDoc) this._publishOrUnpublishPublicShareDoc(sCfg.shareId, true, pubDoc);
      }
    }
    if (sw.staffShare?.shareId) {
      const tCfg = normalizeSpecialWeekShareConfig(sw.staffShare);
      if (!tCfg.enabled) {
        this._publishOrUnpublishPublicShareDoc(tCfg.shareId, false, null);
      } else {
        const staffDoc = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, { audience: 'staff' });
        if (staffDoc) this._publishOrUnpublishPublicShareDoc(tCfg.shareId, true, staffDoc);
      }
    }
  }

  _syncPublicShareForOfferingObj(sem, offering) {
    if (!sem || !offering || !offering.studentShare?.shareId) return;
    const cfg = normalizeCourseShareConfig(offering.studentShare);
    if (!cfg.enabled || offering.archived) {
      this._publishOrUnpublishPublicShareDoc(cfg.shareId, false, null);
      return;
    }
    const pubDoc = buildPublicCourseShareDoc(sem, offering, this.state?.teachers || [], this.getSettings());
    if (pubDoc) {
      this._publishOrUnpublishPublicShareDoc(cfg.shareId, true, pubDoc);
    }
  }

  /**
   * Gemmer og publicerer elev-delingsindstillinger for en Rejseuge / Temauge / Særlig dag.
   */
  async saveSpecialWeekStudentShareConfig(swId, configPatch = {}, { regenerateToken = false } = {}) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;

    const prevCfg = normalizeSpecialWeekShareConfig(sw.studentShare);
    const oldShareId = prevCfg.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;

    const nextCfg = normalizeSpecialWeekShareConfig({
      ...prevCfg,
      ...configPatch,
      shareId: nextShareId,
      updatedAt: new Date().toISOString()
    });

    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }

    await this.updateSpecialWeek(swId, { studentShare: nextCfg }, false);
    return nextCfg;
  }

  /**
   * Gemmer og publicerer separat login-fri Lærer-QR (`staffShare`) for en Rejseuge / Temauge / Særlig dag.
   */
  async saveSpecialWeekStaffShareConfig(swId, configPatch = {}, { regenerateToken = false } = {}) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;

    const defaultBase = sw.staffShare || {
      showDescriptions: true,
      showTeachers: true,
      showWeekLinks: true,
      showScheduleNotes: true,
      showPauses: true
    };
    const prevCfg = normalizeSpecialWeekShareConfig(defaultBase);
    const oldShareId = prevCfg.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;

    const nextCfg = normalizeSpecialWeekShareConfig({
      ...prevCfg,
      ...configPatch,
      shareId: nextShareId,
      updatedAt: new Date().toISOString()
    });

    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }

    await this.updateSpecialWeek(swId, { staffShare: nextCfg }, false);
    return nextCfg;
  }

  /**
   * Gemmer og publicerer elev-delingsindstillinger for et fags Lektionsplan.
   */
  async saveCourseStudentShareConfig(offeringId, configPatch = {}, { regenerateToken = false } = {}) {
    const sem = this.getSemester();
    const offering = (sem?.offerings || []).find((o) => o.id === offeringId);
    if (!sem || !offering) return null;

    const prevCfg = normalizeCourseShareConfig(offering.studentShare);
    const oldShareId = prevCfg.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;

    const nextCfg = normalizeCourseShareConfig({
      ...prevCfg,
      ...configPatch,
      shareId: nextShareId,
      updatedAt: new Date().toISOString()
    });

    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }

    await this.autoSaveOffering(offeringId, { studentShare: nextCfg }, 'Opdaterede elev-deling', false);
    return nextCfg;
  }

  /**
   * Henter og live-abonnerer på et enkelt offentligt elev-dokument (`/publicShares/{shareId}`)
   * HELT UDEN LOGIN og uden at indlæse eller blotlægge lærer-appens øvrige data!
   *
   * @param {string} shareId
   * @param {(docData: import('../types.js').PublicShareDoc | null, status: 'loading' | 'ready' | 'not_found' | 'error') => void} onUpdate
   * @returns {Promise<() => void>}
   */
  async subscribeToPublicShareDoc(shareId, onUpdate) {
    if (!shareId) {
      onUpdate(null, 'not_found');
      return () => {};
    }

    if (this.mode === 'firebase') {
      try {
        const { initializeApp, getApps } = await import('firebase/app');
        const fbStore = await import('firebase/firestore');
        const { getFirestore, doc, onSnapshot } = fbStore;
        const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
        const db = this.db || getFirestore(app);
        const ref = doc(db, 'publicShares', shareId);

        // Tjek evt. lokal cache som lynhurtig fallback mens skyen svarer
        const localCached = await idbStorage.getRecord('publicShares', shareId);
        if (localCached) {
          onUpdate(localCached, 'ready');
        }

        const unsub = onSnapshot(
          ref,
          (snap) => {
            if (snap.exists()) {
              const data = /** @type {import('../types.js').PublicShareDoc} */ (snap.data());
              idbStorage.putRecord('publicShares', data).catch(() => {});
              onUpdate(data, 'ready');
            } else {
              onUpdate(null, 'not_found');
            }
          },
          (err) => {
            console.warn('Fejl ved læsning af offentligt elev-link:', err);
            if (!localCached) onUpdate(null, 'error');
          }
        );
        return () => {
          try {
            unsub();
          } catch {}
        };
      } catch (err) {
        console.warn('Kunne ikke starte Firebase til elev-link:', err);
        onUpdate(null, 'error');
        return () => {};
      }
    }

    // Lokal tilstand: Læs fra IndexedDB `publicShares` (eller genopbyg fra gemte lokale semestre på samme browser)
    const loadFromLocalIdb = async () => {
      const direct = await idbStorage.getRecord('publicShares', shareId);
      if (direct) return direct;

      // Fallback: hvis læreren tester i lokal tilstand og IndexedDB blev opgraderet
      const globals = await idbStorage.getRecord('globals', 'app_globals');
      const allSems = await idbStorage.getAllRecords('semesters');
      const teachers = globals?.teachers || [];
      const settings = globals?.settings || {};
      for (const sem of allSems || []) {
        for (const sw of sem.specialWeeks || []) {
          if (sw?.studentShare?.enabled && sw?.studentShare?.shareId === shareId) {
            const built = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, {
              audience: 'student'
            });
            if (built) await idbStorage.putRecord('publicShares', built);
            return built;
          }
          if (sw?.staffShare?.enabled && sw?.staffShare?.shareId === shareId) {
            const builtStaff = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, {
              audience: 'staff'
            });
            if (builtStaff) await idbStorage.putRecord('publicShares', builtStaff);
            return builtStaff;
          }
        }
        for (const off of sem.offerings || []) {
          if (!off.archived && off?.studentShare?.enabled && off?.studentShare?.shareId === shareId) {
            const built = buildPublicCourseShareDoc(sem, off, teachers, settings);
            if (built) await idbStorage.putRecord('publicShares', built);
            return built;
          }
        }
      }
      const allShortYrs = await idbStorage.getAllRecords('shortCourseYears');
      for (const yrDoc of allShortYrs || []) {
        for (const sc of yrDoc.courses || []) {
          const shares = normalizeShortCourseSharesMap(sc.shares);
          for (const pKey of /** @type {const} */ (['schedule', 'lessons', 'ministry'])) {
            if (shares[pKey]?.enabled && shares[pKey]?.shareId === shareId) {
              const built = buildPublicShortCourseShareDoc(yrDoc, sc, pKey, teachers, settings);
              if (built) await idbStorage.putRecord('publicShares', built);
              return built;
            }
          }
        }
      }
      return null;
    };

    const initialDoc = await loadFromLocalIdb();
    onUpdate(initialDoc, initialDoc ? 'ready' : 'not_found');

    let active = true;
    let bc = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('vih_indholdsplan_channel_v1');
        bc.onmessage = async (ev) => {
          if (!active) return;
          if (ev.data?.scope === 'public_share' && ev.data?.shareId === shareId) {
            const fresh = await loadFromLocalIdb();
            onUpdate(fresh, fresh ? 'ready' : 'not_found');
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      active = false;
      if (bc) {
        try {
          bc.close();
        } catch {}
      }
    };
  }

  _firestoreSafeShortYearKey(yearId) {
    return String(yearId || '2026_2027').replace(/\//g, '_');
  }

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
  }

  getShortCourseYearIdsSorted() {
    return Object.keys(this.getShortCourseYearsMap()).sort();
  }

  getShortCourseYear(yearId = this.currentShortYearId) {
    const map = this.getShortCourseYearsMap();
    if (map[yearId]) return map[yearId];
    const first = Object.keys(map).sort()[0] || '2026/2027';
    this.currentShortYearId = first;
    return map[first];
  }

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
  }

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
    if (
      activeTeacherAliasMap.size > 0 &&
      canonicalizeShortCourseYearTeacherRefs(loaded, activeTeacherAliasMap) > 0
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
  }

  async setCurrentShortYear(yearId) {
    this.currentShortYearId = yearId;
    idbStorage.savePrefs({ currentShortYearId: yearId });
    await this.ensureShortCourseYearLoaded(yearId);
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready' && !this.isCalendarOnlyUser()) {
      this._attachShortCourseYearFirestoreListeners(yearId);
    }
    this._notify('local');
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /**
   * @param {string} courseId
   * @param {{ name?: string, icon?: string, color?: string, leaders?: string[] }} [opts]
   */
  async addShortCourseSubTrack(courseId, { name = '', icon = '🎯', color = '#0284c7', leaders = [] } = {}) {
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
      icon: String(icon || '🎯').trim() || '🎯',
      color: String(color || '#0284c7'),
      leaders: Array.isArray(leaders) ? [...leaders] : [],
      schedule: [],
      excludedCommonIds: [],
      updatedAt: nowIso
    };
    await this.updateShortCourse(courseId, { subTracks: [...curTracks, created] }, false);
    return created;
  }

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
  }

  async deleteShortCourseSubTrack(courseId, trackId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc) return null;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    stampTombstone(yrDoc, trackId);
    await this.updateShortCourse(courseId, { subTracks: curTracks.filter((t) => t.id !== trackId) }, false);
    return null;
  }

  async excludeCommonBlockOnShortCourseTrack(courseId, trackId, commonBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    await this.updateShortCourseSubTrack(courseId, trackId, { excludedCommonIds: nextEx }, false);
  }

  async restoreCommonBlockOnShortCourseTrack(courseId, trackId, commonBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!yrDoc || !sc || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sc.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = tr.excludedCommonIds.filter((id) => id !== String(commonBlockId));
    await this.updateShortCourseSubTrack(courseId, trackId, { excludedCommonIds: nextEx }, false);
  }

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
  }

  async excludeSharedWeekBlockOnShortCourse(courseId, sharedBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!sc || !sharedBlockId) return;
    const nextEx = [...new Set([...(sc.excludedSharedWeekIds || []), String(sharedBlockId)])];
    await this.updateShortCourse(courseId, { excludedSharedWeekIds: nextEx }, false);
  }

  async restoreSharedWeekBlockOnShortCourse(courseId, sharedBlockId) {
    const yrDoc = this.getShortCourseYear();
    const sc = (yrDoc?.courses || []).find((c) => c.id === courseId);
    if (!sc || !sharedBlockId) return;
    const nextEx = (sc.excludedSharedWeekIds || []).filter((id) => id !== String(sharedBlockId));
    await this.updateShortCourse(courseId, { excludedSharedWeekIds: nextEx }, false);
  }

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
  }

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
  }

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
