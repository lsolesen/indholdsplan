import { registerPendingFlush, flushAllPendingSaves } from '../services/flush-queue.js';
import {
  buildDateRangeColumns,
  normalizeScheduleForColumns,
  getIsoWeekNumber,
  formatDanishDate,
  checklistItemMatchesWeek,
  describeTimeOfDay,
  formatSpecialDateTimeSpan
} from '../services/calendar-engine.js';
import { getSelectedProposalId, renderProposalsBarHtml, renderInlineProposalMenuHtml, bindProposalsBar } from './proposals-bar.js';
import { mountVisualScheduleEditor, computeVisualScheduleStats } from './visual-schedule.js';
import { createRichEditorHtml, createCompactNoteEditorHtml, bindRichEditors, sanitizeHtmlBasic } from './rich-editor.js';
import { renderTouchpointsCardHtml, bindTouchpointsWidget } from './touchpoints-widget.js';
import { normalizeLinksArray, deriveLinkLabel, renderLinksChipsHtml } from './links-helper.js';
import { escapeHtml, teacherNames, showToast } from './utils.js';

let selectedSwId = null;
let overviewCollapsed = false;
let swModAllCollapsed = false;
const swModExplicitCollapsed = new Map();

function isSwModCollapsed(bid) {
  if (swModExplicitCollapsed.has(bid)) return swModExplicitCollapsed.get(bid);
  return swModAllCollapsed;
}

const STD_DAYS_5 = [
  { key: 'man', label: 'Mandag' },
  { key: 'tir', label: 'Tirsdag' },
  { key: 'ons', label: 'Onsdag' },
  { key: 'tor', label: 'Torsdag' },
  { key: 'fre', label: 'Fredag' }
];
const STD_DAYS_7 = [
  ...STD_DAYS_5,
  { key: 'lor', label: 'Lørdag' },
  { key: 'son', label: 'Søndag' }
];

export function selectSpecialWeekInView(swId) {
  if (swId) selectedSwId = swId;
}

function shortSwLabel(title) {
  return String(title || '')
    .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
    .replace(/\s*\((Rejseuge|Hjemmespor|Temauge|Omlagt[^)]*|Forberedelse[^)]*|Alternativt[^)]*)\)\s*$/i, '')
    .trim() || title;
}

function getCatMeta(category) {
  if (category === 'rejseuge') return { label: '✈️ Rejseuge', pillCls: 'is-rejse' };
  if (category === 'hjemmespor') return { label: '🏡 Hjemmespor', pillCls: 'is-hjemme' };
  if (category === 'saerlig_dag') return { label: '⭐ Særlig dag / Forløb', pillCls: 'is-saerlig' };
  return { label: '🎭 Temauge', pillCls: 'is-tema' };
}

export function renderSpecialWeeks(container, store) {
  const sem = store.getSemester();
  const list = sem.specialWeeks || [];
  if ((!selectedSwId || !list.some(s => s.id === selectedSwId)) && list.length > 0) {
    selectedSwId = list[0].id;
  }
  const activeIdx = list.findIndex(s => s.id === selectedSwId);
  const active = activeIdx >= 0 ? list[activeIdx] : list[0];

  const statsBySw = new Map(list.map(sw => {
    const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
    return [sw.id, computeVisualScheduleStats(sw.schedule || [], undefined, null, cDays)];
  }));
  const plannedCount = list.filter(sw => (statsBySw.get(sw.id)?.hours || 0) > 0 || (sw.schedule || []).length > 0).length;
  const missingCount = list.length - plannedCount;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>✈️ Rejser, Temauger & Særlige dage — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Planlæg rejser, temauger og særlige forløb med rejse-/starttidspunkter, tilknyttede dokumenter/links og indholdsplan for de enkelte moduler.</p>
      </div>
      <div class="head-actions">
        <button class="btn btn-outline" id="btn-add-special-day">+ Ny særlig dag / forløb</button>
        <button class="btn btn-primary" id="btn-add-sw">+ Ny temauge / rejse</button>
      </div>
    </div>

    ${list.length === 0 ? `
      <div class="card empty-box">
        Ingen rejser, temauger eller særlige dage oprettet endnu.
      </div>
    ` : `
      <div class="card sw-overview-card">
        <div class="sw-ov-bar">
          <div class="sw-ov-summary">
            <strong>Overblik (${list.length}):</strong>
            <span class="badge badge-ok">✓ ${plannedCount} med skema</span>
            ${missingCount > 0 ? `<span class="badge badge-warn">⚠ ${missingCount} mangler skema</span>` : ''}
          </div>
          <div class="head-actions">
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-prev" ${activeIdx <= 0 ? 'disabled' : ''}>← Forrige</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-next" ${activeIdx >= list.length - 1 ? 'disabled' : ''}>Næste →</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-toggle-ov">${overviewCollapsed ? '▦ Vis alle forløb ▾' : '▤ Skjul overblik ▴'}</button>
          </div>
        </div>

        ${!overviewCollapsed ? `
          <div class="sw-overview-grid">
            ${list.map(sw => {
              const st = statsBySw.get(sw.id) || { hours: 0, ubakPct: 0 };
              const hasSched = st.hours > 0 || (sw.schedule || []).length > 0;
              const isSel = active && sw.id === active.id;
              const cm = getCatMeta(sw.category);
              const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
              const daysBadge = cDays ? `${cDays.length}d` : `${sw.dayCount || 5}d`;
              const sTod = sw.startTime ? describeTimeOfDay(sw.startTime) : null;
              const linkCnt = normalizeLinksArray(sw.links).length;
              return `
                <button type="button" class="sw-pill ${isSel ? 'active' : ''} ${!hasSched ? 'is-missing' : ''}" data-id="${escapeHtml(sw.id)}" title="${escapeHtml(sw.title)} — ${escapeHtml(formatSpecialDateTimeSpan(sw))}">
                  <div class="sw-pill-top">
                    <span class="sw-pill-wk ${cm.pillCls}">U${sw.week}</span>
                    <span class="sw-pill-title">${escapeHtml(sw.icon || '📌')} ${escapeHtml(shortSwLabel(sw.title))}</span>
                  </div>
                  <div class="sw-pill-bottom">
                    <span class="sw-pill-status ${hasSched ? 'ok' : 'missing'}">
                      ${hasSched ? `✓ ${st.hours} t. (${daysBadge})` : `⚠ Mangler (${daysBadge})`}
                    </span>
                    <span class="sw-pill-nights">
                      ${sw.startTime ? `${sTod ? sTod.icon : '🕒'} ${escapeHtml(sw.startTime)}` : ''}
                      ${sw.overnightNights > 0 ? ` · 🌙${sw.overnightNights}` : ''}
                      ${linkCnt > 0 ? ` · 🔗${linkCnt}` : ''}
                    </span>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        ` : ''}
      </div>

      <div id="sw-main-host"></div>
    `}
  `;

  container.querySelectorAll('.sw-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      selectedSwId = btn.dataset.id;
      renderSpecialWeeks(container, store);
    });
  });

  container.querySelector('#btn-sw-prev')?.addEventListener('click', () => {
    if (activeIdx > 0) {
      flushAllPendingSaves();
      selectedSwId = list[activeIdx - 1].id;
      renderSpecialWeeks(container, store);
    }
  });

  container.querySelector('#btn-sw-next')?.addEventListener('click', () => {
    if (activeIdx < list.length - 1) {
      flushAllPendingSaves();
      selectedSwId = list[activeIdx + 1].id;
      renderSpecialWeeks(container, store);
    }
  });

  container.querySelector('#btn-sw-toggle-ov')?.addEventListener('click', () => {
    overviewCollapsed = !overviewCollapsed;
    renderSpecialWeeks(container, store);
  });

  container.querySelector('#btn-add-special-day')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const title = prompt('Navn på særlig dag / undervisningsforløb (fx "Idrætsdag" eller "Gensynsweekend"):');
    if (!title || !title.trim()) return;
    const sDate = prompt('Startdato (ÅÅÅÅ-MM-DD):', sem.startDate) || sem.startDate;
    const eDate = prompt('Slutdato (ÅÅÅÅ-MM-DD — samme dato hvis 1 dag):', sDate) || sDate;
    const wk = getIsoWeekNumber(sDate) || 15;
    const cols = buildDateRangeColumns(sDate, eDate);
    const created = await store.addSpecialWeek({
      week: wk, startDate: sDate, endDate: eDate,
      startTime: '08:30', endTime: '15:30',
      category: 'saerlig_dag', icon: '⭐', title: title.trim(),
      subtitle: sDate === eDate ? formatDanishDate(sDate) : `${formatDanishDate(sDate)} – ${formatDanishDate(eDate)}`,
      dayCount: cols ? cols.length : 1,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: 0, purpose: '', internalNotes: '', links: []
    });
    selectedSwId = created.id;
    showToast(`Oprettede "${created.title}"`);
  });

  container.querySelector('#btn-add-sw')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const title = prompt('Navn på ny rejse eller temauge (fx "Uge 15 — Forårstema"):');
    if (!title || !title.trim()) return;
    const wk = Number(prompt('Hvilket ugenummer ligger den i?', '15') || 15);
    const isRejse = /rejse|tur|santa|ski|østrig/i.test(title);
    const created = await store.addSpecialWeek({
      week: wk, startDate: '', endDate: '',
      startTime: isRejse ? '06:00' : '08:30',
      endTime: isRejse ? '21:00' : '15:30',
      category: isRejse ? 'rejseuge' : 'temauge',
      icon: isRejse ? '✈️' : '🎭', title: title.trim(), subtitle: '',
      dayCount: isRejse ? 7 : 5,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: 0, purpose: '', internalNotes: '', links: []
    });
    selectedSwId = created.id;
    showToast(`Oprettede "${created.title}"`);
  });

  if (active) {
    renderActiveSw(container, container.querySelector('#sw-main-host'), store, sem, active);
  }
}

function renderActiveSw(rootContainer, host, store, sem, sw) {
  const cm = getCatMeta(sw.category);
  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);
  const sTod = sw.startTime ? describeTimeOfDay(sw.startTime) : null;
  const eTod = sw.endTime ? describeTimeOfDay(sw.endTime) : null;
  const weekLinks = normalizeLinksArray(sw.links);

  const swProposals = sw.proposals || [];
  const activePropId = getSelectedProposalId('special', sw.id, swProposals);
  const activeProp = activePropId ? swProposals.find(p => p.id === activePropId) : null;
  const rawShownSchedule = activeProp ? (activeProp.schedule || []) : (sw.schedule || []);
  const shownSchedule = customDays ? normalizeScheduleForColumns(JSON.parse(JSON.stringify(rawShownSchedule)), customDays) : JSON.parse(JSON.stringify(rawShownSchedule));

  const dayColumns = customDays || (sw.dayCount === 7 ? STD_DAYS_7 : STD_DAYS_5);
  const nonPauseModules = shownSchedule.filter(b => b.type !== 'pause');

  host.innerHTML = `
    <div class="course-page">
      <!-- 1. STAMDATA, DATOER & REJSE-/START-SLUTTIDSPUNKTER -->
      <details class="card collapsible-card">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title" id="sw-sum-title">${escapeHtml(sw.icon || '📌')} ${escapeHtml(sw.title)}</span>
            <span class="chip">Uge ${sw.week}</span>
            <span class="chip">${cm.label}</span>
            <span class="chip" style="background:#eff6ff;color:#1e40af;border-color:#bfdbfe;">🕒 ${escapeHtml(fullDateTimeTxt)}</span>
            ${sw.overnightNights > 0 ? `<span class="chip">🌙 ${sw.overnightNights} overnatninger</span>` : ''}
            ${teacherNames(sw.leaders, store.state.teachers)}
          </div>
          <span class="summary-toggle-label">Datoer, Tidspunkter & Stamdata ▾</span>
        </summary>

        <form id="sw-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label>Titel
              <input type="text" name="title" value="${escapeHtml(sw.title)}" required />
            </label>
            <label>Type / Kategori
              <select name="category">
                <option value="temauge" ${sw.category === 'temauge' || !sw.category ? 'selected' : ''}>🎭 Temauge (erstatter normaluge)</option>
                <option value="rejseuge" ${sw.category === 'rejseuge' ? 'selected' : ''}>✈️ Rejseuge (erstatter normaluge)</option>
                <option value="hjemmespor" ${sw.category === 'hjemmespor' ? 'selected' : ''}>🏡 Hjemmespor (parallelt med rejse)</option>
                <option value="saerlig_dag" ${sw.category === 'saerlig_dag' ? 'selected' : ''}>⭐ Særlig dag / Forløb (1–3 dage i normaluge)</option>
              </select>
            </label>
            <div style="display:grid;grid-template-columns:1fr 1fr 68px;gap:.45rem;">
              <label>Uge
                <input type="number" name="week" value="${sw.week}" min="1" max="53" />
              </label>
              <label>Overnat.
                <input type="number" name="overnightNights" value="${sw.overnightNights}" min="0" max="16" />
              </label>
              <label>Ikon
                <input type="text" name="icon" value="${escapeHtml(sw.icon || '📌')}" style="text-align:center;" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Startdato / Afrejsedag
                <input type="date" name="startDate" value="${escapeHtml(sw.startDate || '')}" />
              </label>
              <label>Start-tid ${sTod ? `<span class="tod-hint">${sTod.icon} ${sTod.period}</span>` : ''}
                <input type="time" name="startTime" value="${escapeHtml(sw.startTime || '')}" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Slutdato / Hjemkomstdag
                <input type="date" name="endDate" value="${escapeHtml(sw.endDate || '')}" />
              </label>
              <label>Slut-tid ${eTod ? `<span class="tod-hint">${eTod.icon} ${eTod.period}</span>` : ''}
                <input type="time" name="endTime" value="${escapeHtml(sw.endTime || '')}" />
              </label>
            </div>

            <label>Undertitel på print (valgfri)
              <input type="text" name="subtitle" value="${escapeHtml(sw.subtitle || '')}" placeholder="Fx Fre 26/2 kl. 04:00 – Fre 5/3 kl. 22:30" />
            </label>
          </div>

          ${sw.category === 'saerlig_dag' ? `
            <div style="max-width:460px;margin-top:.25rem;">
              <label>Samspil med normalugens skema på disse datoer
                <select name="weekIntegration">
                  <option value="replace_daytime" ${(sw.weekIntegration || 'replace_daytime') === 'replace_daytime' ? 'selected' : ''}>🔄 Erstat dagskemaet kl. 07–18 i ugeskemaet (behold aften/Højskoleaften)</option>
                  <option value="replace_all" ${sw.weekIntegration === 'replace_all' ? 'selected' : ''}>🔄 Erstat hele dagen i ugeskemaet (inkl. aften)</option>
                  <option value="separate" ${sw.weekIntegration === 'separate' ? 'selected' : ''}>📋 Vis kun som separat særplan (lad normalfag blive stående)</option>
                </select>
              </label>
            </div>
          ` : ''}
          ${!customDays ? `
            <div style="max-width:260px;margin-top:.25rem;">
              <label>Standard ugedage (når specifikke datoer ikke er valgt)
                <select name="dayCount">
                  <option value="5" ${sw.dayCount !== 7 ? 'selected' : ''}>5 dage (Man–Fre)</option>
                  <option value="7" ${sw.dayCount === 7 ? 'selected' : ''}>7 dage (Man–Søn)</option>
                </select>
              </label>
            </div>
          ` : ''}

          <div class="teacher-picker" style="margin-bottom:.5rem;">
            <span class="field-label">Ansvarlige lærere</span>
            <div class="teacher-grid">
              ${store.state.teachers.filter(x => !x.archived).map(x => `
                <label class="teacher-opt">
                  <input type="checkbox" name="leaders" value="${escapeHtml(x.id)}" ${(sw.leaders || []).includes(x.id) ? 'checked' : ''} />
                  <span>${escapeHtml(x.name)} (${escapeHtml(x.initials)})</span>
                </label>
              `).join('')}
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.65rem;border-top:1px solid var(--border);flex-wrap:wrap;gap:.5rem;">
            <span class="small muted">✓ Datoer, start-/sluttidspunkter og stamdata auto-gemmes automatisk.</span>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-delete-sw">🗑 Slet dette forløb</button>
          </div>
        </form>
      </details>

      <!-- 1B. UGENS DOKUMENTER & LINKS (Altid synlig & 1-klik tilgængelig for hele ugen) -->
      <div class="card sw-week-links-bar" id="sw-week-links-card">
        <div class="sw-wlb-row">
          <span class="sw-wlb-label">🔗 Dokumenter & links til ugen:</span>
          <div class="les-links-chips" id="sw-week-links-chips">
            ${weekLinks.length > 0
              ? renderLinksChipsHtml(weekLinks, { addMoreTitle: 'Tilføj endnu et dokument/link til ugen' })
              : `<span class="small muted">Ingen links tilknyttet endnu (fx rejseprogram, pakkeliste, deltagerark, Google Slides)</span>`
            }
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-toggle-sw-link-adder" style="margin-left:auto;">+ 🔗 Tilføj link</button>
        </div>
        <div class="les-link-adder hidden" id="sw-week-link-adder" style="margin-top:.45rem;">
          <input type="url" id="sw-week-link-url" class="les-link-url-inp" placeholder="Indsæt link til dokument (Google Docs, Sheets, Slides, PDF, hjemmeside)..." />
          <input type="text" id="sw-week-link-lbl" class="les-link-lbl-inp" placeholder="Titel på dokument (fx 'Rejseprogram & pakkeliste')" />
          <button type="button" class="btn btn-sm btn-primary" id="btn-commit-sw-link">Tilføj</button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-cancel-sw-link">✕</button>
        </div>
      </div>

      <!-- 2. TOUCHPOINTS & OPTAKT PÅ KALENDERTJEKLISTEN -->
      ${renderTouchpointsCardHtml(sem, {
        sourceType: 'special',
        sourceId: sw.id,
        sourceLabel: sw.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''),
        defaultWeek: Math.max(1, Number(sw.week || 2) - 2),
        anchorWeek: Number(sw.week || 2)
      })}

      <!-- 3. VISUEL SKEMAEDITOR MED SKEMAFORSLAG, START/SLUT-TIDER & KORT FORMATERET SKEMANOTE -->
      <div class="card vsched-card-tight">
        <div id="sw-proposals-host"></div>
        <div id="sw-vsched-host"></div>
      </div>

      <!-- 4. INDHOLDSPLAN FOR UGENS ENKELTE MODULER (BYGGET SOM LEKTIONSPLANEN: SAMMENFOLDELIG + SPECIFIKKE LÆRERE) -->
      ${(() => {
        const tMap = new Map(store.state.teachers.map(t => [t.id, t]));
        const primaryLeaders = (sw.leaders || []).map(id => tMap.get(id)).filter(Boolean);
        const allActiveTeachers = store.state.teachers.filter(t => !t.archived);
        const chipPool = primaryLeaders.length > 0 ? primaryLeaders : allActiveTeachers.slice(0, 8);

        return `
          <section class="card" id="sw-modules-plan-card">
            <div class="section-head">
              <div>
                <h2 style="margin:0;">📋 Indholdsplan for ugens moduler (${nonPauseModules.length} moduler${activeProp ? ` i ${escapeHtml(activeProp.name)}` : ''})</h2>
                <p class="muted small" style="margin:.2rem 0 0;">
                  Samme enkle opbygning som fagenes lektionsplan: sæt specifikke lærere på hvert modul, skriv pædagogisk indhold og fold kortene ud/sammen.
                </p>
              </div>
              <div class="head-actions">
                ${nonPauseModules.length > 0 ? `
                  <button type="button" class="btn btn-sm btn-outline" id="btn-sw-toggle-fold-all">
                    ${swModAllCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
                  </button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-print-sw-modules">🖨 Udskriv</button>
                ` : ''}
              </div>
            </div>

            ${nonPauseModules.length === 0 ? `
              <div class="empty-box">
                Ingen moduler i skemaet endnu — indsæt en skabelon eller træk brikker ind i skemaet herover, så dukker alle moduler automatisk op her klar til lærere, indholdsbeskrivelse og links.
              </div>
            ` : `
              <div class="sw-modplan-days">
                ${dayColumns.map(col => {
                  const dayMods = nonPauseModules
                    .filter(b => b.day === col.key)
                    .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
                  if (dayMods.length === 0) return '';
                  const dayHdr = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
                  return `
                    <div class="sw-mod-daygroup">
                      <div class="sw-mod-dayhead">${escapeHtml(dayHdr)}</div>
                      <div class="lesson-cards-stack">
                        ${dayMods.map(m => {
                          const mLinks = normalizeLinksArray(m.links);
                          const collapsed = isSwModCollapsed(m.id);
                          const modTeachers = Array.isArray(m.teachers) ? m.teachers : [];
                          const compactInits = modTeachers.map(v => tMap.get(v)?.initials || v).join('+') || '—';
                          const extraInits = modTeachers
                            .filter(v => !chipPool.some(ct => ct.id === v || ct.initials === v))
                            .map(v => tMap.get(v)?.initials || v)
                            .join(', ');

                          return `
                            <div class="lcard3 sw-mod-card ${collapsed ? 'is-collapsed' : ''}" data-bid="${escapeHtml(m.id)}" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                              <!-- SAMMENLUKKET 1-LINJES VISNING -->
                              <div class="lcard3-summary-bar" data-toggle-swmod="${escapeHtml(m.id)}" title="Klik for at folde modulet ud">
                                <span class="lcard3-chevron">▸</span>
                                <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                                <span class="chip sum-inits sw-sum-inits">${escapeHtml(compactInits)}</span>
                                <span class="sum-title sw-sum-title">${escapeHtml(m.title || '(Uden titel)')}</span>
                                <span class="badge sw-sum-links ${mLinks.length > 0 ? '' : 'hidden'}" style="background:#e0f2fe;color:#0369a1;">🔗 ${mLinks.length}</span>
                                ${m.type === 'undervisning'
                                  ? `<span class="badge badge-neutral sw-sum-ubak">${m.ubakPct ?? 50}% UBAK</span>`
                                  : `<span class="badge badge-neutral">Samvær</span>`}
                              </div>

                              <!-- UDFOLDET VISNING (PRÆCIS SOM FAGENES LEKTIONSPLAN) -->
                              <div class="lcard3-expanded daycard-simple">
                                <div class="daycard-head">
                                  <div class="daycard-head-left">
                                    <button type="button" class="lcard3-fold-btn" data-toggle-swmod="${escapeHtml(m.id)}" title="Fold sammen til 1 linje">▾</button>
                                    <span class="daycard-dt-pill btn-toggle-swmod-meta" title="Klik for at vælge lærere eller rette UBAK-%">
                                      <strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong>
                                    </span>
                                    <button type="button" class="chip daycard-inits-pill sw-dc-inits btn-toggle-swmod-meta" title="Tildelte lærere på modulet (klik for at ændre)">${escapeHtml(compactInits)}</button>
                                    ${m.type === 'undervisning'
                                      ? `<span class="badge badge-neutral sw-dc-ubak" style="font-size:.71rem;">${m.ubakPct ?? 50}% UBAK</span>`
                                      : `<span class="badge badge-neutral" style="font-size:.71rem;">Pæd. samvær</span>`}
                                  </div>
                                  <div class="daycard-head-right">
                                    <div class="daycard-hover-tools">
                                      <button type="button" class="daycard-tool-btn sw-mod-link-btn ${mLinks.length > 0 ? 'has-links' : ''}" title="Tilføj eller vis links til modulet">🔗${mLinks.length > 0 ? ` ${mLinks.length}` : ''}</button>
                                      <button type="button" class="daycard-tool-btn btn-toggle-swmod-meta" title="Vælg specifikke lærere og UBAK-% for modulet">⚙️</button>
                                    </div>
                                  </div>
                                </div>

                                <!-- LÆRER- & UBAK-SKUF -->
                                <div class="daycard-meta-drawer sw-mod-meta-drawer ${modTeachers.length === 0 ? '' : 'hidden'}">
                                  <span class="small muted" style="font-weight:700;">Lærere på modulet:</span>
                                  <div class="init-picker sw-mod-init-picker">
                                    ${chipPool.map(t => {
                                      const on = modTeachers.includes(t.id) || modTeachers.includes(t.initials);
                                      return `<button type="button" class="init-chip sw-mod-tchip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                                    }).join('')}
                                    <select class="sw-mod-add-teacher-sel" style="font-size:.75rem;padding:2px 5px;max-width:138px;" title="Tilføj anden lærer fra skolen">
                                      <option value="">+ Anden lærer...</option>
                                      ${allActiveTeachers.filter(t => !chipPool.some(cp => cp.id === t.id)).map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.initials)} — ${escapeHtml(t.name)}</option>`).join('')}
                                    </select>
                                    <input type="text" class="les-extra-inits sw-mod-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="Ekstra init." style="width:82px;font-size:.76rem;padding:2px 5px;" />
                                  </div>

                                  ${m.type === 'undervisning' ? `
                                    <label class="lcard3-ubak-inline" style="margin-left:auto !important;" title="UBAK-% for dette modul">
                                      <span>UBAK</span>
                                      <input type="number" class="sw-mod-ubak-inp" min="0" max="100" value="${m.ubakPct ?? 50}" />
                                      <span>%</span>
                                    </label>
                                  ` : ''}
                                </div>

                                <div class="daycard-body">
                                  <input type="text" class="sw-mod-title-inp daycard-title-inp" value="${escapeHtml(m.title)}" placeholder="Modultitel / emne..." />
                                  <textarea class="sw-mod-content-inp daycard-desc-inp full-w" rows="${(m.content || '').trim() ? 2 : 1}" placeholder="Kort indholdsbeskrivelse for modulet (valgfrit)...">${escapeHtml(m.content || '')}</textarea>

                                  <div class="les-links-box sw-mod-links-box ${mLinks.length > 0 ? '' : 'hidden'}">
                                    <input type="hidden" class="sw-mod-links-json" value="${escapeHtml(JSON.stringify(mLinks))}" />
                                    <div class="les-links-chips sw-mod-links-chips">${renderLinksChipsHtml(mLinks, { addMoreTitle: 'Tilføj endnu et link til modulet' })}</div>
                                    <div class="les-link-adder hidden sw-mod-link-adder">
                                      <input type="url" class="les-link-url-inp sw-mod-url" placeholder="Indsæt URL (fx oplæg, rute, arbejdsark, video)..." />
                                      <input type="text" class="les-link-lbl-inp sw-mod-lbl" placeholder="Kort tekst (valgfrit)" />
                                      <button type="button" class="btn btn-sm btn-primary sw-mod-link-add">Tilføj</button>
                                      <button type="button" class="btn btn-sm btn-outline sw-mod-link-close">✕</button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          `;
                        }).join('')}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </section>
        `;
      })()}

      <!-- 5. OVERORDNET FORMÅL & UBAK -->
      <section class="card">
        ${createRichEditorHtml('rte-sw-purpose', 'Overordnet formål, beskrivelse & UBAK-overvejelser for ugen', 'Auto-gemmes løbende og kommer med i den samlede PDF', sw.purpose)}
      </section>

      <!-- 6. INTERNE ARBEJDSNOTER -->
      <details class="card collapsible-card internal-notes-card">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter & praktisk info</span>
            <span class="badge badge-neutral">Kommer ikke med i officiel PDF</span>
            <span class="small muted">${sw.internalNotes ? 'Indeholder noter' : 'Fx hotel, busselskab, alarmnumre, pakkeliste, evaluering'}</span>
          </div>
          <span class="summary-toggle-label">Vis / Rediger ▾</span>
        </summary>
        <div class="collapsible-body">
          <textarea id="sw-internal-notes" rows="5" class="full-w" placeholder="Skriv praktiske noter, kontaktinfo, pakkelister eller erfaringer til næste år (udelades fra officiel PDF)...">${escapeHtml(sw.internalNotes || '')}</textarea>
        </div>
      </details>
    </div>
  `;

  // Bind Touchpoints & Rich Editor
  bindTouchpointsWidget(host, store, { sourceType: 'special', sourceId: sw.id, onRerender: () => renderSpecialWeeks(rootContainer, store) });

  bindRichEditors(host, (id, val) => {
    if (id === 'rte-sw-purpose') store.updateSpecialWeek(sw.id, { purpose: val }, true);
    else if (id === 'rte-sw-sched-note') store.updateSpecialWeek(sw.id, { scheduleNotes: val }, true);
  });

  // Bind Ugens Dokumenter & Links (`sw.links`)
  const weekLinkAdder = host.querySelector('#sw-week-link-adder');
  const weekUrlInp = host.querySelector('#sw-week-link-url');
  const weekLblInp = host.querySelector('#sw-week-link-lbl');
  const openWeekLinkAdder = () => {
    weekLinkAdder?.classList.remove('hidden');
    weekUrlInp?.focus();
  };
  const closeWeekLinkAdder = () => {
    weekLinkAdder?.classList.add('hidden');
    if (weekUrlInp) weekUrlInp.value = '';
    if (weekLblInp) weekLblInp.value = '';
  };
  const commitWeekLink = async () => {
    let u = (weekUrlInp?.value || '').trim();
    if (!u) return;
    flushAllPendingSaves();
    if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
    const lbl = (weekLblInp?.value || '').trim() || deriveLinkLabel(u);
    const freshSw = (store.getSemester().specialWeeks || []).find(s => s.id === sw.id) || sw;
    const nextLinks = normalizeLinksArray([...(freshSw.links || []), { url: u, label: lbl }]);
    await store.updateSpecialWeek(sw.id, { links: nextLinks }, false);
    showToast(`🔗 Dokument/link "${lbl}" knyttet til ugen`);
  };

  host.querySelector('#btn-toggle-sw-link-adder')?.addEventListener('click', () => {
    if (weekLinkAdder?.classList.contains('hidden')) openWeekLinkAdder();
    else closeWeekLinkAdder();
  });
  host.querySelector('#btn-commit-sw-link')?.addEventListener('click', commitWeekLink);
  host.querySelector('#btn-cancel-sw-link')?.addEventListener('click', closeWeekLinkAdder);
  [weekUrlInp, weekLblInp].forEach(inp => {
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitWeekLink(); }
      if (e.key === 'Escape') { e.preventDefault(); closeWeekLinkAdder(); }
    });
  });
  host.querySelector('#sw-week-links-chips')?.addEventListener('click', async (e) => {
    const rem = e.target.closest('.les-link-remove');
    if (rem) {
      flushAllPendingSaves();
      const idx = Number(rem.dataset.lidx);
      const freshSw = (store.getSemester().specialWeeks || []).find(s => s.id === sw.id) || sw;
      const nextLinks = normalizeLinksArray(freshSw.links).filter((_, i) => i !== idx);
      await store.updateSpecialWeek(sw.id, { links: nextLinks }, false);
      showToast('Link fjernet fra ugen');
      return;
    }
    if (e.target.closest('.les-link-add-more')) {
      openWeekLinkAdder();
    }
  });

  // Bind Interne Noter
  const notesEl = host.querySelector('#sw-internal-notes');
  let notesTimer = null, notesDirty = false;
  const flushNotes = () => {
    if (!notesDirty || !document.body.contains(notesEl)) return;
    clearTimeout(notesTimer);
    notesDirty = false;
    store.updateSpecialWeek(sw.id, { internalNotes: notesEl.value }, true);
  };
  registerPendingFlush(flushNotes);
  notesEl?.addEventListener('input', () => { notesDirty = true; clearTimeout(notesTimer); notesTimer = setTimeout(flushNotes, 550); });
  notesEl?.addEventListener('change', flushNotes);

  // Bind Stamdata inkl. StartTime & EndTime
  const metaForm = host.querySelector('#sw-meta-form');
  let metaTimer = null, metaDirty = false;

  const readMetaUpdates = () => {
    const fd = new FormData(metaForm);
    const sDate = fd.get('startDate') || '';
    let eDate = fd.get('endDate') || '';
    if (sDate && (!eDate || eDate < sDate)) eDate = sDate;
    const autoWk = sDate ? (getIsoWeekNumber(sDate) || Number(fd.get('week') || sw.week)) : Number(fd.get('week') || sw.week);
    const cols = buildDateRangeColumns(sDate, eDate);
    return {
      title: (fd.get('title') || '').trim() || sw.title,
      subtitle: (fd.get('subtitle') || '').trim(),
      category: fd.get('category') || 'temauge',
      weekIntegration: fd.get('weekIntegration') || sw.weekIntegration || 'replace_daytime',
      startDate: sDate,
      endDate: eDate,
      startTime: fd.get('startTime') || '',
      endTime: fd.get('endTime') || '',
      week: autoWk,
      dayCount: cols ? cols.length : Number(fd.get('dayCount') || sw.dayCount || 5),
      overnightNights: Number(fd.get('overnightNights') || 0),
      icon: (fd.get('icon') || '📌').trim() || '📌',
      leaders: fd.getAll('leaders')
    };
  };

  const flushMetaSilent = () => {
    if (!metaDirty || !document.body.contains(metaForm)) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const upd = readMetaUpdates();
    const sumTitle = host.querySelector('#sw-sum-title');
    if (sumTitle) sumTitle.textContent = `${upd.icon} ${upd.title}`;
    store.updateSpecialWeek(sw.id, upd, true);
  };
  registerPendingFlush(flushMetaSilent);

  metaForm?.addEventListener('submit', (e) => e.preventDefault());
  metaForm?.querySelectorAll('input[type="text"]').forEach(inp => {
    inp.addEventListener('input', () => { metaDirty = true; clearTimeout(metaTimer); metaTimer = setTimeout(flushMetaSilent, 500); });
    inp.addEventListener('change', flushMetaSilent);
  });
  metaForm?.querySelectorAll('select, input[type="number"], input[type="date"], input[type="time"], input[type="checkbox"]').forEach(el => {
    el.addEventListener('change', () => {
      clearTimeout(metaTimer);
      metaDirty = false;
      store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
    });
  });

  host.querySelector('#btn-delete-sw')?.addEventListener('click', async () => {
    const ok = confirm(`Vil du slette "${sw.title}" (Uge ${sw.week})?`);
    if (!ok) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const deletedTitle = sw.title;
    selectedSwId = null;
    await store.deleteSpecialWeek(sw.id);
    showToast(`Slettede "${deletedTitle}"`);
  });

  // Bind Skemaforslag-bar (kompakt: vises kun som separat fanerække når der findes kladde-forslag)
  const propHost = host.querySelector('#sw-proposals-host');
  const bindSwPageProps = () => bindProposalsBar(host, store, {
    targetKind: 'special',
    targetId: sw.id,
    proposals: swProposals,
    onRerender: () => renderSpecialWeeks(rootContainer, store)
  });
  if (propHost) {
    propHost.innerHTML = renderProposalsBarHtml({
      targetKind: 'special',
      targetId: sw.id,
      proposals: swProposals,
      activeProposalId: activePropId,
      hideWhenEmpty: true
    });
    bindSwPageProps();
  }

  const dayKeysForTpl = customDays
    ? customDays.map(c => c.key)
    : (sw.dayCount === 7 ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'] : ['man', 'tir', 'ons', 'tor', 'fre']);

  const swChecklist = (sem.checklist || []).filter(c =>
    !c.archived && !c.done && !c.targetOfferingId &&
    (checklistItemMatchesWeek(c, sw.week) || (c.sourceType === 'special' && c.sourceId === sw.id))
  );

  const extraBtn = shownSchedule.length === 0
    ? `<button type="button" class="btn btn-outline btn-sm" id="btn-sw-fill-base">🗓️ Basér på Grundskemaet</button>
       <button type="button" class="btn btn-primary btn-sm" id="btn-sw-fill-tpl">⚡ Indsæt ${dayKeysForTpl.length}-dags skabelon</button>`
    : `<button type="button" class="btn btn-outline btn-sm" id="btn-sw-fill-base" title="Indlæs Grundskemaets moduler på disse dage">🗓️ Hent Grundskema</button>`;

  const saveScheduleTarget = async (newSched, silent = false) => {
    if (activeProp) {
      await store.updateScheduleProposal({ targetKind: 'special', targetId: sw.id, proposalId: activeProp.id, updates: { schedule: newSched } }, silent);
    } else {
      await store.updateSpecialWeek(sw.id, { schedule: newSched }, silent);
    }
  };

  mountVisualScheduleEditor(host.querySelector('#sw-vsched-host'), {
    schedule: shownSchedule,
    mode: 'special',
    dayCount: dayKeysForTpl.length,
    customDays,
    travelMeta: { startDate: sw.startDate, startTime: sw.startTime, endDate: sw.endDate, endTime: sw.endTime },
    title: activeProp ? `${sw.title} — ${activeProp.name}` : sw.title,
    subtitle: sw.subtitle || fullDateTimeTxt,
    semesterTitle: sem.title,
    semester: sem,
    weekNum: sw.week,
    teachersList: store.state.teachers,
    weekChecklistItems: swChecklist,
    disruptionPalette: store.getDisruptionPalette(),
    onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
    onResetDisruptionPalette: () => store.resetDisruptionPalette(),
    viggoFallbackPrefix: sw.id,
    onToggleViggoDay: async (vKey, sig) => {
      const synced = await store.toggleViggoDaySync(vKey, sig);
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    },
    onBatchViggoWeek: async (entries, targetState) => {
      await store.setViggoDaysBatch(entries, targetState);
      showToast(targetState ? `🔵 Markerede alle ${entries.length} dage som lagt i Viggo!` : '⚪ Nulstillede Viggo-markering');
    },
    scheduleNotesHtml: sw.scheduleNotes || '',
    scheduleNoteConfig: {
      id: 'rte-sw-sched-note',
      label: '📝 Kort note til ugens skema',
      initialHtml: sw.scheduleNotes || '',
      placeholder: 'Skriv en kort note under skemaet (fx mødetid, transport, påklædning, fælles rammer eller praktisk info — du kan bruge fed, kursiv og punkter)...',
      onSave: (val) => store.updateSpecialWeek(sw.id, { scheduleNotes: val }, true)
    },
    extraActionsHtml: `${swProposals.length === 0 ? renderInlineProposalMenuHtml({ targetKind: 'special', targetId: sw.id }) : ''}${extraBtn}`,
    onAfterRender: () => bindSwPageProps(),
    onChecklistItemPlaced: (chkId, dayKey) => {
      if (!activeProp) {
        store.markChecklistPlacedOnSchedule(chkId, sw.week, dayKey);
        showToast('👌 Krydsede punktet af på Kalendertjeklisten');
      } else {
        showToast('📌 Punkt lagt ind i forslaget (krydses af, når forslaget gøres gældende)');
      }
    },
    onChange: (newSched) => saveScheduleTarget(newSched, false)
  });

  // === BIND MODUL-INDHOLDSPLAN (DAG FOR DAG + MODUL-LINKS) ===
  let modTimer = null;
  let modDirty = false;

  const collectModulePlanUpdates = () => {
    const freshSw = (store.getSemester().specialWeeks || []).find(s => s.id === sw.id) || sw;
    const freshProp = activeProp ? (freshSw.proposals || []).find(p => p.id === activeProp.id) : null;
    const curRaw = freshProp ? (freshProp.schedule || []) : (freshSw.schedule || []);
    const curSched = customDays ? normalizeScheduleForColumns(JSON.parse(JSON.stringify(curRaw)), customDays) : JSON.parse(JSON.stringify(curRaw));

    const domMap = new Map();
    host.querySelectorAll('.sw-mod-card').forEach(card => {
      const bid = card.dataset.bid;
      let mLinks = [];
      try { mLinks = normalizeLinksArray(JSON.parse(card.querySelector('.sw-mod-links-json')?.value || '[]')); } catch { mLinks = []; }
      const ubakEl = card.querySelector('.sw-mod-ubak-inp');
      const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(b => b.dataset.val);
      const extraRaw = (card.querySelector('.sw-mod-extra-inits')?.value || '').trim();
      const extraList = extraRaw ? extraRaw.split(/[,/\s+]+/).map(s => s.trim().toUpperCase()).filter(Boolean) : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])];
      domMap.set(bid, {
        title: (card.querySelector('.sw-mod-title-inp')?.value || '').trim(),
        teachers: mergedTeachers,
        content: card.querySelector('.sw-mod-content-inp')?.value || '',
        links: mLinks,
        ...(ubakEl ? { ubakPct: Number(ubakEl.value || 0) } : {})
      });
    });

    return curSched.map(b => {
      const upd = domMap.get(b.id);
      if (!upd) return b;
      return {
        ...b,
        title: upd.title || b.title,
        teachers: upd.teachers,
        content: upd.content,
        links: upd.links,
        ...(upd.ubakPct !== undefined ? { ubakPct: upd.ubakPct } : {})
      };
    });
  };

  const flushModulesSilent = () => {
    if (!modDirty || !document.body.contains(host)) return;
    clearTimeout(modTimer);
    modDirty = false;
    saveScheduleTarget(collectModulePlanUpdates(), true);
  };
  registerPendingFlush(flushModulesSilent);

  // Fold alle / Åbn alle moduler på temaugen
  host.querySelector('#btn-sw-toggle-fold-all')?.addEventListener('click', (e) => {
    swModAllCollapsed = !swModAllCollapsed;
    swModExplicitCollapsed.clear();
    host.querySelectorAll('.sw-mod-card').forEach(c => c.classList.toggle('is-collapsed', swModAllCollapsed));
    e.currentTarget.textContent = swModAllCollapsed ? '▦ Åbn alle' : '▤ Fold alle';
  });

  host.querySelectorAll('[data-toggle-swmod]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const bid = el.dataset.toggleSwmod;
      const card = host.querySelector(`.sw-mod-card[data-bid="${bid}"]`);
      if (!card) return;
      const next = !card.classList.contains('is-collapsed');
      swModExplicitCollapsed.set(bid, next);
      card.classList.toggle('is-collapsed', next);
    });
  });

  const tMapForMods = new Map(store.state.teachers.map(t => [t.id, t]));
  const syncSwModSummaryDom = (card) => {
    const titleVal = (card.querySelector('.sw-mod-title-inp')?.value || '').trim() || '(Uden titel)';
    const ubakEl = card.querySelector('.sw-mod-ubak-inp');
    const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(b => tMapForMods.get(b.dataset.val)?.initials || b.textContent);
    const extraRaw = (card.querySelector('.sw-mod-extra-inits')?.value || '').trim();
    const extraList = extraRaw ? extraRaw.split(/[,/\s+]+/).map(s => s.trim().toUpperCase()).filter(Boolean) : [];
    const initsTxt = [...new Set([...selectedChips, ...extraList])].join('+') || '—';

    const sTitle = card.querySelector('.sw-sum-title');
    if (sTitle) sTitle.textContent = titleVal;
    const sInits = card.querySelector('.sw-sum-inits');
    if (sInits) sInits.textContent = initsTxt;
    const dInits = card.querySelector('.sw-dc-inits');
    if (dInits) dInits.textContent = initsTxt;
    if (ubakEl) {
      const sUbak = card.querySelector('.sw-sum-ubak');
      const dUbak = card.querySelector('.sw-dc-ubak');
      if (sUbak) sUbak.textContent = `${ubakEl.value || 0}% UBAK`;
      if (dUbak) dUbak.textContent = `${ubakEl.value || 0}% UBAK`;
    }
  };

  host.querySelectorAll('.sw-mod-card').forEach(card => {
    card.querySelectorAll('.btn-toggle-swmod-meta').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        card.querySelector('.sw-mod-meta-drawer')?.classList.toggle('hidden');
      });
    });

    card.querySelectorAll('.sw-mod-tchip').forEach(chip => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('is-on');
        syncSwModSummaryDom(card);
        modDirty = true;
        flushModulesSilent();
      });
    });

    const addSel = card.querySelector('.sw-mod-add-teacher-sel');
    addSel?.addEventListener('change', () => {
      const chosenId = addSel.value;
      if (!chosenId) return;
      const tObj = tMapForMods.get(chosenId);
      addSel.value = '';
      if (!tObj) return;
      // Tilføj som ny aktiv chip i picker-rækken så den kan klikkes til/fra!
      const existing = card.querySelector(`.sw-mod-tchip[data-val="${CSS.escape(tObj.id)}"]`);
      if (existing) {
        existing.classList.add('is-on');
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'init-chip sw-mod-tchip is-on';
        btn.dataset.val = tObj.id;
        btn.title = tObj.name;
        btn.textContent = tObj.initials;
        btn.addEventListener('click', () => {
          btn.classList.toggle('is-on');
          syncSwModSummaryDom(card);
          modDirty = true;
          flushModulesSilent();
        });
        addSel.parentElement.insertBefore(btn, addSel);
      }
      syncSwModSummaryDom(card);
      modDirty = true;
      flushModulesSilent();
    });

    const descTa = card.querySelector('.sw-mod-content-inp');
    descTa?.addEventListener('focus', () => { if (descTa.rows < 2) descTa.rows = 2; });
    descTa?.addEventListener('blur', () => { if (!descTa.value.trim()) descTa.rows = 1; });

    // Auto-gem tekstfelter i modul-indholdsplanen uden at stjæle fokus
    card.querySelectorAll('.sw-mod-title-inp, .sw-mod-ubak-inp, .sw-mod-extra-inits, .sw-mod-content-inp').forEach(inp => {
      inp.addEventListener('input', () => {
        modDirty = true;
        syncSwModSummaryDom(card);
        clearTimeout(modTimer);
        modTimer = setTimeout(flushModulesSilent, 500);
      });
      inp.addEventListener('change', () => {
        if (inp.classList.contains('sw-mod-title-inp') || inp.classList.contains('sw-mod-ubak-inp')) {
          // Ved titel- eller UBAK-skift opdateres det visuelle skema ovenfor også straks
          clearTimeout(modTimer);
          modDirty = false;
          saveScheduleTarget(collectModulePlanUpdates(), false);
        } else {
          flushModulesSilent();
        }
      });
    });

    // 🔗 Modul-links pr. modul i listen
    const linksBox = card.querySelector('.sw-mod-links-box');
    const linksJson = card.querySelector('.sw-mod-links-json');
    const linksChips = card.querySelector('.sw-mod-links-chips');
    const linkAdder = card.querySelector('.sw-mod-link-adder');
    const urlInp = card.querySelector('.sw-mod-url');
    const lblInp = card.querySelector('.sw-mod-lbl');
    const linkBtn = card.querySelector('.sw-mod-link-btn');

    const readMLinks = () => {
      try { return normalizeLinksArray(JSON.parse(linksJson?.value || '[]')); } catch { return []; }
    };
    const writeMLinks = (arr) => {
      const clean = normalizeLinksArray(arr);
      if (linksJson) linksJson.value = JSON.stringify(clean);
      if (linksChips) linksChips.innerHTML = renderLinksChipsHtml(clean, { addMoreTitle: 'Tilføj endnu et link til modulet' });
      if (linkBtn) {
        linkBtn.innerHTML = clean.length > 0 ? `🔗 ${clean.length}` : '🔗';
        linkBtn.classList.toggle('has-links', clean.length > 0);
      }
      const sumLnk = card.querySelector('.sw-sum-links');
      if (sumLnk) {
        sumLnk.textContent = `🔗 ${clean.length}`;
        sumLnk.classList.toggle('hidden', clean.length === 0);
      }
      const adderOpen = linkAdder && !linkAdder.classList.contains('hidden');
      linksBox?.classList.toggle('hidden', clean.length === 0 && !adderOpen);
      modDirty = true;
      flushModulesSilent();
    };
    const openMAdder = () => {
      linksBox?.classList.remove('hidden');
      linkAdder?.classList.remove('hidden');
      urlInp?.focus();
    };
    const closeMAdder = () => {
      linkAdder?.classList.add('hidden');
      if (urlInp) urlInp.value = '';
      if (lblInp) lblInp.value = '';
      if (readMLinks().length === 0) linksBox?.classList.add('hidden');
    };
    const commitMLink = () => {
      let u = (urlInp?.value || '').trim();
      if (!u) return;
      if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
      const lbl = (lblInp?.value || '').trim() || deriveLinkLabel(u);
      if (urlInp) urlInp.value = '';
      if (lblInp) lblInp.value = '';
      linkAdder?.classList.add('hidden');
      writeMLinks([...readMLinks(), { url: u, label: lbl }]);
      showToast(`🔗 Link "${lbl}" føjet til modulet`);
    };

    linkBtn?.addEventListener('click', () => {
      if (linkAdder?.classList.contains('hidden')) openMAdder();
      else closeMAdder();
    });
    card.querySelector('.sw-mod-link-add')?.addEventListener('click', commitMLink);
    card.querySelector('.sw-mod-link-close')?.addEventListener('click', closeMAdder);
    [urlInp, lblInp].forEach(inp => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitMLink(); }
        if (e.key === 'Escape') { e.preventDefault(); closeMAdder(); }
      });
    });
    linksChips?.addEventListener('click', (e) => {
      const rem = e.target.closest('.les-link-remove');
      if (rem) {
        const idx = Number(rem.dataset.lidx);
        writeMLinks(readMLinks().filter((_, i) => i !== idx));
        return;
      }
      if (e.target.closest('.les-link-add-more')) openMAdder();
    });
  });

  // Print A4 Modul-indholdsplan for ugen
  host.querySelector('#btn-print-sw-modules')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const latestSched = collectModulePlanUpdates();
    const st = computeVisualScheduleStats(latestSched, undefined, null, customDays);
    const tMap = new Map(store.state.teachers.map(t => [t.id, t]));
    const leadersTxt = (sw.leaders || []).map(e => tMap.get(e)?.name || e).join(', ') || 'Ikke angivet';
    const wLinks = normalizeLinksArray(sw.links);

    const w = window.open('', '_blank', 'width=980,height=820');
    if (!w) { showToast('Tillad pop-up vinduer for at udskrive.'); return; }
    w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>${escapeHtml(sw.title)} — Modul-indholdsplan</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; }
        .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
        .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .sheet { max-width: 820px; margin: 16px auto; padding: 0 14px; }
        .hdr { border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 12px; }
        h1 { margin: 2px 0 4px; font-size: 21px; }
        .meta { font-size: 12px; color: #475569; }
        .links-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; font-size: 11.5px; margin-bottom: 12px; }
        h3 { margin: 14px 0 6px; font-size: 13.5px; color: #1e3a8a; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 8px; }
        th, td { border-bottom: 1px solid #e2e8f0; padding: 6px 5px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #475569; }
        @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
      </style></head><body>
      <div class="bar no-print"><span>Modul-indholdsplan: ${escapeHtml(sw.title)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · ${escapeHtml(sem.title)}</div>
          <h1>${escapeHtml(sw.icon || '')} ${escapeHtml(sw.title)}</h1>
          <div class="meta"><strong>Tidspunkt:</strong> ${escapeHtml(fullDateTimeTxt)} · <strong>Ansvarlige:</strong> ${escapeHtml(leadersTxt)} · <strong>UV-timer:</strong> ${st.hours} t. (${st.ubakPct}% UBAK)</div>
        </div>
        ${wLinks.length ? `<div class="links-box"><strong>🔗 Dokumenter & links til ugen:</strong> ${wLinks.map(l => `${escapeHtml(l.label)} (${escapeHtml(l.url)})`).join(' · ')}</div>` : ''}
        ${(sw.scheduleNotes && sw.scheduleNotes.replace(/<[^>]*>/g, '').trim()) ? `<div class="links-box"><strong>📝 Note til skemaet:</strong><div>${sanitizeHtmlBasic(sw.scheduleNotes)}</div></div>` : ''}
        ${dayColumns.map(col => {
          const mods = latestSched.filter(b => b.type !== 'pause' && b.day === col.key).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
          if (!mods.length) return '';
          const dh = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
          return `
            <h3>${escapeHtml(dh)}</h3>
            <table>
              <thead><tr><th style="width:82px;">Tid</th><th style="width:190px;">Modul</th><th style="width:72px;">Lærere</th><th>Indholdsplan & Links</th><th style="width:52px;">UBAK</th></tr></thead>
              <tbody>
                ${mods.map(m => {
                  const ml = normalizeLinksArray(m.links);
                  return `<tr>
                    <td><strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong></td>
                    <td><strong>${escapeHtml(m.title)}</strong>${m.note ? `<div style="color:#475569;font-size:11px;">${escapeHtml(m.note)}</div>` : ''}</td>
                    <td>${escapeHtml(m.content || '—')}${ml.length ? `<div style="margin-top:3px;font-size:11px;color:#0369a1;">🔗 ${ml.map(x => `${escapeHtml(x.label)}`).join(' · ')}</div>` : ''}</td>
                    <td>${m.type === 'undervisning' ? `${m.ubakPct ?? 0}%` : 'Samvær'}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          `;
        }).join('')}
      </div></body></html>`);
    w.document.close();
  });

  host.querySelector('#btn-sw-fill-base')?.addEventListener('click', async () => {
    if (shownSchedule.length > 0 && !confirm('Vil du indlæse Grundskemaet her?\n\n(Tip: Brug "+ Nyt skemaforslag" ovenfor, hvis du vil lave et udkast baseret på Grundskemaet uden at røre det nuværende skema).')) {
      return;
    }
    if (activeProp) {
      await store.loadBaseScheduleIntoProposal({ targetKind: 'special', targetId: sw.id, proposalId: activeProp.id });
    } else {
      await store.applyBaseScheduleToSpecialWeek(sw.id);
    }
    showToast('🗓️ Grundskema indlæst!');
  });

  host.querySelector('#btn-sw-fill-tpl')?.addEventListener('click', async () => {
    const tpl = [];
    dayKeysForTpl.forEach((dk, i) => {
      tpl.push({ id: `t1-${i}`, day: dk, title: 'Morgenmad', start: '07:30', end: '08:15', color: '#e2e8f0', textColor: '#334155', type: 'pause', ubakPct: 0, note: '' });
      tpl.push({ id: `t2-${i}`, day: dk, title: 'Formiddagsmodul', start: '09:00', end: '12:00', color: '#2563eb', textColor: '#ffffff', type: 'undervisning', ubakPct: 55, note: '', content: '', links: [] });
      tpl.push({ id: `t3-${i}`, day: dk, title: 'Frokost', start: '12:00', end: '12:45', color: '#e2e8f0', textColor: '#334155', type: 'pause', ubakPct: 0, note: '' });
      tpl.push({ id: `t4-${i}`, day: dk, title: 'Eftermiddagsmodul', start: '13:30', end: '16:00', color: '#22c55e', textColor: '#ffffff', type: 'undervisning', ubakPct: 55, note: '', content: '', links: [] });
      tpl.push({ id: `t5-${i}`, day: dk, title: 'Aftensamling / Fællesskab', start: '19:30', end: '21:00', color: '#7c3aed', textColor: '#ffffff', type: 'samvaer', ubakPct: 100, note: '', content: '', links: [] });
    });
    await saveScheduleTarget(tpl, false);
    showToast(`${dayKeysForTpl.length}-dags skabelon indsat!`);
  });
}
