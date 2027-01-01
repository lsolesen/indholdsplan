/**
 * Huskeliste (sw.todos) til Rejser, Temauger & Særlige dage.
 * Samme format som Fagets huskeliste (dato, aktivitet og ansvarlig),
 * adskilt fra Touchpoints (tidsbestemte milepæle på Kalendertjeklisten).
 */
import { formatDanishDate } from '../domain/calendar-engine.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * @param {any} sw
 * @param {any} [store]
 * @returns {string}
 */
export function renderSpecialWeekTodosCardHtml(sw, store) {
  const todos = Array.isArray(sw?.todos) ? sw.todos : [];
  const openCount = todos.filter((t) => !t.done).length;
  const teachers = Array.isArray(store?.state?.teachers) ? store.state.teachers : [];
  const tMap = new Map(teachers.map((t) => [t.id, t]));
  const currentUserId = store?.currentUser?.id || '';

  return `
    <details class="card collapsible-card course-todos-card" style="margin-bottom:1rem;" ${openCount > 0 ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">✅ Forløbets huskeliste (${todos.length})</span>
          ${
            todos.length > 0
              ? `<span class="badge ${openCount > 0 ? 'badge-warn' : 'badge-ok'}">${openCount > 0 ? `${openCount} åbne` : '✓ Alt klaret'}</span>`
              : '<span class="small muted">Praktiske opgaver på forløbet med dato, aktivitet og ansvarlig (fx madpakker, bus, udstyr)</span>'
          }
        </div>
        <span class="summary-chevron" aria-hidden="true">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg>
        </span>
      </summary>
      <div class="collapsible-body">
        ${
          todos.length > 0
            ? `<div class="rev-list" style="margin-bottom:.65rem;">
                ${todos
                  .map((td) => {
                    const ownerObj = td.owner ? tMap.get(td.owner) : null;
                    const ownerLabel = ownerObj ? ownerObj.initials || ownerObj.name : td.owner || '';
                    return `
                  <div class="rev-row" style="padding:.38rem .55rem;display:flex;align-items:center;gap:.5rem;">
                    <input type="checkbox" class="swtodo-chk" data-tid="${escapeHtml(td.id)}" ${td.done ? 'checked' : ''} style="margin:0;cursor:pointer;width:auto;" />
                    ${td.date ? `<span class="badge badge-neutral">${escapeHtml(formatDanishDate(td.date))}</span>` : ''}
                    <input type="text" class="tp-inline-title swtodo-title-inp" data-tid="${escapeHtml(td.id)}" value="${escapeHtml(td.title || '')}" style="flex:1;${td.done ? 'text-decoration:line-through;opacity:.65;' : ''}" />
                    ${ownerLabel ? `<span class="badge badge-neutral" title="Ansvarlig">${escapeHtml(ownerLabel)}</span>` : ''}
                    <button type="button" class="btn-icon-subtle swtodo-del-btn" data-tid="${escapeHtml(td.id)}" title="Fjern punkt">×</button>
                  </div>`;
                  })
                  .join('')}
              </div>`
            : ''
        }
        <form id="sw-todo-add-form" class="inline-form" style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;">
          <input type="date" name="date" style="width:auto;min-width:138px;font-size:.84rem;padding:.38rem .5rem;" />
          <input type="text" name="title" placeholder="Ny opgave på forløbet (fx Bestil madpakker, Book bus, Tjek veste)..." required style="flex:1;min-width:200px;font-size:.84rem;padding:.38rem .6rem;" />
          <select name="owner" style="width:auto;min-width:160px;font-size:.84rem;padding:.38rem .55rem;">
            <option value="">👤 Ingen ansvarlig</option>
            ${teachers
              .map(
                (t) =>
                  `<option value="${escapeHtml(t.id)}" ${t.id === currentUserId ? 'selected' : ''}>👤 ${escapeHtml(t.name)}${t.initials ? ` (${escapeHtml(t.initials)})` : ''}</option>`
              )
              .join('')}
          </select>
          <button type="submit" class="btn btn-sm btn-primary">+ Tilføj</button>
        </form>
      </div>
    </details>
  `;
}

/**
 * @param {HTMLElement} host
 * @param {any} store
 * @param {any} sw
 * @param {() => void} onRerender
 */
export function bindSpecialWeekTodosWidget(host, store, sw, onRerender) {
  if (!host || !sw) return;
  const getTodos = () => (Array.isArray(sw.todos) ? [...sw.todos] : []);

  host.querySelector('#sw-todo-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = /** @type {HTMLFormElement} */ (e.currentTarget);
    const titleInp = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="title"]'));
    const dateInp = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="date"]'));
    const ownerSel = /** @type {HTMLSelectElement | null} */ (form.querySelector('select[name="owner"]'));
    const title = String(titleInp?.value || '').trim();
    if (!title) return;
    const next = [
      ...getTodos(),
      {
        id: `swtd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        date: String(dateInp?.value || '').trim(),
        owner: String(ownerSel?.value || store.currentUser?.id || '').trim(),
        done: false
      }
    ];
    await store.updateSpecialWeek(sw.id, { todos: next });
    showToast('✅ Tilføjet til forløbets huskeliste');
    onRerender();
  });

  host.querySelectorAll('.swtodo-chk').forEach((chk) => {
    chk.addEventListener('change', async () => {
      const tid = /** @type {HTMLElement} */ (chk).dataset.tid;
      const next = getTodos().map((t) => (t.id === tid ? { ...t, done: !t.done } : t));
      await store.updateSpecialWeek(sw.id, { todos: next });
      onRerender();
    });
  });

  host.querySelectorAll('.swtodo-title-inp').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const el = /** @type {HTMLInputElement} */ (inp);
      const tid = el.dataset.tid;
      const val = el.value.trim();
      if (!val) return;
      const next = getTodos().map((t) => (t.id === tid ? { ...t, title: val } : t));
      await store.updateSpecialWeek(sw.id, { todos: next });
    });
  });

  host.querySelectorAll('.swtodo-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tid = /** @type {HTMLElement} */ (btn).dataset.tid;
      const next = getTodos().filter((t) => t.id !== tid);
      await store.updateSpecialWeek(sw.id, { todos: next });
      showToast('🗑️ Punkt fjernet fra huskelisten');
      onRerender();
    });
  });
}

/**
 * @param {any} sem
 * @param {string} userId
 */
export function collectOpenSpecialWeekTodos(sem, userId) {
  const items = [];
  for (const sw of sem?.specialWeeks || []) {
    const isMySw =
      !Array.isArray(sw.leaders) || sw.leaders.length === 0 || (userId && sw.leaders.includes(userId));
    for (const td of sw.todos || []) {
      if (td.done) continue;
      if (td.owner ? td.owner === userId : isMySw) items.push({ sw, todo: td });
    }
  }
  return items.sort((a, b) => (a.todo.date || '9999').localeCompare(b.todo.date || '9999'));
}

/**
 * @param {Array<{ sw: any, todo: any }>} items
 */
export function renderPulseSpecialWeekTodosHtml(items) {
  const lbl =
    'style="display:flex;flex-direction:row;align-items:center;justify-content:flex-start;text-align:left;gap:.45rem;margin:0;cursor:pointer;flex:1;font-weight:500;"';
  return items
    .map(
      ({ sw, todo }) => `
                  <div class="rev-row" style="padding:.42rem .55rem;">
                    <label ${lbl}>
                      <input type="checkbox" class="pulse-sw-todo-chk" data-swid="${escapeHtml(sw.id)}" data-tid="${escapeHtml(todo.id)}" style="margin:0;width:auto;" />
                      ${todo.date ? `<span class="badge badge-neutral">${escapeHtml(formatDanishDate(todo.date))}</span>` : `<span class="badge badge-info">U${sw.week}</span>`}
                      <span><strong>${escapeHtml(sw.title)}:</strong> ${escapeHtml(todo.title)}</span>
                    </label>
                  </div>`
    )
    .join('');
}

/**
 * @param {HTMLElement} container
 * @param {any} sem
 * @param {any} store
 */
export function bindPulseSpecialWeekTodoCheckboxes(container, sem, store) {
  container.querySelectorAll('.pulse-sw-todo-chk').forEach((chk) => {
    chk.addEventListener('change', async () => {
      const cEl = /** @type {HTMLElement} */ (chk);
      const sw = (sem?.specialWeeks || []).find((s) => s.id === cEl.dataset.swid);
      if (!sw) return;
      const next = (sw.todos || []).map((t) => (t.id === cEl.dataset.tid ? { ...t, done: !t.done } : t));
      await store.updateSpecialWeek(sw.id, { todos: next });
    });
  });
}
