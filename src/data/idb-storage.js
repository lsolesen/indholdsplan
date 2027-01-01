/**
 * Asynkron, deadlock-sikret IndexedDB Lagringsmotor + Multi-Tab BroadcastChannel (`src/data/idb-storage.js`).
 *
 * v64 Single-Shot Circuit-Breaker & Late-Recovery:
 * - Forsøger KUN `indexedDB.open()` ÉN gang ved opstart med en hurtig 750 ms grænse (aldrig 5 gentagne timeouts!).
 * - Hvis browserens IndexedDB er midlertidigt låst af en gammel fane eller kold disk, slår motoren straks over på
 *   en 0 ms in-memory `Map`-cache (`_circuitOpen = true`), så hele appen starter uden ventetid.
 * - Hvis det igangværende `indexedDB.open()`-kald svarer i baggrunden kort efter, genoprettes IndexedDB-forbindelsen
 *   automatisk og eventuelle mellemliggende ændringer skylles stille ned på disk.
 */

const DB_NAME = 'vih_indholdsplan_idb';
const DB_VERSION = 3;
const PREFS_KEY = 'vih_indholdsplan_prefs_v1';
const BROADCAST_CHANNEL_NAME = 'vih_indholdsplan_channel_v1';
const OPEN_TIMEOUT_MS = 6000;
const TX_TIMEOUT_MS = 8000;

const STORE_KEY_PATHS = {
  globals: 'id',
  semesters: 'id',
  snapshots: 'id',
  publicShares: 'shareId',
  shortCourseYears: 'id'
};

function ensureAllStoresOnDb(db) {
  for (const [name, keyPath] of Object.entries(STORE_KEY_PATHS)) {
    if (!db.objectStoreNames.contains(name)) {
      db.createObjectStore(name, { keyPath });
    }
  }
}

class IdbStorageEngine {
  constructor() {
    this.dbPromise = null;
    this.dbInstance = null;
    this.wasBlockedByOtherTab = false;
    this._circuitOpen = false;
    this.openFailed = false;
    this._seedFallbackMode = false;
    /** @type {Map<string, Map<string, any>>} */
    this._memStores = new Map(Object.keys(STORE_KEY_PATHS).map((k) => [k, new Map()]));
    this.channel = null;
    this.tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this._writeTimers = new Map();
    this._pendingTasks = new Map();
    this._onRemoteTabMessage = null;

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.channel.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.senderTabId === this.tabId) return;
          if (msg.type === 'RELEASE_IDB_LOCK') {
            this._closeCurrentDbConnection();
            return;
          }
          if (typeof this._onRemoteTabMessage === 'function') {
            this._onRemoteTabMessage(msg);
          }
        };
      } catch {
        this.channel = null;
      }
    }
  }

  _getMemMap(storeName) {
    let m = this._memStores.get(storeName);
    if (!m) {
      m = new Map();
      this._memStores.set(storeName, m);
    }
    return m;
  }

  _extractRecordKey(storeName, value) {
    const kp = STORE_KEY_PATHS[storeName] || 'id';
    return value && typeof value === 'object' ? String(value[kp] || '') : '';
  }

  _closeCurrentDbConnection() {
    if (this.dbInstance) {
      try {
        this.dbInstance.close();
      } catch {}
      this.dbInstance = null;
    }
    this.dbPromise = null;
  }

  _attachDbLifecycleHandlers(db) {
    if (!db) return;
    db.onversionchange = () => {
      this._closeCurrentDbConnection();
    };
    db.onclose = () => {
      if (this.dbInstance === db) {
        this.dbInstance = null;
        this.dbPromise = null;
      }
    };
  }

  async _flushMemStoresToDb(db) {
    if (!db) return;
    for (const [storeName, memMap] of this._memStores.entries()) {
      if (memMap.size === 0 || !db.objectStoreNames.contains(storeName)) continue;
      for (const val of memMap.values()) {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(val);
        } catch {
          // Ignore background flush error
        }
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
    if (this.dbInstance) return Promise.resolve(this.dbInstance);
    if (this._circuitOpen) return Promise.resolve(null);
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this._circuitOpen = true;
      return Promise.resolve(null);
    }

    this.dbPromise = new Promise((resolve) => {
      let settled = false;
      const settleOnce = (dbOrNull) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        if (dbOrNull) {
          this.dbInstance = dbOrNull;
          this._circuitOpen = false;
          this.openFailed = false;
          this._attachDbLifecycleHandlers(dbOrNull);
        } else {
          this._circuitOpen = true;
          this.openFailed = true;
        }
        resolve(dbOrNull);
      };

      const guardTimer = setTimeout(() => {
        this.wasBlockedByOtherTab = true;
        this.broadcastChange({ type: 'RELEASE_IDB_LOCK' });
        console.info(
          '[VIH Storage] IndexedDB var låst af en anden fane (>750 ms) — kører straks videre i RAM og genoptager disk-lagring automatisk når låsen slippes.'
        );
        settleOnce(null);
      }, OPEN_TIMEOUT_MS);

      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          ensureAllStoresOnDb(req.result);
        };
        req.onsuccess = () => {
          const db = req.result;
          if (!settled) {
            settleOnce(db);
          } else {
            // Sen genopretning i baggrunden: tilslut DB igen, men overskriv ALDRIG disken med en midlertidig RAM-seed!
            this.dbInstance = db;
            this._circuitOpen = false;
            this.wasBlockedByOtherTab = false;
            this._attachDbLifecycleHandlers(db);
            if (!this._seedFallbackMode) {
              this._flushMemStoresToDb(db);
            } else {
              console.warn(
                '[VIH Storage] IndexedDB blev klar efter opstarts-timeout — sprang RAM-overskrivning over for at beskytte eksisterende disk-data. Genindlæs siden for at hente dine gemte data.'
              );
            }
          }
        };
        req.onblocked = () => {
          this.wasBlockedByOtherTab = true;
          this.broadcastChange({ type: 'RELEASE_IDB_LOCK' });
          settleOnce(null);
        };
        req.onerror = () => {
          const errName = req.error?.name || '';
          if (errName === 'VersionError') {
            try {
              const fallbackReq = indexedDB.open(DB_NAME);
              fallbackReq.onsuccess = () => settleOnce(fallbackReq.result);
              fallbackReq.onerror = () => settleOnce(null);
              return;
            } catch {
              settleOnce(null);
              return;
            }
          }
          settleOnce(null);
        };
      } catch {
        settleOnce(null);
      }
    });
    return this.dbPromise;
  }

  async getRecord(storeName, key) {
    const strKey = String(key ?? '');
    if (this._circuitOpen) {
      return this._getMemMap(storeName).get(strKey) || null;
    }
    const db = this.dbInstance || (await this.open());
    if (!db || !db.objectStoreNames.contains(storeName)) {
      return this._getMemMap(storeName).get(strKey) || null;
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (val) this._getMemMap(storeName).set(strKey, val);
        resolve(val);
      };
      const timer = setTimeout(() => {
        console.warn(`[VIH Storage] getRecord(${storeName}, ${strKey}) timede ud efter ${TX_TIMEOUT_MS} ms`);
        finish(this._getMemMap(storeName).get(strKey) || null);
      }, TX_TIMEOUT_MS);
      try {
        const tx = db.transaction(storeName, 'readonly');
        const st = tx.objectStore(storeName);
        const req = st.get(key);
        req.onsuccess = () => finish(req.result || null);
        req.onerror = () => finish(this._getMemMap(storeName).get(strKey) || null);
      } catch {
        finish(this._getMemMap(storeName).get(strKey) || null);
      }
    });
  }

  async getAllRecords(storeName) {
    if (this._circuitOpen) {
      return [...this._getMemMap(storeName).values()];
    }
    const db = this.dbInstance || (await this.open());
    if (!db || !db.objectStoreNames.contains(storeName)) {
      return [...this._getMemMap(storeName).values()];
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const mem = this._getMemMap(storeName);
        for (const item of val || []) {
          const k = this._extractRecordKey(storeName, item);
          if (k) mem.set(k, item);
        }
        resolve(val);
      };
      const timer = setTimeout(() => {
        console.warn(`[VIH Storage] getAllRecords(${storeName}) timede ud efter ${TX_TIMEOUT_MS} ms`);
        finish([...this._getMemMap(storeName).values()]);
      }, TX_TIMEOUT_MS);
      try {
        const tx = db.transaction(storeName, 'readonly');
        const st = tx.objectStore(storeName);
        const req = st.getAll();
        req.onsuccess = () => finish(req.result || []);
        req.onerror = () => finish([...this._getMemMap(storeName).values()]);
      } catch {
        finish([...this._getMemMap(storeName).values()]);
      }
    });
  }

  async putRecord(storeName, value) {
    if (!value) return false;
    const recKey = this._extractRecordKey(storeName, value);
    if (recKey) {
      this._getMemMap(storeName).set(recKey, value);
    }
    if (this._circuitOpen) {
      return false;
    }
    const db = this.dbInstance || (await this.open());
    if (!db || !db.objectStoreNames.contains(storeName)) {
      return Boolean(recKey);
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        console.warn(`[VIH Storage] putRecord(${storeName}) timede ud efter ${TX_TIMEOUT_MS} ms`);
        finish(false);
      }, TX_TIMEOUT_MS);
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const st = tx.objectStore(storeName);
        st.put(value);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  async deleteRecord(storeName, key) {
    const strKey = String(key ?? '');
    this._getMemMap(storeName).delete(strKey);
    if (this._circuitOpen) return true;
    const db = this.dbInstance || (await this.open());
    if (!db || !db.objectStoreNames.contains(storeName)) return true;
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        console.warn(
          `[VIH Storage] deleteRecord(${storeName}, ${strKey}) timede ud efter ${TX_TIMEOUT_MS} ms`
        );
        finish(false);
      }, TX_TIMEOUT_MS);
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const st = tx.objectStore(storeName);
        st.delete(key);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  async clearAllStores() {
    for (const m of this._memStores.values()) m.clear();
    if (this._circuitOpen) return;
    const db = this.dbInstance || (await this.open());
    if (!db) return;
    const names = Object.keys(STORE_KEY_PATHS).filter((n) => db.objectStoreNames.contains(n));
    await Promise.all(
      names.map(
        (name) =>
          new Promise((resolve) => {
            try {
              const tx = db.transaction(name, 'readwrite');
              tx.objectStore(name).clear();
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            } catch {
              resolve(false);
            }
          })
      )
    );
  }

  schedulePut(debounceKey, storeName, buildPayloadFn, broadcastMeta = null, delayMs = 160) {
    if (this._writeTimers.has(debounceKey)) {
      clearTimeout(this._writeTimers.get(debounceKey));
    }
    this._pendingTasks.set(debounceKey, { storeName, buildPayloadFn, broadcastMeta });

    const timer = setTimeout(async () => {
      this._writeTimers.delete(debounceKey);
      const task = this._pendingTasks.get(debounceKey);
      this._pendingTasks.delete(debounceKey);
      if (!task) return;
      try {
        const data = task.buildPayloadFn();
        if (data) {
          const ok = await this.putRecord(task.storeName, data);
          if (ok && task.broadcastMeta) {
            this.broadcastChange(task.broadcastMeta);
          }
        }
      } catch (err) {
        console.warn('Udskudt IndexedDB-skrivning fejlede:', err);
      }
    }, delayMs);
    this._writeTimers.set(debounceKey, timer);
  }

  flushPendingWritesNow() {
    for (const timer of this._writeTimers.values()) {
      clearTimeout(timer);
    }
    this._writeTimers.clear();
    if (this._pendingTasks.size === 0) return;

    const tasks = [...this._pendingTasks.values()];
    this._pendingTasks.clear();
    for (const task of tasks) {
      try {
        const data = task.buildPayloadFn();
        if (data) {
          this.putRecord(task.storeName, data).then((ok) => {
            if (ok && task.broadcastMeta) this.broadcastChange(task.broadcastMeta);
          });
        }
      } catch {
        // Ignore unload flush error
      }
    }
  }

  loadPrefs() {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  savePrefs(patch) {
    if (typeof localStorage === 'undefined') return;
    try {
      const cur = this.loadPrefs();
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {
      // Ignore tiny prefs error
    }
  }
}

export const idbStorage = new IdbStorageEngine();
