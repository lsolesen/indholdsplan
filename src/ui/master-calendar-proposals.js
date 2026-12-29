/**
 * Sideordnet forslagsbakke og dato-konfliktoverblik udskilt fra src/ui/master-calendar.js.
 */
import { formatDanishDate } from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { escapeHtml } from './utils.js';

export function renderProposalsDrawerHtml(proposals, cal, holidayMap, calUiState) {
  return `
    <aside class="card mcal-drawer">
      <div class="section-head" style="margin-bottom:.55rem;">
        <div>
          <h2 style="margin:0;font-size:1rem;">💡 Forslagsbakke (${proposals.length})</h2>
          <p class="muted small" style="margin:.15rem 0 0;">Uplacerede idéer (fx <em>På scenen</em>, fagdage) — tjek VIES/Kursus og sæt dem ind som <strong>📅 Planlagt</strong> eller <strong>✅ Fastlagt</strong>.</p>
        </div>
        <button type="button" class="modal-close-corner" id="btn-close-prop-drawer" title="Luk bakke">✕</button>
      </div>

      <form id="mcal-add-prop-form" class="stack-form mcal-prop-form">
        <div style="display:grid;grid-template-columns:1fr 130px;gap:.4rem;">
          <input type="text" name="title" placeholder="Forslag (fx Musik på scenen)..." required />
          <select name="category">
            ${Object.values(CALENDAR_CATEGORIES)
              .map(
                (c) =>
                  `<option value="${c.id}" ${c.id === 'scene_kultur' ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 132px;gap:.4rem;">
          <input type="text" name="targetWindow" placeholder="Ønsket periode (fx Maj · torsdag aften)" />
          <input type="date" name="suggestedDate" value="${escapeHtml(calUiState.startDate)}" title="Evt. foreslået dato" />
        </div>
        <input type="text" name="notes" placeholder="Kort note / sal / tovholder..." />
        <button type="submit" class="btn btn-primary btn-sm">+ Læg i forslagsbakken</button>
      </form>

      <div class="mcal-prop-list">
        ${
          proposals.length === 0
            ? '<div class="empty-box" style="padding:.85rem;">Ingen uplacerede forslag i bakken lige nu.</div>'
            : proposals
                .map((p) => {
                  const cat = CALENDAR_CATEGORIES[p.category] || CALENDAR_CATEGORIES.scene_kultur;
                  const isPlacing = calUiState.placingProposalId === p.id;
                  const checkIso = p.suggestedDate || calUiState.startDate;
                  const daySnap = cal.days?.[checkIso] || {};
                  const hol = holidayMap.get(checkIso) || '';

                  return `
            <div class="mcal-prop-card" data-propid="${escapeHtml(p.id)}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:.4rem;">
                <div>
                  <span class="badge" style="background:${cat.bg};color:${cat.fg};">${escapeHtml(cat.label)}</span>
                  <div style="font-weight:800;margin-top:.25rem;">${escapeHtml(p.title)}</div>
                  ${p.targetWindow ? `<div class="small muted">🎯 ${escapeHtml(p.targetWindow)}</div>` : ''}
                  ${p.notes ? `<div class="small muted" style="margin-top:2px;">${escapeHtml(p.notes)}</div>` : ''}
                </div>
                <button type="button" class="btn-icon-subtle btn-del-mcal-prop" data-id="${escapeHtml(p.id)}" title="Slet forslag">×</button>
              </div>

              <div style="margin-top:.5rem;display:flex;gap:.35rem;">
                <button type="button" class="btn btn-sm btn-outline btn-toggle-place-prop" data-id="${escapeHtml(p.id)}">
                  ${isPlacing ? 'Luk datovalg ▴' : '📅 Tjek dato &amp; placer ▾'}
                </button>
              </div>

              ${
                isPlacing
                  ? `
                <div class="mcal-place-box" data-id="${escapeHtml(p.id)}">
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:.35rem;">
                    <label class="small">Fra dato
                      <input type="date" class="mp-start-date" value="${escapeHtml(checkIso)}" />
                    </label>
                    <label class="small">Til dato
                      <input type="date" class="mp-end-date" value="${escapeHtml(checkIso)}" />
                    </label>
                  </div>
                  <div class="mp-conflict-preview">
                    ${renderDateConflictMiniHtml(checkIso, daySnap, hol)}
                  </div>
                  <div style="display:flex;gap:.35rem;margin-top:.4rem;">
                    <button type="button" class="btn btn-sm btn-outline btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="planned" style="flex:1;">📅 Planlæg</button>
                    <button type="button" class="btn btn-sm btn-primary btn-commit-place-prop" data-id="${escapeHtml(p.id)}" data-st="confirmed" style="flex:1;">✅ Fastlæg</button>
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
    </aside>
  `;
}

export function renderDateConflictMiniHtml(iso, daySnap, hol) {
  const vih = !daySnap?.vih?._cleared && daySnap?.vih?.title ? daySnap.vih.title : '';
  const vies = !daySnap?.vies?._cleared && daySnap?.vies?.title ? daySnap.vies.title : '';
  const kursus = !daySnap?.kursus?._cleared && daySnap?.kursus?.title ? daySnap.kursus.title : '';
  if (!vih && !vies && !kursus && !hol) {
    return `<div class="small" style="color:var(--color-ok-text);">✓ ${escapeHtml(formatDanishDate(iso))} er helt fri på både VIH, VIES og Kursus.</div>`;
  }
  return `
    <div class="small" style="display:flex;flex-direction:column;gap:2px;">
      <strong>På ${escapeHtml(formatDanishDate(iso))} ligger der:</strong>
      ${hol ? `<span style="color:var(--color-bad-text);">🎉 Helligdag: ${escapeHtml(hol)}</span>` : ''}
      ${vih ? `<span style="color:var(--color-brand-700);">🔵 VIH: ${escapeHtml(vih)}</span>` : ''}
      ${vies ? `<span style="color:var(--color-warn-text);">🟠 VIES: ${escapeHtml(vies)}</span>` : ''}
      ${kursus ? `<span style="color:var(--color-text-secondary);">🟣 Kursus: ${escapeHtml(kursus)}</span>` : ''}
    </div>
  `;
}
