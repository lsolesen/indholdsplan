import { getCalendarTrackItems } from './calendar-day-items.js';
/**
 * Ren domænelogik for 2-vejs broen mellem 🗓️ Semester- & Årskalender og
 * resten af Indholdsplanen (✈️ Rejser, Temauger & Særlige dage, ⚙️ Fridage/Alt. program & 📆 Ugeskemaer).
 *
 * Sikrer én sammenhængende planlægningsmodel uden dobbeltindtastning eller skjulte særforløb.
 */

import { normalizeCalendarStatus } from './calendar-status.js';
import { formatUtcIso, getIsoWeekFromUtcDate, parseIsoUtc } from './iso-date-utils.js';

const DAY_KEYS_BY_UTC_DOW = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'];

/**
 * Fjerner uge-præfiks som "Uge 9 — " når en temauge/rejseuge vises på en konkret dato i kalenderen.
 * @param {string | undefined | null} rawTitle
 * @returns {string}
 */
export function cleanSpecialWeekCalendarTitle(rawTitle) {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/^Uge\s*\d+\s*[—–-]\s*/i, '').trim() || trimmed;
}

/**
 * @param {any} rawEntry
 * @returns {{ mode: 'alt_program' | 'off_day', label: string } | null}
 */
function parseOffDayEntry(rawEntry) {
  if (!rawEntry) return null;
  if (typeof rawEntry === 'string') {
    const lbl = rawEntry.trim();
    return lbl ? { mode: 'off_day', label: lbl } : null;
  }
  if (typeof rawEntry === 'object' && !rawEntry._cleared) {
    const lbl = String(rawEntry.label || '').trim();
    if (!lbl) return null;
    return {
      mode: rawEntry.mode === 'alt_program' ? 'alt_program' : 'off_day',
      label: lbl
    };
  }
  return null;
}

/**
 * @param {string} swCategory
 * @returns {{ icon: string, calCategory: string, rank: number }}
 */
function getSpecialWeekBridgeMeta(swCategory) {
  if (swCategory === 'rejseuge') return { icon: '✈️', calCategory: 'rejse_tema', rank: 1 };
  if (swCategory === 'temauge') return { icon: '🎭', calCategory: 'rejse_tema', rank: 2 };
  if (swCategory === 'saerlig_dag') return { icon: '⭐', calCategory: 'fagdag', rank: 3 };
  return { icon: '🏡', calCategory: 'rejse_tema', rank: 4 };
}

/**
 * Bygger et O(1) opslagskort over alle indlæste semestre, deres uger og daterede specialuger.
 * @param {Record<string, any> | undefined} semestersMap
 */
export function createCalendarPlanBridgeIndex(semestersMap) {
  const sems = Object.values(semestersMap || {}).filter((s) => s && !s._isStub);
  const specialsByIso = new Map();
  const undatedSpecialsBySemWk = new Map();
  const weeksBySemId = new Map();

  for (const s of sems) {
    const wkMap = new Map();
    for (const w of s.weeks || []) wkMap.set(Number(w.week), w);
    weeksBySemId.set(s.id, wkMap);

    for (const sw of s.specialWeeks || []) {
      if (!sw) continue;
      const rank = getSpecialWeekBridgeMeta(sw.category).rank;
      if (sw.startDate) {
        const endIso = sw.endDate && sw.endDate >= sw.startDate ? sw.endDate : sw.startDate;
        const curDt = parseIsoUtc(sw.startDate);
        const endDt = parseIsoUtc(endIso);
        if (curDt && endDt && endDt >= curDt) {
          let guard = 0;
          while (curDt <= endDt && guard < 60) {
            const iso = formatUtcIso(curDt);
            const arr = specialsByIso.get(iso) || [];
            arr.push({ semId: s.id, sw, rank });
            specialsByIso.set(iso, arr);
            curDt.setUTCDate(curDt.getUTCDate() + 1);
            guard += 1;
          }
        }
      } else if (sw.category !== 'saerlig_dag') {
        const key = `${s.id}::${Number(sw.week)}`;
        const arr = undatedSpecialsBySemWk.get(key) || [];
        arr.push({ semId: s.id, sw, rank });
        undatedSpecialsBySemWk.set(key, arr);
      }
    }
  }

  return {
    _isBridgeIndex: true,
    sems,
    weeksBySemId,
    specialsByIso,
    undatedSpecialsBySemWk
  };
}

/**
 * Finder aktive koblinger mellem en konkret kalenderdato (`isoDate`) og semestrenes forløb/skemaer.
 * @param {any} semestersMapOrIndex
 * @param {string} isoDate
 * @param {any} [vihCalItem]
 * @returns {import('../types.js').IsoPlanConnection}
 */
export function resolveIsoPlanConnection(semestersMapOrIndex, isoDate, vihCalItem = null) {
  const dt = parseIsoUtc(isoDate);
  if (!dt || !semestersMapOrIndex) {
    return {
      semesterId: null,
      weekNum: 0,
      hasPlanLink: false,
      kind: null,
      badgeIcon: '',
      label: '',
      categoryId: 'faellesskab',
      specialWeekId: null,
      specialWeeks: [],
      dayMode: null,
      scheduleBlockId: null,
      needsPlanLinkHint: false
    };
  }

  const idxObj = semestersMapOrIndex._isBridgeIndex
    ? semestersMapOrIndex
    : createCalendarPlanBridgeIndex(semestersMapOrIndex);

  const weekNum = getIsoWeekFromUtcDate(dt);
  const dayKey = DAY_KEYS_BY_UTC_DOW[dt.getUTCDay()];
  const matchingSem =
    idxObj.sems.find((s) => s.startDate && s.endDate && isoDate >= s.startDate && isoDate <= s.endDate) ||
    null;
  const weekObj = matchingSem ? idxObj.weeksBySemId.get(matchingSem.id)?.get(weekNum) || null : null;

  const matchedSpecials = [
    ...(idxObj.specialsByIso.get(isoDate) || []),
    ...(matchingSem ? idxObj.undatedSpecialsBySemWk.get(`${matchingSem.id}::${weekNum}`) || [] : [])
  ];
  matchedSpecials.sort((a, b) => a.rank - b.rank);
  const specialWeeks = matchedSpecials.map(({ semId, sw }) => ({ semId, sw }));

  const lp = !vihCalItem?._cleared ? vihCalItem?.linkedPlan : null;
  /** @type {any} */
  let verifiedBlock = null;
  /** @type {any} */
  let blockSemId = null;
  let blockWeekNum = weekNum;
  if (lp?.kind === 'schedule_block' && lp.semId && lp.blockId) {
    const lpWk = idxObj.weeksBySemId.get(lp.semId)?.get(Number(lp.week || weekNum));
    const foundBlk = (lpWk?.overrideSchedule || []).find((b) => b.id === lp.blockId);
    if (foundBlk) {
      verifiedBlock = foundBlk;
      blockSemId = lp.semId;
      blockWeekNum = Number(lp.week || weekNum);
    }
  }

  // 3) Tjek ugens offDays (Alternativt program / Undervisningsfri)
  const dayMode = weekObj?.offDays && dayKey ? parseOffDayEntry(weekObj.offDays[dayKey]) : null;

  const hasVihTitle = Boolean(vihCalItem && !vihCalItem._cleared && String(vihCalItem.title || '').trim());
  const vihCat = vihCalItem?.category || '';

  if (specialWeeks.length > 0) {
    const primary = specialWeeks[0];
    const meta = getSpecialWeekBridgeMeta(primary.sw.category);
    return {
      semesterId: primary.semId,
      weekNum: Number(primary.sw.week || weekNum),
      hasPlanLink: true,
      kind: 'special_week',
      badgeIcon: primary.sw.icon || meta.icon,
      label: cleanSpecialWeekCalendarTitle(primary.sw.title),
      categoryId: meta.calCategory,
      specialWeekId: primary.sw.id,
      specialWeeks,
      dayMode,
      scheduleBlockId: verifiedBlock?.id || null,
      needsPlanLinkHint: false
    };
  }

  if (dayMode && matchingSem) {
    const isAlt = dayMode.mode === 'alt_program';
    return {
      semesterId: matchingSem.id,
      weekNum,
      hasPlanLink: true,
      kind: 'day_mode',
      badgeIcon: isAlt ? '🔄' : '🏖️',
      label: dayMode.label,
      categoryId: isAlt ? 'fagdag' : 'hus_praktisk',
      specialWeekId: null,
      specialWeeks: [],
      dayMode,
      scheduleBlockId: verifiedBlock?.id || null,
      needsPlanLinkHint: false
    };
  }

  if (verifiedBlock && blockSemId) {
    return {
      semesterId: blockSemId,
      weekNum: blockWeekNum,
      hasPlanLink: true,
      kind: 'schedule_block',
      badgeIcon: '🧱',
      label: `${verifiedBlock.title} (${verifiedBlock.start}–${verifiedBlock.end})`,
      categoryId: vihCat || 'fagdag',
      specialWeekId: null,
      specialWeeks: [],
      dayMode: null,
      scheduleBlockId: verifiedBlock.id,
      needsPlanLinkHint: false
    };
  }

  // Kun hverdage i et aktivt semester med kategori 'rejse_tema' eller 'fagdag' uden skemakobling markerer hint
  const isWeekday = dt.getUTCDay() >= 1 && dt.getUTCDay() <= 5;
  const needsPlanLinkHint = Boolean(
    matchingSem && isWeekday && hasVihTitle && (vihCat === 'rejse_tema' || vihCat === 'fagdag')
  );

  return {
    semesterId: matchingSem?.id || null,
    weekNum,
    hasPlanLink: false,
    kind: null,
    badgeIcon: '',
    label: '',
    categoryId: vihCat || 'faellesskab',
    specialWeekId: null,
    specialWeeks: [],
    dayMode: null,
    scheduleBlockId: null,
    needsPlanLinkHint
  };
}

/**
 * Opsummerer synkroniseringsstatus mod Årskalenderen samt aktivitet på 🟠 VIES / 🟣 Kursus
 * for en aktiv Rejseuge, Temauge eller Særlig dag (`sw`).
 *
 * @param {any} sw
 * @param {Record<string, any> | undefined} masterCalendarDays
 * @param {Array<{ date: string, name: string }>} [holidayList]
 * @returns {import('../types.js').SpecialWeekCalendarSyncReport}
 */
export function summarizeSpecialWeekCalendarSync(sw, masterCalendarDays, holidayList = []) {
  const sDt = parseIsoUtc(sw?.startDate || '');
  if (!sDt) {
    return {
      hasDates: false,
      dateCount: 0,
      vihSyncedCount: 0,
      allSynced: false,
      dominantStatus: null,
      viesOverlaps: [],
      kursusOverlaps: [],
      holidays: [],
      coordNotes: []
    };
  }
  const eDt = parseIsoUtc(sw?.endDate || '');
  const endDt = eDt && eDt >= sDt ? eDt : sDt;
  const holMap = new Map((holidayList || []).map((h) => [h.date, h.name]));
  const days = masterCalendarDays || {};

  let dateCount = 0;
  let vihSyncedCount = 0;
  /** @type {Record<'proposal' | 'planned' | 'confirmed', number>} */
  const stCounts = { proposal: 0, planned: 0, confirmed: 0 };
  /** @type {any[]} */
  const viesOverlaps = [];
  /** @type {any[]} */
  const kursusOverlaps = [];
  /** @type {any[]} */
  const holidays = [];
  /** @type {any[]} */
  const coordNotes = [];

  const cursor = new Date(sDt.getTime());
  while (cursor <= endDt && dateCount < 31) {
    const iso = formatUtcIso(cursor);
    dateCount += 1;
    const dObj = days[iso] || {};

    if (holMap.has(iso)) {
      holidays.push({ date: iso, label: holMap.get(iso) || '' });
    }
    const vihList = getCalendarTrackItems(dObj, 'vih');
    if (vihList.length > 0) {
      vihSyncedCount += 1;
      const st = normalizeCalendarStatus(vihList[0].status, vihList[0].title);
      stCounts[st] += 1;
    }
    for (const vies of getCalendarTrackItems(dObj, 'vies')) {
      viesOverlaps.push({ date: iso, label: vies.title });
    }
    for (const kursus of getCalendarTrackItems(dObj, 'kursus')) {
      kursusOverlaps.push({ date: iso, label: kursus.title });
    }
    if (String(dObj.coordNote || '').trim()) {
      coordNotes.push({ date: iso, label: String(dObj.coordNote).trim() });
    }

    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  /** @type {'proposal' | 'planned' | 'confirmed' | null} */
  let dominantStatus = null;
  if (vihSyncedCount > 0) {
    if (stCounts.confirmed >= stCounts.planned && stCounts.confirmed >= stCounts.proposal) {
      dominantStatus = 'confirmed';
    } else if (stCounts.planned >= stCounts.proposal) {
      dominantStatus = 'planned';
    } else {
      dominantStatus = 'proposal';
    }
  }

  return {
    hasDates: true,
    dateCount,
    vihSyncedCount,
    allSynced: dateCount > 0 && vihSyncedCount === dateCount,
    dominantStatus,
    viesOverlaps,
    kursusOverlaps,
    holidays,
    coordNotes
  };
}
