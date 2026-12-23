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
  const map = new Map(teachersList.map(t => [t.id, t]));
  return emails.map(e => {
    const t = map.get(e);
    return t ? `<span class="chip">${escapeHtml(t.name)} (${escapeHtml(t.initials)})</span>` : `<span class="chip">${escapeHtml(e)}</span>`;
  }).join(' ');
}

export function showToast(msg) {
  let el = document.getElementById('toast-box');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast-box';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}
