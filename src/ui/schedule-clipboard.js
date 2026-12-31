/**
 * Udklipsholder til kopiering og indsættelse af skemabrikker på tværs af uger,
 * forløb, skemaforslag og spor (`src/ui/schedule-clipboard.js`).
 */
import { isCompleteIsoDate } from '../domain/calendar-engine.js';
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';

const CLIPBOARD_STORAGE_KEY = 'vih_vsched_block_clipboard_v1';
const ISO_TO_WD_KEYS = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'];

/**
 * @typedef {{
 *   block: Record<string, any>,
 *   rawDay: string,
 *   isoDate: string,
 *   weekdayKey: string,
 *   sourceTitle: string,
 *   copiedAt: string
 * }} ScheduleClipboardEntry
 */

/** @type {ScheduleClipboardEntry | null} */
let memoryClipboardEntry = null;
let hydratedFromSession = false;

/**
 * @param {string} isoStr
 * @returns {string}
 */
function inferWeekdayKeyFromIso(isoStr) {
  if (!isCompleteIsoDate(isoStr)) return '';
  const parts = isoStr.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(dt.getTime())) return '';
  return ISO_TO_WD_KEYS[dt.getUTCDay()] || '';
}

/**
 * Henter aktuel kopieret skemabrik fra udklipsholderen (hvis nogen).
 * @returns {ScheduleClipboardEntry | null}
 */
export function getScheduleBlockClipboard() {
  if (!hydratedFromSession) {
    hydratedFromSession = true;
    if (typeof sessionStorage !== 'undefined') {
      try {
        const raw = sessionStorage.getItem(CLIPBOARD_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && parsed.block && typeof parsed.block === 'object') {
            memoryClipboardEntry = parsed;
          }
        }
      } catch {}
    }
  }
  return memoryClipboardEntry;
}

/**
 * Gemmer en skemabrik i udklipsholderen til indsættelse på et andet skema eller spor.
 * @param {Record<string, any>} rawBlock
 * @param {{ datesMap?: Record<string, string> | null, days?: Array<{ key: string, weekdayKey?: string, isoDate?: string }>, sourceTitle?: string }} [ctx]
 * @returns {ScheduleClipboardEntry | null}
 */
export function setScheduleBlockClipboard(rawBlock, { datesMap = null, days = [], sourceTitle = '' } = {}) {
  if (!rawBlock || typeof rawBlock !== 'object') return null;
  const cleaned = stripInheritedBlocksForTrackSave([
    {
      ...rawBlock,
      _isInheritedCommon: false,
      _isCommonInCombined: false,
      _isStaffOverlay: false,
      _fromSubTrackId: undefined,
      _fromSpecialDayId: undefined,
      id: 'clip-tmp'
    }
  ])[0] || { ...rawBlock };

  const rawDay = String(rawBlock.day || 'man');
  const dayCol = (Array.isArray(days) ? days : []).find((d) => d.key === rawDay) || null;
  const isoDate =
    (datesMap && datesMap[rawDay]) || dayCol?.isoDate || (isCompleteIsoDate(rawDay) ? rawDay : '');
  const weekdayKey =
    dayCol?.weekdayKey ||
    (['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'].includes(rawDay)
      ? rawDay
      : inferWeekdayKeyFromIso(isoDate));

  /** @type {ScheduleClipboardEntry} */
  const entry = {
    block: cleaned,
    rawDay,
    isoDate,
    weekdayKey: weekdayKey || 'man',
    sourceTitle: String(sourceTitle || '').trim(),
    copiedAt: new Date().toISOString()
  };
  memoryClipboardEntry = entry;
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(entry));
    } catch {}
  }
  return entry;
}

/**
 * Rydder den kopierede skemabrik fra udklipsholderen.
 */
export function clearScheduleBlockClipboard() {
  memoryClipboardEntry = null;
  hydratedFromSession = true;
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(CLIPBOARD_STORAGE_KEY);
    } catch {}
  }
}

/**
 * Opretter en ny, klar skemabrik-instans ud fra udklipsholderen tilpasset modtager-skemaets dage og tilstand.
 * @param {ScheduleClipboardEntry | null} entry
 * @param {{
 *   days: Array<{ key: string, weekdayKey?: string, isoDate?: string }>,
 *   datesMap?: Record<string, string> | null,
 *   preferredDayKey?: string,
 *   mode?: string,
 *   isStaffOnlyTrack?: boolean
 * }} targetCtx
 * @returns {Record<string, any> | null}
 */
export function instantiateClipboardBlockForSchedule(
  entry,
  { days = [], datesMap = null, preferredDayKey = '', mode = 'special', isStaffOnlyTrack = false }
) {
  if (!entry || !entry.block || !Array.isArray(days) || days.length === 0) return null;

  let targetDayKey = '';
  if (preferredDayKey && days.some((d) => d.key === preferredDayKey)) {
    targetDayKey = preferredDayKey;
  } else if (entry.rawDay && days.some((d) => d.key === entry.rawDay)) {
    targetDayKey = entry.rawDay;
  } else if (entry.isoDate) {
    const byIsoCol = days.find((d) => d.isoDate === entry.isoDate || d.key === entry.isoDate);
    if (byIsoCol) {
      targetDayKey = byIsoCol.key;
    } else if (datesMap) {
      const pair = Object.entries(datesMap).find(([, iso]) => iso === entry.isoDate);
      if (pair && days.some((d) => d.key === pair[0])) targetDayKey = pair[0];
    }
  }
  if (!targetDayKey && entry.weekdayKey) {
    const byWd = days.find((d) => d.weekdayKey === entry.weekdayKey || d.key === entry.weekdayKey);
    if (byWd) targetDayKey = byWd.key;
  }
  if (!targetDayKey) {
    targetDayKey = days[0].key;
  }

  /** @type {Record<string, any>} */
  const nextBlk = {
    ...JSON.parse(JSON.stringify(entry.block)),
    id: createUniqueScheduleBlockId('blk'),
    day: targetDayKey
  };

  if (isStaffOnlyTrack) {
    nextBlk.staffOnly = true;
  }

  if (mode === 'week_override') {
    nextBlk.keepOnOffDay = true;
    if (nextBlk.staffOnly) {
      nextBlk.isDisruption = false;
      nextBlk.parallelWithNormal = true;
    } else if (typeof nextBlk.isDisruption !== 'boolean') {
      nextBlk.isDisruption = false;
      nextBlk.parallelWithNormal = true;
    }
  } else {
    delete nextBlk.isDisruption;
    delete nextBlk.parallelWithNormal;
    delete nextBlk.keepOnOffDay;
  }

  return nextBlk;
}
