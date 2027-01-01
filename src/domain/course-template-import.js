/**
 * Ren domænelogik til oprettelse af nyt fag ud fra tidligere semesterfag eller legacy fag-JSON.
 */
import { normalizeCafeConfig } from './fagcafe-engine.js';
import { sanitizeRichHtmlPure } from './html-whitelist.js';

/**
 * Normaliserer et råt skabelon-objekt (fra tidligere semester eller legacy JSON).
 * @param {any} raw
 * @param {string} [sourceLabel='Legacy import']
 */
function normalizeTemplateCandidate(raw, sourceLabel = 'JSON') {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || raw.name || '').trim();
  if (!title) return null;

  const rawLessons = Array.isArray(raw.lessons)
    ? raw.lessons
    : Array.isArray(raw.previousLessons)
      ? raw.previousLessons
      : [];

  const previousLessons = rawLessons
    .filter(
      (l) =>
        l && !l.archived && !l.cancelled && (String(l.title || '').trim() || String(l.content || '').trim())
    )
    .map((l, idx) => ({
      id: String(l.id || `leg-${idx + 1}`),
      label: String(l.label || (l.date ? `${sourceLabel} · ${l.date}` : `${sourceLabel} · Gang ${idx + 1}`)),
      title: String(l.title || '').trim(),
      content: String(l.content || '').trim(),
      ...(l.ubakPct !== undefined && l.ubakPct !== '' ? { ubakPct: Number(l.ubakPct) } : {}),
      ...(l.songs ? { songs: String(l.songs) } : {})
    }));

  const rawCafe = raw.cafe && typeof raw.cafe === 'object' ? raw.cafe : null;
  const cafe = rawCafe
    ? normalizeCafeConfig(
        {
          enabled: true,
          titleEn: String(rawCafe.titleEn || ''),
          pitchDa: sanitizeRichHtmlPure(rawCafe.pitchDa || ''),
          pitchEn: sanitizeRichHtmlPure(rawCafe.pitchEn || ''),
          images: Array.isArray(rawCafe.images) ? rawCafe.images : []
        },
        raw.group || ''
      )
    : null;

  return {
    sourceLabel: String(raw.sourceLabel || sourceLabel),
    title,
    group: String(raw.group || ''),
    language: String(raw.language || 'Dansk'),
    websiteUrl: String(raw.websiteUrl || '').trim(),
    plannedHours:
      raw.plannedHours !== undefined && raw.plannedHours !== '' ? Number(raw.plannedHours) : undefined,
    ubakPct: raw.ubakPct !== undefined && raw.ubakPct !== '' ? Number(raw.ubakPct) : undefined,
    purpose: sanitizeRichHtmlPure(raw.purpose || ''),
    description: sanitizeRichHtmlPure(raw.description || ''),
    ubakExamples: sanitizeRichHtmlPure(raw.ubakExamples || ''),
    cafe,
    previousLessons
  };
}

/**
 * Parser indsat eller uploadet legacy fag-JSON (understøtter både 1 fag-objekt og et array af fag).
 * @param {string} rawText
 * @returns {{ items: Array<ReturnType<typeof normalizeTemplateCandidate>>, error: string }}
 */
export function parseLegacyCourseTemplateJson(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return { items: [], error: '' };

  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch {
    return { items: [], error: 'Ugyldig JSON — tjek at hele JSON-blokken er kopieret med.' };
  }

  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.courses)
      ? parsed.courses
      : Array.isArray(parsed?.offerings)
        ? parsed.offerings
        : [parsed];

  const items = arr
    .map((item) => normalizeTemplateCandidate(item, String(item?.semester || parsed?.semester || 'JSON')))
    .filter(Boolean);

  if (items.length === 0) {
    return { items: [], error: 'Kunne ikke finde noget fag med en "title"-egenskab i JSON-data.' };
  }
  return { items, error: '' };
}

/**
 * Bygger det færdige payload til `store.createOffering(...)` ud fra brugerens valgte afkrydsninger.
 * @param {{
 *   title: string,
 *   group: string,
 *   periodId: string,
 *   language: string,
 *   teachers: string[],
 *   template?: any,
 *   includeProse?: boolean,
 *   includeUbak?: boolean,
 *   includeCafe?: boolean,
 *   includeLessons?: boolean
 * }} opts
 */
export function buildNewOfferingPayloadFromTemplate({
  title,
  group,
  periodId,
  language,
  teachers,
  template = null,
  includeProse = true,
  includeUbak = true,
  includeCafe = true,
  includeLessons = true
}) {
  /** @type {Record<string, any>} */
  const payload = {
    title: String(title || '').trim(),
    group,
    periodId,
    language: String(language || 'Dansk'),
    teachers: Array.isArray(teachers) ? teachers : []
  };

  if (!template) return payload;

  if (template.websiteUrl) payload.websiteUrl = String(template.websiteUrl).trim();
  if (includeProse) {
    if (template.purpose) payload.purpose = sanitizeRichHtmlPure(template.purpose);
    if (template.description) payload.description = sanitizeRichHtmlPure(template.description);
  }
  if (includeUbak) {
    if (typeof template.ubakPct === 'number' && !Number.isNaN(template.ubakPct)) {
      payload.ubakPct = template.ubakPct;
    }
    if (typeof template.plannedHours === 'number' && !Number.isNaN(template.plannedHours)) {
      payload.plannedHours = template.plannedHours;
    }
    if (template.ubakExamples) payload.ubakExamples = sanitizeRichHtmlPure(template.ubakExamples);
  }
  if (includeCafe && template.cafe) {
    payload.cafe = normalizeCafeConfig(template.cafe, group);
  }
  if (includeLessons && Array.isArray(template.previousLessons) && template.previousLessons.length > 0) {
    payload.previousLessons = template.previousLessons.map((l) => ({ ...l }));
  }

  return payload;
}
