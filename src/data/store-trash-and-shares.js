/**
 * Universel Papirkurv, gendannelse, sikkerhedsbackups samt offentlige Elev-/Lærer-QR-delinger.
 */
import { getCalendarTrackItems, setCalendarTrackItemsOnDay } from '../domain/calendar-day-items.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { normalizeFagcafeShareConfig } from '../domain/fagcafe-engine.js';
import { buildSemesterCatalogEntry, pruneCourseRevisions, stampTombstone } from '../domain/revision-utils.js';
import { healSemesterIntegrity } from '../domain/semester-integrity.js';
import { normalizeSpecialWeekSubTracks } from '../domain/special-week-tracks.js';
import {
  buildPublicCourseShareDoc,
  buildPublicFagcafeShareDoc,
  buildPublicSpecialWeekShareDoc,
  generateRandomShareId,
  normalizeCourseShareConfig,
  normalizeSpecialWeekShareConfig
} from '../domain/student-share.js';
import { clearTombstoneForRestore, recordTrashItem } from '../domain/trash-bin.js';
import { idbStorage } from './idb-storage.js';
import { subscribeToPublicShareDoc as subscribePublicShareStandalone } from './public-share-client.js';
import { buildShortCourseCatalogEntry } from './store-shared-helpers.js';

/** @type {any} */
export const trashAndSharesStoreSlice = {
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
  },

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
  },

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
    } else if (entry.kind === 'schedule_template' && sem && p.template?.id) {
      clearTombstoneForRestore(sem, p.template.id);
      const tpls = this.ensureScheduleTemplates(sem);
      if (!tpls.some((t) => t.id === p.template.id)) {
        tpls.push({ ...structuredCloneSafe(p.template), updatedAt: nowIso });
      }
      if (Array.isArray(p.affectedWeeks) && p.affectedWeeks.length > 0) {
        const affectedSet = new Set(p.affectedWeeks.map(Number));
        for (const w of sem.weeks || []) {
          if (affectedSet.has(w.week) && w.kind === 'normal') {
            w.scheduleTemplateId = p.template.id;
          }
        }
        this._recalcAllNormalWeeksStats(sem);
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
      const trKey = /** @type {'vih' | 'vies' | 'kursus'} */ (p.track || 'vih');
      for (const { iso, data } of p.entries) {
        if (!iso || !data) continue;
        if (!cal.days[iso]) cal.days[iso] = {};
        if (p.singleItemMode) {
          const curItems = getCalendarTrackItems(cal.days[iso], trKey);
          const restoredItem = { ...structuredCloneSafe(data), _cleared: false, updatedAt: nowIso };
          setCalendarTrackItemsOnDay(cal.days[iso], trKey, [...curItems, restoredItem], nowIso);
        } else {
          cal.days[iso][trKey] = {
            ...structuredCloneSafe(data),
            _cleared: false,
            updatedAt: nowIso
          };
        }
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
  },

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
  },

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
  },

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
  },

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
  },

  _syncPublicShareForFagcafe(sem) {
    if (!sem || !sem.fagcafeShare?.shareId) return;
    const cfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    if (!cfg.enabled) {
      this._publishOrUnpublishPublicShareDoc(cfg.shareId, false, null);
      return;
    }
    const pubDoc = buildPublicFagcafeShareDoc(sem, this.state?.teachers || [], this.getSettings(), {
      includeLocalBlobIds: this.mode !== 'firebase'
    });
    if (pubDoc) {
      this._publishOrUnpublishPublicShareDoc(cfg.shareId, true, pubDoc);
    }
  },

  async saveSemesterFagcafeShareConfig(configPatch = {}, { regenerateToken = false } = {}) {
    const sem = this.getSemester();
    if (!sem) return null;
    const prevCfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    const oldShareId = prevCfg.shareId;
    const nextShareId = regenerateToken || !oldShareId ? generateRandomShareId() : oldShareId;
    const nextCfg = normalizeFagcafeShareConfig(
      {
        ...prevCfg,
        ...configPatch,
        shareId: nextShareId,
        updatedAt: new Date().toISOString()
      },
      sem
    );
    if (regenerateToken && oldShareId && oldShareId !== nextShareId) {
      await this._publishOrUnpublishPublicShareDoc(oldShareId, false, null);
    }
    sem.fagcafeShare = nextCfg;
    this._persistLocal({ kind: 'semester_meta' });
    this._syncPublicShareForFagcafe(sem);
    this._markSaved();
    this._notify('local');
    return nextCfg;
  },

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
  },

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
  },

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
  },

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
  },

  /**
   * Henter og live-abonnerer på et enkelt offentligt elev-dokument (`/publicShares/{shareId}`)
   * HELT UDEN LOGIN og uden at indlæse eller blotlægge lærer-appens øvrige data!
   *
   * @param {string} shareId
   * @param {(docData: import('../types.js').PublicShareDoc | null, status: 'loading' | 'ready' | 'not_found' | 'error') => void} onUpdate
   * @returns {Promise<() => void>}
   */
  async subscribeToPublicShareDoc(shareId, onUpdate) {
    return subscribePublicShareStandalone(shareId, onUpdate, {
      mode: this.mode === 'firebase' ? 'firebase' : 'local',
      existingDb: this.db
    });
  }
};
