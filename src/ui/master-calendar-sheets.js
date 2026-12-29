/**
 * Afdelinger på tværs-tabel (Sheets-visning) og Viggo-prikstatus udskilt fra src/ui/master-calendar.js.
 */
import { getCalendarTrackItems } from '../domain/calendar-day-items.js';
import { getIsoWeekNumber } from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { createCalendarPlanBridgeIndex, resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { escapeHtml } from './utils.js';

const MONTH_NAMES = [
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
const WD_SHORT = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];

export function getViggoDotState(trackItem, isoDate) {
  if (!trackItem || trackItem._cleared || !(trackItem.title || '').trim()) {
    return { show: false, status: 'none' };
  }
  const normSt = normalizeCalendarStatus(trackItem.status, trackItem.title);
  const isSynced = Boolean(trackItem.viggo?.synced);
  if (normSt === 'proposal' && !isSynced) {
    return { show: false, status: 'none' };
  }
  if (!isSynced) return { show: true, status: 'pending' };
  const curSig = `${isoDate}|${(trackItem.title || '').trim()}|${trackItem.time || ''}`;
  if (trackItem.viggo?.sig && trackItem.viggo.sig !== curSig) {
    return { show: true, status: 'changed' };
  }
  return { show: true, status: 'synced', by: trackItem.viggo?.by || '' };
}

function renderSheetsRowStatusChipHtml(iso, track, normSt) {
  if (normSt === 'proposal') {
    return `<button type="button" class="mcal-status-chip is-prop btn-mcal-cycle-st" data-iso="${iso}" data-track="${track}" title="Status: 💡 Forslag — klik for at ændre til ☑️ Planlagt">💡 Forslag</button>`;
  }
  return '';
}

export function renderSheetsTableHtml(visibleDates, cal, holidayMap, store, bridgeIdx = null) {
  const effBridgeIdx = bridgeIdx || createCalendarPlanBridgeIndex(store.state.semesters);
  if (visibleDates.length === 0) {
    return `
      <div class="card empty-box">
        <div style="margin-bottom:.5rem;">Ingen dage matcher de valgte filtre i perioden.</div>
        <button type="button" class="btn btn-sm btn-outline" data-filter-all="1">↺ Tænd alle kategorier &amp; stadier</button>
      </div>
    `;
  }

  const proposalsByDate = new Map();
  for (const p of cal.proposals || []) {
    if (p.suggestedDate) {
      if (!proposalsByDate.has(p.suggestedDate)) proposalsByDate.set(p.suggestedDate, []);
      proposalsByDate.get(p.suggestedDate).push(p);
    }
  }

  let lastMonthKey = '';

  return `
    <div class="card mcal-sheets-card">
      <div class="mcal-sheets-scroll">
        <table class="mcal-table" id="mcal-sheets-table">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">Uge</th>
              <th style="width:128px;">Dag &amp; Dato</th>
              <th class="th-track-vih" style="min-width:265px;">🔵 VIH (Højskolen)</th>
              <th class="th-track-vies" style="min-width:225px;">🟠 VIES (Efterskolen)</th>
              <th class="th-track-kursus" style="min-width:170px;">🟣 KURSUS</th>
              <th style="min-width:185px;">⚠️ Aftale / Koordinering</th>
            </tr>
          </thead>
          <tbody>
            ${visibleDates
              .map((iso) => {
                const [yr, mo, dy] = iso.split('-').map(Number);
                const dow = new Date(Date.UTC(yr, mo - 1, dy)).getUTCDay();
                const isWeekend = dow === 0 || dow === 6;
                const isMonday = dow === 1;
                const wkNum = getIsoWeekNumber(iso);
                const monthKey = `${yr}-${mo}`;
                const showMonthHeader = monthKey !== lastMonthKey;
                lastMonthKey = monthKey;

                const holName = holidayMap.get(iso) || '';
                const dObj = cal.days?.[iso] || {};
                const vihAll = getCalendarTrackItems(dObj, 'vih');
                const viesAll = getCalendarTrackItems(dObj, 'vies');
                const kursusAll = getCalendarTrackItems(dObj, 'kursus');
                const vih = vihAll[0] || null;
                const vies = viesAll[0] || null;
                const kursus = kursusAll[0] || null;
                const vihExtras = vihAll.slice(1);
                const viesExtras = viesAll.slice(1);
                const kursusExtras = kursusAll.slice(1);
                const coordNote = dObj.coordNote || '';

                const vihSt = vih ? normalizeCalendarStatus(vih.status, vih.title) : 'confirmed';
                const viesSt = vies ? normalizeCalendarStatus(vies.status, vies.title) : 'confirmed';
                const catMeta = vih
                  ? CALENDAR_CATEGORIES[vih.category] || CALENDAR_CATEGORIES.faellesskab
                  : null;
                const vihViggo = getViggoDotState(vih, iso);
                const viesViggo = getViggoDotState(vies, iso);
                const planConn = resolveIsoPlanConnection(effBridgeIdx, iso, vih);

                const monthSepRow = showMonthHeader
                  ? `
                <tr class="mcal-month-divider">
                  <td colspan="6">${escapeHtml(MONTH_NAMES[mo - 1])} ${yr}</td>
                </tr>
              `
                  : '';

                return `${monthSepRow}
                <tr class="mcal-day-row ${isWeekend ? 'is-wknd' : ''} ${isMonday ? 'is-mon-top' : ''} ${holName ? 'is-hol-row' : ''}" data-iso="${iso}">
                  <td class="mcal-wk-cell">
                    ${isMonday || showMonthHeader ? `<span class="mcal-wk-badge">U${wkNum}</span>` : ''}
                  </td>
                  <td class="mcal-date-cell">
                    <div class="mcal-date-line">
                      <span class="mcal-wd">${WD_SHORT[dow]}</span>
                      <span class="mcal-dm">${String(dy).padStart(2, '0')}/${String(mo).padStart(2, '0')}</span>
                    </div>
                    ${holName ? `<div class="mcal-hol-pill" title="${escapeHtml(holName)}">🎉 ${escapeHtml(holName)}</div>` : ''}
                  </td>

                  <!-- 🔵 VIH CELLE -->
                  <td class="mcal-input-td is-vih ${vih ? `is-cell-${vihSt}` : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vih"
                             value="${escapeHtml(vih?.title || '')}"
                             placeholder="${planConn.hasPlanLink && !vih ? `(${escapeHtml(`${planConn.badgeIcon} ${planConn.label}`.trim())})` : ''}" />
                      <div class="mcal-cell-addons">
                        ${vih ? renderSheetsRowStatusChipHtml(iso, 'vih', vihSt) : ''}
                        ${vih && vih.audience === 'staff' ? '<span class="mcal-st-tag" title="Kun Lærere / Personale">👥</span>' : ''}
                        ${catMeta ? `<span class="mcal-cat-dot" style="background:${catMeta.bg};color:${catMeta.fg};" title="${escapeHtml(catMeta.label)}">${escapeHtml(catMeta.short)}</span>` : ''}
                        ${
                          planConn.hasPlanLink && !store.isCalendarOnlyUser()
                            ? planConn.kind === 'special_week' && planConn.specialWeekId
                              ? `<button type="button" class="mcal-plan-link btn-mcal-jump-sw" data-sem="${escapeHtml(planConn.semesterId)}" data-swid="${escapeHtml(planConn.specialWeekId)}" title="Koblet til ${escapeHtml(planConn.label)} — klik for at åbne forløb">🔗</button>`
                              : `<button type="button" class="mcal-plan-link btn-mcal-jump-wk" data-sem="${escapeHtml(planConn.semesterId)}" data-wk="${planConn.weekNum}" title="Koblet i Uge ${planConn.weekNum}-skema (${escapeHtml(planConn.label)}) — klik for at åbne ugeskema">🔗</button>`
                            : planConn.needsPlanLinkHint && !store.isCalendarOnlyUser()
                              ? `<button type="button" class="mcal-plan-link btn-mcal-open-detail" data-iso="${iso}" data-track="vih" title="Står kun i kalenderen — klik for at koble til særforløb eller ugeskema">🔸</button>`
                              : ''
                        }
                        ${
                          vihViggo.show
                            ? `
                          <button type="button" class="viggo-pill-btn ${vihViggo.status === 'synced' ? 'is-synced' : vihViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vih" title="${vihViggo.status === 'synced' ? `✓ Sat i Viggo (${vihViggo.by || 'OK'}) — klik for at fjerne markering` : vihViggo.status === 'changed' ? '⚠️ Ændret efter Viggo — klik for at bekræfte opdateret i Viggo' : 'Ikke sat i Viggo endnu — klik for at markere som sat i Viggo'}">${vihViggo.status === 'synced' ? '✓ Viggo' : vihViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        `
                            : ''
                        }
                        ${vih ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vih" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        ${vih ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vih" data-create-new="1" title="Tilføj endnu et kalenderpunkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vih" title="Redigér punkt, kategori, flerdages-spænd &amp; Indholdsplan">⚙️</button>
                      </div>
                    </div>
                    ${vihExtras
                      .map((ex) => {
                        const exCat = CALENDAR_CATEGORIES[ex.category] || CALENDAR_CATEGORIES.faellesskab;
                        return `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="vih" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}" style="background:${exCat.bg};color:${exCat.fg};" title="Klik for at redigere dette punkt">${ex.audience === 'staff' ? '👥 ' : ''}${escapeHtml(ex.title)}${ex.time ? ` (${escapeHtml(ex.time)})` : ''} ✎</button></div>`;
                      })
                      .join('')}
                    ${(proposalsByDate.get(iso) || [])
                      .map(
                        (pr) => `
                      <div class="mcal-inline-prop-strip">
                        <span>💡 <strong>Forslag i bakken:</strong> ${escapeHtml(pr.title)}${pr.targetWindow ? ` <span class="muted">(${escapeHtml(pr.targetWindow)})</span>` : ''}</span>
                        <span style="display:inline-flex;gap:4px;">
                          <button type="button" class="btn-tiny-prop btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="planned" title="Læg i arbejdsplanen som Planlagt">📅 Planlæg</button>
                          <button type="button" class="btn-tiny-prop is-ok btn-inline-approve-prop" data-id="${escapeHtml(pr.id)}" data-iso="${iso}" data-st="confirmed" title="Fastlæg direkte på denne dato">✅ Fastlæg</button>
                        </span>
                      </div>
                    `
                      )
                      .join('')}
                  </td>

                  <!-- 🟠 VIES CELLE -->
                  <td class="mcal-input-td is-vies ${vies ? `is-cell-${viesSt}` : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="vies"
                             value="${escapeHtml(vies?.title || '')}" />
                      <div class="mcal-cell-addons">
                        ${vies ? renderSheetsRowStatusChipHtml(iso, 'vies', viesSt) : ''}
                        ${
                          viesViggo.show
                            ? `
                          <button type="button" class="viggo-pill-btn ${viesViggo.status === 'synced' ? 'is-synced' : viesViggo.status === 'changed' ? 'is-changed' : 'is-pending'} btn-mcal-viggo" data-iso="${iso}" data-track="vies" title="${viesViggo.status === 'synced' ? '✓ Sat i Viggo (VIES)' : 'Klik når sat i Viggo (VIES)'}">${viesViggo.status === 'synced' ? '✓ Viggo' : viesViggo.status === 'changed' ? '⚠ Viggo' : '○ Viggo'}</button>
                        `
                            : ''
                        }
                        ${vies ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="vies" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        ${vies ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vies" data-create-new="1" title="Tilføj endnu et VIES-punkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="vies" title="Flerdages-spænd &amp; detaljer for VIES">⚙️</button>
                      </div>
                    </div>
                    ${viesExtras.map((ex) => `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="vies" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}">${escapeHtml(ex.title)} ✎</button></div>`).join('')}
                  </td>

                  <!-- 🟣 KURSUS CELLE -->
                  <td class="mcal-input-td is-kursus">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="kursus"
                             value="${escapeHtml(kursus?.title || '')}" />
                      <div class="mcal-cell-addons">
                        ${kursus ? `<button type="button" class="mcal-filldown-btn" data-iso="${iso}" data-field="kursus" title="Gentag til næste dag (Alt+PilNed)">↧</button>` : ''}
                        ${kursus ? `<button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" data-create-new="1" title="Tilføj endnu et Kursus-punkt på denne dato">➕</button>` : ''}
                        <button type="button" class="mcal-cog-btn btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" title="Flerdages-spænd &amp; detaljer for Kursus">⚙️</button>
                      </div>
                    </div>
                    ${kursusExtras.map((ex) => `<div class="mcal-extra-chip-row"><button type="button" class="mcal-extra-item-chip btn-mcal-open-detail" data-iso="${iso}" data-track="kursus" data-item-id="${escapeHtml(ex.id || '')}" data-item-title="${escapeHtml(ex.title)}">${escapeHtml(ex.title)} ✎</button></div>`).join('')}
                  </td>

                  <!-- ⚠️ AFTALE / KOORDINERING CELLE -->
                  <td class="mcal-input-td is-coord ${coordNote ? 'has-coord-note' : ''}">
                    <div class="mcal-cell-box">
                      <input type="text"
                             class="mcal-cell-inp"
                             data-iso="${iso}"
                             data-field="coordNote"
                             value="${escapeHtml(coordNote)}"
                             placeholder="..." />
                    </div>
                  </td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
