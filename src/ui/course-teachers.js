import { FAGGRUPPER } from '../domain/faggrupper.js';
import { calculateTeacherHoursBreakdown, resolveSemesterTeacherEmployment } from '../domain/ubak-engine.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, showToast } from './utils.js';
import { preserveViewportDuring } from './viewport-anchor.js';

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

let courseTeacherSearchQuery = '';
let showUnassignedTeachers = false;

/**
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
 * @param {{ hours: number, courses: Array<any>, specialWeeks?: Array<any> }} pt
 * @param {string} rawQuery
 * @returns {boolean}
 */
function courseTeacherMatchesSearch(t, pt, rawQuery) {
  const q = String(rawQuery || '')
    .trim()
    .toLowerCase();
  if (!q) return true;
  const hay = [
    t.name || '',
    t.initials || '',
    t.id || '',
    ...(pt.courses || []).map((c) => `${c.title || ''} ${c.periodId || ''}`),
    ...(pt.specialWeeks || []).map((sw) => `${sw.title || ''} U${sw.week || ''}`)
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/**
 * @param {Array<any>} rows
 * @param {any} sem
 * @param {any} tb
 * @param {boolean} isAdmin
 * @returns {string}
 */
function renderCourseTeacherRowsHtml(rows, sem, tb, isAdmin) {
  if (rows.length === 0) {
    return `
      <tr>
        <td colspan="4" class="muted" style="text-align:center;padding:1.1rem;">
          Ingen undervisere på ${escapeHtml(sem.title)} matcher visningen.
        </td>
      </tr>
    `;
  }

  return rows
    .map((t) => {
      const pt = tb.perTeacherMap.get(t.id) || { hours: 0, courses: [], specialWeeks: [] };
      const empInfo = resolveSemesterTeacherEmployment(sem, t, t.id);
      const hasRealEmail = String(t.id || '').includes('@') && !String(t.id || '').startsWith('hist:');
      const defaultLbl = empInfo.defaultEmployment === 'timelaerer' ? 'Timelærer' : 'Fastansat';
      const swList = pt.specialWeeks || [];

      return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
              <strong>${escapeHtml(t.name)}</strong>
              <span class="chip" style="margin:0;font-size:.72rem;font-weight:700;">${escapeHtml(t.initials || '—')}</span>
              ${t.archived ? '<span class="badge badge-neutral">Tidligere</span>' : ''}
            </div>
            ${hasRealEmail ? `<div class="small muted" style="margin-top:2px;">${escapeHtml(t.id)}</div>` : ''}
          </td>
          <td>
            ${
              isAdmin
                ? `
              <div class="ct-emp-cell">
                <select class="sem-emp-select ${empInfo.overrideEmployment ? 'is-overridden' : ''}" data-tid="${escapeHtml(t.id)}" title="Vælg om underviseren følger sin generelle ansættelse eller har et særligt ansættelsesforhold kun på ${escapeHtml(sem.title)}">
                  <option value="" ${!empInfo.overrideEmployment ? 'selected' : ''}>Standard (${defaultLbl})</option>
                  <option value="fast" ${empInfo.overrideEmployment === 'fast' ? 'selected' : ''}>Fastansat (kun ${escapeHtml(sem.id)})</option>
                  <option value="timelaerer" ${empInfo.overrideEmployment === 'timelaerer' ? 'selected' : ''}>Timelærer (kun ${escapeHtml(sem.id)})</option>
                </select>
                ${
                  empInfo.isOverridden
                    ? `<span class="badge badge-info" title="Særligt ansættelsesforhold kun på ${escapeHtml(sem.title)} (standard i lærerbesætningen er ${defaultLbl})">Kun ${escapeHtml(sem.id)}</span>`
                    : ''
                }
              </div>
            `
                : `
              <span class="badge ${empInfo.employment === 'timelaerer' ? 'badge-warn' : 'badge-ok'}">
                ${empInfo.employment === 'timelaerer' ? 'Timelærer' : 'Fastansat'}${empInfo.isOverridden ? ` (${escapeHtml(sem.id)})` : ''}
              </span>
            `
            }
          </td>
          <td style="white-space:nowrap;"><strong>${Math.round(pt.hours * 10) / 10} t.</strong></td>
          <td>
            <div style="display:flex;align-items:center;gap:.3rem;flex-wrap:wrap;">
              ${pt.courses
                .map(
                  (c) =>
                    `<button type="button" class="chip chip-btn btn-jump-teacher-course" style="margin:0;" data-grp="${escapeHtml(c.group)}" data-oid="${escapeHtml(c.id)}">${escapeHtml(c.title)} (${escapeHtml(c.periodId)})</button>`
                )
                .join('')}
              ${swList
                .map(
                  (sw) =>
                    `<button type="button" class="chip chip-btn btn-jump-teacher-sw" style="margin:0;" data-swid="${escapeHtml(sw.id)}" title="Tovholder på rejse/temauge i Uge ${sw.week}">${escapeHtml(sw.icon || '✈️')} U${sw.week}: ${escapeHtml(String(sw.title || '').replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</button>`
                )
                .join('')}
              ${pt.courses.length === 0 && swList.length === 0 ? '<span class="muted small">Ingen fag på kurset</span>' : ''}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

export function renderCourseTeachers(container, store) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();
  const docs = sem.schoolDocs || {};
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const missingTeachers = activeOfferings.filter((o) => !o.teachers || o.teachers.length === 0);
  const tb = calculateTeacherHoursBreakdown(sem, store.state.teachers);

  const lawOk = tb.hourlyTeacherPct <= 25;
  const vihGoalOk = tb.fastTeacherPct >= 95;

  const knownTeachers = (store.state.teachers || []).filter(
    (t) => t && !t.mergedInto && !String(t.role || '').startsWith('calendar_')
  );
  const knownIdsLow = new Set(knownTeachers.map((t) => String(t.id).toLowerCase()));

  /** @type {Array<any>} */
  const extraTokenTeachers = [];
  for (const [keyId, pt] of tb.perTeacherMap.entries()) {
    if (!knownIdsLow.has(String(keyId).toLowerCase()) && (pt.courses?.length || pt.specialWeeks?.length)) {
      extraTokenTeachers.push({
        id: String(keyId),
        name: String(keyId),
        initials: String(keyId).slice(0, 3).toUpperCase(),
        employment: 'fast',
        archived: false
      });
    }
  }

  const candidatePool = [...knownTeachers, ...extraTokenTeachers].sort(compareTeachersByName);

  const isUsedOnCourse = (t) => {
    const pt = tb.perTeacherMap.get(t.id);
    const empInfo = resolveSemesterTeacherEmployment(sem, t, t.id);
    return Boolean(
      (pt && (pt.courses.length > 0 || (pt.specialWeeks && pt.specialWeeks.length > 0))) ||
        empInfo.overrideEmployment
    );
  };

  const usedCount = candidatePool.filter(isUsedOnCourse).length;
  const unassignedActiveCount = candidatePool.filter((t) => !t.archived && !isUsedOnCourse(t)).length;

  const getFilteredRows = () =>
    candidatePool.filter((t) => {
      const used = isUsedOnCourse(t);
      if (!used && (!showUnassignedTeachers || t.archived)) return false;
      const pt = tb.perTeacherMap.get(t.id) || { hours: 0, courses: [], specialWeeks: [] };
      return courseTeacherMatchesSearch(t, pt, courseTeacherSearchQuery);
    });

  const initialRows = getFilteredRows();

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>👥 Lærere på kurset — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">
          Oversigt over de undervisere og fag, der indgår i <strong>${escapeHtml(sem.title)}</strong>, samt lovpligtig timelærer-dokumentation (maks. 25 %).
        </p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm btn-outline" id="btn-goto-global-teachers">
          👥 Skolens lærerbesætning (stamdata &amp; adgang) →
        </button>
      </div>
    </div>

    <div class="course-page">
      <div class="kpi-grid-3">
        <div class="card kpi-card ${vihGoalOk ? 'status-ok' : ''}">
          <div class="kpi-label">Fastansatte højskolelærere</div>
          <div class="kpi-value">${tb.fastTeacherPct}%</div>
          <div class="kpi-sub">${tb.fastTeacherHours} t. af ${tb.totalCourseHours} t. · ${tb.activeFastCount} aktive fastansatte på kurset</div>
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
          <div class="kpi-sub">${missingTeachers.length === 0 ? 'Alle aktive fag på kurset har tildelt underviser' : `${missingTeachers.length} fag mangler lærerpåsætning`}</div>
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

      ${
        missingTeachers.length > 0
          ? `
        <section class="card" style="border-color:var(--color-warn-border);background:var(--color-warn-bg);">
          <strong style="font-size:.88rem;color:var(--color-warn-text);">⚠ Fag på ${escapeHtml(sem.id)} uden lærerpåsætning (${missingTeachers.length}):</strong>
          <div style="display:flex;gap:.35rem;flex-wrap:wrap;margin-top:.45rem;">
            ${missingTeachers
              .map(
                (o) =>
                  `<button type="button" class="chip chip-btn btn-jump-teacher-course" style="margin:0;background:var(--color-surface-0);" data-grp="${escapeHtml(o.group)}" data-oid="${escapeHtml(o.id)}">${escapeHtml(o.title)} (${escapeHtml(o.periodId)}) →</button>`
              )
              .join('')}
          </div>
        </section>
      `
          : ''
      }

      <section class="card table-wrap">
        <div class="section-head" style="align-items:flex-end;gap:.75rem;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0;">
              Undervisere på ${escapeHtml(sem.title)} (<span id="course-teachers-shown-count">${initialRows.length}</span> · ${usedCount} i brug på kurset)
            </h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Viser kursets undervisere og deres fag · Ansættelsen følger skolens lærerbesætning, men kan overstyres lokalt for ${escapeHtml(sem.id)}.
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
            <input
              type="search"
              id="course-teachers-search-inp"
              value="${escapeHtml(courseTeacherSearchQuery)}"
              placeholder="🔍 Søg underviser eller fag..."
              aria-label="Filtrér kursets undervisere"
              style="min-width:240px;font-size:.83rem;padding:.36rem .65rem;"
            />
            ${
              unassignedActiveCount > 0
                ? `
              <label class="checkbox-line small" style="margin:0;white-space:nowrap;cursor:pointer;">
                <input type="checkbox" id="chk-show-unassigned-teachers" ${showUnassignedTeachers ? 'checked' : ''} />
                <span>Vis også lærere uden fag på kurset (${unassignedActiveCount})</span>
              </label>
            `
                : ''
            }
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Underviser (A–Å)</th>
              <th>Ansættelse på ${escapeHtml(sem.id)}</th>
              <th>Timer i ${escapeHtml(sem.id)}</th>
              <th>Tilknyttede fag &amp; forløb i ${escapeHtml(sem.id)}</th>
            </tr>
          </thead>
          <tbody id="course-teachers-tbody">
            ${renderCourseTeacherRowsHtml(initialRows, sem, tb, isAdmin)}
          </tbody>
        </table>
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

      <section class="card">
        ${
          isAdmin
            ? createRichEditorHtml(
                'rte-doc-teachers',
                'Redegørelse om lærerne & brug af timelærere',
                'Indgår direkte i kursets samlede officielle PDF-indholdsplan',
                docs.teachersStatement
              )
            : `<h2>Redegørelse om lærerne &amp; brug af timelærere</h2><div class="print-rich">${sanitizeHtmlBasic(docs.teachersStatement)}</div>`
        }
      </section>
    </div>
  `;

  container.querySelector('#btn-goto-global-teachers')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'teachers' } }));
  });

  const bindDynamicCourseTableActions = (scopeEl) => {
    scopeEl.querySelectorAll('.btn-jump-teacher-course').forEach((el) => {
      el.addEventListener('click', () => {
        const btn = /** @type {HTMLElement} */ (el);
        const targetView = GROUP_TO_VIEW[btn.dataset.grp || ''] || 'fag';
        window.dispatchEvent(
          new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
        );
      });
    });

    scopeEl.querySelectorAll('.btn-jump-teacher-sw').forEach((el) => {
      el.addEventListener('click', () => {
        const btn = /** @type {HTMLElement} */ (el);
        const swId = btn.dataset.swid || '';
        if (!swId) return;
        selectSpecialWeekInView(swId);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special', sub: swId } }));
      });
    });

    if (!isAdmin) return;

    scopeEl.querySelectorAll('.sem-emp-select').forEach((el) => {
      el.addEventListener('change', async (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        const tid = sel.dataset.tid || '';
        const val = sel.value;
        await preserveViewportDuring(container, async () => {
          await store.setSemesterTeacherEmploymentOverride(tid, val);
        });
        showToast(
          val
            ? `✓ Ansættelse på ${sem.id} sat til ${val === 'timelaerer' ? 'Timelærer' : 'Fastansat'}`
            : `✓ Følger nu underviserens standard-ansættelse`
        );
      });
    });
  };

  bindDynamicCourseTableActions(container);

  const searchInp = /** @type {HTMLInputElement | null} */ (
    container.querySelector('#course-teachers-search-inp')
  );
  const tbodyEl = container.querySelector('#course-teachers-tbody');
  const countEl = container.querySelector('#course-teachers-shown-count');

  const refreshCourseRowsDom = () => {
    if (!tbodyEl) return;
    const rows = getFilteredRows();
    tbodyEl.innerHTML = renderCourseTeacherRowsHtml(rows, sem, tb, isAdmin);
    if (countEl) countEl.textContent = String(rows.length);
    bindDynamicCourseTableActions(tbodyEl);
  };

  searchInp?.addEventListener('input', () => {
    courseTeacherSearchQuery = searchInp.value;
    refreshCourseRowsDom();
  });

  const unassChk = /** @type {HTMLInputElement | null} */ (
    container.querySelector('#chk-show-unassigned-teachers')
  );
  unassChk?.addEventListener('change', () => {
    showUnassignedTeachers = unassChk.checked;
    refreshCourseRowsDom();
  });

  if (isAdmin) {
    bindRichEditors(container, (rteId, htmlVal) => {
      if (rteId === 'rte-doc-teachers') store.saveSchoolDocs({ teachersStatement: htmlVal });
    });
  }
}
