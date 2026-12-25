/**
 * Let Tabel-Eksport & Paste-Import til fagets lektionsplan:
 * - Kopiér hele planen som TSV direkte til Excel / Google Sheets (inkl. sikker håndtering af linjeskift i celler)
 * - Download som dansk Excel-venlig CSV (UTF-8 med BOM og semikolon)
 * - Indsæt (Ctrl+V / Cmd+V) fra Excel, Google Sheets, Word-tabeller eller Markdown-tabeller med Live Forhåndsvisning
 * - Automatisk låst sikkerhedsversion før import, så alt kan fortrydes med 1 klik!
 */

import {
  analyzeOfferingSchedule,
  formatDanishDate,
  generateLessonsForOffering,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import { escapeHtml, showToast } from './utils.js';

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
  september: 9,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

function quoteCell(val, sep = '\t') {
  const s = String(val ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  if (s.includes(sep) || s.includes('\n') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function statusToLabel(les, isAutoCancelled = false) {
  if (les.cancelled || isAutoCancelled) return 'Aflyst';
  if (les.status === 'bekraeftet') return 'Bekræftet';
  if (les.status === 'forespurgt') return 'Forespurgt';
  return 'Idé';
}

function parseStatusCell(raw) {
  const low = String(raw || '')
    .toLowerCase()
    .trim();
  if (!low) return { status: 'ide', cancelled: false };
  if (low.includes('aflys') || low === 'cancelled' || low.startsWith('🚫')) {
    return { status: 'ide', cancelled: true };
  }
  if (
    low.includes('bekræft') ||
    low.includes('bekraeft') ||
    low.includes('godkend') ||
    low.startsWith('✅')
  ) {
    return { status: 'bekraeftet', cancelled: false };
  }
  if (low.includes('forespurg') || low.includes('afvent') || low.startsWith('📩')) {
    return { status: 'forespurgt', cancelled: false };
  }
  return { status: 'ide', cancelled: false };
}

/**
 * RFC-4180 kompatibel tabel-splitter der bevarer linjeskift inde i "..."-citerede Excel/Sheets-celler!
 */
function splitDelimitedTable(rawText, delimiter) {
  const text = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function detectAndSplitRows(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return [];

  // 1) Markdown-tabel (| Dato | Emne | ...)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
  const pipeLines = lines.filter((l) => l.includes('|'));
  if (pipeLines.length >= Math.max(1, Math.floor(lines.length * 0.7)) && !trimmed.includes('\t')) {
    const mdRows = [];
    for (const ln of lines) {
      const clean = ln.trim().replace(/^\|/, '').replace(/\|$/, '');
      const cells = clean.split('|').map((c) => c.trim());
      // Spring markdown-separatorrække over (--- | ---)
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue;
      if (cells.some(Boolean)) mdRows.push(cells);
    }
    return mdRows;
  }

  // 2) Tjek forekomst af \t vs ; vs , uden for anførselstegn på første ikke-tomme linje
  let firstLine = '';
  let inQ = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '"') inQ = !inQ;
    if (!inQ && (ch === '\n' || ch === '\r')) break;
    firstLine += ch;
  }
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;

  let delim = '\t';
  if (tabCount > 0) delim = '\t';
  else if (semiCount > 0) delim = ';';
  else if (commaCount >= 2) delim = ',';

  return splitDelimitedTable(trimmed, delim);
}

/**
 * Parser danske og ISO datoformater til YYYY-MM-DD (eller 'BENCH' hvis Bænk).
 */
function parseFlexibleDateCell(raw, defaultYear = 2027) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === 'bænk' || low === 'baenk' || low === 'bench' || low === 'idébank') {
    return 'BENCH';
  }

  // 1) YYYY-MM-DD eller YYYY/MM/DD
  const isoM = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoM) {
    return `${isoM[1]}-${isoM[2].padStart(2, '0')}-${isoM[3].padStart(2, '0')}`;
  }

  // 2) DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY eller "Ons 13/01"
  const dmM = s.match(/(?:^|\s)(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?(?:\s|$)/);
  if (dmM) {
    const day = Number(dmM[1]);
    const month = Number(dmM[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      let yr = defaultYear;
      if (dmM[3]) {
        yr = dmM[3].length === 2 ? 2000 + Number(dmM[3]) : Number(dmM[3]);
      }
      return `${yr}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // 3) "13. januar" / "19. jan 2027"
  const txtM = low.match(/(\d{1,2})\.?\s+([a-zæøå]{3,9})(?:\s+(20\d{2}))?/);
  if (txtM && DANISH_MONTHS[txtM[2]]) {
    const day = Number(txtM[1]);
    const month = DANISH_MONTHS[txtM[2]];
    const yr = txtM[3] ? Number(txtM[3]) : defaultYear;
    if (day >= 1 && day <= 31) {
      return `${yr}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function buildLessonsDelimitedString(
  sem,
  offering,
  allTeachers,
  { delimiter = '\t', includeBench = true, includeCancelled = true, showSongs = false } = {}
) {
  const tMap = new Map((allTeachers || []).map((t) => [t.id, t]));
  const activeLessons = (offering.lessons || [])
    .filter((l) => !l.archived && !l.benched)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
  const benchedLessons = (offering.lessons || []).filter((l) => !l.archived && l.benched);

  const periodObj = (sem.periods || []).find((p) => p.id === offering.periodId);
  const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, activeLessons, periodObj);

  const headers = ['Dato', 'Tid', 'Lærere', 'Emne', 'Beskrivelse', 'UBAK %', 'Status'];
  if (showSongs) headers.push('Sange');

  const lines = [headers.map((h) => quoteCell(h, delimiter)).join(delimiter)];

  for (const l of activeLessons) {
    const al = lessonAlerts.get(l.id);
    const isAutoCanc = al?.type === 'auto_cancelled' && !l.ignoreAutoCancel;
    const isCanc = Boolean(l.cancelled || isAutoCanc);
    if (isCanc && !includeCancelled) continue;

    const tArr = Array.isArray(l.teachers) ? l.teachers : l.teacher ? [l.teacher] : [];
    const inits = tArr
      .map((v) => tMap.get(v)?.initials || v)
      .filter(Boolean)
      .join('+');

    const row = [
      l.date || '',
      l.time || '',
      inits,
      l.title || '',
      l.content || '',
      String(l.ubakPct ?? offering.ubakPct ?? 20),
      statusToLabel(l, isAutoCanc)
    ];
    if (showSongs) row.push(l.songs || '');
    lines.push(row.map((c) => quoteCell(c, delimiter)).join(delimiter));
  }

  if (includeBench) {
    for (const bl of benchedLessons) {
      const row = [
        'BÆNK',
        '',
        '',
        bl.title || '',
        bl.content || '',
        String(bl.ubakPct ?? offering.ubakPct ?? 20),
        statusToLabel(bl, false)
      ];
      if (showSongs) row.push(bl.songs || '');
      lines.push(row.map((c) => quoteCell(c, delimiter)).join(delimiter));
    }
  }

  return lines.join('\n');
}

function resolveTeacherCell(rawInits, allTeachers, fallbackTeachers = []) {
  const s = String(rawInits || '').trim();
  if (!s) return fallbackTeachers.length ? [fallbackTeachers[0]] : [];
  const byInit = new Map((allTeachers || []).map((t) => [(t.initials || '').toUpperCase(), t.id]));
  const byEmail = new Map((allTeachers || []).map((t) => [t.id.toLowerCase(), t.id]));
  const tokens = s
    .split(/[+,/&;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out = [];
  for (const tok of tokens) {
    if (byEmail.has(tok.toLowerCase())) out.push(byEmail.get(tok.toLowerCase()));
    else if (byInit.has(tok.toUpperCase())) out.push(byInit.get(tok.toUpperCase()));
    else out.push(tok.toUpperCase());
  }
  return [...new Set(out)];
}

/**
 * Parser indsat tabel-tekst til strukturerede lektionsrækker og vurderer om tabellen er dato-baseret eller rækkefølge-baseret.
 */
function parsePastedLessonsTable(rawText, sem, offering, allTeachers) {
  const rows = detectAndSplitRows(rawText);
  if (rows.length === 0) {
    return { rows: [], hasDates: false, summary: 'Indsæt en tabel herover for at se forhåndsvisning.' };
  }

  const defaultYear = Number(String(sem.startDate || '2027-01-06').slice(0, 4)) || 2027;
  const firstRow = rows[0].map((c) => c.toLowerCase().trim());

  // Tjek om række 0 er en kolonneoverskrift
  const headerKeywords = [
    'dato',
    'date',
    'tid',
    'time',
    'kl.',
    'lærer',
    'underviser',
    'initial',
    'emne',
    'titel',
    'tema',
    'beskrivelse',
    'indhold',
    'noter',
    'ubak',
    'status',
    'sang'
  ];
  const firstRowDate = parseFlexibleDateCell(rows[0][0], defaultYear);
  const hasHeader =
    !firstRowDate && firstRow.some((cell) => headerKeywords.some((kw) => cell === kw || cell.startsWith(kw)));

  const colMap = {
    date: -1,
    time: -1,
    teachers: -1,
    title: -1,
    content: -1,
    ubak: -1,
    status: -1,
    songs: -1
  };

  if (hasHeader) {
    firstRow.forEach((h, idx) => {
      if (colMap.date === -1 && (h.includes('dato') || h === 'date' || h === 'dag')) colMap.date = idx;
      else if (colMap.time === -1 && (h.includes('tid') || h === 'time' || h.startsWith('kl')))
        colMap.time = idx;
      else if (
        colMap.teachers === -1 &&
        (h.includes('lærer') || h.includes('underviser') || h.includes('init'))
      )
        colMap.teachers = idx;
      else if (
        colMap.title === -1 &&
        (h.includes('emne') || h.includes('titel') || h.includes('tema') || h === 'overskrift')
      )
        colMap.title = idx;
      else if (
        colMap.content === -1 &&
        (h.includes('beskriv') || h.includes('indhold') || h.includes('note') || h.includes('øvels'))
      )
        colMap.content = idx;
      else if (colMap.ubak === -1 && h.includes('ubak')) colMap.ubak = idx;
      else if (colMap.status === -1 && h.includes('status')) colMap.status = idx;
      else if (colMap.songs === -1 && (h.includes('sang') || h.includes('hsb'))) colMap.songs = idx;
    });
    // Hvis kun "Indhold" blev fundet og intet "Emne", brug Indhold som titel
    if (colMap.title === -1 && colMap.content !== -1) {
      colMap.title = colMap.content;
      colMap.content = -1;
    }
  } else {
    // Ingen overskriftsrække: gæt kolonne-struktur ud fra indholdet!
    const sample = rows[0];
    if (firstRowDate) {
      colMap.date = 0;
      const c1IsTime = sample[1] && /^\d{1,2}[.:]\d{2}/.test(sample[1].trim());
      if (c1IsTime && sample.length >= 5) {
        // Samme struktur som vores egen eksport: Dato | Tid | Lærere | Emne | Beskrivelse | UBAK | Status | Sange
        colMap.time = 1;
        colMap.teachers = 2;
        colMap.title = 3;
        colMap.content = 4;
        if (sample.length >= 6) colMap.ubak = 5;
        if (sample.length >= 7) colMap.status = 6;
        if (sample.length >= 8) colMap.songs = 7;
      } else if (c1IsTime) {
        colMap.time = 1;
        colMap.title = 2;
        if (sample.length >= 4) colMap.content = 3;
      } else {
        colMap.title = 1;
        if (sample.length >= 3) colMap.content = 2;
        if (sample.length >= 4) colMap.ubak = 3;
      }
    } else {
      // Ren emneliste uden datoer: Emne | Beskrivelse | (UBAK %)
      colMap.title = 0;
      if (sample.length >= 2) colMap.content = 1;
      if (sample.length >= 3) colMap.ubak = 2;
    }
  }

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const parsed = [];
  let dateRowCount = 0;

  for (const r of dataRows) {
    const getC = (idx) => (idx >= 0 && idx < r.length ? String(r[idx] || '').trim() : '');
    const rawDate = getC(colMap.date);
    const parsedDate = colMap.date >= 0 ? parseFlexibleDateCell(rawDate, defaultYear) : null;
    if (parsedDate && parsedDate !== 'BENCH') dateRowCount++;

    const rawTime = getC(colMap.time).replace(/\./g, ':');
    const rawTeachers = getC(colMap.teachers);
    let title = getC(colMap.title);
    let content = getC(colMap.content);

    // Hvis titel-cellen har flere linjer og beskrivelse er tom, brug linje 1 som emne og resten som beskrivelse
    if (title.includes('\n') && !content) {
      const parts = title
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
      title = parts[0] || '';
      content = parts.slice(1).join('\n');
    }

    const rawUbak = getC(colMap.ubak).replace('%', '').replace(',', '.').trim();
    const ubakNum =
      rawUbak !== '' && !Number.isNaN(Number(rawUbak))
        ? Math.max(0, Math.min(100, Math.round(Number(rawUbak))))
        : (offering.ubakPct ?? 20);

    const stInfo = parseStatusCell(getC(colMap.status));
    const songs = getC(colMap.songs);

    // Spring helt tomme rækker over (medmindre en gyldig dato blev angivet)
    if (!parsedDate && !title && !content) continue;

    parsed.push({
      parsedDate, // 'YYYY-MM-DD' | 'BENCH' | null
      rawDate,
      time: rawTime,
      hasExplicitTeachers: Boolean(rawTeachers),
      teachers: resolveTeacherCell(rawTeachers, allTeachers, offering.teachers || []),
      title,
      content,
      hasExplicitUbak: rawUbak !== '',
      ubakPct: ubakNum,
      hasExplicitStatus: Boolean(getC(colMap.status)),
      status: stInfo.status,
      cancelled: stInfo.cancelled,
      hasExplicitSongs: colMap.songs >= 0,
      songs
    });
  }

  return {
    rows: parsed,
    hasDates: dateRowCount > 0
  };
}

/**
 * Bygger den nye lessons-liste ud fra de parsede rækker + valgt import-tilstand ('merge' | 'empty_only' | 'replace'),
 * og returnerer både `nextLessons` og en forhåndsvisnings-rapport til UI'et!
 */
function simulateTableImport(parsedResult, sem, offering, mode = 'merge') {
  const { rows, hasDates } = parsedResult;
  if (!rows || rows.length === 0) {
    return {
      nextLessons: offering.lessons || [],
      previewRows: [],
      stats: { updated: 0, created: 0, benched: 0, skipped: 0 }
    };
  }

  const baseLessons = JSON.parse(JSON.stringify(offering.lessons || []));
  const archived = baseLessons.filter((l) => l.archived);
  let active = baseLessons
    .filter((l) => !l.archived && !l.benched)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
  const benched = baseLessons.filter((l) => !l.archived && l.benched);

  // Auto-generér skemadatoer hvis faget endnu har 0 datoer og vi fletter ind
  if (active.length === 0 && (mode !== 'replace' || !hasDates)) {
    const gen = generateLessonsForOffering(sem, offering);
    active = gen;
  }

  const periodObj = (sem.periods || []).find((p) => p.id === offering.periodId);
  const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, active, periodObj);
  const isSlotEmpty = (l) => !(l.title || '').trim() && !(l.content || '').trim();

  const stats = { updated: 0, created: 0, benched: 0, skipped: 0 };
  const previewRows = [];

  if (mode === 'replace' && hasDates) {
    const replacedActive = [];
    const replacedBench = [];
    rows.forEach((r, i) => {
      if (r.parsedDate === 'BENCH' || !r.parsedDate) {
        replacedBench.push({
          id: `bench-imp-${Date.now()}-${i}`,
          date: '',
          time: '',
          teacher: '',
          teachers: [],
          title: r.title || 'Uden titel',
          content: r.content || '',
          songs: r.songs || '',
          ubakPct: r.ubakPct,
          status: r.status,
          benched: true,
          archived: false
        });
        stats.benched++;
        previewRows.push({ when: '🪑 Bænk', title: r.title, action: 'Ny på Bænken', badge: 'badge-info' });
      } else {
        const defT = r.teachers;
        replacedActive.push({
          id: `les-imp-${Date.now()}-${i}`,
          date: r.parsedDate,
          time: r.time || '10:20-11:50',
          teacher: defT[0] || '',
          teachers: defT,
          status: r.status,
          title: r.title,
          content: r.content,
          songs: r.songs || '',
          cancelled: r.cancelled,
          cancelReason: '',
          ubakPct: r.ubakPct,
          archived: false
        });
        stats.created++;
        previewRows.push({
          when: `${formatDanishDate(r.parsedDate)} ${r.time || ''}`.trim(),
          title: r.title || '(Tom dato)',
          action: 'Sættes i ny plan',
          badge: 'badge-ok'
        });
      }
    });
    return {
      nextLessons: [...replacedActive, ...replacedBench, ...archived],
      previewRows,
      stats
    };
  }

  if (hasDates) {
    // Match på Dato (+ Tid hvis flere moduler samme dag)
    const usedIds = new Set();
    const newBenched = mode === 'replace' ? [] : [...benched];

    rows.forEach((r, i) => {
      if (r.parsedDate === 'BENCH' || !r.parsedDate) {
        if (!r.title && !r.content) return;
        // Undgå duplikat på bænken hvis samme titel allerede ligger der
        const dupIdx = newBenched.findIndex(
          (b) => (b.title || '').toLowerCase().trim() === (r.title || '').toLowerCase().trim()
        );
        if (dupIdx !== -1) {
          if (mode !== 'empty_only') {
            newBenched[dupIdx] = {
              ...newBenched[dupIdx],
              content: r.content || newBenched[dupIdx].content,
              ubakPct: r.hasExplicitUbak ? r.ubakPct : newBenched[dupIdx].ubakPct,
              ...(r.hasExplicitSongs ? { songs: r.songs } : {})
            };
            stats.updated++;
            previewRows.push({
              when: '🪑 Bænk',
              title: r.title,
              action: 'Opdaterer bænk-emne',
              badge: 'badge-info'
            });
          } else {
            stats.skipped++;
          }
        } else {
          newBenched.push({
            id: `bench-imp-${Date.now()}-${i}`,
            date: '',
            time: '',
            teacher: '',
            teachers: [],
            title: r.title,
            content: r.content,
            songs: r.songs || '',
            ubakPct: r.ubakPct,
            status: r.status,
            benched: true,
            archived: false
          });
          stats.benched++;
          previewRows.push({
            when: '🪑 Bænk',
            title: r.title,
            action: 'Tilføjes på Bænken',
            badge: 'badge-info'
          });
        }
        return;
      }

      // Find eksisterende dato-slot
      let match = active.find(
        (l) => !usedIds.has(l.id) && l.date === r.parsedDate && (!r.time || l.time === r.time)
      );
      if (!match) {
        match = active.find((l) => !usedIds.has(l.id) && l.date === r.parsedDate);
      }

      if (match) {
        usedIds.add(match.id);
        if (mode === 'empty_only' && !isSlotEmpty(match)) {
          stats.skipped++;
          previewRows.push({
            when: formatDanishDate(match.date),
            title: r.title,
            action: `Springer over (har "${match.title}")`,
            badge: 'badge-neutral'
          });
          return;
        }
        match.title = r.title;
        match.content = r.content;
        if (r.time) match.time = r.time;
        if (r.hasExplicitTeachers) {
          match.teachers = r.teachers;
          match.teacher = r.teachers[0] || '';
        }
        if (r.hasExplicitUbak) match.ubakPct = r.ubakPct;
        if (r.hasExplicitStatus) {
          match.status = r.status;
          match.cancelled = r.cancelled;
        }
        if (r.hasExplicitSongs) match.songs = r.songs;
        stats.updated++;
        previewRows.push({
          when: `${formatDanishDate(match.date)} (${match.time})`,
          title: r.title || '(Rydder emne)',
          action: 'Opdaterer dato',
          badge: 'badge-ok'
        });
      } else {
        const defT = r.teachers;
        active.push({
          id: `les-imp-${Date.now()}-${i}`,
          date: r.parsedDate,
          time: r.time || '10:20-11:50',
          teacher: defT[0] || '',
          teachers: defT,
          status: r.status,
          title: r.title,
          content: r.content,
          songs: r.songs || '',
          cancelled: r.cancelled,
          cancelReason: '',
          ubakPct: r.ubakPct,
          archived: false
        });
        stats.created++;
        previewRows.push({
          when: `${formatDanishDate(r.parsedDate)} (${r.time || '10:20-11:50'})`,
          title: r.title,
          action: 'Opretter ny dato',
          badge: 'badge-warn'
        });
      }
    });

    active.sort(
      (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
    );
    return {
      nextLessons: [...active, ...newBenched, ...archived],
      previewRows,
      stats
    };
  }

  // Rækkefølge-baseret import (tabellen havde ingen datoer — kun Emne | Beskrivelse | UBAK)
  const nonCancelled = active.filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
  const targetPool = mode === 'empty_only' ? nonCancelled.filter(isSlotEmpty) : nonCancelled;
  const newBenched = [...benched];

  rows.forEach((r, idx) => {
    if (idx < targetPool.length) {
      const slot = targetPool[idx];
      slot.title = r.title;
      slot.content = r.content;
      if (r.hasExplicitUbak) slot.ubakPct = r.ubakPct;
      if (r.hasExplicitSongs) slot.songs = r.songs;
      stats.updated++;
      previewRows.push({
        when: `#${idx + 1} · ${formatDanishDate(slot.date)}`,
        title: r.title,
        action: 'Sættes på aktiv dato',
        badge: 'badge-ok'
      });
    } else {
      newBenched.push({
        id: `bench-imp-${Date.now()}-${idx}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        title: r.title,
        content: r.content,
        songs: r.songs || '',
        ubakPct: r.ubakPct,
        status: 'ide',
        benched: true,
        archived: false
      });
      stats.benched++;
      previewRows.push({
        when: '🪑 Bænk (overskud)',
        title: r.title,
        action: 'Lægges på Bænken',
        badge: 'badge-info'
      });
    }
  });

  return {
    nextLessons: [...active, ...newBenched, ...archived],
    previewRows,
    stats
  };
}

export function renderTableIoModalHtml(offering) {
  return `
    <div id="table-io-modal" class="modal hidden">
      <div class="modal-card" style="max-width:820px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">📋 Tabel-eksport & Paste-import — ${escapeHtml(offering.title)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Redigér nemt lektionsplanen i Excel, Google Sheets eller direkte herunder — der gemmes automatisk en låst sikkerhedsversion før import.</p>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-table-io" title="Luk vindue">✕</button>
        </div>

        <!-- TRIN 1: EKSPORTÉR / KOPIÉR -->
        <div class="tio-export-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap;">
            <div>
              <strong class="small">1. Hent nuværende plan ud som tabel</strong>
              <div style="display:flex;gap:.85rem;margin-top:.25rem;flex-wrap:wrap;">
                <label class="checkbox-line small" style="margin:0;"><input type="checkbox" id="tio-inc-bench" checked /> Medtag Bænken (Dato = BÆNK)</label>
                <label class="checkbox-line small" style="margin:0;"><input type="checkbox" id="tio-inc-canc" checked /> Medtag aflyste dage</label>
              </div>
            </div>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-tio-copy-tsv" title="Kopierer til udklipsholder klar til Ctrl+V i Excel eller Google Sheets">📋 Kopiér til Excel / Sheets</button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-tio-download-csv">⬇ Download CSV</button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-tio-load-editor" title="Indlæser den nuværende tabel direkte i feltet herunder til hurtig tekst-redigering">📝 Redigér direkte herunder</button>
            </div>
          </div>
        </div>

        <!-- TRIN 2: PASTE & FORHÅNDSVIS -->
        <div style="margin-top:.85rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.35rem;">
            <strong class="small">2. Indsæt (Ctrl+V / Cmd+V) redigeret tabel fra Excel, Google Sheets eller Word</strong>
            <select id="tio-import-mode" style="font-size:.8rem;padding:.24rem .5rem;max-width:310px;">
              <option value="merge">🔄 Opdatér / flet ind på datoer (bevar øvrige)</option>
              <option value="empty_only">🛡️ Udfyld KUN tomme datoer (rør aldrig planlagte)</option>
              <option value="replace">♻️ Erstat hele fagets lektionsplan med tabellen</option>
            </select>
          </div>

          <textarea id="tio-paste-area" rows="8" class="full-w tio-textarea" placeholder="Klik her og tryk Ctrl+V (eller Cmd+V) for at indsætte rækker fra Excel / Google Sheets...&#10;&#10;Forstår både fulde tabeller (Dato | Tid | Lærere | Emne | Beskrivelse | UBAK % | Status) og simple lister (Emne | Beskrivelse)."></textarea>

          <div id="tio-preview-host" class="tio-preview-host"></div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:.85rem;gap:.5rem;flex-wrap:wrap;">
            <span class="small muted">🔒 Der gemmes automatisk en låst version i <em>Versioner</em> før import.</span>
            <div style="display:flex;gap:.45rem;">
              <button type="button" class="btn btn-sm btn-outline" id="btn-tio-clear">Ryd felt</button>
              <button type="button" class="btn btn-primary" id="btn-tio-apply" disabled>✓ Importer tabel til lektionsplan</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindTableIoModal(container, store, sem, getFreshOffering, showSongs, flushAllPendingSaves) {
  const modal = container.querySelector('#table-io-modal');
  if (!modal) return;

  const pasteArea = modal.querySelector('#tio-paste-area');
  const modeSel = modal.querySelector('#tio-import-mode');
  const previewHost = modal.querySelector('#tio-preview-host');
  const applyBtn = modal.querySelector('#btn-tio-apply');
  const incBenchChk = modal.querySelector('#tio-inc-bench');
  const incCancChk = modal.querySelector('#tio-inc-canc');

  let latestSim = null;

  const updatePreview = () => {
    const raw = pasteArea.value;
    if (!raw.trim()) {
      latestSim = null;
      applyBtn.disabled = true;
      previewHost.innerHTML = '';
      return;
    }
    const off = getFreshOffering();
    const parsed = parsePastedLessonsTable(raw, sem, off, store.state.teachers);
    if (parsed.rows.length === 0) {
      latestSim = null;
      applyBtn.disabled = true;
      previewHost.innerHTML = `<div class="small muted" style="padding:.5rem 0;">Ingen gyldige rækker fundet endnu.</div>`;
      return;
    }
    const sim = simulateTableImport(parsed, sem, off, modeSel.value);
    latestSim = sim;
    applyBtn.disabled = false;

    const { updated, created, benched, skipped } = sim.stats;
    previewHost.innerHTML = `
      <div class="tio-preview-bar">
        <span><strong>Forhåndsvisning (${parsed.rows.length} rækker læst${parsed.hasDates ? ' med datoer' : ' i rækkefølge uden datoer'}):</strong></span>
        <div style="display:flex;gap:.35rem;flex-wrap:wrap;">
          ${updated ? `<span class="badge badge-ok">${updated} datoer opdateres</span>` : ''}
          ${created ? `<span class="badge badge-warn">${created} nye datoer</span>` : ''}
          ${benched ? `<span class="badge badge-info">${benched} på Bænken</span>` : ''}
          ${skipped ? `<span class="badge badge-neutral">${skipped} springes over</span>` : ''}
        </div>
      </div>
      <div class="tio-preview-list">
        ${sim.previewRows
          .slice(0, 18)
          .map(
            (pr) => `
          <div class="tio-prev-row">
            <span class="tio-prev-when">${escapeHtml(pr.when)}</span>
            <strong class="tio-prev-title">${escapeHtml(pr.title || '(Tom)')}</strong>
            <span class="badge ${pr.badge}">${escapeHtml(pr.action)}</span>
          </div>
        `
          )
          .join('')}
        ${sim.previewRows.length > 18 ? `<div class="small muted" style="padding:.25rem .4rem;">... og ${sim.previewRows.length - 18} rækker mere</div>` : ''}
      </div>
    `;
  };

  container.querySelector('#btn-open-table-io')?.addEventListener('click', () => {
    flushAllPendingSaves();
    modal.classList.remove('hidden');
    updatePreview();
  });

  modal.querySelector('#btn-close-table-io')?.addEventListener('click', () => {
    modal.classList.add('hidden');
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });

  modal.querySelector('#btn-tio-copy-tsv')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const off = getFreshOffering();
    const tsv = buildLessonsDelimitedString(sem, off, store.state.teachers, {
      delimiter: '\t',
      includeBench: incBenchChk.checked,
      includeCancelled: incCancChk.checked,
      showSongs
    });
    try {
      await navigator.clipboard.writeText(tsv);
      showToast('📋 Tabel kopieret! Åbn Excel eller Google Sheets og tryk Ctrl+V / Cmd+V.');
    } catch {
      pasteArea.value = tsv;
      pasteArea.select();
      document.execCommand('copy');
      showToast('📋 Tabel kopieret til udklipsholder!');
    }
  });

  modal.querySelector('#btn-tio-download-csv')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const off = getFreshOffering();
    const csv =
      '\uFEFF' +
      buildLessonsDelimitedString(sem, off, store.state.teachers, {
        delimiter: ';',
        includeBench: incBenchChk.checked,
        includeCancelled: incCancChk.checked,
        showSongs
      });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = off.title.toLowerCase().replace(/[^a-z0-9æøå]+/gi, '-');
    a.href = url;
    a.download = `lektionsplan-${safeName}-${sem.id.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('⬇ CSV-fil downloadet (klar til Excel)');
  });

  modal.querySelector('#btn-tio-load-editor')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const off = getFreshOffering();
    pasteArea.value = buildLessonsDelimitedString(sem, off, store.state.teachers, {
      delimiter: '\t',
      includeBench: incBenchChk.checked,
      includeCancelled: incCancChk.checked,
      showSongs
    });
    updatePreview();
    pasteArea.focus();
  });

  pasteArea.addEventListener('input', updatePreview);
  modeSel.addEventListener('change', updatePreview);

  modal.querySelector('#btn-tio-clear')?.addEventListener('click', () => {
    pasteArea.value = '';
    updatePreview();
  });

  applyBtn.addEventListener('click', async () => {
    if (!latestSim) return;
    flushAllPendingSaves();
    const off = getFreshOffering();
    modal.classList.add('hidden');
    await store.upsertLessons(
      off.id,
      latestSim.nextLessons,
      `🔒 Før tabel-import (${latestSim.stats.updated} opdateret, ${latestSim.stats.created} nye)`,
      { pinSnapshot: true }
    );
    showToast(`✓ Tabel importeret! (Sikkerhedsversion gemt under 🕒 Versioner)`);
  });
}
