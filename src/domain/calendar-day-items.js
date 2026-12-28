/**
 * Domænelogik til flere uafhængige kalenderpunkter på samme dato og spor (`src/domain/calendar-day-items.js`).
 *
 * Lagringsprincip (fuldt bagudkompatibelt med Firestore & IndexedDB):
 * - Første punkt på `(iso, track)` ligger direkte på `dayObj[track]` (`title`, `category`, `status`, osv.).
 * - Eventuelle ekstra punkter samme dag på samme spor ligger i `dayObj[track].extraItems` (hvert punkt med eget `id`,
 *   kategori, målgruppe, klokkeslæt, Viggo-status og eget flerdages-spænd).
 * - Slettes første punkt, rykker næste punkt automatisk op som primærpost på `dayObj[track]`.
 */

import { formatUtcIso, parseIsoUtc } from './iso-date-utils.js';

let calItemSeq = 0;

/**
 * Genererer et unikt ID til et kalenderpunkt (deles på tværs af datoerne i punktets flerdages-spænd).
 * @returns {string}
 */
export function createCalendarDayItemId() {
  calItemSeq = (calItemSeq + 1) % 1000000;
  return `ci-${Date.now()}-${calItemSeq.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

/**
 * Returnerer alle aktive kalenderpunkter på en dato for et givet spor (`vih`, `vies` eller `kursus`).
 *
 * @param {any} dayObj
 * @param {'vih' | 'vies' | 'kursus'} [track='vih']
 * @returns {Array<any>}
 */
export function getCalendarTrackItems(dayObj, track = 'vih') {
  const raw = dayObj?.[track];
  if (!raw || typeof raw !== 'object' || raw._cleared) return [];

  /** @type {Array<any>} */
  const out = [];
  const primaryTitle = String(raw.title || '').trim();
  if (primaryTitle) {
    const { extraItems: _omitExtra, ...primary } = raw;
    out.push({ ...primary, title: primaryTitle });
  }

  if (Array.isArray(raw.extraItems)) {
    for (const ex of raw.extraItems) {
      if (!ex || typeof ex !== 'object' || ex._cleared) continue;
      const exTitle = String(ex.title || '').trim();
      if (!exTitle) continue;
      const { extraItems: _nested, ...cleanEx } = ex;
      out.push({ ...cleanEx, title: exTitle });
    }
  }

  return out;
}

/**
 * Skriver en liste af aktive punkter tilbage til `dayObj[track]` i kanonisk, bagudkompatibelt format.
 *
 * @param {Record<string, any>} dayObj
 * @param {'vih' | 'vies' | 'kursus'} track
 * @param {Array<any>} itemsList
 * @param {string} [nowIso]
 */
export function setCalendarTrackItemsOnDay(dayObj, track, itemsList, nowIso = new Date().toISOString()) {
  if (!dayObj || typeof dayObj !== 'object') return;
  const valid = (Array.isArray(itemsList) ? itemsList : [])
    .filter((it) => it && typeof it === 'object' && !it._cleared && String(it.title || '').trim())
    .map((it) => {
      const { extraItems: _omit, ...clean } = it;
      return {
        ...clean,
        _cleared: false,
        title: String(clean.title).trim(),
        viggo: clean.viggo || { synced: false, sig: '', by: '', at: '' },
        updatedAt: clean.updatedAt || nowIso
      };
    });

  if (valid.length === 0) {
    dayObj[track] = {
      _cleared: true,
      title: '',
      viggo: { synced: false, sig: '', by: '', at: '' },
      updatedAt: nowIso
    };
    return;
  }

  const [first, ...rest] = valid;
  dayObj[track] = {
    ...first,
    _cleared: false,
    updatedAt: nowIso,
    ...(rest.length > 0 ? { extraItems: rest } : {})
  };
}

/**
 * Afgør om et kalenderpunkt matcher et målpunkt (via `id` når tilgængeligt, ellers eksakt legacy-titel).
 *
 * @param {Record<string, any> | null | undefined} candidate
 * @param {{ id?: string | null, title?: string | null } | null | undefined} target
 * @returns {boolean}
 */
export function calendarItemsMatchTarget(candidate, target) {
  if (!candidate || !target) return false;
  const tId = String(target.id || '').trim();
  const cId = String(candidate.id || '').trim();
  if (tId && cId) return tId === cId;
  if (tId && !cId) return false;
  const cTitle = String(candidate.title || '').trim();
  const tTitle = String(target.title || '').trim();
  if (!cTitle || !tTitle || cTitle !== tTitle) return false;
  return !cId;
}

/**
 * Finder det sammenhængende flerdages-spænd omkring `anchorIso` for ét specifikt punkt på `track`
 * (selv når andre punkter ligger på nogle af de samme dage).
 *
 * @param {Record<string, any> | undefined} daysMap
 * @param {string} anchorIso
 * @param {'vih' | 'vies' | 'kursus'} [track='vih']
 * @param {{ id?: string | null, title?: string | null } | null} [targetItem=null]
 * @param {number} [maxRadiusDays=20]
 * @returns {{ origStartIso: string, origEndIso: string, dayCount: number }}
 */
export function detectContiguousEventSpanForItem(
  daysMap,
  anchorIso,
  track = 'vih',
  targetItem = null,
  maxRadiusDays = 20
) {
  const anchorDt = parseIsoUtc(anchorIso);
  if (!anchorDt || !daysMap) {
    return { origStartIso: anchorIso, origEndIso: anchorIso, dayCount: 1 };
  }
  const anchorItems = getCalendarTrackItems(daysMap[anchorIso], track);
  const effTarget = targetItem || anchorItems[0] || null;
  if (!effTarget || (!effTarget.id && !String(effTarget.title || '').trim())) {
    return { origStartIso: anchorIso, origEndIso: anchorIso, dayCount: 1 };
  }

  let origStartIso = anchorIso;
  let origEndIso = anchorIso;

  const backCursor = new Date(anchorDt.getTime());
  for (let i = 0; i < maxRadiusDays; i++) {
    backCursor.setUTCDate(backCursor.getUTCDate() - 1);
    const iso = formatUtcIso(backCursor);
    const items = getCalendarTrackItems(daysMap[iso], track);
    if (items.some((it) => calendarItemsMatchTarget(it, effTarget))) {
      origStartIso = iso;
    } else {
      break;
    }
  }

  const fwdCursor = new Date(anchorDt.getTime());
  for (let i = 0; i < maxRadiusDays; i++) {
    fwdCursor.setUTCDate(fwdCursor.getUTCDate() + 1);
    const iso = formatUtcIso(fwdCursor);
    const items = getCalendarTrackItems(daysMap[iso], track);
    if (items.some((it) => calendarItemsMatchTarget(it, effTarget))) {
      origEndIso = iso;
    } else {
      break;
    }
  }

  const s = parseIsoUtc(origStartIso);
  const e = parseIsoUtc(origEndIso);
  const dayCount = s && e ? Math.round((e.getTime() - s.getTime()) / 86400000) + 1 : 1;
  return { origStartIso, origEndIso, dayCount };
}

/**
 * Tilføjer, opdaterer eller sletter ét specifikt kalenderpunkt over `dates` (og rydder det fra `orphans`)
 * uden at overskrive eller slette andre kalenderpunkter, der ligger på de samme datoer!
 *
 * @param {{
 *   calDays: Record<string, any>,
 *   track: 'vih' | 'vies' | 'kursus',
 *   dates: string[],
 *   orphans: string[],
 *   cleanTitle: string,
 *   targetRef: { id?: string, title?: string } | null,
 *   appendNew: boolean,
 *   savedItemId: string,
 *   buildUpdatedItem: (prevItem: Record<string, any> | null, iso: string) => Record<string, any>,
 *   nowIso: string
 * }} params
 * @returns {{ removedEntries: Array<{ iso: string, data: Record<string, any> }> }}
 */
export function applySpanItemMutationOnCalendarDays({
  calDays,
  track,
  dates,
  orphans,
  cleanTitle,
  targetRef,
  appendNew,
  savedItemId,
  buildUpdatedItem,
  nowIso
}) {
  /** @type {Array<{ iso: string, data: Record<string, any> }>} */
  const removedEntries = [];

  // 1) Fjern KUN det redigerede punkt fra afkortede/flyttede rest-datoer (bevar øvrige punkter på datoen!)
  for (const oIso of orphans) {
    if (!calDays[oIso]) calDays[oIso] = {};
    const curList = getCalendarTrackItems(calDays[oIso], track);
    if (curList.length === 0) continue;
    const nextList = targetRef
      ? curList.filter((it) => !calendarItemsMatchTarget(it, targetRef))
      : curList.slice(1);
    setCalendarTrackItemsOnDay(calDays[oIso], track, nextList, nowIso);
  }

  // 2) Sletning (`!cleanTitle`): fjern kun det valgte punkt på `dates` og returnér de fjernede poster til Papirkurven
  if (!cleanTitle) {
    for (const iso of dates) {
      if (!calDays[iso]) calDays[iso] = {};
      const curList = getCalendarTrackItems(calDays[iso], track);
      if (curList.length === 0) {
        setCalendarTrackItemsOnDay(calDays[iso], track, [], nowIso);
        continue;
      }
      if (targetRef) {
        const hit = curList.find((it) => calendarItemsMatchTarget(it, targetRef));
        if (hit) removedEntries.push({ iso, data: hit });
        const kept = curList.filter((it) => !calendarItemsMatchTarget(it, targetRef));
        setCalendarTrackItemsOnDay(calDays[iso], track, kept, nowIso);
      } else {
        for (const it of curList) removedEntries.push({ iso, data: it });
        setCalendarTrackItemsOnDay(calDays[iso], track, [], nowIso);
      }
    }
    return { removedEntries };
  }

  // 3) Oprettelse eller opdatering på `dates`
  for (const iso of dates) {
    if (!calDays[iso]) calDays[iso] = {};
    const curList = getCalendarTrackItems(calDays[iso], track);

    if (appendNew) {
      const existingSameIdIdx = curList.findIndex((it) => it.id && it.id === savedItemId);
      const prev = existingSameIdIdx !== -1 ? curList[existingSameIdIdx] : null;
      const built = { ...buildUpdatedItem(prev, iso), id: savedItemId };
      if (existingSameIdIdx !== -1) {
        const nextList = [...curList];
        nextList[existingSameIdIdx] = built;
        setCalendarTrackItemsOnDay(calDays[iso], track, nextList, nowIso);
      } else {
        setCalendarTrackItemsOnDay(calDays[iso], track, [...curList, built], nowIso);
      }
      continue;
    }

    const matchIdx = targetRef ? curList.findIndex((it) => calendarItemsMatchTarget(it, targetRef)) : -1;
    if (matchIdx !== -1) {
      const prev = curList[matchIdx];
      const built = { ...buildUpdatedItem(prev, iso), id: prev.id || savedItemId };
      const nextList = [...curList];
      nextList[matchIdx] = built;
      setCalendarTrackItemsOnDay(calDays[iso], track, nextList, nowIso);
    } else if (!targetRef && curList.length > 0) {
      // Legacy-kald uden specifikt targetRef opdaterer primærpunktet (slot 0) og bevarer evt. ekstra punkter
      const prev = curList[0];
      const built = { ...buildUpdatedItem(prev, iso), id: prev.id || savedItemId };
      setCalendarTrackItemsOnDay(calDays[iso], track, [built, ...curList.slice(1)], nowIso);
    } else {
      // Datoen er ny i et udvidet flerdages-spænd -> tilføj punktet uden at slette andre punkter på datoen!
      const built = { ...buildUpdatedItem(null, iso), id: savedItemId };
      setCalendarTrackItemsOnDay(calDays[iso], track, [...curList, built], nowIso);
    }
  }

  return { removedEntries };
}
