import { getCalendarTrackItems } from './calendar-day-items.js';
/**
 * Ren domænelogik for semester- og årskalenderens 3 skarpe planlægningsstadier,
 * automatisk semester-datointerval samt flerdages spænd-håndtering (src/domain/).
 *
 * De 3 stadier:
 * 1. 'proposal'  (💡 Forslag)  — Idé eller prøvedato (inkl. "?" og "Evt."). Ikke i elevkalender, ikke i Viggo.
 * 2. 'planned'   (📅 Planlagt) — Placeret i arbejdsplanen (standard ved nyindtastning). Før endelig Viggo-lås.
 * 3. 'confirmed' (✅ Fastlagt) — Endeligt besluttet. Indgår i officiel elevkalender og Viggo-synkronisering.
 */

import { formatUtcIso, parseIsoUtc } from './iso-date-utils.js';

/**
 * Metadata for de 3 planlægningsstadier.
 * @type {Record<'proposal' | 'planned' | 'confirmed', {
 *   id: 'proposal' | 'planned' | 'confirmed',
 *   icon: string,
 *   label: string,
 *   shortLabel: string,
 *   hint: string
 * }>}
 */
export const CALENDAR_STATUS_META = {
  proposal: {
    id: 'proposal',
    icon: '💡',
    label: '💡 Forslag',
    shortLabel: 'Forslag',
    hint: 'Idé / prøvedato (ej i Viggo)'
  },
  planned: {
    id: 'planned',
    icon: '📅',
    label: '📅 Planlagt',
    shortLabel: 'Planlagt',
    hint: 'I arbejdsplanen (før Viggo)'
  },
  confirmed: {
    id: 'confirmed',
    icon: '✅',
    label: '✅ Fastlagt',
    shortLabel: 'Fastlagt',
    hint: 'Besluttet & klar til Viggo'
  }
};

/**
 * Tjekker om en titel tydeligt er formuleret som et spørgsmål / forslag ("?", "Evt.", "Forslag:").
 * @param {string | undefined | null} rawTitle
 * @returns {boolean}
 */
function hasProposalMarkerInTitle(rawTitle) {
  const t = String(rawTitle || '')
    .trim()
    .toLowerCase();
  if (!t) return false;
  return (
    t.includes('?') ||
    t.startsWith('evt.') ||
    t.startsWith('evt ') ||
    t.includes(' evt ') ||
    t.includes('- evt ') ||
    t.startsWith('forslag:') ||
    t.startsWith('forslag ')
  );
}

/**
 * Normaliserer enhver gemt status (inkl. legacy `'tentative'`) til én af de 3 skarpe stadier:
 * `'proposal' | 'planned' | 'confirmed'`.
 *
 * @param {string | undefined | null} rawStatus
 * @param {string | undefined | null} [rawTitle]
 * @returns {'proposal' | 'planned' | 'confirmed'}
 */
export function normalizeCalendarStatus(rawStatus, rawTitle = '') {
  if (rawStatus === 'proposal') return 'proposal';
  if (rawStatus === 'planned') return 'planned';
  if (rawStatus === 'confirmed') return 'confirmed';
  if (rawStatus === 'tentative') {
    return hasProposalMarkerInTitle(rawTitle) ? 'proposal' : 'planned';
  }
  return hasProposalMarkerInTitle(rawTitle) ? 'proposal' : 'confirmed';
}

/**
 * Udleder status når brugeren taster en titel direkte i en celle:
 * - Indeholder teksten "?" / "Evt." / "Forslag" -> `'proposal'`
 * - Findes der allerede en aktiv begivenhed på cellen -> bevar dens normaliserede status
 *   (dog løftes `'proposal'` til `'planned'` hvis brugeren netop har fjernet "?" / "Evt." fra teksten!)
 * - Helt ny indtastning i en tom celle -> `'planned'` (arbejdsplan).
 *
 * @param {string} rawTitle
 * @param {any} [existingItem]
 * @returns {'proposal' | 'planned' | 'confirmed'}
 */
export function inferTypedCalendarStatus(rawTitle, existingItem = null) {
  if (hasProposalMarkerInTitle(rawTitle)) {
    return 'proposal';
  }
  const hasExisting = Boolean(
    existingItem && !existingItem._cleared && String(existingItem.title || '').trim()
  );
  if (!hasExisting) {
    return 'planned';
  }
  const prevNorm = normalizeCalendarStatus(existingItem.status, existingItem.title);
  if (prevNorm === 'proposal' && hasProposalMarkerInTitle(existingItem.title)) {
    return 'planned';
  }
  return prevNorm;
}

/**
 * Rykker et kalenderpunkt ét skridt frem (eller roterer tilbage til Forslag hvis det allerede er Fastlagt
 * og `allowWrap` er true).
 *
 * @param {string | undefined | null} currentStatus
 * @param {string | undefined | null} [title]
 * @param {boolean} [allowWrap=false]
 * @returns {'proposal' | 'planned' | 'confirmed'}
 */
export function nextCalendarStatus(currentStatus, title = '', allowWrap = false) {
  const norm = normalizeCalendarStatus(currentStatus, title);
  if (norm === 'proposal') return 'planned';
  if (norm === 'planned') return 'confirmed';
  return allowWrap ? 'planned' : 'confirmed';
}

/**
 * Udleder fulde kalendermåneder (`startDate..endDate`) til Halvårskalenderen ud fra et aktivt semester,
 * og matcher mod kendte presets hvis muligt.
 *
 * @param {any} semester
 * @param {Array<{ id: string, start: string, end: string }>} [presets]
 * @returns {{ presetId: string, startDate: string, endDate: string }}
 */
export function inferSemesterCalendarRange(semester, presets = []) {
  const list = Array.isArray(presets) ? presets : [];
  if (semester?.id) {
    const byId = list.find((p) => p.id.toUpperCase() === String(semester.id).toUpperCase());
    if (byId) {
      return { presetId: byId.id, startDate: byId.start, endDate: byId.end };
    }
  }

  const sDt = parseIsoUtc(semester?.startDate || '');
  const eDt = parseIsoUtc(semester?.endDate || '');
  if (!sDt) {
    const fb = list.find((p) => p.id === 'F2027') || list[0];
    return fb
      ? { presetId: fb.id, startDate: fb.start, endDate: fb.end }
      : { presetId: 'F2027', startDate: '2027-01-01', endDate: '2027-06-30' };
  }

  const firstOfStartMonth = new Date(Date.UTC(sDt.getUTCFullYear(), sDt.getUTCMonth(), 1));
  const endRef = eDt && eDt >= sDt ? eDt : new Date(Date.UTC(sDt.getUTCFullYear(), sDt.getUTCMonth() + 5, 1));
  const lastOfEndMonth = new Date(Date.UTC(endRef.getUTCFullYear(), endRef.getUTCMonth() + 1, 0));

  const startDate = formatUtcIso(firstOfStartMonth);
  const endDate = formatUtcIso(lastOfEndMonth);
  const matched = list.find((p) => p.start === startDate && p.end === endDate);

  return {
    presetId: matched ? matched.id : 'custom',
    startDate,
    endDate
  };
}

/**
 * Finder det fulde sammenhængende spænd (`origStartIso..origEndIso`) omkring `anchorIso`,
 * hvor samme titel optræder på de tilstødende dage på `track`.
 *
 * @param {Record<string, any> | undefined} daysMap
 * @param {string} anchorIso
 * @param {'vih' | 'vies' | 'kursus'} [track='vih']
 * @param {number} [maxRadiusDays=20]
 * @returns {{ origStartIso: string, origEndIso: string, dayCount: number }}
 */
export function detectContiguousEventSpan(daysMap, anchorIso, track = 'vih', maxRadiusDays = 20) {
  const anchorDt = parseIsoUtc(anchorIso);
  if (!anchorDt || !daysMap) {
    return { origStartIso: anchorIso, origEndIso: anchorIso, dayCount: 1 };
  }
  const curItem = daysMap[anchorIso]?.[track];
  const title = !curItem?._cleared ? String(curItem?.title || '').trim() : '';
  if (!title) {
    return { origStartIso: anchorIso, origEndIso: anchorIso, dayCount: 1 };
  }

  let origStartIso = anchorIso;
  let origEndIso = anchorIso;

  const backCursor = new Date(anchorDt.getTime());
  for (let i = 0; i < maxRadiusDays; i++) {
    backCursor.setUTCDate(backCursor.getUTCDate() - 1);
    const iso = formatUtcIso(backCursor);
    const prev = daysMap[iso]?.[track];
    if (prev && !prev._cleared && String(prev.title || '').trim() === title) {
      origStartIso = iso;
    } else {
      break;
    }
  }

  const fwdCursor = new Date(anchorDt.getTime());
  for (let i = 0; i < maxRadiusDays; i++) {
    fwdCursor.setUTCDate(fwdCursor.getUTCDate() + 1);
    const iso = formatUtcIso(fwdCursor);
    const nxt = daysMap[iso]?.[track];
    if (nxt && !nxt._cleared && String(nxt.title || '').trim() === title) {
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
 * Udregner hvilke datoer fra et oprindeligt flerdages-spænd (`origStartIso..origEndIso`),
 * der ikke længere er dækket af det nye spænd (`newStartIso..newEndIso`) og derfor skal ryddes.
 *
 * @param {string} origStartIso
 * @param {string} origEndIso
 * @param {string} newStartIso
 * @param {string} newEndIso
 * @returns {string[]}
 */
export function computeOrphanedSpanDates(origStartIso, origEndIso, newStartIso, newEndIso) {
  const oS = parseIsoUtc(origStartIso);
  const oE = parseIsoUtc(origEndIso);
  if (!oS || !oE || oE < oS) return [];

  const effNewStart = newStartIso || origStartIso;
  const effNewEnd = newEndIso && newEndIso >= effNewStart ? newEndIso : effNewStart;
  /** @type {any[]} */
  const orphans = [];

  const cursor = new Date(oS.getTime());
  let guard = 0;
  while (cursor <= oE && guard < 62) {
    const iso = formatUtcIso(cursor);
    if (iso < effNewStart || iso > effNewEnd) {
      orphans.push(iso);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return orphans;
}

/**
 * Optæller fordelingen af `proposal`, `planned` og `confirmed` samt tværgående sammenfald
 * i det valgte datointerval. Sammenhængende flerdages-begivenheder med samme titel tælles
 * både som dage og som unikke forløb (`events`).
 *
 * @param {Record<string, any> | undefined} daysMap
 * @param {string[]} rangeDates
 * @param {'vih' | 'vies' | 'kursus'} [track='vih']
 * @param {number} [unplacedDrawerCount=0]
 * @returns {import('../types.js').CalendarRangeStatusSummary}
 */
export function summarizeCalendarRangeStatuses(daysMap, rangeDates, track = 'vih', unplacedDrawerCount = 0) {
  const days = daysMap || {};
  let proposalDays = 0;
  let plannedDays = 0;
  let confirmedDays = 0;
  let proposalEvents = 0;
  let plannedEvents = 0;
  let confirmedEvents = 0;
  let overlapDays = 0;

  /** @type {Set<string>} */
  let prevSigs = new Set();

  for (const iso of rangeDates || []) {
    const dObj = days[iso] || {};
    const vihOk = getCalendarTrackItems(dObj, 'vih').length > 0;
    const viesOk = getCalendarTrackItems(dObj, 'vies').length > 0;
    const kursusOk = getCalendarTrackItems(dObj, 'kursus').length > 0;
    const coordOk = Boolean(String(dObj.coordNote || '').trim());

    if ((vihOk ? 1 : 0) + (viesOk ? 1 : 0) + (kursusOk ? 1 : 0) >= 2 || coordOk) {
      overlapDays += 1;
    }

    const trackItems = getCalendarTrackItems(dObj, track);
    if (trackItems.length === 0) {
      prevSigs = new Set();
      continue;
    }

    /** @type {Set<string>} */
    const nextSigs = new Set();
    for (const item of trackItems) {
      const title = item.title;
      const st = normalizeCalendarStatus(item.status, title);
      const sig = `${st}::${item.id || title}`;
      const isNewEvent = !prevSigs.has(sig);
      nextSigs.add(sig);

      if (st === 'proposal') {
        proposalDays += 1;
        if (isNewEvent) proposalEvents += 1;
      } else if (st === 'planned') {
        plannedDays += 1;
        if (isNewEvent) plannedEvents += 1;
      } else {
        confirmedDays += 1;
        if (isNewEvent) confirmedEvents += 1;
      }
    }
    prevSigs = nextSigs;
  }

  return {
    proposalDays,
    plannedDays,
    confirmedDays,
    proposalEvents,
    plannedEvents,
    confirmedEvents,
    unplacedDrawerCount: Math.max(0, Number(unplacedDrawerCount) || 0),
    overlapDays
  };
}

/**
 * Udregner hjælpe-datointervaller til hurtigknapper i kalender-modalen (Weekend Fre–Søn eller Uge Man–Fre).
 * @param {string} anchorIso
 * @param {'single' | 'weekend' | 'workweek' | 'plus1'} preset
 * @param {string} [currentEndIso]
 * @returns {{ startIso: string, endIso: string }}
 */
export function computeQuickSpanDates(anchorIso, preset, currentEndIso = '') {
  const dt = parseIsoUtc(anchorIso);
  if (!dt) return { startIso: anchorIso, endIso: anchorIso };

  if (preset === 'single') {
    return { startIso: anchorIso, endIso: anchorIso };
  }
  if (preset === 'plus1') {
    const baseEnd =
      parseIsoUtc(currentEndIso && currentEndIso >= anchorIso ? currentEndIso : anchorIso) || dt;
    const nxt = new Date(baseEnd.getTime());
    nxt.setUTCDate(nxt.getUTCDate() + 1);
    return { startIso: anchorIso, endIso: formatUtcIso(nxt) };
  }

  const dow = dt.getUTCDay() || 7; // 1=Man..7=Søn
  const monday = new Date(dt.getTime());
  monday.setUTCDate(dt.getUTCDate() - (dow - 1));

  if (preset === 'workweek') {
    const friday = new Date(monday.getTime());
    friday.setUTCDate(monday.getUTCDate() + 4);
    return { startIso: formatUtcIso(monday), endIso: formatUtcIso(friday) };
  }

  // 'weekend' -> Fre..Søn i samme ISO-uge
  const friday = new Date(monday.getTime());
  friday.setUTCDate(monday.getUTCDate() + 4);
  const sunday = new Date(monday.getTime());
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { startIso: formatUtcIso(friday), endIso: formatUtcIso(sunday) };
}
