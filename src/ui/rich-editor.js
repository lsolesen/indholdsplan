import { registerPendingFlush } from './flush-queue.js';
import { sanitizeRichHtml } from './sanitizer.js';

export function sanitizeHtmlBasic(html) {
  return sanitizeRichHtml(html);
}

export function createRichEditorHtml(
  id,
  label,
  hint,
  initialContent,
  placeholder = 'Klik her for at skrive...'
) {
  const safeHtml = sanitizeRichHtml(initialContent || '');
  const hasTopRow = Boolean((label && String(label).trim()) || (hint && String(hint).trim()));
  return `
    <div class="rte-wrapper ${hasTopRow ? '' : 'is-headless-rte'}" data-rte-id="${id}">
      ${
        hasTopRow
          ? `
      <div class="rte-top-row">
        <div class="rte-title-group">
          ${label ? `<span class="rte-label">${label}</span>` : ''}
          ${hint ? `<span class="rte-hint">${hint}</span>` : ''}
        </div>
        <span class="rte-edit-cue">Klik på teksten for at redigere</span>
      </div>`
          : ''
      }

      <div class="rte-toolbar" role="toolbar" aria-label="Tekstformatering">
        <button type="button" class="rte-btn" data-cmd="bold" title="Fed (Ctrl+B)"><strong>B</strong></button>
        <button type="button" class="rte-btn" data-cmd="italic" title="Kursiv (Ctrl+I)"><em>I</em></button>
        <button type="button" class="rte-btn" data-cmd="formatBlock" data-val="H3" title="Overskrift (H3)">H3</button>
        <button type="button" class="rte-btn" data-cmd="formatBlock" data-val="H4" title="Underoverskrift (H4)">H4</button>
        <button type="button" class="rte-btn" data-cmd="formatBlock" data-val="P" title="Normal tekst">¶</button>
        <span class="rte-sep"></span>
        <button type="button" class="rte-btn" data-cmd="insertUnorderedList" title="Punktliste">• Liste</button>
        <button type="button" class="rte-btn" data-cmd="insertOrderedList" title="Nummereret liste">1. Liste</button>
        <button type="button" class="rte-btn" data-cmd="formatBlock" data-val="BLOCKQUOTE" title="Citat">“”</button>
        <span class="rte-sep"></span>
        <button type="button" class="rte-btn" data-cmd="removeFormat" title="Ryd formatering">Ryd</button>
      </div>

      <div class="rte-editable" id="${id}" contenteditable="true" spellcheck="true" data-placeholder="${placeholder}">${safeHtml}</div>
    </div>
  `;
}

export function createCompactNoteEditorHtml(
  id,
  label = '📝 Kort note under skemaet',
  initialContent = '',
  placeholder = 'Skriv en kort note til skemaet (fx mødetid, påklædning, praktisk info eller vigtige punkter)...'
) {
  const safeHtml = sanitizeRichHtml(initialContent || '');
  return `
    <div class="rte-wrapper rte-compact-note" data-rte-id="${id}">
      <div class="rte-compact-bar">
        <span class="rte-compact-label">${label}</span>
        <div class="rte-toolbar rte-mini-toolbar" role="toolbar" aria-label="Formatering af skemanote">
          <button type="button" class="rte-btn" data-cmd="bold" title="Fed (Ctrl+B)"><strong>B</strong></button>
          <button type="button" class="rte-btn" data-cmd="italic" title="Kursiv (Ctrl+I)"><em>I</em></button>
          <button type="button" class="rte-btn" data-cmd="underline" title="Understreg (Ctrl+U)"><u>U</u></button>
          <span class="rte-sep"></span>
          <button type="button" class="rte-btn" data-cmd="insertUnorderedList" title="Punktliste">• Liste</button>
          <button type="button" class="rte-btn" data-cmd="insertOrderedList" title="Nummereret liste">1. Liste</button>
          <span class="rte-sep"></span>
          <button type="button" class="rte-btn" data-cmd="removeFormat" title="Ryd formatering">Ryd</button>
        </div>
      </div>
      <div class="rte-editable rte-compact-editable" id="${id}" contenteditable="true" spellcheck="true" data-placeholder="${placeholder}">${safeHtml}</div>
    </div>
  `;
}

export function bindRichEditors(container, onAutoSave) {
  container.querySelectorAll('.rte-wrapper').forEach((wrapper) => {
    const editable = wrapper.querySelector('.rte-editable');
    const id = wrapper.dataset.rteId;
    let debounceTimer = null;
    let dirty = false;

    const flushNow = () => {
      if (!dirty) return;
      clearTimeout(debounceTimer);
      dirty = false;
      if (onAutoSave && document.body.contains(editable)) {
        const cleanVal = sanitizeRichHtml(editable.innerHTML);
        onAutoSave(id, cleanVal);
      }
    };

    registerPendingFlush(flushNow, `rte::${id}`);

    editable.addEventListener('focus', () => wrapper.classList.add('is-editing'));

    editable.addEventListener('blur', () => {
      setTimeout(() => {
        if (!wrapper.contains(document.activeElement)) {
          wrapper.classList.remove('is-editing');
          flushNow();
        }
      }, 120);
    });

    // Rens kopieret indhold fra Word, Google Docs og websider direkte ved Ctrl+V / Cmd+V!
    editable.addEventListener('paste', (e) => {
      const cb = e.clipboardData;
      if (!cb) return;
      e.preventDefault();
      const rawHtml = cb.getData('text/html');
      const rawText = cb.getData('text/plain');
      const cleanFragment = sanitizeRichHtml(rawHtml || rawText || '');
      document.execCommand('insertHTML', false, cleanFragment);
      dirty = true;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(flushNow, 450);
    });

    editable.addEventListener('input', () => {
      dirty = true;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(flushNow, 600);
    });

    wrapper.querySelectorAll('.rte-btn').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        editable.focus();
        document.execCommand(btn.dataset.cmd, false, btn.dataset.val || null);
        dirty = true;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(flushNow, 450);
      });
    });
  });
}
