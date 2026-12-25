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
  const byLowId = new Map();
  const byUpInit = new Map();
  for (const t of teachersList || []) {
    if (!t || !t.id) continue;
    byLowId.set(String(t.id).toLowerCase().trim(), t);
    if (t.initials) byUpInit.set(String(t.initials).toUpperCase().trim(), t);
  }
  return emails
    .map((e) => {
      const key = String(e || '').trim();
      const t = byLowId.get(key.toLowerCase()) || byUpInit.get(key.toUpperCase()) || null;
      return t
        ? `<span class="chip">${escapeHtml(t.name)} (${escapeHtml(t.initials)})</span>`
        : `<span class="chip">${escapeHtml(key)}</span>`;
    })
    .join(' ');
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
