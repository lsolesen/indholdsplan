import { calculateCompliance } from '../services/ubak-engine.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * Beregner automatisk dokumentation/begrundelse for hvert punkt i FFD-tjeklisten
 * ud fra appens faktiske data, så tjeklisten ikke bare er tomme afkrydsningsfelter.
 */
function getLawEvidence(itemId, sem, c) {
  const activeOfferings = (sem.offerings || []).filter(o => !o.archived);
  const docs = sem.schoolDocs || {};
  const hasText = (html) => Boolean(html && html.replace(/<[^>]*>/g, '').trim().length > 20);
  const swList = sem.specialWeeks || [];
  const swWithSched = swList.filter(s => (s.schedule || []).length > 0).length;

  switch (itemId) {
    case 'law-1':
      return { ok: true, text: `Indholdsplan oprettet for ${sem.title} (${sem.id}) med ${activeOfferings.length} aktive fag.` };
    case 'law-2': {
      const snaps = (sem.snapshots || []).length;
      return {
        ok: snaps > 0 && Boolean(sem.approver),
        text: `${sem.approver || 'Godkender mangler'} · ${snaps} låst(e) snapshot(s) gemt.`
      };
    }
    case 'law-3':
      return { ok: Boolean(sem.startDate && sem.endDate), text: `${sem.startDate} til ${sem.endDate} (${sem.totalWeeks} uger / ${c.totalCourseDays} dage).` };
    case 'law-4':
      return {
        ok: c.weeklyOk,
        text: c.weeklyOk
          ? `Alle ${c.weekReports.length} uger opfylder kravet (5 dage / 21 t., inkl. ${c.flyttedageCount}/4 flyttedage).`
          : `${c.failingWeeks.length} uge(r) har advarsler — se Ministerietjek-tabellen ovenfor.`
      };
    case 'law-5':
      return { ok: (sem.weeks || []).length >= 1, text: `${(sem.weeks || []).length} uger og ${(sem.periods || []).length} fagperioder beskrevet i forløbsoversigten.` };
    case 'law-6':
      return {
        ok: (sem.baseSchedule || []).length > 0,
        text: `Grundskema har ${(sem.baseSchedule || []).length} moduler · ${swWithSched}/${swList.length} rejser/temauger har udfyldt skema.`
      };
    case 'law-7':
      return {
        ok: activeOfferings.length > 0 && c.missingLessons.length === 0,
        text: `${activeOfferings.length} aktive fag i 5 faggrupper (${activeOfferings.length - c.missingLessons.length} har lektionsplan).`
      };
    case 'law-8':
      return {
        ok: hasText(docs.guidanceAndMentors),
        text: `${hasText(docs.guidanceAndMentors) ? 'Vejledning beskrevet' : 'Mangler beskrivelse'} · ${(sem.crossThemes || []).length} tværgående temaer registreret.`
      };
    case 'law-9':
      return {
        ok: c.overnightsOk,
        text: `${c.totalOvernights} / ${c.maxAllowedOvernights} tilladte overnatninger ude (§17 stk. 1, maks. ${c.maxConsecutiveNights}/16 i træk).`
      };
    case 'law-10':
      return {
        ok: hasText(docs.pedagogicalCommunity),
        text: hasText(docs.pedagogicalCommunity) ? 'Pædagogisk tilrettelagt samvær er beskrevet under Om indholdsplanen.' : 'Mangler beskrivelse under Om indholdsplanen.'
      };
    case 'law-11':
      return {
        ok: hasText(docs.purposeAndValues),
        text: hasText(docs.purposeAndValues) ? 'Skolens formål og værdigrundlag er udfyldt.' : 'Mangler værdigrundlag.'
      };
    case 'law-12':
      return {
        ok: c.ubakOk,
        text: `Worst-case elev-UBAK: ${c.worstCaseUbakPct}% (Snit: ${c.avgUbakPct}%) — lovkrav ≥ 50%.`
      };
    case 'law-13':
      return {
        ok: hasText(docs.guidanceAndMentors),
        text: hasText(docs.guidanceAndMentors) ? 'Mentorordning beskrevet under Vejledning & Teamsamtaler.' : 'Mangler beskrivelse af mentorelever.'
      };
    case 'law-14':
      return {
        ok: c.missingLanguage.length === 0,
        text: c.missingLanguage.length === 0
          ? `Undervisningssprog er angivet på alle ${activeOfferings.length} fag.`
          : `${c.missingLanguage.length} fag mangler angivelse af undervisningssprog.`
      };
    case 'law-15':
      return {
        ok: c.hourlyTeacherOk && c.missingTeachers.length === 0,
        text: `Timelærerandel: ${c.hourlyTeacherPct}% (krav ≤ 25%) · ${c.missingTeachers.length} fag uden lærer.`
      };
    default:
      return { ok: true, text: '' };
  }
}

export function renderDashboard(container, store, navigateToCourse) {
  const sem = store.getSemester();
  const c = calculateCompliance(sem, store.state.teachers);
  const flyttedage = sem.flyttedage || [];
  const sec1 = (sem.lawChecklist || []).filter(x => x.section === 1);
  const sec2 = (sem.lawChecklist || []).filter(x => x.section !== 1);

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>📊 Ministerietjek, UBAK & Flyttedage — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Samlet tilsynsoverblik over højskolelovens krav (§ 1, § 14, § 15 og Tilskudsbekendtgørelsen § 12 stk. 4 & § 17).</p>
      </div>
      <div class="head-actions">
        <button class="btn btn-outline" id="btn-goto-aarsplan">📜 Skolens Årsplan (Lange & Korte kurser) →</button>
        <button class="btn btn-primary" id="btn-goto-print">🖨 Samlet PDF til tilsyn</button>
      </div>
    </div>

    <!-- 4 hoved-KPI'er -->
    <div class="kpi-grid">
      <div class="kpi-card ${c.ubakOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Worst-Case Elev-UBAK (Krav: ≥ 50%)</div>
        <div class="kpi-value">${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</div>
        <div class="kpi-sub">Gns. hele semesteret: <strong>${c.avgUbakPct.toFixed(1).replace('.', ',')}%</strong> (${c.avgStudentUbakHours} / ${c.totalStudentHours} t.)</div>
      </div>

      <div class="kpi-card ${c.weeklyOk ? 'status-ok' : 'status-bad'}">
        <div class="kpi-label">Ugekrav & Flyttedage (${c.flyttedageCount}/4 brugt)</div>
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

    <!-- FLYTTE-DAGE STYRING (Sammenfoldelig) -->
    <details class="card collapsible-card" style="margin-bottom:1.15rem;">
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">🔁 Flyttedage (${c.flyttedageCount} / 4 brugt)</span>
          <span class="badge ${c.flyttedageOk ? 'badge-ok' : 'badge-bad'}">${c.flyttedageOk ? '✓ Inden for kvoten' : '⚠ Over 4 flyttedage!'}</span>
          ${flyttedage.map(fd => `<span class="chip">U${fd.fromWeek} → U${fd.toWeek}</span>`).join('')}
        </div>
        <span class="summary-toggle-label">Administrér flyttedage ▾</span>
      </summary>
      <div class="collapsible-body">
        <p class="muted small" style="margin-top:0;">Højst <strong>4 flyttedage pr. skoleår</strong> (kurser ≥ 12 uger). Parrer én <strong>reduceret uge (4 dage / 17 t.)</strong> med én <strong>forøget uge (6 dage / 25 t.)</strong>.</p>

      ${flyttedage.length > 0 ? `
        <div class="rev-list" style="margin-bottom:.75rem;">
          ${flyttedage.map(fd => `
            <div class="rev-row">
              <div>
                <strong>Uge ${fd.fromWeek} (4 dage / 17 t.) → Uge ${fd.toWeek} (6 dage / 25 t.)</strong>
                ${fd.note ? `<div class="small muted">${escapeHtml(fd.note)}</div>` : ''}
              </div>
              <button type="button" class="btn btn-sm btn-danger-outline btn-del-flyt" data-id="${escapeHtml(fd.id)}">Fjern</button>
            </div>
          `).join('')}
        </div>
      ` : '<p class="small muted">Ingen flyttedage registreret endnu.</p>'}

      <form id="add-flyt-form" class="inline-form" style="padding-top:.6rem;border-top:1px solid var(--border);">
        <select name="fromWeek" required>
          <option value="">Fra uge (4d / 17t)...</option>
          ${(sem.weeks || []).map(w => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 28))}</option>`).join('')}
        </select>
        <span>→</span>
        <select name="toWeek" required>
          <option value="">Til uge (6d / 25t)...</option>
          ${(sem.weeks || []).map(w => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 28))}</option>`).join('')}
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
          <h2 style="margin:0;">📋 Uge-for-uge dokumentation: Undervisningstimer, UBAK & Aktivitetsdage (Uge 1–${c.weekReports.length})</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Samlet dokumentation for at samtlige uger opfylder lovkravet om undervisningstimer (jf. § 14 & § 12 stk. 4) og at hovedsigtet (UBAK ≥ 50 %) er opfyldt både i gennemsnit (<strong>${c.avgUbakPct.toFixed(1).replace('.', ',')}%</strong>) og for en worst-case elevkombination (<strong>${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</strong>).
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
              <th>Uge & Datoer</th>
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
            ${c.weekReports.map(r => `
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
            `).join('')}
          </tbody>
          <tfoot>
            <tr style="background:#f8fafc;font-weight:700;">
              <td colspan="4">Gennemsnit pr. kursusuge (${c.weekReports.length} uger)</td>
              <td>${c.avgWeeklyHours} t./uge</td>
              <td>${c.avgWeeklyUbakHours} t./uge</td>
              <td>${c.avgUbakPct}%</td>
              <td>${c.worstCaseUbakPct}%</td>
              <td colspan="3">Lovkrav: ≥ 21 t./uge & ≥ 50 % UBAK over kurset</td>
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

    <!-- FULD FFD TJEKLISTE (alle 15 punkter fra indholdsplanen med klikbare genveje) -->
    <section class="card">
      <h2>✅ Lovpligtig Tjekliste (FFD Vejledning om Indholdsplaner)</h2>
      <p class="muted small">Klik på <strong>Se her →</strong> for at hoppe direkte til det tilhørende afsnit i appen.</p>

      <h3 style="margin-top:.75rem;">1. Udarbejdelse og godkendelse af indholdsplanerne</h3>
      <div class="law-ev-list">
        ${sec1.map(item => {
          const ev = getLawEvidence(item.id, sem, c);
          return `
            <div class="law-ev-item ${ev.ok ? 'ev-ok' : 'ev-warn'}">
              <div class="law-ev-top">
                <label class="law-ev-label">
                  <input type="checkbox" class="law-chk" data-id="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} />
                  <strong>${escapeHtml(item.label)}</strong>
                </label>
                <div class="law-ev-actions">
                  <span class="badge ${ev.ok ? 'badge-ok' : 'badge-warn'}">${ev.ok ? '✓ Opfyldt i data' : '⚠ Mangler'}</span>
                  ${item.targetView ? `<button type="button" class="link-btn law-jump" data-view="${escapeHtml(item.targetView)}">Se her →</button>` : ''}
                </div>
              </div>
              <div class="law-ev-auto">${escapeHtml(ev.text)}</div>
              <input type="text" class="law-note-inp" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.note || '')}" placeholder="Tilføj evt. egen begrundelse / protokol-reference..." />
            </div>
          `;
        }).join('')}
      </div>

      <h3 style="margin-top:1.15rem;">2. Indhold i indholdsplanerne</h3>
      <div class="law-ev-list">
        ${sec2.map(item => {
          const ev = getLawEvidence(item.id, sem, c);
          return `
            <div class="law-ev-item ${ev.ok ? 'ev-ok' : 'ev-warn'}">
              <div class="law-ev-top">
                <label class="law-ev-label">
                  <input type="checkbox" class="law-chk" data-id="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} />
                  <strong>${escapeHtml(item.label)}</strong>
                </label>
                <div class="law-ev-actions">
                  <span class="badge ${ev.ok ? 'badge-ok' : 'badge-warn'}">${ev.ok ? '✓ Opfyldt i data' : '⚠ Tjek'}</span>
                  ${item.targetView ? `<button type="button" class="link-btn law-jump" data-view="${escapeHtml(item.targetView)}">Se her →</button>` : ''}
                </div>
              </div>
              <div class="law-ev-auto">${escapeHtml(ev.text)}</div>
              <input type="text" class="law-note-inp" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.note || '')}" placeholder="Tilføj evt. egen begrundelse / bemærkning til tilsyn..." />
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;

  container.querySelector('#btn-print-ubak-weeks')?.addEventListener('click', () => {
    const w = window.open('', '_blank', 'width=1050,height=840');
    if (!w) { showToast('Tillad pop-up vinduer i browseren for at udskrive.'); return; }
    w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>Uge- & UBAK-dokumentation — ${escapeHtml(sem.title)}</title>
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
      <div class="bar no-print"><span>Uge- & UBAK-dokumentation: ${escapeHtml(sem.title)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · LOV- & UBAK-DOKUMENTATION</div>
          <h1>Undervisningstimer, Aktivitetsdage & UBAK pr. uge — ${escapeHtml(sem.title)}</h1>
          <div style="color:#475569;">Kursusperiode: ${escapeHtml(sem.startDate)} til ${escapeHtml(sem.endDate)} (${c.weekReports.length} uger / ${c.totalCourseDays} dage)</div>
        </div>
        <div class="summary-box">
          <strong>Samlet konklusion:</strong> Kurset har i alt <strong>${c.totalStudentHours} undervisningstimer</strong> (gennemsnit <strong>${c.avgWeeklyHours} t./uge</strong> mod lovkravet på min. 21 t./uge).
          Undervisning af bred almen karakter (UBAK) udgør i gennemsnit <strong>${c.avgUbakPct}% (${c.avgStudentUbakHours} t.)</strong> — og selv for en elev med den lavest mulige UBAK-fagkombination (worst-case) udgør UBAK <strong>${c.worstCaseUbakPct}%</strong>, hvilket dokumenterer, at mere end halvdelen af undervisningen på kurset opfylder hovedsigtet (jf. Højskolelovens § 1 & § 14).
        </div>
        <table>
          <thead>
            <tr>
              <th>Uge</th><th>Datoer</th><th>Forløb</th><th>Dage</th><th>UV-timer</th><th>UBAK t.</th><th>Gns. UBAK</th><th>Worst-case</th><th>Lovgrundlag / Note</th>
            </tr>
          </thead>
          <tbody>
            ${c.weekReports.map(r => `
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
            `).join('')}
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

  container.querySelector('#btn-goto-print')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'print' } }));
  });

  container.querySelectorAll('.law-note-inp').forEach(inp => {
    let t = null;
    inp.addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => store.updateLawChecklistNote(e.target.dataset.id, e.target.value), 450);
    });
    inp.addEventListener('change', (e) => store.updateLawChecklistNote(e.target.dataset.id, e.target.value));
  });

  container.querySelectorAll('.law-chk').forEach(chk => {
    chk.addEventListener('change', (e) => store.toggleLawChecklist(e.target.dataset.id));
  });

  container.querySelectorAll('.law-jump').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: btn.dataset.view } }));
    });
  });

  container.querySelector('#add-flyt-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const fromW = Number(fd.get('fromWeek'));
    const toW = Number(fd.get('toWeek'));
    if (fromW === toW) { showToast('En flyttedag skal gå mellem to forskellige kursusuger.'); return; }
    await store.addFlyttedag(fromW, toW, fd.get('note'));
    showToast(`Flyttedag registreret: Uge ${fromW} → Uge ${toW}`);
  });

  container.querySelectorAll('.btn-del-flyt').forEach(btn => {
    btn.addEventListener('click', () => store.deleteFlyttedag(btn.dataset.id));
  });
}
