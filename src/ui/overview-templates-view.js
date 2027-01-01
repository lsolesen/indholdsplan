/**
 * Fanen Grundskemaer & Perioder under Oversigt over forløb.
 */
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { suggestScheduleAppImportName } from '../domain/schedule-app-import.js';
import { ovFlowState } from './overview-state.js';
import { escapeHtml, showToast, showUndoToast } from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

export function renderTemplatesView(body, store, sem, templates, _rerenderOverview = () => {}) {
  const activeTpl = templates.find((t) => t.id === ovFlowState.selectedTplId) || templates[0];
  const periods = sem.periods || [];
  const allGroups = Object.values(FAGGRUPPER);

  body.innerHTML = `
    <details class="card collapsible-card" style="margin-bottom:1rem;">
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">Perioder & Fagskift (${periods.length})</span>
          <div class="summary-pills">
            ${periods.map((p) => `<span class="chip"><strong>${escapeHtml(p.id)}</strong> U${p.startWeek}–${p.endWeek}</span>`).join('')}
          </div>
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:72px;">Kode</th>
                <th style="width:185px;">Periodenavn</th>
                <th style="width:78px;">Fra uge</th>
                <th style="width:78px;">Til uge</th>
                <th>Fagkategorier der skifter / følger denne periode</th>
                <th style="width:52px;"></th>
              </tr>
            </thead>
            <tbody>
              ${periods
                .map(
                  (p) => `
                <tr class="per-row" data-pid="${escapeHtml(p.id)}">
                  <td><strong>${escapeHtml(p.id)}</strong></td>
                  <td><input type="text" class="per-name full-w" value="${escapeHtml(p.name)}" /></td>
                  <td><input type="number" class="per-start full-w" min="1" max="52" value="${p.startWeek}" /></td>
                  <td><input type="number" class="per-end full-w" min="1" max="52" value="${p.endWeek}" /></td>
                  <td>
                    <div class="per-groups-wrap">
                      ${allGroups
                        .map((g) => {
                          const checked = (p.groups || []).includes(g.id);
                          return `
                          <label class="per-grp-chip ${checked ? 'is-on' : ''}">
                            <input type="checkbox" class="per-grp-chk" value="${g.id}" ${checked ? 'checked' : ''} />
                            <span class="dot" style="background:${g.color};margin-right:3px;"></span>${escapeHtml(g.label)}
                          </label>
                        `;
                        })
                        .join('')}
                    </div>
                  </td>
                  <td><button type="button" class="btn btn-sm btn-danger-outline btn-del-per" data-pid="${escapeHtml(p.id)}" title="Fjern periode">×</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <form id="add-period-form" class="inline-form" style="margin-top:.85rem;padding-top:.75rem;border-top:1px solid var(--border);">
          <input type="text" name="id" placeholder="Kode (fx K3)" required style="width:95px;" />
          <input type="text" name="name" placeholder="Navn (fx Komp./Insp. K3)" required style="min-width:190px;flex:1;" />
          <input type="number" name="startWeek" min="1" max="52" placeholder="Fra uge" required style="width:88px;" />
          <input type="number" name="endWeek" min="1" max="52" placeholder="Til uge" required style="width:88px;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Opret periode</button>
        </form>
      </div>
    </details>

    <div class="card" style="margin-bottom:1rem;">
      <div class="section-head">
        <div>
          <h2>Grundskemaer &amp; Periode-tilknytning</h2>
          <p class="muted small">Klik på et grundskema for at redigere det nedenfor, eller klik på en periode på rækken for at tilknytte skemaet til de uger. Import fra den gamle skema-app opretter altid et nyt grundskema uden at overskrive eksisterende skemaer eller uger.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btn-new-tpl">+ Opret ekstra grundskema</button>
          <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;flex-direction:row;" title="Opretter et nyt grundskema fra en Skema-JSON-fil uden at overskrive eksisterende skemaer eller uger">
            📥 Importér Skema-JSON
            <input type="file" id="inp-import-schedule" accept=".json,application/json" style="display:none;" />
          </label>
        </div>
      </div>

      <div class="tpl-stack-list">
        ${templates
          .map((t, idx) => {
            const isSelected = t.id === activeTpl.id;
            const assignedWeeks = (sem.weeks || [])
              .filter((w) => w.kind === 'normal' && (w.scheduleTemplateId || templates[0].id) === t.id)
              .map((w) => w.week)
              .sort((a, b) => a - b);
            const weekSummary =
              assignedWeeks.length === 0
                ? 'Ikke tilknyttet'
                : assignedWeeks.length === 1
                  ? `1 uge (U${assignedWeeks[0]})`
                  : `${assignedWeeks.length} uger (U${assignedWeeks[0]}–${assignedWeeks[assignedWeeks.length - 1]})`;

            const periodBtnsHtml = periods
              .map((p) => {
                const normalInRange = (sem.weeks || []).filter(
                  (w) => w.week >= p.startWeek && w.week <= p.endWeek && w.kind === 'normal'
                );
                const assignedCount = normalInRange.filter(
                  (w) => (w.scheduleTemplateId || templates[0].id) === t.id
                ).length;
                const isAllActive = normalInRange.length > 0 && assignedCount === normalInRange.length;
                const isPartial = !isAllActive && assignedCount > 0;
                const hasWeekHint = /uge\s*\d|\bU\d/i.test(p.name || '');
                const label = hasWeekHint ? p.name : `${p.name} (U${p.startWeek}–${p.endWeek})`;
                const partialTag = isPartial ? ` (${assignedCount}/${normalInRange.length})` : '';
                return `
                  <button
                    type="button"
                    class="btn btn-sm ${isAllActive ? 'btn-primary' : isPartial ? 'btn-outline tpl-per-partial' : 'btn-outline'} btn-assign-range"
                    data-tpl-id="${escapeHtml(t.id)}"
                    data-from="${p.startWeek}"
                    data-to="${p.endWeek}"
                    title="Tilknyt '${escapeHtml(t.name)}' til normale uger i ${escapeHtml(p.name)}"
                  >
                    ${isAllActive ? '✓ ' : ''}${escapeHtml(label)}${partialTag}
                  </button>
                `;
              })
              .join('');

            return `
              <div class="tpl-stack-row ${isSelected ? 'is-active' : ''}" data-tpl-id="${escapeHtml(t.id)}">
                <div class="tpl-stack-main">
                  <button type="button" class="tpl-select-btn" data-tpl-id="${escapeHtml(t.id)}" title="Åbn og redigér dette grundskema nedenfor">
                    <span class="tpl-radio-dot" aria-hidden="true">${isSelected ? '●' : '○'}</span>
                    <span class="tpl-name">${escapeHtml(t.name)}</span>
                    ${idx === 0 ? '<span class="badge badge-neutral">Standard</span>' : ''}
                    <span class="badge ${assignedWeeks.length > 0 ? 'badge-info' : 'badge-neutral'}">${escapeHtml(weekSummary)}</span>
                  </button>
                  <div class="tpl-row-actions">
                    <button type="button" class="btn btn-outline btn-sm btn-rename-tpl-row" data-tpl-id="${escapeHtml(t.id)}" title="Omdøb grundskema">✏️ Omdøb</button>
                    ${
                      templates.length > 1 && t.id !== templates[0].id
                        ? `<button type="button" class="btn btn-danger-outline btn-sm btn-delete-tpl-row" data-tpl-id="${escapeHtml(t.id)}" title="Fjern dette ekstra grundskema (kan gendannes fra Papirkurven)">🗑 Fjern</button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="tpl-stack-periods">
                  <span class="small muted">Perioder:</span>
                  <div class="tpl-period-pills">${periodBtnsHtml}</div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>

    <div class="card" id="tpl-visual-host"></div>
  `;

  body.querySelectorAll('.per-row').forEach((row) => {
    const pid = row.dataset.pid;
    const saveRow = () => {
      const name = row.querySelector('.per-name').value.trim();
      const startWeek = Number(row.querySelector('.per-start').value || 1);
      const endWeek = Number(row.querySelector('.per-end').value || startWeek);
      const groups = [...row.querySelectorAll('.per-grp-chk:checked')].map((c) => c.value);
      store.updatePeriod(pid, { name, startWeek, endWeek, groups });
    };
    row.querySelector('.per-name')?.addEventListener('change', saveRow);
    row.querySelector('.per-start')?.addEventListener('change', saveRow);
    row.querySelector('.per-end')?.addEventListener('change', saveRow);
    row.querySelectorAll('.per-grp-chk').forEach((chk) => chk.addEventListener('change', saveRow));
  });

  body.querySelectorAll('.btn-del-per').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.dataset.pid;
      if (confirm(`Fjern perioden ${pid}?`)) {
        store.deletePeriod(pid);
        showToast(`Fjernede perioden ${pid}`);
      }
    });
  });

  body.querySelector('#add-period-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addPeriod({
      id: fd.get('id'),
      name: fd.get('name'),
      startWeek: Number(fd.get('startWeek')),
      endWeek: Number(fd.get('endWeek')),
      groups: ['kompetence', 'inspiration']
    });
    showToast(`Oprettede perioden "${fd.get('name')}"`);
  });

  body.querySelectorAll('.tpl-select-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tplId = /** @type {HTMLElement} */ (btn).dataset.tplId;
      if (!tplId || tplId === ovFlowState.selectedTplId) return;
      ovFlowState.selectedTplId = tplId;
      renderTemplatesView(body, store, sem, templates);
    });
  });

  body.querySelector('#btn-new-tpl')?.addEventListener('click', async () => {
    const name = prompt('Navn på nyt grundskema (fx "Grundskema Periode 2-3"):');
    if (!name || !name.trim()) return;
    const created = await store.createScheduleTemplate(name.trim(), activeTpl.id);
    ovFlowState.selectedTplId = created.id;
    showToast(`Oprettede "${created.name}"`);
  });

  body.querySelectorAll('.btn-rename-tpl-row').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tplId = /** @type {HTMLElement} */ (btn).dataset.tplId;
      const target = templates.find((t) => t.id === tplId) || activeTpl;
      const nextName = prompt('Nyt navn på grundskemaet:', target.name);
      if (!nextName || !nextName.trim() || nextName.trim() === target.name) return;
      await store.saveScheduleTemplate(target.id, null, nextName.trim());
      showToast(`Omdøbte grundskema til "${nextName.trim()}"`);
    });
  });

  body.querySelectorAll('.btn-delete-tpl-row').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tplId = /** @type {HTMLElement} */ (btn).dataset.tplId;
      const target = templates.find((t) => t.id === tplId);
      if (!target || target.id === templates[0].id) return;
      if (
        !confirm(
          `Vil du fjerne det ekstra grundskema "${target.name}"?\n\n(Eventuelle uger på dette skema skifter tilbage til "${templates[0].name}", og skemaet kan gendannes fra Papirkurven).`
        )
      ) {
        return;
      }
      const deletedName = target.name;
      if (ovFlowState.selectedTplId === target.id) {
        ovFlowState.selectedTplId = templates[0].id;
      }
      const trash = await store.deleteScheduleTemplate(target.id);
      showUndoToast(
        `🗑 Fjernede grundskemaet "${deletedName}"`,
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  body.querySelector('#inp-import-schedule')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const file = inp.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const suggested = suggestScheduleAppImportName(
        json,
        templates.map((t) => t.name || ''),
        file.name
      );
      const chosenName = prompt(
        'Navn på det nye importerede grundskema (eksisterende grundskemaer og uger overskrives ikke):',
        suggested
      );
      if (chosenName === null) {
        inp.value = '';
        return;
      }
      const res = await store.importFromScheduleAppJson(json, {
        preferredName: chosenName.trim() || suggested,
        fileName: file.name
      });
      if (res.ok && res.activeTemplateId) {
        ovFlowState.selectedTplId = res.activeTemplateId;
      }
      showToast(res.message);
    } catch {
      showToast('Kunne ikke læse JSON-filen.');
    } finally {
      inp.value = '';
    }
  });

  body.querySelectorAll('.btn-assign-range').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetTplId = /** @type {HTMLElement} */ (btn).dataset.tplId || activeTpl.id;
      const targetTpl = templates.find((t) => t.id === targetTplId) || activeTpl;
      ovFlowState.selectedTplId = targetTpl.id;
      const from = Number(btn.dataset.from);
      const to = Number(btn.dataset.to);
      await store.assignTemplateToWeekRange(from, to, targetTpl.id);
      showToast(`"${targetTpl.name}" er nu aktivt for normaluger i uge ${from}–${to}`);
    });
  });

  mountVisualScheduleEditor(body.querySelector('#tpl-visual-host'), {
    schedule: activeTpl.schedule || [],
    mode: 'base',
    dayCount: 5,
    title: `${activeTpl.name} — ${sem.title}`,
    contextBadge: '🗓️ Grundskema-skabelon',
    allowClearSchedule: true,
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash('schedule_blocks', label, activeTpl.name, {
        scopeKind: 'template',
        tplId: activeTpl.id,
        previousSchedule: prevBlocks
      });
    },
    subtitle: 'Normaluge-grundskema (styrer auto-generering af lektionsdatoer)',
    semesterTitle: sem.title,
    onChange: (newSched) => store.saveScheduleTemplate(activeTpl.id, newSched)
  });
}
