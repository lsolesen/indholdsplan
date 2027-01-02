/**
 * Fælles filtrering af "📋 Indholdsplan for moduler" (`src/ui/module-plan-filter.js`).
 * - Frasorterer altid `pause` (Måltid) og `praktisk` (Praktisk / rengøring / transport).
 * - Renderer diskrete filter-pills øverst (Alle · Undervisning · Pæd. samvær · Frivilligt),
 *   så man med ét klik kan fokusere på undervisningsmodulerne uden at miste noter på øvrige punkter.
 */

import { escapeHtml } from './utils.js';

/** @type {Map<string, string>} */
const activeFilterByScope = new Map();

/** @type {Map<string, Map<string, string>>} */
const blockTypesByScope = new Map();

let globalDelegationInstalled = false;

/**
 * Returnerer kun moduler, der hører hjemme i Indholdsplan for moduler (udelader `pause` og `praktisk`).
 * @param {Array<any> | null | undefined} blocks
 * @returns {Array<any>}
 */
export function filterEligiblePlanModules(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.filter((b) => b && !b.staffOnly && b.type !== 'pause' && b.type !== 'praktisk');
}

/**
 * Aflæser et modulkorts aktuelle type ud fra evt. type-dropdown, kendt blok-ID eller type-badge.
 * @param {HTMLElement} card
 * @param {Map<string, string> | undefined} idTypeMap
 * @returns {string}
 */
function resolveCardModuleType(card, idTypeMap) {
  const sel = /** @type {HTMLSelectElement | null} */ (
    card.querySelector('.sc-mod-type-sel, .sw-mod-type-sel, .wfr-mod-type')
  );
  if (sel && sel.value) return sel.value;

  const bid = card.dataset.bid || '';
  if (bid && idTypeMap && idTypeMap.has(bid)) {
    return idTypeMap.get(bid) || 'undervisning';
  }
  if (card.dataset.modType) return card.dataset.modType;

  const badgeTexts = [...card.querySelectorAll('.badge')].map((el) => (el.textContent || '').trim());
  if (badgeTexts.some((t) => t.includes('UBAK') || t.startsWith('UV'))) return 'undervisning';
  if (badgeTexts.some((t) => /frivillig/i.test(t))) return 'frivillig';
  if (badgeTexts.some((t) => /praktisk/i.test(t))) return 'praktisk';
  return 'samvaer';
}

/**
 * Anvender aktivt type-filter på en konkret `.modplan-filter-bar` og dens tilhørende `.sw-modplan-days`.
 * @param {HTMLElement} barEl
 */
function applyFilterBarToDom(barEl) {
  const scopeKey = barEl.dataset.mpfScope || 'default';
  const activeType = activeFilterByScope.get(scopeKey) || 'all';
  const idTypeMap = blockTypesByScope.get(scopeKey);

  barEl.querySelectorAll('.modplan-filter-pill').forEach((btn) => {
    const pType = /** @type {HTMLElement} */ (btn).dataset.mpfType || 'all';
    btn.classList.toggle('is-active', pType === activeType);
    btn.setAttribute('aria-pressed', pType === activeType ? 'true' : 'false');
  });

  const host = barEl.parentElement;
  if (!host) return;
  const daysWrap = host.querySelector('.sw-modplan-days');
  if (!(daysWrap instanceof HTMLElement)) return;

  let visibleCards = 0;
  daysWrap.querySelectorAll('.lesson-cards-stack > .lcard3').forEach((el) => {
    const card = /** @type {HTMLElement} */ (el);
    const modType = resolveCardModuleType(card, idTypeMap);
    card.dataset.modType = modType;
    const show = activeType === 'all' || modType === activeType;
    card.classList.toggle('hidden', !show);
    if (show) visibleCards += 1;
  });

  daysWrap.querySelectorAll('.sw-mod-daygroup').forEach((grp) => {
    const hasVisible = Boolean(grp.querySelector('.lesson-cards-stack > .lcard3:not(.hidden)'));
    grp.classList.toggle('hidden', !hasVisible);
  });

  const emptyEl = host.querySelector('.modplan-filter-empty');
  if (emptyEl instanceof HTMLElement) {
    emptyEl.classList.toggle('hidden', visibleCards > 0);
  }
}

function syncAllModulePlanFiltersInDocument() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.modplan-filter-bar').forEach((el) => {
    if (el instanceof HTMLElement) applyFilterBarToDom(el);
  });
}

function ensureGlobalDelegation() {
  if (globalDelegationInstalled || typeof document === 'undefined') return;
  globalDelegationInstalled = true;

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const pill = target.closest('.modplan-filter-pill');
    if (!(pill instanceof HTMLElement)) return;
    const bar = pill.closest('.modplan-filter-bar');
    if (!(bar instanceof HTMLElement)) return;

    const scopeKey = bar.dataset.mpfScope || 'default';
    const nextType = pill.dataset.mpfType || 'all';
    activeFilterByScope.set(scopeKey, nextType);
    applyFilterBarToDom(bar);
  });

  document.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (
      target.classList.contains('sc-mod-type-sel') ||
      target.classList.contains('sw-mod-type-sel') ||
      target.classList.contains('wfr-mod-type')
    ) {
      syncAllModulePlanFiltersInDocument();
    }
  });
}

/**
 * Renderer diskrete filter-pills til toppen af "📋 Indholdsplan for moduler".
 * @param {Array<any>} eligibleModules
 * @param {string} [scopeKey]
 * @returns {string}
 */
export function renderModulePlanFilterPillsHtml(eligibleModules, scopeKey = 'default') {
  ensureGlobalDelegation();
  const list = Array.isArray(eligibleModules) ? eligibleModules : [];
  if (list.length === 0) return '';

  const typeMap = new Map();
  let uvCnt = 0;
  let samvaerCnt = 0;
  let frivilligCnt = 0;

  for (const m of list) {
    if (!m) continue;
    const t = String(m.type || 'undervisning');
    if (m.id) typeMap.set(String(m.id), t);
    if (t === 'undervisning') uvCnt += 1;
    else if (t === 'frivillig') frivilligCnt += 1;
    else samvaerCnt += 1;
  }
  blockTypesByScope.set(scopeKey, typeMap);

  let active = activeFilterByScope.get(scopeKey) || (uvCnt > 0 ? 'undervisning' : 'all');
  if (active === 'undervisning' && uvCnt === 0) active = 'all';
  if (active === 'samvaer' && samvaerCnt === 0) active = 'all';
  if (active === 'frivillig' && frivilligCnt === 0) active = 'all';
  activeFilterByScope.set(scopeKey, active);

  const pills = [
    { key: 'all', label: 'Alle', count: list.length, show: true },
    { key: 'undervisning', label: 'Undervisning', count: uvCnt, show: true },
    { key: 'samvaer', label: 'Pæd. samvær', count: samvaerCnt, show: samvaerCnt > 0 },
    { key: 'frivillig', label: 'Frivilligt', count: frivilligCnt, show: frivilligCnt > 0 }
  ].filter((p) => p.show);

  if (typeof queueMicrotask === 'function') {
    queueMicrotask(syncAllModulePlanFiltersInDocument);
  }

  return `
    <div class="modplan-filter-bar" data-mpf-scope="${escapeHtml(scopeKey)}" role="toolbar" aria-label="Filtrér modultyper">
      ${pills
        .map(
          (p) => `
        <button type="button"
                class="modplan-filter-pill ${active === p.key ? 'is-active' : ''}"
                data-mpf-type="${escapeHtml(p.key)}"
                aria-pressed="${active === p.key ? 'true' : 'false'}">
          <span>${escapeHtml(p.label)}</span>
          <span class="mpf-cnt">${p.count}</span>
        </button>
      `
        )
        .join('')}
    </div>
    <div class="empty-box modplan-filter-empty hidden" style="padding:.85rem 1rem;margin-bottom:.5rem;">
      Ingen moduler af denne type i skemaet endnu.
    </div>
  `;
}
