/**
 * Redigerbar liste af Forstyrrelser & Sær-indslag i venstre skemapalette
 * (fx 🏆 Teamdyst, 🤝 Fællesskab, 🤔 Fagcafé m.fl.).
 */

import { BLOCK_COLOR_SWATCHES, computeContrastTextColor } from '../domain/schedule-palette.js';
import { escapeHtml } from './utils.js';

function renderPaletteEditorRowsHtml(paletteItems = []) {
  return `
    <div class="pal-ed-list" id="pal-ed-list">
      ${paletteItems
        .map(
          (p, idx) => `
        <div class="pal-ed-row" data-idx="${idx}" data-id="${escapeHtml(p.id || '')}">
          <input type="color" class="pal-ed-color" value="${escapeHtml(p.color || '#0d9488')}" title="Vælg farve til brikken" />
          <input type="text" class="pal-ed-title" value="${escapeHtml(p.title || '')}" placeholder="Titel (fx 🏆 Teamdyst)" required />
          <select class="pal-ed-type" title="Aktivitetstype">
            <option value="undervisning" ${p.type === 'undervisning' ? 'selected' : ''}>Undervisning</option>
            <option value="samvaer" ${p.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
            <option value="frivillig" ${p.type === 'frivillig' ? 'selected' : ''}>Frivilligt</option>
            <option value="praktisk" ${p.type === 'praktisk' ? 'selected' : ''}>Praktisk</option>
            <option value="pause" ${p.type === 'pause' ? 'selected' : ''}>Måltid</option>
          </select>
          <label class="pal-ed-mini-lbl" title="Standard varighed i minutter når brikken trækkes ind">
            <input type="number" class="pal-ed-dur" min="15" max="600" step="15" value="${Number(p.duration || 120)}" />
            <span>min</span>
          </label>
          <label class="pal-ed-mini-lbl pal-ed-ubak-lbl ${p.type === 'undervisning' ? '' : 'hidden'}" title="UBAK-procent (kun for undervisning)">
            <input type="number" class="pal-ed-ubak" min="0" max="100" value="${p.type === 'undervisning' ? Number(p.ubakPct ?? 50) : 0}" />
            <span>% UBAK</span>
          </label>
          <button type="button" class="btn-icon-subtle pal-ed-del" title="Fjern brik">×</button>
        </div>
      `
        )
        .join('')}
    </div>

    <div class="pal-ed-swatches-hint small muted" style="margin-top:.55rem;display:flex;align-items:center;gap:.35rem;flex-wrap:wrap;">
      <span>Hurtigfarver (klik på en række først, derefter en farve):</span>
      ${BLOCK_COLOR_SWATCHES.map(
        (sw) => `
        <button type="button" class="pal-mini-swatch" data-hex="${sw.color}" style="background:${sw.color};" title="${escapeHtml(sw.label)}"></button>
      `
      ).join('')}
    </div>
  `;
}

/**
 * @param {HTMLElement} rootEl
 * @param {{ initialItems?: Array<any>, onSave?: (items: Array<any>) => void, onReset?: () => void }} [opts]
 */
export function bindPaletteEditorLogic(rootEl, { initialItems = [], onSave, onReset } = {}) {
  let working = JSON.parse(JSON.stringify(initialItems));
  let focusedRowIdx = 0;

  const listHost = rootEl.querySelector('#pal-ed-host');
  if (!listHost) return;

  const readRowsFromDom = () => {
    const rows = [...listHost.querySelectorAll('.pal-ed-row')];
    if (rows.length === 0) return working;
    return rows.map((el, i) => {
      const r = /** @type {HTMLElement} */ (el);
      const colorInp = /** @type {HTMLInputElement | null} */ (r.querySelector('.pal-ed-color'));
      const titleInp = /** @type {HTMLInputElement | null} */ (r.querySelector('.pal-ed-title'));
      const typeSel = /** @type {HTMLSelectElement | null} */ (r.querySelector('.pal-ed-type'));
      const durInp = /** @type {HTMLInputElement | null} */ (r.querySelector('.pal-ed-dur'));
      const ubakInp = /** @type {HTMLInputElement | null} */ (r.querySelector('.pal-ed-ubak'));
      const chosenType = typeSel?.value || 'samvaer';
      return {
        id: r.dataset.id || `d_custom_${Date.now()}_${i}`,
        color: colorInp?.value || '#0d9488',
        title: (titleInp?.value || '').trim(),
        type: chosenType,
        duration: Number(durInp?.value || 120),
        ubakPct: chosenType === 'undervisning' ? Number(ubakInp?.value ?? 50) : 0
      };
    });
  };

  const rerenderRows = () => {
    listHost.innerHTML = renderPaletteEditorRowsHtml(working);
    listHost.querySelectorAll('.pal-ed-row').forEach((row, idx) => {
      row.addEventListener('focusin', () => {
        focusedRowIdx = idx;
      });
      const typeSel = /** @type {HTMLSelectElement | null} */ (row.querySelector('.pal-ed-type'));
      const ubakLbl = row.querySelector('.pal-ed-ubak-lbl');
      const ubakInp = /** @type {HTMLInputElement | null} */ (row.querySelector('.pal-ed-ubak'));
      typeSel?.addEventListener('change', () => {
        const isUv = typeSel.value === 'undervisning';
        ubakLbl?.classList.toggle('hidden', !isUv);
        if (isUv && ubakInp && Number(ubakInp.value || 0) === 0) {
          ubakInp.value = '50';
        }
      });
      row.querySelector('.pal-ed-del')?.addEventListener('click', () => {
        working = readRowsFromDom().filter((_, i) => i !== idx);
        rerenderRows();
      });
    });
    listHost.querySelectorAll('.pal-mini-swatch').forEach((el) => {
      const sw = /** @type {HTMLElement} */ (el);
      sw.addEventListener('click', () => {
        working = readRowsFromDom();
        if (working[focusedRowIdx] && sw.dataset.hex) {
          working[focusedRowIdx].color = sw.dataset.hex;
          rerenderRows();
        }
      });
    });
  };

  rerenderRows();

  rootEl.querySelector('#btn-pal-add-row')?.addEventListener('click', () => {
    working = readRowsFromDom();
    working.unshift({
      id: `d_custom_${Date.now()}`,
      title: '✨ Nyt indslag',
      color: '#7c3aed',
      textColor: '#ffffff',
      duration: 90,
      type: 'samvaer',
      ubakPct: 0
    });
    focusedRowIdx = 0;
    rerenderRows();
    /** @type {HTMLInputElement | null} */ (listHost.querySelector('.pal-ed-title'))?.focus();
  });

  rootEl.querySelector('#btn-pal-save')?.addEventListener('click', () => {
    const cleaned = readRowsFromDom()
      .filter((x) => x.title)
      .map((x) => ({ ...x, textColor: computeContrastTextColor(x.color) }));
    if (onSave) onSave(cleaned);
  });

  rootEl.querySelector('#btn-pal-reset')?.addEventListener('click', () => {
    if (!confirm('Vil du nulstille forstyrrelses-brikkerne til skolens standardliste?')) return;
    if (onReset) onReset();
  });
}
