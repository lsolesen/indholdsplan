/**
 * Intelligent Multi-Select komponent til valg af lærere på tværs af appen (src/ui/).
 * - Understøtter både skolens faste lærere og sæson-eksterne timelærere på korte kurser.
 * - Matcher på navn, initialer, e-mail og evt. fag-/rollenote (fx "Musik").
 */

import { buildTeacherLookup } from '../domain/ubak-engine.js';
import { escapeHtml } from './utils.js';

let globalTmsDocClickBound = false;

const CARET_SVG =
  '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg>';

function ensureGlobalOutsideClickGuard() {
  if (globalTmsDocClickBound || typeof document === 'undefined') return;
  globalTmsDocClickBound = true;
  document.addEventListener('click', (e) => {
    const target = /** @type {Node | null} */ (e.target);
    document.querySelectorAll('.tms-wrap.is-open').forEach((wrap) => {
      if (!target || !wrap.contains(target)) {
        wrap.classList.remove('is-open');
        wrap.querySelector('.tms-dropdown')?.classList.add('hidden');
      }
    });
  });
}

function normalizeSelectedTokens(rawIds, teachersList) {
  const lookup = buildTeacherLookup(teachersList);
  const out = [];
  const seen = new Set();
  for (const raw of rawIds || []) {
    const tok = String(raw || '').trim();
    if (!tok) continue;
    const resolved = lookup.resolveId(tok);
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  }
  return out;
}

function rankTeachersForDropdown(pool, selectedSet, rawQuery) {
  const q = String(rawQuery || '')
    .trim()
    .toLowerCase();

  if (!q) {
    const selectedItems = pool.filter((t) => selectedSet.has(t.id));
    const activePermanent = pool.filter((t) => !selectedSet.has(t.id) && !t.archived && !t.isSeasonExternal);
    const activeExternal = pool.filter(
      (t) => !selectedSet.has(t.id) && !t.archived && Boolean(t.isSeasonExternal)
    );
    return [...selectedItems, ...activePermanent, ...activeExternal];
  }

  const activeExact = [];
  const activePrefix = [];
  const activeSub = [];
  const archivedMatches = [];

  for (const t of pool) {
    const initLow = String(t.initials || '').toLowerCase();
    const nameLow = String(t.name || '').toLowerCase();
    const idLow = String(t.id || '').toLowerCase();
    const noteLow = String(t.note || '').toLowerCase();

    if (initLow === q) {
      if (t.archived) archivedMatches.push(t);
      else activeExact.push(t);
    } else if (initLow.startsWith(q) || nameLow.startsWith(q)) {
      if (t.archived) archivedMatches.push(t);
      else activePrefix.push(t);
    } else if (nameLow.includes(q) || initLow.includes(q) || idLow.includes(q) || noteLow.includes(q)) {
      if (t.archived) archivedMatches.push(t);
      else activeSub.push(t);
    }
  }
  return [...activeExact, ...activePrefix, ...activeSub, ...archivedMatches];
}

/**
 * Renderer HTML til en intelligent lærer-multiselect.
 * @param {{
 *   fieldName: string,
 *   selectedIds?: string[],
 *   teachers?: Array<any>,
 *   label?: string,
 *   placeholder?: string,
 *   compact?: boolean
 * }} opts
 * @returns {string}
 */
export function renderTeacherMultiSelectHtml({
  fieldName,
  selectedIds = [],
  teachers = [],
  label = '',
  placeholder = 'Søg navn eller initialer (fx MO)...',
  compact = false
}) {
  const cleanSelected = normalizeSelectedTokens(selectedIds, teachers);
  const pool = (teachers || []).filter(
    (t) =>
      t &&
      !t.mergedInto &&
      (!String(t.role || '').startsWith('calendar_') || cleanSelected.includes(String(t.id)))
  );
  const tMap = new Map((teachers || []).map((t) => [String(t.id), t]));
  const poolJson = JSON.stringify(
    pool.map((t) => ({
      id: String(t.id),
      name: String(t.name || t.id),
      initials: String(t.initials || ''),
      employment: String(t.employment || 'fast'),
      isSeasonExternal: Boolean(t.isSeasonExternal),
      note: String(t.note || ''),
      archived: Boolean(t.archived)
    }))
  );

  return `
    <div class="tms-field ${compact ? 'is-compact' : ''}">
      ${label ? `<span class="field-label">${escapeHtml(label)}</span>` : ''}
      <div class="tms-wrap"
           data-tms-name="${escapeHtml(fieldName)}"
           data-tms-selected="${escapeHtml(JSON.stringify(cleanSelected))}"
           data-tms-pool="${escapeHtml(poolJson)}">
        <div class="tms-hidden-inputs">
          ${cleanSelected.map((id) => `<input type="hidden" name="${escapeHtml(fieldName)}" value="${escapeHtml(id)}" />`).join('')}
        </div>
        <div class="tms-control">
          <div class="tms-chips">
            ${cleanSelected
              .map((id) => {
                const t = tMap.get(id);
                const txt = t ? `${t.name} (${t.initials})` : id;
                return `
                <span class="tms-chip" data-tid="${escapeHtml(id)}">
                  <span>${escapeHtml(txt)}</span>
                  <button type="button" class="tms-chip-rem" data-rem-tid="${escapeHtml(id)}" title="Fjern ${escapeHtml(txt)}" aria-label="Fjern ${escapeHtml(txt)}">×</button>
                </span>
              `;
              })
              .join('')}
          </div>
          <input type="text"
                 class="tms-search-inp"
                 placeholder="${escapeHtml(cleanSelected.length === 0 ? placeholder : '+ Tilføj lærer...')}"
                 autocomplete="off" />
          <span class="tms-caret" aria-hidden="true">${CARET_SVG}</span>
        </div>
        <div class="tms-dropdown hidden" role="listbox" aria-multiselectable="true"></div>
      </div>
    </div>
  `;
}

/**
 * Binder interaktioner på alle `.tms-wrap` inden for `rootEl`.
 * @param {ParentNode | null} rootEl
 * @param {{ onChange?: (fieldName: string, selectedIds: string[], wrapEl: HTMLElement) => void }} [opts]
 */
export function bindTeacherMultiSelects(rootEl, opts = {}) {
  if (!rootEl) return;
  ensureGlobalOutsideClickGuard();

  rootEl.querySelectorAll('.tms-wrap').forEach((el) => {
    const wrap = /** @type {HTMLElement} */ (el);
    if (wrap.dataset.tmsBound === '1') return;
    wrap.dataset.tmsBound = '1';

    const fieldName = wrap.dataset.tmsName || 'teachers';
    /** @type {Array<{ id: string, name: string, initials: string, employment: string, isSeasonExternal?: boolean, note?: string, archived?: boolean }>} */
    let pool = [];
    try {
      pool = JSON.parse(wrap.dataset.tmsPool || '[]');
    } catch {
      pool = [];
    }
    const poolMap = new Map(pool.map((t) => [t.id, t]));

    /** @type {string[]} */
    let selected = [];
    try {
      selected = JSON.parse(wrap.dataset.tmsSelected || '[]');
    } catch {
      selected = [];
    }

    const hiddenBox = /** @type {HTMLElement} */ (wrap.querySelector('.tms-hidden-inputs'));
    const chipsBox = /** @type {HTMLElement} */ (wrap.querySelector('.tms-chips'));
    const controlBox = /** @type {HTMLElement} */ (wrap.querySelector('.tms-control'));
    const searchInp = /** @type {HTMLInputElement} */ (wrap.querySelector('.tms-search-inp'));
    const dropdown = /** @type {HTMLElement} */ (wrap.querySelector('.tms-dropdown'));
    let activeIdx = 0;

    const getAvailableMatches = () => rankTeachersForDropdown(pool, new Set(selected), searchInp.value);

    const closeDropdown = () => {
      wrap.classList.remove('is-open');
      dropdown.classList.add('hidden');
    };

    const renderDropdown = () => {
      const matches = getAvailableMatches();
      if (activeIdx >= matches.length) activeIdx = Math.max(0, matches.length - 1);

      if (matches.length === 0) {
        dropdown.innerHTML = '<div class="tms-empty">Ingen lærere matcher søgningen</div>';
        return;
      }

      const selSet = new Set(selected);
      dropdown.innerHTML = matches
        .map((t, idx) => {
          const isHi = idx === activeIdx;
          const isSel = selSet.has(t.id);
          const empTag = t.archived
            ? '<span class="tms-emp-badge">Tidligere</span>'
            : t.isSeasonExternal
              ? `<span class="tms-emp-badge">Ekstern${t.note ? ` · ${escapeHtml(t.note)}` : ''}</span>`
              : t.employment === 'timelaerer'
                ? '<span class="tms-emp-badge">Timelærer</span>'
                : '';
          return `
            <button type="button"
                    class="tms-opt ${isHi ? 'is-active' : ''} ${isSel ? 'is-selected' : ''}"
                    data-pick-tid="${escapeHtml(t.id)}"
                    role="option"
                    aria-selected="${isSel ? 'true' : 'false'}">
              <span class="tms-opt-check" aria-hidden="true">${isSel ? '✓' : ''}</span>
              <span class="tms-opt-init">${escapeHtml(t.initials || '—')}</span>
              <span class="tms-opt-name">${escapeHtml(t.name)}</span>
              ${empTag}
            </button>
          `;
        })
        .join('');
    };

    const syncDomAndNotify = () => {
      wrap.dataset.tmsSelected = JSON.stringify(selected);
      hiddenBox.innerHTML = selected
        .map((id) => `<input type="hidden" name="${escapeHtml(fieldName)}" value="${escapeHtml(id)}" />`)
        .join('');

      chipsBox.innerHTML = selected
        .map((id) => {
          const t = poolMap.get(id);
          const txt = t ? `${t.name} (${t.initials})` : id;
          return `
            <span class="tms-chip" data-tid="${escapeHtml(id)}">
              <span>${escapeHtml(txt)}</span>
              <button type="button" class="tms-chip-rem" data-rem-tid="${escapeHtml(id)}" title="Fjern ${escapeHtml(txt)}" aria-label="Fjern ${escapeHtml(txt)}">×</button>
            </span>
          `;
        })
        .join('');

      searchInp.placeholder =
        selected.length === 0 ? 'Søg navn eller initialer (fx MO)...' : '+ Tilføj lærer...';

      if (typeof opts.onChange === 'function') {
        opts.onChange(fieldName, [...selected], wrap);
      }
      wrap.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const toggleTeacher = (tid) => {
      if (!tid) return;
      if (selected.includes(tid)) {
        selected = selected.filter((x) => x !== tid);
      } else {
        selected = [...selected, tid];
        searchInp.value = '';
        activeIdx = 0;
      }
      syncDomAndNotify();
      renderDropdown();
      searchInp.focus();
    };

    dropdown.addEventListener('mousedown', (ev) => {
      const btn = /** @type {HTMLElement | null} */ (
        /** @type {HTMLElement} */ (ev.target).closest('[data-pick-tid]')
      );
      if (!btn) return;
      ev.preventDefault();
      const tid = btn.dataset.pickTid;
      if (tid) toggleTeacher(tid);
    });

    const openDropdown = () => {
      wrap.classList.add('is-open');
      dropdown.classList.remove('hidden');
      renderDropdown();
    };

    chipsBox.addEventListener('click', (e) => {
      const remBtn = /** @type {HTMLElement | null} */ (
        /** @type {HTMLElement} */ (e.target).closest('[data-rem-tid]')
      );
      if (remBtn) {
        e.stopPropagation();
        const tid = remBtn.dataset.remTid || '';
        if (tid && selected.includes(tid)) {
          selected = selected.filter((x) => x !== tid);
          syncDomAndNotify();
          if (wrap.classList.contains('is-open')) renderDropdown();
        }
      }
    });

    controlBox.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest('[data-rem-tid]')) return;
      searchInp.focus();
      openDropdown();
    });

    searchInp.addEventListener('focus', () => openDropdown());
    searchInp.addEventListener('input', (e) => {
      e.stopPropagation();
      activeIdx = 0;
      openDropdown();
    });
    searchInp.addEventListener('change', (e) => e.stopPropagation());

    searchInp.addEventListener('keydown', (e) => {
      const matches = getAvailableMatches();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        openDropdown();
        if (matches.length > 0) {
          activeIdx = (activeIdx + 1) % matches.length;
          renderDropdown();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        openDropdown();
        if (matches.length > 0) {
          activeIdx = (activeIdx - 1 + matches.length) % matches.length;
          renderDropdown();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (!wrap.classList.contains('is-open')) {
          openDropdown();
          return;
        }
        const chosen = matches[activeIdx];
        if (chosen) toggleTeacher(chosen.id);
      } else if (e.key === 'Backspace' && searchInp.value === '' && selected.length > 0) {
        e.preventDefault();
        selected = selected.slice(0, -1);
        syncDomAndNotify();
        if (wrap.classList.contains('is-open')) renderDropdown();
      } else if (e.key === 'Escape') {
        if (wrap.classList.contains('is-open')) {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
        }
      }
    });
  });
}
