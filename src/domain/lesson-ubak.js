/**
 * Ren domænelogik til varigheds-vægtet UBAK-beregning på fagenes lektionsplaner (src/domain/).
 * Vægter hver ikke-aflyst lektion efter dens faktiske klokkeslæt-varighed (fx 1,5 t. vs. 3,0 t. blokdag).
 */

/**
 * Udregner varighed i timer fra en tidsstreng som "10:20-11:50", "10.20–11.50" eller "08:45 - 10:15".
 *
 * @param {string | undefined | null} timeStr
 * @param {number} [fallbackHours=1.5]
 * @returns {{ hours: number, hasExplicitTime: boolean }}
 */
export function parseLessonDurationHours(timeStr, fallbackHours = 1.5) {
  const safeFallback = Number(fallbackHours) > 0 ? Number(fallbackHours) : 1.5;
  if (!timeStr || typeof timeStr !== 'string') {
    return { hours: safeFallback, hasExplicitTime: false };
  }
  const normalized = timeStr.replace(/[–—]/g, '-').replace(/\./g, ':');
  const m = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/.exec(normalized);
  if (!m) {
    return { hours: safeFallback, hasExplicitTime: false };
  }
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  const diffMin = endMin - startMin;
  if (Number.isNaN(diffMin) || diffMin <= 0 || diffMin > 16 * 60) {
    return { hours: safeFallback, hasExplicitTime: false };
  }
  return {
    hours: Math.round((diffMin / 60) * 100) / 100,
    hasExplicitTime: true
  };
}

/**
 * Tjekker om en lektionsgang er uden udfyldt indhold.
 *
 * @param {any} les
 * @returns {boolean}
 */
function isLessonContentEmpty(les) {
  if (!les) return true;
  const hasTitle = Boolean(String(les.title || '').trim());
  const hasContent = Boolean(String(les.content || '').trim());
  const hasSongs = Boolean(String(les.songs || '').trim());
  const hasLinks = Array.isArray(les.links) && les.links.length > 0;
  const hasAgenda = Array.isArray(les.agendaItems) && les.agendaItems.length > 0;
  return !hasTitle && !hasContent && !hasSongs && !hasLinks && !hasAgenda;
}

/**
 * @param {number} n
 * @returns {number}
 */
function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Beregner varigheds-vægtet UBAK-procent over hele lektionsplanen (samt separat for kun udfyldte gange).
 * Arkiverede, bænklagte og aflyste (manuelt eller via skema) lektioner udelades automatisk.
 *
 * @param {Array<any>} lessons
 * @param {{
 *   defaultUbakPct?: number,
 *   cancelledIds?: Set<string> | null,
 *   fallbackHours?: number
 * }} [options]
 * @returns {{
 *   activeCount: number,
 *   totalHours: number,
 *   ubakHours: number,
 *   weightedUbakPct: number,
 *   filledCount: number,
 *   filledTotalHours: number,
 *   filledUbakHours: number,
 *   filledWeightedUbakPct: number
 * }}
 */
export function calculateLessonPlanWeightedUbak(lessons, options = {}) {
  const defaultUbakPct = Math.max(0, Math.min(100, Number(options.defaultUbakPct ?? 20) || 0));
  const cancelledIds = options.cancelledIds instanceof Set ? options.cancelledIds : new Set();
  const fallbackHours = Number(options.fallbackHours) > 0 ? Number(options.fallbackHours) : 1.5;

  let activeCount = 0;
  let rawTotalHours = 0;
  let rawUbakHours = 0;

  let filledCount = 0;
  let rawFilledTotalHours = 0;
  let rawFilledUbakHours = 0;

  for (const les of lessons || []) {
    if (!les || les.archived || les.benched || les.cancelled) continue;
    if (les.id && cancelledIds.has(les.id)) continue;

    const { hours } = parseLessonDurationHours(les.time, fallbackHours);
    const rawPct =
      typeof les.ubakPct === 'number' && !Number.isNaN(les.ubakPct)
        ? les.ubakPct
        : les.ubakPct !== undefined && les.ubakPct !== '' && !Number.isNaN(Number(les.ubakPct))
          ? Number(les.ubakPct)
          : defaultUbakPct;
    const pct = Math.max(0, Math.min(100, rawPct));
    const lesUbakHours = hours * (pct / 100);

    activeCount += 1;
    rawTotalHours += hours;
    rawUbakHours += lesUbakHours;

    if (!isLessonContentEmpty(les)) {
      filledCount += 1;
      rawFilledTotalHours += hours;
      rawFilledUbakHours += lesUbakHours;
    }
  }

  return {
    activeCount,
    totalHours: round1(rawTotalHours),
    ubakHours: round1(rawUbakHours),
    weightedUbakPct:
      rawTotalHours > 0 ? round1((rawUbakHours / rawTotalHours) * 100) : round1(defaultUbakPct),
    filledCount,
    filledTotalHours: round1(rawFilledTotalHours),
    filledUbakHours: round1(rawFilledUbakHours),
    filledWeightedUbakPct:
      rawFilledTotalHours > 0
        ? round1((rawFilledUbakHours / rawFilledTotalHours) * 100)
        : round1(defaultUbakPct)
  };
}
