/**
 * Godkendte snapshots (lange & korte kurser), kloning, enkelt-semester & fuld JSON-import/eksport og nulstilling.
 */
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { buildSemesterCatalogEntry, buildStubFromCatalogEntry } from '../domain/revision-utils.js';
import {
  buildSingleSemesterExportPackage,
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport
} from '../domain/semester-importer.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { loadSeedsLazy, migrateAndNormalizeState, SCHEMA_VERSION } from './store-migration.js';
import { buildShortCourseCatalogEntry, LEGACY_KEYS, STORAGE_KEY } from './store-shared-helpers.js';

/** @type {any} */
export const backupsAndSnapshotsStoreSlice = {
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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  // ============================================================================
  // ISOLERET ENKELT-SEMESTER IMPORT & EKSPORT (RØRER INTET ANDET I SYSTEMET!)
  // ============================================================================
  parseSingleSemesterCandidates(rawText) {
    return extractCandidateSemestersFromJson(rawText);
  },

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
  },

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
  },

  async exportSingleSemesterJson(semId = this.currentSemesterId) {
    const fullSem = await this.ensureSemesterLoaded(semId);
    if (!fullSem || fullSem._isStub) {
      throw new Error(`Kunne ikke indlæse semesteret ${semId} til eksport.`);
    }
    const pkg = buildSingleSemesterExportPackage(fullSem, this.state.teachers || [], SCHEMA_VERSION);
    return JSON.stringify(pkg, null, 2);
  },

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
  },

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
  },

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
  },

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
};
