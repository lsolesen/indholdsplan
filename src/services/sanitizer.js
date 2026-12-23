/**
 * Striks Whitelist HTML- og SVG-Sanitizer (Stored XSS-beskyttelse & Word/Docs paste-rensning).
 *
 * - Tillader KUN sikker semantisk tekstformatering i fagbeskrivelser og rammedokumenter.
 * - Fjerner alle <script>, <style>, <iframe>, <object>, <embed>, formularer, on*-eventhandlere,
 *   javascript:/data:-URL'er samt Microsoft Word/Google Docs inline styles (style="mso-...").
 * - Fungerer både i browseren via DOMParser og i Node/Vitest-tests uden DOM.
 */

const ALLOWED_HTML_TAGS = new Set([
  'P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U',
  'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'CODE', 'SUB', 'SUP'
]);

const DROP_ENTIRE_SUBTREE_TAGS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH',
  'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'OPTION',
  'META', 'LINK', 'BASE', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE', 'CANVAS', 'VIDEO', 'AUDIO'
]);

const TAG_REMAP = {
  H1: 'H2',
  H5: 'H4',
  H6: 'H4'
};

function escapeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeAnchorHref(rawHref) {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) return false;
  // Afvis kontroltegn og farlige protokoller
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return (
    normalized.startsWith('https://') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('mailto:')
  );
}

/**
 * Fallback sanitizer til miljøer uden DOMParser (fx Node.js unit-tests).
 */
function sanitizeRichHtmlFallback(raw) {
  let cleaned = String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|head|title|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|input|button|meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/<\/?o:p\b[^>]*>/gi, '');

  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9:-]+)([^>]*)>/g, (full, rawTag, rawAttrs) => {
    const isClosing = full.startsWith('</');
    let upper = rawTag.toUpperCase();
    if (TAG_REMAP[upper]) upper = TAG_REMAP[upper];

    if (!ALLOWED_HTML_TAGS.has(upper)) {
      // Blok-containere som div/tr/p-lignende giver linjeskift ved lukning, spans fjernes rent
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

export function sanitizeRichHtml(input) {
  if (!input) return '';
  const str = String(input);

  // Ren tekst uden HTML-tags -> konvertér sikkert til <p> og <br> med entity-escaping
  if (!/<[a-zA-Z!/][\s\S]*?>/.test(str)) {
    return str
      .trim()
      .split(/\n{2,}/)
      .filter(Boolean)
      .map(p => `<p>${escapeHtmlEntities(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  }

  // Fjern Word XML-kommentarer og <o:p>-støj først
  const preCleaned = str
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?o:[a-z0-9]+\b[^>]*>/gi, '')
    .replace(/<\/?w:[a-z0-9]+\b[^>]*>/gi, '');

  if (typeof DOMParser === 'undefined') {
    return sanitizeRichHtmlFallback(preCleaned);
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${preCleaned}</body>`, 'text/html');
  const outDoc = document.implementation.createHTMLDocument('');

  function cleanNode(node) {
    if (node.nodeType === 3) {
      // Tekstnode
      return outDoc.createTextNode(node.nodeValue || '');
    }
    if (node.nodeType !== 1) {
      return null;
    }

    const origTag = (node.tagName || '').toUpperCase();
    if (DROP_ENTIRE_SUBTREE_TAGS.has(origTag)) {
      return null;
    }

    const targetTag = TAG_REMAP[origTag] || origTag;
    if (targetTag === 'BR') {
      return outDoc.createElement('br');
    }

    if (ALLOWED_HTML_TAGS.has(targetTag)) {
      const el = outDoc.createElement(targetTag.toLowerCase());
      if (targetTag === 'A') {
        const href = node.getAttribute('href') || '';
        if (isSafeAnchorHref(href)) {
          el.setAttribute('href', href.trim());
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        }
      }
      for (const child of node.childNodes) {
        const cleanedChild = cleanNode(child);
        if (cleanedChild) el.appendChild(cleanedChild);
      }
      return el;
    }

    // Ukendt/container-tag (fx <div>, <span>, <font>): behold børnene uden selve wrapper-tagget og uden Word-styles!
    const frag = outDoc.createDocumentFragment();
    for (const child of node.childNodes) {
      const cleanedChild = cleanNode(child);
      if (cleanedChild) frag.appendChild(cleanedChild);
    }
    if (['DIV', 'SECTION', 'ARTICLE', 'TR'].includes(origTag) && frag.childNodes.length > 0) {
      const pWrap = outDoc.createElement('p');
      pWrap.appendChild(frag);
      return pWrap;
    }
    return frag;
  }

  const rootOut = outDoc.createElement('div');
  for (const child of doc.body.childNodes) {
    const cleaned = cleanNode(child);
    if (cleaned) rootOut.appendChild(cleaned);
  }
  return rootOut.innerHTML.trim();
}

const FORBIDDEN_SVG_TAGS = new Set([
  'SCRIPT', 'FOREIGNOBJECT', 'IFRAME', 'OBJECT', 'EMBED', 'AUDIO', 'VIDEO', 'CANVAS', ' ANIMATE'
]);

/**
 * Renser et uploadet SVG-logo for <script>, <foreignObject>, on*-attributter og farlige hrefs.
 * Returnerer tom streng hvis filen ikke er gyldig SVG.
 */
export function sanitizeSvgMarkup(rawSvg) {
  if (!rawSvg) return '';
  const str = String(rawSvg).trim();
  if (!/<svg\b/i.test(str)) return '';

  // Hurtig fallback når DOMParser ikke er tilgængelig (fx i Node unit-tests)
  if (typeof DOMParser === 'undefined') {
    if (/<(script|foreignobject|iframe|object|embed)\b/i.test(str)) {
      const stripped = str
        .replace(/<(script|foreignobject|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<(script|foreignobject|iframe|object|embed)\b[^>]*\/?>/gi, '')
        .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
      return /<svg\b/i.test(stripped) ? stripped : '';
    }
    return str
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(str, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return '';
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return '';

  const walkSvg = (el) => {
    for (const child of [...el.children]) {
      const upper = (child.tagName || '').toUpperCase();
      if (FORBIDDEN_SVG_TAGS.has(upper) || upper === 'SCRIPT' || upper === 'FOREIGNOBJECT') {
        child.remove();
        continue;
      }
      for (const attr of [...child.attributes]) {
        const aName = attr.name.toLowerCase();
        const aVal = (attr.value || '').trim().toLowerCase().replace(/[\u0000-\u0020]+/g, '');
        if (aName.startsWith('on')) {
          child.removeAttribute(attr.name);
        } else if ((aName === 'href' || aName === 'xlink:href') && !aVal.startsWith('#')) {
          // Tillad kun interne #id-referencer inde i SVG-logoet (ingen eksterne scripts eller data:text/html)
          child.removeAttribute(attr.name);
        }
      }
      walkSvg(child);
    }
  };

  // Rens også selve root <svg>-elementets attributter
  for (const attr of [...svgEl.attributes]) {
    const aName = attr.name.toLowerCase();
    if (aName.startsWith('on')) svgEl.removeAttribute(attr.name);
  }
  walkSvg(svgEl);

  return new XMLSerializer().serializeToString(svgEl);
}
