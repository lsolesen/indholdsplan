/**
 * Ren dyb kloningshjælper uden browser- eller database-afhængigheder (src/domain/).
 * Deles mellem både domænemotorer (semester-importer) og data-/synkroniseringslaget.
 */

/**
 * @template T
 * @param {T} val
 * @returns {T}
 */
export function structuredCloneSafe(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(val);
    } catch {
      return JSON.parse(JSON.stringify(val));
    }
  }
  return JSON.parse(JSON.stringify(val));
}
