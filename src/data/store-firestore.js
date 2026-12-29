/**
 * Firebase Auth, realtids-listeners & granulær Firestore-synkronisering udskilt fra store.js.
 */
import { structuredCloneSafe } from '../domain/clone-utils.js';
import {
  buildSemesterCatalogEntry,
  buildStubFromCatalogEntry,
  pruneCourseRevisions
} from '../domain/revision-utils.js';
import { stripTrashPayloadsForDoc } from '../domain/trash-bin.js';
import { firebaseConfig } from '../firebase-config.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { APP_CLIENT_VERSION, presenceService } from './presence-service.js';
import { SCHEMA_VERSION } from './store-migration.js';
import {
  assembleMasterCalendarFromShards,
  mergeAnnualPlansGranular,
  mergeArrayByIdWithTombstones,
  mergeCalendarYearDaysGranular,
  mergeCourseGranular,
  mergeMasterCalendarMetaGranular,
  mergeMasterCalendarsGranular,
  mergeSemesterMetaGranular,
  mergeSpecialWeekGranular,
  splitMasterCalendarByYear
} from './sync-engine.js';

/** @type {any} */
export const firestoreStoreSlice = {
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
  },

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
  },

  async signOutUser() {
    presenceService.clearMyPresence();
    if (this.mode !== 'firebase' || !this.auth || !this._fb?.signOut) return;
    this._detachAllFirestoreListeners();
    await this._fb.signOut(this.auth);
    this.authStatus = 'signed_out';
    this._notify('local');
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async _syncSingleRevisionToFirestore(semId, offeringId, revObj) {
    if (this.mode !== 'firebase' || !this.db || !revObj?.id) return;
    try {
      const { doc, setDoc } = this._fb;
      const revRef = doc(this.db, 'semesters', semId, 'offerings', offeringId, 'revisions', revObj.id);
      await setDoc(revRef, revObj);
    } catch (err) {
      console.warn('Kunne ikke gemme revision i Firestore:', err);
    }
  },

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
  },

  async _deleteSpecialWeekFromFirestore(semId, swId) {
    if (this.mode !== 'firebase' || !this.db || !swId) return;
    return this._enqueueFirestoreWrite(`sw::${semId}::${swId}`, async () => {
      const { doc, deleteDoc } = this._fb;
      await deleteDoc(doc(this.db, 'semesters', semId, 'specialWeeks', swId)).catch(() => {});
    });
  },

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
  },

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
  },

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
          if (existingRemote.teacherEmploymentOverrides !== undefined) {
            finalMeta.teacherEmploymentOverrides = existingRemote.teacherEmploymentOverrides;
            finalMeta.teacherEmploymentOverridesUpdatedAt =
              existingRemote.teacherEmploymentOverridesUpdatedAt;
          }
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
  },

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
  },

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
  },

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
  },

  async _syncSettingsToFirestore() {
    if (this.mode !== 'firebase' || !this.db || !this.state.settings || !this.isAdmin()) return;
    const { doc, setDoc } = this._fb;
    await setDoc(doc(this.db, 'appConfig', 'settings'), this.state.settings).catch(console.error);
  },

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
};
