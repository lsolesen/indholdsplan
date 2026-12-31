/**
 * Skemaeksempler / forslag på normaluger, rejse-/temauger og korte kurser udskilt fra store.js.
 */
import {
  buildDateRangeColumns,
  buildMealsOnlySchedule,
  cloneBaseScheduleOntoColumns
} from '../domain/calendar-engine.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { stampTombstone } from '../domain/revision-utils.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { calcScheduleStats } from './store-migration.js';

/** @type {any} */
export const scheduleProposalsStoreSlice = {
  _getProposalHost(sem, targetKind, targetId) {
    if (targetKind === 'short_course') {
      const yrDoc = this.getShortCourseYear();
      return (yrDoc?.courses || []).find((c) => c.id === String(targetId)) || null;
    }
    if (targetKind === 'special' || targetKind === 'short_course') {
      return (sem.specialWeeks || []).find((s) => s.id === String(targetId)) || null;
    }
    return (sem.weeks || []).find((w) => w.week === Number(targetId)) || null;
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async renameActiveLiveSchedule({ targetKind = 'week', targetId, name = '' }) {
    const sem = this.getSemester();
    const host = this._getProposalHost(sem, targetKind, targetId);
    if (!host) return '';
    const cleanName = String(name || '').trim();
    host.liveScheduleName = cleanName;
    host.updatedAt = new Date().toISOString();
    if (targetKind === 'short_course') {
      await this.updateShortCourse(host.id, { liveScheduleName: cleanName }, false);
    } else if (targetKind === 'special') {
      await this.updateSpecialWeek(host.id, { liveScheduleName: cleanName }, false);
    } else {
      this._persistLocal({ kind: 'week', entityId: String(host.week) });
      this._markSaved();
      this._notify();
    }
    return cleanName;
  },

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
            name: host.liveScheduleName
              ? `Tidligere gældende: ${host.liveScheduleName}`
              : `Tidligere gældende (${new Date().toLocaleDateString('da-DK')})`,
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
      host.liveScheduleName = prop.name;
      if (targetKind === 'short_course')
        await this.updateShortCourse(
          host.id,
          { schedule: chosenSchedule, liveScheduleName: prop.name },
          true
        );
      else
        await this.updateSpecialWeek(
          host.id,
          { schedule: chosenSchedule, liveScheduleName: prop.name },
          true
        );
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
            name: host.liveScheduleName
              ? `Tidligere gældende: ${host.liveScheduleName}`
              : `Tidligere gældende (${new Date().toLocaleDateString('da-DK')})`,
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
      host.liveScheduleName = prop.name;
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
};
