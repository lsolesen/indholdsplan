/**
 * Historisk Lektions- & Fagarkiv (`📖 Sidste års plan` / tidligere indholdsplaner).
 *
 * Kombinerer:
 * 1) Det statiske F2026-lektionsarkiv i `/public/archive/f2026-lessons.json` (0 bytes i databasen)
 * 2) Enhver gammel indholdsplan (fx E2024, F2025, E2025, F2026, E2026), som brugeren importerer i systemet!
 *
 * Gør det muligt inde på et fag at hente og trække lektionsplaner direkte over fra alle importerede årgange.
 */

function normalizeBaseCourseTitle(title) {
  return String(title || '')
    .replace(/\s*—.*$/, '')
    .replace(/\s*\(blok\s*\d+\)\s*/i, '')
    .replace(/\s*hold\s*\d+\s*/i, '')
    .toLowerCase()
    .trim();
}

class ArchiveService {
  constructor() {
    this.data = { byId: {}, byGroupAndTitle: {} };
    this.importedSemestersIndex = new Map(); // semId -> { semId, title, startDate, byGroupAndTitle: Map, byBaseTitle: Map }
    this.loaded = false;
  }

  async init() {
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
      const res = await fetch('/archive/f2026-lessons.json', ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (res.ok) this.data = await res.json();
    } catch {
      // Offline / fallback
    }
    this.loaded = true;
  }

  /**
   * Indekserer et importeret/indlæst semesters udfyldte lektionsplaner i RAM,
   * så de straks kan vælges under `📖 Sidste års plan` på nyere semestre.
   */
  indexSemester(semObj) {
    if (!semObj || semObj._isStub || !semObj.id || !Array.isArray(semObj.offerings)) return;
    const byExact = new Map();
    const byBase = new Map();
    let count = 0;

    for (const o of semObj.offerings) {
      if (o.archived) continue;
      const filled = (o.lessons || [])
        .filter(
          (l) =>
            !l.archived && !l.benched && !l.cancelled && ((l.title || '').trim() || (l.content || '').trim())
        )
        .sort(
          (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
        )
        .map((l, idx) => ({
          id: l.id || `${semObj.id}-ref-${idx}`,
          label: l.date ? `${semObj.id} · ${l.date}` : `${semObj.id} · Gang ${idx + 1}`,
          title: l.title || '',
          content: l.content || '',
          ubakPct: l.ubakPct ?? o.ubakPct,
          songs: l.songs || '',
          links: Array.isArray(l.links) ? l.links : []
        }));

      if (filled.length === 0) continue;
      count++;
      const exactKey = `${o.group}::${String(o.title || '')
        .toLowerCase()
        .trim()}`;
      const baseKey = `${o.group}::${normalizeBaseCourseTitle(o.title)}`;
      byExact.set(exactKey, filled);
      if (!byBase.has(baseKey)) byBase.set(baseKey, filled);
    }

    if (count > 0) {
      this.importedSemestersIndex.set(semObj.id, {
        semId: semObj.id,
        title: semObj.title || semObj.id,
        startDate: semObj.startDate || '',
        byExact,
        byBase
      });
    }
  }

  /**
   * Opdaterer kun ét enkelt fags indeks-opslag i RAM uden at gen-scanne de øvrige ~87 fag i semesteret!
   */
  indexSingleOffering(semObj, offering) {
    if (!semObj || semObj._isStub || !semObj.id || !offering) return;
    const entry = this.importedSemestersIndex.get(semObj.id);
    if (!entry) {
      this.indexSemester(semObj);
      return;
    }
    const exactKey = `${offering.group}::${String(offering.title || '')
      .toLowerCase()
      .trim()}`;
    const baseKey = `${offering.group}::${normalizeBaseCourseTitle(offering.title)}`;

    if (offering.archived) {
      entry.byExact.delete(exactKey);
      return;
    }

    const filled = (offering.lessons || [])
      .filter(
        (l) =>
          !l.archived && !l.benched && !l.cancelled && ((l.title || '').trim() || (l.content || '').trim())
      )
      .sort(
        (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
      )
      .map((l, idx) => ({
        id: l.id || `${semObj.id}-ref-${idx}`,
        label: l.date ? `${semObj.id} · ${l.date}` : `${semObj.id} · Gang ${idx + 1}`,
        title: l.title || '',
        content: l.content || '',
        ubakPct: l.ubakPct ?? offering.ubakPct,
        songs: l.songs || '',
        links: Array.isArray(l.links) ? l.links : []
      }));

    if (filled.length === 0) {
      entry.byExact.delete(exactKey);
    } else {
      entry.byExact.set(exactKey, filled);
      entry.byBase.set(baseKey, filled);
    }
  }

  exportIndexSnapshot() {
    const out = {};
    for (const [semId, entry] of this.importedSemestersIndex.entries()) {
      out[semId] = {
        semId: entry.semId,
        title: entry.title,
        startDate: entry.startDate,
        byExact: Object.fromEntries(entry.byExact.entries()),
        byBase: Object.fromEntries(entry.byBase.entries())
      };
    }
    return out;
  }

  hydrateIndexSnapshot(rawSnap) {
    if (!rawSnap || typeof rawSnap !== 'object') return false;
    this.importedSemestersIndex.clear();
    for (const [semId, entry] of Object.entries(rawSnap)) {
      if (!entry || typeof entry !== 'object') continue;
      this.importedSemestersIndex.set(semId, {
        semId: entry.semId || semId,
        title: entry.title || semId,
        startDate: entry.startDate || '',
        byExact: new Map(Object.entries(entry.byExact || {})),
        byBase: new Map(Object.entries(entry.byBase || {}))
      });
    }
    return true;
  }

  removeSemesterIndex(semId) {
    this.importedSemestersIndex.delete(semId);
  }

  _getStaticF2026Lessons(offering) {
    if (!offering) return [];
    if (this.data.byId && Array.isArray(this.data.byId[offering.id])) {
      return this.data.byId[offering.id];
    }
    const exactKey = `${offering.group}::${String(offering.title || '')
      .toLowerCase()
      .trim()}`;
    if (this.data.byGroupAndTitle && Array.isArray(this.data.byGroupAndTitle[exactKey])) {
      return this.data.byGroupAndTitle[exactKey];
    }
    const baseKey = `${offering.group}::${normalizeBaseCourseTitle(offering.title)}`;
    if (this.data.byGroupAndTitle && Array.isArray(this.data.byGroupAndTitle[baseKey])) {
      return this.data.byGroupAndTitle[baseKey];
    }
    if (offering.group === 'dgl' && this.data.byId) {
      const teachers = (offering.teachers || []).join(',');
      if (teachers.includes('metteb')) return this.data.byId['f2027-dgl-mb'] || [];
      if (teachers.includes('martin@')) return this.data.byId['f2027-dgl-mo'] || [];
      if (teachers.includes('jeanette')) return this.data.byId['f2027-dgl-jh'] || [];
      if (teachers.includes('karsten')) return this.data.byId['f2027-dgl-kl'] || [];
      if (teachers.includes('thea')) return this.data.byId['f2027-dgl-th'] || [];
      return this.data.byId['f2027-dgl-jknm'] || [];
    }
    return [];
  }

  /**
   * Returnerer alle tilgængelige historiske kilder til et fag (ekskl. det aktive semester `excludeSemId`).
   */
  getAvailableReferenceSources(offering, excludeSemId = '') {
    if (!offering) return [];
    const sources = [];
    const exactKey = `${offering.group}::${String(offering.title || '')
      .toLowerCase()
      .trim()}`;
    const baseKey = `${offering.group}::${normalizeBaseCourseTitle(offering.title)}`;

    // 1) Klonede previousLessons direkte på faget
    if (Array.isArray(offering.previousLessons) && offering.previousLessons.length > 0) {
      sources.push({
        sourceId: 'cloned_prev',
        label: 'Klonet forrige semester',
        lessons: offering.previousLessons.map((l, i) => ({
          id: l.id || `prev-${i}`,
          label: l.label || (l.date ? `${l.date} ${l.time || ''}`.trim() : `Gang ${i + 1}`),
          title: l.title || '',
          content: l.content || '',
          ubakPct: l.ubakPct,
          songs: l.songs || ''
        }))
      });
    }

    // 2) Importerede historiske semestre (nyeste først)
    const sortedSems = [...this.importedSemestersIndex.values()]
      .filter((s) => s.semId !== excludeSemId)
      .sort((a, b) => (b.startDate || b.semId).localeCompare(a.startDate || a.semId));

    for (const sIdx of sortedSems) {
      const match = sIdx.byExact.get(exactKey) || sIdx.byBase.get(baseKey);
      if (match && match.length > 0) {
        sources.push({
          sourceId: `sem::${sIdx.semId}`,
          label: `${sIdx.semId} (${sIdx.title})`,
          lessons: match
        });
      }
    }

    // 3) Statisk F2026-arkiv (hvis F2026 ikke allerede er importeret som fuldt semester med dette fag)
    if (excludeSemId !== 'F2026' && !sources.some((s) => s.sourceId === 'sem::F2026')) {
      const staticF26 = this._getStaticF2026Lessons(offering);
      if (staticF26.length > 0) {
        sources.push({
          sourceId: 'static::F2026',
          label: 'F2026 (Arkiv)',
          lessons: staticF26
        });
      }
    }

    return sources;
  }

  getReferenceLessons(offering, excludeSemId = '', preferredSourceId = '') {
    const sources = this.getAvailableReferenceSources(offering, excludeSemId);
    if (sources.length === 0) return [];
    if (preferredSourceId) {
      const chosen = sources.find((s) => s.sourceId === preferredSourceId);
      if (chosen) return chosen.lessons;
    }
    return sources[0].lessons;
  }
}

export const archiveService = new ArchiveService();
