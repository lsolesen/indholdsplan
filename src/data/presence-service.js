/**
 * Live Kollega-Tilstedeværelse & Versions-detektor (`src/data/presence-service.js`).
 */

export const APP_CLIENT_VERSION = '4.25.0';
const PRESENCE_TTL_MS = 195000;
const HEARTBEAT_INTERVAL_MS = 90000;
const FIRESTORE_DEBOUNCE_MS = 1500;
const BROADCAST_PRESENCE_CHANNEL = 'vih_indholdsplan_presence_v1';

/**
 * Omsætter et semester-ID (`F2027`) eller skoleårs-ID (`2026/2027`) til en sikker Firestore-kollektionssti.
 * @param {string} rawScopeId
 * @returns {{ rootCol: 'semesters' | 'shortCourseYears', docKey: string } | null}
 */
export function resolvePresenceFirestoreTarget(rawScopeId) {
  const trimmed = String(rawScopeId || '').trim();
  if (!trimmed) return null;
  const isSchoolYear = /^\d{4}\/\d{4}$/.test(trimmed) || /^\d{4}_\d{4}$/.test(trimmed);
  const safeKey = trimmed.replace(/\//g, '_').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!safeKey) return null;
  return {
    rootCol: isSchoolYear ? 'shortCourseYears' : 'semesters',
    docKey: safeKey
  };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareClientVersions(a, b) {
  const pa = String(a || '0.0.0')
    .split('.')
    .map((n) => Number(n) || 0);
  const pb = String(b || '0.0.0')
    .split('.')
    .map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

class LivePresenceService {
  constructor() {
    this.sessionId = `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    /** @type {Map<string, import('../types.js').PresenceSession>} */
    this.peers = new Map();
    this.listeners = new Set();
    this._channel = null;
    this._db = null;
    this._fb = null;
    this._unsubFirestore = null;
    this._attachedTargetKey = '';
    this._cloudDisabledByRules = false;
    this._writeTimer = null;
    this._heartbeatTimer = null;
    this._newerVersionDetected = '';
    this._versionListeners = new Set();

    this.localContext = {
      userId: '',
      userName: '',
      initials: '',
      semId: '',
      view: 'pulse',
      entityId: '',
      fieldKey: '',
      fieldLabel: ''
    };

    if (typeof window !== 'undefined') {
      if ('BroadcastChannel' in window) {
        try {
          this._channel = new BroadcastChannel(BROADCAST_PRESENCE_CHANNEL);
          this._channel.onmessage = (ev) => this._handleBroadcastMessage(ev.data);
        } catch {
          this._channel = null;
        }
      }
      window.addEventListener('beforeunload', () => this.clearMyPresence());
      window.addEventListener('pagehide', () => this.clearMyPresence());
      this._heartbeatTimer = setInterval(() => {
        this._pruneExpiredPeers();
        if (
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible' &&
          this.localContext.userId
        ) {
          this._publishNow();
        }
      }, HEARTBEAT_INTERVAL_MS);
    }
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onNewerVersionDetected(fn) {
    this._versionListeners.add(fn);
    if (this._newerVersionDetected) fn(this._newerVersionDetected);
    return () => this._versionListeners.delete(fn);
  }

  noteRemoteClientVersion(remoteVer) {
    if (!remoteVer) return;
    if (
      compareClientVersions(String(remoteVer), APP_CLIENT_VERSION) > 0 &&
      this._newerVersionDetected !== remoteVer
    ) {
      this._newerVersionDetected = String(remoteVer);
      for (const fn of this._versionListeners) fn(this._newerVersionDetected);
    }
  }

  _emit() {
    for (const fn of this.listeners) fn(this.getActivePeers());
  }

  _handleBroadcastMessage(msg) {
    if (!msg || msg.sessionId === this.sessionId) return;
    if (msg.type === 'leave') {
      if (this.peers.delete(msg.sessionId)) this._emit();
      return;
    }
    if (msg.type === 'presence' && msg.payload) {
      this.noteRemoteClientVersion(msg.payload.clientVersion);
      this.peers.set(msg.sessionId, msg.payload);
      this._emit();
    }
  }

  _pruneExpiredPeers() {
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    let removed = false;
    for (const [sid, p] of this.peers.entries()) {
      if ((p.updatedAt || 0) < cutoff) {
        this.peers.delete(sid);
        removed = true;
      }
    }
    if (removed) this._emit();
  }

  attachFirestore(db, fbMod, scopeId) {
    this._db = db;
    this._fb = fbMod;
    const target = resolvePresenceFirestoreTarget(scopeId);
    if (!db || !fbMod?.onSnapshot || !target || this._cloudDisabledByRules) return;

    const targetKey = `${target.rootCol}::${target.docKey}`;
    if (this._attachedTargetKey === targetKey && this._unsubFirestore) return;

    this.detachFirestore();
    this._attachedTargetKey = targetKey;

    try {
      const { collection, onSnapshot } = fbMod;
      this._unsubFirestore = onSnapshot(
        collection(db, target.rootCol, target.docKey, 'presence'),
        (snap) => {
          const cutoff = Date.now() - PRESENCE_TTL_MS;
          let changed = false;
          snap.docChanges().forEach((chg) => {
            const data = /** @type {import('../types.js').PresenceSession} */ (chg.doc.data());
            const sid = data?.sessionId || chg.doc.id;
            if (sid === this.sessionId) return;
            if (chg.type === 'removed' || (data?.updatedAt || 0) < cutoff) {
              if (this.peers.delete(sid)) changed = true;
              return;
            }
            this.noteRemoteClientVersion(data.clientVersion);
            this.peers.set(sid, data);
            changed = true;
          });
          if (changed) this._emit();
        },
        (err) => {
          if (err?.code === 'permission-denied') {
            this._cloudDisabledByRules = true;
          }
          this.detachFirestore();
        }
      );
    } catch (err) {
      if (/** @type {any} */ (err)?.code === 'permission-denied') {
        this._cloudDisabledByRules = true;
      }
    }
  }

  detachFirestore() {
    if (this._unsubFirestore) {
      try {
        this._unsubFirestore();
      } catch {}
      this._unsubFirestore = null;
    }
    this._attachedTargetKey = '';
  }

  /**
   * @param {Partial<typeof this.localContext>} patch
   */
  updateLocalContext(patch) {
    const prevSemId = this.localContext.semId;
    const next = { ...this.localContext, ...patch };
    const unchanged =
      next.userId === this.localContext.userId &&
      next.semId === this.localContext.semId &&
      next.view === this.localContext.view &&
      next.entityId === this.localContext.entityId &&
      next.fieldKey === this.localContext.fieldKey &&
      next.fieldLabel === this.localContext.fieldLabel;
    this.localContext = next;

    if (next.semId && next.semId !== prevSemId && this._db && this._fb && !this._cloudDisabledByRules) {
      this.attachFirestore(this._db, this._fb, next.semId);
    }

    if (unchanged) return;

    this._broadcastLocalOnly();
    clearTimeout(this._writeTimer);
    this._writeTimer = setTimeout(() => this._publishToFirestore(), FIRESTORE_DEBOUNCE_MS);
  }

  _buildPayload() {
    return {
      sessionId: this.sessionId,
      userId: this.localContext.userId,
      userName: this.localContext.userName,
      initials: this.localContext.initials,
      semId: this.localContext.semId,
      view: this.localContext.view,
      entityId: this.localContext.entityId,
      fieldKey: this.localContext.fieldKey || '',
      fieldLabel: this.localContext.fieldLabel || '',
      updatedAt: Date.now(),
      clientVersion: APP_CLIENT_VERSION
    };
  }

  _broadcastLocalOnly() {
    if (!this._channel || !this.localContext.userId) return;
    try {
      this._channel.postMessage({
        type: 'presence',
        sessionId: this.sessionId,
        payload: this._buildPayload()
      });
    } catch {}
  }

  _publishNow() {
    this._broadcastLocalOnly();
    this._publishToFirestore();
  }

  async _publishToFirestore() {
    if (!this._db || !this._fb?.setDoc || this._cloudDisabledByRules) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const { semId, userId } = this.localContext;
    const target = resolvePresenceFirestoreTarget(semId);
    if (!target || !userId) return;
    try {
      const { doc, setDoc } = this._fb;
      await setDoc(
        doc(this._db, target.rootCol, target.docKey, 'presence', this.sessionId),
        this._buildPayload()
      );
    } catch (err) {
      if (/** @type {any} */ (err)?.code === 'permission-denied') {
        this._cloudDisabledByRules = true;
      }
    }
  }

  clearMyPresence() {
    clearTimeout(this._writeTimer);
    if (this._channel) {
      try {
        this._channel.postMessage({ type: 'leave', sessionId: this.sessionId });
      } catch {}
    }
    const target = resolvePresenceFirestoreTarget(this.localContext.semId);
    if (this._db && this._fb?.deleteDoc && target && !this._cloudDisabledByRules) {
      try {
        const { doc, deleteDoc } = this._fb;
        deleteDoc(doc(this._db, target.rootCol, target.docKey, 'presence', this.sessionId)).catch(() => {});
      } catch {}
    }
  }

  /**
   * @param {{ semId?: string, view?: string, entityId?: string }} [filter]
   * @returns {Array<import('../types.js').PresenceSession>}
   */
  getActivePeers(filter = {}) {
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    const out = [];
    for (const p of this.peers.values()) {
      if (!p || p.sessionId === this.sessionId || (p.updatedAt || 0) < cutoff) continue;
      if (filter.semId && p.semId && p.semId !== filter.semId) continue;
      if (filter.view && p.view !== filter.view) continue;
      if (filter.entityId && p.entityId !== filter.entityId) continue;
      out.push(p);
    }
    return out;
  }
}

export const presenceService = new LivePresenceService();
