/**
 * Rejseuger, temauger, særlige dage, uge-genberegning, kalendersynkronisering og under-spor (subTracks).
 */
import {
  buildDateRangeColumns,
  computeRelativeTouchpointWeeks,
  computeVisualScheduleStats,
  enumerateIsoDates
} from '../domain/calendar-engine.js';
import { cleanSpecialWeekCalendarTitle } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { stampTombstone } from '../domain/revision-utils.js';
import { inferPrimaryWeekForDateRange } from '../domain/special-week-dates.js';
import {
  normalizeSpecialWeekSubTracks,
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { calcScheduleStats } from './store-migration.js';
import { stampScheduleBlocksAndRecordRemovals } from './store-shared-helpers.js';

/** @type {any} */
export const specialWeeksStoreSlice = {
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
  },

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
  },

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
  },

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
      'liveScheduleName' in updates ||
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
  },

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
  },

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
  },

  /**
   * @param {string} swId
   * @param {{ name?: string, icon?: string, color?: string, staffOnly?: boolean, leaders?: string[] }} [opts]
   */
  async addSpecialWeekSubTrack(
    swId,
    { name = '', icon = '🎯', color = '#0284c7', staffOnly = false, leaders = [] } = {}
  ) {
    leaders = Array.isArray(leaders) ? this._sanitizeTeacherEmails(leaders) : [];
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw) return null;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const nowIso = new Date().toISOString();
    const created = {
      id: `swtrk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: String(name || `Spor ${curTracks.length + 1}`).trim() || `Spor ${curTracks.length + 1}`,
      icon: String(icon || (staffOnly ? '🔒' : '🎯')).trim() || '🎯',
      color: String(color || (staffOnly ? '#475569' : '#0284c7')),
      staffOnly: Boolean(staffOnly),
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
  },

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
  },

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
  },

  async excludeCommonBlockOnSubTrack(swId, trackId, commonBlockId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = [...new Set([...tr.excludedCommonIds, String(commonBlockId)])];
    await this.updateSpecialWeekSubTrack(swId, trackId, { excludedCommonIds: nextEx }, false);
  },

  async restoreCommonBlockOnSubTrack(swId, trackId, commonBlockId) {
    const sem = this.getSemester();
    const sw = (sem?.specialWeeks || []).find((s) => s.id === swId);
    if (!sem || !sw || !commonBlockId) return;
    const curTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const tr = curTracks.find((t) => t.id === trackId);
    if (!tr) return;
    const nextEx = tr.excludedCommonIds.filter((id) => id !== String(commonBlockId));
    await this.updateSpecialWeekSubTrack(swId, trackId, { excludedCommonIds: nextEx }, false);
  },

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
};
