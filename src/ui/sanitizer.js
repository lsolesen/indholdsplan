/**
 * Browser-optimeret HTML- & SVG-Sanitizer (src/ui/).
 * Bruger browserens indbyggede `DOMParser` / `XMLSerializer` i UI-laget og deler de rene
 * whitelist-regler og fallback-rensning med `src/domain/html-whitelist.js`.
 */

import {
  ALLOWED_HTML_TAGS,
  DROP_ENTIRE_SUBTREE_TAGS,
  escapeHtmlEntities,
  FORBIDDEN_SVG_TAGS,
  isSafeAnchorHref,
  sanitizeRichHtmlPure,
  sanitizeSvgMarkupPure,
  stripOfficeXmlNoise,
  TAG_REMAP
} from '../domain/html-whitelist.js';

export function sanitizeRichHtml(input) {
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

  if (typeof DOMParser === 'undefined') {
    return sanitizeRichHtmlPure(str);
  }

  const preCleaned = stripOfficeXmlNoise(str);
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${preCleaned}</body>`, 'text/html');
  const outDoc = document.implementation.createHTMLDocument('');

  function cleanNode(node) {
    if (node.nodeType === 3) {
      return outDoc.createTextNode(node.nodeValue || '');
    }
    if (node.nodeType !== 1) return null;

    const origTag = (node.tagName || '').toUpperCase();
    if (DROP_ENTIRE_SUBTREE_TAGS.has(origTag)) return null;

    const targetTag = TAG_REMAP[origTag] || origTag;
    if (targetTag === 'BR') return outDoc.createElement('br');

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

export function sanitizeSvgMarkup(rawSvg) {
  if (!rawSvg) return '';
  const str = String(rawSvg).trim();
  if (!/<svg\b/i.test(str)) return '';

  if (typeof DOMParser === 'undefined') {
    return sanitizeSvgMarkupPure(str);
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
        const aVal = (attr.value || '')
          .trim()
          .toLowerCase()
          .replace(/[\u0000-\u0020]+/g, '');
        if (aName.startsWith('on')) {
          child.removeAttribute(attr.name);
        } else if ((aName === 'href' || aName === 'xlink:href') && !aVal.startsWith('#')) {
          child.removeAttribute(attr.name);
        }
      }
      walkSvg(child);
    }
  };

  for (const attr of [...svgEl.attributes]) {
    if (attr.name.toLowerCase().startsWith('on')) svgEl.removeAttribute(attr.name);
  }
  walkSvg(svgEl);

  return new XMLSerializer().serializeToString(svgEl);
}
