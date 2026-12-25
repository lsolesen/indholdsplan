/**
 * Små, rene UTC-dato- og tidshjælpere til domænelaget (src/domain/).
 * Sikrer konsistent ISO-dato-parsing (YYYY-MM-DD) uden tidszone-skred og fjerner duplikeret datologik.
 */

const ISO_DATE_RE = /^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Parser en gyldig ISO-dato (YYYY-MM-DD) til en UTC Date (returnerer null ved ugyldige datoer som 2027-02-30).
 * @param {string | undefined | null} isoStr
 * @returns {Date | null}
 */
export function parseIsoUtc(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const trimmed = isoStr.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const isValid = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  return isValid ? dt : null;
}

/**
 * Formaterer en UTC Date som YYYY-MM-DD.
 * @param {Date} dt
 * @returns {string}
 */
export function formatUtcIso(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Udregner ISO 8601 ugenummer (1–53) fra en UTC Date.
 * @param {Date} dt
 * @returns {number}
 */
export function getIsoWeekFromUtcDate(dt) {
  const copy = new Date(dt.getTime());
  const dayNum = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  return Math.ceil(((copy.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/**
 * Parser "HH:MM" eller "HH.MM" til minutter siden midnat.
 * @param {string | undefined | null} timeStr
 * @returns {number | null}
 */
export function parseHmToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const clean = timeStr.trim().replace('.', ':');
  const m = /^(\d{1,2}):(\d{2})$/.exec(clean);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 24 || min < 0 || min > 59) return null;
  return h * 60 + min;
}
