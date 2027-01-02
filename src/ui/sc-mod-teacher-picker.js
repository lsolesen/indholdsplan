import { escapeHtml, showToast } from './utils.js';

function suggestInitials(rawName) {
  const parts = String(rawName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EK';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Binder en stabil, søgbar lærer-dropdown med mulighed for at oprette nye eksterne timelærere direkte.
 * @param {Element} card
 * @param {{
 *   allActiveTeachers: Array<any>,
 *   yearDocId: string,
 *   store: any,
 *   onSelectTeacher: (tObj: any) => void
 * }} opts
 */
export function bindShortCourseModTeacherPicker(
  card,
  { allActiveTeachers, yearDocId, store, onSelectTeacher }
) {
  const wrap = card.querySelector('.sc-tsearch-wrap');
  const inp = /** @type {HTMLInputElement | null} */ (card.querySelector('.sc-mod-add-teacher-inp'));
  const menu = /** @type {HTMLElement | null} */ (card.querySelector('.sc-tsearch-menu'));
  if (!wrap || !inp || !menu) return;

  let activeIdx = 0;
  /** @type {Array<{ kind: 'existing' | 'create', teacher?: any, name?: string, initials?: string }>} */
  let currentItems = [];

  const closeMenu = () => {
    menu.classList.add('hidden');
    menu.innerHTML = '';
    currentItems = [];
    activeIdx = 0;
  };

  const commitItem = async (item) => {
    if (!item) return;
    if (item.kind === 'existing' && item.teacher) {
      inp.value = '';
      closeMenu();
      onSelectTeacher(item.teacher);
      return;
    }
    if (item.kind === 'create' && item.name) {
      const name = item.name;
      const initials = item.initials || suggestInitials(name);
      inp.disabled = true;
      closeMenu();
      try {
        await store.addShortCourseExternalTeacher(yearDocId, { name, initials, note: '' });
        const freshYr = store.getShortCourseYear(yearDocId) || store.getShortCourseYear();
        const extList = Array.isArray(freshYr?.externalTeachers) ? freshYr.externalTeachers : [];
        const created = [...extList].reverse().find(
          (t) =>
            String(t.name || '')
              .trim()
              .toLowerCase() === name.toLowerCase()
        ) || {
          id: `ext-${Date.now()}`,
          name,
          initials,
          isSeasonExternal: true
        };
        const normalized = { ...created, isSeasonExternal: true };
        if (!allActiveTeachers.some((t) => t.id === normalized.id)) {
          allActiveTeachers.push(normalized);
        }
        inp.value = '';
        showToast(`👤 Oprettede "${name} (${initials})" som ekstern timelærer`);
        onSelectTeacher(normalized);
      } finally {
        inp.disabled = false;
      }
    }
  };

  const renderMenu = () => {
    const q = inp.value.trim();
    const low = q.toLowerCase();
    const matches = allActiveTeachers
      .filter((t) => {
        if (!low) return true;
        return (
          String(t.name || '')
            .toLowerCase()
            .includes(low) ||
          String(t.initials || '')
            .toLowerCase()
            .includes(low)
        );
      })
      .slice(0, 8);

    const exactName =
      q.length >= 2 &&
      allActiveTeachers.some(
        (t) =>
          String(t.name || '')
            .trim()
            .toLowerCase() === low
      );

    currentItems = matches.map((t) => ({ kind: 'existing', teacher: t }));
    if (q.length >= 2 && !exactName) {
      currentItems.push({ kind: 'create', name: q, initials: suggestInitials(q) });
    }

    if (currentItems.length === 0) {
      closeMenu();
      return;
    }
    if (activeIdx >= currentItems.length) activeIdx = 0;

    menu.innerHTML = currentItems
      .map((item, idx) => {
        const isAct = idx === activeIdx;
        const bg = isAct ? '#eff6ff' : '#ffffff';
        if (item.kind === 'create') {
          return `<button type="button" data-idx="${idx}" style="display:flex;align-items:center;gap:6px;width:100%;text-align:left;padding:6px 9px;border:none;border-top:1px solid #e2e8f0;background:${bg};color:#1d4ed8;font-size:.77rem;font-weight:700;cursor:pointer;">
            <span>➕ Opret "${escapeHtml(item.name)}" (${escapeHtml(item.initials)}) som ekstern timelærer</span>
          </button>`;
        }
        const t = item.teacher;
        return `<button type="button" data-idx="${idx}" style="display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;text-align:left;padding:5px 9px;border:none;background:${bg};color:#0f172a;font-size:.78rem;cursor:pointer;">
          <span><strong>${escapeHtml(t.initials)}</strong> — ${escapeHtml(t.name)}</span>
          ${t.isSeasonExternal ? '<span style="font-size:.68rem;color:#64748b;">Ekstern</span>' : ''}
        </button>`;
      })
      .join('');
    menu.classList.remove('hidden');

    menu.querySelectorAll('button[data-idx]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const idx = Number(/** @type {HTMLElement} */ (btn).dataset.idx);
        commitItem(currentItems[idx]);
      });
    });
  };

  inp.addEventListener('focus', () => {
    activeIdx = 0;
    renderMenu();
  });
  inp.addEventListener('input', () => {
    activeIdx = 0;
    renderMenu();
  });
  inp.addEventListener('blur', () => {
    setTimeout(closeMenu, 140);
  });
  inp.addEventListener('keydown', (e) => {
    if (menu.classList.contains('hidden')) {
      if (e.key === 'ArrowDown') {
        renderMenu();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % currentItems.length;
      renderMenu();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
      renderMenu();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitItem(currentItems[activeIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
    }
  });
}
