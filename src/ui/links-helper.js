/**
 * Fælles hjælpefunktioner til links på:
 * - Lektioner i fag (`les.links`)
 * - Hele Specialuger / Rejser / Temauger / Særlige dage (`sw.links`)
 * - Enkelte moduler/skemabrikker i en uge (`block.links`)
 *
 * Sikkerhed: Afviser alle `javascript:`, `data:` og `vbscript:` protokoller.
 */

import { escapeHtml } from './utils.js';

function isSafeHttpOrMailtoUrl(rawUrl) {
  const clean = String(rawUrl || '')
    .trim()
    .replace(/[\u0000-\u0020]+/g, '');
  if (!clean) return false;
  if (/^(javascript|data|vbscript|file):/i.test(clean)) return false;
  return true;
}

export function deriveLinkLabel(rawUrl) {
  try {
    const withProto = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const u = new URL(withProto);
    const h = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (h.includes('youtube.com') || h.includes('youtu.be')) return 'YouTube';
    if (h.includes('docs.google.com')) {
      if (u.pathname.includes('/presentation')) return 'Google Slides';
      if (u.pathname.includes('/spreadsheets')) return 'Google Sheets';
      if (u.pathname.includes('/forms')) return 'Google Forms';
      return 'Google Docs';
    }
    if (h.includes('drive.google.com')) return 'Google Drive';
    if (h.includes('spotify.com')) return 'Spotify';
    if (h.includes('canva.com')) return 'Canva';
    if (h.includes('strava.com')) return 'Strava-rute';
    if (u.pathname.toLowerCase().endsWith('.pdf')) return `${h} (PDF)`;
    return h || 'Link';
  } catch {
    return 'Link';
  }
}

export function normalizeLinksArray(rawLinks) {
  if (!Array.isArray(rawLinks)) return [];
  const out = [];
  for (const x of rawLinks) {
    if (!x || typeof x.url !== 'string') continue;
    let url = x.url.trim();
    if (!isSafeHttpOrMailtoUrl(url)) continue;
    if (!/^https?:\/\//i.test(url) && !/^mailto:/i.test(url)) {
      url = `https://${url}`;
    }
    if (!/^https?:\/\//i.test(url) && !/^mailto:/i.test(url)) continue;
    out.push({
      url,
      label: (x.label || '').trim() || deriveLinkLabel(url)
    });
  }
  return out;
}

export function renderLinksChipsHtml(
  links,
  { addMoreTitle = 'Tilføj endnu et link', readOnly = false } = {}
) {
  const clean = normalizeLinksArray(links);
  if (clean.length === 0) return '';
  return (
    clean
      .map(
        (lnk, idx) => `
    <span class="les-link-chip">
      <a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="les-link-a" title="${escapeHtml(lnk.url)}">🔗 ${escapeHtml(lnk.label)} ↗</a>
      ${!readOnly ? `<button type="button" class="les-link-remove" data-lidx="${idx}" title="Fjern link">×</button>` : ''}
    </span>
  `
      )
      .join('') +
    (!readOnly
      ? `<button type="button" class="les-link-add-more" title="${escapeHtml(addMoreTitle)}">+</button>`
      : '')
  );
}
