/**
 * Fag-revisionshistorik, checkpoints, lektions-dagsorden (agendaItems), fagets huskeliste (todos) og gennemgang.
 */
import {
  makeCourseSnapshot,
  pruneCourseRevisions,
  snapshotsAreEqual,
  stampTombstone
} from '../domain/revision-utils.js';
import { recordTrashItem } from '../domain/trash-bin.js';

/** @type {any} */
export const offeringRevisionsAndTodosStoreSlice = {
  /**
   * Gemmer et låst, navngivet gendannelsespunkt af fagets NUVÆRENDE tilstand (slettes aldrig af auto-gem!).
   */
  async createOfferingCheckpoint(offeringId, label = '') {
    const sem = this.getSemester();
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return null;

    const existingRevs = offering.revisions || [];
    const latestPinned = existingRevs.find((r) => r.pinned);
    if (latestPinned && snapshotsAreEqual(offering, latestPinned.snapshot, true)) {
      return { unchanged: true, existing: latestPinned };
    }

    const now = new Date().toISOString();
    const uMeta = this._getUserMeta();
    const cleanLabel =
      (label || '').trim() || `Manuelt gemt version (${new Date().toLocaleDateString('da-DK')})`;

    if (
      existingRevs.length > 0 &&
      !existingRevs[0].pinned &&
      snapshotsAreEqual(offering, existingRevs[0].snapshot, false)
    ) {
      existingRevs[0] = {
        ...existingRevs[0],
        kind: 'checkpoint',
        pinned: true,
        timestamp: now,
        user: uMeta.email,
        userName: uMeta.name,
        userInitials: uMeta.initials,
        note: `📌 ${cleanLabel}`,
        snapshot: makeCourseSnapshot(offering, true)
      };
      offering.revisions = pruneCourseRevisions(existingRevs);
      this._syncSingleRevisionToFirestore(sem.id, offeringId, existingRevs[0]);
      this._persistLocal({ kind: 'course', entityId: offeringId });
      this._markSaved();
      this._notify('local');
      return { unchanged: false, rev: existingRevs[0] };
    }

    const rev = {
      id: `rev-pin-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      kind: 'checkpoint',
      pinned: true,
      timestamp: now,
      user: uMeta.email,
      userName: uMeta.name,
      userInitials: uMeta.initials,
      note: `📌 ${cleanLabel}`,
      snapshot: makeCourseSnapshot(offering, true)
    };

    offering.revisions = pruneCourseRevisions([rev, ...existingRevs]);
    this._syncSingleRevisionToFirestore(sem.id, offeringId, rev);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify('local');
    return { unchanged: false, rev };
  },

  async toggleOfferingRevisionPin(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find((r) => r.id === revisionId);
    if (!rev) return;
    rev.pinned = !rev.pinned;
    rev.updatedAt = new Date().toISOString();
    offering.revisions = pruneCourseRevisions(offering.revisions);
    this._syncSingleRevisionToFirestore(sem.id, offeringId, rev);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify('local');
  },

  async deleteOfferingRevision(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return null;
    const targetRev = (offering.revisions || []).find((r) => r.id === revisionId);
    const nowIso = new Date().toISOString();
    const trash = targetRev
      ? recordTrashItem(sem, {
          kind: 'offering_revision',
          title: `${offering.title} — ${targetRev.note || 'Version'}`,
          subtitle: new Date(targetRev.timestamp || nowIso).toLocaleString('da-DK'),
          payload: { offeringId, revision: targetRev },
          userMeta: this._getUserMeta(),
          nowIso
        })
      : null;
    stampTombstone(offering, revisionId, nowIso);
    offering.revisions = (offering.revisions || []).filter((r) => r.id !== revisionId);
    if (this.mode === 'firebase' && this.db && this._fb?.deleteDoc) {
      const { doc, deleteDoc } = this._fb;
      deleteDoc(doc(this.db, 'semesters', sem.id, 'offerings', offeringId, 'revisions', revisionId)).catch(
        () => {}
      );
    }
    this._persistLocal({ kind: 'course', entityId: offeringId });
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify('local');
    return trash;
  },

  async restoreOfferingRevision(offeringId, revisionId) {
    const sem = this.getSemester();
    const offering = sem.offerings.find((o) => o.id === offeringId);
    if (!offering) return;
    const rev = (offering.revisions || []).find((r) => r.id === revisionId);
    if (!rev || !rev.snapshot) return;
    // Gendan både lektioner og (hvis gemt i snapshottet) fagtekster; udeladte slanke tekstfelter bevarer nuværende tekst
    const restoredPayload = {
      ...rev.snapshot,
      purpose: rev.snapshot.purpose !== undefined ? rev.snapshot.purpose : offering.purpose,
      description: rev.snapshot.description !== undefined ? rev.snapshot.description : offering.description,
      ubakExamples:
        rev.snapshot.ubakExamples !== undefined ? rev.snapshot.ubakExamples : offering.ubakExamples,
      practiceStory:
        rev.snapshot.practiceStory !== undefined ? rev.snapshot.practiceStory : offering.practiceStory,
      ...(rev.snapshot.practiceStories !== undefined
        ? { practiceStories: rev.snapshot.practiceStories }
        : offering.practiceStories !== undefined
          ? { practiceStories: offering.practiceStories }
          : {})
    };
    await this.saveOfferingWithHistory(
      offeringId,
      restoredPayload,
      `↺ Før gendannelse af version fra ${new Date(rev.timestamp).toLocaleString('da-DK')}`
    );
  },

  async addLessonAgendaItem(offeringId, lessonId, title) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !title?.trim()) return;
    const lesIdx = (offering.lessons || []).findIndex((l) => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    curAgenda.push({
      id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title.trim(),
      checklistItemId: null
    });
    offering.lessons[lesIdx] = { ...les, agendaItems: curAgenda, updatedAt: nowIso };
    await this.autoSaveOffering(
      offeringId,
      { lessons: offering.lessons },
      `Tilføjede punkt på dagsorden: ${title.trim()}`,
      false
    );
  },

  async removeLessonAgendaItem(offeringId, lessonId, agendaItemId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering) return;
    const lesIdx = (offering.lessons || []).findIndex((l) => l.id === lessonId);
    if (lesIdx === -1) return;
    const nowIso = new Date().toISOString();
    const les = offering.lessons[lesIdx];
    const curAgenda = Array.isArray(les.agendaItems) ? [...les.agendaItems] : [];
    const target = curAgenda.find((a) => a.id === agendaItemId);
    if (target?.checklistItemId) {
      const chk = (sem.checklist || []).find((c) => c.id === target.checklistItemId);
      if (chk) {
        chk.done = false;
        chk.linkedPlacement = null;
        chk.updatedAt = nowIso;
      }
    }
    offering.lessons[lesIdx] = {
      ...les,
      agendaItems: curAgenda.filter((a) => a.id !== agendaItemId),
      updatedAt: nowIso
    };
    await this.autoSaveOffering(
      offeringId,
      { lessons: offering.lessons },
      'Fjernede punkt fra dagsorden',
      false
    );
  },

  async addCourseTodo(offeringId, { title, date = '', owner = '' }) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !title?.trim()) return;
    const nowIso = new Date().toISOString();
    const todos = Array.isArray(offering.todos) ? [...offering.todos] : [];
    todos.push({
      id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title.trim(),
      date: date || '',
      owner: owner || this.currentUser?.id || '',
      done: false,
      updatedAt: nowIso
    });
    todos.sort(
      (a, b) => Number(a.done) - Number(b.done) || (a.date || '9999').localeCompare(b.date || '9999')
    );
    offering.todos = todos;
    offering.updatedAt = nowIso;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  },

  async toggleCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map((t) =>
      t.id === todoId ? { ...t, done: !t.done, updatedAt: nowIso } : t
    );
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  },

  async updateCourseTodo(offeringId, todoId, updates, silent = true) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return;
    const nowIso = new Date().toISOString();
    offering.todos = offering.todos.map((t) =>
      t.id === todoId ? { ...t, ...updates, updatedAt: nowIso } : t
    );
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    if (!silent) this._notify();
  },

  async deleteCourseTodo(offeringId, todoId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering || !Array.isArray(offering.todos)) return null;
    const target = offering.todos.find((t) => t.id === todoId);
    const trash = target
      ? recordTrashItem(sem, {
          kind: 'course_todo',
          title: target.title,
          subtitle: `Huskeliste på ${offering.title}`,
          payload: { offeringId, todo: target },
          userMeta: this._getUserMeta()
        })
      : null;
    stampTombstone(offering, todoId);
    offering.todos = offering.todos.filter((t) => t.id !== todoId);
    this._persistLocal({ kind: 'course', entityId: offeringId });
    if (trash) this._persistLocal({ kind: 'semester_meta' });
    this._markSaved();
    this._notify();
    return trash;
  },

  async markOfferingReviewed(offeringId) {
    const sem = this.getSemester();
    const offering = (sem.offerings || []).find((o) => o.id === offeringId);
    if (!offering) return;
    const nowIso = new Date().toISOString();
    const uMeta = this._getUserMeta();
    offering.lastReviewedAt = nowIso;
    offering.lastReviewedBy = uMeta.name;
    offering.updatedAt = nowIso;
    offering.updatedBy = uMeta.email;
    offering.updatedByName = uMeta.name;
    offering.updatedByInitials = uMeta.initials;
    if (!offering.fieldTimestamps) offering.fieldTimestamps = {};
    offering.fieldTimestamps.meta = nowIso;
    this._persistLocal({ kind: 'course', entityId: offeringId });
    this._markSaved();
    this._notify();
  }
};
