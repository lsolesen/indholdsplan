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

export function renderTeachers(container, store) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();
  const docs = sem.schoolDocs || {};
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const missingTeachers = activeOfferings.filter((o) => !o.teachers || o.teachers.length === 0);
  const tb = calculateTeacherHoursBreakdown(sem, store.state.teachers);

  const lawOk = tb.hourlyTeacherPct <= 25;
  const vihGoalOk = tb.fastTeacherPct >= 95;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>👥 Lærerne & Timelærer-dokumentation — ${escapeHtml(sem.title)}</h1>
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
            : `<h2>Redegørelse om lærerne & brug af timelærere</h2><div class="print-rich">${sanitizeHtmlBasic(docs.teachersStatement)}</div>`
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
          <div class="empty-box" style="padding:1rem;">✓ Der er 0 timelærere påsat fag i ${escapeHtml(sem.id)} — 100 % af undervisningen varetages af fastansatte højskolelærere.</div>
        `
            : `
          <table>
            <thead>
              <tr>
                <th>Fag</th>
                <th>Faggruppe & Periode</th>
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
        <div class="section-head">
          <div>
            <h2 style="margin:0;">Samlet underviseroversigt (${store.state.teachers.filter((t) => !t.archived && !String(t.role || '').startsWith('calendar_')).length} undervisere)</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Oversigt over fastansatte højskolelærere og timelærere samt deres fag i ${escapeHtml(sem.id)}.</p>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Navn</th>
              <th>Init.</th>
              <th>Ansættelse</th>
              ${isAdmin ? '<th>App-rolle</th>' : ''}
              <th>Timer i ${escapeHtml(sem.id)}</th>
              <th>Tilknyttede fag i ${escapeHtml(sem.id)}</th>
            </tr>
          </thead>
          <tbody>
            ${store.state.teachers
              .filter((t) => !t.archived && !String(t.role || '').startsWith('calendar_'))
              .map((t) => {
                const pt = tb.perTeacherMap.get(t.id) || { hours: 0, courses: [] };
                return `
                <tr>
                  <td>
                    <strong>${escapeHtml(t.name)}</strong>
                    ${!isAdmin && t.role === 'admin' ? '<span class="badge badge-info">Redaktør</span>' : ''}
                    <div class="small muted">${escapeHtml(t.id)}</div>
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
              .join('')}
          </tbody>
        </table>
      </section>

      ${
        isAdmin
          ? `
        <section class="card table-wrap">
          <div class="section-head">
            <div>
              <h2 style="margin:0;">🗓️ Tværgående Kalender-adgang (VIES & Kursuscenter)</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Brugere med kalender-rolle ser <strong>kun den fælles Årskalender</strong> i fuld bredde (uden adgang til højskolens fagplaner) og indgår ikke i timelærer-regnskabet.
              </p>
            </div>
          </div>
          <table>
            <thead><tr><th>Navn</th><th>Email</th><th>Kalender-rolle</th></tr></thead>
            <tbody>
              ${store.state.teachers
                .filter((t) => !t.archived && String(t.role || '').startsWith('calendar_'))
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

  container.querySelectorAll('.btn-jump-teacher-course').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = GROUP_TO_VIEW[btn.dataset.grp] || 'idraet';
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
      );
    });
  });

  if (!isAdmin) return;

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-doc-teachers') store.saveSchoolDocs({ teachersStatement: htmlVal });
  });

  container.querySelector('#add-teacher-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addTeacher({
      id: fdStr(fd, 'email').trim().toLowerCase(),
      name: fdStr(fd, 'name').trim(),
      initials: fdStr(fd, 'initials').trim().toUpperCase(),
      employment: fd.get('employment'),
      role: fd.get('role') || 'teacher'
    });
    showToast('Underviser tilføjet');
  });

  container.querySelectorAll('.emp-select').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      await store.updateTeacherEmployment(e.target.dataset.email, e.target.value);
      showToast('Ansættelsestype opdateret — timelærer-% er genberegnet');
    });
  });

  container.querySelectorAll('.role-select').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      await store.updateTeacherRole(e.target.dataset.email, e.target.value);
      showToast('Brugerrolle opdateret');
    });
  });
}
