import { idbStorage } from '../data/idb-storage.js';

const activeFlushers = new Set();
/** @type {Map<string, () => void>} */
const keyedFlushers = new Map();

/**
 * Registrerer en pending save-flusher. Angives `scopeKey`, erstattes evt. tidligere flusher
 * på samme nøgle automatisk, så interne re-renders aldrig ophober gamle DOM-closures i RAM!
 *
 * @param {() => void} fn
 * @param {string | null} [scopeKey=null]
 * @returns {() => void}
 */
export function registerPendingFlush(fn, scopeKey = null) {
  if (scopeKey) {
    const prev = keyedFlushers.get(scopeKey);
    if (prev) activeFlushers.delete(prev);
    keyedFlushers.set(scopeKey, fn);
  }
  activeFlushers.add(fn);
  return () => {
    activeFlushers.delete(fn);
    if (scopeKey && keyedFlushers.get(scopeKey) === fn) {
      keyedFlushers.delete(scopeKey);
    }
  };
}

export function flushAllPendingSaves({ flushIdbNow = false } = {}) {
  for (const fn of [...activeFlushers]) {
    try {
      fn();
    } catch (err) {
      console.error('Fejl under flush af ugemte ændringer:', err);
    }
  }
  if (flushIdbNow) {
    idbStorage.flushPendingWritesNow();
  }
}

export function flushAndClearFlushers() {
  flushAllPendingSaves();
  activeFlushers.clear();
  keyedFlushers.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => flushAllPendingSaves({ flushIdbNow: true }));
  window.addEventListener('pagehide', () => flushAllPendingSaves({ flushIdbNow: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAllPendingSaves({ flushIdbNow: true });
  });
  // Én samlet global outside-click handler for alle `.more-menu-wrap` dropdowns i hele appen (nul listener-lækage!)
  document.addEventListener('click', (e) => {
    const target = /** @type {Node | null} */ (e.target);
    document.querySelectorAll('.more-menu-dropdown:not(.hidden)').forEach((dd) => {
      const wrap = dd.closest('.more-menu-wrap');
      if (!wrap || !target || !wrap.contains(target)) {
        dd.classList.add('hidden');
      }
    });
  });
}
