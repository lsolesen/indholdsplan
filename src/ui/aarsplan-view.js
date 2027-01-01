/**
 * 📜 Skolens Årsplan & Kursusuge-beregner (Lange kurser, Korte kurser & Scenarier/Forslag)
 * Hører hjemme under 🗓️ Årskalender og udregner automatisk hele kursusuger (1,00),
 * afkortede / korte kursusuger (0,65), spilddage (1–3 døgn uden tilskud), § 9 stk. 5 20-ugers-kravet
 * samt printklar officiel Årsplan til Bestyrelsen, Hjemmesiden og Slots- og Kulturstyrelsen.
 */

import { evaluateSchoolYearPlan } from '../domain/aarsplan-engine.js';
import { ANNUAL_COURSE_TYPES } from '../domain/aarsplan-types.js';
import { formatDanishDate, formatIsoDate, getIsoWeekNumber } from '../domain/calendar-engine.js';
import { sanitizePublicWebsiteUrl } from '../domain/website-compliance.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

const apUiState = {
  selectedYearId: '2026/2027',
  selectedProposalByYear: {}, // { [yearId]: proposalId | null }
  expandedCourseDetails: new Set(),
  showComparison: true
};

const FULL_MONTH_NAMES_DA = [
  'Januar',
  'Februar',
  'Marts',
  'April',
  'Maj',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'December'
];

function renderAnnualPlan12MonthCalendarHtml(activeYear, courseReports, holidayMap) {
  const startYr = Number((activeYear.startDate || '2026-08-01').slice(0, 4));
  const startMo = Number((activeYear.startDate || '2026-08-01').slice(5, 7)) - 1;
  const validCourses = (courseReports || []).filter(
    (r) => r.eval.validDates && r.course.startDate && r.course.endDate
  );

  const months = [];
  for (let i = 0; i < 12; i++) {
    const dt = new Date(Date.UTC(startYr, startMo + i, 1));
    months.push({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() });
  }

  return `
    <div class="hy-grid ap-12m-grid">
      ${months
        .map(({ year, month }) => {
          const firstDay = new Date(Date.UTC(year, month, 1));
          const lastDay = new Date(Date.UTC(year, month + 1, 0));
          const startDow = firstDay.getUTCDay() || 7;
          const cursor = new Date(firstDay);
          cursor.setUTCDate(firstDay.getUTCDate() - (startDow - 1));

          const rows = [];
          while (cursor <= lastDay || cursor.getUTCDay() !== 1) {
            const wkNum = getIsoWeekNumber(formatIsoDate(cursor));
            const rowDays = [];
            for (let i = 0; i < 7; i++) {
              const iso = formatIsoDate(cursor);
              const inMonth = cursor.getUTCMonth() === month;
              const hits = validCourses.filter((r) => iso >= r.course.startDate && iso <= r.course.endDate);
              rowDays.push({
                iso,
                day: cursor.getUTCDate(),
                inMonth,
                hol: holidayMap.get(iso) || '',
                hits
              });
              cursor.setUTCDate(cursor.getUTCDate() + 1);
            }
            rows.push({ wkNum, days: rowDays });
            if (cursor > lastDay && cursor.getUTCDay() === 1) break;
          }

          return `
          <div class="hy-month ap-cal-month">
            <div class="hy-month-title">${FULL_MONTH_NAMES_DA[month]} ${year}</div>
            <div class="hy-weekdays">
              <div>Uge</div><div>Ma</div><div>Ti</div><div>On</div><div>To</div><div>Fr</div><div>Lø</div><div>Sø</div>
            </div>
            ${rows
              .map((r) => {
                // Find kurser der er aktive på dage i DENNE måned i ugen
                const weekCourses = [];
                const seenIds = new Set();
                for (const d of r.days) {
                  if (!d.inMonth) continue;
                  for (const h of d.hits) {
                    if (!seenIds.has(h.course.id)) {
                      seenIds.add(h.course.id);
                      weekCourses.push(h);
                    }
                  }
                }
                // Vis etiketter under ugen for korte/mellemlange kurser, eller den uge et langt kursus starter/slutter!
                const notableTags = weekCourses.filter((wc) => {
                  if (wc.course.courseType !== 'long') return true;
                  return r.days.some(
                    (d) => d.inMonth && (d.iso === wc.course.startDate || d.iso === wc.course.endDate)
                  );
                });

                return `
                <div class="hy-week-row ap-wk-row">
                  <div class="hy-wk-num">${r.wkNum}</div>
                  ${r.days
                    .map((d) => {
                      const topHit = d.hits[0] || null;
                      const multiCnt = d.hits.length;
                      const bgStyle =
                        d.inMonth && topHit
                          ? `background:${topHit.eval.typeMeta.bg};color:${topHit.eval.typeMeta.fg};font-weight:700;border:1px solid ${topHit.eval.typeMeta.color}44;`
                          : '';
                      const tipParts = [];
                      if (d.hol) tipParts.push(`🎉 ${d.hol}`);
                      d.hits.forEach((h) =>
                        tipParts.push(`${h.course.title} (${fmtDec(h.eval.subsidyWeeks)}u)`)
                      );
                      const isStartOrEnd =
                        d.inMonth &&
                        d.hits.some((h) => d.iso === h.course.startDate || d.iso === h.course.endDate);

                      return `
                      <div class="hy-day ap-cal-day ${d.inMonth ? '' : 'out-month'} ${d.hol ? 'is-holiday' : ''} ${isStartOrEnd ? 'is-edge-day' : ''}"
                           ${topHit && d.inMonth ? `data-ap-focus-cid="${escapeHtml(topHit.course.id)}"` : ''}
                           style="${bgStyle}"
                           title="${escapeHtml(tipParts.length ? `${d.iso}: ${tipParts.join(' · ')}` : d.iso)}">
                        ${d.day}${multiCnt > 1 && d.inMonth ? `<sup class="ap-multi-sup">${multiCnt}</sup>` : ''}
                      </div>
                    `;
                    })
                    .join('')}
                </div>
                ${notableTags
                  .map((wc) => {
                    const isStart = r.days.some((d) => d.inMonth && d.iso === wc.course.startDate);
                    const prefix =
                      wc.course.courseType === 'long' ? (isStart ? '▶ Start: ' : '⏹ Slut: ') : '';
                    return `
                    <div class="hy-week-tag ap-course-tag" data-ap-focus-cid="${escapeHtml(wc.course.id)}" style="background:${wc.eval.typeMeta.bg};color:${wc.eval.typeMeta.fg};cursor:pointer;" title="Klik for at hoppe til kurset i listen herunder">
                      ${escapeHtml(prefix + wc.course.title)} (${fmtDec(wc.eval.subsidyWeeks)}u)
                    </div>
                  `;
                  })
                  .join('')}
              `;
              })
              .join('')}
          </div>
        `;
        })
        .join('')}
    </div>
  `;
}

export function selectAnnualPlanYear(yearId) {
  if (yearId) apUiState.selectedYearId = yearId;
}

function fmtDec(n, digits = 2) {
  return Number(n || 0)
    .toFixed(digits)
    .replace('.', ',');
}

export function renderAnnualPlanSubView(container, store, { onJumpToSheetsRange = null } = {}) {
  const years = store.getAnnualPlanYearsSorted();
  if (years.length === 0) {
    container.innerHTML = `<div class="card empty-box">Ingen årsplaner oprettet endnu.</div>`;
    return;
  }

  if (!years.some((y) => y.id === apUiState.selectedYearId)) {
    apUiState.selectedYearId = years[0].id;
  }
  const activeYear = years.find((y) => y.id === apUiState.selectedYearId) || years[0];
  const proposals = activeYear.proposals || [];
  let activePropId = apUiState.selectedProposalByYear[activeYear.id] || null;
  if (activePropId && !proposals.some((p) => p.id === activePropId)) {
    activePropId = null;
    apUiState.selectedProposalByYear[activeYear.id] = null;
  }

  const masterCal = store.getMasterCalendar();
  const report = evaluateSchoolYearPlan(activeYear, activePropId, masterCal, store.state.semesters);
  const activeProp = report.activeProposal;
  const isReadOnly = store.isCalendarOnlyUser();

  // Evaluer også Gældende + alle Forslag hvis skoleåret har forslag (til hurtig sammenligning!)
  const comparisonRows =
    proposals.length > 0
      ? [
          {
            id: '',
            label: '✓ Gældende årsplan',
            isLive: true,
            rep: evaluateSchoolYearPlan(activeYear, null, masterCal, store.state.semesters)
          },
          ...proposals.map((p) => ({
            id: p.id,
            label: `💡 ${p.name}`,
            isLive: false,
            rep: evaluateSchoolYearPlan(activeYear, p.id, masterCal, store.state.semesters)
          }))
        ]
      : [];

  container.innerHTML = `
    <div class="ap-wrap">
      <!-- 1. SKOLEÅRS-VÆLGER & HANDLINGSKNAPPER -->
      <div class="card ap-header-card">
        <div class="ap-top-row">
          <div class="ap-years-bar">
            <span class="small muted" style="font-weight:700;">Skoleår (1/8–31/7):</span>
            ${years
              .map((y) => {
                const pCnt = (y.proposals || []).length;
                return `
                <button type="button" class="prop-tab ${y.id === activeYear.id ? 'active is-live' : ''}" data-ap-year="${escapeHtml(y.id)}">
                  <span>📜 ${escapeHtml(y.id)}</span>
                  ${y.approvedDate ? `<span title="Bestyrelsesgodkendt ${escapeHtml(y.approvedDate)}">✓</span>` : ''}
                  ${pCnt > 0 ? `<span class="prop-init" title="${pCnt} forslag">💡${pCnt}</span>` : ''}
                </button>
              `;
              })
              .join('')}
            ${!isReadOnly ? `<button type="button" class="btn btn-sm btn-outline" id="btn-ap-new-year">+ Nyt skoleår</button>` : ''}
          </div>

          <div class="head-actions">
            ${
              !isReadOnly
                ? `
              <button type="button" class="btn btn-sm btn-outline" id="btn-ap-push-cal" title="Skriv kursusstart, afslutning og korte kurser direkte ind på datoerne i Årskalenderen">
                ⤵ Skyd kurser i Årskalender
              </button>
            `
                : ''
            }
            <button type="button" class="btn btn-sm btn-outline" id="btn-ap-export-csv" title="Eksportér årsplanen som CSV til Excel / Sheets">
              📤 CSV
            </button>
            <button type="button" class="btn btn-sm btn-primary" id="btn-ap-print-official" title="Udskriv officiel Årsplan til Bestyrelse, Hjemmeside og Slots- og Kulturstyrelsen">
              🖨 Officiel Årsplan (PDF)
            </button>
          </div>
        </div>

        <!-- FORSLAGS- / SCENARIE-FANER -->
        <div class="ap-proposals-row">
          <div class="proposals-tabs">
            <button type="button" class="prop-tab ${!activeProp ? 'active is-live' : ''}" data-ap-prop="">
              <span>✓ Gældende årsplan (${(activeYear.courses || []).length} kurser)</span>
            </button>
            ${proposals
              .map(
                (p) => `
              <button type="button" class="prop-tab ${activeProp && activeProp.id === p.id ? 'active is-draft' : ''}" data-ap-prop="${escapeHtml(p.id)}">
                <span>💡 ${escapeHtml(p.name)}</span>
                ${p.authorInitials ? `<span class="prop-init">${escapeHtml(p.authorInitials)}</span>` : ''}
              </button>
            `
              )
              .join('')}
            ${
              !isReadOnly
                ? `
              <button type="button" class="btn btn-sm btn-outline" id="btn-ap-new-prop" title="Opret et nyt udkast/forslag baseret på den viste årsplan, så I frit kan teste andre start-/slutdatoer">
                + Nyt forslag / scenarie
              </button>
            `
                : ''
            }
          </div>

          ${
            proposals.length > 0
              ? `
            <button type="button" class="btn-link-inline" id="btn-ap-toggle-comp">
              ${apUiState.showComparison ? 'Skjul forslags-sammenligning ▴' : `⚖️ Sammenlign forslag (${comparisonRows.length}) ▾`}
            </button>
          `
              : ''
          }
        </div>

        ${
          activeProp
            ? `
          <div class="proposal-active-banner" style="margin-top:.55rem;">
            <div class="pab-left">
              <span class="badge badge-warn">💡 Scenarie / Forslag</span>
              <input type="text" id="ap-prop-name-inp" class="prop-name-inp" value="${escapeHtml(activeProp.name)}" ${isReadOnly ? 'disabled' : ''} />
              <input type="text" id="ap-prop-notes-inp" value="${escapeHtml(activeProp.notes || '')}" placeholder="Kort note om dette forslag..." style="flex:1;min-width:190px;font-size:.81rem;padding:.24rem .5rem;" ${isReadOnly ? 'disabled' : ''} />
            </div>
            ${
              !isReadOnly
                ? `
              <div class="pab-actions">
                <button type="button" class="btn btn-sm btn-primary" id="btn-ap-activate-prop">✓ Gør til gældende årsplan</button>
                <button type="button" class="btn btn-sm btn-outline" id="btn-ap-dup-prop">📋 Duplikér</button>
                <button type="button" class="btn btn-sm btn-danger-outline" id="btn-ap-del-prop">🗑</button>
              </div>
            `
                : ''
            }
          </div>
        `
            : ''
        }
      </div>

      <!-- 2. SAMMENLIGNING AF FORSLAG (HVIS AKTIV) -->
      ${
        proposals.length > 0 && apUiState.showComparison
          ? `
        <div class="card" style="padding:.8rem 1rem;margin-bottom:.85rem;">
          <div style="font-weight:800;font-size:.86rem;margin-bottom:.45rem;color:#1e3a8a;">⚖️ Sammenligning af scenarier for ${escapeHtml(activeYear.label)}</div>
          <div class="table-wrap">
            <table style="font-size:.81rem;">
              <thead>
                <tr>
                  <th>Scenarie / Forslag</th>
                  <th>Lange kurser (Takst 3)</th>
                  <th>Spilddage</th>
                  <th>Korte/mellem (Takst 1–2)</th>
                  <th>§ 9 stk. 5 (Krav ≥ 20 u.)</th>
                  <th>Est. Årselever i alt</th>
                </tr>
              </thead>
              <tbody>
                ${comparisonRows
                  .map((cr) => {
                    const r = cr.rep;
                    const isCur = (activeProp ? activeProp.id : '') === cr.id;
                    return `
                    <tr class="${isCur ? 'ap-comp-active-row' : ''}" style="cursor:pointer;" data-jump-prop="${escapeHtml(cr.id)}">
                      <td><strong>${escapeHtml(cr.label)}</strong> ${isCur ? '<span class="badge badge-info">Vises nu</span>' : ''}</td>
                      <td><strong>${r.longWholeWeeks} hele</strong>${r.longShortWeeks ? ` + <strong>${r.longShortWeeks} afk.</strong>` : ''} (${fmtDec(r.longSubsidyWeeks)} u.)</td>
                      <td>${r.longWasteDays === 0 ? '<span class="badge badge-ok">0 døgn</span>' : `<span class="badge badge-warn">⚠ ${r.longWasteDays} døgn</span>`}</td>
                      <td>${r.shortWholeWeeks + r.medWholeWeeks} hele${r.shortUnder1WkCount ? ` + ${r.shortUnder1WkCount}×0,65` : ''} (${fmtDec(r.shortSubsidyWeeks + r.medWholeWeeks)} u.)</td>
                      <td><span class="badge ${r.meets20WeekRule ? 'badge-ok' : 'badge-bad'}">${fmtDec(r.qualifyingActivityWeeks)} uger</span></td>
                      <td><strong>${fmtDec(r.totalEstimatedYearStudents, 1)} årselever</strong></td>
                    </tr>
                  `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : ''
      }

      <!-- 3. 4 NØGLETALS-KORT (HELE & AFKORTEDE 0,65-UGER, SPILDDAGE, § 9 STK. 5 & ÅRSELEVER) -->
      <div class="kpi-grid" style="margin-bottom:.85rem;">
        <div class="kpi-card ${report.longWasteDays === 0 ? 'status-ok' : 'status-bad'}">
          <div class="kpi-label">Lange kurser (≥ 12 uger · Takst 3)</div>
          <div class="kpi-value">${fmtDec(report.longSubsidyWeeks)} uger</div>
          <div class="kpi-sub">
            <strong>${report.longWholeWeeks} hele</strong> (1,00) + <strong>${report.longShortWeeks} afkortet</strong> (0,65)
            · ${report.longWasteDays === 0 ? '<span style="color:#15803d;font-weight:700;">0 spilddage ✓</span>' : `<span style="color:#b45309;font-weight:700;">⚠ ${report.longWasteDays} spilddøgn</span>`}
          </div>
        </div>

        <div class="kpi-card status-ok">
          <div class="kpi-label">Korte & Mellemlange (Takst 1 & 2)</div>
          <div class="kpi-value">${fmtDec(report.shortSubsidyWeeks + report.medWholeWeeks)} uger</div>
          <div class="kpi-sub">
            <strong>${report.byTakst[1].coursesCount + report.byTakst[2].coursesCount} kurser:</strong>
            ${report.shortWholeWeeks + report.medWholeWeeks} hele uger${report.shortUnder1WkCount ? ` + ${report.shortUnder1WkCount} korte (0,65)` : ''}
          </div>
        </div>

        <div class="kpi-card ${report.meets20WeekRule ? 'status-ok' : 'status-bad'}">
          <div class="kpi-label">Aktivitetskrav (Højskoleloven § 9 stk. 5)</div>
          <div class="kpi-value">${report.meets20WeekRule ? `OK (${fmtDec(report.qualifyingActivityWeeks)} u.)` : `⚠ ${fmtDec(report.qualifyingActivityWeeks)} u.`}</div>
          <div class="kpi-sub">Krav: ≥ 20 uger med kurser ≥ 4 uger + min. ét ≥ 12 uger (${report.totalUniqueActivityWeeks} unikke aktive uger i alt)</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Estimerede Årselever (Plan-simulering)</div>
          <div class="kpi-value">${fmtDec(report.totalEstimatedYearStudents, 1)}</div>
          <div class="kpi-sub">
            T3: <strong>${fmtDec(report.byTakst[3].aarselever, 1)}</strong> ·
            T2: <strong>${fmtDec(report.byTakst[2].aarselever, 1)}</strong> ·
            T1: <strong>${fmtDec(report.byTakst[1].aarselever, 1)}</strong> (ugeelever / 40)
          </div>
        </div>
      </div>

      <!-- 4. KLASSISK 12-MÅNEDERS KALENDER MED UGER & KURSER (AUG → JUL) -->
      <div class="card ap-timeline-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.7rem;flex-wrap:wrap;gap:.5rem;">
          <div>
            <strong style="font-size:.95rem;">📅 Årskalender-overblik for ${escapeHtml(activeYear.label)} (${escapeHtml(formatDanishDate(activeYear.startDate))} – ${escapeHtml(formatDanishDate(activeYear.endDate))})</strong>
            <div class="small muted">Måneder og uger (Uge · Ma–Sø) ligesom halvårsoverblikket — klik på et kursus i kalenderen for at hoppe direkte ned til det.</div>
          </div>
          <div style="display:flex;gap:.65rem;font-size:.76rem;flex-wrap:wrap;">
            <span><i class="ap-leg-dot" style="background:#dbeafe;border:1px solid #1d4ed8;"></i>Langt kursus (T3)</span>
            <span><i class="ap-leg-dot" style="background:#e0f2fe;border:1px solid #0284c7;"></i>Mellemlangt (T2)</span>
            <span><i class="ap-leg-dot" style="background:#d1fae5;border:1px solid #059669;"></i>Kort kursus (T1)</span>
            <span><i class="ap-leg-dot" style="background:#f3e8ff;border:1px solid #7e22ce;"></i>Uden for lov</span>
          </div>
        </div>
        ${renderAnnualPlan12MonthCalendarHtml(activeYear, report.courseReports, new Map((masterCal.holidays || []).map((h) => [h.date, h.name])))}
      </div>

      <!-- 5. KURSUSTABEL MED LIVE TILSKUDSBEREGNING & DATO-TJEK -->
      <div class="card" style="margin-bottom:.9rem;">
        <div class="section-head" style="margin-bottom:.65rem;">
          <div>
            <h2 style="margin:0;">Kurser i ${escapeHtml(activeProp ? activeProp.name : activeYear.label)} (${report.courseReports.length})</h2>
            <p class="muted small" style="margin:.18rem 0 0;">
              Ret start- eller slutdato direkte i rækken for at se effekten på hele uger (1,00), afkortede/korte uger (0,65), spilddage og estimerede årselever.
            </p>
          </div>
          ${
            !isReadOnly
              ? `
            <div class="head-actions">
              <button type="button" class="btn btn-sm btn-outline btn-ap-add-course" data-ctype="long">+ Langt kursus (≥12u)</button>
              <button type="button" class="btn btn-sm btn-outline btn-ap-add-course" data-ctype="short_1w">+ Kort ugekursus (7d · 1,00)</button>
              <button type="button" class="btn btn-sm btn-outline btn-ap-add-course" data-ctype="short_half">+ Kort 4–6 døgns (0,65)</button>
              <button type="button" class="btn btn-sm btn-outline btn-ap-add-course" data-ctype="commercial">+ Øvrigt / Udlejning</button>
            </div>
          `
              : ''
          }
        </div>

        <div class="ap-courses-stack">
          ${
            report.courseReports.length === 0
              ? `<div class="empty-box">Ingen kurser i denne årsplan endnu.</div>`
              : report.courseReports
                  .map((r) => {
                    const c = r.course;
                    const ev = r.eval;
                    const tm = ev.typeMeta;
                    const isExp = apUiState.expandedCourseDetails.has(c.id);

                    return `
              <div class="ap-course-card ${ev.status === 'error' ? 'is-error' : ev.status === 'warn' ? 'is-warn' : ''}" data-cid="${escapeHtml(c.id)}">
                <div class="ap-cc-main">
                  <div class="ap-cc-title-col">
                    <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin-bottom:.3rem;">
                      <span class="badge" style="background:${tm.bg};color:${tm.fg};">${escapeHtml(tm.short)} · ${escapeHtml(tm.takstLabel)}</span>
                      <span class="badge ${ev.status === 'error' ? 'badge-bad' : ev.status === 'warn' ? 'badge-warn' : 'badge-ok'}">
                        ${escapeHtml(ev.slksDurationText)}
                      </span>
                      <span class="chip" style="margin:0;font-size:.73rem;">= <strong>${fmtDec(ev.subsidyWeeks)} tilskudsuger</strong> (${ev.netDays} døgn)</span>
                    </div>
                    <input type="text" class="ap-inp-title" value="${escapeHtml(c.title)}" placeholder="Kursets titel i årsplanen..." ${isReadOnly ? 'disabled' : ''} />
                  </div>

                  <div class="ap-cc-dates-col">
                    <label class="ap-mini-field">Start (${ev.startWd || '—'} · U${ev.startWeekIso || '—'})
                      <input type="date" class="ap-inp-start" value="${escapeHtml(c.startDate || '')}" ${isReadOnly ? 'disabled' : ''} />
                    </label>
                    <label class="ap-mini-field">Slut (${ev.endWd || '—'} · U${ev.endWeekIso || '—'})
                      <input type="date" class="ap-inp-end" value="${escapeHtml(c.endDate || '')}" ${isReadOnly ? 'disabled' : ''} />
                    </label>
                    <label class="ap-mini-field">Type
                      <select class="ap-inp-type" ${isReadOnly ? 'disabled' : ''}>
                        ${Object.values(ANNUAL_COURSE_TYPES)
                          .map(
                            (t) =>
                              `<option value="${t.id}" ${c.courseType === t.id ? 'selected' : ''}>${escapeHtml(t.short)}</option>`
                          )
                          .join('')}
                      </select>
                    </label>
                  </div>

                  <div class="ap-cc-nums-col">
                    <label class="ap-mini-field" title="Forventet elevtal (bruges til simulering af ugeelever og årselever)">Forv. elever
                      <input type="number" class="ap-inp-students" min="0" max="600" value="${Number(c.expectedStudents || 0)}" style="width:68px;" ${isReadOnly ? 'disabled' : ''} />
                    </label>
                    <label class="ap-mini-field" title="Elevbetaling pr. uge for kostelever (kr.)">Kost kr./u.
                      <input type="number" class="ap-inp-pboard" min="0" step="25" value="${Number(c.priceBoardWeekly || 0)}" style="width:82px;" ${isReadOnly ? 'disabled' : ''} />
                    </label>
                    <label class="ap-mini-field" title="Elevbetaling pr. uge for dagelever (kr.)">Dag kr./u.
                      <input type="number" class="ap-inp-pday" min="0" step="25" value="${Number(c.priceDayWeekly || 0)}" style="width:82px;" ${isReadOnly ? 'disabled' : ''} />
                    </label>
                    <div class="ap-mini-calc">
                      <div class="small muted">Årselever</div>
                      <strong>${fmtDec(ev.estimatedYearStudents, 1)}</strong>
                    </div>
                  </div>

                  <div class="ap-cc-actions-col">
                    <button type="button" class="btn btn-sm btn-outline btn-ap-toggle-detail" data-cid="${escapeHtml(c.id)}" title="Afbrydelser, ugeskæring, kobling til Indholdsplan & noter">
                      ⚙️${isExp ? ' ▴' : ''}
                    </button>
                    ${
                      onJumpToSheetsRange
                        ? `
                      <button type="button" class="btn btn-sm btn-outline btn-ap-see-in-cal" data-start="${escapeHtml(c.startDate)}" data-end="${escapeHtml(c.endDate)}" title="Se datoerne i Sheets-kalenderen (VIH · VIES · Kursus)">
                        🗓️
                      </button>
                    `
                        : ''
                    }
                    ${!isReadOnly ? `<button type="button" class="btn-icon-subtle btn-ap-del-course" data-cid="${escapeHtml(c.id)}" title="Fjern kursus fra årsplanen">×</button>` : ''}
                  </div>
                </div>

                <!-- Advarsler, datohints, Indholdsplan-bro & VIES/Kursus-sammenfald -->
                <div class="ap-cc-subbar">
                  ${ev.warnings.map((w) => `<div class="ap-warn-line">⚠️ ${escapeHtml(w)}</div>`).join('')}
                  ${ev.tips.map((t) => `<div class="ap-tip-line">💡 ${escapeHtml(t)}</div>`).join('')}
                  ${ev.crossesSchoolYearNote ? `<div class="ap-tip-line">📅 ${escapeHtml(ev.crossesSchoolYearNote)}</div>` : ''}
                  ${ev.breakLabel ? `<div class="small muted">⏸️ Afbrydelse fratrukket: <strong>${escapeHtml(ev.breakLabel)}</strong></div>` : ''}

                  <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;margin-top:2px;">
                    ${
                      !isReadOnly && (ev.courseType === 'short' || ev.courseType === 'medium') && !activeProp
                        ? `
                      <button type="button" class="chip chip-btn btn-ap-open-short-plan" style="margin:0;background:var(--color-ok-bg);border-color:var(--color-ok-text);color:var(--color-ok-text);" data-cid="${escapeHtml(c.id)}">
                        ☀️ Åbn Indholdsplan i Korte kurser →
                      </button>
                    `
                        : ''
                    }
                    ${
                      !isReadOnly && ev.courseType === 'long'
                        ? r.semSyncStatus === 'matched'
                          ? `
                        <span class="badge badge-ok">🔗 Matcher Indholdsplan ${escapeHtml(r.linkedSem.id)}</span>
                      `
                          : r.semSyncStatus === 'date_mismatch'
                            ? `
                        <button type="button" class="chip chip-btn btn-ap-sync-sem" style="margin:0;background:#fffbeb;border-color:#f59e0b;color:#92400e;" data-cid="${escapeHtml(c.id)}">
                          ↻ Datoer afviger fra Indholdsplan ${escapeHtml(r.linkedSem.id)} (${escapeHtml(r.linkedSem.startDate)}–${escapeHtml(r.linkedSem.endDate)}) — klik for at opdatere
                        </button>
                      `
                            : `
                        <button type="button" class="chip chip-btn btn-ap-sync-sem" style="margin:0;background:#eff6ff;border-color:#93c5fd;color:#1d4ed8;" data-cid="${escapeHtml(c.id)}">
                          🌱 + Opret Indholdsplan-skal fra disse datoer
                        </button>
                      `
                        : ''
                    }

                    ${r.campusOverlaps
                      .map(
                        (ov) => `
                      <span class="chip" style="margin:0;font-size:.71rem;background:${ov.track === 'vies' ? '#fff7ed' : '#faf5ff'};color:${ov.track === 'vies' ? '#c2410c' : '#6b21a8'};">
                        ${ov.track === 'vies' ? '🟠 VIES' : '🟣 Kursus'} (${escapeHtml(formatDanishDate(ov.date))}): ${escapeHtml(ov.label)}
                      </span>
                    `
                      )
                      .join('')}
                  </div>
                </div>

                ${
                  isExp
                    ? `
                  <div class="ap-cc-expanded">
                    <div class="form-grid-3">
                      <label>Eventuel afbrydelse — første dag
                        <input type="date" class="ap-inp-bstart" value="${escapeHtml(c.breakStart || '')}" ${isReadOnly ? 'disabled' : ''} />
                      </label>
                      <label>Eventuel afbrydelse — sidste dag
                        <input type="date" class="ap-inp-bend" value="${escapeHtml(c.breakEnd || '')}" ${isReadOnly ? 'disabled' : ''} />
                      </label>
                      <label>Årsag til afbrydelse
                        <input type="text" class="ap-inp-bnote" value="${escapeHtml(c.breakNote || '')}" placeholder="Fx Juleferie uden undervisning" ${isReadOnly ? 'disabled' : ''} />
                      </label>
                    </div>
                    <div class="form-grid-3" style="margin-top:.35rem;">
                      <label>Ugeopgørelse på langt kursus
                        <select class="ap-inp-splitmode" ${isReadOnly || c.courseType !== 'long' ? 'disabled' : ''}>
                          <option value="rolling" ${(c.weekSplitMode || 'rolling') === 'rolling' ? 'selected' : ''}>Standard 7-døgns kursusuger (maks. 1 afkortet uge)</option>
                          <option value="mon_sun" ${c.weekSplitMode === 'mon_sun' ? 'selected' : ''}>Faste kalenderuger Man–Søn (afkortet start OG/ELLER slut)</option>
                        </select>
                      </label>
                      <label>Koblet semesterkode (fx F2027, E2027)
                        <input type="text" class="ap-inp-semid" value="${escapeHtml(c.linkedSemesterId || '')}" placeholder="Fx F2027" ${isReadOnly ? 'disabled' : ''} />
                      </label>
                      <label>Intern note / bemærkning til årsplanen
                        <input type="text" class="ap-inp-notes" value="${escapeHtml(c.notes || '')}" placeholder="Bemærkning..." ${isReadOnly ? 'disabled' : ''} />
                      </label>
                    </div>
                  </div>
                `
                    : ''
                }
              </div>
            `;
                  })
                  .join('')
          }
        </div>
      </div>

      <!-- 6. SLKS AKTIVITETSOPGØRELSE & OFFICIELLE STAMDATA -->
      <div class="two-col">
        <section class="card">
          <h2 style="margin-top:0;">📊 SLKS Opgørelse: Kursusaktivitet jf. årsplan</h2>
          <p class="muted small">Opstillet direkte til Slots- og Kulturstyrelsens aktivitetsindberetning (hele kursusuger og afkortede/korte 0,65-uger på hver sin linje).</p>
          <div class="table-wrap">
            <table style="font-size:.82rem;">
              <thead>
                <tr>
                  <th>Kursuslængde / Type</th>
                  <th>Antal kurser</th>
                  <th>Forv. deltagere</th>
                  <th>Tilskudsuger pr. elev</th>
                </tr>
              </thead>
              <tbody>
                ${report.slksLengthRows
                  .map(
                    (lr) => `
                  <tr>
                    <td><strong>${lr.wholeWeeks} ${lr.wholeWeeks === 1 ? 'hel uge' : 'hele uger'}</strong></td>
                    <td>${lr.coursesCount}</td>
                    <td>${lr.participants}</td>
                    <td>${lr.wholeWeeks},00</td>
                  </tr>
                `
                  )
                  .join('')}
                <tr>
                  <td><strong>Afkortede uger på lange kurser (4–6 døgn)</strong></td>
                  <td>${report.slksShortenedOnLongCount}</td>
                  <td>${report.slksShortenedOnLongParticipants}</td>
                  <td>0,65 (65 %)</td>
                </tr>
                <tr>
                  <td><strong>Korte kurser under 1 uge (4–6 døgn)</strong></td>
                  <td>${report.slksUnder1WeekCount}</td>
                  <td>${report.slksUnder1WeekParticipants}</td>
                  <td>0,65 (65 %)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <h2 style="margin-top:0;">🏛️ Stamdata & Bestyrelsesgodkendelse (${escapeHtml(activeYear.id)})</h2>
          <form id="ap-meta-form" class="stack-form">
            <div class="form-grid" style="grid-template-columns: 1.5fr 1fr;">
              <label>Skolens vedtægtsgodkendte navn
                <input type="text" name="schoolName" value="${escapeHtml(activeYear.schoolName || 'Vejle Idrætshøjskole')}" ${isReadOnly ? 'disabled' : ''} />
              </label>
              <label>Skolekode (SLKS)
                <input type="text" name="schoolCode" value="${escapeHtml(activeYear.schoolCode || '361303')}" ${isReadOnly ? 'disabled' : ''} />
              </label>
            </div>
            <div class="form-grid-3">
              <label>Godkendt af bestyrelsen
                <input type="date" name="approvedDate" value="${escapeHtml(activeYear.approvedDate || '')}" ${isReadOnly ? 'disabled' : ''} />
              </label>
              <label>Ændringsskema nr. (0 = original)
                <input type="number" name="amendmentNumber" min="0" max="15" value="${Number(activeYear.amendmentNumber || 0)}" ${isReadOnly ? 'disabled' : ''} />
              </label>
              <label>Dato for ændring
                <input type="date" name="amendmentDate" value="${escapeHtml(activeYear.amendmentDate || '')}" ${isReadOnly ? 'disabled' : ''} />
              </label>
            </div>
            <div class="form-grid" style="grid-template-columns: 1fr 1fr;">
              <label>Forstander (underskrift)
                <input type="text" name="principalName" value="${escapeHtml(activeYear.principalName || 'Søren Steiniche')}" ${isReadOnly ? 'disabled' : ''} />
              </label>
              <label>Bestyrelsesformand (underskrift)
                <input type="text" name="boardChair" value="${escapeHtml(activeYear.boardChair || '')}" placeholder="Navn på bestyrelsesformand..." ${isReadOnly ? 'disabled' : ''} />
              </label>
            </div>
            <label>Bemærkninger på årsplanen
              <textarea name="notes" rows="2" ${isReadOnly ? 'disabled' : ''}>${escapeHtml(activeYear.notes || '')}</textarea>
            </label>
            <div style="display:flex;align-items:flex-end;gap:.5rem;flex-wrap:wrap;padding-top:.4rem;border-top:1px dashed var(--border);">
              <label style="flex:1;min-width:240px;margin:0;">
                <span class="small muted" style="font-weight:700;">🌐 Link til offentliggjort årsplan på vih.dk (Højskoleloven § 17, stk. 2)</span>
                <input type="url" name="websiteUrl" value="${escapeHtml(sanitizePublicWebsiteUrl(activeYear.websiteUrl))}" placeholder="https://vih.dk/..." ${isReadOnly ? 'disabled' : ''} />
              </label>
              ${(() => {
                const u = sanitizePublicWebsiteUrl(activeYear.websiteUrl);
                if (!u)
                  return '<span class="badge badge-warn" style="margin-bottom:4px;">Mangler link til vih.dk</span>';
                const whenStr = activeYear.websiteCheckedAt
                  ? new Date(activeYear.websiteCheckedAt).toLocaleDateString('da-DK', {
                      day: '2-digit',
                      month: '2-digit',
                      year: '2-digit'
                    })
                  : '';
                return `
                  <a class="btn btn-sm btn-outline" href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" style="margin-bottom:1px;">🌐 Åbn på vih.dk ↗</a>
                  ${activeYear.websiteCheckedAt ? `<span class="badge badge-ok" style="margin-bottom:4px;">✓ Tjekket${activeYear.websiteCheckedBy || whenStr ? ` (${escapeHtml([activeYear.websiteCheckedBy, whenStr].filter(Boolean).join(' · '))})` : ''}</span>` : ''}
                  ${!isReadOnly ? `<button type="button" class="btn btn-sm ${activeYear.websiteCheckedAt ? 'btn-outline' : 'btn-primary'}" id="btn-ap-web-confirm" style="margin-bottom:1px;">${activeYear.websiteCheckedAt ? '↺ Bekræft igen' : '✓ Bekræft opdateret'}</button>` : ''}
                `;
              })()}
            </div>
          </form>
        </section>
      </div>
    </div>
  `;

  bindAnnualPlanEvents(container, store, activeYear, activePropId, report, { onJumpToSheetsRange });
}

function bindAnnualPlanEvents(
  container,
  store,
  activeYear,
  activePropId,
  report,
  { onJumpToSheetsRange = null } = {}
) {
  const rerender = () => renderAnnualPlanSubView(container, store, { onJumpToSheetsRange });

  // Skift skoleår
  container.querySelectorAll('[data-ap-focus-cid]').forEach((el) => {
    el.addEventListener('click', () => {
      const cid = el.dataset.apFocusCid;
      const card = container.querySelector(`.ap-course-card[data-cid="${cid}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('mcal-row-flash');
        setTimeout(() => card.classList.remove('mcal-row-flash'), 1200);
      }
    });
  });

  container.querySelectorAll('[data-ap-year]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      apUiState.selectedYearId = btn.dataset.apYear;
      rerender();
    });
  });

  // Opret nyt skoleår
  container.querySelector('#btn-ap-new-year')?.addEventListener('click', async () => {
    const years = store.getAnnualPlanYearsSorted();
    const lastStartYr = Number((years[years.length - 1]?.id || '2027/2028').split('/')[0]) + 1;
    const raw = prompt('Skoleår (skriv fx 2025 eller 2025/2026):', `${lastStartYr}/${lastStartYr + 1}`);
    if (!raw) return;
    const trimmed = raw.trim();
    const m4 = /^(\d{4})(?:\s*[/-]\s*(?:\d{2}|\d{4}))?$/.exec(trimmed);
    const m2 = /^(\d{2})\s*[/-]\s*(\d{2})$/.exec(trimmed);
    const yr = m4 ? Number(m4[1]) : m2 ? 2000 + Number(m2[1]) : NaN;
    if (!yr || yr < 2015 || yr > 2045) {
      showToast('Angiv et gyldigt skoleår mellem 2015 og 2045 (fx 2025 eller 2025/2026).');
      return;
    }
    const created = await store.createAnnualPlanYear(yr);
    apUiState.selectedYearId = created.id;
    showToast(`📜 Oprettede ${created.label}!`);
  });

  // Skift mellem Gældende årsplan og Forslag
  container.querySelectorAll('[data-ap-prop], [data-jump-prop]').forEach((el) => {
    el.addEventListener('click', () => {
      const pid = (el.dataset.apProp ?? el.dataset.jumpProp) || null;
      apUiState.selectedProposalByYear[activeYear.id] = pid;
      rerender();
    });
  });

  container.querySelector('#btn-ap-toggle-comp')?.addEventListener('click', () => {
    apUiState.showComparison = !apUiState.showComparison;
    rerender();
  });

  // Opret / omdøb / duplikér / aktivér / slet forslag
  container.querySelector('#btn-ap-new-prop')?.addEventListener('click', async () => {
    const defName = `Forslag ${(activeYear.proposals?.length || 0) + 1}`;
    const name = prompt(`Navn på nyt årsplan-forslag for ${activeYear.id}:`, defName);
    if (name === null) return;
    const created = await store.createAnnualPlanProposal(activeYear.id, name, activePropId);
    if (created) {
      apUiState.selectedProposalByYear[activeYear.id] = created.id;
      showToast(`💡 Oprettede "${created.name}"`);
    }
  });

  container.querySelector('#ap-prop-name-inp')?.addEventListener('change', (e) => {
    if (activePropId && e.target.value.trim()) {
      store.updateAnnualPlanProposalMeta(activeYear.id, activePropId, { name: e.target.value.trim() }, false);
    }
  });
  container.querySelector('#ap-prop-notes-inp')?.addEventListener('change', (e) => {
    if (activePropId) {
      store.updateAnnualPlanProposalMeta(activeYear.id, activePropId, { notes: e.target.value.trim() }, true);
    }
  });

  container.querySelector('#btn-ap-dup-prop')?.addEventListener('click', async () => {
    if (!activePropId) return;
    const curName = report.activeProposal?.name || 'Forslag';
    const created = await store.createAnnualPlanProposal(activeYear.id, `${curName} (kopi)`, activePropId);
    if (created) {
      apUiState.selectedProposalByYear[activeYear.id] = created.id;
      showToast(`📋 Duplikerede til "${created.name}"`);
    }
  });

  container.querySelector('#btn-ap-activate-prop')?.addEventListener('click', async () => {
    if (!activePropId) return;
    const pName = report.activeProposal?.name || 'dette forslag';
    if (
      !confirm(
        `Vil du gøre "${pName}" til den gældende årsplan for ${activeYear.id}?\n\n(Den hidtidige årsplan gemmes automatisk som et tidligere forslag, så intet går tabt).`
      )
    )
      return;
    apUiState.selectedProposalByYear[activeYear.id] = null;
    await store.activateAnnualPlanProposal(activeYear.id, activePropId);
    showToast(`✓ "${pName}" er nu den gældende årsplan for ${activeYear.id}!`);
  });

  container.querySelector('#btn-ap-del-prop')?.addEventListener('click', async () => {
    if (!activePropId) return;
    if (!confirm(`Slet forslaget "${report.activeProposal?.name || ''}"?`)) return;
    apUiState.selectedProposalByYear[activeYear.id] = null;
    await store.deleteAnnualPlanProposal(activeYear.id, activePropId);
    showToast('Forslag slettet');
  });

  // Tilføj nyt kursus i årsplanen
  container.querySelectorAll('.btn-ap-add-course').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.ctype;
      const endYr = (activeYear.endDate || '2027-07-31').slice(0, 4);
      const startYr = (activeYear.startDate || '2026-08-01').slice(0, 4);
      let payload = { courseType: 'short' };
      if (kind === 'long') {
        payload = {
          courseType: 'long',
          title: `Langt højskolekursus (${activeYear.id})`,
          startDate: `${startYr}-08-09`,
          endDate: `${startYr}-12-19`,
          expectedStudents: 105
        };
      } else if (kind === 'short_1w') {
        payload = {
          courseType: 'short',
          title: 'Sommerkursus (1 hel uge)',
          startDate: `${endYr}-07-17`,
          endDate: `${endYr}-07-23`,
          expectedStudents: 45
        };
      } else if (kind === 'short_half') {
        payload = {
          courseType: 'short',
          title: 'Kort højskolekursus (5 døgn · 0,65 uge)',
          startDate: `${startYr}-12-28`,
          endDate: `${endYr}-01-01`,
          expectedStudents: 50,
          priceBoardWeekly: 4395,
          priceDayWeekly: 3395
        };
      } else if (kind === 'commercial') {
        payload = {
          courseType: 'commercial',
          title: 'Kursuscenter-arrangement / Udlejning',
          startDate: `${endYr}-07-31`,
          endDate: `${endYr}-07-31`,
          expectedStudents: 0,
          priceBoardWeekly: 0,
          priceDayWeekly: 0
        };
      }
      await store.addAnnualPlanCourse(activeYear.id, activePropId, payload);
      showToast('+ Kursus tilføjet til årsplanen');
    });
  });

  // Redigering på de enkelte kursusrækker
  container.querySelectorAll('.ap-course-card').forEach((card) => {
    const cid = card.dataset.cid;
    const saveField = (updates, silent = false) =>
      store.updateAnnualPlanCourse(activeYear.id, activePropId, cid, updates, silent);

    card
      .querySelector('.ap-inp-title')
      ?.addEventListener('change', (e) => saveField({ title: e.target.value.trim() }, false));
    card
      .querySelector('.ap-inp-start')
      ?.addEventListener('change', (e) => saveField({ startDate: e.target.value }, false));
    card
      .querySelector('.ap-inp-end')
      ?.addEventListener('change', (e) => saveField({ endDate: e.target.value }, false));
    card
      .querySelector('.ap-inp-type')
      ?.addEventListener('change', (e) => saveField({ courseType: e.target.value }, false));
    card
      .querySelector('.ap-inp-students')
      ?.addEventListener('change', (e) =>
        saveField({ expectedStudents: Number(e.target.value || 0) }, false)
      );
    card
      .querySelector('.ap-inp-pboard')
      ?.addEventListener('change', (e) => saveField({ priceBoardWeekly: Number(e.target.value || 0) }, true));
    card
      .querySelector('.ap-inp-pday')
      ?.addEventListener('change', (e) => saveField({ priceDayWeekly: Number(e.target.value || 0) }, true));

    card
      .querySelector('.ap-inp-bstart')
      ?.addEventListener('change', (e) => saveField({ breakStart: e.target.value }, false));
    card
      .querySelector('.ap-inp-bend')
      ?.addEventListener('change', (e) => saveField({ breakEnd: e.target.value }, false));
    card
      .querySelector('.ap-inp-bnote')
      ?.addEventListener('change', (e) => saveField({ breakNote: e.target.value.trim() }, false));
    card
      .querySelector('.ap-inp-splitmode')
      ?.addEventListener('change', (e) => saveField({ weekSplitMode: e.target.value }, false));
    card
      .querySelector('.ap-inp-semid')
      ?.addEventListener('change', (e) =>
        saveField({ linkedSemesterId: e.target.value.trim().toUpperCase() }, false)
      );
    card
      .querySelector('.ap-inp-notes')
      ?.addEventListener('change', (e) => saveField({ notes: e.target.value.trim() }, true));
  });

  container.querySelectorAll('.btn-ap-toggle-detail').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.cid;
      if (apUiState.expandedCourseDetails.has(cid)) apUiState.expandedCourseDetails.delete(cid);
      else apUiState.expandedCourseDetails.add(cid);
      rerender();
    });
  });

  container.querySelectorAll('.btn-ap-del-course').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Fjern dette kursus fra årsplanen?')) return;
      await store.deleteAnnualPlanCourse(activeYear.id, activePropId, btn.dataset.cid);
      showToast('Kursus fjernet fra årsplanen');
    });
  });

  // Se i Sheets-kalenderen
  container.querySelectorAll('.btn-ap-see-in-cal').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (typeof onJumpToSheetsRange === 'function') {
        onJumpToSheetsRange(activeYear.startDate, activeYear.endDate, btn.dataset.start);
      }
    });
  });

  // Opret eller synkronisér Indholdsplan-semester fra langt kursus
  container.querySelectorAll('.btn-ap-open-short-plan').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.syncShortCoursesWithAnnualPlan(activeYear.id);
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: {
            view: 'shortcourses',
            sub: 'courses',
            yearId: activeYear.id,
            openShortAnnualCourse: /** @type {HTMLElement} */ (btn).dataset.cid
          }
        })
      );
    });
  });

  container.querySelectorAll('.btn-ap-sync-sem').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await store.syncOrCreateSemesterFromAnnualCourse(
        activeYear.id,
        activePropId,
        btn.dataset.cid
      );
      if (!res) return;
      if (res.action === 'updated') {
        showToast(`✓ Opdaterede start- og slutdato på Indholdsplanen ${res.semId}!`);
      } else {
        showToast(`🌱 Oprettede ny Indholdsplan-skal "${res.semId}" i semester-vælgeren!`);
      }
    });
  });

  // Stamdata auto-gem
  const metaForm = container.querySelector('#ap-meta-form');
  metaForm?.addEventListener('change', () => {
    const fd = new FormData(metaForm);
    store.updateAnnualPlanMeta(
      activeYear.id,
      {
        schoolName: fdStr(fd, 'schoolName').trim() || 'Vejle Idrætshøjskole',
        schoolCode: fdStr(fd, 'schoolCode').trim() || '361303',
        approvedDate: fd.get('approvedDate') || '',
        amendmentNumber: Number(fd.get('amendmentNumber') || 0),
        amendmentDate: fd.get('amendmentDate') || '',
        principalName: fdStr(fd, 'principalName').trim(),
        boardChair: fdStr(fd, 'boardChair').trim(),
        notes: fdStr(fd, 'notes').trim(),
        websiteUrl: sanitizePublicWebsiteUrl(fdStr(fd, 'websiteUrl'))
      },
      false
    );
  });

  container.querySelector('#btn-ap-web-confirm')?.addEventListener('click', async () => {
    const u = store.currentUser;
    const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
    await store.updateAnnualPlanMeta(
      activeYear.id,
      {
        websiteCheckedAt: new Date().toISOString(),
        websiteCheckedBy: inits
      },
      false
    );
    showToast('✓ Årsplanen på vih.dk er markeret som opdateret');
  });

  // Skyd kurser i Årskalenderen
  container.querySelector('#btn-ap-push-cal')?.addEventListener('click', async () => {
    const label = activePropId
      ? `forslaget "${report.activeProposal?.name}"`
      : `årsplanen for ${activeYear.id}`;
    if (
      !confirm(
        `Vil du skrive start-/slutdatoer og korte kurser fra ${label} ind på datoerne i Årskalenderen?`
      )
    )
      return;
    const cnt = await store.syncAnnualPlanToMasterCalendar(activeYear.id, activePropId);
    showToast(`⤵ Skrev ${cnt} kalenderdage ind i Årskalenderen!`);
  });

  // CSV Eksport
  container.querySelector('#btn-ap-export-csv')?.addEventListener('click', () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      [
        'Skoleår',
        'Kategori',
        'Takst',
        'Kursustitel',
        'Startdato',
        'Slutdato',
        'Netto døgn',
        'Hele uger',
        'Afkortede/korte 0,65-uger',
        'Tilskudsuger',
        'SLKS beskrivelse',
        'Kostpris kr/uge',
        'Dagpris kr/uge',
        'Forv. elever',
        'Est. årselever'
      ]
        .map(esc)
        .join(',')
    ];
    for (const r of report.courseReports) {
      const c = r.course,
        ev = r.eval;
      lines.push(
        [
          activeYear.id,
          ev.typeMeta.label,
          ev.typeMeta.takstLabel,
          c.title,
          c.startDate,
          c.endDate,
          ev.netDays,
          ev.wholeWeeks,
          ev.shortenedWeeks,
          fmtDec(ev.subsidyWeeks),
          ev.slksDurationText,
          c.priceBoardWeekly,
          c.priceDayWeekly,
          ev.expectedStudents,
          fmtDec(ev.estimatedYearStudents, 2)
        ]
          .map(esc)
          .join(',')
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Aarsplan_VIH_${activeYear.id.replace('/', '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('📤 Eksporterede årsplan som CSV');
  });

  // Print Officiel Årsplan (Slots- og Kulturstyrelsen / Bestyrelse / Hjemmeside PDF)
  container.querySelector('#btn-ap-print-official')?.addEventListener('click', () => {
    openOfficialAnnualPlanPrintWindow(activeYear, report);
  });
}

function openOfficialAnnualPlanPrintWindow(activeYear, report) {
  const w = window.open('', '_blank', 'width=1080,height=880');
  if (!w) {
    showToast('Tillad pop-up vinduer i browseren for at udskrive årsplanen.');
    return;
  }

  const longRows = report.courseReports.filter((r) => r.eval.courseType === 'long');
  const medRows = report.courseReports.filter((r) => r.eval.courseType === 'medium');
  const shortRows = report.courseReports.filter((r) => r.eval.courseType === 'short');
  const isAmendment = Number(activeYear.amendmentNumber || 0) > 0;
  const draftBanner = report.activeProposal
    ? `<div style="background:#fef3c7;border:1px solid #f59e0b;padding:6px 10px;border-radius:6px;margin-bottom:10px;font-weight:700;color:#92400e;">UDKAST / SCENARIE: ${escapeHtml(report.activeProposal.name)}</div>`
    : '';

  const renderSectionTable = (rows, sectionTitle) => `
    <h3>${escapeHtml(sectionTitle)}</h3>
    ${
      rows.length === 0
        ? `<p class="muted">Ingen planlagte kurser i denne kategori i skoleåret ${escapeHtml(activeYear.id)}.</p>`
        : `
      <table>
        <thead>
          <tr>
            <th style="width:28%;">Kursets benævnelse / hovedemne</th>
            <th style="width:18%;">Start- og slutdato</th>
            <th style="width:22%;">Varighed (hele uger + evt. afkortet 0,65-uge)</th>
            <th style="width:16%;">Eventuelle afbrydelser (første & sidste dag)</th>
            <th style="width:16%;">Elevbetaling pr. uge (kost / dag)</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const c = r.course,
                ev = r.eval;
              return `
              <tr>
                <td><strong>${escapeHtml(c.title)}</strong></td>
                <td>Start: ${escapeHtml(c.startDate)}<br/>Slut: ${escapeHtml(c.endDate)}</td>
                <td><strong>${escapeHtml(ev.slksDurationText)}</strong><br/><span class="muted">(${ev.netDays} kursusdøgn · ${fmtDec(ev.subsidyWeeks)} uge)</span></td>
                <td>${ev.breakLabel ? escapeHtml(ev.breakLabel) : 'Ingen'}</td>
                <td>Kost: ${Number(c.priceBoardWeekly || 0).toLocaleString('da-DK')} kr.<br/>Dag: ${Number(c.priceDayWeekly || 0).toLocaleString('da-DK')} kr.</td>
              </tr>
            `;
            })
            .join('')}
        </tbody>
      </table>
    `
    }
  `;

  w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
    <title>${isAmendment ? `Ændring ${activeYear.amendmentNumber} til årsplan` : 'Årsplan'} for skoleåret ${escapeHtml(activeYear.id)} — ${escapeHtml(activeYear.schoolName)}</title>
    <style>
      @page { size: A4 portrait; margin: 13mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11.5px; line-height: 1.4; }
      .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
      .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
      .sheet { max-width: 820px; margin: 16px auto; padding: 0 12px; }
      .hdr { border-bottom: 3px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
      h1 { margin: 2px 0 0; font-size: 20px; color: #0f172a; }
      h3 { margin: 14px 0 5px; font-size: 13px; color: #1e3a8a; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
      .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 9px 12px; margin-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 11px; }
      th, td { border: 1px solid #cbd5e1; padding: 6px 7px; text-align: left; vertical-align: top; }
      th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #334155; }
      .muted { color: #64748b; font-size: 10.5px; }
      .sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 28px; padding-top: 10px; }
      .sign-line { border-top: 1px solid #334155; padding-top: 5px; margin-top: 34px; font-size: 11px; }
      @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
    </style></head><body>
    <div class="bar no-print">
      <span>Officiel Årsplan (${escapeHtml(activeYear.id)}) — klar til Bestyrelse, Hjemmeside & Slots- og Kulturstyrelsen</span>
      <button onclick="window.print()">🖨 Udskriv / Gem som PDF</button>
    </div>
    <div class="sheet">
      ${draftBanner}
      <div class="hdr">
        <div>
          <div style="font-size:10px;font-weight:800;letter-spacing:1.3px;color:#1d4ed8;">FOLKEHØJSKOLERNES ÅRSPLAN · SLOTS- OG KULTURSTYRELSEN</div>
          <h1>${isAmendment ? `Ændringer til årsplan for skoleåret ${escapeHtml(activeYear.id)}` : `Årsplan for skoleåret ${escapeHtml(activeYear.id)}`}</h1>
        </div>
        <div style="text-align:right;font-size:11px;color:#334155;">
          <strong>Skolekode: ${escapeHtml(activeYear.schoolCode || '361303')}</strong><br/>
          1. august ${(activeYear.startDate || '').slice(0, 4)} – 31. juli ${(activeYear.endDate || '').slice(0, 4)}
        </div>
      </div>

      <div class="meta-grid">
        <div><strong>Skolens vedtægtsgodkendte navn:</strong> ${escapeHtml(activeYear.schoolName || 'Vejle Idrætshøjskole')}</div>
        <div><strong>Godkendt af bestyrelsen den:</strong> ${activeYear.approvedDate ? escapeHtml(activeYear.approvedDate) : '________________'}</div>
        ${
          isAmendment
            ? `
          <div><strong>Dette skoleårs ændringsskema nummer:</strong> ${activeYear.amendmentNumber}</div>
          <div><strong>Dato for ændring:</strong> ${escapeHtml(activeYear.amendmentDate || '')}</div>
        `
            : ''
        }
        <div><strong>§ 9 stk. 5 kursusaktivitet (≥ 4 uger):</strong> ${fmtDec(report.qualifyingActivityWeeks)} aktive uger (Krav: min. 20 uger)</div>
        <div><strong>Samlede tilskudsuger (lange kurser):</strong> ${report.longWholeWeeks} hele + ${report.longShortWeeks} afkortet (${fmtDec(report.longSubsidyWeeks)} u.)</div>
      </div>

      ${renderSectionTable(longRows, '1. Lange kurser — 12 uger og derover (Takst 3)')}
      ${renderSectionTable(medRows, '2. Mellemlange kurser — 2 til 11 uger (Takst 2)')}
      ${renderSectionTable(shortRows, '3. Korte kurser — 4 døgn til under 2 uger (Takst 1)')}

      ${activeYear.notes ? `<p style="margin-top:8px;"><strong>Bemærkninger:</strong> ${escapeHtml(activeYear.notes)}</p>` : ''}

      <div class="sign-grid">
        <div>
          <div class="sign-line"><strong>Bestyrelsesformand</strong>${activeYear.boardChair ? ` — ${escapeHtml(activeYear.boardChair)}` : ''}</div>
        </div>
        <div>
          <div class="sign-line"><strong>Forstander</strong>${activeYear.principalName ? ` — ${escapeHtml(activeYear.principalName)}` : ''}</div>
        </div>
      </div>
    </div></body></html>`);
  w.document.close();
}
