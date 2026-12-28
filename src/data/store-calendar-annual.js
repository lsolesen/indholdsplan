/**
 * Tværgående Årskalender, Viggo-sync, Top-down bro til Indholdsplan samt SLKS Årsplan & scenarier.
 */
import {
  applySpanItemMutationOnCalendarDays,
  createCalendarDayItemId,
  getCalendarTrackItems,
  setCalendarTrackItemsOnDay
} from '../domain/calendar-day-items.js';
import {
  buildDateRangeColumns,
  computeRelativeTouchpointWeeks,
  enumerateIsoDates,
  getIsoWeekNumber,
  parseOversigtCsvText
} from '../domain/calendar-engine.js';
import { autoInferVihMetaFromTitle, CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import {
  computeOrphanedSpanDates,
  inferTypedCalendarStatus,
  normalizeCalendarStatus
} from '../domain/calendar-status.js';
import { buildSemesterCatalogEntry, stampTombstone } from '../domain/revision-utils.js';
import { computeContrastTextColor } from '../domain/schedule-palette.js';
import { inferPrimaryWeekForDateRange } from '../domain/special-week-dates.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { idbStorage } from './idb-storage.js';
import { buildEmptySchoolYearPlan, createInitialAnnualPlans } from './seed-aarsplan.js';
import { calcScheduleStats } from './store-migration.js';
import { mergeMasterCalendarsGranular } from './sync-engine.js';

/** @type {any} */
export const calendarAnnualStoreSlice = {
  getMasterCalendar() {
    if (!this.state.masterCalendar) {
      this.state.masterCalendar = { holidays: [], proposals: [], deletedIds: {}, days: {} };
    }
    return this.state.masterCalendar;
  },

  _computeMasterViggoSig(trackObj, isoDate) {
    if (!trackObj || !trackObj.title) return '';
    return `${isoDate}|${(trackObj.title || '').trim()}|${trackObj.time || ''}`;
  },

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
      const trKey = /** @type {'vih' | 'vies' | 'kursus'} */ (fieldKey);
      const curItems = getCalendarTrackItems(dayObj, trKey);
      const prev = curItems[0] || null;
      const extras = curItems.slice(1);
      const prevTitle = prev?.title || '';
      if (prevTitle === cleanVal) return;

      if (!cleanVal) {
        if (prev && prevTitle) {
          recordTrashItem(cal, {
            kind: 'calendar_event',
            title: prevTitle,
            subtitle: `${isoDate} (${trKey.toUpperCase()})`,
            payload: { track: trKey, singleItemMode: true, entries: [{ iso: isoDate, data: prev }] },
            userMeta: this._getUserMeta(),
            nowIso
          });
        }
        setCalendarTrackItemsOnDay(dayObj, trKey, extras, nowIso);
      } else if (trKey === 'vih') {
        const inferred = autoInferVihMetaFromTitle(cleanVal, prev);
        const updatedPrimary = {
          ...(prev || {}),
          id: prev?.id || createCalendarDayItemId(),
          _cleared: false,
          title: cleanVal,
          category: inferred.category,
          weekendType: inferred.weekendType,
          status: inferred.status,
          audience: inferred.audience,
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
        setCalendarTrackItemsOnDay(dayObj, trKey, [updatedPrimary, ...extras], nowIso);
      } else {
        const updatedPrimary = {
          ...(prev || {}),
          id: prev?.id || createCalendarDayItemId(),
          _cleared: false,
          title: cleanVal,
          status: inferTypedCalendarStatus(cleanVal, prev),
          viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
          updatedAt: nowIso
        };
        setCalendarTrackItemsOnDay(dayObj, trKey, [updatedPrimary, ...extras], nowIso);
      }
    }

    this._persistLocal({ kind: 'master_calendar', entityId: isoDate, subId: fieldKey });
    this._markSaved();
    if (!silent) this._notify();
  },

  /**
   * Opdaterer detaljer på en `🔵 VIH`-kalenderbegivenhed (og udbreder over `startIso..endIso` ved flerdages spænd!).
   */
  async updateMasterCalendarVihDetail({
    startIso,
    endIso = '',
    origStartIso = '',
    origEndIso = '',
    origItemId = '',
    origTitle = '',
    appendNew = false,
    title = '',
    category = 'faellesskab',
    weekendType = '',
    status = 'planned',
    audience = 'all',
    time = '',
    notes = '',
    coordNote = undefined
  }) {
    if (!startIso) return '';
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
    const dates = enumerateIsoDates(startIso, effEnd, 60);
    const nowIso = new Date().toISOString();
    const cleanTitle = String(title || '').trim();
    const normStatus = normalizeCalendarStatus(status, cleanTitle);

    const fallbackOrig =
      !appendNew && !origItemId && !origTitle && origStartIso
        ? getCalendarTrackItems(cal.days[origStartIso], 'vih')[0] || null
        : null;
    const targetRef =
      origItemId || origTitle
        ? { id: origItemId, title: origTitle }
        : fallbackOrig
          ? { id: fallbackOrig.id || '', title: fallbackOrig.title || '' }
          : null;
    const savedItemId = origItemId || fallbackOrig?.id || createCalendarDayItemId();
    const orphans = origStartIso
      ? computeOrphanedSpanDates(origStartIso, origEndIso || origStartIso, startIso, effEnd)
      : [];

    const { removedEntries } = applySpanItemMutationOnCalendarDays({
      calDays: cal.days,
      track: 'vih',
      dates,
      orphans,
      cleanTitle,
      targetRef,
      appendNew,
      savedItemId,
      nowIso,
      buildUpdatedItem: (prev) => ({
        ...(prev || {}),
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
      })
    });

    if (!cleanTitle && removedEntries.length > 0) {
      recordTrashItem(cal, {
        kind: 'calendar_event',
        title: removedEntries[0].data.title,
        subtitle: `${dates[0]}${dates.length > 1 ? ` → ${dates[dates.length - 1]}` : ''} (VIH)`,
        payload: { track: 'vih', singleItemMode: true, entries: removedEntries },
        userMeta: this._getUserMeta(),
        nowIso
      });
    }

    if (coordNote !== undefined) {
      if (!cal.days[startIso]) cal.days[startIso] = {};
      cal.days[startIso].coordNote = String(coordNote || '').trim();
      cal.days[startIso].coordUpdatedAt = nowIso;
    }

    const allTouched = [...dates, ...orphans];
    const touchedYears = [...new Set(allTouched.map((d) => d.slice(0, 4)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
    return savedItemId;
  },

  /**
   * Opdaterer eller rydder et enkelt- eller flerdages spænd på `vies` eller `kursus` (inkl. flere punkter pr. dato).
   */
  async updateMasterCalendarOtherTrackSpan({
    track,
    startIso,
    endIso = '',
    origStartIso = '',
    origEndIso = '',
    origItemId = '',
    origTitle = '',
    appendNew = false,
    title = '',
    status = 'planned',
    time = '',
    notes = '',
    coordNote = undefined
  }) {
    if (!startIso || !['vies', 'kursus'].includes(track)) return '';
    const trKey = /** @type {'vies' | 'kursus'} */ (track);
    const cal = this.getMasterCalendar();
    if (!cal.days) cal.days = {};
    const effEnd = endIso && endIso >= startIso ? endIso : startIso;
    const dates = enumerateIsoDates(startIso, effEnd, 60);
    const nowIso = new Date().toISOString();
    const cleanTitle = String(title || '').trim();
    const normStatus = normalizeCalendarStatus(status, cleanTitle);

    const fallbackOrig =
      !appendNew && !origItemId && !origTitle && origStartIso
        ? getCalendarTrackItems(cal.days[origStartIso], trKey)[0] || null
        : null;
    const targetRef =
      origItemId || origTitle
        ? { id: origItemId, title: origTitle }
        : fallbackOrig
          ? { id: fallbackOrig.id || '', title: fallbackOrig.title || '' }
          : null;
    const savedItemId = origItemId || fallbackOrig?.id || createCalendarDayItemId();
    const orphans = origStartIso
      ? computeOrphanedSpanDates(origStartIso, origEndIso || origStartIso, startIso, effEnd)
      : [];

    const { removedEntries } = applySpanItemMutationOnCalendarDays({
      calDays: cal.days,
      track: trKey,
      dates,
      orphans,
      cleanTitle,
      targetRef,
      appendNew,
      savedItemId,
      nowIso,
      buildUpdatedItem: (prev) => ({
        ...(prev || {}),
        _cleared: false,
        title: cleanTitle,
        status: normStatus,
        time: String(time || '').trim(),
        notes: String(notes || '').trim(),
        viggo: prev?.viggo || { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      })
    });

    if (!cleanTitle && removedEntries.length > 0) {
      recordTrashItem(cal, {
        kind: 'calendar_event',
        title: removedEntries[0].data.title,
        subtitle: `${dates[0]}${dates.length > 1 ? ` → ${dates[dates.length - 1]}` : ''} (${trKey.toUpperCase()})`,
        payload: { track: trKey, singleItemMode: true, entries: removedEntries },
        userMeta: this._getUserMeta(),
        nowIso
      });
    }

    if (coordNote !== undefined) {
      if (!cal.days[startIso]) cal.days[startIso] = {};
      cal.days[startIso].coordNote = String(coordNote || '').trim();
      cal.days[startIso].coordUpdatedAt = nowIso;
    }

    const allTouched = [...dates, ...orphans];
    const touchedYears = [...new Set(allTouched.map((d) => d.slice(0, 4)))];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
    return savedItemId;
  },

  /**
   * Låser alle 'planned' begivenheder i et datointerval til 'confirmed' (Fastlagt).
   */
  async batchConfirmPlannedInRange(isoDates = [], track = 'vih') {
    const cal = this.getMasterCalendar();
    const nowIso = new Date().toISOString();
    let count = 0;

    const trKey = /** @type {'vih' | 'vies' | 'kursus'} */ (track);
    for (const iso of isoDates) {
      const dObj = cal.days?.[iso];
      if (!dObj) continue;
      const list = getCalendarTrackItems(dObj, trKey);
      let changedDay = false;
      const nextList = list.map((it) => {
        if (normalizeCalendarStatus(it.status, it.title) !== 'planned') return it;
        changedDay = true;
        count += 1;
        return { ...it, status: 'confirmed', updatedAt: nowIso };
      });
      if (changedDay) setCalendarTrackItemsOnDay(dObj, trKey, nextList, nowIso);
    }
    if (count === 0) return 0;

    const touchedYears = [
      ...new Set(isoDates.map((d) => String(d || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
    ];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify();
    return count;
  },

  async toggleMasterCalendarViggo(isoDate, track = 'vih', itemId = null) {
    const cal = this.getMasterCalendar();
    const dObj = cal.days?.[isoDate];
    const trKey = /** @type {'vih' | 'vies' | 'kursus'} */ (track);
    const list = getCalendarTrackItems(dObj, trKey);
    if (!dObj || list.length === 0) return null;
    const idx = itemId ? list.findIndex((it) => it.id === itemId) : 0;
    const effIdx = idx !== -1 ? idx : 0;
    const item = list[effIdx];
    if (!item) return null;

    const curSig = this._computeMasterViggoSig(item, isoDate);
    const prevViggo = item.viggo || { synced: false, sig: '' };
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();

    const nextSynced = !prevViggo.synced || Boolean(prevViggo.sig && prevViggo.sig !== curSig);
    const nextViggo = nextSynced
      ? { synced: true, sig: curSig, by: uMeta.initials, at: nowIso }
      : { synced: false, sig: '', by: uMeta.initials, at: nowIso };
    const nextList = [...list];
    nextList[effIdx] = { ...item, viggo: nextViggo, updatedAt: nowIso };
    setCalendarTrackItemsOnDay(dObj, trKey, nextList, nowIso);

    this._persistLocal({ kind: 'master_calendar', entityId: isoDate, subId: track });
    this._markSaved();
    this._notify();
    return nextSynced;
  },

  async batchMasterCalendarViggo(isoDates = [], track = 'vih', targetSynced = true, itemId = null) {
    const cal = this.getMasterCalendar();
    const uMeta = this._getUserMeta();
    const nowIso = new Date().toISOString();
    const trKey = /** @type {'vih' | 'vies' | 'kursus'} */ (track);
    let count = 0;

    for (const iso of isoDates) {
      const dObj = cal.days?.[iso];
      if (!dObj) continue;
      const list = getCalendarTrackItems(dObj, trKey);
      if (list.length === 0) continue;
      let changedDay = false;
      const nextList = list.map((it) => {
        if (itemId && it.id !== itemId) return it;
        if (normalizeCalendarStatus(it.status, it.title) === 'proposal' && targetSynced) return it;
        const curSig = this._computeMasterViggoSig(it, iso);
        changedDay = true;
        count += 1;
        return {
          ...it,
          viggo: targetSynced
            ? { synced: true, sig: curSig, by: uMeta.initials, at: nowIso }
            : { synced: false, sig: '', by: uMeta.initials, at: nowIso },
          updatedAt: nowIso
        };
      });
      if (changedDay) setCalendarTrackItemsOnDay(dObj, trKey, nextList, nowIso);
    }

    const touchedYears = [
      ...new Set(isoDates.map((d) => String(d || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
    ];
    this._persistLocal({ kind: 'master_calendar', years: touchedYears, syncMeta: false });
    this._markSaved();
    this._notify('local');
    return count;
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async importMasterCalendarCsv(csvText) {
    const { outDays, importedCount } = parseOversigtCsvText(csvText);
    if (importedCount === 0) return 0;
    const cal = this.getMasterCalendar();
    cal.days = mergeMasterCalendarsGranular(cal, { days: outDays, holidays: [], proposals: [] }).days;
    this._persistLocal({ kind: 'master_calendar' });
    this._markSaved();
    this._notify();
    return importedCount;
  },

  // ============================================================================
  // SKOLENS ÅRSPLAN & TILSKUDSUGER (LANGE KURSER, KORTE KURSER & SCENARIER)
  // ============================================================================
  getAnnualPlansMap() {
    if (!this.state.annualPlans) {
      this.state.annualPlans = createInitialAnnualPlans();
    }
    return this.state.annualPlans;
  },

  getAnnualPlanYearsSorted() {
    return Object.values(this.getAnnualPlansMap())
      .filter((p) => p && !p._deleted)
      .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id));
  },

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
  },

  async updateAnnualPlanMeta(yearId, metaUpdates, silent = true) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return;
    Object.assign(plan, metaUpdates, { updatedAt: new Date().toISOString() });
    this._persistLocal({ kind: 'annual_plans', entityId: yearId });
    this._markSaved();
    if (!silent) this._notify();
  },

  _getAnnualCoursesContainer(yearId, proposalId = null) {
    const plan = this.getAnnualPlansMap()[yearId];
    if (!plan) return { plan: null, target: null };
    if (!proposalId) return { plan, target: plan };
    const prop = (plan.proposals || []).find((p) => p.id === proposalId) || null;
    return { plan, target: prop };
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
};
