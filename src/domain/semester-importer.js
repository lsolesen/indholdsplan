/**
 * Isoleret Enkelt-Semester Importør & Normaliseringsmotor (`vih-single-semester`).
 *
 * Gør det 100 % sikkert at importere konverterede gamle indholdsplaner (fx E2024, F2025, E2025, F2026, E2026)
 * uden at påvirke eksisterende semestre (fx F2027), den tværgående Årskalender, SLKS-Årsplanerne eller indstillinger.
 *
 * Håndterer fleksible inputformater (både komplette eksporter og AI-/håndkonverterede JSON-filer fra PDF/Word/Excel):
 * - Matcher lærere på e-mail, initialer ELLER fulde navn mod eksisterende lærere (ændrer aldrig eksisterende roller)
 * - Opretter ukendte historiske lærere skånsomt (valgfrit som arkiverede, så de ikke støjer i nutidig planlægning)
 * - Udregner automatisk danske helligdage for ethvert historisk år (inkl. Store bededag til og med 2023)
 * - Opbygger manglende ISO-uger, perioder, grundskema-slots og faggruppe-koder, og renser al HTML via sanitizeRichHtml.
 */

import { formatIsoDate, getIsoWeekNumber } from './calendar-engine.js';
import { structuredCloneSafe } from './clone-utils.js';
import { FAGGRUPPER } from './faggrupper.js';
import { sanitizeRichHtmlPure as sanitizeRichHtml } from './html-whitelist.js';
import { areTeacherRecordsSamePerson, normalizePersonNameForMatch } from './teacher-dedup.js';

const GROUP_ALIASES = {
  idraet_b1: 'idraet_b1',
  idræt_b1: 'idraet_b1',
  'idræt 1': 'idraet_b1',
  'idraet 1': 'idraet_b1',
  'idræt blok 1': 'idraet_b1',
  'blok 1': 'idraet_b1',
  b1: 'idraet_b1',
  idraet1: 'idraet_b1',

  idraet_b2: 'idraet_b2',
  idræt_b2: 'idraet_b2',
  'idræt 2': 'idraet_b2',
  'idraet 2': 'idraet_b2',
  'idræt blok 2': 'idraet_b2',
  'blok 2': 'idraet_b2',
  b2: 'idraet_b2',
  idraet2: 'idraet_b2',

  kompetence: 'kompetence',
  kompetencefag: 'kompetence',
  komp: 'kompetence',

  inspiration: 'inspiration',
  inspirationsfag: 'inspiration',
  insp: 'inspiration',

  dgl: 'dgl',
  'det gælder livet': 'dgl',
  livsoplysning: 'dgl',

  faelles: 'faelles',
  fælles: 'faelles',
  fællesfag: 'faelles',
  faellesfag: 'faelles'
};

function slugifyId(str) {
  return (
    String(str || '')
      .toLowerCase()
      .replace(/æ/g, 'ae')
      .replace(/ø/g, 'oe')
      .replace(/å/g, 'aa')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'item'
  );
}

function addDaysUtc(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatIsoDate(dt);
}

/**
 * Beregner officielle danske helligdage for et givet årstal (inkl. Store bededag for år <= 2023).
 */
export function computeDanishHolidaysForYear(year) {
  const y = Number(year);
  if (!y || y < 1970 || y > 2100) return [];

  // Anonym gregoriansk påskealgoritme
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easterIso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const list = [
    { date: `${y}-01-01`, name: 'Nytårsdag' },
    { date: addDaysUtc(easterIso, -3), name: 'Skærtorsdag' },
    { date: addDaysUtc(easterIso, -2), name: 'Langfredag' },
    { date: easterIso, name: 'Påskedag' },
    { date: addDaysUtc(easterIso, 1), name: '2. påskedag' }
  ];

  if (y <= 2023) {
    list.push({ date: addDaysUtc(easterIso, 26), name: 'Store bededag' });
  }

  list.push(
    { date: addDaysUtc(easterIso, 39), name: 'Kristi Himmelfartsdag' },
    { date: addDaysUtc(easterIso, 49), name: 'Pinsedag' },
    { date: addDaysUtc(easterIso, 50), name: '2. pinsedag' },
    { date: `${y}-12-25`, name: 'Juledag' },
    { date: `${y}-12-26`, name: '2. juledag' }
  );

  return list.sort((x, z) => x.date.localeCompare(z.date));
}

function normalizeGroupKey(rawGroup, rawTitle = '') {
  const g = String(rawGroup || '')
    .toLowerCase()
    .trim();
  if (GROUP_ALIASES[g]) return GROUP_ALIASES[g];
  if (g.includes('idræt') || g.includes('idraet')) {
    return g.includes('2') ? 'idraet_b2' : 'idraet_b1';
  }
  if (g.includes('komp')) return 'kompetence';
  if (g.includes('insp')) return 'inspiration';
  if (g.includes('dgl') || g.includes('liv')) return 'dgl';
  if (g.includes('fælles') || g.includes('faelles')) return 'faelles';

  const t = String(rawTitle || '').toLowerCase();
  if (
    [
      'morgensamling',
      'connected',
      'fællessang',
      'højskoleaften',
      'fællesmøde',
      'teammøde',
      'fælles rytme'
    ].some((k) => t.includes(k))
  ) {
    return 'faelles';
  }
  if (t.startsWith('dgl') || t.includes('det gælder livet')) return 'dgl';
  return 'idraet_b1';
}

/**
 * Udtrækker et eller flere kandidat-semestre fra en vilkårlig JSON-tekst
 * (understøtter både `vih-single-semester`, råt semester-objekt og multi-semester backup).
 */
export function extractCandidateSemestersFromJson(rawJsonText) {
  let parsed;
  try {
    parsed = typeof rawJsonText === 'string' ? JSON.parse(rawJsonText) : rawJsonText;
  } catch (err) {
    throw new Error('Filen/teksten er ikke gyldig JSON (' + (err.message || 'syntaksfejl') + ').');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON-indholdet er tomt eller har forkert rod-struktur.');
  }

  const rawTeachers = Array.isArray(parsed.teachers)
    ? parsed.teachers
    : Array.isArray(parsed.data?.teachers)
      ? parsed.data.teachers
      : [];

  // 1) Dedikeret enkelt-semester pakke: { kind: "vih-single-semester", semester: { ... } }
  if (parsed.semester && typeof parsed.semester === 'object') {
    const s = parsed.semester;
    return {
      candidates: [
        {
          id: String(s.id || 'HISTORISK')
            .trim()
            .toUpperCase(),
          title: s.title || s.id || 'Importeret indholdsplan',
          startDate: s.startDate || '',
          endDate: s.endDate || '',
          rawSem: s
        }
      ],
      rawTeachers
    };
  }

  // 2) Multi-semester eller fuld backup: { semesters: { F2026: {...} } } eller { data: { semesters: {...} } }
  const semsMap = parsed.semesters || parsed.data?.semesters;
  if (semsMap && typeof semsMap === 'object' && !Array.isArray(semsMap)) {
    const entries = Object.entries(semsMap).filter(([, v]) => v && typeof v === 'object' && !v._isStub);
    if (entries.length === 0) {
      throw new Error('JSON-filen indeholder ingen indlæste semestre.');
    }
    return {
      candidates: entries.map(([k, s]) => ({
        id: String(s.id || k)
          .trim()
          .toUpperCase(),
        title: s.title || k,
        startDate: s.startDate || '',
        endDate: s.endDate || '',
        rawSem: s
      })),
      rawTeachers
    };
  }

  // 3) Direkte råt semester-objekt: { id: "F2026", title: "...", offerings: [...] }
  if (parsed.offerings || parsed.weeks || (parsed.startDate && parsed.endDate && parsed.title)) {
    return {
      candidates: [
        {
          id: String(parsed.id || 'IMP')
            .trim()
            .toUpperCase(),
          title: parsed.title || parsed.id || 'Importeret indholdsplan',
          startDate: parsed.startDate || '',
          endDate: parsed.endDate || '',
          rawSem: parsed
        }
      ],
      rawTeachers
    };
  }

  throw new Error(
    'Kunne ikke genkende en indholdsplan i JSON-filen (forventede feltet "semester", "offerings" eller "semesters").'
  );
}

function generateWeeksForDateRange(startDate, endDate, rawWeeks = []) {
  const rawByWk = new Map();
  /** @type {any[]} */
  const rawByIndex = [];
  for (const rw of rawWeeks || []) {
    if (!rw || typeof rw !== 'object') continue;
    rawByIndex.push(rw);
    if (rw.week !== undefined) rawByWk.set(Number(rw.week), rw);
  }

  if (!startDate || !endDate || endDate < startDate) {
    if (rawByIndex.length > 0) {
      return rawByIndex.map((rw, idx) => ({
        week: Number(rw.week || idx + 1),
        kind: ['normal', 'temauge', 'rejseuge'].includes(rw.kind) ? rw.kind : 'normal',
        title: rw.title || 'NORMAL',
        teachingDays: Number(rw.teachingDays ?? 5),
        teachingHours: Number(rw.teachingHours ?? 26.8),
        ubakHours: Number(rw.ubakHours ?? 14.5),
        overnightNights: Number(rw.overnightNights ?? 0),
        flyttedag: Boolean(rw.flyttedag),
        notes: rw.notes || '',
        ...(rw.offDays ? { offDays: rw.offDays } : {}),
        ...(Array.isArray(rw.overrideSchedule) ? { overrideSchedule: rw.overrideSchedule } : {})
      }));
    }
    return [];
  }

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const endDt = new Date(Date.UTC(ey, em - 1, ed));
  const dow = cur.getUTCDay() || 7;
  cur.setUTCDate(cur.getUTCDate() - (dow - 1)); // Mandag i startugen

  /** @type {any[]} */
  const generated = [];
  let idx = 0;
  let guard = 0;
  while (cur <= endDt && guard < 40) {
    const monIso = formatIsoDate(cur);
    const wkNum = getIsoWeekNumber(monIso);
    const match = rawByWk.get(wkNum) || (rawByWk.size === 0 ? rawByIndex[idx] : null) || {};
    const isFirst = idx === 0;
    const sunDt = new Date(cur);
    sunDt.setUTCDate(sunDt.getUTCDate() + 6);
    const isLast = sunDt >= endDt;

    const defKind = isFirst || isLast ? 'temauge' : 'normal';
    const kind = ['normal', 'temauge', 'rejseuge'].includes(match.kind) ? match.kind : defKind;

    generated.push({
      week: wkNum,
      kind,
      title: match.title || (isFirst ? 'INTROUGE' : isLast ? 'OUTROUGE' : 'NORMAL'),
      teachingDays: Number(match.teachingDays ?? (isFirst ? 4 : 5)),
      teachingHours: Number(match.teachingHours ?? (isFirst ? 19 : 26.8)),
      ubakHours: Number(match.ubakHours ?? (isFirst ? 14 : 14.8)),
      overnightNights: Number(match.overnightNights ?? 0),
      flyttedag: Boolean(match.flyttedag),
      notes: match.notes || '',
      ...(match.scheduleNotes ? { scheduleNotes: sanitizeRichHtml(match.scheduleNotes) } : {}),
      ...(match.offDays ? { offDays: match.offDays } : {}),
      ...(Array.isArray(match.overrideSchedule) ? { overrideSchedule: match.overrideSchedule } : {})
    });

    cur.setUTCDate(cur.getUTCDate() + 7);
    idx++;
    guard++;
  }
  return generated;
}

function buildDefaultPeriodsFromWeeks(weeks) {
  if (!weeks || weeks.length === 0) {
    return [
      {
        id: 'P1',
        name: 'Periode 1 (Idræt 1 & 2)',
        startWeek: 2,
        endWeek: 8,
        groups: ['idraet_b1', 'idraet_b2']
      },
      {
        id: 'P2',
        name: 'Periode 2 (Idræt 1 & 2)',
        startWeek: 10,
        endWeek: 17,
        groups: ['idraet_b1', 'idraet_b2']
      },
      {
        id: 'P3',
        name: 'Periode 3 (Idræt 1 & 2)',
        startWeek: 18,
        endWeek: 24,
        groups: ['idraet_b1', 'idraet_b2']
      },
      {
        id: 'K1',
        name: 'Periode 1 (Komp. & Insp.)',
        startWeek: 2,
        endWeek: 12,
        groups: ['kompetence', 'inspiration']
      },
      {
        id: 'K2',
        name: 'Periode 2 (Komp. & Insp.)',
        startWeek: 13,
        endWeek: 24,
        groups: ['kompetence', 'inspiration']
      },
      { id: 'HELE', name: 'Hele kurset', startWeek: 1, endWeek: 25, groups: ['dgl', 'faelles'] }
    ];
  }

  const firstTeachWk = weeks[Math.min(1, weeks.length - 1)].week;
  const lastTeachWk = weeks[Math.max(0, weeks.length - 2)].week;
  const t1 = weeks[Math.floor(weeks.length * 0.34)]?.week || firstTeachWk;
  const t2 = weeks[Math.min(weeks.length - 1, Math.floor(weeks.length * 0.38))]?.week || t1;
  const t3 = weeks[Math.floor(weeks.length * 0.68)]?.week || lastTeachWk;
  const t4 = weeks[Math.min(weeks.length - 1, Math.floor(weeks.length * 0.72))]?.week || t3;
  const mid1 = weeks[Math.floor(weeks.length * 0.5)]?.week || t2;
  const mid2 = weeks[Math.min(weeks.length - 1, Math.floor(weeks.length * 0.54))]?.week || mid1;

  return [
    {
      id: 'P1',
      name: 'Periode 1 (Idræt 1 & 2)',
      startWeek: firstTeachWk,
      endWeek: t1,
      groups: ['idraet_b1', 'idraet_b2']
    },
    {
      id: 'P2',
      name: 'Periode 2 (Idræt 1 & 2)',
      startWeek: t2,
      endWeek: t3,
      groups: ['idraet_b1', 'idraet_b2']
    },
    {
      id: 'P3',
      name: 'Periode 3 (Idræt 1 & 2)',
      startWeek: t4,
      endWeek: lastTeachWk,
      groups: ['idraet_b1', 'idraet_b2']
    },
    {
      id: 'K1',
      name: 'Periode 1 (Komp. & Insp.)',
      startWeek: firstTeachWk,
      endWeek: mid1,
      groups: ['kompetence', 'inspiration']
    },
    {
      id: 'K2',
      name: 'Periode 2 (Komp. & Insp.)',
      startWeek: mid2,
      endWeek: lastTeachWk,
      groups: ['kompetence', 'inspiration']
    },
    {
      id: 'HELE',
      name: 'Hele kurset',
      startWeek: weeks[0].week,
      endWeek: weeks[weeks.length - 1].week,
      groups: ['dgl', 'faelles']
    }
  ];
}

/**
 * Normaliserer et enkelt semester fuldstændigt til v33-datamodellen,
 * uden at mutere eksisterende tilstand.
 */
export function normalizeSingleSemesterForImport(
  rawSem,
  {
    overrideId = '',
    overrideTitle = '',
    existingTeachers = [],
    rawTeachers = [],
    archiveUnknownTeachers = true,
    createUnknownTeachers = true,
    templateFallbackSem = /** @type {any} */ (null)
  } = {}
) {
  const src = structuredCloneSafe(rawSem || {});
  const semId = String(overrideId || src.id || 'IMP')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!semId) throw new Error('Angiv en gyldig semester-kode (fx F2026 eller E2025).');

  const nowIso = new Date().toISOString();
  const title = String(overrideTitle || src.title || semId).trim();
  const startDate = String(src.startDate || '').trim();
  const endDate = String(src.endDate || '').trim();

  // 1) Byg lærer-opslagstabel (eksisterende lærere vinder ALTID, så eksisterende roller aldrig røres!)
  const byEmail = new Map();
  const byInits = new Map();
  const byName = new Map();
  const byNormName = new Map();
  const activeFirstExisting = [...(existingTeachers || [])]
    .filter((t) => t?.id && !t.mergedInto)
    .sort((a, b) => Number(Boolean(a.archived)) - Number(Boolean(b.archived)));

  for (const t of activeFirstExisting) {
    const em = t.id.toLowerCase().trim();
    byEmail.set(em, t);
    if (Array.isArray(t.aliases)) {
      for (const al of t.aliases) {
        const alLow = String(al || '')
          .toLowerCase()
          .trim();
        if (alLow && !byEmail.has(alLow)) byEmail.set(alLow, t);
      }
    }
    if (t.initials) {
      const ini = t.initials.toUpperCase().trim();
      if (ini && !byInits.has(ini)) byInits.set(ini, t);
    }
    if (t.name) {
      const lowNm = t.name.toLowerCase().trim();
      if (lowNm && !byName.has(lowNm)) byName.set(lowNm, t);
      const normNm = normalizePersonNameForMatch(t.name);
      if (normNm && normNm.length > 3 && !byNormName.has(normNm)) byNormName.set(normNm, t);
    }
  }

  const incomingTeacherHints = new Map();
  for (const rt of [...(rawTeachers || []), ...(Array.isArray(src.teachers) ? src.teachers : [])]) {
    if (!rt || typeof rt !== 'object') continue;
    if (rt.id) incomingTeacherHints.set(String(rt.id).toLowerCase().trim(), rt);
    if (rt.email) incomingTeacherHints.set(String(rt.email).toLowerCase().trim(), rt);
    if (rt.initials) incomingTeacherHints.set(String(rt.initials).toUpperCase().trim(), rt);
    if (rt.name) incomingTeacherHints.set(String(rt.name).toLowerCase().trim(), rt);
  }

  const addedTeachersMap = new Map();
  const matchedExistingEmails = new Set();

  const resolveSingleTeacherToken = (token) => {
    if (!token) return null;
    if (typeof token === 'object') {
      return resolveSingleTeacherToken(token.id || token.email || token.name || token.initials || '');
    }
    const clean = String(token).trim();
    if (!clean) return null;
    const low = clean.toLowerCase();
    const up = clean.toUpperCase();

    const hint = incomingTeacherHints.get(low) || incomingTeacherHints.get(up) || null;
    const localFromEmail = low.includes('@') ? normalizePersonNameForMatch(low.split('@')[0]) : '';

    // Tjek eksisterende lærere først — både direkte på token OG via hint (navn/initialer) så vi aldrig laver dubletter!
    let matchExisting =
      byEmail.get(low) ||
      byInits.get(up) ||
      byName.get(low) ||
      byNormName.get(normalizePersonNameForMatch(clean)) ||
      (localFromEmail ? byNormName.get(localFromEmail) || byInits.get(localFromEmail.toUpperCase()) : null);

    if (!matchExisting && hint) {
      const hEmail = String(hint.id || hint.email || '')
        .toLowerCase()
        .trim();
      const hNorm = normalizePersonNameForMatch(hint.name);
      matchExisting =
        (hEmail ? byEmail.get(hEmail) : null) ||
        (hNorm ? byNormName.get(hNorm) : null) ||
        activeFirstExisting.find((et) => areTeacherRecordsSamePerson(et, hint)) ||
        null;
    }

    if (matchExisting) {
      matchedExistingEmails.add(matchExisting.id);
      return matchExisting.id;
    }

    // Tjek om vi allerede har oprettet denne historiske lærer under denne import
    for (const at of addedTeachersMap.values()) {
      if (
        at.id === low ||
        at.initials === up ||
        at.name.toLowerCase() === low ||
        (hint && areTeacherRecordsSamePerson(at, hint))
      ) {
        return at.id;
      }
    }
    let name = '';
    let initials = '';
    const employment = hint?.employment === 'timelaerer' ? 'timelaerer' : 'fast';

    if (hint) {
      name = String(hint.name || clean).trim();
      initials = String(
        hint.initials ||
          name
            .split(/\s+/)
            .map((w) => w[0] || '')
            .join('')
            .slice(0, 3) ||
          'HI'
      ).toUpperCase();
    } else if (clean.includes('@')) {
      const localPart = low.split('@')[0];
      name = localPart
        .split(/[._-]/)
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
        .join(' ');
      initials = localPart.slice(0, 2).toUpperCase();
    } else if (clean.length <= 4 && /^[A-ZÆØÅ0-9]+$/i.test(clean)) {
      initials = up;
      name = `Tidligere underviser (${up})`;
    } else {
      name = clean;
      initials =
        clean
          .split(/\s+/)
          .map((w) => w[0] || '')
          .join('')
          .slice(0, 3)
          .toUpperCase() || 'HI';
    }

    // Når createUnknownTeachers er slået fra (standard i UI): opret INGEN nye lærere og gem aldrig fremmede e-mails!
    if (!createUnknownTeachers) {
      return clean.includes('@') ? initials || name : clean;
    }

    // Historisk pladsholder-ID uden @vih.dk (opfinder ALDRIG en e-mailadresse!)
    const histId = `hist:${slugifyId(initials || name)}`;
    if (byEmail.has(histId)) {
      matchedExistingEmails.add(histId);
      return histId;
    }
    if (!addedTeachersMap.has(histId)) {
      addedTeachersMap.set(histId, {
        id: histId,
        name,
        initials,
        employment,
        role: 'teacher',
        archived: Boolean(archiveUnknownTeachers),
        historicalFromSemester: semId,
        updatedAt: nowIso
      });
    }
    return histId;
  };

  const resolveTeacherArray = (rawList) => {
    if (!rawList) return [];
    /** @type {any[]} */
    const tokens = [];
    const arr = Array.isArray(rawList) ? rawList : [rawList];
    for (const item of arr) {
      if (typeof item === 'string' && !item.includes('@') && /[+,/&]/.test(item)) {
        item
          .split(/[+,/&]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => tokens.push(s));
      } else {
        tokens.push(item);
      }
    }
    const emails = tokens.map(resolveSingleTeacherToken).filter(Boolean);
    return [...new Set(emails)];
  };

  // Hvis rawTeachers var medsendt på topniveau i pakken, sørg også for at registrere dem
  for (const rt of rawTeachers || []) {
    if (rt && (rt.id || rt.email || rt.name)) {
      resolveSingleTeacherToken(rt.id || rt.email || rt.name);
    }
  }

  // 2) Helligdage for kursets årstal
  let holidays = Array.isArray(src.holidays) && src.holidays.length > 0 ? src.holidays : [];
  if (holidays.length === 0 && startDate) {
    const y1 = Number(startDate.slice(0, 4));
    const y2 = endDate ? Number(endDate.slice(0, 4)) : y1;
    const hMap = new Map();
    for (let yr = y1; yr <= Math.max(y1, y2); yr++) {
      for (const h of computeDanishHolidaysForYear(yr)) hMap.set(h.date, h);
    }
    holidays = [...hMap.values()];
  }

  // 3) Uger & Perioder
  const weeks = generateWeeksForDateRange(startDate, endDate, src.weeks);
  const periods =
    Array.isArray(src.periods) && src.periods.length > 0
      ? src.periods.map((p) => ({
          id: String(p.id || 'P1')
            .trim()
            .toUpperCase(),
          name: String(p.name || p.id || 'Periode').trim(),
          startWeek: Number(p.startWeek || weeks[0]?.week || 1),
          endWeek: Number(p.endWeek || weeks[weeks.length - 1]?.week || 25),
          groups: Array.isArray(p.groups) ? p.groups.map((g) => normalizeGroupKey(g)) : []
        }))
      : buildDefaultPeriodsFromWeeks(weeks);

  const validPeriodIds = new Set(periods.map((p) => p.id));
  const defaultPeriodForGroup = (grp) => {
    const match = periods.find((p) => (p.groups || []).includes(grp));
    if (match) return match.id;
    if (grp === 'dgl' || grp === 'faelles')
      return validPeriodIds.has('HELE') ? 'HELE' : periods[0]?.id || 'P1';
    if (grp === 'kompetence' || grp === 'inspiration')
      return validPeriodIds.has('K1') ? 'K1' : periods[0]?.id || 'P1';
    return validPeriodIds.has('P1') ? 'P1' : periods[0]?.id || 'P1';
  };

  // 4) Grundskema & ScheduleSlots
  const baseSchedule =
    Array.isArray(src.baseSchedule) && src.baseSchedule.length > 0
      ? src.baseSchedule
      : structuredCloneSafe(templateFallbackSem?.baseSchedule || []);

  const scheduleTemplates =
    Array.isArray(src.scheduleTemplates) && src.scheduleTemplates.length > 0
      ? src.scheduleTemplates
      : [
          {
            id: 'tpl-default',
            name: 'Grundskema Standard',
            notes: `Grundskema for ${title}`,
            schedule: structuredCloneSafe(baseSchedule)
          }
        ];

  const scheduleSlots =
    src.scheduleSlots ||
    structuredCloneSafe(
      templateFallbackSem?.scheduleSlots || {
        idraet_b1: [],
        idraet_b2: [],
        kompetence: [],
        inspiration: [],
        dgl: [],
        faelles: []
      }
    );
  const commonWeeklySubjects =
    Array.isArray(src.commonWeeklySubjects) && src.commonWeeklySubjects.length > 0
      ? src.commonWeeklySubjects
      : structuredCloneSafe(templateFallbackSem?.commonWeeklySubjects || []);

  // 5) Rejser, Temauger & Særlige dage
  const specialWeeks = (Array.isArray(src.specialWeeks) ? src.specialWeeks : []).map((sw, idx) => {
    const swWk = Number(sw.week || (sw.startDate ? getIsoWeekNumber(sw.startDate) : weeks[0]?.week || 1));
    return {
      id: sw.id || `${semId.toLowerCase()}-sw-${idx + 1}-${slugifyId(sw.title || 'uge')}`,
      week: swWk,
      startDate: sw.startDate || '',
      endDate: sw.endDate || sw.startDate || '',
      startTime: sw.startTime || '08:30',
      endTime: sw.endTime || '15:30',
      category: ['rejseuge', 'temauge', 'hjemmespor', 'saerlig_dag'].includes(sw.category)
        ? sw.category
        : /rejse|santa|ski|østrig|tur/i.test(sw.title || '')
          ? 'rejseuge'
          : 'temauge',
      weekIntegration: sw.weekIntegration || 'replace_daytime',
      icon: sw.icon || (/rejse|santa|ski|østrig/i.test(sw.title || '') ? '✈️' : '🎭'),
      title: String(sw.title || `Uge ${swWk}`).trim(),
      subtitle: String(sw.subtitle || '').trim(),
      dayCount: Number(sw.dayCount || 5),
      leaders: resolveTeacherArray(sw.leaders || sw.teachers || []),
      overnightNights: Number(sw.overnightNights || 0),
      purpose: sanitizeRichHtml(sw.purpose || sw.description || ''),
      internalNotes: String(sw.internalNotes || '').trim(),
      links: Array.isArray(sw.links) ? sw.links : [],
      schedule: Array.isArray(sw.schedule) ? sw.schedule : [],
      updatedAt: sw.updatedAt || nowIso
    };
  });

  // 6) Fag & Lektionsplaner (`offerings`)
  const usedOfferingIds = new Set();
  const groupCounts = { idraet_b1: 0, idraet_b2: 0, kompetence: 0, inspiration: 0, dgl: 0, faelles: 0 };
  let totalLessonsCount = 0;
  let filledLessonsCount = 0;

  const offerings = (Array.isArray(src.offerings) ? src.offerings : []).map((rawOff, idx) => {
    const grp = normalizeGroupKey(rawOff.group, rawOff.title);
    groupCounts[grp] = (groupCounts[grp] || 0) + 1;

    const rawPid = String(rawOff.periodId || rawOff.period || '')
      .trim()
      .toUpperCase();
    const periodId = validPeriodIds.has(rawPid) ? rawPid : defaultPeriodForGroup(grp);
    const teachers = resolveTeacherArray(rawOff.teachers || rawOff.teacher || []);
    const defUbak = FAGGRUPPER[grp]?.minUbak ?? 20;
    const ubakPct = Number(rawOff.ubakPct ?? defUbak);

    let offId = String(rawOff.id || '').trim();
    const prefix = `${semId.toLowerCase()}-`;
    if (!offId) {
      offId = `${prefix}${periodId.toLowerCase()}-${slugifyId(rawOff.title || `fag-${idx + 1}`)}`;
    } else if (/^[ef]\d{4}-/i.test(offId) && !offId.toLowerCase().startsWith(prefix)) {
      offId = prefix + offId.replace(/^[ef]\d{4}-/i, '');
    }
    if (usedOfferingIds.has(offId)) {
      offId = `${offId}-${idx + 1}`;
    }
    usedOfferingIds.add(offId);

    const lessons = (Array.isArray(rawOff.lessons) ? rawOff.lessons : []).map((les, lIdx) => {
      const lesTeachers = resolveTeacherArray(les.teachers || les.teacher || []);
      const titleStr = String(les.title || '').trim();
      const contentStr = String(les.content || les.description || '').trim();
      totalLessonsCount++;
      if (titleStr || contentStr) filledLessonsCount++;
      return {
        id: les.id || `${offId}-les-${lIdx + 1}`,
        date: String(les.date || '').trim(),
        time: String(les.time || '').trim(),
        teacher: lesTeachers[0] || teachers[0] || '',
        teachers: lesTeachers.length > 0 ? lesTeachers : teachers[0] ? [teachers[0]] : [],
        status: ['ide', 'forespurgt', 'bekraeftet'].includes(les.status) ? les.status : 'bekraeftet',
        title: titleStr,
        content: contentStr,
        songs: String(les.songs || '').trim(),
        links: Array.isArray(les.links) ? les.links : [],
        agendaItems: Array.isArray(les.agendaItems) ? les.agendaItems : [],
        ubakPct: Number(les.ubakPct ?? ubakPct),
        cancelled: Boolean(les.cancelled),
        cancelReason: String(les.cancelReason || '').trim(),
        benched: Boolean(les.benched),
        archived: Boolean(les.archived),
        updatedAt: les.updatedAt || nowIso
      };
    });

    return {
      id: offId,
      title: String(rawOff.title || `Fag ${idx + 1}`).trim(),
      group: grp,
      periodId,
      ...(grp === 'faelles' ? { scheduleBlockTitle: rawOff.scheduleBlockTitle || rawOff.title || '' } : {}),
      teachers,
      language: rawOff.language || 'Dansk',
      plannedHours: Number(
        rawOff.plannedHours ??
          (grp.startsWith('idraet') ? 30 : grp === 'kompetence' ? 45 : grp === 'inspiration' ? 18 : 24)
      ),
      ubakPct,
      useLessonAvgUbak: Boolean(rawOff.useLessonAvgUbak),
      enableSongLog: Boolean(
        rawOff.enableSongLog || (grp === 'faelles' && /sang|morgen|connected|aften/i.test(rawOff.title || ''))
      ),
      purpose: sanitizeRichHtml(rawOff.purpose || ''),
      ...(typeof rawOff.description === 'string'
        ? { description: sanitizeRichHtml(rawOff.description) }
        : {}),
      ubakExamples: sanitizeRichHtml(rawOff.ubakExamples || ''),
      practiceStory: sanitizeRichHtml(rawOff.practiceStory || ''),
      ...(Array.isArray(rawOff.practiceStories)
        ? {
            practiceStories: rawOff.practiceStories.map((ps, pIdx) => ({
              id: String(ps.id || `pstory-${pIdx + 1}`),
              title: String(ps.title || `Praksisfortælling #${pIdx + 1}`).trim(),
              content: sanitizeRichHtml(ps.content || ''),
              authorId: String(ps.authorId || ''),
              authorName: String(ps.authorName || ''),
              authorInitials: String(ps.authorInitials || ''),
              date: String(ps.date || ''),
              updatedAt: ps.updatedAt || nowIso
            }))
          }
        : {}),
      internalNotes: String(rawOff.internalNotes || '').trim(),
      todos: Array.isArray(rawOff.todos) ? rawOff.todos : [],
      lessons,
      revisions: Array.isArray(rawOff.revisions) ? rawOff.revisions.slice(0, 10) : [],
      archived: Boolean(rawOff.archived),
      lastReviewedAt: rawOff.lastReviewedAt || nowIso,
      updatedAt: rawOff.updatedAt || nowIso,
      updatedBy: resolveTeacherArray(rawOff.updatedBy)[0] || ''
    };
  });

  // 7) Rammedokumenter (`schoolDocs`) & `groupMeta`
  const rawDocs = src.schoolDocs || {};
  const schoolDocs = {
    purposeAndValues: sanitizeRichHtml(rawDocs.purposeAndValues || ''),
    pedagogicalCommunity: sanitizeRichHtml(rawDocs.pedagogicalCommunity || ''),
    guidanceAndMentors: sanitizeRichHtml(rawDocs.guidanceAndMentors || ''),
    teachingLanguage: sanitizeRichHtml(
      rawDocs.teachingLanguage || templateFallbackSem?.schoolDocs?.teachingLanguage || ''
    ),
    teachersStatement: sanitizeRichHtml(
      rawDocs.teachersStatement || templateFallbackSem?.schoolDocs?.teachersStatement || ''
    ),
    internalNotes: String(rawDocs.internalNotes || '').trim()
  };
  const docsFilledCount = [
    'purposeAndValues',
    'pedagogicalCommunity',
    'guidanceAndMentors',
    'teachingLanguage',
    'teachersStatement'
  ].filter((k) => (schoolDocs[k] || '').replace(/<[^>]*>/g, '').trim().length > 20).length;

  const fallbackGm = templateFallbackSem?.groupMeta || {};
  const rawGm = src.groupMeta || {};
  const groupMeta = {};
  for (const gk of ['idraet', 'kompetence', 'inspiration', 'dgl', 'faelles']) {
    const item = rawGm[gk] || fallbackGm[gk] || { title: gk, minUbakPct: 20, description: '' };
    groupMeta[gk] = {
      title: item.title || gk,
      minUbakPct: Number(item.minUbakPct ?? 20),
      description: sanitizeRichHtml(item.description || '')
    };
  }

  const lawChecklist =
    Array.isArray(src.lawChecklist) && src.lawChecklist.length > 0
      ? src.lawChecklist
      : structuredCloneSafe(templateFallbackSem?.lawChecklist || []).map((lw) => ({ ...lw, note: '' }));

  const checklist = (Array.isArray(src.checklist) ? src.checklist : [])
    .map((c, cIdx) => ({
      id: c.id || `${semId.toLowerCase()}-chk-${cIdx + 1}`,
      week: Number(c.week || 1),
      weekEnd: Math.max(Number(c.week || 1), Number(c.weekEnd || c.week || 1)),
      category: String(c.category || 'Historisk').trim(),
      title: String(c.title || '').trim(),
      sourceType: c.sourceType || 'general',
      sourceId: c.sourceId || '',
      targetOfferingId: c.targetOfferingId || '',
      owner: resolveTeacherArray(c.owner)[0] || '',
      done: Boolean(c.done ?? true),
      archived: Boolean(c.archived),
      updatedAt: c.updatedAt || nowIso
    }))
    .filter((c) => c.title);

  const semester = {
    id: semId,
    title,
    startDate: startDate || (weeks[0] ? `${new Date().getFullYear()}-01-06` : '2026-01-07'),
    endDate: endDate || '2026-06-27',
    totalWeeks: Number(src.totalWeeks || weeks.length || 24),
    bivuakMaxNights: Number(src.bivuakMaxNights ?? 2),
    authors: String(src.authors || 'Vejle Idrætshøjskole').trim(),
    approver: String(src.approver || 'Forstander Søren Steiniche').trim(),
    approvalDates: String(src.approvalDates || '').trim(),
    valuesSummary: String(src.valuesSummary || templateFallbackSem?.valuesSummary || '').trim(),
    baseSchedule,
    scheduleTemplates,
    scheduleSlots,
    commonWeeklySubjects,
    holidays,
    flyttedage: Array.isArray(src.flyttedage) ? src.flyttedage : [],
    periods,
    weeks,
    offerings,
    checklist,
    lawChecklist,
    specialWeeks,
    crossThemes: Array.isArray(src.crossThemes) ? src.crossThemes : [],
    groupMeta,
    schoolDocs,
    snapshots: [],
    viggoSyncedDates: src.viggoSyncedDates || {},
    subcollectionsV32: true,
    metaUpdatedAt: nowIso,
    _isStub: false
  };

  return {
    semester,
    addedTeachers: [...addedTeachersMap.values()],
    matchedTeachersCount: matchedExistingEmails.size,
    summary: {
      semId,
      title,
      startDate: semester.startDate,
      endDate: semester.endDate,
      weeksCount: weeks.length,
      periodsCount: periods.length,
      offeringsCount: offerings.length,
      groupCounts,
      totalLessonsCount,
      filledLessonsCount,
      specialWeeksCount: specialWeeks.length,
      docsFilledCount
    }
  };
}

/**
 * Bygger en selvstændig, ren `vih-single-semester` JSON-pakke til eksport af ét enkelt semester.
 */
export function buildSingleSemesterExportPackage(semester, allTeachers = [], schemaVersion = 33) {
  const cleanSem = structuredCloneSafe(semester);
  delete cleanSem._isStub;

  // Find de lærere der faktisk optræder på dette semester
  const usedEmails = new Set();
  for (const o of cleanSem.offerings || []) {
    (o.teachers || []).forEach((e) => usedEmails.add(e));
    for (const l of o.lessons || []) {
      if (l.teacher) usedEmails.add(l.teacher);
      (l.teachers || []).forEach((e) => usedEmails.add(e));
    }
  }
  for (const sw of cleanSem.specialWeeks || []) {
    (sw.leaders || []).forEach((e) => usedEmails.add(e));
  }

  const relevantTeachers = (allTeachers || [])
    .filter((t) => usedEmails.has(t.id))
    .map(({ id, name, initials, employment }) => ({ id, name, initials, employment }));

  return {
    kind: 'vih-single-semester',
    exportedAt: new Date().toISOString(),
    app: 'VIH Indholdsplan',
    schemaVersion,
    teachers: relevantTeachers,
    semester: cleanSem
  };
}
