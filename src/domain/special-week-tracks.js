/**
 * Ren domænelogik for Fællesskema + Spor med nedarvning på Rejseuger, Temauger og Særlige forløb (src/domain/).
 *
 * Model:
 * - `sw.schedule` er forløbets `🌐 Fællesskema` (fx afrejse, måltider, morgensamling og aftensamling på La Santa).
 * - `sw.subTracks` er valgfrie spor under samme forløb (fx `🏐 Boldspil`, `🚴 Cykling`).
 * - Hvert spor nedarver automatisk modulerne fra `🌐 Fællesskema` (medmindre et fællesmodul er undtaget i `excludedCommonIds`)
 *   og lægger sporets egne moduler (`track.schedule`) oveni.
 */

import { timeToMinutes } from './schedule-time.js';

const TRACK_DEFAULT_COLORS = ['#0284c7', '#059669', '#d97706', '#7c3aed', '#db2777', '#2563eb'];

/**
 * Normaliserer listen af under-spor (`subTracks`) på et forløb.
 * @param {Array<any> | undefined | null} rawTracks
 * @returns {Array<import('../types.js').SpecialWeekSubTrack>}
 */
export function normalizeSpecialWeekSubTracks(rawTracks) {
  if (!Array.isArray(rawTracks)) return [];
  return rawTracks
    .filter((t) => t && typeof t === 'object' && t.id)
    .map((t, idx) => ({
      id: String(t.id),
      name: String(t.name || `Spor ${idx + 1}`).trim() || `Spor ${idx + 1}`,
      icon: String(t.icon || '🎯').trim() || '🎯',
      color: String(t.color || TRACK_DEFAULT_COLORS[idx % TRACK_DEFAULT_COLORS.length]),
      staffOnly: Boolean(t.staffOnly),
      leaders: Array.isArray(t.leaders) ? [...t.leaders] : [],
      schedule: Array.isArray(t.schedule) ? t.schedule : [],
      excludedCommonIds: Array.isArray(t.excludedCommonIds)
        ? [...new Set(t.excludedCommonIds.map(String))]
        : [],
      updatedAt: t.updatedAt || ''
    }));
}

/**
 * @param {any} a
 * @param {any} b
 * @returns {number}
 */
function compareScheduleBlocksChronologically(a, b) {
  const dCmp = String(a?.day || '').localeCompare(String(b?.day || ''));
  if (dCmp !== 0) return dCmp;
  const sDiff = timeToMinutes(a?.start) - timeToMinutes(b?.start);
  if (sDiff !== 0) return sDiff;
  return timeToMinutes(a?.end) - timeToMinutes(b?.end);
}

/**
 * Bygger det effektive skema for ét konkret spor:
 * Nedarvede moduler fra `🌐 Fællesskema` (fratrukket `subTrack.excludedCommonIds`) + sporets egne moduler.
 *
 * @param {Array<any>} commonSchedule
 * @param {any} subTrack
 * @returns {Array<any>}
 */
export function buildEffectiveSubTrackSchedule(commonSchedule, subTrack) {
  const commonList = Array.isArray(commonSchedule) ? commonSchedule : [];
  if (!subTrack || typeof subTrack !== 'object') {
    return commonList.map((b) => ({ ...b }));
  }

  const excludedSet = new Set(
    Array.isArray(subTrack.excludedCommonIds) ? subTrack.excludedCommonIds.map(String) : []
  );
  const trackId = String(subTrack.id || 'track');
  const trackName = String(subTrack.name || 'Spor');
  const trackIcon = String(subTrack.icon || '🎯');
  const isStaffTrack = Boolean(subTrack.staffOnly);

  const inherited = isStaffTrack
    ? []
    : commonList
        .filter((b) => b && !excludedSet.has(String(b.id)))
        .map((b) => ({
          ...b,
          id: `inh::${trackId}::${b.id}`,
          _isInheritedCommon: true,
          _commonBlockId: String(b.id)
        }));

  const own = (Array.isArray(subTrack.schedule) ? subTrack.schedule : [])
    .filter((b) => b && typeof b === 'object')
    .map((b) => ({
      ...b,
      ...(isStaffTrack ? { staffOnly: true } : {}),
      _subTrackId: trackId,
      _subTrackName: trackName,
      _subTrackIcon: trackIcon
    }));

  return [...inherited, ...own].sort(compareScheduleBlocksChronologically);
}

/**
 * Bygger et samlet overbliksskema på tværs af `🌐 Fællesskema` + alle under-spor (`👁️ Alle spor samlet`).
 * Fællesmoduler beholder fuld bredde, mens sporenes samtidige moduler automatisk placeres side om side.
 *
 * @param {Array<any>} commonSchedule
 * @param {Array<any>} subTracks
 * @returns {Array<any>}
 */
/**
 * @param {Array<any>} commonSchedule
 * @param {Array<any>} subTracks
 * @param {{ includeStaffTracks?: boolean }} [opts]
 * @returns {Array<any>}
 */
export function buildCombinedAllTracksSchedule(
  commonSchedule,
  subTracks,
  { includeStaffTracks = false } = {}
) {
  const commonList = (Array.isArray(commonSchedule) ? commonSchedule : [])
    .filter((b) => b && typeof b === 'object')
    .map((b) => ({
      ...b,
      _isCommonInCombined: true,
      _commonBlockId: String(b.id)
    }));

  const tracks = normalizeSpecialWeekSubTracks(subTracks).filter((tr) => includeStaffTracks || !tr.staffOnly);
  /** @type {any[]} */
  const trackBlocks = [];

  for (const tr of tracks) {
    for (const b of tr.schedule) {
      if (!b || b.type === 'pause') continue;
      trackBlocks.push({
        ...b,
        ...(tr.staffOnly ? { staffOnly: true } : {}),
        id: `trk::${tr.id}::${b.id}`,
        title: `${tr.icon} ${tr.name}: ${b.title || 'Modul'}`,
        _origTitle: b.title || '',
        _fromSubTrackId: tr.id,
        _fromSubTrackBlockId: String(b.id),
        _fromSubTrackName: tr.name,
        _fromSubTrackIcon: tr.icon
      });
    }
  }

  return [...commonList, ...trackBlocks].sort(compareScheduleBlocksChronologically);
}

/**
 * Projicerer blokke fra interne booking-/lærerspor (staffOnly: true) som skrivebeskyttede
 * baggrunds-brikker (ovl::...), så læreren kan se bookingerne ligge direkte under elevprogrammet.
 *
 * @param {Array<any> | undefined | null} subTracks
 * @returns {Array<any>}
 */
export function buildProjectedStaffOverlayBlocks(subTracks) {
  const staffTracks = normalizeSpecialWeekSubTracks(subTracks).filter((t) => t.staffOnly);
  /** @type {any[]} */
  const out = [];
  for (const tr of staffTracks) {
    for (const b of tr.schedule) {
      if (!b || typeof b !== 'object') continue;
      out.push({
        ...b,
        id: `ovl::${tr.id}::${b.id}`,
        title: `${tr.icon || '🔒'} ${b.title || 'Booking'}`,
        color: b.color || tr.color || '#475569',
        textColor: b.textColor || '#ffffff',
        staffOnly: true,
        _origTitle: b.title || '',
        _isStaffOverlay: true,
        _fromSubTrackId: tr.id,
        _fromSubTrackBlockId: String(b.id),
        _fromSubTrackName: tr.name,
        _fromSubTrackIcon: tr.icon || '🔒'
      });
    }
  }
  return out.sort(compareScheduleBlocksChronologically);
}

/**
 * Fjerner alle nedarvede/projicerede brikker samt interne `_*` felter før lagring på et spor eller ugeskema.
 *
 * @param {Array<any>} blocks
 * @returns {Array<any>}
 */
export function stripInheritedBlocksForTrackSave(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks
    .filter((x) => {
      if (!x || typeof x !== 'object') return false;
      const idStr = String(x.id || '');
      if (
        x._isInheritedCommon ||
        x._isCommonInCombined ||
        x._isStaffOverlay ||
        x._fromSubTrackId ||
        x._fromSpecialDayId ||
        idStr.startsWith('inh::') ||
        idStr.startsWith('trk::') ||
        idStr.startsWith('ovl::') ||
        idStr.startsWith('sdproj::')
      ) {
        return false;
      }
      return true;
    })
    .map((x) => {
      /** @type {Record<string, any>} */
      const clean = {};
      for (const [k, v] of Object.entries(x)) {
        if (!k.startsWith('_')) {
          clean[k] = v;
        }
      }
      return clean;
    });
}

/**
 * Returnerer de fællesmoduler fra `🌐 Fællesskema`, der aktuelt er undtaget på `subTrack`.
 *
 * @param {Array<any>} commonSchedule
 * @param {any} subTrack
 * @returns {Array<any>}
 */
export function listExcludedCommonBlocks(commonSchedule, subTrack) {
  if (!Array.isArray(commonSchedule) || !subTrack || !Array.isArray(subTrack.excludedCommonIds)) {
    return [];
  }
  const exSet = new Set(subTrack.excludedCommonIds.map(String));
  return commonSchedule.filter((b) => b && exSet.has(String(b.id)));
}

/**
 * Beregner time- og UBAK-nøgletal på tværs af `🌐 Fællesskema` og eventuelle under-spor.
 * En elev følger `Fællesskema + ét spor`, så gennemsnit og worst-case beregnes på tværs af sporenes effektive skemaer.
 *
 * @param {Array<any>} commonSchedule
 * @param {Array<any> | undefined | null} subTracks
 * @param {(sched: Array<any>) => { hours: number, ubakHours: number, samvaerHours: number, ubakPct: number, daysCount: number }} evalStatsFn
 * @returns {import('../types.js').SubTracksUbakSummary}
 */
export function summarizeSubTracksHoursAndUbak(commonSchedule, subTracks, evalStatsFn) {
  const commonStats = evalStatsFn(Array.isArray(commonSchedule) ? commonSchedule : []);
  const tracks = normalizeSpecialWeekSubTracks(subTracks);

  if (tracks.length === 0) {
    return {
      hasTracks: false,
      commonStats,
      trackSummaries: [],
      avgHours: commonStats.hours,
      avgUbakHours: commonStats.ubakHours,
      worstUbakHours: commonStats.ubakHours,
      worstUbakPct: commonStats.ubakPct,
      maxDays: commonStats.daysCount
    };
  }

  const trackSummaries = tracks.map((track) => {
    const effectiveSchedule = buildEffectiveSubTrackSchedule(commonSchedule, track);
    const stats = evalStatsFn(effectiveSchedule);
    return {
      track,
      ownModuleCount: track.schedule.filter((b) => b && b.type !== 'pause').length,
      excludedCount: track.excludedCommonIds.length,
      stats
    };
  });

  const studentTrackSummaries = trackSummaries.filter((ts) => !ts.track.staffOnly);
  if (studentTrackSummaries.length === 0) {
    return {
      hasTracks: true,
      commonStats,
      trackSummaries,
      avgHours: commonStats.hours,
      avgUbakHours: commonStats.ubakHours,
      worstUbakHours: commonStats.ubakHours,
      worstUbakPct: commonStats.ubakPct,
      maxDays: commonStats.daysCount
    };
  }

  const activeEval = studentTrackSummaries.filter((ts) => ts.stats.hours > 0 || ts.ownModuleCount > 0);
  const pool = activeEval.length > 0 ? activeEval : studentTrackSummaries;

  const avgHours = Math.round((pool.reduce((s, x) => s + x.stats.hours, 0) / pool.length) * 10) / 10;
  const avgUbakHours = Math.round((pool.reduce((s, x) => s + x.stats.ubakHours, 0) / pool.length) * 10) / 10;

  let worstEntry = pool[0];
  for (const entry of pool.slice(1)) {
    if (entry.stats.ubakPct < worstEntry.stats.ubakPct) {
      worstEntry = entry;
    }
  }

  const maxDays = Math.max(commonStats.daysCount, ...pool.map((x) => x.stats.daysCount));

  return {
    hasTracks: true,
    commonStats,
    trackSummaries,
    avgHours,
    avgUbakHours,
    worstUbakHours: worstEntry ? worstEntry.stats.ubakHours : commonStats.ubakHours,
    worstUbakPct: worstEntry ? worstEntry.stats.ubakPct : commonStats.ubakPct,
    maxDays
  };
}
