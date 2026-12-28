import { evaluateLawChecklistReport } from '../domain/law-checklist.js';
import { calculateCompliance } from '../domain/ubak-engine.js';
import { renderPrintView } from './print-view.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

let complianceSubTab = 'checklist'; // 'checklist' | 'pdf'

export function setComplianceSubTab(tab) {
  complianceSubTab = tab === 'pdf' ? 'pdf' : 'checklist';
}

export function renderDashboard(container, store, _navigateToCourse) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();

  if (complianceSubTab === 'pdf') {
    container.innerHTML = `
      <div class="page-head no-print">
        <div>
          <h1>⚖️ Lovkrav, UBAK &amp; Tilsyn — ${escapeHtml(sem.title)}</h1>
          <p class="subtitle">Samlet PDF-indholdsplan med Tilsynsoverblik &amp; Lovpligtig Tjekliste forrest, efterfulgt af værdigrundlag, skemaer, uger og alle fag.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-primary" id="btn-dash-do-print">🖨 Udskriv / Gem samlet PDF</button>
        </div>
      </div>
      <div class="subtabs no-print" role="tablist" aria-label="Lovkrav og Samlet PDF">
        <button type="button" class="subtab-btn comp-mode-tab" data-cmode="checklist">⚖️ Lovkrav, UBAK &amp; Tjekliste</button>
        <button type="button" class="subtab-btn comp-mode-tab active" data-cmode="pdf">🖨 Samlet PDF-indholdsplan (${escapeHtml(sem.id)})</button>
        <button type="button" class="subtab-btn" id="btn-goto-aarsplan" style="margin-left:auto;">📜 Skolens Årsplan (Lange &amp; Korte kurser) →</button>
      </div>
      <div id="comp-pdf-host"></div>
    `;
    container.querySelectorAll('.comp-mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        complianceSubTab = /** @type {HTMLElement} */ (btn).dataset.cmode === 'pdf' ? 'pdf' : 'checklist';
        renderDashboard(container, store, _navigateToCourse);
      });
    });
    container.querySelector('#btn-goto-aarsplan')?.addEventListener('click', () => {
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: 'calendar', sub: 'aarsplan' } })
      );
    });
    container.querySelector('#btn-dash-do-print')?.addEventListener('click', () => window.print());
    renderPrintView(container.querySelector('#comp-pdf-host'), store, { hidePageHead: true });
    return;
  }

  const c = calculateCompliance(sem, store.state.teachers);
  const flyttedage = sem.flyttedage || [];
  const lawReport = evaluateLawChecklistReport(sem, c);
  const sec1 = lawReport.section1;
  const sec2 = lawReport.section2;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>⚖️ Lovkrav, UBAK &amp; Tilsyn — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Kernen i indholdsplanen over for tilsynet — tjeklisten herunder indsættes automatisk som Sektion 1 forrest i den samlede PDF-indholdsplan.</p>
      </div>
    </div>
    <div class="subtabs" role="tablist" aria-label="Lovkrav og Samlet PDF">
      <button type="button" class="subtab-btn comp-mode-tab active" data-cmode="checklist">⚖️ Lovkrav, UBAK &amp; Tjekliste</button>
      ${isAdmin ? `<button type="button" class="subtab-btn comp-mode-tab" data-cmode="pdf">🖨 Samlet PDF-indholdsplan (${escapeHtml(sem.id)})</button>` : ''}
      <button type="button" class="subtab-btn" id="btn-goto-aarsplan" style="margin-left:auto;">📜 Skolens Årsplan (Lange &amp; Korte kurser) →</button>
    </div>

    <!-- 4 hoved-KPI'er -->
    <div class="kpi-grid">
      <div class="kpi-card ${c.ubakOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Worst-Case Elev-UBAK (Krav: ≥ 50%)</div>
        <div class="kpi-value">${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</div>
        <div class="kpi-sub">Gns. hele semesteret: <strong>${c.avgUbakPct.toFixed(1).replace('.', ',')}%</strong> (${c.avgStudentUbakHours} / ${c.totalStudentHours} t.)</div>
      </div>

      <div class="kpi-card ${c.weeklyOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Ugekrav &amp; Flyttedage (${c.flyttedageCount}/4 brugt)</div>
        <div class="kpi-value">${c.failingWeeks.length === 0 ? `OK (${c.weekReports.length}/${c.weekReports.length})` : `${c.failingWeeks.length} advarsler`}</div>
        <div class="kpi-sub">Gns. pr. uge: <strong>${c.avgWeeklyHours} t.</strong> (heraf ${c.avgWeeklyUbakHours} t. UBAK)</div>
      </div>

      <div class="kpi-card ${c.overnightsOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Overnatninger ude (§ 17, stk. 1)</div>
        <div class="kpi-value">${c.totalOvernights} / ${c.maxAllowedOvernights} døgn</div>
        <div class="kpi-sub">Maks. 1/7 af ${c.totalCourseDays} dage (loft 28 døgn, maks. 16 i træk: ${c.maxConsecutiveNights})</div>
      </div>

      <div class="kpi-card ${c.hourlyTeacherOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Timelærer-andel (Krav: ≤ 25%)</div>
        <div class="kpi-value">${c.hourlyTeacherPct.toFixed(1).replace('.', ',')}%</div>
        <div class="kpi-sub">Fastansatte dækker ${(100 - c.hourlyTeacherPct).toFixed(1).replace('.', ',')}% af timerne</div>
      </div>
    </div>

    <!-- FULD FFD TJEKLISTE (alle 15 punkter — vises også forrest i Samlet PDF) -->
    <section class="card" style="margin-bottom:1.15rem;">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">✅ Lovpligtig Tjekliste (FFD Vejledning om Indholdsplaner)</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            <strong>${lawReport.okCount} af ${lawReport.totalCount}</strong> punkter er dokumenteret opfyldt i appens data (${lawReport.checkedCount}/${lawReport.totalCount} manuelt afkrydset). Indgår automatisk som <strong>Sektion 1</strong> forrest i Samlet PDF.
          </p>
        </div>
        <span class="badge ${lawReport.missingCount === 0 ? 'badge-ok' : 'badge-warn'}">
          ${lawReport.missingCount === 0 ? '✓ Klar til tilsyn' : `⚠ ${lawReport.missingCount} mangler opmærksomhed`}
        </span>
      </div>

      <h3 style="margin-top:.75rem;">1. Udarbejdelse og godkendelse af indholdsplanerne</h3>
      <div class="law-ev-list">
        ${sec1
          .map(
            (item) => `
          <div class="law-ev-item ${item.ok ? 'ev-ok' : 'ev-warn'}">
            <div class="law-ev-top">
              <label class="law-ev-label">
                <input type="checkbox" class="law-chk" data-id="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} />
                <strong>${escapeHtml(item.label)}</strong>
              </label>
              <div class="law-ev-actions">
                <span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ Opfyldt i data' : '⚠ Mangler'}</span>
                ${item.targetView ? `<button type="button" class="link-btn law-jump" data-view="${escapeHtml(item.targetView)}">Se her →</button>` : ''}
              </div>
            </div>
            <div class="law-ev-auto">${escapeHtml(item.evidenceText)}</div>
            <input type="text" class="law-note-inp" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.note || '')}" placeholder="Tilføj evt. egen begrundelse / protokol-reference (medtages i Samlet PDF)..." />
          </div>
        `
          )
          .join('')}
      </div>

      <h3 style="margin-top:1.15rem;">2. Indhold i indholdsplanerne</h3>
      <div class="law-ev-list">
        ${sec2
          .map(
            (item) => `
          <div class="law-ev-item ${item.ok ? 'ev-ok' : 'ev-warn'}">
            <div class="law-ev-top">
              <label class="law-ev-label">
                <input type="checkbox" class="law-chk" data-id="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} />
                <strong>${escapeHtml(item.label)}</strong>
              </label>
              <div class="law-ev-actions">
                <span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ Opfyldt i data' : '⚠ Tjek'}</span>
                ${item.targetView ? `<button type="button" class="link-btn law-jump" data-view="${escapeHtml(item.targetView)}">Se her →</button>` : ''}
              </div>
            </div>
            <div class="law-ev-auto">${escapeHtml(item.evidenceText)}</div>
            <input type="text" class="law-note-inp" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.note || '')}" placeholder="Tilføj evt. egen begrundelse / bemærkning til tilsyn (medtages i Samlet PDF)..." />
          </div>
        `
          )
          .join('')}
      </div>
    </section>

    <!-- FLYTTE-DAGE STYRING (Sammenfoldelig) -->
    <details class="card collapsible-card" style="margin-bottom:1.15rem;">
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">🔁 Flyttedage (${c.flyttedageCount} / 4 brugt)</span>
          <span class="badge ${c.flyttedageOk ? 'badge-ok' : 'badge-bad'}">${c.flyttedageOk ? '✓ Inden for kvoten' : '⚠ Over 4 flyttedage!'}</span>
          ${flyttedage.map((fd) => `<span class="chip">U${fd.fromWeek} → U${fd.toWeek}</span>`).join('')}
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <p class="muted small" style="margin-top:0;">Højst <strong>4 flyttedage pr. skoleår</strong> (kurser ≥ 12 uger). Parrer én <strong>reduceret uge (4 dage / 17 t.)</strong> med én <strong>forøget uge (6 dage / 25 t.)</strong>.</p>

        ${
          flyttedage.length > 0
            ? `
          <div class="rev-list" style="margin-bottom:.75rem;">
            ${flyttedage
              .map(
                (fd) => `
              <div class="rev-row">
                <div>
                  <strong>Uge ${fd.fromWeek} (4 dage / 17 t.) → Uge ${fd.toWeek} (6 dage / 25 t.)</strong>
                  ${fd.note ? `<div class="small muted">${escapeHtml(fd.note)}</div>` : ''}
                </div>
                <button type="button" class="btn btn-sm btn-danger-outline btn-del-flyt" data-id="${escapeHtml(fd.id)}">Fjern</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : '<p class="small muted">Ingen flyttedage registreret endnu.</p>'
        }

        <form id="add-flyt-form" class="inline-form" style="padding-top:.6rem;border-top:1px solid var(--border);">
          <select name="fromWeek" required>
            <option value="">Fra uge (4d / 17t)...</option>
            ${(sem.weeks || []).map((w) => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 28))}</option>`).join('')}
          </select>
          <span>→</span>
          <select name="toWeek" required>
            <option value="">Til uge (6d / 25t)...</option>
            ${(sem.weeks || []).map((w) => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 28))}</option>`).join('')}
          </select>
          <input type="text" name="note" placeholder="Begrundelse (fx Restitutionsfredag → La Santa)" style="flex:1;min-width:200px;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Registrér flyttedag</button>
        </form>
      </div>
    </details>

    <!-- KOMPLET UGE-FOR-UGE DOKUMENTATION AF UNDERVISNINGSTIMER & UBAK -->
    <section class="card" style="margin-bottom:1.15rem;">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">📋 Uge-for-uge dokumentation: Undervisningstimer, UBAK &amp; Aktivitetsdage (Uge 1–${c.weekReports.length})</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Samlet dokumentation for at samtlige uger opfylder lovkravet om undervisningstimer (jf. § 14 &amp; § 12 stk. 4) og at hovedsigtet (UBAK ≥ 50 %) er opfyldt både i gennemsnit (<strong>${c.avgUbakPct.toFixed(1).replace('.', ',')}%</strong>) og for en worst-case elevkombination (<strong>${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</strong>).
          </p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-outline btn-sm" id="btn-print-ubak-weeks">🖨 Udskriv uge-dokumentation (A4)</button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Uge &amp; Datoer</th>
              <th>Type</th>
              <th>Forløb / Overskrift</th>
              <th>Dage (Krav)</th>
              <th>UV-timer (Krav)</th>
              <th>UBAK t.</th>
              <th>Gns. UBAK %</th>
              <th>Worst-case %</th>
              <th>Overnat.</th>
              <th>Lovgrundlag / Bemærkning</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${c.weekReports
              .map(
                (r) => `
              <tr class="${r.ok ? '' : 'row-bad'}">
                <td style="white-space:nowrap;">
                  <strong>Uge ${r.week}</strong>
                  ${r.dateSpanLabel ? `<div class="small muted">${escapeHtml(r.dateSpanLabel)}</div>` : ''}
                </td>
                <td>
                  <span class="badge ${r.kind === 'rejseuge' ? 'badge-rejse' : r.kind === 'temauge' ? 'badge-tema' : 'badge-neutral'}">
                    ${r.kind === 'rejseuge' ? '✈️ Rejse' : r.kind === 'temauge' ? '🎭 Tema' : 'Normal'}
                  </span>
                </td>
                <td>
                  <strong>${escapeHtml(r.title)}</strong>
                  ${r.notes ? `<div class="small muted">${escapeHtml(r.notes)}</div>` : ''}
                </td>
                <td><strong>${r.teachingDays}</strong> <span class="muted small">(${r.reqDays})</span></td>
                <td><strong>${r.teachingHours} t.</strong> <span class="muted small">(≥${r.reqHours})</span></td>
                <td>${r.ubakHours} t.</td>
                <td><strong style="color:${r.ubakPct >= 50 ? '#166534' : '#334155'};">${r.ubakPct}%</strong></td>
                <td><span class="badge ${r.worstUbakPct >= 50 ? 'badge-ok' : 'badge-neutral'}">${r.worstUbakPct}%</span></td>
                <td>${r.overnightNights || '—'}</td>
                <td class="small muted">${escapeHtml(r.flytLabel || 'Ordinær kursusuge (≥ 5d / 21t)')}${r.warnings.length ? `<div style="color:#b91c1c;font-weight:600;">⚠ ${escapeHtml(r.warnings.join(' · '))}</div>` : ''}</td>
                <td><span class="badge ${r.ok ? 'badge-ok' : 'badge-bad'}">${r.ok ? '✓ Opfyldt' : '⚠ Tjek'}</span></td>
              </tr>
            `
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr style="background:#f8fafc;font-weight:700;">
              <td colspan="4">Gennemsnit pr. kursusuge (${c.weekReports.length} uger)</td>
              <td>${c.avgWeeklyHours} t./uge</td>
              <td>${c.avgWeeklyUbakHours} t./uge</td>
              <td>${c.avgUbakPct}%</td>
              <td>${c.worstCaseUbakPct}%</td>
              <td colspan="3">Lovkrav: ≥ 21 t./uge &amp; ≥ 50 % UBAK over kurset</td>
            </tr>
            <tr style="background:#eff6ff;font-weight:800;">
              <td colspan="4">SAMLET DOKUMENTATION FOR HELE KURSET (${escapeHtml(sem.id)})</td>
              <td>${c.totalStudentHours} t.</td>
              <td>${c.avgStudentUbakHours} t.</td>
              <td>${c.avgUbakPct}%</td>
              <td>${c.worstCaseUbakPct}% (Worst-case)</td>
              <td>${c.totalOvernights}/${c.maxAllowedOvernights} døgn</td>
              <td colspan="2">${c.ubakOk && c.weeklyOk && c.overnightsOk ? '✅ Alle lovkrav dokumenteret' : '⚠ Mangler opmærksomhed'}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  `;

  container.querySelector('#btn-print-ubak-weeks')?.addEventListener('click', () => {
    const w = window.open('', '_blank', 'width=1050,height=840');
    if (!w) {
      showToast('Tillad pop-up vinduer i browseren for at udskrive.');
      return;
    }
    w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>Uge- &amp; UBAK-dokumentation — ${escapeHtml(sem.title)}</title>
      <style>
        @page { size: A4 portrait; margin: 11mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11.5px; }
        .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
        .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .sheet { max-width: 840px; margin: 14px auto; padding: 0 12px; }
        .hdr { border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 10px; }
        h1 { margin: 2px 0 4px; font-size: 19px; }
        .summary-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 8px 11px; margin-bottom: 12px; line-height: 1.45; }
        table { width: 100%; border-collapse: collapse; font-size: 11px; }
        th, td { border-bottom: 1px solid #cbd5e1; padding: 5px 5px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; font-size: 9.5px; text-transform: uppercase; color: #475569; }
        tfoot td { border-top: 2px solid #1e3a8a; font-weight: 700; background: #f8fafc; }
        @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
      </style></head><body>
      <div class="bar no-print"><span>Uge- &amp; UBAK-dokumentation: ${escapeHtml(sem.title)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · LOV- &amp; UBAK-DOKUMENTATION</div>
          <h1>Undervisningstimer, Aktivitetsdage &amp; UBAK pr. uge — ${escapeHtml(sem.title)}</h1>
          <div style="color:#475569;">Kursusperiode: ${escapeHtml(sem.startDate)} til ${escapeHtml(sem.endDate)} (${c.weekReports.length} uger / ${c.totalCourseDays} dage)</div>
        </div>
        <div class="summary-box">
          <strong>Samlet konklusion:</strong> Kurset har i alt <strong>${c.totalStudentHours} undervisningstimer</strong> (gennemsnit <strong>${c.avgWeeklyHours} t./uge</strong> mod lovkravet på min. 21 t./uge).
          Undervisning af bred almen karakter (UBAK) udgør i gennemsnit <strong>${c.avgUbakPct}% (${c.avgStudentUbakHours} t.)</strong> — og selv for en elev med den lavest mulige UBAK-fagkombination (worst-case) udgør UBAK <strong>${c.worstCaseUbakPct}%</strong>, hvilket dokumenterer, at mere end halvdelen af undervisningen på kurset opfylder hovedsigtet (jf. Højskolelovens § 1 &amp; § 14).
        </div>
        <table>
          <thead>
            <tr>
              <th>Uge</th><th>Datoer</th><th>Forløb</th><th>Dage</th><th>UV-timer</th><th>UBAK t.</th><th>Gns. UBAK</th><th>Worst-case</th><th>Lovgrundlag / Note</th>
            </tr>
          </thead>
          <tbody>
            ${c.weekReports
              .map(
                (r) => `
              <tr>
                <td><strong>U${r.week}</strong></td>
                <td style="white-space:nowrap;">${escapeHtml(r.dateSpanLabel)}</td>
                <td><strong>${escapeHtml(r.title)}</strong></td>
                <td>${r.teachingDays} (${r.reqDays})</td>
                <td><strong>${r.teachingHours} t.</strong> (≥${r.reqHours})</td>
                <td>${r.ubakHours} t.</td>
                <td><strong>${r.ubakPct}%</strong></td>
                <td>${r.worstUbakPct}%</td>
                <td>${escapeHtml(r.flytLabel || 'Ordinær uge')}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4">Gennemsnit pr. uge (${c.weekReports.length} uger)</td>
              <td>${c.avgWeeklyHours} t.</td>
              <td>${c.avgWeeklyUbakHours} t.</td>
              <td>${c.avgUbakPct}%</td>
              <td>${c.worstCaseUbakPct}%</td>
              <td>Flyttedage brugt: ${c.flyttedageCount}/4</td>
            </tr>
            <tr style="background:#eff6ff;">
              <td colspan="4">SAMLET FOR HELE KURSET</td>
              <td>${c.totalStudentHours} t.</td>
              <td>${c.avgStudentUbakHours} t.</td>
              <td>${c.avgUbakPct}%</td>
              <td>${c.worstCaseUbakPct}%</td>
              <td>Overnatninger ude: ${c.totalOvernights}/${c.maxAllowedOvernights} døgn</td>
            </tr>
          </tfoot>
        </table>
      </div></body></html>`);
    w.document.close();
  });

  container.querySelector('#btn-goto-aarsplan')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar', sub: 'aarsplan' } }));
  });

  container.querySelectorAll('.comp-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      complianceSubTab = /** @type {HTMLElement} */ (btn).dataset.cmode === 'pdf' ? 'pdf' : 'checklist';
      renderDashboard(container, store, _navigateToCourse);
    });
  });

  container.querySelectorAll('.law-note-inp').forEach((el) => {
    const inp = /** @type {HTMLInputElement} */ (el);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let t;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => store.updateLawChecklistNote(inp.dataset.id, inp.value), 450);
    });
    inp.addEventListener('change', () => store.updateLawChecklistNote(inp.dataset.id, inp.value));
  });

  container.querySelectorAll('.law-chk').forEach((el) => {
    const chk = /** @type {HTMLInputElement} */ (el);
    chk.addEventListener('change', () => store.toggleLawChecklist(chk.dataset.id));
  });

  container.querySelectorAll('.law-jump').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: btn.dataset.view } }));
    });
  });

  container.querySelector('#add-flyt-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const fromW = Number(fd.get('fromWeek'));
    const toW = Number(fd.get('toWeek'));
    if (fromW === toW) {
      showToast('En flyttedag skal gå mellem to forskellige kursusuger.');
      return;
    }
    await store.addFlyttedag(fromW, toW, fdStr(fd, 'note'));
    showToast(`Flyttedag registreret: Uge ${fromW} → Uge ${toW}`);
  });

  container.querySelectorAll('.btn-del-flyt').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', () => store.deleteFlyttedag(btn.dataset.id));
  });
}
