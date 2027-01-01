/**
 * Lokal IndexedDB-opstart, offline-kø, sync-listeners og doven indlæsning af semestre udskilt fra store.js.
 */
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { buildSemesterCatalogEntry, buildStubFromCatalogEntry } from '../domain/revision-utils.js';
import { healSemesterIntegrity, healShortCourseYearIntegrity } from '../domain/semester-integrity.js';
import { canonicalizeSemesterTeacherRefs } from '../domain/teacher-dedup.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { createInitialAnnualPlans } from './seed-aarsplan.js';
import { createInitialShortCourseYears } from './seed-short-courses.js';
import { loadSeedsLazy, migrateAndNormalizeState, SCHEMA_VERSION } from './store-migration.js';
import {
  activeTeacherAliasMap,
  buildShortCourseCatalogEntry,
  buildShortCourseStubFromCatalogEntry,
  LEGACY_KEYS,
  STORAGE_KEY
} from './store-shared-helpers.js';
import {
  mergeAnnualPlansGranular,
  mergeCourseGranular,
  mergeMasterCalendarsGranular,
  mergeSemesterMetaGranular,
  mergeShortCourseYearGranular,
  syncEngine
} from './sync-engine.js';

/** @type {any} */
export const localPersistenceStoreSlice = {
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
  },

  _enqueueFirestoreWrite(docKey, asyncTaskFn) {
    const prev = this._txQueues.get(docKey) || Promise.resolve();
    const next = prev
      .then(() => asyncTaskFn())
      .catch((err) => {
        console.error(`Firestore transaktionsfejl på ${docKey}:`, err);
      });
    this._txQueues.set(docKey, next);
    return next;
  },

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
  },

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
  },

  async _initLocal({ autoSeedIfEmpty = false } = {}) {
    await idbStorage.open();
    if (idbStorage.openFailed) {
      idbStorage._seedFallbackMode = true;
      this.storageOpenFailed = true;
      this.needsInitialSetup = false;
      this.state = null;
      this.authStatus = 'ready';
      return;
    }
    const prefs = idbStorage.loadPrefs();
    const globalsRec = await idbStorage.getRecord('globals', 'app_globals');

    if (!globalsRec) {
      if (idbStorage._circuitOpen) {
        idbStorage._seedFallbackMode = true;
      }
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

      if (!legacyRaw && !autoSeedIfEmpty) {
        this.needsInitialSetup = true;
        this.storageOpenFailed = false;
        this.state = null;
        this.authStatus = 'ready';
        return;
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
  },

  async initializeWithSeedData() {
    this.storageOpenFailed = false;
    this.needsInitialSetup = false;
    await this._initLocal({ autoSeedIfEmpty: true });
    if (this.mode === 'firebase' && this.db && this.authStatus === 'ready') {
      const sem = this.getSemester();
      if (sem && !sem._isStub) await this._saveWholeSemesterToFirestore?.(sem);
      await this._syncSettingsToFirestore?.();
      await this._syncTeachersToFirestore?.();
      await this._syncMasterCalendarToFirestore?.();
      await this._syncAnnualPlansToFirestore?.();
    }
    this._setupSyncListeners();
    this._indexAllStoredSemestersInBackground();
    this._notifyImmediate('local');
  },

  async importInitialBackupJson(rawJsonText) {
    this.storageOpenFailed = false;
    this.needsInitialSetup = false;
    this._semesterCatalog = this._semesterCatalog || {};
    this._shortCourseCatalog = this._shortCourseCatalog || {};
    this.state = this.state || { semesters: {}, teachers: [], settings: {}, shortCourseYears: {} };
    await this.importFullBackupJson(rawJsonText);
    this._setupSyncListeners();
    this._indexAllStoredSemestersInBackground();
    this._notifyImmediate('local');
  },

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
  },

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
  },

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
  },

  _mergeFullSemesters(remoteSem, localSem) {
    const mergedMeta = mergeSemesterMetaGranular(remoteSem, localSem);
    const rOffMap = new Map((remoteSem.offerings || []).map((o) => [o.id, o]));
    const lOffMap = new Map((localSem.offerings || []).map((o) => [o.id, o]));
    const allIds = new Set([...rOffMap.keys(), ...lOffMap.keys()]);
    mergedMeta.offerings = [...allIds].map((id) => mergeCourseGranular(rOffMap.get(id), lOffMap.get(id)));
    mergedMeta._isStub = false;
    return mergedMeta;
  }
};
