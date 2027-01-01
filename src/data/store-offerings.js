/**
 * Fag (offerings), lektionsplaner, 2-vejs ugeskemakobling og faggruppe-metadata.
 */
import { getWeekDatesMap, resolveScheduleBlockLink } from '../domain/calendar-engine.js';
import {
  hasMeaningfulUpdates,
  makeCourseSnapshot,
  maybePrependDailyBackup,
  pruneCourseRevisions,
  snapshotsAreEqual
} from '../domain/revision-utils.js';
import { recordTrashItem } from '../domain/trash-bin.js';

/** @type {any} */
export const offeringsStoreSlice = {
  async saveOfferingWithHistory(
    offeringId,
    updates,
    changeNote = 'Opdateret fagbeskrivelse',
    { pinSnapshot = false } = {}
  ) {
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex((o) => o.id === offeringId);
    if (idx === -1) return;

    if (updates && Array.isArray(updates.teachers)) {
      updates = { ...updates, teachers: this._sanitizeTeacherEmails(updates.teachers) };
    }
    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const touchesProse = Boolean(
      updates &&
        ('purpose' in updates ||
          'description' in updates ||
          'ubakExamples' in updates ||
          'practiceStory' in updates ||
          'practiceStories' in updates)
    );
    const touchesLessons = Boolean(
      updates &&
        'lessons' in updates &&
        JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || [])
    );

    const baseRevs = maybePrependDailyBackup(current, [...(current.revisions || [])], now, uMeta);
    let nextRevisions = baseRevs;

    const alreadyIdentical =
      !pinSnapshot && baseRevs.length > 0 && snapshotsAreEqual(current, baseRevs[0].snapshot, touchesProse);
    if (!alreadyIdentical) {
      const revision = {
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: pinSnapshot ? 'checkpoint' : 'auto',
        pinned: Boolean(pinSnapshot),
        timestamp: now,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: changeNote,
        snapshot: makeCourseSnapshot(current, touchesProse || pinSnapshot)
      };
      nextRevisions = pruneCourseRevisions([revision, ...baseRevs]);
      if (this.mode === 'firebase' && (pinSnapshot || baseRevs[0]?.kind === 'daily')) {
        this._syncSingleRevisionToFirestore(sem.id, offeringId, revision);
        if (baseRevs[0]?.kind === 'daily')
          this._syncSingleRevisionToFirestore(sem.id, offeringId, baseRevs[0]);
      }
    }

    const lessonAudit = touchesLessons
      ? {
          lessonsUpdatedAt: now,
          lessonsUpdatedBy: uMeta.email,
          lessonsUpdatedByName: uMeta.name,
          lessonsUpdatedByInitials: uMeta.initials,
          lessonsLastAction: changeNote
        }
      : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'description', 'ubakExamples', 'practiceStory', 'internalNotes', 'cafe']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = now;
    }
    if (updates && 'practiceStories' in updates) nextFieldTimes.practiceStories = now;
    if (
      updates &&
      ('title' in updates ||
        'teachers' in updates ||
        'ubakPct' in updates ||
        'plannedHours' in updates ||
        'language' in updates ||
        'websiteUrl' in updates ||
        'websiteStatus' in updates ||
        'archived' in updates)
    ) {
      nextFieldTimes.meta = now;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map((l) => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map((l) =>
          prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: now } : l
        )
      };
    }

    const updated = {
      ...current,
      ...stampedUpdates,
      ...lessonAudit,
      fieldTimestamps: nextFieldTimes,
      updatedAt: now,
      updatedBy: uMeta.email,
      updatedByName: uMeta.name,
      updatedByInitials: uMeta.initials,
      revisions: nextRevisions
    };
    sem.offerings[idx] = updated;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._syncPublicShareForOfferingObj(sem, updated);
    this._syncPublicShareForFagcafe?.(sem);
    this._markSaved();
    this._notify();
  },

  async autoSaveOffering(offeringId, updates, changeNote = 'Auto-gemt ændring', silent = true) {
    if (updates && Array.isArray(updates.teachers)) {
      updates = { ...updates, teachers: this._sanitizeTeacherEmails(updates.teachers) };
    }
    const sem = this.getSemester();
    const idx = sem.offerings.findIndex((o) => o.id === offeringId);
    if (idx === -1) return;

    const current = sem.offerings[idx];
    if (!hasMeaningfulUpdates(current, updates)) {
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const uMeta = this._getUserMeta();

    const touchesProse = Boolean(
      updates &&
        ('purpose' in updates ||
          'description' in updates ||
          'ubakExamples' in updates ||
          'practiceStory' in updates ||
          'practiceStories' in updates)
    );
    const touchesLessons = Boolean(
      updates &&
        'lessons' in updates &&
        JSON.stringify(current.lessons || []) !== JSON.stringify(updates.lessons || [])
    );

    const prevTopRevId = (current.revisions || [])[0]?.id || null;
    const revs = maybePrependDailyBackup(current, [...(current.revisions || [])], nowIso, uMeta);
    if (this.mode === 'firebase' && revs[0]?.kind === 'daily' && revs[0].id !== prevTopRevId) {
      this._syncSingleRevisionToFirestore(sem.id, offeringId, revs[0]);
    }
    const latestAuto = revs.find((r) => !r.pinned && r.kind !== 'daily');
    const sameUserRecent =
      latestAuto &&
      latestAuto.user === uMeta.email &&
      now.getTime() - new Date(latestAuto.timestamp).getTime() < 120000;
    const alreadyIdentical = revs.length > 0 && snapshotsAreEqual(current, revs[0].snapshot, touchesProse);

    if (!sameUserRecent && !alreadyIdentical) {
      revs.unshift({
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        kind: 'auto',
        pinned: false,
        timestamp: nowIso,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: changeNote,
        snapshot: makeCourseSnapshot(current, touchesProse)
      });
    } else if (sameUserRecent && latestAuto) {
      latestAuto.timestamp = nowIso;
      latestAuto.userName = uMeta.name;
      latestAuto.userInitials = uMeta.initials;
    }

    const lessonAudit = touchesLessons
      ? {
          lessonsUpdatedAt: nowIso,
          lessonsUpdatedBy: uMeta.email,
          lessonsUpdatedByName: uMeta.name,
          lessonsUpdatedByInitials: uMeta.initials,
          lessonsLastAction: changeNote
        }
      : {};

    const nextFieldTimes = { ...(current.fieldTimestamps || {}) };
    for (const fk of ['purpose', 'description', 'ubakExamples', 'practiceStory', 'internalNotes', 'cafe']) {
      if (updates && fk in updates && updates[fk] !== current[fk]) nextFieldTimes[fk] = nowIso;
    }
    if (updates && 'practiceStories' in updates) nextFieldTimes.practiceStories = nowIso;
    if (
      updates &&
      ('title' in updates ||
        'teachers' in updates ||
        'ubakPct' in updates ||
        'plannedHours' in updates ||
        'language' in updates ||
        'websiteUrl' in updates ||
        'websiteStatus' in updates)
    ) {
      nextFieldTimes.meta = nowIso;
    }
    let stampedUpdates = updates;
    if (touchesLessons && Array.isArray(updates.lessons)) {
      const prevLesMap = new Map((current.lessons || []).map((l) => [l.id, JSON.stringify(l)]));
      stampedUpdates = {
        ...updates,
        lessons: updates.lessons.map((l) =>
          prevLesMap.get(l.id) !== JSON.stringify(l) ? { ...l, updatedAt: nowIso } : l
        )
      };
    }

    sem.offerings[idx] = {
      ...current,
      ...stampedUpdates,
      ...lessonAudit,
      fieldTimestamps: nextFieldTimes,
      updatedAt: nowIso,
      updatedBy: uMeta.email,
      updatedByName: uMeta.name,
      updatedByInitials: uMeta.initials,
      revisions: pruneCourseRevisions(revs)
    };

    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._syncPublicShareForOfferingObj(sem, sem.offerings[idx]);
    this._syncPublicShareForFagcafe?.(sem);
    this._markSaved();
    if (!silent) this._notify();
  },

  /**
   * 2-vejs live-opdatering fra ugeskemaet (både 1-til-1 Fællesfag og 1-til-Mange Holdblokke som DGL / Idræt 1)!
   */
  async upsertLinkedLessonFromSchedule(
    offeringId,
    { lessonId, isoDate, timeStr, title, content, status, songs },
    silent = false
  ) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !isoDate) return;

    const parseLinkedTimeRange = (raw) => {
      if (!raw) return null;
      const parts = String(raw)
        .replace(/\./g, ':')
        .split('-')
        .map((s) => s.trim());
      if (parts.length !== 2) return null;
      const toMin = (t) => {
        const [h, m] = t.split(':').map(Number);
        return Number.isNaN(h) ? null : h * 60 + (m || 0);
      };
      const s = toMin(parts[0]);
      const e = toMin(parts[1]);
      return s !== null && e !== null ? { start: s, end: e } : null;
    };

    const lessons = [...(offering.lessons || [])];
    let idx = lessonId ? lessons.findIndex((l) => l.id === lessonId) : -1;
    if (idx === -1) {
      const targetRange = parseLinkedTimeRange(timeStr);
      if (targetRange) {
        idx = lessons.findIndex((l) => {
          if (l.archived || l.benched || l.date !== isoDate) return false;
          const lr = parseLinkedTimeRange(l.time);
          return Boolean(lr && lr.start === targetRange.start && lr.end === targetRange.end);
        });
        if (idx === -1) {
          idx = lessons.findIndex((l) => {
            if (l.archived || l.benched || l.date !== isoDate) return false;
            const lr = parseLinkedTimeRange(l.time);
            return Boolean(lr && lr.start < targetRange.end && targetRange.start < lr.end);
          });
        }
      } else {
        idx = lessons.findIndex((l) => !l.archived && !l.benched && l.date === isoDate);
      }
    }

    if (idx !== -1) {
      lessons[idx] = {
        ...lessons[idx],
        date: isoDate,
        time: timeStr || lessons[idx].time,
        title: title ?? lessons[idx].title,
        content: content !== undefined ? content : lessons[idx].content,
        status: status || lessons[idx].status || 'ide',
        songs: songs !== undefined ? songs : lessons[idx].songs || ''
      };
    } else {
      const defTeacher = (offering.teachers && offering.teachers[0]) || '';
      lessons.push({
        id: `les-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: isoDate,
        time: timeStr || '08:45-10:15',
        teacher: defTeacher,
        teachers: defTeacher ? [defTeacher] : [],
        status: status || 'ide',
        title: title || '',
        content: content || '',
        songs: songs || '',
        cancelled: false,
        cancelReason: '',
        ubakPct: Number(offering.ubakPct || 100),
        archived: false
      });
    }

    await this.autoSaveOffering(offering.id, { lessons }, `Opdateret fra ugeskema (${isoDate})`, silent);
  },

  syncLinkedLessonOnBlockMove(weekNum, oldBlock, newBlock) {
    if (!oldBlock || !newBlock) return;
    if (oldBlock.day === newBlock.day && oldBlock.start === newBlock.start && oldBlock.end === newBlock.end)
      return;

    const sem = this.getSemester();
    const link = resolveScheduleBlockLink(sem, weekNum, oldBlock);
    if (!link || link.kind !== 'single' || !link.lesson) return;

    const datesMap = getWeekDatesMap(sem, weekNum);
    const newIso = datesMap[newBlock.day];
    if (!newIso) return;

    const offering = link.offering;
    const lessons = (offering.lessons || []).map((l) =>
      l.id === link.lesson.id ? { ...l, date: newIso, time: `${newBlock.start}-${newBlock.end}` } : l
    );
    this.autoSaveOffering(
      offering.id,
      { lessons },
      `Flyttede skemabrik i uge ${weekNum} til ${newIso}`,
      true
    );
  },

  async createOffering(newOffering) {
    if (newOffering && Array.isArray(newOffering.teachers)) {
      newOffering = { ...newOffering, teachers: this._sanitizeTeacherEmails(newOffering.teachers) };
    }
    const sem = this.getSemester();
    const now = new Date().toISOString();
    const userEmail = this.currentUser?.id || 'ukendt@vih.dk';
    const item = {
      id: `${sem.id.toLowerCase()}-${Date.now()}`,
      lessons: [],
      archived: false,
      updatedAt: now,
      updatedBy: userEmail,
      revisions: [
        {
          id: `rev-${Date.now()}`,
          timestamp: now,
          user: userEmail,
          note: 'Oprettet nyt fag',
          snapshot: { ...newOffering, lessons: [] }
        }
      ],
      ...newOffering
    };
    sem.offerings.push(item);
    this._persistLocal({ kind: 'course', entityId: item.id });
    this._markSaved();
    this._notify();
    return item;
  },

  async setOfferingArchived(offeringId, archived) {
    await this.saveOfferingWithHistory(
      offeringId,
      { archived },
      archived ? 'Arkiveret fag (soft delete)' : 'Gendannet arkiveret fag'
    );
  },

  async deleteOffering(offeringId) {
    const sem = this.getSemester();
    const target = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!target) return null;
    const nowIso = new Date().toISOString();
    const trash = recordTrashItem(sem, {
      kind: 'offering',
      title: target.title,
      subtitle: `${target.periodId || ''} · ${(target.lessons || []).filter((l) => !l.archived).length} lektioner`,
      payload: { offeringId: target.id },
      userMeta: this._getUserMeta(),
      nowIso
    });
    await this.saveOfferingWithHistory(offeringId, { archived: true }, 'Flyttet fag til arkiv / papirkurv');
    this._persistLocal({ kind: 'semester_meta' });
    return trash;
  },

  async upsertLessons(offeringId, lessonsArray, note = 'Opdateret lektionsplan', options = {}) {
    await this.saveOfferingWithHistory(offeringId, { lessons: lessonsArray }, note, options);
  },

  async saveGroupMeta(groupKey, updates, silent = true) {
    const sem = this.getSemester();
    if (!sem.groupMeta) sem.groupMeta = {};
    sem.groupMeta[groupKey] = {
      ...(sem.groupMeta[groupKey] || {}),
      ...updates,
      updatedAt: new Date().toISOString()
    };
    this._persistLocal();
    this._markSaved();
    if (!silent) this._notify();
  },

  async syncGroupPlannedHours(periodId, group, newHours) {
    const sem = this.getSemester();
    for (const o of sem.offerings || []) {
      if (!o.archived && o.periodId === periodId && o.group === group) {
        o.plannedHours = newHours;
      }
    }
    this._persistLocal();
    this._markSaved();
    this._notify();
  }
};
