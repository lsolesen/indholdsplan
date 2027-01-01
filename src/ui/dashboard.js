import { getWeekDatesMap } from '../domain/calendar-engine.js';
import { evaluateFlyttedageCompliance } from '../domain/flyttedage-engine.js';
import { evaluateLawChecklistReport } from '../domain/law-checklist.js';
import { calculateCompliance } from '../domain/ubak-engine.js';
import { evaluateMandatoryWebsiteLinks } from '../domain/website-compliance.js';
import { bindRememberedDetails, getLawOrDocOpenPref, requestDocSectionFocus } from './doc-focus-bridge.js';
import { renderPrintView } from './print-view.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

let complianceSubTab = 'checklist'; // 'checklist' | 'pdf'
/** @type {Map<string, boolean>} */
const explicitLawItemOpenMap = new Map();

const CHEVRON_SVG =
  '<span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>';

export function setComplianceSubTab(tab) {
  complianceSubTab = tab === 'pdf' ? 'pdf' : 'checklist';
}

/**
 * @param {import('../types.js').LawChecklistEvaluation} item
 * @param {string} semId
 */
function isLawItemExpanded(item, semId) {
  const key = `${semId}::${item.id}`;
  if (explicitLawItemOpenMap.has(key)) {
    return Boolean(explicitLawItemOpenMap.get(key));
  }
  // Grønne (opfyldte) punkter starter kompakt på 1 linje; gule (manglende) punkter starter foldet ud!
  return !item.ok;
}

/**
 * @param {import('../types.js').LawChecklistEvaluation} item
 * @param {string} semId
 * @param {string} warnLabel
 */
function renderCompactLawChecklistItemHtml(item, semId, warnLabel) {
  const isOpen = isLawItemExpanded(item, semId);
  const hasNote = Boolean((item.note || '').trim());
  return `
    <div class="law-ev-item is-collapsible-law ${item.ok ? 'ev-ok' : 'ev-warn'} ${isOpen ? 'is-open' : 'is-collapsed'}" data-law-id="${escapeHtml(item.id)}">
      <div class="law-ev-top law-ev-summary-row" data-toggle-law="${escapeHtml(item.id)}" title="Klik for at folde dokumentation og bemærkningsfelt ud/ind">
        <div class="law-ev-left">
          <input type="checkbox" class="law-chk" data-id="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} title="Manuel afkrydsning" />
          <span class="law-item-chev" aria-hidden="true">▸</span>
          <strong class="law-item-title">${escapeHtml(item.label)}</strong>
          ${hasNote ? `<span class="chip law-note-indicator" title="${escapeHtml(item.note)}">📝 Note</span>` : ''}
        </div>
        <div class="law-ev-actions">
          <span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ Opfyldt' : warnLabel}</span>
          ${
            item.targetView
              ? `<button type="button" class="link-btn law-jump" data-view="${escapeHtml(item.targetView)}" data-sec="${escapeHtml(item.targetSection || '')}">${escapeHtml(item.actionLabel || 'Gå til felt →')}</button>`
              : ''
          }
        </div>
      </div>
      <div class="law-ev-details-body">
        <div class="law-ev-auto">${escapeHtml(item.evidenceText)}</div>
        <input type="text" class="law-note-inp" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.note || '')}" placeholder="Tilføj evt. egen begrundelse / protokol-reference (medtages i Samlet PDF)..." />
      </div>
    </div>
  `;
}

export function renderDashboard(container, store, _navigateToCourse) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();
  const userId = store.currentUser?.id || '';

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
    container.querySelectorAll('.btn-jump-dash-week').forEach((el) => {
      const btn = /** @type {HTMLElement} */ (el);
      btn.addEventListener('click', () => {
        const wk = Number(btn.dataset.wk || 0);
        if (!wk) return;
        window.dispatchEvent(
          new CustomEvent('vih:navigate', {
            detail: { view: 'overview', sub: 'weeks', focusWeekNum: wk }
          })
        );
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
  const flytEval = evaluateFlyttedageCompliance(sem, c.weekReports);
  const lawReport = evaluateLawChecklistReport(sem, c);
  const webLaw = evaluateMandatoryWebsiteLinks(
    sem,
    typeof store.getAnnualPlansMap === 'function' ? store.getAnnualPlansMap() : store.state?.annualPlans || {}
  );
  const sec1 = lawReport.section1;
  const sec2 = lawReport.section2;

  const checklistCardOpen = getLawOrDocOpenPref(userId, `compliance::${sem.id}::checklist_card`, true);
  const webLawCardOpen = getLawOrDocOpenPref(userId, `compliance::${sem.id}::web_law_card`, !webLaw.allOk);
  const flytCardOpen = getLawOrDocOpenPref(userId, `compliance::${sem.id}::flyt_card`, false);
  const weeksCardOpen = getLawOrDocOpenPref(userId, `compliance::${sem.id}::weeks_card`, true);
  const anyLawItemOpen = lawReport.items.some((it) => isLawItemExpanded(it, sem.id));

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

    <!-- FULD FFD TJEKLISTE (Sammenklappeligt kort + sammenklappelige 1-linjes punkter) -->
    <details class="card collapsible-card" id="law-checklist-card" data-doc-pref="compliance::${escapeHtml(sem.id)}::checklist_card" style="margin-bottom:1.15rem;" ${checklistCardOpen ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">✅ Lovpligtig Tjekliste (FFD Vejledning om Indholdsplaner)</span>
          <span class="badge ${lawReport.missingCount === 0 ? 'badge-ok' : 'badge-warn'}">
            ${lawReport.missingCount === 0 ? `✓ ${lawReport.okCount}/${lawReport.totalCount} opfyldt` : `⚠ ${lawReport.missingCount} mangler opmærksomhed`}
          </span>
          <span class="small muted">${lawReport.checkedCount}/${lawReport.totalCount} afkrydset · Sektion 1 i Samlet PDF</span>
        </div>
        <div class="summary-right-tools">
          <button type="button" class="btn btn-sm btn-outline" id="btn-law-toggle-all-items" title="Fold alle 15 tjeklistepunkter ud eller sammen">
            ${anyLawItemOpen ? '▤ Fold alle punkter' : '▦ Åbn alle punkter'}
          </button>
          ${CHEVRON_SVG}
        </div>
      </summary>

      <div class="collapsible-body">
        <p class="muted small" style="margin:0 0 .65rem;">
          Klik på et punkt for at se dokumentation og tilføje bemærkning til PDF'en — eller klik <strong>Gå til felt →</strong> for at hoppe direkte hen til det tekstfelt eller skema, hvor kravet dokumenteres.
        </p>

        <h3 class="law-sec-heading">1. Udarbejdelse og godkendelse af indholdsplanerne</h3>
        <div class="law-ev-list is-compact-list">
          ${sec1.map((item) => renderCompactLawChecklistItemHtml(item, sem.id, '⚠ Mangler')).join('')}
        </div>

        <h3 class="law-sec-heading" style="margin-top:.95rem;">2. Indhold i indholdsplanerne</h3>
        <div class="law-ev-list is-compact-list">
          ${sec2.map((item) => renderCompactLawChecklistItemHtml(item, sem.id, '⚠ Tjek')).join('')}
        </div>
      </div>
    </details>

    <!-- LOVPLIGTIG OFFENTLIGGØRELSE PÅ HJEMMESIDEN (VIH.DK) -->
    <details class="card collapsible-card" id="compliance-web-law-card" data-doc-pref="compliance::${escapeHtml(sem.id)}::web_law_card" style="margin-bottom:1.15rem;" ${webLawCardOpen ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">🌐 Lovpligtig offentliggørelse på hjemmesiden (vih.dk)</span>
          <span class="badge ${webLaw.allOk ? 'badge-ok' : 'badge-warn'}">${webLaw.readyCount} / ${webLaw.totalCount} bekræftet opdateret</span>
          ${
            webLaw.nonDanishCoursesCount > 0
              ? `<span class="badge ${webLaw.nonDanishCheckedCount === webLaw.nonDanishCoursesCount ? 'badge-ok' : 'badge-neutral'}">Sprog-oplysning: ${webLaw.nonDanishCheckedCount}/${webLaw.nonDanishCoursesCount} fag tjekket</span>`
              : ''
          }
        </div>
        ${CHEVRON_SVG}
      </summary>
      <div class="collapsible-body">
        <p class="small muted" style="margin-top:0;">
          Højskoleloven kræver, at disse 4 dele er offentliggjort på skolens hjemmeside. Indsæt linket direkte under det enkelte tekstfelt — eller tjek status af her.
        </p>
        <div class="law-ev-list is-compact-list">
          ${webLaw.items
            .map((it) => {
              const whenStr = it.checkedAt
                ? new Date(it.checkedAt).toLocaleDateString('da-DK', {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit'
                  })
                : '';
              return `
              <div class="law-ev-item ${it.isChecked ? 'ev-ok' : 'ev-warn'}" style="padding:.48rem .72rem;border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:.65rem;flex-wrap:wrap;">
                <div style="min-width:210px;flex:1;">
                  <strong style="font-size:.87rem;">${escapeHtml(it.label)}</strong>
                  <span class="small muted"> · ${escapeHtml(it.lawRef)}</span>
                </div>
                <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
                  ${
                    it.isChecked
                      ? `<span class="badge badge-ok">✓ Tjekket${it.checkedBy || whenStr ? ` (${escapeHtml([it.checkedBy, whenStr].filter(Boolean).join(' · '))})` : ''}</span>`
                      : it.hasUrl
                        ? '<span class="badge badge-warn">Link indsat · ikke tjekket</span>'
                        : '<span class="badge badge-warn">⚠ Mangler link</span>'
                  }
                  ${
                    it.hasUrl
                      ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(it.url)}" target="_blank" rel="noopener noreferrer">🌐 vih.dk ↗</a>`
                      : ''
                  }
                  ${
                    it.hasUrl && !it.isChecked
                      ? `<button type="button" class="btn btn-sm btn-primary btn-web-law-confirm" data-target="${escapeHtml(it.storeTarget)}" data-yearid="${escapeHtml(it.annualYearId || '')}" data-atkey="${escapeHtml(it.checkedAtKey)}" data-bykey="${escapeHtml(it.checkedByKey)}">✓ Bekræft</button>`
                      : ''
                  }
                  <button type="button" class="link-btn btn-web-law-jump" data-view="${escapeHtml(it.targetView)}" data-sub="${escapeHtml(it.targetSub || '')}" data-sec="${escapeHtml(it.targetSection || '')}">Gå til felt →</button>
                </div>
              </div>
            `;
            })
            .join('')}
        </div>
      </div>
    </details>

    <!-- FLYTTE-DAGE STYRING (Sammenfoldelig med fuld § 12 stk. 4 validering) -->
    <details class="card collapsible-card" data-doc-pref="compliance::${escapeHtml(sem.id)}::flyt_card" style="margin-bottom:1.15rem;" ${flytCardOpen || !flytEval.allOk ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">🔁 Flyttedage (${flytEval.count} / 4 brugt · § 12 stk. 4)</span>
          <span class="badge ${flytEval.allOk ? 'badge-ok' : 'badge-bad'}">${flytEval.allOk ? '✓ Alle regler opfyldt' : '⚠ Regelbrud / tjek'}</span>
          ${flytEval.items.map((it) => `<span class="chip">${escapeHtml(it.label)}</span>`).join('')}
        </div>
        ${CHEVRON_SVG}
      </summary>
      <div class="collapsible-body">
        <p class="muted small" style="margin-top:0;">
          <strong>Regler (§ 12 stk. 4):</strong> Kun kurser ≥ 12 uger · Højst <strong>4 flyttedage pr. skoleår</strong> · Maks. 1 pr. uge · Afsenderuge min. <strong>4 dage / 17 t.</strong> · Modtageruge min. <strong>6 dage / 25 t.</strong> · Må ikke afkorte kurset.
        </p>

        ${
          flytEval.globalIssues.length > 0
            ? `<div class="badge badge-bad" style="display:block;margin-bottom:.65rem;padding:.45rem .65rem;">⚠ ${escapeHtml(flytEval.globalIssues.join(' · '))}</div>`
            : ''
        }

        ${
          flytEval.items.length > 0
            ? `
          <div class="rev-list" style="margin-bottom:.75rem;">
            ${flytEval.items
              .map(
                (it) => `
              <div class="rev-row">
                <div>
                  <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                    <strong>⇄ ${escapeHtml(it.label)}</strong>
                    <span class="badge ${it.ok ? 'badge-ok' : 'badge-bad'}">${it.ok ? '✓ Opfylder § 12 stk. 4' : '⚠ Tjek'}</span>
                  </div>
                  ${it.fd.note ? `<div class="small muted">${escapeHtml(it.fd.note)}</div>` : ''}
                  ${it.issues.length > 0 ? `<div class="small" style="color:#b91c1c;font-weight:600;">⚠ ${escapeHtml(it.issues.join(' · '))}</div>` : ''}
                  ${it.hints.length > 0 ? `<div class="small muted">💡 ${escapeHtml(it.hints.join(' · '))}</div>` : ''}
                </div>
                <button type="button" class="btn btn-sm btn-danger-outline btn-del-flyt" data-id="${escapeHtml(it.fd.id)}">Fjern</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : '<p class="small muted">Ingen flyttedage registreret endnu. Du kan også oprette en flyttedag direkte på en konkret dag via <strong>⚙️</strong> i Ugeoversigten.</p>'
        }

        <form id="add-flyt-form" class="inline-form" style="padding-top:.6rem;border-top:1px solid var(--border);flex-wrap:wrap;">
          <select name="fromWeek" required>
            <option value="">Fra uge (4d / 17t)...</option>
            ${(sem.weeks || []).map((w) => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 24))}</option>`).join('')}
          </select>
          <select name="fromDayKey" title="Hvilken dag i afsenderugen tages fri?">
            <option value="fre">Fredag</option>
            <option value="man">Mandag</option>
            <option value="tir">Tirsdag</option>
            <option value="ons">Onsdag</option>
            <option value="tor">Torsdag</option>
          </select>
          <span>→</span>
          <select name="toWeek" required>
            <option value="">Til uge (6d / 25t)...</option>
            ${(sem.weeks || []).map((w) => `<option value="${w.week}">Uge ${w.week}: ${escapeHtml(w.title.slice(0, 24))}</option>`).join('')}
          </select>
          <select name="toDayKey" title="Hvilken dag i modtagerugen lægges den 6. undervisningsdag?">
            <option value="lor">Lørdag</option>
            <option value="son">Søndag</option>
            <option value="man">Mandag</option>
            <option value="tir">Tirsdag</option>
            <option value="ons">Onsdag</option>
            <option value="tor">Torsdag</option>
            <option value="fre">Fredag</option>
          </select>
          <input type="text" name="note" placeholder="Begrundelse (fx Restitutionsfredag → Playitas lørdag)" style="flex:1;min-width:190px;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Registrér flyttedag</button>
        </form>
      </div>
    </details>

    <!-- KOMPLET UGE-FOR-UGE DOKUMENTATION AF UNDERVISNINGSTIMER & UBAK -->
    <details class="card collapsible-card" data-doc-pref="compliance::${escapeHtml(sem.id)}::weeks_card" style="margin-bottom:1.15rem;" ${weeksCardOpen ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">📋 Uge-for-uge dokumentation: Timer, UBAK &amp; Aktivitetsdage (Uge 1–${c.weekReports.length})</span>
          <span class="badge ${c.weeklyOk && c.ubakOk ? 'badge-ok' : 'badge-warn'}">Gns. ${c.avgUbakPct.toFixed(1).replace('.', ',')}% · Worst-case ${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</span>
        </div>
        <div class="summary-right-tools">
          <button type="button" class="btn btn-outline btn-sm" id="btn-print-ubak-weeks">🖨 Udskriv (A4)</button>
          ${CHEVRON_SVG}
        </div>
      </summary>
      <div class="collapsible-body">
        <p class="muted small" style="margin:0 0 .75rem;">
          Samlet dokumentation for at samtlige uger opfylder lovkravet om undervisningstimer (jf. § 14 &amp; § 12 stk. 4) og at hovedsigtet (UBAK ≥ 50 %) er opfyldt både i gennemsnit (<strong>${c.avgUbakPct.toFixed(1).replace('.', ',')}%</strong>) og for en worst-case elevkombination (<strong>${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</strong>).
        </p>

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
                    <button type="button" class="btn-link-inline btn-jump-dash-week" data-wk="${r.week}" title="Åbn Uge ${r.week} i Oversigt over forløb"><strong>Uge ${r.week}</strong> <span aria-hidden="true">→</span></button>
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
      </div>
    </details>
  `;

  bindRememberedDetails(container, userId);

  // Fold / åbn alle 15 tjeklistepunkter på én gang (uden at lukke selve <details>-kortet)
  const toggleAllBtn = container.querySelector('#btn-law-toggle-all-items');
  toggleAllBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cardDet = container.querySelector('#law-checklist-card');
    if (cardDet instanceof HTMLDetailsElement && !cardDet.open) {
      cardDet.open = true;
    }
    const itemsEls = [...container.querySelectorAll('.law-ev-item.is-collapsible-law')];
    const currentlyAnyOpen = itemsEls.some((el) => el.classList.contains('is-open'));
    const nextOpen = !currentlyAnyOpen;
    for (const el of itemsEls) {
      const lid = /** @type {HTMLElement} */ (el).dataset.lawId || '';
      if (lid) explicitLawItemOpenMap.set(`${sem.id}::${lid}`, nextOpen);
      el.classList.toggle('is-open', nextOpen);
      el.classList.toggle('is-collapsed', !nextOpen);
    }
    toggleAllBtn.textContent = nextOpen ? '▤ Fold alle punkter' : '▦ Åbn alle punkter';
  });

  // Fold / åbn et enkelt tjeklistepunkt ved klik på summary-rækken (undtagen checkbox og Gå til felt-link)
  container.querySelectorAll('[data-toggle-law]').forEach((rowEl) => {
    rowEl.addEventListener('click', (e) => {
      const tgt = /** @type {HTMLElement} */ (e.target);
      if (tgt.closest('input, button, a')) return;
      const lid = /** @type {HTMLElement} */ (rowEl).dataset.toggleLaw || '';
      const cardEl = rowEl.closest('.law-ev-item');
      if (!lid || !cardEl) return;
      const nextOpen = !cardEl.classList.contains('is-open');
      explicitLawItemOpenMap.set(`${sem.id}::${lid}`, nextOpen);
      cardEl.classList.toggle('is-open', nextOpen);
      cardEl.classList.toggle('is-collapsed', !nextOpen);
      if (toggleAllBtn) {
        const anyOpenNow = [...container.querySelectorAll('.law-ev-item.is-collapsible-law')].some((x) =>
          x.classList.contains('is-open')
        );
        toggleAllBtn.textContent = anyOpenNow ? '▤ Fold alle punkter' : '▦ Åbn alle punkter';
      }
    });
  });

  container.querySelector('#btn-print-ubak-weeks')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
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
    chk.addEventListener('click', (e) => e.stopPropagation());
    chk.addEventListener('change', () => store.toggleLawChecklist(chk.dataset.id));
  });

  container.querySelectorAll('.btn-web-law-confirm').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', async () => {
      const target = btn.dataset.target || 'schoolDocs';
      const atKey = btn.dataset.atkey || '';
      const byKey = btn.dataset.bykey || '';
      const u = store.currentUser;
      const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
      const nowIso = new Date().toISOString();
      if (target === 'annualPlan') {
        const yId = btn.dataset.yearid || '';
        if (yId) {
          await store.updateAnnualPlanMeta(yId, { [atKey]: nowIso, [byKey]: inits }, false);
        }
      } else {
        await store.saveSchoolDocs({ [atKey]: nowIso, [byKey]: inits });
        renderDashboard(container, store, _navigateToCourse);
      }
      showToast('✓ Bekræftet opdateret på vih.dk');
    });
  });

  container.querySelectorAll('.btn-web-law-jump').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', () => {
      const sec = btn.dataset.sec || '';
      if (sec) requestDocSectionFocus(sec);
      const detail = btn.dataset.sub
        ? { view: btn.dataset.view, sub: btn.dataset.sub }
        : { view: btn.dataset.view };
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail }));
    });
  });

  container.querySelectorAll('.law-jump').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const targetSec = btn.dataset.sec || '';
      if (targetSec) requestDocSectionFocus(targetSec);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: btn.dataset.view } }));
    });
  });

  container.querySelector('#add-flyt-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const fromW = Number(fd.get('fromWeek'));
    const toW = Number(fd.get('toWeek'));
    if (fromW === toW) {
      showToast(
        'En flyttedag skal gå mellem to forskellige kursusuger (omlægning i samme uge bruger ikke en flyttedag).'
      );
      return;
    }
    const fromDayKey = fdStr(fd, 'fromDayKey') || 'fre';
    const toDayKey = fdStr(fd, 'toDayKey') || 'lor';
    const fromDate = (getWeekDatesMap(sem, fromW) || {})[fromDayKey] || '';
    const toDate = (getWeekDatesMap(sem, toW) || {})[toDayKey] || '';
    await store.addFlyttedag(fromW, toW, fdStr(fd, 'note'), {
      fromDayKey,
      fromDate,
      toDayKey,
      toDate
    });
    showToast(`Flyttedag registreret: Uge ${fromW} → Uge ${toW}`);
  });

  container.querySelectorAll('.btn-del-flyt').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', () => store.deleteFlyttedag(btn.dataset.id));
  });
}
