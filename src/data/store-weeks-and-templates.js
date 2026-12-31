/**
 * Normaluger, dagstyper/fridage, helligdage, grundskemaer (scheduleTemplates), perioder, flyttedage og brik-flytning.
 */
import { buildDateRangeColumns, getIsoWeekNumber, getWeekDatesMap } from '../domain/calendar-engine.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { stampTombstone } from '../domain/revision-utils.js';
import { parseScheduleAppJsonToTemplates } from '../domain/schedule-app-import.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { calcScheduleStats, deriveSlotsFromBaseSchedule } from './store-migration.js';

/** @type {any} */
export const weeksAndTemplatesStoreSlice = {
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
  },

  async updateWeek(weekNum, updates, silent = false) {
    const sem = this.getSemester();
    const w = sem.weeks.find((x) => x.week === weekNum);
    if (!w) return;
    Object.assign(w, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal({ kind: 'week', entityId: String(weekNum) });
    this._markSaved();
    if (!silent) this._notify();
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async setDayModeByIsoDate(isoDate, mode, label) {
    this.getSemester();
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
  },

  async importFromScheduleAppJson(jsonObj, options = {}) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const parsed = parseScheduleAppJsonToTemplates(jsonObj, {
      existingTemplateNames: tpls.map((t) => t.name || ''),
      preferredName: options.preferredName || '',
      fileName: options.fileName || ''
    });
    if (parsed.templates.length === 0) {
      return {
        ok: false,
        createdTemplates: [],
        activeTemplateId: null,
        message: parsed.message
      };
    }
    tpls.push(...parsed.templates);
    sem.metaUpdatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
    this._notify();
    return {
      ok: true,
      createdTemplates: parsed.templates,
      activeTemplateId: parsed.templates[0].id,
      message: parsed.message
    };
  },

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
  },

  getTemplateForWeek(sem, weekObj) {
    const tpls = this.ensureScheduleTemplates(sem);
    const id = weekObj?.scheduleTemplateId || tpls[0].id;
    return tpls.find((t) => t.id === id) || tpls[0];
  },

  async saveScheduleTemplate(tplId, newSchedule, newName) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const tpl = tpls.find((t) => t.id === tplId);
    if (!tpl) return;
    const nowIso = new Date().toISOString();
    if (newSchedule) tpl.schedule = newSchedule;
    if (newName) tpl.name = newName;
    tpl.updatedAt = nowIso;
    if (tplId === tpls[0].id && newSchedule) {
      sem.baseSchedule = newSchedule;
      sem.baseScheduleUpdatedAt = nowIso;
      const derived = deriveSlotsFromBaseSchedule(newSchedule);
      for (const k of Object.keys(derived)) {
        if (derived[k].length > 0) sem.scheduleSlots[k] = derived[k];
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  },

  async createScheduleTemplate(name, copyFromTplId) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    const src = tpls.find((t) => t.id === copyFromTplId) || tpls[0];
    const created = {
      id: `tpl-${Date.now()}`,
      name,
      notes: `Klonet fra ${src.name}`,
      updatedAt: new Date().toISOString(),
      schedule: JSON.parse(JSON.stringify(src.schedule || []))
    };
    tpls.push(created);
    this._persistLocal();
    this._markSaved();
    this._notify();
    return created;
  },

  async deleteScheduleTemplate(tplId) {
    const sem = this.getSemester();
    const tpls = this.ensureScheduleTemplates(sem);
    if (tpls.length <= 1 || !tplId || tplId === tpls[0].id) return null;
    const target = tpls.find((t) => t.id === tplId);
    if (!target) return null;

    const affectedWeeks = (sem.weeks || []).filter((w) => w.scheduleTemplateId === tplId).map((w) => w.week);

    const trash = recordTrashItem(sem, {
      kind: 'schedule_template',
      title: target.name,
      subtitle: `${(target.schedule || []).length} skemabrikker`,
      payload: { template: structuredCloneSafe(target), affectedWeeks },
      userMeta: this._getUserMeta()
    });
    stampTombstone(sem, tplId);
    sem.scheduleTemplates = tpls.filter((t) => t.id !== tplId);
    const fallbackTplId = sem.scheduleTemplates[0].id;
    for (const w of sem.weeks || []) {
      if (w.scheduleTemplateId === tplId) {
        w.scheduleTemplateId = fallbackTplId;
      }
    }
    this._recalcAllNormalWeeksStats(sem);
    sem.metaUpdatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
    this._notify();
    return trash;
  },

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
  },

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
  },

  async convertNormalWeekToSpecialWeek(weekNum, { category = 'temauge' } = {}) {
    const sem = this.getSemester();
    const wk = (sem?.weeks || []).find((w) => Number(w.week) === Number(weekNum));
    if (!sem || !wk) return null;
    const tpl = this.getTemplateForWeek(sem, wk);
    const datesMap = getWeekDatesMap(sem, wk.week);
    const rawSched =
      Array.isArray(wk.overrideSchedule) && wk.overrideSchedule.length > 0
        ? wk.overrideSchedule
        : tpl?.schedule || [];
    const hasWeekendBlocks = rawSched.some((b) => b && (b.day === 'lor' || b.day === 'son'));
    const startDate = datesMap.man || '';
    const endDate = (hasWeekendBlocks ? datesMap.son : datesMap.fre) || startDate;
    const customCols = startDate && endDate ? buildDateRangeColumns(startDate, endDate) : null;
    const dayKeyToIso = customCols ? Object.fromEntries(customCols.map((c) => [c.weekdayKey, c.key])) : {};

    const mapBlocks = (arr) =>
      (Array.isArray(arr) ? arr : [])
        .filter((b) => b && (hasWeekendBlocks || (b.day !== 'lor' && b.day !== 'son')))
        .map((b) => {
          const clean = structuredCloneSafe(b);
          delete clean.isDisruption;
          delete clean.parallelWithNormal;
          delete clean.keepOnOffDay;
          if (dayKeyToIso[clean.day]) clean.day = dayKeyToIso[clean.day];
          return clean;
        });

    const mappedProposals = (Array.isArray(wk.proposals) ? wk.proposals : []).map((p) => ({
      ...structuredCloneSafe(p),
      schedule: mapBlocks(p.schedule)
    }));

    const cleanTitleBase = String(wk.title || '')
      .replace(/^NORMAL\s*\+?\s*/i, '')
      .trim();
    const swTitle = cleanTitleBase ? `Uge ${wk.week} — ${cleanTitleBase}` : `Uge ${wk.week} — Temauge`;

    const created = await this.addSpecialWeek({
      week: wk.week,
      category: category === 'rejseuge' ? 'rejseuge' : 'temauge',
      icon: category === 'rejseuge' ? '✈️' : '🎭',
      title: swTitle,
      startDate,
      endDate,
      startTime: '08:00',
      endTime: '16:00',
      dayCount: hasWeekendBlocks ? 7 : 5,
      overnightNights: Number(wk.overnightNights || 0),
      leaders: this.currentUser && !this.isCalendarOnlyUser() ? [this.currentUser.id] : [],
      purpose: '',
      scheduleNotes: wk.scheduleNotes || '',
      internalNotes: wk.notes || '',
      liveScheduleName: wk.liveScheduleName || '',
      schedule: mapBlocks(rawSched),
      proposals: mappedProposals
    });

    wk.overrideSchedule = null;
    wk.proposals = [];
    wk.liveScheduleName = '';
    this._recalcWeekFromSpecialWeeks(sem, wk.week);
    this._persistLocal({ kind: 'special_week', entityId: created.id, alsoSyncSemMeta: true });
    this._markSaved();
    this._notify('local');
    return created;
  },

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
  },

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
  },

  async updatePeriod(periodId, updates) {
    const sem = this.getSemester();
    const p = (sem.periods || []).find((x) => x.id === periodId);
    if (!p) return;
    Object.assign(p, updates, { updatedAt: new Date().toISOString() });
    this._persistLocal();
    this._markSaved();
    this._notify();
  },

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
  },

  async addFlyttedag(fromWeek, toWeek, note, extra = {}) {
    const sem = this.getSemester();
    if (!sem.flyttedage) sem.flyttedage = [];
    const fw = Number(fromWeek);
    const tw = Number(toWeek);
    const fdId = `fd-${Date.now()}`;
    const fromDayKey = String(extra?.fromDayKey || '').trim();
    const fromDate = String(extra?.fromDate || '').trim();
    const toDayKey = String(extra?.toDayKey || '').trim();
    const toDate = String(extra?.toDate || '').trim();

    sem.flyttedage.push({
      id: fdId,
      fromWeek: fw,
      toWeek: tw,
      ...(fromDayKey ? { fromDayKey } : {}),
      ...(fromDate ? { fromDate } : {}),
      ...(toDayKey ? { toDayKey } : {}),
      ...(toDate ? { toDate } : {}),
      note: (note || '').trim()
    });

    const wFrom = (sem.weeks || []).find((w) => w.week === fw);
    if (wFrom) {
      wFrom.flyttedag = true;
      if (fromDayKey) {
        if (!wFrom.offDays || typeof wFrom.offDays !== 'object') wFrom.offDays = {};
        wFrom.offDays[fromDayKey] = {
          mode: 'off_day',
          label: `Flyttedag → Uge ${tw}`,
          flyttedagId: fdId
        };
        const tpl = this.getTemplateForWeek(sem, wFrom);
        const stats = calcScheduleStats(
          wFrom.overrideSchedule || tpl.schedule || sem.baseSchedule || [],
          tpl.schedule || sem.baseSchedule || [],
          sem,
          wFrom
        );
        wFrom.teachingHours = stats.hours;
        wFrom.ubakHours = stats.ubakHours;
        wFrom.teachingDays = Math.max(1, stats.daysCount);
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  },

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
      if (wFrom) {
        if (!stillUsed) wFrom.flyttedag = false;
        if (
          removed.fromDayKey &&
          wFrom.offDays?.[removed.fromDayKey] &&
          (wFrom.offDays[removed.fromDayKey].flyttedagId === id ||
            String(wFrom.offDays[removed.fromDayKey].label || '').startsWith('Flyttedag'))
        ) {
          delete wFrom.offDays[removed.fromDayKey];
          const tpl = this.getTemplateForWeek(sem, wFrom);
          const stats = calcScheduleStats(
            wFrom.overrideSchedule || tpl.schedule || sem.baseSchedule || [],
            tpl.schedule || sem.baseSchedule || [],
            sem,
            wFrom
          );
          wFrom.teachingHours = stats.hours;
          wFrom.ubakHours = stats.ubakHours;
          wFrom.teachingDays = Math.max(1, stats.daysCount);
        }
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
    return trash;
  },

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
};
