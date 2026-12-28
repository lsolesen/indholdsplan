/**
 * Små, rene tidshjælpere til det visuelle skema (src/domain/).
 * Deles mellem side-om-side layout, skemaeditoren, print-renderer og præsentations-overlays.
 */

/**
 * Konverterer "HH:MM" (eller "HH.MM") til minutter siden midnat.
 * @param {string | undefined | null} t
 * @returns {number}
 */
export function timeToMinutes(t) {
  const parts = String(t || '08:00')
    .replace('.', ':')
    .split(':')
    .map(Number);
  const h = Number.isNaN(parts[0]) ? 8 : parts[0];
  const m = Number.isNaN(parts[1]) ? 0 : parts[1];
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

/**
 * Konverterer minutter siden midnat til "HH:MM".
 * @param {number} totalMin
 * @returns {string}
 */
export function minutesToTime(totalMin) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(Number(totalMin) || 0)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Afrunder minutter til nærmeste 5-minutters interval.
 * @param {number} min
 * @returns {number}
 */
export function snap5(min) {
  return Math.round((Number(min) || 0) / 5) * 5;
}

/**
 * Afrunder minutter til nærmeste kvarter (15 min).
 * @param {number} min
 * @returns {number}
 */
export function snap15(min) {
  return Math.round((Number(min) || 0) / 15) * 15;
}
