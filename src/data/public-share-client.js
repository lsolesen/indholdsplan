/**
 * Letvægts-klient til offentlige, login-fri Elev- og Lærer-QR-delinger (`src/data/public-share-client.js`).
 * Gør det muligt for `#/elev/<shareId>` at hente og live-abonnere på ét delt dokument
 * helt uden at indlæse `store.js`, `sync-engine.js` eller lærer-appens øvrige moduler.
 */

import {
  buildPublicCourseShareDoc,
  buildPublicShortCourseShareDoc,
  buildPublicSpecialWeekShareDoc,
  normalizeShortCourseSharesMap
} from '../domain/student-share.js';
import { firebaseConfig, USE_FIREBASE } from '../firebase-config.js';
import { idbStorage } from './idb-storage.js';

/**
 * Henter og live-abonnerer på et enkelt offentligt delings-dokument (`/publicShares/{shareId}`)
 * uden login og uden at indlæse resten af lærer-appens data.
 *
 * @param {string} shareId
 * @param {(docData: import('../types.js').PublicShareDoc | null, status: 'loading' | 'ready' | 'not_found' | 'error') => void} onUpdate
 * @param {{ mode?: 'firebase' | 'local', existingDb?: any }} [options]
 * @returns {Promise<() => void>}
 */
export async function subscribeToPublicShareDoc(shareId, onUpdate, options = {}) {
  if (!shareId) {
    onUpdate(null, 'not_found');
    return () => {};
  }

  const effMode = options.mode || (USE_FIREBASE ? 'firebase' : 'local');

  if (effMode === 'firebase') {
    try {
      await idbStorage.open().catch(() => {});
      const { initializeApp, getApps } = await import('firebase/app');
      const fbStore = await import('firebase/firestore');
      const { getFirestore, doc, onSnapshot } = fbStore;
      const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
      const db = options.existingDb || getFirestore(app);
      const ref = doc(db, 'publicShares', shareId);

      // Vis evt. lokal cache med det samme mens skyen svarer
      const localCached = await idbStorage.getRecord('publicShares', shareId).catch(() => null);
      if (localCached) {
        onUpdate(localCached, 'ready');
      }

      const unsub = onSnapshot(
        ref,
        (snap) => {
          if (snap.exists()) {
            const data = /** @type {import('../types.js').PublicShareDoc} */ (snap.data());
            idbStorage.putRecord('publicShares', data).catch(() => {});
            onUpdate(data, 'ready');
          } else {
            onUpdate(null, 'not_found');
          }
        },
        (err) => {
          console.warn('Fejl ved læsning af offentligt elev-link:', err);
          if (!localCached) onUpdate(null, 'error');
        }
      );
      return () => {
        try {
          unsub();
        } catch {}
      };
    } catch (err) {
      console.warn('Kunne ikke starte Firebase til elev-link:', err);
      onUpdate(null, 'error');
      return () => {};
    }
  }

  await idbStorage.open().catch(() => {});

  const loadFromLocalIdb = async () => {
    const direct = await idbStorage.getRecord('publicShares', shareId);
    if (direct) return direct;

    // Fallback ved lokal test på samme browser
    const globals = await idbStorage.getRecord('globals', 'app_globals');
    const allSems = await idbStorage.getAllRecords('semesters');
    const teachers = globals?.teachers || [];
    const settings = globals?.settings || {};
    for (const sem of allSems || []) {
      for (const sw of sem.specialWeeks || []) {
        if (sw?.studentShare?.enabled && sw?.studentShare?.shareId === shareId) {
          const built = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, {
            audience: 'student'
          });
          if (built) await idbStorage.putRecord('publicShares', built);
          return built;
        }
        if (sw?.staffShare?.enabled && sw?.staffShare?.shareId === shareId) {
          const builtStaff = buildPublicSpecialWeekShareDoc(sem, sw, teachers, settings, {
            audience: 'staff'
          });
          if (builtStaff) await idbStorage.putRecord('publicShares', builtStaff);
          return builtStaff;
        }
      }
      for (const off of sem.offerings || []) {
        if (!off.archived && off?.studentShare?.enabled && off?.studentShare?.shareId === shareId) {
          const built = buildPublicCourseShareDoc(sem, off, teachers, settings);
          if (built) await idbStorage.putRecord('publicShares', built);
          return built;
        }
      }
    }
    const allShortYrs = await idbStorage.getAllRecords('shortCourseYears');
    for (const yrDoc of allShortYrs || []) {
      for (const sc of yrDoc.courses || []) {
        const shares = normalizeShortCourseSharesMap(sc.shares);
        for (const pKey of /** @type {const} */ (['schedule', 'lessons', 'ministry'])) {
          if (shares[pKey]?.enabled && shares[pKey]?.shareId === shareId) {
            const built = buildPublicShortCourseShareDoc(yrDoc, sc, pKey, teachers, settings);
            if (built) await idbStorage.putRecord('publicShares', built);
            return built;
          }
        }
      }
    }
    return null;
  };

  const initialDoc = await loadFromLocalIdb();
  onUpdate(initialDoc, initialDoc ? 'ready' : 'not_found');

  let active = true;
  /** @type {BroadcastChannel | null} */
  let bc = null;
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      bc = new BroadcastChannel('vih_indholdsplan_channel_v1');
      bc.onmessage = async (ev) => {
        if (!active) return;
        if (ev.data?.scope === 'public_share' && ev.data?.shareId === shareId) {
          const fresh = await loadFromLocalIdb();
          onUpdate(fresh, fresh ? 'ready' : 'not_found');
        }
      };
    } catch {
      bc = null;
    }
  }

  return () => {
    active = false;
    if (bc) {
      try {
        bc.close();
      } catch {}
    }
  };
}

export const publicShareClient = {
  /**
   * @param {string} shareId
   * @param {(docData: import('../types.js').PublicShareDoc | null, status: 'loading' | 'ready' | 'not_found' | 'error') => void} onUpdate
   */
  subscribeToPublicShareDoc(shareId, onUpdate) {
    return subscribeToPublicShareDoc(shareId, onUpdate);
  }
};
