import { mountVisualScheduleEditor } from './visual-schedule.js';
import { escapeHtml, showToast } from './utils.js';

let subTab = 'schedule'; // 'schedule' | 'weeks' | 'checklist'

export function renderCalendarView(container, store) {
  const sem = store.getSemester();
  const teacherMap = new Map(store.state.teachers.map(t => [t.id, t]));

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Visuel Skemaeditor & Semesterforløb — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Byg grundskemaet visuelt, importér direkte fra din skema-app, styr forstyrrelser på de 25 uger og hold styr på huskelisten.</p>
      </div>
      <div class="head-actions">
        <label class="btn btn-outline" style="margin:0;cursor:pointer;flex-direction:row;">
          📥 Importér JSON fra Skema-app
          <input type="file" id="inp-import-schedule" accept=".json" style="display:none;" />
        </label>
      </div>
    </div>

    <div class="subtabs">
      <button class="subtab-btn ${subTab === 'schedule' ? 'active' : ''}" data-st="schedule">🗓️ Visuelt Grundskema</button>
      <button class="subtab-btn ${subTab === 'weeks' ? 'active' : ''}" data-st="weeks">📆 25-ugers Forløb & Forstyrrelser</button>
      <button class="subtab-btn ${subTab === 'checklist' ? 'active' : ''}" data-st="checklist">✅ Kalendertjekliste (${(sem.checklist || []).filter(c => !c.done).length} åbne)</button>
    </div>

    <div id="cal-sub-body"></div>
  `;

  container.querySelectorAll('.subtab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      subTab = btn.dataset.st;
      renderCalendarView(container, store);
    });
  });

  container.querySelector('#inp-import-schedule')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const msg = await store.importFromScheduleAppJson(json);
      showToast(msg);
    } catch {
      showToast('Kunne ikke læse JSON-filen.');
    }
  });

  const body = container.querySelector('#cal-sub-body');

  if (subTab === 'schedule') {
    body.innerHTML = `<div class="card" id="base-vsched-host"></div>`;
    mountVisualScheduleEditor(body.querySelector('#base-vsched-host'), {
      schedule: sem.baseSchedule || [],
      dayCount: 5,
      title: `Grundskema — ${sem.title}`,
      subtitle: 'Normaluge (styrer automatisk fagblokke og lektionsdatoer)',
      semesterTitle: sem.title,
      onChange: (newSchedule) => store.saveBaseSchedule(newSchedule)
    });
  } else if (subTab === 'weeks') {
    body.innerHTML = `
      <div class="card table-wrap">
        <div class="section-head">
          <div>
            <h2>Oversigt over semesterets 25 uger & forstyrrelser</h2>
            <p class="muted small">Ret overskrifter, forstyrrelser, flyttedage, timer og overnatninger direkte i tabellen — lov-dashboardet opdateres live.</p>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:52px;">Uge</th>
              <th>Overskrift & Forstyrrelser</th>
              <th style="width:85px;">Type</th>
              <th style="width:65px;">Dage</th>
              <th style="width:72px;">Timer</th>
              <th style="width:72px;">Overnat.</th>
              <th style="width:55px;">Flyt</th>
            </tr>
          </thead>
          <tbody>
            ${(sem.weeks || []).map(w => {
              const bad = w.teachingHours < 21 || w.teachingDays < 5;
              return `
                <tr class="${bad ? 'row-bad' : ''}">
                  <td><strong>${w.week}</strong></td>
                  <td>
                    <input type="text" class="wk-title full-w" data-wk="${w.week}" value="${escapeHtml(w.title)}" style="font-weight:600;margin-bottom:3px;" />
                    <input type="text" class="wk-notes full-w" data-wk="${w.week}" value="${escapeHtml(w.notes || '')}" placeholder="Evt. forstyrrelse, aflyst blok eller bemærkning..." style="font-size:.82rem;color:var(--muted);" />
                  </td>
                  <td><span class="badge ${w.kind === 'special' ? 'badge-info' : 'badge-neutral'}">${w.kind === 'special' ? 'Special' : 'Normal'}</span></td>
                  <td><input type="number" class="wk-days full-w" data-wk="${w.week}" value="${w.teachingDays}" min="1" max="7" /></td>
                  <td><input type="number" step="0.5" class="wk-hours full-w" data-wk="${w.week}" value="${w.teachingHours}" /></td>
                  <td><input type="number" class="wk-nights full-w" data-wk="${w.week}" value="${w.overnightNights}" min="0" max="16" /></td>
                  <td style="text-align:center;"><input type="checkbox" class="wk-flyt" data-wk="${w.week}" ${w.flyttedag ? 'checked' : ''} /></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    body.querySelectorAll('.wk-title').forEach(inp => inp.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { title: e.target.value })));
    body.querySelectorAll('.wk-notes').forEach(inp => inp.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { notes: e.target.value })));
    body.querySelectorAll('.wk-days').forEach(inp => inp.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { teachingDays: Number(e.target.value) })));
    body.querySelectorAll('.wk-hours').forEach(inp => inp.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { teachingHours: Number(e.target.value) })));
    body.querySelectorAll('.wk-nights').forEach(inp => inp.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { overnightNights: Number(e.target.value) })));
    body.querySelectorAll('.wk-flyt').forEach(chk => chk.addEventListener('change', e => store.updateWeek(Number(e.target.dataset.wk), { flyttedag: e.target.checked })));
  } else {
    body.innerHTML = `
      <div class="card">
        <h2>Kalendertjekliste (Ting vi skal huske i semesteret)</h2>
        <form id="add-chk-form" class="inline-form" style="margin:.75rem 0 1rem;">
          <input type="number" name="week" min="1" max="52" placeholder="Uge" required style="width:72px;" />
          <input type="text" name="category" placeholder="Kategori (fx Møder)" required style="width:150px;" />
          <input type="text" name="title" placeholder="Hvad skal huskes?" required style="flex:1;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
        </form>
        <ul class="check-list">
          ${(sem.checklist || []).filter(c => !c.archived).map(item => {
            const owner = teacherMap.get(item.owner);
            return `
              <li class="${item.done ? 'done-item' : ''}">
                <label>
                  <input type="checkbox" class="sem-chk" data-id="${escapeHtml(item.id)}" ${item.done ? 'checked' : ''} />
                  <span class="badge badge-neutral">Uge ${item.week}</span>
                  <span class="badge badge-info">${escapeHtml(item.category)}</span>
                  <span>${escapeHtml(item.title)}</span>
                  ${owner ? `<span class="small muted">(${escapeHtml(owner.initials)})</span>` : ''}
                </label>
              </li>
            `;
          }).join('')}
        </ul>
      </div>
    `;
    body.querySelectorAll('.sem-chk').forEach(chk => chk.addEventListener('change', e => store.toggleChecklistItem(e.target.dataset.id)));
    body.querySelector('#add-chk-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await store.addChecklistItem({ week: Number(fd.get('week')), category: fd.get('category').trim(), title: fd.get('title').trim(), owner: store.currentUser?.id || '' });
      showToast('Punkt tilføjet til tjeklisten');
    });
  }
}
