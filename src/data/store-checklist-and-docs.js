/**
 * Kalendertjekliste, FFD-lovtjekliste, tværgående temaer, schoolDocs, Viggo-status, forstyrrelsespalet og settings.
 */
import { getIsoWeekNumber } from '../domain/calendar-engine.js';
import { structuredCloneSafe } from '../domain/clone-utils.js';
import { isPlanClosed } from '../domain/pulse-status-engine.js';
import { buildSemesterCatalogEntry, stampTombstone } from '../domain/revision-utils.js';
import { computeContrastTextColor, DISRUPTION_PALETTE } from '../domain/schedule-palette.js';
import { recordTrashItem } from '../domain/trash-bin.js';
import { idbStorage } from './idb-storage.js';

/** @type {Promise<boolean> | null} */
let openPlansLoadPromise = null;

/** @type {any} */
export const checklistAndDocsStoreSlice = {
  isSemesterClosed(semId = this.currentSemesterId) {
    const sem = this.state?.semesters?.[semId] || this._semesterCatalog?.[semId] || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    return isPlanClosed(sem, todayIso);
  },

  isShortCourseYearClosed(yearId = this.currentShortYearId) {
    const yr = this.getShortCourseYearsMap()?.[yearId] || this._shortCourseCatalog?.[yearId] || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    return isPlanClosed(yr, todayIso);
  },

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
  },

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
  },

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
  },

  async toggleChecklistItem(itemId) {
    const sem = this.getSemester();
    const item = sem.checklist.find((c) => c.id === itemId);
    if (!item) return;
    item.done = !item.done;
    item.updatedAt = new Date().toISOString();
    this._persistLocal({ kind: 'checklist', entityId: itemId });
    this._markSaved();
    this._notify();
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async updateLawChecklistNote(id, note) {
    const sem = this.getSemester();
    const item = (sem.lawChecklist || []).find((x) => x.id === id);
    if (!item) return;
    item.note = note;
    item.updatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
  },

  async toggleLawChecklist(id) {
    const sem = this.getSemester();
    const item = sem.lawChecklist.find((x) => x.id === id);
    if (!item) return;
    item.checked = !item.checked;
    item.updatedAt = new Date().toISOString();
    this._persistLocal();
    this._markSaved();
    this._notify();
  },

  async addCrossTheme(theme) {
    const sem = this.getSemester();
    if (!sem.crossThemes) sem.crossThemes = [];
    sem.crossThemes.push({ id: `ct-${Date.now()}`, updatedAt: new Date().toISOString(), ...theme });
    sem.crossThemes.sort((a, b) => a.week - b.week);
    this._persistLocal();
    this._markSaved();
    this._notify();
  },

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
  },

  async saveSchoolDocs(docs) {
    const sem = this.getSemester();
    const nowIso = new Date().toISOString();
    sem.schoolDocs = { ...(sem.schoolDocs || {}), ...docs };
    if (!sem.schoolDocsTimestamps) sem.schoolDocsTimestamps = {};
    for (const k of Object.keys(docs || {})) sem.schoolDocsTimestamps[k] = nowIso;
    this._persistLocal({ kind: 'school_doc' });
    this._markSaved();
  },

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
  },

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
  },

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
  },

  async resetDisruptionPalette() {
    await this.updateSettings({
      customDisruptionPalette: JSON.parse(JSON.stringify(DISRUPTION_PALETTE)),
      updatedAt: new Date().toISOString()
    });
  },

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
  },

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
  },

  async updateSettings(updates) {
    this.state.settings = { ...this.getSettings(), ...updates, updatedAt: new Date().toISOString() };
    window.__vihSettings = this.state.settings;
    this._persistLocal({ kind: 'settings' });
    this._markSaved();
    this._notify('local');
  },

  async updateSemesterMeta(updates, silent = true) {
    const sem = this.getSemester();
    Object.assign(sem, updates, { metaUpdatedAt: new Date().toISOString() });
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  }
};
