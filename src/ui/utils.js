import { buildTeacherLookup } from '../domain/ubak-engine.js';

/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;

/**
 * Læser et tekstfelt sikkert fra FormData (returnerer altid en string, aldrig File/null).
 * @param {FormData} fd
 * @param {string} key
 * @returns {string}
 */
export function fdStr(fd, key) {
  const val = fd.get(key);
  return typeof val === 'string' ? val : '';
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function teacherNames(emails, teachersList) {
  if (!emails || emails.length === 0) return '<span class="muted">Ingen lærer tildelt</span>';
  const lookup = buildTeacherLookup(teachersList);
  const seen = new Set();
  const chips = [];
  for (const e of emails) {
    const key = String(e || '').trim();
    if (!key) continue;
    const t = lookup.resolve(key);
    const dedupKey = t ? String(t.id) : key.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    chips.push(
      t
        ? `<span class="chip" title="${escapeHtml(t.name)}">${escapeHtml(t.initials || t.name)}</span>`
        : `<span class="chip">${escapeHtml(key)}</span>`
    );
  }
  return chips.join(' ');
}

export function showToast(msg) {
  let el = document.getElementById('toast-box');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast-box';
    document.body.appendChild(el);
  }
  el.innerHTML = '';
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/**
 * Viser en toast-notifikation med en direkte `↺ Fortryd`-knap til straks-gendannelse efter sletning/rydning.
 * @param {string} msg
 * @param {(() => void | Promise<void>) | null} onUndo
 * @param {number} [durationMs=7500]
 */
export function showUndoToast(msg, onUndo, durationMs = 7500) {
  if (typeof onUndo !== 'function') {
    showToast(msg);
    return;
  }
  let el = document.getElementById('toast-box');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast-box';
    document.body.appendChild(el);
  }
  el.innerHTML = `
    <span class="toast-msg-txt">${escapeHtml(msg)}</span>
    <button type="button" class="toast-undo-btn" id="btn-toast-undo-now">↺ Fortryd</button>
  `;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), durationMs);

  el.querySelector('#btn-toast-undo-now')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    clearTimeout(toastTimer);
    el.classList.remove('show');
    await onUndo();
  });
}

const ROLE_LABELS = {
  admin: 'Admin',
  calendar_vies: 'Kun Kalender · VIES',
  calendar_kursus: 'Kun Kalender · Kursus'
};

export function renderTeacherUserOptionsHtml(teachersList, activeUserId = '') {
  return (teachersList || [])
    .filter((t) => !t.archived)
    .map((t) => {
      const rLbl = ROLE_LABELS[t.role] || 'Lærer';
      const sel = t.id === activeUserId ? 'selected' : '';
      return `<option value="${escapeHtml(t.id)}" ${sel}>${escapeHtml(t.name)} (${rLbl})</option>`;
    })
    .join('');
}

const SHARE_ICON_SVG =
  '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;"><circle cx="14.5" cy="4.5" r="2.2"></circle><circle cx="5.5" cy="10" r="2.2"></circle><circle cx="14.5" cy="15.5" r="2.2"></circle><line x1="7.4" y1="11.1" x2="12.6" y2="14.4"></line><line x1="12.6" y1="5.6" x2="7.4" y2="8.9"></line></svg>';

/**
 * @param {boolean} [isActive=false]
 * @param {string} [label='Del']
 */
export function renderShareButtonInnerHtml(isActive = false, label = 'Del') {
  return `<span style="display:inline-flex;align-items:center;gap:.36rem;">${SHARE_ICON_SVG}<span>${escapeHtml(label)}${isActive ? ' ✓' : ''}</span></span>`;
}
