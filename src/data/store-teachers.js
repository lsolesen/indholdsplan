/**
 * Skolens lærerkartotek, profil-/e-mailopgradering på tværs af planer, roller og kursusspecifik ansættelse.
 */
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { buildCombinedShortCourseTeachers } from '../domain/short-courses-engine.js';
import {
  buildSingleTeacherUpgradeMap,
  canonicalizeSemesterTeacherRefs,
  canonicalizeShortCourseYearTeacherRefs,
  dedupeTeachersAndBuildAliasMap,
  sanitizeCanonicalTeacherTokens
} from '../domain/teacher-dedup.js';
import { archiveService } from './archive-service.js';
import { idbStorage } from './idb-storage.js';
import { activeTeacherAliasMap } from './store-shared-helpers.js';

/** @type {any} */
export const teachersStoreSlice = {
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
  },

  _sanitizeShortCourseTeachers(rawList, yrDoc = null, { allowPlainInitials = false } = {}) {
    const pool = buildCombinedShortCourseTeachers(this.state?.teachers || [], yrDoc);
    return sanitizeCanonicalTeacherTokens(rawList, pool, { allowPlainInitials });
  },

  _sanitizeTeacherEmails(rawList, { allowPlainInitials = false } = {}) {
    return sanitizeCanonicalTeacherTokens(rawList, this.state?.teachers || [], { allowPlainInitials });
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async updateTeacherEmployment(email, employment) {
    const t = this.state.teachers.find((x) => x.id === email);
    if (!t) return;
    t.employment = employment;
    t.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'teacher', entityId: email });
    this._markSaved();
    this._notify();
  },

  async updateTeacherRole(email, role) {
    const t = this.state.teachers.find((x) => x.id === email);
    if (!t) return;
    t.role = ['admin', 'teacher', 'calendar_vies', 'calendar_kursus'].includes(role) ? role : 'teacher';
    t.updatedAt = new Date().toISOString();
    if (this.currentUser?.id === email) this.currentUser = t;
    this._persistLocal({ kind: 'teacher', entityId: email });
    this._markSaved();
    this._notify();
  },

  async saveTeacherMasterProfile(
    oldId,
    { name = '', initials = '', email = '', employment = '', role = '' } = {},
    { allowMerge = false } = {}
  ) {
    if (!this.isAdmin() || !oldId) return { ok: false, id: '', merged: false };
    const cleanOld = String(oldId).trim().toLowerCase();
    const source = (this.state.teachers || []).find((t) => String(t.id).toLowerCase() === cleanOld);
    if (!source) throw new Error('Underviseren blev ikke fundet.');

    const cleanName = String(name || '').trim();
    const cleanInits = String(initials || '')
      .trim()
      .toUpperCase();
    if (!cleanName) throw new Error('Angiv underviserens fulde navn.');
    if (!cleanInits) throw new Error('Angiv initialer (fx LO).');

    const rawEmail = String(email || '')
      .trim()
      .toLowerCase();
    const oldHasRealEmail = cleanOld.includes('@') && !cleanOld.startsWith('hist:');
    const wantsEmailChange = Boolean(rawEmail && rawEmail !== cleanOld);

    if (oldHasRealEmail && !rawEmail) {
      throw new Error('E-mailadressen kan ikke fjernes, når den først er sat.');
    }
    if (wantsEmailChange && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      throw new Error('Angiv en gyldig e-mailadresse (fx navn@vih.dk).');
    }

    let targetId = source.id;
    let merged = false;
    if (wantsEmailChange) {
      const existingTarget = (this.state.teachers || []).find(
        (t) => t !== source && String(t.id).toLowerCase() === rawEmail
      );
      if (existingTarget && !allowMerge) {
        const err = /** @type {any} */ (
          new Error('E-mailen ' + rawEmail + ' tilhører allerede ' + existingTarget.name + '.')
        );
        err.code = 'EMAIL_EXISTS';
        err.existingName = existingTarget.name;
        throw err;
      }
      merged = Boolean(existingTarget);
      await this.updateTeacherEmail(source.id, rawEmail, { allowMerge });
      targetId = rawEmail;
    }

    const target = (this.state.teachers || []).find(
      (t) => String(t.id).toLowerCase() === String(targetId).toLowerCase()
    );
    if (target) {
      if (!merged) {
        target.name = cleanName;
        target.initials = cleanInits;
      } else {
        if (!target.name && cleanName) target.name = cleanName;
        if (!target.initials && cleanInits) target.initials = cleanInits;
      }
      if (employment === 'fast' || employment === 'timelaerer') {
        target.employment = employment;
      }
      if (['admin', 'teacher', 'calendar_vies', 'calendar_kursus'].includes(role)) {
        target.role = role;
      }
      target.updatedAt = new Date().toISOString();
      if (this.currentUser && String(this.currentUser.id).toLowerCase() === String(target.id).toLowerCase()) {
        this.currentUser = target;
      }
      if (String(target.id).includes('@') && !String(target.id).startsWith('hist:')) {
        await this._cascadeTeacherRemapAcrossAllPlans(target, [], null);
      } else {
        this._persistGlobalsToIdb(true);
      }
      this._markSaved();
      this._notify('local');
    }

    return { ok: true, id: targetId, merged };
  },

  async setSemesterTeacherEmploymentOverride(teacherId, overrideValue) {
    if (!this.isAdmin() || !teacherId) return false;
    const sem = this.getSemester();
    if (!sem) return false;
    const key = String(teacherId).trim();
    if (!key) return false;

    const prevMap =
      typeof sem.teacherEmploymentOverrides === 'object' && sem.teacherEmploymentOverrides
        ? sem.teacherEmploymentOverrides
        : {};
    /** @type {Record<string, string>} */
    const nextMap = {};
    for (const [k, v] of Object.entries(prevMap)) {
      if (k.toLowerCase() !== key.toLowerCase() && (v === 'fast' || v === 'timelaerer')) {
        nextMap[k] = v;
      }
    }
    if (overrideValue === 'fast' || overrideValue === 'timelaerer') {
      nextMap[key] = overrideValue;
    }
    sem.teacherEmploymentOverrides = nextMap;
    sem.teacherEmploymentOverridesUpdatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify('local');
    return true;
  }
};
