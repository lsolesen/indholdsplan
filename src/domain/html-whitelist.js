/**
 * Ren, DOM-uafhængig HTML- & SVG-whitelist motor (src/domain/).
 * Bruges direkte af domænelagets `semester-importer.js` og som kerne/fallback for `src/ui/sanitizer.js`.
 */

export const ALLOWED_HTML_TAGS = new Set([
  'P',
  'BR',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'H2',
  'H3',
  'H4',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'A',
  'CODE',
  'SUB',
  'SUP'
]);

export const DROP_ENTIRE_SUBTREE_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'MATH',
  'FORM',
  'INPUT',
  'BUTTON',
  'TEXTAREA',
  'SELECT',
  'OPTION',
  'META',
  'LINK',
  'BASE',
  'HEAD',
  'TITLE',
  'NOSCRIPT',
  'TEMPLATE',
  'CANVAS',
  'VIDEO',
  'AUDIO'
]);

export const TAG_REMAP = {
  H1: 'H2',
  H5: 'H4',
  H6: 'H4'
};

export const FORBIDDEN_SVG_TAGS = new Set([
  'SCRIPT',
  'FOREIGNOBJECT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'AUDIO',
  'VIDEO',
  'CANVAS',
  'ANIMATE'
]);

/**
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {string | undefined | null} rawHref
 * @returns {boolean}
 */
export function isSafeAnchorHref(rawHref) {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) return false;
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return (
    normalized.startsWith('https://') || normalized.startsWith('http://') || normalized.startsWith('mailto:')
  );
}

/**
 * Fjerner Word/XML-støj før HTML-rensning.
 * @param {string} str
 * @returns {string}
 */
export function stripOfficeXmlNoise(str) {
  return String(str || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?o:[a-z0-9]+\b[^>]*>/gi, '')
    .replace(/<\/?w:[a-z0-9]+\b[^>]*>/gi, '');
}

/**
 * Renser en HTML-streng med striks tag- og attribut-whitelist helt uden brug af DOMParser.
 * @param {string | undefined | null} input
 * @returns {string}
 */
export function sanitizeRichHtmlPure(input) {
  if (!input) return '';
  const str = String(input);

  if (!/<[a-zA-Z!/][\s\S]*?>/.test(str)) {
    return str
      .trim()
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((p) => `<p>${escapeHtmlEntities(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  }

  let cleaned = stripOfficeXmlNoise(str)
    .replace(
      /<(script|style|iframe|object|embed|svg|math|form|head|title|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
      ''
    )
    .replace(/<(script|style|iframe|object|embed|input|button|meta|link|base)\b[^>]*\/?>/gi, '');

  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9:-]+)([^>]*)>/g, (full, rawTag, rawAttrs) => {
    const isClosing = full.startsWith('</');
    let upper = rawTag.toUpperCase();
    if (TAG_REMAP[upper]) upper = TAG_REMAP[upper];

    if (!ALLOWED_HTML_TAGS.has(upper)) {
      if (isClosing && ['DIV', 'SECTION', 'ARTICLE', 'TR', 'TABLE'].includes(upper)) {
        return '<br>';
      }
      return '';
    }
    const lower = upper.toLowerCase();
    if (upper === 'BR') return '<br>';
    if (isClosing) return `</${lower}>`;

    if (upper === 'A') {
      const hrefMatch = String(rawAttrs || '').match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const hrefVal = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '').trim() : '';
      if (isSafeAnchorHref(hrefVal)) {
        return `<a href="${escapeHtmlEntities(hrefVal)}" target="_blank" rel="noopener noreferrer">`;
      }
      return '<a>';
    }
    return `<${lower}>`;
  });

  return cleaned.trim();
}

/**
 * Renser SVG-markup uden brug af DOMParser.
 * @param {string | undefined | null} rawSvg
 * @returns {string}
 */
export function sanitizeSvgMarkupPure(rawSvg) {
  if (!rawSvg) return '';
  const str = String(rawSvg).trim();
  if (!/<svg\b/i.test(str)) return '';

  const stripped = str
    .replace(/<(script|foreignobject|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|foreignobject|iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
  return /<svg\b/i.test(stripped) ? stripped : '';
}
