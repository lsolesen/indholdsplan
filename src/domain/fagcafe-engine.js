/**
 * Ren domænelogik for Fagcafe (sprogstyring fra Indholdsplanen, fuldstændighedstjek, HTML-pitch & periodefilter).
 */
import { sanitizeRichHtmlPure } from './html-whitelist.js';

/**
 * @typedef {'top' | 'center' | 'bottom'} CafeImageFocus
 * @typedef {'da' | 'en' | 'bilingual'} CafeLanguageMode
 * @typedef {{ id: string, url: string, localBlobId?: string, focus: CafeImageFocus, pendingUpload?: boolean }} CafeImageItem
 * @typedef {{ enabled: boolean, titleEn: string, pitchDa: string, pitchEn: string, images: CafeImageItem[] }} CafeConfig
 * @typedef {{ enabled: boolean, shareId: string, activePeriodIds: string[], enabledGroups: string[], updatedAt: string }} FagcafeShareConfig
 */

/**
 * Aflæser fagets sprogtilstand direkte fra Indholdsplanens `offering.language` ('Dansk', 'Engelsk', 'Dansk / Engelsk').
 * @param {string | undefined | null} language
 * @returns {CafeLanguageMode}
 */
export function resolveOfferingLanguageMode(language) {
  const raw = String(language || 'Dansk')
    .trim()
    .toLowerCase();
  if (raw.includes('dansk') && raw.includes('engelsk')) return 'bilingual';
  if (raw === 'engelsk' || raw === 'english') return 'en';
  return 'da';
}

/**
 * Normaliserer en pitch-streng (enten gammel ren tekst med linjeskift eller formateret HTML med fed/kursiv/lister) til sikker HTML.
 * @param {string | undefined | null} raw
 * @returns {string}
 */
export function formatCafePitchRichHtml(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return sanitizeRichHtmlPure(clean);
}

/**
 * Tjekker om en HTML/tekst-pitch har reelt tekstindhold.
 * @param {string | undefined | null} val
 * @returns {boolean}
 */
export function hasCafeTextContent(val) {
  if (!val) return false;
  return (
    String(val)
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .trim().length > 0
  );
}

/**
 * Vurderer om et fag mangler pitch (ud fra fagets sprog i Indholdsplanen) eller fotos,
 * så ufuldstændige fag automatisk står åbne i Fagcafe-redigeringen.
 * @param {any} offering
 * @returns {{ needsDa: boolean, needsEn: boolean, missingDa: boolean, missingEn: boolean, missingImages: boolean, isIncomplete: boolean }}
 */
export function evaluateCafeCompleteness(offering) {
  const cafe = normalizeCafeConfig(offering?.cafe, offering?.group);
  const langMode = resolveOfferingLanguageMode(offering?.language);
  const needsDa = langMode === 'da' || langMode === 'bilingual';
  const needsEn = langMode === 'en' || langMode === 'bilingual';
  const missingDa = needsDa && !hasCafeTextContent(cafe.pitchDa);
  const missingEn = needsEn && !hasCafeTextContent(cafe.pitchEn);
  const missingImages = cafe.images.length === 0;
  return {
    needsDa,
    needsEn,
    missingDa,
    missingEn,
    missingImages,
    isIncomplete: missingDa || missingEn || missingImages
  };
}

/**
 * Normaliserer `offering.cafe` så den altid har ensartede felter og maks. 4 billeder.
 * @param {any} raw
 * @param {string} [group='']
 * @returns {CafeConfig}
 */
export function normalizeCafeConfig(raw, group = '') {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const defaultEnabled = !['faelles', 'dgl'].includes(String(group || ''));
  const rawImgs = Array.isArray(obj.images) ? obj.images : [];
  /** @type {CafeImageItem[]} */
  const images = rawImgs
    .filter((img) => img && (img.url || img.localBlobId))
    .slice(0, 4)
    .map((img, idx) => ({
      id: String(img.id || `cimg-${idx + 1}`),
      url: String(img.url || ''),
      ...(img.localBlobId ? { localBlobId: String(img.localBlobId) } : {}),
      focus: img.focus === 'top' || img.focus === 'bottom' ? img.focus : 'center',
      pendingUpload: Boolean(img.pendingUpload)
    }));

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : defaultEnabled,
    titleEn: String(obj.titleEn || '').trim(),
    pitchDa: String(obj.pitchDa || ''),
    pitchEn: String(obj.pitchEn || ''),
    images
  };
}

/**
 * Normaliserer semestrets delingsindstillinger for Fagcafe (`sem.fagcafeShare`).
 * @param {any} raw
 * @param {any} [sem]
 * @returns {FagcafeShareConfig}
 */
export function normalizeFagcafeShareConfig(raw, sem = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allPeriods = Array.isArray(sem?.periods)
    ? sem.periods.filter((p) => p && p.id !== 'HELE').map((p) => String(p.id))
    : [];
  const defaultPeriods = allPeriods.length > 0 ? [allPeriods[0]] : [];
  const activePeriodIds = Array.isArray(src.activePeriodIds)
    ? src.activePeriodIds.map(String).filter(Boolean)
    : defaultPeriods;
  const enabledGroups = Array.isArray(src.enabledGroups)
    ? src.enabledGroups.map(String).filter(Boolean)
    : [...DEFAULT_FAGCAFE_ENABLED_GROUPS];

  return {
    enabled: Boolean(src.enabled),
    shareId: String(src.shareId || '').trim(),
    activePeriodIds,
    enabledGroups,
    updatedAt: String(src.updatedAt || '')
  };
}

/**
 * Afgør slide-layoutet ud fra fagets sprog i Indholdsplanen (og evt. udfyldt engelsk pitch).
 * @param {CafeConfig} cafe
 * @param {string} [offeringLanguage='Dansk']
 * @returns {'bilingual' | 'english_only' | 'danish_only'}
 */
export function resolveCafeSlideLayout(cafe, offeringLanguage = '') {
  if (offeringLanguage) {
    const mode = resolveOfferingLanguageMode(offeringLanguage);
    if (mode === 'en') return 'english_only';
    if (mode === 'bilingual' && hasCafeTextContent(cafe?.pitchEn)) return 'bilingual';
    if (mode === 'da') return 'danish_only';
  }
  return hasCafeTextContent(cafe?.pitchEn) ? 'bilingual' : 'danish_only';
}

/**
 * Udtrækker pæn, læsbar ren tekst med bevarede linjeskift fra HTML.
 * @param {string | undefined | null} html
 * @returns {string}
 */
export function extractCleanFallbackPitch(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Afkorter en lang fallback-tekst ved sidste hele sætning/ord omkring `maxChars`.
 * @param {string} text
 * @param {number} [maxChars=460]
 * @returns {string}
 */
export function truncateCafePitch(text, maxChars = 460) {
  const clean = String(text || '').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentenceEnd >= Math.floor(maxChars * 0.58)) {
    return slice.slice(0, sentenceEnd + 1).trim() + ' …';
  }
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim() + ' …';
}

/**
 * Filtrerer og sorterer fag til Fagcafe ud fra aktive perioder og valgte faggrupper.
 * @param {any} sem
 * @param {string[]} activePeriodIds
 * @param {string[]} enabledGroups
 */
export const DEFAULT_FAGCAFE_ENABLED_GROUPS = ['inspiration'];

/**
 * Returnerer true hvis et fag hører under en aktiv Fagcafe-faggruppe.
 * @param {any} offering
 * @param {string[] | undefined | null} enabledGroups
 */
export function isOfferingInFagcafeGroups(offering, enabledGroups) {
  if (!offering || offering.archived) return false;
  const groups = Array.isArray(enabledGroups) ? enabledGroups : DEFAULT_FAGCAFE_ENABLED_GROUPS;
  return groups.includes(String(offering.group || ''));
}

export function getFagcafeOfferingsForPeriods(sem, activePeriodIds = [], enabledGroups = []) {
  const pSet = new Set((activePeriodIds || []).filter(Boolean));
  const gSet = new Set(
    (Array.isArray(enabledGroups) ? enabledGroups : DEFAULT_FAGCAFE_ENABLED_GROUPS).filter(Boolean)
  );
  return (sem?.offerings || [])
    .filter((o) => {
      if (!o || o.archived) return false;
      const cafe = normalizeCafeConfig(o.cafe, o.group);
      if (!cafe.enabled) return false;
      if (pSet.size > 0 && !pSet.has(o.periodId)) return false;
      if (gSet.size > 0 && !gSet.has(o.group)) return false;
      return true;
    })
    .sort(
      (a, b) =>
        String(a.periodId || '').localeCompare(String(b.periodId || ''), 'da') ||
        String(a.group || '').localeCompare(String(b.group || ''), 'da') ||
        String(a.title || '').localeCompare(String(b.title || ''), 'da')
    );
}

/**
 * Tæller hvor mange billeder på tværs af semestret der lige nu ligger lokalt og afventer Firebase Storage.
 * @param {any} sem
 */
export function countPendingCafeUploads(sem) {
  let count = 0;
  for (const o of sem?.offerings || []) {
    if (!o || o.archived || !o.cafe?.images) continue;
    for (const img of o.cafe.images) {
      if (img?.pendingUpload && img?.localBlobId) count++;
    }
  }
  return count;
}
