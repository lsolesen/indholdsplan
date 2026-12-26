import { FAGGRUPPER } from '../domain/faggrupper.js';
import { calculateTeacherHoursBreakdown } from '../domain/ubak-engine.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

let teacherSearchQuery = '';
let showArchivedTeachers = false;

/**
 * Sorterer undervisere alfabetisk efter navn (dansk A–Å).
 * @param {any} a
 * @param {any} b
 * @returns {number}
 */
function compareTeachersByName(a, b) {
  return (
    String(a?.name || a?.id || '').localeCompare(String(b?.name || b?.id || ''), 'da', {
      sensitivity: 'base'
    }) || String(a?.id || '').localeCompare(String(b?.id || ''), 'da')
  );
}

/**
 * @param {any} t
 * @param {{ hours: number, courses: Array<any> }} pt
 * @param {string} rawQuery
 * @returns {boolean}
 */
function teacherMatchesSearch(t, pt, rawQuery) {
  const q = String(rawQuery || '')
    .trim()
    .toLowerCase();
  if (!q) return true;
  const hay = [
    t.name || '',
    t.initials || '',
    t.id || '',
    ...(Array.isArray(t.aliases) ? t.aliases : []),
    ...(pt.courses || []).map((c) => `${c.title || ''} ${c.periodId || ''}`)
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/**
 * @param {Array<any>} rows
 * @param {any} tb
 * @param {boolean} isAdmin
 * @returns {string}
 */
function renderMainTeacherRowsHtml(rows, tb, isAdmin) {
  if (rows.length === 0) {
    return `
      <tr>
        <td colspan="${isAdmin ? 6 : 5}" class="muted" style="text-align:center;padding:1.1rem;">
          Ingen undervisere matcher søgningen.
        </td>
      </tr>
    `;
  }

  return rows
    .map((t) => {
      const pt = tb.perTeacherMap.get(t.id) || { hours: 0, courses: [] };
      const hasRealEmail = String(t.id || '').includes('@') && !String(t.id || '').startsWith('hist:');
      return `
        <tr style="${t.archived ? 'opacity:0.78;background:#f8fafc;' : ''}">
          <td>
            <div style="display:flex;align-items:center;gap:.38rem;flex-wrap:wrap;">
              <strong>${escapeHtml(t.name)}</strong>
              ${!isAdmin && t.role === 'admin' ? '<span class="badge badge-info">Redaktør</span>' : ''}
              ${t.archived ? '<span class="badge badge-neutral">Tidligere</span>' : ''}
              ${isAdmin ? `<button type="button" class="btn-link-inline btn-edit-teacher-profile" data-tid="${escapeHtml(t.id)}" data-name="${escapeHtml(t.name)}" data-inits="${escapeHtml(t.initials)}" title="Ret navn eller initialer" style="font-size:.73rem;">✏️ Navn</button>` : ''}
            </div>
            <div class="small muted" style="display:flex;align-items:center;gap:.38rem;flex-wrap:wrap;margin-top:2px;">
              <span>${hasRealEmail ? escapeHtml(t.id) : '<em style="color:var(--color-warn-text);">Ingen e-mail sat endnu</em>'}</span>
              ${
                isAdmin
                  ? `<button type="button" class="btn-link-inline btn-edit-teacher-email" data-email="${escapeHtml(t.id)}" data-name="${escapeHtml(t.name)}" title="Sæt eller ret e-mailadresse (opdaterer automatisk alle tilknyttede fag, lektioner, temauger og korte kurser)" style="font-size:.74rem;">${hasRealEmail ? '✉️ Ret e-mail' : '✉️ Sæt e-mail'}</button>`
                  : ''
              }
              ${
                isAdmin
                  ? `<button type="button" class="btn-link-inline btn-toggle-teacher-archived" data-tid="${escapeHtml(t.id)}" data-arch="${t.archived ? '1' : '0'}" style="font-size:.73rem;color:var(--color-text-muted);">· ${t.archived ? 'Genaktivér' : 'Arkivér'}</button>`
                  : ''
              }
            </div>
          </td>
          <td><strong>${escapeHtml(t.initials)}</strong></td>
          <td>
            ${
              isAdmin
                ? `
              <select class="emp-select" data-email="${escapeHtml(t.id)}">
                <option value="fast" ${t.employment === 'fast' ? 'selected' : ''}>Fastansat</option>
                <option value="timelaerer" ${t.employment === 'timelaerer' ? 'selected' : ''}>Timelærer</option>
              </select>
            `
                : `
              <span class="badge ${t.employment === 'timelaerer' ? 'badge-warn' : 'badge-ok'}">
                ${t.employment === 'timelaerer' ? 'Timelærer' : 'Fastansat'}
              </span>
            `
            }
          </td>
          ${
            isAdmin
              ? `
            <td>
              <select class="role-select" data-email="${escapeHtml(t.id)}">
                <option value="teacher" ${t.role === 'teacher' || !t.role ? 'selected' : ''}>Lærer</option>
                <option value="admin" ${t.role === 'admin' ? 'selected' : ''}>Redaktør / Admin</option>
                <option value="calendar_vies" ${t.role === 'calendar_vies' ? 'selected' : ''}>Kun Kalender (VIES)</option>
                <option value="calendar_kursus" ${t.role === 'calendar_kursus' ? 'selected' : ''}>Kun Kalender (Kursus)</option>
              </select>
            </td>
          `
              : ''
          }
          <td><strong>${Math.round(pt.hours * 10) / 10} t.</strong></td>
          <td>
            ${
              pt.courses.length
                ? pt.courses
                    .map(
                      (c) =>
                        `<button type="button" class="chip chip-btn btn-jump-teacher-course" data-grp="${escapeHtml(c.group)}" data-oid="${escapeHtml(c.id)}">${escapeHtml(c.title)} (${escapeHtml(c.periodId)})</button>`
                    )
                    .join(' ')
                : '<span class="muted">—</span>'
            }
          </td>
        </tr>
      `;
    })
    .join('');
}

export function renderTeachers(container, store) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();
  const docs = sem.schoolDocs || {};
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const missingTeachers = activeOfferings.filter((o) => !o.teachers || o.teachers.length === 0);
  const tb = calculateTeacherHoursBreakdown(sem, store.state.teachers);

  const lawOk = tb.hourlyTeacherPct <= 25;
  const vihGoalOk = tb.fastTeacherPct >= 95;

  const allNonCalendar = (store.state.teachers || [])
    .filter((t) => t && !t.mergedInto && !String(t.role || '').startsWith('calendar_'))
    .sort(compareTeachersByName);

  const activeNonCalCount = allNonCalendar.filter((t) => !t.archived).length;
  const archivedNonCalCount = allNonCalendar.filter((t) => Boolean(t.archived)).length;

  const getFilteredMainTeachers = () =>
    allNonCalendar.filter((t) => {
      if (!showArchivedTeachers && t.archived) return false;
      const pt = tb.perTeacherMap.get(t.id) || { hours: 0, courses: [] };
      return teacherMatchesSearch(t, pt, teacherSearchQuery);
    });

  const calendarTeachers = (store.state.teachers || [])
    .filter((t) => t && !t.archived && !t.mergedInto && String(t.role || '').startsWith('calendar_'))
    .sort(compareTeachersByName);

  const initialRows = getFilteredMainTeachers();

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>👥 Lærerne &amp; Timelærer-dokumentation — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">
          Lovpligtig dokumentation for at højst 25 % af undervisningstimerne varetages af timelærere — og at mindst 95 % på Vejle Idrætshøjskole læses af fastansatte højskolelærere.
        </p>
      </div>
    </div>

    <div class="course-page">
      <div class="kpi-grid-3">
        <div class="card kpi-card ${vihGoalOk ? 'status-ok' : ''}">
          <div class="kpi-label">Fastansatte højskolelærere</div>
          <div class="kpi-value">${tb.fastTeacherPct}%</div>
          <div class="kpi-sub">${tb.fastTeacherHours} t. af ${tb.totalCourseHours} t. · ${tb.activeFastCount} aktive fastansatte</div>
          <div style="margin-top:.35rem;">
            <span class="badge ${vihGoalOk ? 'badge-ok' : 'badge-warn'}">${vihGoalOk ? '✓ Opfylder VIHs ≥ 95 % målsætning' : 'Under 95 % målsætning'}</span>
          </div>
        </div>

        <div class="card kpi-card ${lawOk ? 'status-ok' : 'status-bad'}">
          <div class="kpi-label">Timelærere / Eksterne gæster</div>
          <div class="kpi-value">${tb.hourlyTeacherPct}%</div>
          <div class="kpi-sub">${tb.hourlyTeacherHours} t. på tværs af ${tb.hourlyCoursesBreakdown.length} fag · Lovloft: maks. 25 %</div>
          <div style="margin-top:.35rem;">
            <span class="badge ${lawOk ? 'badge-ok' : 'badge-bad'}">${lawOk ? `✓ Overholdt (${Math.round((25 - tb.hourlyTeacherPct) * 10) / 10} %-point under loftet)` : '⚠ Overstiger 25 % lovloft!'}</span>
          </div>
        </div>

        <div class="card kpi-card ${missingTeachers.length === 0 ? 'status-ok' : ''}">
          <div class="kpi-label">Lærerpåsætning på fag</div>
          <div class="kpi-value">${activeOfferings.length - missingTeachers.length}/${activeOfferings.length}</div>
          <div class="kpi-sub">${missingTeachers.length === 0 ? 'Alle aktive fag har tildelt underviser' : `${missingTeachers.length} fag mangler lærerpåsætning`}</div>
          <div style="margin-top:.35rem;">
            <span class="badge ${missingTeachers.length === 0 ? 'badge-ok' : 'badge-warn'}">${missingTeachers.length === 0 ? '✓ Fuldt dokumenteret' : '⚠ Tjek manglende fag'}</span>
          </div>
        </div>
      </div>

      <div class="card" style="padding:.85rem 1.1rem;">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:.82rem;margin-bottom:.4rem;flex-wrap:wrap;gap:.4rem;">
          <span><strong>Timefordeling på ${escapeHtml(sem.title)}:</strong> Fastansatte (${tb.fastTeacherPct}%) vs. Timelærere (${tb.hourlyTeacherPct}%)</span>
          <span class="muted">Lovgrænse for timelærere: maks. 25 % (mindst 75 % fastansatte)</span>
        </div>
        <div class="staff-ratio-bar">
          <div class="srb-fast" style="width:${Math.max(0, Math.min(100, tb.fastTeacherPct))}%;" title="Fastansatte: ${tb.fastTeacherPct}% (${tb.fastTeacherHours} t.)"></div>
          <div class="srb-hourly" style="width:${Math.max(0, Math.min(100, tb.hourlyTeacherPct))}%;" title="Timelærere: ${tb.hourlyTeacherPct}% (${tb.hourlyTeacherHours} t.)"></div>
          <div class="srb-limit-line" style="left:75%;" title="Lovkrav: Mindst 75% fastansatte / Maks. 25% timelærere"></div>
        </div>
      </div>

      <section class="card">
        ${
          isAdmin
            ? createRichEditorHtml(
                'rte-doc-teachers',
                'Redegørelse om lærerne & brug af timelærere',
                'Indgår direkte i den samlede officielle PDF-indholdsplan',
                docs.teachersStatement
              )
            : `<h2>Redegørelse om lærerne &amp; brug af timelærere</h2><div class="print-rich">${sanitizeHtmlBasic(docs.teachersStatement)}</div>`
        }
      </section>

      <section class="card table-wrap">
        <div class="section-head">
          <div>
            <h2 style="margin:0;">Specifikation af timelærer-timer i ${escapeHtml(sem.id)} (${tb.hourlyCoursesBreakdown.length} fag)</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Viser samtlige fag på kurset, hvor en timelærer eller ekstern underviser indgår i lærerpåsætningen.</p>
          </div>
        </div>
        ${
          tb.hourlyCoursesBreakdown.length === 0
            ? `
          <div class="empty-box" style="padding:1rem;">✓ Der er 0 timelærere påsat fag i ${escapeHtml(sem.id)} — undervisningen varetages af fastansatte højskolelærere.</div>
        `
            : `
          <table>
            <thead>
              <tr>
                <th>Fag</th>
                <th>Faggruppe &amp; Periode</th>
                <th>Timelærer(e) på faget</th>
                <th>Fagets samlede timer</th>
                <th>Heraf timelærer-timer</th>
                <th>Andel af kursets timer</th>
              </tr>
            </thead>
            <tbody>
              ${tb.hourlyCoursesBreakdown
                .map((row) => {
                  const grp = FAGGRUPPER[row.offering.group]?.label || row.offering.group;
                  const shareOfCourse =
                    tb.totalCourseHours > 0
                      ? Math.round((row.hourlyHours / tb.totalCourseHours) * 1000) / 10
                      : 0;
                  return `
                  <tr>
                    <td>
                      <button type="button" class="btn-link-inline btn-jump-teacher-course" data-grp="${escapeHtml(row.offering.group)}" data-oid="${escapeHtml(row.offering.id)}">
                        ${escapeHtml(row.offering.title)} →
                      </button>
                    </td>
                    <td>${escapeHtml(grp)} · ${escapeHtml(row.offering.periodId)}</td>
                    <td>${row.hourlyTeachers.map((t) => `<span class="chip">${escapeHtml(t.name)} (${escapeHtml(t.initials)})</span>`).join(' ')}</td>
                    <td>${row.totalHours} t.</td>
                    <td><strong>${row.hourlyHours} t.</strong></td>
                    <td>${shareOfCourse}%</td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        `
        }
      </section>

      ${
        isAdmin
          ? `
        <section class="card">
          <h2>Tilføj ny underviser (Kun Redaktør / Admin)</h2>
          <form id="add-teacher-form" class="inline-form">
            <input type="text" name="name" placeholder="Fulde navn" required />
            <input type="text" name="initials" placeholder="Initialer (fx LO)" required style="width:110px;" />
            <input type="email" name="email" placeholder="navn@vih.dk" required />
            <select name="employment">
              <option value="fast">Fastansat højskolelærer</option>
              <option value="timelaerer">Timelærer / Ekstern</option>
            </select>
            <select name="role">
              <option value="teacher">Rolle: Lærer (VIH)</option>
              <option value="admin">Rolle: Redaktør / Admin (VIH)</option>
              <option value="calendar_vies">Rolle: Kun Årskalender (🟠 VIES)</option>
              <option value="calendar_kursus">Rolle: Kun Årskalender (🟣 Kursus)</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">+ Tilføj underviser</button>
          </form>
        </section>
      `
          : ''
      }

      <section class="card table-wrap">
        <div class="section-head" style="align-items:flex-end;gap:.75rem;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0;">
              Samlet underviseroversigt (<span id="teachers-shown-count">${initialRows.length}</span> af ${activeNonCalCount} aktive)
            </h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Sorteret alfabetisk efter navn · Rettes en e-mail her, opdateres alle fag, lektioner, temauger og korte kurser automatisk.
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
            <input
              type="search"
              id="teachers-search-inp"
              value="${escapeHtml(teacherSearchQuery)}"
              placeholder="🔍 Søg navn, initialer, e-mail eller fag..."
              aria-label="Filtrér undervisere"
              style="min-width:250px;font-size:.83rem;padding:.36rem .65rem;"
            />
            ${
              archivedNonCalCount > 0
                ? `
              <label class="checkbox-line small" style="margin:0;white-space:nowrap;cursor:pointer;">
                <input type="checkbox" id="chk-show-archived-teachers" ${showArchivedTeachers ? 'checked' : ''} />
                <span>Vis også tidligere (${archivedNonCalCount})</span>
              </label>
            `
                : ''
            }
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Navn &amp; E-mail (A–Å)</th>
              <th>Init.</th>
              <th>Ansættelse</th>
              ${isAdmin ? '<th>App-rolle</th>' : ''}
              <th>Timer i ${escapeHtml(sem.id)}</th>
              <th>Tilknyttede fag i ${escapeHtml(sem.id)}</th>
            </tr>
          </thead>
          <tbody id="teachers-main-tbody">
            ${renderMainTeacherRowsHtml(initialRows, tb, isAdmin)}
          </tbody>
        </table>
      </section>

      ${
        isAdmin
          ? `
        <section class="card table-wrap">
          <div class="section-head">
            <div>
              <h2 style="margin:0;">🗓️ Tværgående Kalender-adgang (VIES &amp; Kursuscenter)</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Brugere med kalender-rolle ser <strong>kun den fælles Årskalender</strong> i fuld bredde (uden adgang til højskolens fagplaner) og indgår ikke i timelærer-regnskabet.
              </p>
            </div>
          </div>
          <table>
            <thead><tr><th>Navn (A–Å)</th><th>Email</th><th>Kalender-rolle</th></tr></thead>
            <tbody>
              ${calendarTeachers
                .map(
                  (t) => `
                <tr>
                  <td><strong>${escapeHtml(t.name)}</strong> (${escapeHtml(t.initials)})</td>
                  <td class="muted">${escapeHtml(t.id)}</td>
                  <td>
                    <select class="role-select" data-email="${escapeHtml(t.id)}">
                      <option value="calendar_vies" ${t.role === 'calendar_vies' ? 'selected' : ''}>🟠 Kun Årskalender (VIES)</option>
                      <option value="calendar_kursus" ${t.role === 'calendar_kursus' ? 'selected' : ''}>🟣 Kun Årskalender (Kursus)</option>
                      <option value="teacher">📚 Fuld Lærer-adgang (VIH)</option>
                      <option value="admin">⚙️ Redaktør / Admin (VIH)</option>
                    </select>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </section>
      `
          : ''
      }
    </div>
  `;

  const bindDynamicMainTableActions = (scopeEl) => {
    scopeEl.querySelectorAll('.btn-jump-teacher-course').forEach((el) => {
      el.addEventListener('click', () => {
        const btn = /** @type {HTMLElement} */ (el);
        const targetView = GROUP_TO_VIEW[btn.dataset.grp || ''] || 'idraet';
        window.dispatchEvent(
          new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
        );
      });
    });

    if (!isAdmin) return;

    scopeEl.querySelectorAll('.emp-select').forEach((el) => {
      el.addEventListener('change', async (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        await store.updateTeacherEmployment(sel.dataset.email || '', sel.value);
        showToast('Ansættelsestype opdateret — timelærer-% er genberegnet');
      });
    });

    scopeEl.querySelectorAll('.role-select').forEach((el) => {
      el.addEventListener('change', async (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        await store.updateTeacherRole(sel.dataset.email || '', sel.value);
        showToast('Brugerrolle opdateret');
      });
    });

    scopeEl.querySelectorAll('.btn-edit-teacher-email').forEach((el) => {
      el.addEventListener('click', async () => {
        const btn = /** @type {HTMLElement} */ (el);
        const oldId = btn.dataset.email || '';
        const tName = btn.dataset.name || oldId;
        const prefill = oldId.includes('@') && !oldId.startsWith('hist:') ? oldId : '';
        const next = prompt(
          `Angiv e-mailadresse for ${tName}:\n\nAlle tilknytninger på fag, lektioner, temauger og korte kurser opdateres automatisk til denne e-mail.`,
          prefill
        );
        if (!next || next.trim().toLowerCase() === oldId.toLowerCase()) return;
        const cleanNext = next.trim().toLowerCase();
        try {
          const ok = await store.updateTeacherEmail(oldId, cleanNext, { allowMerge: false });
          if (ok) showToast(`✓ Opdaterede e-mail til ${cleanNext} på tværs af alle planer`);
        } catch (err) {
          const anyErr = /** @type {any} */ (err);
          if (anyErr?.code === 'EMAIL_EXISTS') {
            const wantMerge = confirm(
              `E-mailen "${cleanNext}" tilhører allerede "${anyErr.existingName}".\n\nVil du flette "${tName}" sammen med "${anyErr.existingName}" under ${cleanNext} og flytte alle tilknyttede fag og lektioner med over?`
            );
            if (wantMerge) {
              await store.updateTeacherEmail(oldId, cleanNext, { allowMerge: true });
              showToast(`✓ Flettede profiler og flyttede alle tilknytninger til ${cleanNext}`);
            }
            return;
          }
          showToast('⚠️ ' + (anyErr?.message || 'Kunne ikke opdatere e-mail'));
        }
      });
    });

    scopeEl.querySelectorAll('.btn-edit-teacher-profile').forEach((el) => {
      el.addEventListener('click', async () => {
        const btn = /** @type {HTMLElement} */ (el);
        const tid = btn.dataset.tid || '';
        const curName = btn.dataset.name || '';
        const curInits = btn.dataset.inits || '';
        const nextName = prompt('Ret underviserens fulde navn:', curName);
        if (nextName === null) return;
        const nextInits = prompt('Ret initialer (fx LO):', curInits);
        if (nextInits === null) return;
        await store.updateTeacherProfile(tid, { name: nextName, initials: nextInits });
        showToast('✓ Opdaterede navn og initialer');
      });
    });

    scopeEl.querySelectorAll('.btn-toggle-teacher-archived').forEach((el) => {
      el.addEventListener('click', async () => {
        const btn = /** @type {HTMLElement} */ (el);
        const tid = btn.dataset.tid || '';
        const nextArch = btn.dataset.arch !== '1';
        await store.setTeacherArchived(tid, nextArch);
        showToast(nextArch ? 'Underviser markeret som Tidligere' : '✓ Underviser genaktiveret');
      });
    });
  };

  bindDynamicMainTableActions(container);

  const searchInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#teachers-search-inp'));
  const tbodyEl = container.querySelector('#teachers-main-tbody');
  const countEl = container.querySelector('#teachers-shown-count');

  const refreshFilteredRowsDom = () => {
    if (!tbodyEl) return;
    const rows = getFilteredMainTeachers();
    tbodyEl.innerHTML = renderMainTeacherRowsHtml(rows, tb, isAdmin);
    if (countEl) countEl.textContent = String(rows.length);
    bindDynamicMainTableActions(tbodyEl);
  };

  searchInp?.addEventListener('input', () => {
    teacherSearchQuery = searchInp.value;
    refreshFilteredRowsDom();
  });

  const archChk = /** @type {HTMLInputElement | null} */ (
    container.querySelector('#chk-show-archived-teachers')
  );
  archChk?.addEventListener('change', () => {
    showArchivedTeachers = archChk.checked;
    refreshFilteredRowsDom();
  });

  if (!isAdmin) return;

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-doc-teachers') store.saveSchoolDocs({ teachersStatement: htmlVal });
  });

  container.querySelector('#add-teacher-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = /** @type {HTMLFormElement} */ (e.target);
    const fd = new FormData(form);
    try {
      await store.addTeacher({
        id: fdStr(fd, 'email').trim().toLowerCase(),
        name: fdStr(fd, 'name').trim(),
        initials: fdStr(fd, 'initials').trim().toUpperCase(),
        employment: fd.get('employment'),
        role: fd.get('role') || 'teacher'
      });
      showToast('✓ Underviser tilføjet');
    } catch (err) {
      const anyErr = /** @type {any} */ (err);
      showToast('⚠️ ' + (anyErr?.message || 'Kunne ikke tilføje underviser'));
    }
  });
}
