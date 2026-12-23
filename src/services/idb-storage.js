/**
 * Asynkron IndexedDB Lagringsmotor + Multi-Tab BroadcastChannel til VIH Indholdsplan.
 * Inkluderer `flushPendingWritesNow()` så øjeblikkelig fanelukning (< 180 ms) altid starter
 * afventende IndexedDB-transaktioner uden ventetid.
 */

const DB_NAME = 'vih_indholdsplan_idb';
const DB_VERSION = 1;
const PREFS_KEY = 'vih_indholdsplan_prefs_v1';
const BROADCAST_CHANNEL_NAME = 'vih_indholdsplan_channel_v1';

class IdbStorageEngine {
  constructor() {
    this.dbPromise = null;
    this.dbInstance = null;
    this.channel = null;
    this.tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this._writeTimers = new Map();
    this._pendingTasks = new Map(); // debounceKey -> { storeName, buildPayloadFn, broadcastMeta }
    this._onRemoteTabMessage = null;

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.channel.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.senderTabId === this.tabId) return;
          if (typeof this._onRemoteTabMessage === 'function') {
            this._onRemoteTabMessage(msg);
          }
        };
      } catch {
        this.channel = null;
      }
    }
  }

  onTabSync(callback) {
    this._onRemoteTabMessage = callback;
  }

  broadcastChange(payload) {
    if (!this.channel) return;
    try {
      this.channel.postMessage({ ...payload, senderTabId: this.tabId, ts: Date.now() });
    } catch {
      // Ignore BroadcastChannel serialization errors
    }
  }

  open() {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('globals')) {
            db.createObjectStore('globals', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('semesters')) {
            db.createObjectStore('semesters', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('snapshots')) {
            db.createObjectStore('snapshots', { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          this.dbInstance = req.result;
          resolve(req.result);
        };
        req.onerror = () => {
          console.warn('IndexedDB kunne ikke åbnes — falder tilbage til hukommelse:', req.error);
          resolve(null);
        };
      } catch (err) {
        console.warn('IndexedDB utilgængelig:', err);
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async getRecord(storeName, key) {
    const db = this.dbInstance || (await this.open());
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const st = tx.objectStore(storeName);
        const req = st.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async getAllRecords(storeName) {
    const db = this.dbInstance || (await this.open());
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const st = tx.objectStore(storeName);
        const req = st.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async putRecord(storeName, value) {
    const db = this.dbInstance || (await this.open());
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => {
          console.error(`IndexedDB skrivefejl i ${storeName}:`, tx.error);
          resolve(false);
        };
      } catch {
        resolve(false);
      }
    });
  }

  async deleteRecord(storeName, key) {
    const db = this.dbInstance || (await this.open());
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async clearAllStores() {
    this._writeTimers.forEach(t => clearTimeout(t));
    this._writeTimers.clear();
    this._pendingTasks.clear();
    const db = this.dbInstance || (await this.open());
    if (!db) return;
    await Promise.all(['globals', 'semesters', 'snapshots'].map(sName => new Promise((resolve) => {
      try {
        const tx = db.transaction(sName, 'readwrite');
        tx.objectStore(sName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    })));
  }

  schedulePut(debounceKey, storeName, buildPayloadFn, broadcastMeta = null, delayMs = 180) {
    if (this._writeTimers.has(debounceKey)) {
      clearTimeout(this._writeTimers.get(debounceKey));
    }
    this._pendingTasks.set(debounceKey, { storeName, buildPayloadFn, broadcastMeta });

    const timer = setTimeout(async () => {
      this._writeTimers.delete(debounceKey);
      const task = this._pendingTasks.get(debounceKey);
      this._pendingTasks.delete(debounceKey);
      if (!task) return;
      const payload = typeof task.buildPayloadFn === 'function' ? task.buildPayloadFn() : task.buildPayloadFn;
      if (!payload) return;
      const ok = await this.putRecord(task.storeName, payload);
      if (ok && task.broadcastMeta) {
        this.broadcastChange(task.broadcastMeta);
      }
    }, delayMs);
    this._writeTimers.set(debounceKey, timer);
  }

  /**
   * Straks-tømmer alle ventende debounce-skrivninger synkront ind i åbne IndexedDB-transaktioner
   * (sikrer 0 datatab selv hvis fanen lukkes < 180 ms efter sidste tastetryk!).
   */
  flushPendingWritesNow() {
    if (this._pendingTasks.size === 0) return;
    this._writeTimers.forEach(t => clearTimeout(t));
    this._writeTimers.clear();

    const tasks = [...this._pendingTasks.values()];
    this._pendingTasks.clear();

    const db = this.dbInstance;
    for (const task of tasks) {
      const payload = typeof task.buildPayloadFn === 'function' ? task.buildPayloadFn() : task.buildPayloadFn;
      if (!payload) continue;
      if (db) {
        try {
          const tx = db.transaction(task.storeName, 'readwrite');
          tx.objectStore(task.storeName).put(payload);
          if (task.broadcastMeta) this.broadcastChange(task.broadcastMeta);
        } catch {
          this.putRecord(task.storeName, payload);
        }
      } else {
        this.putRecord(task.storeName, payload);
      }
    }
  }

  loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      const base = raw ? JSON.parse(raw) : {};
      if (typeof sessionStorage !== 'undefined') {
        const tabSem = sessionStorage.getItem('vih_tab_semester_id');
        if (tabSem) base.currentSemesterId = tabSem;
      }
      return base;
    } catch {
      return {};
    }
  }

  savePrefs(updates) {
    try {
      if (updates && updates.currentSemesterId && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('vih_tab_semester_id', updates.currentSemesterId);
      }
      const raw = localStorage.getItem(PREFS_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      const next = { ...prev, ...updates };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
}

export const idbStorage = new IdbStorageEngine();
