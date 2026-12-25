/**
 * Redigerbar liste af Forstyrrelser & Sær-indslag i venstre skemapalette
 * (fx 🏆 Teamdyst, 🤝 Fællesskab, 🤔 Fagcafé m.fl.).
 */

import { BLOCK_COLOR_SWATCHES } from '../domain/schedule-palette.js';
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
            <option value="samvaer" ${p.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
            <option value="undervisning" ${p.type === 'undervisning' ? 'selected' : ''}>Undervisning</option>
            <option value="pause" ${p.type === 'pause' ? 'selected' : ''}>Pause / Praktisk</option>
          </select>
          <label class="pal-ed-mini-lbl" title="Standard varighed i minutter når brikken trækkes ind">
            <input type="number" class="pal-ed-dur" min="15" max="600" step="15" value="${Number(p.duration || 120)}" />
            <span>min</span>
          </label>
          <label class="pal-ed-mini-lbl" title="UBAK-procent">
            <input type="number" class="pal-ed-ubak" min="0" max="100" value="${Number(p.ubakPct ?? 100)}" />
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
      ${BLOCK_COLOR_SWATCHES.slice(0, 12)
        .map(
          (sw) => `
        <button type="button" class="pal-mini-swatch" data-hex="${sw.color}" style="background:${sw.color};" title="${escapeHtml(sw.label)}"></button>
      `
        )
        .join('')}
    </div>
  `;
}

export function bindPaletteEditorLogic(rootEl, { initialItems = [], onSave, onReset }) {
  let working = JSON.parse(JSON.stringify(initialItems));
  let focusedRowIdx = 0;

  const listHost = rootEl.querySelector('#pal-ed-host');
  if (!listHost) return;

  const readRowsFromDom = () => {
    const rows = [...listHost.querySelectorAll('.pal-ed-row')];
    if (rows.length === 0) return working;
    return rows.map((r, i) => ({
      id: r.dataset.id || `d_custom_${Date.now()}_${i}`,
      color: r.querySelector('.pal-ed-color')?.value || '#0d9488',
      title: (r.querySelector('.pal-ed-title')?.value || '').trim(),
      type: r.querySelector('.pal-ed-type')?.value || 'samvaer',
      duration: Number(r.querySelector('.pal-ed-dur')?.value || 120),
      ubakPct: Number(r.querySelector('.pal-ed-ubak')?.value ?? 100)
    }));
  };

  const rerenderRows = () => {
    listHost.innerHTML = renderPaletteEditorRowsHtml(working);
    listHost.querySelectorAll('.pal-ed-row').forEach((row, idx) => {
      row.addEventListener('focusin', () => {
        focusedRowIdx = idx;
      });
      row.querySelector('.pal-ed-del')?.addEventListener('click', () => {
        working = readRowsFromDom().filter((_, i) => i !== idx);
        rerenderRows();
      });
    });
    listHost.querySelectorAll('.pal-mini-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        working = readRowsFromDom();
        if (working[focusedRowIdx]) {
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
      color: '#2563eb',
      textColor: '#ffffff',
      duration: 90,
      type: 'samvaer',
      ubakPct: 80
    });
    focusedRowIdx = 0;
    rerenderRows();
    listHost.querySelector('.pal-ed-title')?.focus();
  });

  rootEl.querySelector('#btn-pal-save')?.addEventListener('click', () => {
    const cleaned = readRowsFromDom()
      .filter((x) => x.title)
      .map((x) => ({ ...x, textColor: '#ffffff' }));
    if (onSave) onSave(cleaned);
  });

  rootEl.querySelector('#btn-pal-reset')?.addEventListener('click', () => {
    if (!confirm('Vil du nulstille forstyrrelses-brikkerne til skolens standardliste?')) return;
    if (onReset) onReset();
  });
}
