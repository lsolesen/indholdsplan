/**
 * Delt mini-RTE og sprogtilpasset felt-renderer til Fagcafe (bruges både på fagsiden og i Fagcafe-studiet).
 */
import { formatCafePitchRichHtml, resolveOfferingLanguageMode } from '../domain/fagcafe-engine.js';
import { sanitizeRichHtml } from './sanitizer.js';
import { escapeHtml } from './utils.js';

/**
 * @param {{ fieldClass: string, label: string, htmlValue: string, placeholder: string }} opts
 */
function renderCafeMiniRteHtml({ fieldClass, label, htmlValue, placeholder }) {
  const safe = formatCafePitchRichHtml(htmlValue);
  return `
    <div class="fc-mini-rte" data-fc-rte="${escapeHtml(fieldClass)}">
      <div class="fc-mini-rte-bar">
        <span class="small" style="font-weight:700;">${label}</span>
        <div class="fc-mini-rte-tools" role="toolbar" aria-label="Tekstformatering">
          <button type="button" class="rte-btn fc-rte-cmd" data-cmd="bold" title="Fed (Ctrl+B)"><strong>B</strong></button>
          <button type="button" class="rte-btn fc-rte-cmd" data-cmd="italic" title="Kursiv (Ctrl+I)"><em>I</em></button>
          <button type="button" class="rte-btn fc-rte-cmd" data-cmd="insertUnorderedList" title="Punktopstilling">• Liste</button>
          <button type="button" class="rte-btn fc-rte-cmd" data-cmd="insertOrderedList" title="Nummereret liste">1. Liste</button>
          <button type="button" class="rte-btn fc-rte-cmd" data-cmd="removeFormat" title="Ryd formatering">Ryd</button>
        </div>
      </div>
      <div class="rte-editable fc-mini-rte-ed ${escapeHtml(fieldClass)}" contenteditable="true" spellcheck="true" data-placeholder="${escapeHtml(placeholder)}">${safe}</div>
    </div>
  `;
}

/**
 * @param {HTMLElement} root
 * @param {() => void} onDirtySave
 */
export function bindCafeMiniRteEvents(root, onDirtySave) {
  root.querySelectorAll('.fc-mini-rte').forEach((wrap) => {
    const ed = wrap.querySelector('.fc-mini-rte-ed');
    if (!(ed instanceof HTMLElement)) return;
    let timer = null;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onDirtySave(), 420);
    };

    ed.addEventListener('input', trigger);
    ed.addEventListener('blur', () => {
      clearTimeout(timer);
      onDirtySave();
    });
    ed.addEventListener('paste', (e) => {
      const cb = e.clipboardData;
      if (!cb) return;
      e.preventDefault();
      const clean = sanitizeRichHtml(cb.getData('text/html') || cb.getData('text/plain') || '');
      document.execCommand('insertHTML', false, clean);
      trigger();
    });

    wrap.querySelectorAll('.fc-rte-cmd').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        ed.focus();
        const cmd = /** @type {HTMLElement} */ (btn).dataset.cmd || '';
        if (cmd) document.execCommand(cmd, false, null);
        trigger();
      });
    });
  });
}

/**
 * @param {ParentNode} root
 * @param {string} selector
 */
export function readCafeMiniRteHtml(root, selector) {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLElement)) return '';
  const clean = sanitizeRichHtml(el.innerHTML || '');
  const plain = clean
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  return plain ? clean : '';
}

/**
 * @param {any} offering
 * @param {import('../domain/fagcafe-engine.js').CafeConfig} cafe
 */
export function renderLanguageAwareCafeFieldsHtml(offering, cafe) {
  const langMode = resolveOfferingLanguageMode(offering.language);
  const daEditor = renderCafeMiniRteHtml({
    fieldClass: 'fc-ed-pitch-da',
    label: '🇩🇰 Elev-pitch (Dansk)',
    htmlValue: cafe.pitchDa,
    placeholder: 'Skriv 3–6 inspirerende linjer til eleverne (brug gerne fed eller punkter)...'
  });
  const enEditor = `
    <div>
      <label style="display:block;margin-bottom:.45rem;">
        <span class="small" style="font-weight:700;">🇬🇧 Engelsk titel ${langMode === 'en' ? '' : '(valgfri)'}</span>
        <input type="text" class="fc-inp-title-en full-w" value="${escapeHtml(cafe.titleEn)}" placeholder="Fx ${escapeHtml(String(offering.title || '').toUpperCase())}" />
      </label>
      ${renderCafeMiniRteHtml({
        fieldClass: 'fc-ed-pitch-en',
        label: '🇬🇧 Elev-pitch (English)',
        htmlValue: cafe.pitchEn,
        placeholder: 'Write 3–6 engaging lines for international students...'
      })}
    </div>
  `;

  if (langMode === 'da') return `<div class="fc-edit-single">${daEditor}</div>`;
  if (langMode === 'en') return `<div class="fc-edit-single">${enEditor}</div>`;
  return `<div class="fc-edit-cols">${daEditor}${enEditor}</div>`;
}
