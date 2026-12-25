/**
 * Sangbogs-service:
 * Indlæser Højskolesangbogen fra statiske JSON-filer i `/public/songbooks/`
 * (fx `/songbooks/hsb-19.json` med alle 601 sange), så sangkataloget IKKE
 * behøver ligge i databasen (Firestore/localStorage) eller være kodet ind i JS.
 * Kun skolens egne få sange (`customSongs`, fx VIH-sangen) gemmes i settings.
 */

class SongbookService {
  constructor() {
    this.catalog = { defaultBookId: 'hsb-19', editions: [] };
    this.booksCache = new Map();
    this.activeBookId = 'hsb-19';
    this.loaded = false;
  }

  async init(preferredBookId) {
    try {
      const res = await fetch('/songbooks/catalog.json');
      if (res.ok) {
        this.catalog = await res.json();
      }
    } catch {
      // Fallback hvis offline/fil mangler
    }
    this.activeBookId = preferredBookId || this.catalog.defaultBookId || 'hsb-19';
    await this.loadBook(this.activeBookId);
    this.loaded = true;
  }

  async loadBook(bookId) {
    if (this.booksCache.has(bookId)) {
      this.activeBookId = bookId;
      return this.booksCache.get(bookId);
    }
    const ed = (this.catalog.editions || []).find((e) => e.id === bookId);
    const url = ed ? ed.file : `/songbooks/${bookId}.json`;
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        this.booksCache.set(bookId, data);
        this.activeBookId = bookId;
        return data;
      }
    } catch {
      // Ignorér netværksfejl
    }
    const empty = { id: bookId, name: bookId, songs: [] };
    this.booksCache.set(bookId, empty);
    return empty;
  }

  registerUploadedBook(data) {
    if (!data || !Array.isArray(data.songs)) return null;
    const id = data.id || `hsb-custom-${Date.now()}`;
    const name = data.name || id;
    const book = { id, name, songs: data.songs };
    this.booksCache.set(id, book);
    if (!this.catalog.editions.some((e) => e.id === id)) {
      this.catalog.editions.push({ id, name, shortLabel: name, file: '', songCount: data.songs.length });
    }
    this.activeBookId = id;
    return id;
  }

  getActiveBook() {
    return (
      this.booksCache.get(this.activeBookId) || {
        id: this.activeBookId,
        name: 'Højskolesangbogen',
        songs: []
      }
    );
  }

  getEditions() {
    return this.catalog.editions || [];
  }

  getAllSongs(customSongs = []) {
    const hsb = this.getActiveBook().songs || [];
    const own = (customSongs || []).map((s) => ({
      ...s,
      isCustom: true,
      category: s.category || 'Skolens egne'
    }));
    return [...own, ...hsb];
  }

  formatSongLabel(song) {
    if (!song) return '';
    return song.isCustom ? `#${song.nr} ${song.title}` : `HSB #${song.nr} ${song.title}`;
  }

  /**
   * Søger lynhurtigt i alle 601 HSB-sange + skolens egne sange (eksakt nummer først!)
   */
  searchSongs(query, customSongs = [], limit = 10) {
    const q = String(query || '')
      .trim()
      .toLowerCase()
      .replace(/^(?:hsb\s*)?#/i, '')
      .trim();
    if (!q) return [];
    const all = this.getAllSongs(customSongs);

    const exactNr = [];
    const prefixNr = [];
    const titleStart = [];
    const otherMatch = [];

    for (const s of all) {
      const nrLow = String(s.nr).toLowerCase();
      const titleLow = (s.title || '').toLowerCase();
      const catLow = (s.category || '').toLowerCase();

      if (nrLow === q) {
        exactNr.push(s);
      } else if (nrLow.startsWith(q)) {
        prefixNr.push(s);
      } else if (titleLow.startsWith(q)) {
        titleStart.push(s);
      } else if (titleLow.includes(q) || catLow.includes(q)) {
        otherMatch.push(s);
      }
    }

    return [...exactNr, ...prefixNr, ...titleStart, ...otherMatch].slice(0, limit);
  }
}

export const songbookService = new SongbookService();

/**
 * Parser en sang-streng (semikolon- eller linjeskift-separeret) eller et array til en ren liste af sange.
 */
export function parseSongsList(songsField) {
  if (!songsField) return [];
  if (Array.isArray(songsField)) {
    return songsField.map((s) => String(s || '').trim()).filter(Boolean);
  }
  return String(songsField)
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function serializeSongsList(arr) {
  return [...new Set((arr || []).map((s) => String(s || '').trim()).filter(Boolean))].join('; ');
}

/**
 * Omsætter et bruger-input (fx "10", "#142", "10, 82, 142", "VIH-1" eller fritekst "Jutlandia")
 * til én eller flere færdigformaterede sang-titler.
 */
export function resolveSongInputToItems(rawInput, customSongs = []) {
  const cleaned = String(rawInput || '').trim();
  if (!cleaned) return [];

  const all = songbookService.getAllSongs(customSongs);
  const map = new Map(all.map((s) => [String(s.nr).toUpperCase(), s]));

  // Tjek om brugeren har tastet en liste af numre/koder adskilt af komma/semikolon/mellemrum, fx "10, 82, 142" eller "#10 #142"
  const multiTokens = cleaned
    .split(/[,;]+|\s+(?=(?:HSB\s*)?#[A-Z0-9-]+)/i)
    .map((t) => t.trim())
    .filter(Boolean);
  if (multiTokens.length > 1 && multiTokens.every((tok) => /^(?:HSB\s*)?#?[A-Z0-9-]+$/i.test(tok))) {
    return multiTokens.map((tok) => {
      const key = tok
        .replace(/^(?:HSB\s*)?#/i, '')
        .trim()
        .toUpperCase();
      const found = map.get(key);
      return found ? songbookService.formatSongLabel(found) : tok;
    });
  }

  // Enkelt nummer eller kode (fx "10", "#10", "HSB #10", "VIH-1")
  const singleCodeMatch = cleaned.match(/^(?:HSB\s*)?#?([A-Z0-9-]+)$/i);
  if (singleCodeMatch) {
    const key = singleCodeMatch[1].toUpperCase();
    const found = map.get(key);
    if (found) return [songbookService.formatSongLabel(found)];
  }

  // Ellers udvid evt. #nr inde i teksten eller behold fritekst-sangen
  return [expandHsbReferences(cleaned, customSongs)];
}

/**
 * Udvider fx "HSB #10", "#142" eller "#VIH-1" til "HSB #10 I østen stiger solen op"
 * uden at duplikere titlen hvis den allerede står der.
 */
function expandHsbReferences(rawText, customSongs = []) {
  if (!rawText) return '';
  const all = songbookService.getAllSongs(customSongs);
  const map = new Map(all.map((s) => [String(s.nr).toUpperCase(), s]));

  return rawText.replace(/(?:HSB\s*)?#([A-Z0-9-]+)(?:\s+([^;\n,]+))?/gi, (fullMatch, num, trailing) => {
    const key = String(num).toUpperCase();
    const song = map.get(key);
    if (!song) return fullMatch;
    const prefix = song.isCustom ? `#${key}` : `HSB #${key}`;
    if (trailing && trailing.toLowerCase().includes(song.title.toLowerCase().slice(0, 8))) {
      return fullMatch;
    }
    return trailing ? `${prefix} ${song.title} ${trailing}` : `${prefix} ${song.title}`;
  });
}
