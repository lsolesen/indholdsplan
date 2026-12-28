/**
 * Ren domænemotor til Smart Skema-tekst Import, 2-vejs Eksport & AI-prompt (`src/domain/schedule-text-io.js`).
 *
 * Format ("VIH Skema-tekst"):
 * - Valgfrie sektionsoverskrifter: `[Fælles]` og `[Spor: Navn]` (fx `[Spor: Voksne]`, `[Spor: 🚴 Cykling]`).
 * - Dagsoverskrifter eller dags-intervaller på egne linjer:
 *   `Mandag`, `Lørdag 3/7`, `2027-07-03`, `Søndag-Torsdag`, `Mandag-Fredag`, `Alle dage`, `Hverdage`.
 * - Modullinjer under dagen (eller med dag forrest på samme linje):
 *   `08:30-09:15 Morgensamling & Fællessang | 100% | @SO,DK | 📍 Foredragssalen | Dagens oplæg og sang.`
 */

import { DAYS_7, DISRUPTION_PALETTE, NORMAL_PALETTE, SPECIAL_WEEK_PALETTE } from './schedule-palette.js';
import { minutesToTime, timeToMinutes } from './schedule-time.js';

const TRACK_COLORS = ['#0284c7', '#059669', '#d97706', '#7c3aed', '#db2777', '#2563eb'];

const WEEKDAY_ALIASES = [
  { canonical: 'man', idx: 0, tokens: ['mandag', 'man', 'ma', 'monday', 'mon'] },
  { canonical: 'tir', idx: 1, tokens: ['tirsdag', 'tir', 'ti', 'tirs', 'tuesday', 'tue'] },
  { canonical: 'ons', idx: 2, tokens: ['onsdag', 'ons', 'on', 'wednesday', 'wed'] },
  { canonical: 'tor', idx: 3, tokens: ['torsdag', 'tor', 'to', 'tors', 'thursday', 'thu'] },
  { canonical: 'fre', idx: 4, tokens: ['fredag', 'fre', 'fr', 'friday', 'fri'] },
  { canonical: 'lor', idx: 5, tokens: ['lørdag', 'lordag', 'lør', 'lor', 'lø', 'lo', 'saturday', 'sat'] },
  { canonical: 'son', idx: 6, tokens: ['søndag', 'sondag', 'søn', 'son', 'sø', 'so', 'sunday', 'sun'] }
];

const DANISH_MONTHS = {
  jan: 1,
  januar: 1,
  feb: 2,
  februar: 2,
  mar: 3,
  marts: 3,
  apr: 4,
  april: 4,
  maj: 5,
  jun: 6,
  juni: 6,
  jul: 7,
  juli: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

function inferTrackIcon(name) {
  const n = String(name || '').toLowerCase();
  if (/voksne|forældre|bedste/.test(n)) return '🧑';
  if (/børn|barn|unge|junior/.test(n)) return '🧒';
  if (/cykl|mtb|landevej|bike/.test(n)) return '🚴';
  if (/bold|fodbold|volley|beach|padel|tennis|basket/.test(n)) return '🏐';
  if (/løb|tri|maraton|trail/.test(n)) return '🏃';
  if (/svøm|vand|surf|kajak|sup/.test(n)) return '🏄';
  if (/ski|snowboard/.test(n)) return '⛷️';
  if (/vandr|hike|outdoor|friluft|klatr|natur/.test(n)) return '🥾';
  if (/dans|rytme|yoga|fitness|styrke/.test(n)) return '🧘';
  if (/musik|sang|kor/.test(n)) return '🎵';
  if (/kunst|krea|foto|film/.test(n)) return '🎨';
  return '🎯';
}

function getColumnWeekdayIdx(col, datesMap) {
  const kLow = String(col.key || '').toLowerCase();
  const direct = WEEKDAY_ALIASES.find((w) => w.canonical === kLow);
  if (direct) return direct.idx;

  const iso = col.isoDate || datesMap?.[col.key] || (kLow.startsWith('d_') ? kLow.slice(2) : '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    return utcDay === 0 ? 6 : utcDay - 1; // 0=Mon..6=Sun
  }

  const lblLow = String(col.label || '').toLowerCase();
  for (const w of WEEKDAY_ALIASES) {
    if (w.tokens.some((t) => t.length >= 3 && lblLow.startsWith(t))) return w.idx;
  }
  return -1;
}

function getColumnDayMonth(col, datesMap) {
  const kStr = String(col.key || '');
  const iso = col.isoDate || datesMap?.[col.key] || (kStr.startsWith('d_') ? kStr.slice(2) : '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [, m, d] = iso.split('-').map(Number);
    return { iso, day: d, month: m };
  }
  return { iso: '', day: 0, month: 0 };
}

/**
 * Matcher ét enkelt dags-udtryk (fx "Mandag", "Lør 3/7", "2027-07-03", "Dag 1") til indeks i `enrichedCols`.
 * Returnerer liste af matchende kolonne-indeks.
 */
function resolveSingleDayTokenToColIndices(rawToken, enrichedCols) {
  const clean = String(rawToken || '')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/:$/, '')
    .trim();
  if (!clean) return [];
  const low = clean.toLowerCase();

  // 1) Eksakt ISO-dato (2027-07-03)
  const isoMatch = low.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const hits = enrichedCols.filter((c) => c.iso === isoMatch[1]).map((c) => c.colIdx);
    if (hits.length > 0) return hits;
  }

  // 2) "Dag 1", "Dag 2"...
  const dagNumMatch = low.match(/^dag\s+(\d{1,2})$/i);
  if (dagNumMatch) {
    const idx = Number(dagNumMatch[1]) - 1;
    return idx >= 0 && idx < enrichedCols.length ? [idx] : [];
  }

  // 3) Dato-mønster som "3/7", "03/07", "3.7", "03-07" eller "3. juli"
  const dmSlash = low.match(/\b(\d{1,2})[./-](\d{1,2})(?:[./-]\d{2,4})?\b/);
  if (dmSlash) {
    const d = Number(dmSlash[1]);
    const m = Number(dmSlash[2]);
    const hits = enrichedCols.filter((c) => c.day === d && c.month === m).map((c) => c.colIdx);
    if (hits.length > 0) return hits;
  }

  const dmWord = low.match(/\b(\d{1,2})\.?\s+([a-zæøå]{3,9})\b/);
  if (dmWord && DANISH_MONTHS[dmWord[2]]) {
    const d = Number(dmWord[1]);
    const m = DANISH_MONTHS[dmWord[2]];
    const hits = enrichedCols.filter((c) => c.day === d && c.month === m).map((c) => c.colIdx);
    if (hits.length > 0) return hits;
  }

  // 4) Ugedagsnavn ("Mandag", "Lørdag", "Lør", "Søn 4/7" hvor datoen evt. manglede i skemaet)
  const firstWord = low.split(/[\s,./-]+/)[0];
  const wdEntry = WEEKDAY_ALIASES.find((w) => w.tokens.includes(firstWord));
  if (wdEntry) {
    return enrichedCols.filter((c) => c.wdIdx === wdEntry.idx).map((c) => c.colIdx);
  }

  return [];
}

/**
 * Opløser en hel dagsoverskrift (inkl. intervaller som "Søndag-Torsdag", "Mandag-Fredag", "Alle dage", "Tirsdag, Torsdag")
 * til en liste af kolonne-nøgler (`dayKeys`).
 */
export function resolveDayHeaderToKeys(rawHeader, daysList, datesMap = /** @type {any} */ (null)) {
  const clean = String(rawHeader || '')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/:$/, '')
    .trim();
  if (!clean) return [];

  const cols = (Array.isArray(daysList) && daysList.length > 0 ? daysList : DAYS_7).map((col, colIdx) => {
    const dm = getColumnDayMonth(col, datesMap);
    return {
      colIdx,
      key: col.key,
      label: col.label,
      wdIdx: getColumnWeekdayIdx(col, datesMap),
      ...dm
    };
  });

  const low = clean.toLowerCase();
  if (/^(alle\s+dage|hver\s+dag|hele\s+ugen)$/i.test(low)) {
    return cols.map((c) => c.key);
  }
  if (/^(hverdage|man\s*[-–—]\s*fre|mandag\s*[-–—]\s*fredag)$/i.test(low)) {
    const hits = cols.filter((c) => c.wdIdx >= 0 && c.wdIdx <= 4).map((c) => c.key);
    if (hits.length > 0) return hits;
  }

  // Tjek komma- / "og"-liste, fx "Tirsdag, Torsdag" eller "Mandag og Onsdag"
  if (/(?:,|\bog\b|&)/.test(low) && !/\d{1,2}:\d{2}/.test(low)) {
    const parts = clean.split(/\s*(?:,|\bog\b|&)\s*/i).filter(Boolean);
    if (parts.length >= 2) {
      const idxSet = new Set();
      for (const p of parts) {
        const subHits = resolveSingleDayTokenToColIndices(p, cols);
        if (subHits.length === 0) {
          idxSet.clear();
          break;
        }
        for (const h of subHits) idxSet.add(h);
      }
      if (idxSet.size > 0) {
        return [...idxSet].sort((a, b) => a - b).map((i) => cols[i].key);
      }
    }
  }

  // Tjek interval "DagA - DagB" (pas på ikke at splitte ISO-datoer 2027-07-03!)
  const rangeMatch = clean.match(/^(.+?)\s*(?:[-–—]+|\btil\b)\s*(.+)$/i);
  if (rangeMatch && !/^\d{4}$/.test(rangeMatch[1].trim())) {
    const leftRaw = rangeMatch[1].trim();
    const rightRaw = rangeMatch[2].trim();
    const leftHits = resolveSingleDayTokenToColIndices(leftRaw, cols);
    const rightHits = resolveSingleDayTokenToColIndices(rightRaw, cols);

    if (leftHits.length > 0 && rightHits.length > 0) {
      const startColIdx = leftHits[0];
      const endAfterStart = rightHits.find((idx) => idx >= startColIdx);
      if (endAfterStart !== undefined) {
        return cols.slice(startColIdx, endAfterStart + 1).map((c) => c.key);
      }
      // Cyklisk ugedags-interval (fx Søndag-Torsdag når ugen er Man-Søn)
      const wStart = cols[leftHits[0]].wdIdx;
      const wEnd = cols[rightHits[0]].wdIdx;
      if (wStart !== -1 && wEnd !== -1) {
        const allowedWds = new Set();
        let cur = wStart;
        for (let step = 0; step < 7; step++) {
          allowedWds.add(cur);
          if (cur === wEnd) break;
          cur = (cur + 1) % 7;
        }
        return cols.filter((c) => allowedWds.has(c.wdIdx)).map((c) => c.key);
      }
    }
  }

  const singleHits = resolveSingleDayTokenToColIndices(clean, cols);
  return singleHits.map((i) => cols[i].key);
}

function parseFlexibleTimeStr(rawHm) {
  const m = String(rawHm || '')
    .trim()
    .match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 24 || min < 0 || min > 59 || (h === 24 && min > 0)) return null;
  return minutesToTime(h * 60 + min);
}

function inferStyleAndDefaultsFromTitle(rawTitle, startMin, paletteItems, mode) {
  const clean = String(rawTitle || '').trim();
  const low = clean.toLowerCase();

  // 1) Eksakt eller tæt match i skemapaletten
  for (const p of paletteItems) {
    const pLow = String(p.cleanTitle || p.title || '')
      .replace(/^[^\wæøåÆØÅ]+/u, '')
      .trim()
      .toLowerCase();
    if (pLow && (low === pLow || low.startsWith(pLow + ' ') || low.startsWith(pLow + ':'))) {
      return {
        color: p.color,
        textColor: p.textColor || '#ffffff',
        type: p.type || 'undervisning',
        ubakPct: (p.type || 'undervisning') === 'undervisning' ? Number(p.ubakPct ?? 50) : 0,
        isDisruption: Boolean(p.isDisruption)
      };
    }
  }

  // 2) Måltider, pauser & praktisk logistik
  if (
    /\b(morgenmad|frokost|aftensmad|middagsmad|kaffepause|pause|indkvartering|udtjekning|afrejse|hjemrejse|egen\s+tid|fri\s+tid|siesta|omklædning|bad)\b/i.test(
      low
    )
  ) {
    return { color: '#e2e8f0', textColor: '#334155', type: 'pause', ubakPct: 0, isDisruption: false };
  }

  // 3) Højskole-klassikere
  if (/morgensamling/.test(low)) {
    return {
      color: '#a855f7',
      textColor: '#ffffff',
      type: 'undervisning',
      ubakPct: 100,
      isDisruption: false
    };
  }
  if (/fællessang|sangaften|højskolesang/.test(low)) {
    return { color: '#e879f9', textColor: '#0f172a', type: 'undervisning', ubakPct: 80, isDisruption: false };
  }
  if (/højskoleaften|foredrag|festaften|debat|fortælling/.test(low)) {
    return {
      color: '#7c3aed',
      textColor: '#ffffff',
      type: 'undervisning',
      ubakPct: 100,
      isDisruption: false
    };
  }
  if (/velkomst|introduktion|evaluering|afrunding|opsamling/.test(low)) {
    return { color: '#0284c7', textColor: '#ffffff', type: 'undervisning', ubakPct: 80, isDisruption: false };
  }
  if (/dgl|det gælder livet/.test(low)) {
    return {
      color: '#f97316',
      textColor: '#ffffff',
      type: 'undervisning',
      ubakPct: 100,
      isDisruption: false
    };
  }
  if (/idræt\s*1/.test(low)) {
    return { color: '#38bdf8', textColor: '#0f172a', type: 'undervisning', ubakPct: 20, isDisruption: false };
  }
  if (/idræt\s*2/.test(low)) {
    return { color: '#2563eb', textColor: '#ffffff', type: 'undervisning', ubakPct: 20, isDisruption: false };
  }
  if (/kompetence/.test(low)) {
    return { color: '#22c55e', textColor: '#ffffff', type: 'undervisning', ubakPct: 40, isDisruption: false };
  }
  if (/inspiration/.test(low)) {
    return { color: '#eab308', textColor: '#0f172a', type: 'undervisning', ubakPct: 10, isDisruption: false };
  }
  if (/teamdyst|fællesskab|lejrbål|hygge|social/.test(low)) {
    return {
      color: '#0d9488',
      textColor: '#ffffff',
      type: 'samvaer',
      ubakPct: 0,
      isDisruption: mode === 'week_override'
    };
  }
  if (/ekskursion|udflugt|tur\b/.test(low)) {
    return {
      color: '#f59e0b',
      textColor: '#0f172a',
      type: 'undervisning',
      ubakPct: 50,
      isDisruption: mode === 'week_override'
    };
  }

  // 4) Harmonisk standardfarve ud fra tidspunkt på dagen
  const defaultColor =
    mode === 'week_override'
      ? '#ec4899'
      : startMin < 12 * 60 + 15
        ? '#2563eb'
        : startMin < 17 * 60 + 30
          ? '#059669'
          : '#7c3aed';

  return {
    color: defaultColor,
    textColor: '#ffffff',
    type: 'undervisning',
    ubakPct: 50,
    isDisruption: mode === 'week_override'
  };
}

function resolveTeacherTokens(rawTokensStr, teachersList) {
  const byInit = new Map();
  const byEmail = new Map();
  const byFirstName = new Map();

  for (const t of teachersList || []) {
    if (!t || !t.id) continue;
    byEmail.set(String(t.id).toLowerCase(), t.id);
    if (t.initials) byInit.set(String(t.initials).toUpperCase(), t.id);
    if (t.name) {
      const first = String(t.name).trim().split(/\s+/)[0].toLowerCase();
      if (first && !byFirstName.has(first)) byFirstName.set(first, t.id);
    }
  }

  const parts = String(rawTokensStr || '')
    .replace(/^@+/, '')
    .split(/[,+/\s]+/)
    .map((s) => s.replace(/^@+/, '').trim())
    .filter(Boolean);

  /** @type {any[]} */
  const out = [];
  for (const tok of parts) {
    const found =
      byInit.get(tok.toUpperCase()) ||
      byEmail.get(tok.toLowerCase()) ||
      byFirstName.get(tok.toLowerCase()) ||
      tok.toUpperCase();
    if (!out.includes(found)) out.push(found);
  }
  return out;
}

/**
 * Parser en Smart Skema-tekst til færdige skemabrikker (inkl. evt. `[Fælles]` og `[Spor: ...]`).
 *
 * @param {string} rawText
 * @param {{
 *   daysList?: Array<{ key: string, label: string, isoDate?: string }>,
 *   datesMap?: Record<string, string> | null,
 *   teachersList?: Array<any>,
 *   paletteItems?: Array<any>,
 *   mode?: string
 * }} [opts]
 * @returns {import('../types.js').SmartScheduleParseResult}
 */
export function parseSmartScheduleText(rawText, opts = {}) {
  const daysList = Array.isArray(opts.daysList) && opts.daysList.length > 0 ? opts.daysList : DAYS_7;
  const datesMap = opts.datesMap || null;
  const teachersList = opts.teachersList || [];
  const mode = opts.mode || 'special';
  const paletteItems =
    Array.isArray(opts.paletteItems) && opts.paletteItems.length > 0
      ? opts.paletteItems
      : [...NORMAL_PALETTE, ...DISRUPTION_PALETTE, ...SPECIAL_WEEK_PALETTE];

  /** @type {any[]} */
  const commonBlocks = [];
  /** @type {Map<string, import('../types.js').SmartScheduleParsedTrack>} */
  const tracksByLowName = new Map();
  /** @type {any[]} */
  const warnings = [];
  const coveredDaysSet = new Set();

  let activeSection = 'common'; // 'common' | lowTrackName
  let currentDayKeys = [daysList[0].key];
  let hasExplicitDayYet = false;
  let seqCounter = 0;

  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i].trim();
    if (!line) continue;
    // Ignorér markdown kodehegn og kommentarer
    if (line.startsWith('```') || line.startsWith('//')) continue;
    if (line.startsWith('#') && !/^#{1,3}\s*(?:\[|spor\b|fælles)/i.test(line)) {
      // Tjek om det er en markdown dagsoverskrift som "## Mandag" eller "## Lørdag 3/7"
      const maybeDays = resolveDayHeaderToKeys(line, daysList, datesMap);
      if (maybeDays.length > 0) {
        currentDayKeys = maybeDays;
        hasExplicitDayYet = true;
      }
      continue;
    }

    // 1) Sektionsoverskrift: `[Fælles]` eller `[Spor: Navn]` / `## Spor: Navn`
    const secBracket = line.match(/^(?:#{1,3}\s*)?\[\s*(.+?)\s*\]\s*:?$/);
    const secHeading = !secBracket ? line.match(/^#{1,3}\s*(spor\s*:\s*.+|fælles(?:skema)?)\s*:?$/i) : null;
    const rawSec = secBracket ? secBracket[1].trim() : secHeading ? secHeading[1].trim() : '';

    if (rawSec) {
      if (/^fælles(?:skema)?$/i.test(rawSec)) {
        activeSection = 'common';
        continue;
      }
      const trMatch = rawSec.match(/^(?:spor\s*[:\-–]\s*)?(.+)$/i);
      if (trMatch) {
        let trTitle = trMatch[1].trim();
        let icon = '';
        const leadingEmoji = trTitle.match(/^([^\w\sæøåÆØÅ.,:;()[\]-]{1,4})\s+(.+)$/u);
        if (leadingEmoji) {
          icon = leadingEmoji[1];
          trTitle = leadingEmoji[2].trim();
        } else {
          icon = inferTrackIcon(trTitle);
        }
        const lowKey = trTitle.toLowerCase();
        if (!tracksByLowName.has(lowKey)) {
          const color = TRACK_COLORS[tracksByLowName.size % TRACK_COLORS.length];
          tracksByLowName.set(lowKey, {
            name: trTitle,
            icon,
            color,
            schedule: []
          });
        }
        activeSection = lowKey;
        continue;
      }
    }

    // Strip evt. bullet-tegn (`- `, `* `, `• `) og bold omkring tidspunkt
    const cleanLine = line
      .replace(/^(?:[-*•]\s+)/, '')
      .replace(/^\*\*([^*]+)\*\*/, '$1')
      .trim();

    // 2) Tjek om linjen starter med (eller har inline Dag +) et tidsinterval HH:MM-HH:MM
    // Eksempel A: "08:30-09:15 Morgensamling | 100%"
    // Eksempel B: "Mandag 08:30-09:15 Morgensamling | 100%"
    const timeRe =
      /^(?:(.+?)\s+)?(?:kl\.?\s*)?(\d{1,2}[:.]\d{2})\s*(?:[-–—]+|\btil\b)\s*(\d{1,2}[:.]\d{2})\s*[:\-–]?\s*(.+)$/i;
    const tMatch = cleanLine.match(timeRe);

    if (tMatch) {
      const inlineDayPrefix = (tMatch[1] || '').trim();
      let targetDays = currentDayKeys;

      if (inlineDayPrefix) {
        const resolvedInline = resolveDayHeaderToKeys(inlineDayPrefix, daysList, datesMap);
        if (resolvedInline.length > 0) {
          targetDays = resolvedInline;
          hasExplicitDayYet = true;
        } else {
          warnings.push({
            lineNum,
            lineText: line,
            message: `Kunne ikke genkende dagen "${inlineDayPrefix}" — brugte aktiv dag i stedet.`
          });
        }
      } else if (!hasExplicitDayYet && daysList.length > 1) {
        warnings.push({
          lineNum,
          lineText: line,
          message: `Ingen dag angivet før "${cleanLine.slice(0, 28)}..." — placeret på ${daysList[0].label}.`
        });
        hasExplicitDayYet = true;
      }

      const startStr = parseFlexibleTimeStr(tMatch[2]);
      const endStr = parseFlexibleTimeStr(tMatch[3]);
      if (!startStr || !endStr) {
        warnings.push({ lineNum, lineText: line, message: 'Ugyldigt klokkeslæt (brug fx 08:30-10:00).' });
        continue;
      }
      const sMin = timeToMinutes(startStr);
      const eMin = timeToMinutes(endStr);
      if (eMin <= sMin) {
        warnings.push({
          lineNum,
          lineText: line,
          message: `Sluttid (${endStr}) skal ligge efter starttid (${startStr}).`
        });
        continue;
      }

      const restSegments = tMatch[4]
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const modTitle = restSegments[0] || 'Modul';
      const inferred = inferStyleAndDefaultsFromTitle(modTitle, sMin, paletteItems, mode);

      let modType = inferred.type;
      let ubakPct = inferred.ubakPct;
      let color = inferred.color;
      let textColor = inferred.textColor;
      let note = '';
      let teacherNote = '';
      let staffOnly = false;
      /** @type {any[]} */
      let teachers = [];
      /** @type {any[]} */
      const links = [];
      /** @type {any[]} */
      const descParts = [];

      for (const seg of restSegments.slice(1)) {
        const sLow = seg.toLowerCase();

        // UBAK-% (fx "55%" eller "UBAK 55%" eller "UBAK: 55")
        const pctMatch =
          seg.match(/^(?:ubak\s*[:=]?\s*)?(\d{1,3})\s*%$/i) || seg.match(/^ubak\s*[:=]\s*(\d{1,3})$/i);
        if (pctMatch) {
          ubakPct = Math.max(0, Math.min(100, Number(pctMatch[1])));
          if (modType !== 'undervisning' && ubakPct > 0) modType = 'undervisning';
          continue;
        }

        // Type-nøgleord
        if (/^(pause|måltid|maltid)$/i.test(sLow)) {
          modType = 'pause';
          ubakPct = 0;
          color = '#e2e8f0';
          textColor = '#334155';
          continue;
        }
        if (/^(praktisk|transport|logistik)$/i.test(sLow)) {
          modType = 'praktisk';
          ubakPct = 0;
          color = '#64748b';
          textColor = '#ffffff';
          continue;
        }
        if (/^(frivillig|frivilligt|fri)$/i.test(sLow)) {
          modType = 'frivillig';
          ubakPct = 0;
          color = '#16a34a';
          textColor = '#ffffff';
          continue;
        }
        if (/^(samvær|samvaer|pæd\.?\s*samvær|paed\.?\s*samvaer|fællesskab)$/i.test(sLow)) {
          modType = 'samvaer';
          ubakPct = 0;
          if (color === '#2563eb' || color === '#0284c7') {
            color = '#7c3aed';
            textColor = '#ffffff';
          }
          continue;
        }
        if (/^(uv|undervisning)$/i.test(sLow)) {
          modType = 'undervisning';
          continue;
        }

        // Lærere (`@SO,TG` eller `Lærer: SO, TG`)
        if (seg.startsWith('@') || /^(?:lærere?|undervisere?)\s*:/i.test(seg)) {
          const rawT = seg.replace(/^(?:lærere?|undervisere?)\s*:\s*/i, '');
          teachers = [...new Set([...teachers, ...resolveTeacherTokens(rawT, teachersList)])];
          continue;
        }

        // Kun for lærere (`kun lærere` / `lærermøde` / `intern`)
        if (/^(?:🔒\s*)?(?:kun\s+lærere?|kun\s+laerere?|intern|staff)$/i.test(seg)) {
          staffOnly = true;
          if (modType === 'undervisning' || modType === 'samvaer') modType = 'praktisk';
          ubakPct = 0;
          continue;
        }

        // Intern lærernote (`🔒 ...` eller `Lærernote: ...`)
        if (seg.startsWith('🔒') || /^(?:lærernote|laerernote|intern\s+note)\s*:/i.test(seg)) {
          teacherNote = seg
            .replace(/^🔒\s*/, '')
            .replace(/^(?:lærernote|laerernote|intern\s+note)\s*:\s*/i, '')
            .trim();
          continue;
        }

        // Lokale (`📍 Hal 1` eller `Lokale: Hal 1`)
        if (seg.startsWith('📍') || /^lokale\s*:/i.test(seg)) {
          note = seg
            .replace(/^📍\s*/, '')
            .replace(/^lokale\s*:\s*/i, '')
            .trim();
          continue;
        }

        // Link (`🔗 https://...` eller ren URL)
        const urlMatch = seg.match(/^(?:🔗\s*)?(?:([^:]+?)\s+)?(https?:\/\/\S+)$/i);
        if (urlMatch) {
          const url = urlMatch[2].trim();
          const lbl = (urlMatch[1] || '').trim() || url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
          links.push({ url, label: lbl });
          continue;
        }

        // Ellers pædagogisk indholdsbeskrivelse
        descParts.push(seg);
      }

      const content = descParts.join(' ');
      const targetTrack = activeSection !== 'common' ? tracksByLowName.get(activeSection) : null;

      for (const dk of targetDays) {
        seqCounter += 1;
        coveredDaysSet.add(dk);
        const blockObj = {
          id: `imp-${Date.now()}-${seqCounter}`,
          day: dk,
          title: modTitle,
          keepOnOffDay: true,
          start: startStr,
          end: endStr,
          color:
            targetTrack && modType !== 'pause' && inferred.color === '#2563eb' ? targetTrack.color : color,
          textColor,
          type: modType,
          ubakPct: modType === 'undervisning' ? ubakPct : 0,
          note,
          ...(staffOnly ? { staffOnly: true } : {}),
          ...(teacherNote ? { teacherNote } : {}),
          ...(teachers.length > 0 ? { teachers } : {}),
          ...(content ? { content } : {}),
          ...(links.length > 0 ? { links } : {}),
          ...(inferred.isDisruption && mode === 'week_override'
            ? { isDisruption: true, parallelWithNormal: false }
            : mode === 'week_override'
              ? { isDisruption: true, parallelWithNormal: false }
              : {})
        };

        if (targetTrack) {
          targetTrack.schedule.push(blockObj);
        } else {
          commonBlocks.push(blockObj);
        }
      }
      continue;
    }

    // 3) Ellers forsøg at tolke linjen som en Dagsoverskrift (eller dags-interval)
    const dayKeys = resolveDayHeaderToKeys(cleanLine, daysList, datesMap);
    if (dayKeys.length > 0) {
      currentDayKeys = dayKeys;
      hasExplicitDayYet = true;
      continue;
    }

    warnings.push({
      lineNum,
      lineText: line,
      message: 'Linjen ligner hverken en kendt dag eller et tidsinterval (HH:MM-HH:MM Titel).'
    });
  }

  const tracks = [...tracksByLowName.values()].filter((t) => t.schedule.length > 0);
  const flatBlocks = [
    ...commonBlocks,
    ...tracks.flatMap((tr) =>
      tr.schedule.map((b) => ({
        ...b,
        title: `${tr.icon} ${tr.name}: ${b.title}`
      }))
    )
  ];

  const totalModulesCount = commonBlocks.length + tracks.reduce((sum, tr) => sum + tr.schedule.length, 0);

  return {
    commonBlocks,
    tracks,
    flatBlocks,
    warnings,
    totalModulesCount,
    coveredDayKeys: [...coveredDaysSet],
    hasTracks: tracks.length > 0
  };
}

function formatBlockLineForExport(b, teacherMap) {
  const parts = [`${b.start}-${b.end} ${b.title}`];
  if (b.type === 'pause') {
    if (!/\b(morgenmad|frokost|aftensmad|pause|måltid)\b/i.test(b.title || '')) {
      parts.push('måltid');
    }
  } else if (b.type === 'samvaer') {
    parts.push('samvær');
  } else if (b.type === 'frivillig') {
    parts.push('frivilligt');
  } else if (b.type === 'praktisk') {
    parts.push('praktisk');
  } else {
    parts.push(`${b.ubakPct ?? 50}%`);
  }

  if (Array.isArray(b.teachers) && b.teachers.length > 0) {
    const inits = b.teachers
      .map((id) => teacherMap.get(String(id).toLowerCase())?.initials || (String(id).includes('@') ? '' : id))
      .filter(Boolean);
    if (inits.length > 0) parts.push(`@${inits.join(',')}`);
  }
  if (b.staffOnly) {
    parts.push('kun lærere');
  }
  if ((b.note || '').trim()) {
    parts.push(`📍 ${b.note.trim()}`);
  }
  if ((b.teacherNote || '').trim()) {
    parts.push(`🔒 ${b.teacherNote.trim()}`);
  }
  if ((b.content || '').trim()) {
    parts.push(b.content.trim().replace(/\s*\n+\s*/g, ' '));
  }
  return parts.join(' | ');
}

/**
 * Omsætter et eksisterende skema (og evt. `subTracks`) til redigerbar Smart Skema-tekst.
 *
 * @param {{
 *   schedule?: Array<any>,
 *   subTracks?: Array<any>,
 *   daysList?: Array<{ key: string, label: string, isoDate?: string }>,
 *   datesMap?: Record<string, string> | null,
 *   teachersList?: Array<any>
 * }} opts
 * @returns {string}
 */
export function serializeScheduleToSmartText({
  schedule = [],
  subTracks = [],
  daysList = DAYS_7,
  datesMap = null,
  teachersList = []
} = {}) {
  const tMap = new Map((teachersList || []).map((t) => [String(t.id).toLowerCase(), t]));
  const activeTracks = (Array.isArray(subTracks) ? subTracks : []).filter(
    (tr) => Array.isArray(tr?.schedule) && tr.schedule.length > 0
  );
  const ownCommon = (Array.isArray(schedule) ? schedule : []).filter(
    (b) => b && !b._isInheritedCommon && !b._isFromSharedWeekFrame && !b._fromSpecialDayId
  );

  const formatDayHeader = (col) => {
    const dm = getColumnDayMonth(col, datesMap);
    if (dm.day && dm.month && !/\d/.test(col.label)) {
      return `${col.label} ${dm.day}/${dm.month}`;
    }
    return col.label;
  };

  const renderBlocksByDay = (blocks) => {
    /** @type {any[]} */
    const outLines = [];
    for (const col of daysList) {
      const dayMods = blocks
        .filter((b) => b.day === col.key)
        .sort(
          (a, b) =>
            timeToMinutes(a.start) - timeToMinutes(b.start) || timeToMinutes(a.end) - timeToMinutes(b.end)
        );
      if (dayMods.length === 0) continue;
      if (outLines.length > 0) outLines.push('');
      outLines.push(formatDayHeader(col));
      for (const m of dayMods) {
        outLines.push(formatBlockLineForExport(m, tMap));
      }
    }
    return outLines.join('\n');
  };

  if (activeTracks.length === 0) {
    return renderBlocksByDay(ownCommon);
  }

  /** @type {any[]} */
  const sections = [];
  if (ownCommon.length > 0) {
    sections.push(`[Fælles]\n${renderBlocksByDay(ownCommon)}`);
  }
  for (const tr of activeTracks) {
    sections.push(`[Spor: ${tr.icon ? `${tr.icon} ` : ''}${tr.name}]\n${renderBlocksByDay(tr.schedule)}`);
  }
  return sections.join('\n\n');
}

/**
 * Bygger en skræddersyet AI-prompt (med kursets præcise dage/datoer og kendte lærerinitialer),
 * lige til at kopiere ind i ChatGPT/Claude/Gemini sammen med et billede eller en PDF af et skema.
 */
export function buildScheduleAiPromptText({
  title = 'Ugeskema',
  subtitle = '',
  daysList = DAYS_7,
  datesMap = /** @type {any} */ (null),
  teachersList = [],
  supportsTracks = true
} = {}) {
  const dayLabels = daysList.map((col) => {
    const dm = getColumnDayMonth(col, datesMap);
    if (dm.day && dm.month && !/\d/.test(col.label)) {
      return `${col.label} ${dm.day}/${dm.month}`;
    }
    return col.label;
  });

  const activeTeachers = (teachersList || [])
    .filter((t) => t && !t.archived && t.initials && !String(t.role || '').startsWith('calendar_'))
    .slice(0, 28)
    .map((t) => `${t.initials} (${String(t.name || '').split(' ')[0]})`);

  return [
    `Omsæt vedhæftede billede/dokument til VIH Skema-tekst for "${title}"${subtitle ? ` (${subtitle})` : ''}.`,
    '',
    `Gyldige dage i dette skema: ${dayLabels.join(', ')}.`,
    activeTeachers.length > 0 ? `Kendte lærer-initialer på skolen: ${activeTeachers.join(', ')}.` : '',
    '',
    'Følg disse enkle formateringsregler:',
    '1. Skriv hver dag på sin egen linje (eller brug et dags-interval som fx "Mandag-Fredag" eller "Søndag-Torsdag" for faste måltider og morgensamlinger, der gentages ens).',
    '2. Skriv ét modul pr. linje under dagen i formatet:',
    '   HH:MM-HH:MM Titel | Valgfrie detaljer adskilt af |',
    '3. Brug kun relevante detaljer efter | (i valgfri rækkefølge):',
    '   - UBAK-procent KUN for undervisning: fx "50%" eller "100%" (skriv aldrig UBAK-% på samvær, frivilligt, praktisk eller måltider)',
    '   - Type hvis det IKKE er undervisning: skriv "samvær" (pæd. samvær), "frivilligt", "praktisk" (transport/logistik) eller "måltid"',
    '   - Lærer-initialer med @: fx "@SO,TG" (kun hvis lærere fremgår)',
    '   - Lokale med 📍: fx "📍 Foredragssalen" (kun hvis lokale fremgår)',
    '   - Kort pædagogisk indholdsbeskrivelse på 1 sætning til indholdsplanen (meget gerne på undervisningsmoduler)',
    supportsTracks
      ? '4. Hvis skemaet har både fælles program og opdelte spor (fx Voksne/Børn eller Boldspil/Cykling), inddel da med [Fælles] og [Spor: Sporets navn].'
      : '',
    '',
    'Eksempel på output:',
    `${dayLabels[0] || 'Mandag'}`,
    '08:30-09:15 Morgensamling & Fællessang | 100% | Dagens livsoplysende oplæg og sang fra Højskolesangbogen.',
    '09:30-12:00 Formiddagsmodul | 55% | @LO | 📍 Hal 1 | Praktisk og teoretisk undervisning på holdet.',
    '12:15-13:00 Frokost | pause',
    '',
    'Svar KUN med selve skemateksten i en kodeblok, så den kan kopieres direkte ind.'
  ]
    .filter((line) => line !== '')
    .join('\n');
}

/**
 * Lille klar eksempeltekst der matcher det aktuelle skemas dage/datoer.
 */
export function buildSampleSmartScheduleText({
  daysList = DAYS_7,
  datesMap = /** @type {any} */ (null),
  includeTracks = false
} = {}) {
  const fmt = (col) => {
    const dm = getColumnDayMonth(col, datesMap);
    return dm.day && dm.month && !/\d/.test(col.label) ? `${col.label} ${dm.day}/${dm.month}` : col.label;
  };
  const first = daysList[0] ? fmt(daysList[0]) : 'Mandag';
  const last = daysList.length > 2 ? fmt(daysList[daysList.length - 1]) : '';
  const midStart = daysList.length >= 4 ? fmt(daysList[1]) : first;
  const midEnd =
    daysList.length >= 4
      ? fmt(daysList[daysList.length - 2])
      : fmt(daysList[daysList.length - 1] || daysList[0]);

  if (includeTracks) {
    return [
      '[Fælles]',
      `${midStart} - ${midEnd}`,
      '07:45-08:30 Morgenmad',
      '08:30-09:15 Morgensamling & Fællessang | 100% | Dagens oplæg og højskolesang.',
      '12:15-13:15 Frokost',
      '19:30-21:00 Højskoleaften & Fællesskab | 100% | Foredrag, sang og samtale på tværs.',
      '',
      '[Spor: Spor A]',
      `${midStart} - ${midEnd}`,
      '09:30-12:00 Formiddagsmodul på Spor A | 50% | Faglig fordybelse og fælles refleksion.',
      '',
      '[Spor: Spor B]',
      `${midStart} - ${midEnd}`,
      '09:30-12:00 Formiddagsmodul på Spor B | 55% | Praktisk aktivitet, teknik og samarbejde.'
    ].join('\n');
  }

  return [
    `${midStart} - ${midEnd}`,
    '07:45-08:30 Morgenmad',
    '08:30-09:15 Morgensamling & Fællessang | 100% | Dagens oplæg og sang fra Højskolesangbogen.',
    '09:30-12:00 Formiddagsmodul | 55% | Faglig fordybelse, praksis og dialog på holdet.',
    '12:15-13:15 Frokost',
    '14:00-16:30 Eftermiddagsmodul | 50% | Aktivitet, samarbejde og perspektivering.',
    '18:00-19:00 Aftensmad',
    '19:30-21:00 Højskoleaften | 100% | Fælles aftenforedrag, sang eller debat.',
    ...(daysList.length >= 4 && last
      ? [
          '',
          first,
          '16:00-17:45 Velkomst, indkvartering & opstart | 80% | Introduktion til ugens program og hinanden.',
          '',
          last,
          '08:30-10:15 Opsamling, evaluering & farvelsang | 100% | Fælles afrunding på kurset.'
        ]
      : [])
  ].join('\n');
}
