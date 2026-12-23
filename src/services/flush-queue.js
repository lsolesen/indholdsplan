import { idbStorage } from './idb-storage.js';

const activeFlushers = new Set();

export function registerPendingFlush(fn) {
  activeFlushers.add(fn);
  return () => activeFlushers.delete(fn);
}

export function clearFlushers() {
  activeFlushers.clear();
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
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => flushAllPendingSaves({ flushIdbNow: true }));
  window.addEventListener('pagehide', () => flushAllPendingSaves({ flushIdbNow: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAllPendingSaves({ flushIdbNow: true });
  });
}
