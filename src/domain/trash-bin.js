/**
 * Ren domænemotor til universel Papirkurv & Fortryd (`src/domain/trash-bin.js`).
 * Sikrer at slettede eller ryddede elementer gemmes i en gendannelseskø (`MAX_TRASH_ITEMS`) med fuldt payload
 * og kan flettes på tværs af kolleger uden datatab.
 */

import { structuredCloneSafe } from './clone-utils.js';

const MAX_TRASH_ITEMS = 80;

/** @type {Record<string, string>} */
const TRASH_KIND_LABELS = {
  offering: '📚 Fag',
  lesson: '📖 Lektion',
  practice_story: '✍️ Praksisfortælling',
  course_todo: '☑️ Fag-opgave',
  offering_revision: '🕒 Fag-version',
  special_week: '✈️ Rejse / Temauge / Særlig dag',
  sub_track: '🔀 Spor på rejse/temauge',
  schedule_proposal: '💡 Skemaeksempel',
  week_override: '🗓️ Ugeskema-tilpasning',
  schedule_blocks: '🧱 Skemabrik(ker)',
  checklist_item: '👌 Kalendertjekliste',
  period: '📅 Periode',
  flyttedag: '🔁 Flyttedag',
  cross_theme: '🧭 Tværgående tema',
  holiday: '🎉 Helligdag',
  calendar_event: '🗓️ Kalenderbegivenhed',
  calendar_proposal: '💡 Kalenderforslag',
  annual_course: '📜 Årsplan-kursus',
  annual_proposal: '📜 Årsplan-scenarie',
  short_course: '☀️ Kort kursus'
};

/**
 * Opretter en ny papirkurvspost og lægger den forrest i `hostObj.trashBin`.
 *
 * @param {any} hostObj
 * @param {{
 *   kind: string,
 *   title: string,
 *   subtitle?: string,
 *   payload: any,
 *   userMeta?: { email?: string, name?: string, initials?: string },
 *   nowIso?: string
 * }} entryInput
 * @returns {import('../types.js').TrashEntry | null}
 */
export function recordTrashItem(
  hostObj,
  { kind, title, subtitle = '', payload, userMeta = {}, nowIso = '' }
) {
  if (!hostObj || typeof hostObj !== 'object' || payload === undefined) return null;
  if (!Array.isArray(hostObj.trashBin)) {
    hostObj.trashBin = [];
  }
  const ts = nowIso || new Date().toISOString();
  /** @type {import('../types.js').TrashEntry} */
  const entry = {
    id: `trash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind,
    kindLabel: TRASH_KIND_LABELS[kind] || 'Element',
    title: String(title || 'Uden titel').trim() || 'Uden titel',
    subtitle: String(subtitle || '').trim(),
    deletedAt: ts,
    deletedBy: userMeta.email || 'ukendt@vih.dk',
    deletedByName: userMeta.name || userMeta.email || 'Ukendt',
    deletedByInitials: userMeta.initials || '??',
    payload: structuredCloneSafe(payload)
  };

  hostObj.trashBin = [entry, ...hostObj.trashBin].slice(0, MAX_TRASH_ITEMS);
  return entry;
}

/**
 * Fjerner en tombstone fra `holderObj.deletedIds`, så et gendannet element ikke filtreres fra ved næste sky-sync.
 *
 * @param {any} holderObj
 * @param {string | undefined | null} restoredEntityId
 */
export function clearTombstoneForRestore(holderObj, restoredEntityId) {
  if (!holderObj || !restoredEntityId || !holderObj.deletedIds) return;
  delete holderObj.deletedIds[String(restoredEntityId)];
}

/**
 * Fletter to `trashBin`-lister på tværs af enheder/kolleger (nyeste øverst, maks. `MAX_TRASH_ITEMS`).
 *
 * @param {Array<any> | undefined} remoteTrash
 * @param {Array<any> | undefined} localTrash
 * @param {Record<string, string>} [deletedIds]
 * @returns {Array<import('../types.js').TrashEntry>}
 */
export function mergeTrashBinsGranular(remoteTrash, localTrash, deletedIds = {}) {
  const map = new Map();
  for (const item of [...(remoteTrash || []), ...(localTrash || [])]) {
    if (!item || !item.id) continue;
    const delTs = deletedIds[item.id];
    if (delTs && delTs >= (item.deletedAt || '')) continue;
    const prev = map.get(item.id);
    if (!prev || (item.deletedAt || '') >= (prev.deletedAt || '')) {
      map.set(item.id, structuredCloneSafe(item));
    }
  }
  return [...map.values()]
    .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''))
    .slice(0, MAX_TRASH_ITEMS);
}

/**
 * Udskiller tunge `payload`-objekter fra `trashBin`-listen før skrivning til Firestore-topdokumenter.
 * @param {Array<any> | undefined} trashList
 * @returns {Array<Record<string, any>>}
 */
export function stripTrashPayloadsForDoc(trashList) {
  if (!Array.isArray(trashList)) return [];
  return trashList
    .filter((item) => item && item.id)
    .slice(0, MAX_TRASH_ITEMS)
    .map(({ payload, _payloadPersisted, ...headerOnly }) => ({
      ...headerOnly,
      hasExternalPayload: Boolean(payload !== undefined || headerOnly.hasExternalPayload)
    }));
}
