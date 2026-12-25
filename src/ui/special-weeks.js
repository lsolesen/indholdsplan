import { presenceService } from '../data/presence-service.js';
import {
  buildDateRangeColumns,
  checklistItemMatchesWeek,
  computeVisualScheduleStats,
  formatDanishDate,
  formatSpecialDateTimeSpan,
  getWeekDatesMap,
  isCompleteIsoDate,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { summarizeSpecialWeekCalendarSync } from '../domain/calendar-plan-bridge.js';
import { CALENDAR_STATUS_META, inferSemesterCalendarRange } from '../domain/calendar-status.js';
import {
  inferPrimaryWeekForDateRange,
  resolveSpecialWeekNumberOnMetaEdit
} from '../domain/special-week-dates.js';
import { summarizeSubTracksHoursAndUbak } from '../domain/special-week-tracks.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import {
  bindProposalsBar,
  createProposalFromImportedSchedule,
  getSelectedProposalId,
  promptAndCreateScheduleProposal,
  renderProposalsBarHtml
} from './proposals-bar.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { openSpecialWeekShareModal } from './share-modal.js';
import {
  bindSpecialWeekSubTracksEvents,
  promptAndCreateSubTrack,
  renderSpecialWeekSubTracksBarHtml,
  resolveActiveSpecialWeekTrackContext,
  setSelectedSpecialWeekSubTrack
} from './special-week-tracks-bar.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import { bindTouchpointsWidget, renderTouchpointsCardHtml } from './touchpoints-widget.js';
import { escapeHtml, fdStr, showToast, showUndoToast, teacherNames } from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

let selectedSwId = null;
let overviewCollapsed = false;
let swModAllCollapsed = false;
const swModExplicitCollapsed = new Map();
const swMetaOpenMap = new Map();
/** @type {string | null} */
let pendingSwMetaFocusName = null;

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
const STD_DAYS_7 = [...STD_DAYS_5, { key: 'lor', label: 'Lørdag' }, { key: 'son', label: 'Søndag' }];

export function selectSpecialWeekInView(swId) {
  if (swId) selectedSwId = swId;
}

function shortSwLabel(title) {
  return (
    String(title || '')
      .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
      .replace(/\s*\((Rejseuge|Hjemmespor|Temauge|Omlagt[^)]*|Forberedelse[^)]*|Alternativt[^)]*)\)\s*$/i, '')
      .trim() || title
  );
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
  if ((!selectedSwId || !list.some((s) => s.id === selectedSwId)) && list.length > 0) {
    selectedSwId = list[0].id;
  }
  const activeIdx = list.findIndex((s) => s.id === selectedSwId);
  const active = activeIdx >= 0 ? list[activeIdx] : list[0];

  const statsBySw = new Map(
    list.map((sw) => {
      const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
      const trkSum = summarizeSubTracksHoursAndUbak(sw.schedule || [], sw.subTracks, (sched) =>
        computeVisualScheduleStats(sched, undefined, null, cDays)
      );
      return [
        sw.id,
        { hours: trkSum.avgHours, ubakPct: trkSum.worstUbakPct, trackCount: trkSum.trackSummaries.length }
      ];
    })
  );
  const plannedCount = list.filter(
    (sw) =>
      (statsBySw.get(sw.id)?.hours || 0) > 0 ||
      (sw.schedule || []).length > 0 ||
      (sw.subTracks || []).some((t) => (t.schedule || []).length > 0)
  ).length;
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

    ${
      list.length === 0
        ? `
      <div class="card empty-box">
        Ingen rejser, temauger eller særlige dage oprettet endnu.
      </div>
    `
        : `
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

        ${
          !overviewCollapsed
            ? `
          <div class="sw-overview-grid">
            ${list
              .map((sw) => {
                const st = statsBySw.get(sw.id) || { hours: 0, ubakPct: 0 };
                const hasSched = st.hours > 0 || (sw.schedule || []).length > 0;
                const isSel = active && sw.id === active.id;
                const cm = getCatMeta(sw.category);
                const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
                const daysBadge = cDays ? `${cDays.length}d` : `${sw.dayCount || 5}d`;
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
                    <span class="sw-pill-nights">${[
                      sw.overnightNights > 0 ? `${sw.overnightNights} overnat.` : '',
                      st.trackCount > 0 ? `${st.trackCount} spor` : '',
                      linkCnt > 0 ? `🔗 ${linkCnt}` : ''
                    ]
                      .filter(Boolean)
                      .join(' · ')}</span>
                  </div>
                </button>
              `;
              })
              .join('')}
          </div>
        `
            : ''
        }
      </div>

      <div id="sw-main-host"></div>
    `
    }
  `;

  container.querySelectorAll('.sw-pill').forEach((btn) => {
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
    const wk = inferPrimaryWeekForDateRange(sDate, eDate, 15).primaryWeek || 15;
    const cols = buildDateRangeColumns(sDate, eDate);
    const created = await store.addSpecialWeek({
      week: wk,
      startDate: sDate,
      endDate: eDate,
      startTime: '08:30',
      endTime: '15:30',
      category: 'saerlig_dag',
      icon: '⭐',
      title: title.trim(),
      subtitle:
        sDate === eDate ? formatDanishDate(sDate) : `${formatDanishDate(sDate)} – ${formatDanishDate(eDate)}`,
      dayCount: cols ? cols.length : 1,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: 0,
      purpose: '',
      internalNotes: '',
      links: []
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
      week: wk,
      startDate: '',
      endDate: '',
      startTime: isRejse ? '06:00' : '08:30',
      endTime: isRejse ? '21:00' : '15:30',
      category: isRejse ? 'rejseuge' : 'temauge',
      icon: isRejse ? '✈️' : '🎭',
      title: title.trim(),
      subtitle: '',
      dayCount: isRejse ? 7 : 5,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: 0,
      purpose: '',
      internalNotes: '',
      links: []
    });
    selectedSwId = created.id;
    showToast(`Oprettede "${created.title}"`);
  });

  if (active) {
    renderActiveSw(container, container.querySelector('#sw-main-host'), store, sem, active);
  }
}

function renderActiveSw(rootContainer, host, store, sem, sw) {
  presenceService.updateLocalContext({ semId: sem.id, view: 'special', entityId: sw.id });
  const cm = getCatMeta(sw.category);
  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);
  const weekLinks = normalizeLinksArray(sw.links);
  const metaIsOpen = Boolean(swMetaOpenMap.get(sw.id));
  const fallbackWeekMon = getWeekDatesMap(sem, sw.week)?.man || sem.startDate || '';
  const hasInvalidDateOrder = Boolean(sw.startDate && sw.endDate && sw.endDate < sw.startDate);
  const rangeAnalysis =
    isCompleteIsoDate(sw.startDate) && isCompleteIsoDate(sw.endDate) && !hasInvalidDateOrder
      ? inferPrimaryWeekForDateRange(sw.startDate, sw.endDate, sw.week)
      : null;
  const spansMultipleWeeks = Boolean(rangeAnalysis && rangeAnalysis.spannedWeeks.length > 1);
  const weekDiffersFromMajority = Boolean(
    spansMultipleWeeks && rangeAnalysis.primaryWeek && Number(sw.week) !== rangeAnalysis.primaryWeek
  );

  const masterCal = store.getMasterCalendar();
  const calSyncReport =
    sw.category !== 'hjemmespor'
      ? summarizeSpecialWeekCalendarSync(sw, masterCal?.days, masterCal?.holidays || [])
      : null;
  const domCalMeta = calSyncReport?.dominantStatus
    ? CALENDAR_STATUS_META[calSyncReport.dominantStatus]
    : null;

  // Kompakte samhus-chips (VIES / Kursus / Aftaler) integreres direkte i topboksens lukkede/åbne linje — intet separat Semesterkalender-kort!
  const houseInlineChips = [];
  if (calSyncReport && calSyncReport.hasDates) {
    const uniqVies = [...new Set(calSyncReport.viesOverlaps.map((v) => v.label))];
    const uniqKursus = [...new Set(calSyncReport.kursusOverlaps.map((k) => k.label))];
    if (uniqVies.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-vies" title="Samtidig på 🟠 VIES: ${escapeHtml(calSyncReport.viesOverlaps.map((v) => `${formatDanishDate(v.date)} ${v.label}`).join(' · '))}">🟠 VIES: ${escapeHtml(uniqVies.slice(0, 2).join(', '))}${uniqVies.length > 2 ? '…' : ''}</span>`
      );
    }
    if (uniqKursus.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-kursus" title="Samtidig på 🟣 Kursus: ${escapeHtml(calSyncReport.kursusOverlaps.map((k) => `${formatDanishDate(k.date)} ${k.label}`).join(' · '))}">🟣 Kursus: ${escapeHtml(uniqKursus.slice(0, 2).join(', '))}${uniqKursus.length > 2 ? '…' : ''}</span>`
      );
    }
    if (calSyncReport.coordNotes.length > 0) {
      houseInlineChips.push(
        `<span class="chip sw-cb-chip is-coord" title="${escapeHtml(calSyncReport.coordNotes.map((c) => `${formatDanishDate(c.date)}: ${c.label}`).join(' · '))}">⚠️ Aftale i huset</span>`
      );
    }
  }

  host.innerHTML = `
    <div class="course-page">
      <!-- 1. KOMPAKT STAMDATA-BOKS MED INTEGRERET KALENDER-MENU (⋯) & FAST ^ I ØVERSTE HØJRE HJØRNE -->
      <details class="card collapsible-card" id="sw-meta-details" ${metaIsOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title" id="sw-sum-title">${escapeHtml(sw.icon || '📌')} ${escapeHtml(sw.title)}</span>
            <span class="chip">Uge ${sw.week}</span>
            <span class="chip">${cm.label}</span>
            <span class="chip sw-dt-summary-chip">🕒 ${escapeHtml(fullDateTimeTxt)}</span>
            ${sw.overnightNights > 0 ? `<span class="chip">${sw.overnightNights} overnat.</span>` : ''}
            ${teacherNames(sw.leaders, store.state.teachers)}
            ${houseInlineChips.join('')}
          </div>

          <div class="summary-right-tools">
            ${renderLivePresenceHostHtml({ semId: sem.id, view: 'special', entityId: sw.id })}
            <button type="button"
                    class="btn btn-sm ${sw.studentShare?.enabled ? 'btn-primary' : 'btn-outline'} sw-share-top-btn"
                    id="btn-sw-open-student-share"
                    title="Del skemaet med eleverne via QR-kode og direkte mobil-link (uden login)">
              📱 ${sw.studentShare?.enabled ? 'Delt med elever ✓' : 'Del med elever'}
            </button>
            <div class="more-menu-wrap" id="sw-meta-more-wrap">
              <button type="button" class="summary-more-btn" id="btn-sw-meta-more" title="Semesterkalender & flere valg for forløbet" aria-label="Flere valg for forløbet">⋯</button>
              <div class="more-menu-dropdown is-right hidden" id="sw-meta-more-dropdown">
                ${
                  calSyncReport && calSyncReport.hasDates
                    ? `
                  <button type="button" class="more-menu-item" id="btn-sw-open-in-mcal">
                    <span>🗓️ Se datoer i Halvårskalender →</span>
                    <small>${calSyncReport.vihSyncedCount}/${calSyncReport.dateCount} dage i kalenderen${domCalMeta ? ` · ${domCalMeta.shortLabel}` : ''}</small>
                  </button>
                  <button type="button" class="more-menu-item" id="btn-sw-sync-to-mcal">
                    <span>↻ Opdatér titel &amp; datoer i kalender</span>
                    <small>Synkroniserer forløbet til Semesterkalenderen</small>
                  </button>
                  <div class="more-menu-sep"></div>
                `
                    : ''
                }
                <button type="button" class="more-menu-item is-danger-item" id="btn-delete-sw-top">
                  <span>🗑 Slet dette forløb</span>
                </button>
              </div>
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </div>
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
                <input type="date" name="startDate" value="${escapeHtml(sw.startDate || '')}" data-picker-default="${escapeHtml(fallbackWeekMon)}" />
              </label>
              <label>Start-tid
                <input type="time" name="startTime" value="${escapeHtml(sw.startTime || '')}" />
              </label>
            </div>

            <div class="sw-datetime-pair">
              <label>Slutdato / Hjemkomstdag
                <input type="date" name="endDate" value="${escapeHtml(sw.endDate || '')}" data-picker-anchor="startDate" data-picker-default="${escapeHtml(sw.startDate || fallbackWeekMon)}" />
              </label>
              <label>Slut-tid
                <input type="time" name="endTime" value="${escapeHtml(sw.endTime || '')}" />
              </label>
            </div>

            <label>Undertitel på print (valgfri)
              <input type="text" name="subtitle" value="${escapeHtml(sw.subtitle || '')}" placeholder="Fx Ons 16/6 kl. 06:00 – Lør 19/6 kl. 23:30" />
            </label>
          </div>

          ${hasInvalidDateOrder ? '<div class="sw-date-order-warn">⚠️ Slutdato ligger før startdato — ret én af datoerne, så ugedagene i skemaet kan dannes.</div>' : ''}
          ${!sw.startDate || !sw.endDate ? '<div class="sw-week-span-info">📅 Tip: Angiv start- og slutdato, så det er de præcise kalenderdatoer (og ikke kun ugenummeret), der afgør specialskema og faglektioner.</div>' : ''}
          ${
            weekDiffersFromMajority
              ? `
            <div class="sw-week-mismatch-banner">
              <span>💡 Datoerne spænder over uge ${escapeHtml(rangeAnalysis.spannedWeeks.join('–'))}, men flest hverdage (${rangeAnalysis.primaryWeekWeekdays}) ligger i <strong>Uge ${rangeAnalysis.primaryWeek}</strong>.</span>
              <button type="button" class="btn btn-sm btn-primary" id="btn-sw-fix-primary-wk" data-wk="${rangeAnalysis.primaryWeek}">Skift hoveduge til Uge ${rangeAnalysis.primaryWeek}</button>
            </div>
          `
              : spansMultipleWeeks
                ? `
            <div class="sw-week-span-info">
              🛫 Spænder over <strong>Uge ${escapeHtml(rangeAnalysis.spannedWeeks.join('–'))}</strong> · Hoveduge: <strong>Uge ${sw.week}</strong>. Nabougens øvrige dage forbliver normale undervisningsdage.
            </div>
          `
                : ''
          }

          ${
            sw.category === 'saerlig_dag'
              ? `
            <div style="max-width:460px;margin-top:.25rem;">
              <label>Samspil med normalugens skema på disse datoer
                <select name="weekIntegration">
                  <option value="replace_daytime" ${(sw.weekIntegration || 'replace_daytime') === 'replace_daytime' ? 'selected' : ''}>🔄 Erstat dagskemaet kl. 07–18 i ugeskemaet (behold aften/Højskoleaften)</option>
                  <option value="replace_all" ${sw.weekIntegration === 'replace_all' ? 'selected' : ''}>🔄 Erstat hele dagen i ugeskemaet (inkl. aften)</option>
                  <option value="separate" ${sw.weekIntegration === 'separate' ? 'selected' : ''}>📋 Vis kun som separat særplan (lad normalfag blive stående)</option>
                </select>
              </label>
            </div>
          `
              : ''
          }
          ${
            !customDays
              ? `
            <div style="max-width:260px;margin-top:.25rem;">
              <label>Standard ugedage (når specifikke datoer ikke er valgt)
                <select name="dayCount">
                  <option value="5" ${sw.dayCount !== 7 ? 'selected' : ''}>5 dage (Man–Fre)</option>
                  <option value="7" ${sw.dayCount === 7 ? 'selected' : ''}>7 dage (Man–Søn)</option>
                </select>
              </label>
            </div>
          `
              : ''
          }

          <div class="teacher-picker" style="margin-bottom:.35rem;">
            ${renderTeacherMultiSelectHtml({
              fieldName: 'leaders',
              selectedIds: sw.leaders || [],
              teachers: store.state.teachers,
              label: 'Ansvarlige lærere',
              placeholder: 'Søg lærer på navn eller initialer (fx MO, CO)...'
            })}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.55rem;border-top:1px solid var(--border);flex-wrap:wrap;gap:.5rem;">
            <span class="small muted">✓ Datoer, tidspunkter, lærere og stamdata auto-gemmes automatisk.</span>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-delete-sw">🗑 Slet dette forløb</button>
          </div>
        </form>
      </details>

      <!-- 1B. UGENS DOKUMENTER & LINKS -->
      <div class="card sw-week-links-bar" id="sw-week-links-card">
        <div class="sw-wlb-row">
          <span class="sw-wlb-label">🔗 Dokumenter &amp; links til ugen:</span>
          <div class="les-links-chips" id="sw-week-links-chips">
            ${
              weekLinks.length > 0
                ? renderLinksChipsHtml(weekLinks, { addMoreTitle: 'Tilføj endnu et dokument/link til ugen' })
                : '<span class="small muted">Ingen links tilknyttet endnu (fx rejseprogram, pakkeliste, deltagerark, Google Slides)</span>'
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

      <!-- 3 & 4. INTERAKTIV SKEMA- & MODUL-ZONE (Opdateres isoleret på < 4ms ved klik på Spor eller Skemaeksempel!) -->
      <div id="sw-interactive-plan-zone" class="course-page"></div>

      <!-- 5. OVERORDNET FORMÅL & UBAK -->
      <section class="card">
        ${createRichEditorHtml('rte-sw-purpose', 'Overordnet formål, beskrivelse & UBAK-overvejelser for ugen', 'Auto-gemmes løbende og kommer med i den samlede PDF', sw.purpose)}
      </section>

      <!-- 6. INTERNE ARBEJDSNOTER -->
      <details class="card collapsible-card internal-notes-card">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter &amp; praktisk info</span>
            <span class="badge badge-neutral">Kommer ikke med i officiel PDF</span>
            <span class="small muted">${sw.internalNotes ? 'Indeholder noter' : 'Fx hotel, busselskab, alarmnumre, pakkeliste, evaluering'}</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          <textarea id="sw-internal-notes" rows="5" class="full-w" placeholder="Skriv praktiske noter, kontaktinfo, pakkelister eller erfaringer til næste år (udelades fra officiel PDF)...">${escapeHtml(sw.internalNotes || '')}</textarea>
        </div>
      </details>
    </div>
  `;

  // Bind Touchpoints & Rich Editor (Formål)
  bindTouchpointsWidget(host, store, {
    sourceType: 'special',
    sourceId: sw.id,
    onRerender: () => renderSpecialWeeks(rootContainer, store)
  });

  bindRichEditors(host, (id, val) => {
    if (id === 'rte-sw-purpose') store.updateSpecialWeek(sw.id, { purpose: val }, true);
  });

  // Bind `⋯`-menu i højre hjørne af Stamdata-summary (uden at klikket folder <details> ud/ind!)
  host.querySelector('#btn-sw-open-student-share')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    flushAllPendingSaves();
    openSpecialWeekShareModal(store, sw.id);
  });

  const metaMoreBtn = host.querySelector('#btn-sw-meta-more');
  const metaMoreDrop = host.querySelector('#sw-meta-more-dropdown');
  metaMoreBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    metaMoreDrop?.classList.toggle('hidden');
  });
  metaMoreDrop?.addEventListener('click', (e) => e.stopPropagation());

  // Bind Ugens Dokumenter & Links (`sw.links`)
  const weekLinkAdder = host.querySelector('#sw-week-link-adder');
  const weekUrlInp = /** @type {HTMLInputElement | null} */ (host.querySelector('#sw-week-link-url'));
  const weekLblInp = /** @type {HTMLInputElement | null} */ (host.querySelector('#sw-week-link-lbl'));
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
    const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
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
  [weekUrlInp, weekLblInp].forEach((inp) => {
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitWeekLink();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeWeekLinkAdder();
      }
    });
  });
  host.querySelector('#sw-week-links-chips')?.addEventListener('click', async (e) => {
    const rem = /** @type {HTMLElement} */ (e.target).closest('.les-link-remove');
    if (rem) {
      flushAllPendingSaves();
      const idx = Number(/** @type {HTMLElement} */ (rem).dataset.lidx);
      const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
      const next = normalizeLinksArray(freshSw.links).filter((_, i) => i !== idx);
      await store.updateSpecialWeek(sw.id, { links: next }, false);
      return;
    }
    if (/** @type {HTMLElement} */ (e.target).closest('.les-link-add-more')) {
      openWeekLinkAdder();
    }
  });

  // Bind Interne arbejdsnoter (med scoped flusher-nøgle så gamle closures aldrig hober sig op!)
  const notesEl = /** @type {HTMLTextAreaElement | null} */ (host.querySelector('#sw-internal-notes'));
  let notesTimer = null;
  let notesDirty = false;
  const flushNotes = () => {
    if (!notesDirty || !notesEl || !document.body.contains(notesEl)) return;
    clearTimeout(notesTimer);
    notesDirty = false;
    store.updateSpecialWeek(sw.id, { internalNotes: notesEl.value }, true);
  };
  registerPendingFlush(flushNotes, 'sw::notes');
  notesEl?.addEventListener('input', () => {
    notesDirty = true;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(flushNotes, 550);
  });
  notesEl?.addEventListener('change', flushNotes);

  // Husk åben/lukket tilstand for Stamdata-boksen
  const metaDetails = host.querySelector('#sw-meta-details');
  if (metaDetails instanceof HTMLDetailsElement) {
    metaDetails.addEventListener('toggle', () => {
      swMetaOpenMap.set(sw.id, metaDetails.open);
    });
  }

  // Bind Stamdata + Intelligent Lærer-Multiselect
  const metaForm = /** @type {HTMLFormElement | null} */ (host.querySelector('#sw-meta-form'));
  bindTeacherMultiSelects(metaForm);

  let metaTimer = null;
  let metaDirty = false;
  let pendingDateRerender = false;

  if (pendingSwMetaFocusName && metaForm) {
    const targetName = pendingSwMetaFocusName;
    pendingSwMetaFocusName = null;
    const focusEl = metaForm.querySelector(`[name="${CSS.escape(targetName)}"]`);
    if (focusEl instanceof HTMLElement) focusEl.focus();
  }

  const readMetaUpdates = ({ weekWasManuallyEdited = false } = {}) => {
    const fd = new FormData(metaForm);
    const rawStart = fdStr(fd, 'startDate').trim();
    const rawEnd = fdStr(fd, 'endDate').trim();
    const sDate = rawStart === '' ? '' : isCompleteIsoDate(rawStart) ? rawStart : sw.startDate || '';
    const eDate = rawEnd === '' ? '' : isCompleteIsoDate(rawEnd) ? rawEnd : sw.endDate || '';
    const resolvedWk = resolveSpecialWeekNumberOnMetaEdit({
      prevStartDate: sw.startDate || '',
      prevEndDate: sw.endDate || '',
      prevWeek: Number(sw.week || 1),
      nextStartDate: sDate,
      nextEndDate: eDate,
      formWeek: Number(fd.get('week') || sw.week),
      weekWasManuallyEdited
    });
    const cols = buildDateRangeColumns(sDate, eDate);
    return {
      title: (fdStr(fd, 'title') || '').trim() || sw.title,
      subtitle: (fdStr(fd, 'subtitle') || '').trim(),
      category: fd.get('category') || 'temauge',
      weekIntegration: fd.get('weekIntegration') || sw.weekIntegration || 'replace_daytime',
      startDate: sDate,
      endDate: eDate,
      startTime: fd.get('startTime') || '',
      endTime: fd.get('endTime') || '',
      week: resolvedWk,
      dayCount: cols ? cols.length : Number(fd.get('dayCount') || sw.dayCount || 5),
      overnightNights: Number(fd.get('overnightNights') || 0),
      icon: (fdStr(fd, 'icon') || '📌').trim() || '📌',
      leaders: fd.getAll('leaders')
    };
  };

  const flushMetaSilent = () => {
    if (!metaDirty || !metaForm || !document.body.contains(metaForm)) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const upd = readMetaUpdates();
    const sumTitle = host.querySelector('#sw-sum-title');
    if (sumTitle) sumTitle.textContent = `${upd.icon} ${upd.title}`;
    store.updateSpecialWeek(sw.id, upd, true);
  };
  registerPendingFlush(flushMetaSilent, 'sw::meta');

  metaForm?.addEventListener('submit', (e) => e.preventDefault());
  metaForm?.querySelectorAll('input[type="text"]:not(.tms-search-inp)').forEach((inp) => {
    inp.addEventListener('input', () => {
      metaDirty = true;
      clearTimeout(metaTimer);
      metaTimer = setTimeout(flushMetaSilent, 500);
    });
    inp.addEventListener('change', flushMetaSilent);
  });

  metaForm?.querySelectorAll('input[type="date"]').forEach((el) => {
    const dateInp = /** @type {HTMLInputElement} */ (el);
    dateInp.addEventListener('change', () => {
      const val = dateInp.value.trim();
      if (val !== '' && !isCompleteIsoDate(val)) return;
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      if (dateInp.dataset.vihDpCommit === '1' || document.activeElement !== dateInp) {
        pendingDateRerender = false;
        store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
      } else {
        pendingDateRerender = true;
        store.updateSpecialWeek(sw.id, readMetaUpdates(), true);
      }
    });

    dateInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = dateInp.value.trim();
        if (val === '' || isCompleteIsoDate(val)) {
          e.preventDefault();
          pendingDateRerender = false;
          clearTimeout(metaTimer);
          metaDirty = false;
          if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
          pendingSwMetaFocusName = dateInp.name || null;
          store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
        }
      }
    });

    dateInp.addEventListener('blur', (e) => {
      const val = dateInp.value.trim();
      if (val !== '' && !isCompleteIsoDate(val)) return;
      if (!pendingDateRerender) return;
      pendingDateRerender = false;
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      const nextEl = e.relatedTarget;
      if (nextEl instanceof HTMLElement && metaForm?.contains(nextEl) && nextEl.getAttribute('name')) {
        pendingSwMetaFocusName = nextEl.getAttribute('name');
      }
      store.updateSpecialWeek(sw.id, readMetaUpdates(), false);
    });
  });

  metaForm?.querySelectorAll('select, input[type="number"], input[type="time"], .tms-wrap').forEach((el) => {
    el.addEventListener('change', () => {
      clearTimeout(metaTimer);
      metaDirty = false;
      if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
      const isWeekField = el.getAttribute('name') === 'week';
      store.updateSpecialWeek(sw.id, readMetaUpdates({ weekWasManuallyEdited: isWeekField }), false);
    });
  });

  host.querySelector('#btn-sw-fix-primary-wk')?.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    const targetWk = Number(btn.dataset.wk || 0);
    if (!targetWk) return;
    if (metaDetails instanceof HTMLDetailsElement && metaDetails.open) swMetaOpenMap.set(sw.id, true);
    store.updateSpecialWeek(sw.id, { week: targetWk }, false);
    showToast(`✓ Hoveduge sat til Uge ${targetWk} — nabougen er nu normaluge igen!`);
  });

  host.querySelector('#btn-sw-sync-to-mcal')?.addEventListener('click', async () => {
    metaMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const cnt = await store.syncSpecialWeekToMasterCalendar(sw.id, { overwriteExisting: true });
    showToast(`🗓️ Synkroniserede ${cnt} dag(e) med Semester- & Årskalenderen!`);
  });

  host.querySelector('#btn-sw-open-in-mcal')?.addEventListener('click', () => {
    metaMoreDrop?.classList.add('hidden');
    flushAllPendingSaves();
    const range = inferSemesterCalendarRange(sem);
    window.dispatchEvent(
      new CustomEvent('vih:navigate', {
        detail: {
          view: 'calendar',
          calendarRange: {
            startDate: range.startDate,
            endDate: range.endDate,
            focusIso: sw.startDate || sem.startDate,
            subView: 'matrix'
          }
        }
      })
    );
  });

  const handleDeleteSw = async () => {
    metaMoreDrop?.classList.add('hidden');
    const ok = confirm(`Vil du flytte "${sw.title}" (Uge ${sw.week}) til Papirkurven?

(Forløbet kan straks fortrydes eller gendannes fra Papirkurven).`);
    if (!ok) return;
    clearTimeout(metaTimer);
    metaDirty = false;
    const deletedTitle = sw.title;
    selectedSwId = null;
    const trash = await store.deleteSpecialWeek(sw.id);
    showUndoToast(
      `🗑 "${deletedTitle}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  };
  host.querySelector('#btn-delete-sw')?.addEventListener('click', handleDeleteSw);
  host.querySelector('#btn-delete-sw-top')?.addEventListener('click', handleDeleteSw);

  // Monter den lynhurtige interaktive skema- & modulzone
  const zoneEl = /** @type {HTMLElement} */ (host.querySelector('#sw-interactive-plan-zone'));
  mountSwInteractivePlanZone(rootContainer, zoneEl, store, sem, sw.id);
}

/**
 * Isoleret, lynhurtig rendering af Skemaeksempler + Spor + Visuel Skemaeditor + Modul-indholdsplan.
 * Når brugeren skifter mellem `🌐 Fællesskema`, `🏐 Boldspil`, `👁️ Alle samlet` eller skifter mellem
 * `✓ Gældende` og `💡 Eksempel 1`, kaldes KUN denne funktion — uden at genbygge overblikket over
 * alle 13 temauger, stamdata, rich-text-editorer eller touchpoints!
 */
function mountSwInteractivePlanZone(_rootContainer, zoneEl, store, sem, swId) {
  if (!zoneEl) return;
  const freshSem = store.getSemester() || sem;
  const sw = (freshSem.specialWeeks || []).find((s) => s.id === swId);
  if (!sw) return;

  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);
  const dayColumns = customDays || (sw.dayCount === 7 ? STD_DAYS_7 : STD_DAYS_5);
  const dayKeysForTpl = customDays
    ? customDays.map((c) => c.key)
    : sw.dayCount === 7
      ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']
      : ['man', 'tir', 'ons', 'tor', 'fre'];

  const swProposals = sw.proposals || [];
  const activePropId = getSelectedProposalId('special', sw.id, swProposals);
  const activeProp = activePropId ? swProposals.find((p) => p.id === activePropId) : null;

  // Skemaeksempler (`activeProp`) gælder for Fællesskemaet og nedarves live på sporene!
  const baseCommonRaw = activeProp ? activeProp.schedule || [] : sw.schedule || [];
  const trackCtx = resolveActiveSpecialWeekTrackContext(sw, baseCommonRaw, customDays);
  const shownSchedule = trackCtx.editorSchedule;
  const nonPauseModules = shownSchedule.filter((b) => b.type !== 'pause');

  const rerenderZoneFast = () => mountSwInteractivePlanZone(_rootContainer, zoneEl, store, freshSem, sw.id);

  const tMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const primaryLeaders = (sw.leaders || []).map((id) => tMap.get(id)).filter(Boolean);
  const allActiveTeachers = store.state.teachers.filter((t) => !t.archived);
  const chipPool = primaryLeaders.length > 0 ? primaryLeaders : allActiveTeachers.slice(0, 8);

  const modSectionSuffix =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? ` — ${escapeHtml(trackCtx.activeSubTrack.icon)} ${escapeHtml(trackCtx.activeSubTrack.name)}`
      : trackCtx.mode === 'all'
        ? ' — 👁️ Alle spor samlet'
        : activeProp
          ? ` — 💡 ${escapeHtml(activeProp.name)}`
          : trackCtx.hasTracks
            ? ' — 🌐 Fællesskema'
            : '';

  zoneEl.innerHTML = `
    <!-- 3. VISUEL SKEMAEDITOR MED FAST STRUKTUR, SKEMAEKSEMPLER & SPOR -->
    <div class="card vsched-card-tight" id="sw-schedule-card">
      <div id="sw-proposals-host">${renderProposalsBarHtml({
        targetKind: 'special',
        targetId: sw.id,
        proposals: swProposals,
        activeProposalId: activePropId,
        liveLabel: trackCtx.hasTracks ? 'Gældende Fællesskema' : 'Gældende',
        scopePrefix: trackCtx.hasTracks ? '🌐 Fællesskema:' : '',
        hideWhenEmpty: true
      })}</div>
      <div id="sw-subtracks-host">${renderSpecialWeekSubTracksBarHtml(sw, trackCtx, store.state.teachers, dayColumns, activeProp ? activeProp.name : '')}</div>
      <div id="sw-vsched-host"></div>
    </div>

    <!-- 4. INDHOLDSPLAN FOR UGENS ENKELTE MODULER -->
    <section class="card" id="sw-modules-plan-card">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">📋 Indholdsplan for moduler (${nonPauseModules.length} moduler${modSectionSuffix})</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            ${
              trackCtx.mode === 'track' && trackCtx.activeSubTrack
                ? `Viser hele forløbet for <strong>${escapeHtml(trackCtx.activeSubTrack.name)}</strong> (nedarvede 🌐 Fælles-moduler + sporets egne redigerbare moduler).`
                : 'Sæt specifikke lærere på hvert modul, skriv pædagogisk indhold og fold kortene ud/sammen.'
            }
          </p>
        </div>
        <div class="head-actions">
          ${
            nonPauseModules.length > 0
              ? `
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-toggle-fold-all">
              ${swModAllCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-print-sw-modules">🖨 Udskriv</button>
          `
              : ''
          }
        </div>
      </div>

      ${
        nonPauseModules.length === 0
          ? `
        <div class="empty-box">
          Ingen moduler i dette skema endnu — brug opstartsvalgene eller træk brikker ind i skemaet herover, så dukker alle moduler automatisk op her.
        </div>
      `
          : `
        <div class="sw-modplan-days">
          ${dayColumns
            .map((col) => {
              const dayMods = nonPauseModules
                .filter((b) => b.day === col.key)
                .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
              if (dayMods.length === 0) return '';
              const dayHdr = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
              return `
              <div class="sw-mod-daygroup">
                <div class="sw-mod-dayhead">${escapeHtml(dayHdr)}</div>
                <div class="lesson-cards-stack">
                  ${dayMods
                    .map((m) => {
                      const mLinks = normalizeLinksArray(m.links);
                      const collapsed = isSwModCollapsed(m.id);
                      const modTeachers = Array.isArray(m.teachers) ? m.teachers : [];
                      const compactInits =
                        modTeachers.map((v) => tMap.get(v)?.initials || v).join('+') || '—';
                      const extraInits = modTeachers
                        .filter((v) => !chipPool.some((ct) => ct.id === v || ct.initials === v))
                        .map((v) => tMap.get(v)?.initials || v)
                        .join(', ');

                      if (m._isInheritedCommon || trackCtx.mode === 'all') {
                        const originLbl =
                          m._isInheritedCommon || m._isCommonInCombined
                            ? '🌐 Fælles'
                            : m._fromSubTrackName
                              ? `${m._fromSubTrackIcon || '🎯'} ${m._fromSubTrackName}`
                              : '';
                        const dispTitle =
                          m._fromSubTrackId && m._origTitle ? m._origTitle : m.title || '(Uden titel)';
                        return `
                        <div class="lcard3 sw-mod-readonly-card" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                          <div class="sw-mrc-top">
                            <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                            ${originLbl ? `<span class="vslist-origin-badge ${m._fromSubTrackId ? 'is-track' : 'is-common'}">${escapeHtml(originLbl)}</span>` : ''}
                            <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                            <strong class="sum-title">${escapeHtml(dispTitle)}</strong>
                            ${mLinks.length > 0 ? `<span class="badge badge-info">🔗 ${mLinks.length}</span>` : ''}
                            ${
                              m.type === 'undervisning'
                                ? `<span class="badge badge-neutral">${m.ubakPct ?? 50}% UBAK</span>`
                                : '<span class="badge badge-neutral">Samvær</span>'
                            }
                            ${
                              m._isInheritedCommon
                                ? `
                              <span class="sw-mrc-actions">
                                <button type="button" class="btn-link-tiny btn-mod-customize-common" data-cbid="${escapeHtml(m._commonBlockId)}" title="Lav en lokal kopi kun på dette spor">✂️ Tilpas på spor</button>
                                <button type="button" class="btn-link-tiny btn-mod-exclude-common" data-cbid="${escapeHtml(m._commonBlockId)}" title="Skjul fællesmodulet på dette spor">🚫 Undtag</button>
                              </span>
                            `
                                : ''
                            }
                          </div>
                          ${(m.content || '').trim() ? `<div class="sw-mrc-desc">${escapeHtml(m.content)}</div>` : ''}
                        </div>
                      `;
                      }

                      return `
                      <div class="lcard3 sw-mod-card ${collapsed ? 'is-collapsed' : ''}" data-bid="${escapeHtml(m.id)}" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                        <div class="lcard3-summary-bar" data-toggle-swmod="${escapeHtml(m.id)}" title="Klik for at folde modulet ud">
                          <span class="lcard3-chevron">▸</span>
                          <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                          <span class="chip sum-inits sw-sum-inits">${escapeHtml(compactInits)}</span>
                          <span class="sum-title sw-sum-title">${escapeHtml(m.title || '(Uden titel)')}</span>
                          <span class="badge sw-sum-links ${mLinks.length > 0 ? '' : 'hidden'}" style="background:var(--color-brand-50);color:var(--color-brand-700);">🔗 ${mLinks.length}</span>
                          ${
                            m.type === 'undervisning'
                              ? `<span class="badge badge-neutral sw-sum-ubak">${m.ubakPct ?? 50}% UBAK</span>`
                              : '<span class="badge badge-neutral">Samvær</span>'
                          }
                        </div>

                        <div class="lcard3-expanded daycard-simple">
                          <div class="daycard-head">
                            <div class="daycard-head-left">
                              <button type="button" class="lcard3-fold-btn" data-toggle-swmod="${escapeHtml(m.id)}" title="Fold sammen til 1 linje">▾</button>
                              <span class="daycard-dt-pill btn-toggle-swmod-meta" title="Klik for at vælge lærere">
                                <strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong>
                              </span>
                              <button type="button" class="chip daycard-inits-pill sw-dc-inits btn-toggle-swmod-meta" title="Tildelte lærere på modulet (klik for at ændre)">${escapeHtml(compactInits)}</button>
                              ${
                                m.type === 'undervisning'
                                  ? `<span class="daycard-ubak-wrap sw-ubak-wrap">
                                     <button type="button" class="badge badge-neutral daycard-ubak-pill sw-dc-ubak" title="Klik for at rette UBAK-% for dette modul">${m.ubakPct ?? 50}% UBAK</button>
                                     <label class="lcard3-ubak-inline daycard-ubak-editor sw-ubak-editor hidden" title="UBAK-% for dette modul">
                                       <span>UBAK</span>
                                       <input type="number" class="sw-mod-ubak-inp" min="0" max="100" value="${m.ubakPct ?? 50}" />
                                       <span>%</span>
                                     </label>
                                   </span>`
                                  : '<span class="badge badge-neutral" style="font-size:.71rem;">Pæd. samvær</span>'
                              }
                            </div>
                            <div class="daycard-head-right">
                              <div class="daycard-hover-tools">
                                <button type="button" class="daycard-tool-btn sw-mod-link-btn ${mLinks.length > 0 ? 'has-links' : ''}" title="Tilføj eller vis links til modulet">🔗${mLinks.length > 0 ? ` ${mLinks.length}` : ''}</button>
                                <button type="button" class="daycard-tool-btn btn-toggle-swmod-meta" title="Vælg specifikke lærere for modulet">⚙️</button>
                              </div>
                            </div>
                          </div>

                          <div class="daycard-meta-drawer sw-mod-meta-drawer ${modTeachers.length === 0 ? '' : 'hidden'}">
                            <span class="small muted" style="font-weight:700;">Lærere på modulet:</span>
                            <div class="init-picker sw-mod-init-picker">
                              ${chipPool
                                .map((t) => {
                                  const on = modTeachers.includes(t.id) || modTeachers.includes(t.initials);
                                  return `<button type="button" class="init-chip sw-mod-tchip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                                })
                                .join('')}
                              <select class="sw-mod-add-teacher-sel" style="font-size:.75rem;padding:2px 5px;max-width:138px;" title="Tilføj anden lærer fra skolen">
                                <option value="">+ Anden lærer...</option>
                                ${allActiveTeachers
                                  .filter((t) => !chipPool.some((cp) => cp.id === t.id))
                                  .map(
                                    (t) =>
                                      `<option value="${escapeHtml(t.id)}">${escapeHtml(t.initials)} — ${escapeHtml(t.name)}</option>`
                                  )
                                  .join('')}
                              </select>
                              <input type="text" class="les-extra-inits sw-mod-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="Ekstra init." style="width:82px;font-size:.76rem;padding:2px 5px;" />
                            </div>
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
                    })
                    .join('')}
                </div>
              </div>
            `;
            })
            .join('')}
        </div>
      `
      }
    </section>
  `;

  // Bind Skemaeksempler + Spor med den lynhurtige lokale zone-rerender!
  const bindPropsAndTracks = () => {
    bindProposalsBar(zoneEl, store, {
      targetKind: 'special',
      targetId: sw.id,
      proposals: swProposals,
      onRerender: rerenderZoneFast
    });
    bindSpecialWeekSubTracksEvents(zoneEl, store, sw, trackCtx, {
      onRerender: rerenderZoneFast
    });
  };
  bindPropsAndTracks();

  const swChecklist = (freshSem.checklist || []).filter(
    (c) =>
      !c.archived &&
      !c.done &&
      !c.targetOfferingId &&
      (checklistItemMatchesWeek(c, sw.week) || (c.sourceType === 'special' && c.sourceId === sw.id))
  );

  const saveScheduleTarget = async (newSched, silent = false) => {
    if (activeProp && trackCtx.mode === 'common') {
      await store.updateScheduleProposal(
        {
          targetKind: 'special',
          targetId: sw.id,
          proposalId: activeProp.id,
          updates: { schedule: newSched }
        },
        silent
      );
    } else if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
      await store.updateSpecialWeekSubTrack(
        sw.id,
        trackCtx.activeSubTrack.id,
        { schedule: newSched },
        silent
      );
    } else if (trackCtx.mode === 'common') {
      await store.updateSpecialWeek(sw.id, { schedule: newSched }, silent);
    }
  };

  const insertStandardTemplate = async () => {
    const tpl = [];
    dayKeysForTpl.forEach((dk, i) => {
      tpl.push({
        id: `t1-${i}`,
        day: dk,
        title: 'Morgenmad',
        start: '07:30',
        end: '08:15',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      tpl.push({
        id: `t2-${i}`,
        day: dk,
        title: 'Formiddagsmodul',
        start: '09:00',
        end: '12:00',
        color: '#2563eb',
        textColor: '#ffffff',
        type: 'undervisning',
        ubakPct: 55,
        note: '',
        content: '',
        links: []
      });
      tpl.push({
        id: `t3-${i}`,
        day: dk,
        title: 'Frokost',
        start: '12:00',
        end: '12:45',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      tpl.push({
        id: `t4-${i}`,
        day: dk,
        title: 'Eftermiddagsmodul',
        start: '13:30',
        end: '16:00',
        color: '#22c55e',
        textColor: '#ffffff',
        type: 'undervisning',
        ubakPct: 55,
        note: '',
        content: '',
        links: []
      });
      tpl.push({
        id: `t5-${i}`,
        day: dk,
        title: 'Aftensamling / Fællesskab',
        start: '19:30',
        end: '21:00',
        color: '#7c3aed',
        textColor: '#ffffff',
        type: 'samvaer',
        ubakPct: 100,
        note: '',
        content: '',
        links: []
      });
    });
    await saveScheduleTarget(tpl, false);
    showToast(`⚡ Indsatte ${dayKeysForTpl.length}-dags skabelon`);
  };

  const insertMealsOnly = async () => {
    const meals = [];
    dayKeysForTpl.forEach((dk, i) => {
      meals.push({
        id: `m1-${i}`,
        day: dk,
        title: 'Morgenmad',
        start: '07:30',
        end: '08:15',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      meals.push({
        id: `m2-${i}`,
        day: dk,
        title: 'Frokost',
        start: '12:00',
        end: '12:45',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
      meals.push({
        id: `m3-${i}`,
        day: dk,
        title: 'Aftensmad',
        start: '17:45',
        end: '18:30',
        color: '#e2e8f0',
        textColor: '#334155',
        type: 'pause',
        ubakPct: 0,
        note: ''
      });
    });
    await saveScheduleTarget(meals, false);
    showToast('☕ Indsatte dagens måltider');
  };

  const copyNormalWeekScheduleIn = async () => {
    if (
      shownSchedule.length > 0 &&
      !confirm(
        'Vil du kopiere alle moduler fra normalugens fagskema (Idræt, Kompetence, Fællesfag osv.) ind her?\n\n(Du kan altid tømme skemaet igen via ⋯ i øverste højre hjørne).'
      )
    ) {
      return;
    }
    if (activeProp && trackCtx.mode === 'common') {
      await store.loadBaseScheduleIntoProposal({
        targetKind: 'special',
        targetId: sw.id,
        proposalId: activeProp.id
      });
    } else {
      await store.applyBaseScheduleToSpecialWeek(sw.id);
    }
    showToast('🗓️ Kopierede normalugens fagskema ind');
  };

  const contextBadge =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? `${trackCtx.activeSubTrack.icon} Spor: ${trackCtx.activeSubTrack.name}`
      : trackCtx.mode === 'all'
        ? '👁️ Alle spor samlet'
        : activeProp
          ? `💡 Eksempel: ${activeProp.name}`
          : trackCtx.hasTracks
            ? '🌐 Fællesskema'
            : '✓ Gældende skema';

  const contextTone =
    trackCtx.mode === 'track'
      ? 'track'
      : activeProp
        ? 'draft'
        : trackCtx.hasTracks && trackCtx.mode === 'common'
          ? 'common'
          : 'live';

  const editorTitle =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? `${sw.title} — ${trackCtx.activeSubTrack.name}`
      : activeProp && trackCtx.mode === 'common'
        ? `${sw.title} — ${activeProp.name}`
        : sw.title;

  const scheduleMoreMenuItems = [
    {
      label: '📱 Del skema med elever (QR-kode & link)...',
      sub: sw.studentShare?.enabled
        ? '🟢 Aktivt elev-link — tilpas visning eller hent QR'
        : 'Opret mobil-venligt link og QR uden login',
      onClick: () => {
        flushAllPendingSaves();
        openSpecialWeekShareModal(store, sw.id);
      }
    },
    {
      dividerBefore: true,
      label: '💡 + Nyt skemaeksempel / udkast...',
      sub: trackCtx.hasTracks
        ? 'Lav et alternativt eksempel på 🌐 Fællesskemaet'
        : 'Afprøv en variant uden at ændre det gældende skema',
      onClick: () =>
        promptAndCreateScheduleProposal(store, {
          targetKind: 'special',
          targetId: sw.id,
          proposals: swProposals,
          basis: 'current',
          onRerender: rerenderZoneFast
        })
    },
    {
      label: '🔀 + Tilføj spor (nedarver fra Fællesskema)...',
      sub: 'Fx Boldspil og Cykling med fælles morgen-/aftensamling',
      onClick: () => promptAndCreateSubTrack(store, sw, trackCtx, rerenderZoneFast)
    },
    ...(trackCtx.mode === 'common'
      ? [
          {
            dividerBefore: true,
            label: `⚡ Indsæt ${dayKeysForTpl.length}-dags temaskabelon`,
            sub: 'Måltider + formiddags-, eftermiddags- og aftenmodul',
            onClick: insertStandardTemplate
          },
          {
            label: '☕ Indsæt kun måltider',
            sub: 'Morgenmad, frokost og aftensmad (ren tavle)',
            onClick: insertMealsOnly
          },
          {
            label: '🗓️ Kopiér normalugens fagskema ind',
            sub: 'Henter fagblokke fra en almindelig uge (Idræt, Kompetence m.fl.)',
            onClick: copyNormalWeekScheduleIn
          }
        ]
      : [])
  ];

  const emptyStarterActions =
    trackCtx.mode === 'common'
      ? [
          {
            label: `⚡ Indsæt ${dayKeysForTpl.length}-dags temaskabelon`,
            hint: 'Indsætter måltider samt formiddags-, eftermiddags- og aftenmodul',
            primary: true,
            onClick: insertStandardTemplate
          },
          {
            label: '☕ Start kun med måltider',
            hint: 'Indsætter morgenmad, frokost og aftensmad så du selv kan trække aktiviteter ind',
            onClick: insertMealsOnly
          },
          {
            label: '🔀 Opdel i Fællesskema + Spor',
            hint: 'Opret spor (fx Boldspil og Cykling) der arver fællesmoduler fra Fællesskemaet',
            onClick: () => promptAndCreateSubTrack(store, sw, trackCtx, rerenderZoneFast)
          }
        ]
      : [];

  mountVisualScheduleEditor(zoneEl.querySelector('#sw-vsched-host'), {
    schedule: shownSchedule,
    mode: 'special',
    dayCount: dayKeysForTpl.length,
    customDays,
    travelMeta: {
      startDate: sw.startDate,
      startTime: sw.startTime,
      endDate: sw.endDate,
      endTime: sw.endTime
    },
    title: editorTitle,
    subtitle: sw.subtitle || fullDateTimeTxt,
    semesterTitle: freshSem.title,
    semester: freshSem,
    weekNum: sw.week,
    contextBadge,
    contextTone,
    moreMenuItems: scheduleMoreMenuItems,
    emptyStarterActions,
    allowClearSchedule: trackCtx.mode !== 'all',
    subTracksForExport: trackCtx.subTracks || [],
    onCreateProposalFromImport: (blocks, propLabel) =>
      createProposalFromImportedSchedule(store, {
        targetKind: 'special',
        targetId: sw.id,
        proposals: swProposals,
        customSchedule: blocks,
        label: propLabel,
        onRerender: rerenderZoneFast
      }),
    onImportMultiTrack: async ({ commonBlocks, tracks, importMode }) => {
      const res = await store.importMultiTrackToSpecialWeek(sw.id, {
        commonBlocks,
        tracks,
        importMode
      });
      showUndoToast(
        `📋 Importerede fællesskema + ${tracks.length} spor på "${sw.title}"`,
        res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
      );
      rerenderZoneFast();
    },
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash(
        'schedule_blocks',
        label,
        sw.title,
        trackCtx.mode === 'track' && trackCtx.activeSubTrack
          ? {
              scopeKind: 'special_track',
              swId: sw.id,
              trackId: trackCtx.activeSubTrack.id,
              previousSchedule: prevBlocks
            }
          : { scopeKind: 'special', swId: sw.id, previousSchedule: prevBlocks }
      );
    },
    teachersList: store.state.teachers,
    weekChecklistItems: swChecklist,
    disruptionPalette: store.getDisruptionPalette(),
    onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
    onResetDisruptionPalette: () => store.resetDisruptionPalette(),
    viggoFallbackPrefix: trackCtx.activeSubTrack ? `${sw.id}::${trackCtx.activeSubTrack.id}` : sw.id,
    onToggleViggoDay: async (vKey, sig) => {
      const synced = await store.toggleViggoDaySync(vKey, sig);
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    },
    onBatchViggoWeek: async (entries, targetState) => {
      await store.setViggoDaysBatch(entries, targetState);
      showToast(
        targetState
          ? `🔵 Markerede alle ${entries.length} dage som lagt i Viggo!`
          : '⚪ Nulstillede Viggo-markering'
      );
    },
    scheduleNotesHtml: sw.scheduleNotes || '',
    scheduleNoteConfig: {
      id: 'rte-sw-sched-note',
      label: '📝 Kort note til ugens skema',
      initialHtml: sw.scheduleNotes || '',
      placeholder:
        'Skriv en kort note under skemaet (fx mødetid, transport, påklædning, fælles rammer eller praktisk info)...',
      onSave: (val) => store.updateSpecialWeek(sw.id, { scheduleNotes: val }, true)
    },
    readOnly: trackCtx.mode === 'all',
    initialEditBlockId: trackCtx.initialEditBlockId,
    inheritedTrackLabel: trackCtx.activeSubTrack
      ? `${trackCtx.activeSubTrack.icon} ${trackCtx.activeSubTrack.name}`
      : '',
    onEditInCommonSchedule: (cbid) => {
      flushAllPendingSaves();
      setSelectedSpecialWeekSubTrack(sw.id, '__common__', cbid);
      rerenderZoneFast();
    },
    onCustomizeCommonBlockOnTrack: async (cbid) => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const clonedId = await store.customizeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      if (clonedId) setSelectedSpecialWeekSubTrack(sw.id, trackCtx.activeSubTrack.id, clonedId);
      showToast(`✂️ Oprettede lokal tilpasning på ${trackCtx.activeSubTrack.name}`);
      rerenderZoneFast();
    },
    onExcludeCommonBlockOnTrack: async (cbid) => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      await store.excludeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
    },
    onSelectCombinedBlock: (blk) => {
      flushAllPendingSaves();
      if (blk._fromSubTrackId) {
        setSelectedSpecialWeekSubTrack(sw.id, blk._fromSubTrackId, blk._fromSubTrackBlockId || null);
      } else {
        setSelectedSpecialWeekSubTrack(sw.id, '__common__', blk._commonBlockId || blk.id);
      }
      rerenderZoneFast();
    },
    onChecklistItemPlaced: (chkId, dayKey) => {
      if (!activeProp) {
        store.markChecklistPlacedOnSchedule(chkId, sw.week, dayKey);
        showToast('👌 Krydsede punktet af på Kalendertjeklisten');
      } else {
        showToast('📌 Punkt lagt ind i eksemplet (krydses af, når eksemplet gøres gældende)');
      }
    },
    onChange: (newSched) => saveScheduleTarget(newSched, false)
  });

  // === BIND MODUL-INDHOLDSPLAN (KUN REDIGEREDE MODULKORT I dirtyModIds OVERSKRIVES!) ===
  let modTimer = null;
  let modDirty = false;
  /** @type {Set<string>} */
  const dirtyModIds = new Set();
  const markModCardDirty = (cardEl) => {
    modDirty = true;
    const bid = cardEl instanceof HTMLElement ? cardEl.dataset.bid : '';
    if (bid) dirtyModIds.add(bid);
  };

  const collectModulePlanUpdates = (onlyDirty = true) => {
    const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
    const freshProp = activeProp ? (freshSw.proposals || []).find((p) => p.id === activeProp.id) : null;
    const freshTrack =
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? (freshSw.subTracks || []).find((t) => t.id === trackCtx.activeSubTrack.id)
        : null;
    const curRaw =
      trackCtx.mode === 'track' && freshTrack
        ? freshTrack.schedule || []
        : freshProp && trackCtx.mode === 'common'
          ? freshProp.schedule || []
          : freshSw.schedule || [];
    const curSched = customDays
      ? normalizeScheduleForColumns(
          curRaw.map((b) => ({ ...b })),
          customDays
        )
      : curRaw.map((b) => ({ ...b }));

    const touched = new Set(dirtyModIds);
    if (onlyDirty) dirtyModIds.clear();
    const domMap = new Map();
    zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
      const bid = /** @type {HTMLElement} */ (card).dataset.bid;
      if (onlyDirty && !touched.has(bid)) return;
      let mLinks = [];
      try {
        mLinks = normalizeLinksArray(
          JSON.parse(
            /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-links-json'))?.value || '[]'
          )
        );
      } catch {
        mLinks = [];
      }
      const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-ubak-inp'));
      const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(
        (b) => /** @type {HTMLElement} */ (b).dataset.val
      );
      const extraRaw = readInpTrim(card, '.sw-mod-extra-inits');
      const extraList = extraRaw
        ? extraRaw
            .split(/[,/\s+]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])];
      domMap.set(bid, {
        title: readInpTrim(card, '.sw-mod-title-inp'),
        teachers: mergedTeachers,
        content:
          /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.sw-mod-content-inp'))?.value || '',
        links: mLinks,
        ...(ubakEl ? { ubakPct: Number(ubakEl.value || 0) } : {})
      });
    });

    return curSched.map((b) => {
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
    if (!modDirty || dirtyModIds.size === 0 || !document.body.contains(zoneEl)) return;
    clearTimeout(modTimer);
    modDirty = false;
    saveScheduleTarget(collectModulePlanUpdates(), true);
  };
  registerPendingFlush(flushModulesSilent, 'sw::modules');

  zoneEl.querySelectorAll('.btn-mod-customize-common').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const cbid = /** @type {HTMLElement} */ (btn).dataset.cbid || '';
      await store.customizeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`✂️ Oprettede lokal kopi på ${trackCtx.activeSubTrack.name}`);
    });
  });
  zoneEl.querySelectorAll('.btn-mod-exclude-common').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const cbid = /** @type {HTMLElement} */ (btn).dataset.cbid || '';
      await store.excludeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
    });
  });

  zoneEl.querySelector('#btn-sw-toggle-fold-all')?.addEventListener('click', (e) => {
    swModAllCollapsed = !swModAllCollapsed;
    swModExplicitCollapsed.clear();
    zoneEl
      .querySelectorAll('.sw-mod-card')
      .forEach((c) => c.classList.toggle('is-collapsed', swModAllCollapsed));
    /** @type {HTMLElement} */ (e.currentTarget).textContent = swModAllCollapsed
      ? '▦ Åbn alle'
      : '▤ Fold alle';
  });

  zoneEl.querySelectorAll('[data-toggle-swmod]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const bid = /** @type {HTMLElement} */ (el).dataset.toggleSwmod;
      const card = zoneEl.querySelector(`.sw-mod-card[data-bid="${bid}"]`);
      if (!card) return;
      const next = !card.classList.contains('is-collapsed');
      swModExplicitCollapsed.set(bid, next);
      card.classList.toggle('is-collapsed', next);
    });
  });

  const syncSwModSummaryDom = (card) => {
    const titleVal = readInpTrim(card, '.sw-mod-title-inp');
    const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-ubak-inp'));
    const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(
      (b) => /** @type {HTMLElement} */ (b).dataset.val
    );
    const extraRaw = readInpTrim(card, '.sw-mod-extra-inits');
    const extraList = extraRaw
      ? extraRaw
          .split(/[,/\s+]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : [];
    const merged = [...new Set([...selectedChips, ...extraList])];
    const initsTxt = merged.map((v) => tMap.get(v)?.initials || v).join('+') || '—';

    const sTitle = card.querySelector('.sw-sum-title');
    if (sTitle) sTitle.textContent = titleVal || '(Uden titel)';
    const sInits = card.querySelector('.sw-sum-inits');
    if (sInits) sInits.textContent = initsTxt;
    const dInits = card.querySelector('.sw-dc-inits');
    if (dInits) dInits.textContent = initsTxt;
    if (ubakEl) {
      const sUbak = card.querySelector('.sw-sum-ubak');
      if (sUbak) sUbak.textContent = `${ubakEl.value || 0}% UBAK`;
      const dUbak = card.querySelector('.sw-dc-ubak');
      if (dUbak) dUbak.textContent = `${ubakEl.value || 0}% UBAK`;
    }
  };

  zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
    const swUbakWrap = card.querySelector('.sw-ubak-wrap');
    if (swUbakWrap) {
      const pill = swUbakWrap.querySelector('.sw-dc-ubak');
      const editor = swUbakWrap.querySelector('.sw-ubak-editor');
      const inp = swUbakWrap.querySelector('.sw-mod-ubak-inp');
      if (pill instanceof HTMLElement && editor instanceof HTMLElement && inp instanceof HTMLInputElement) {
        const closeSwUbak = (commitChange = true) => {
          if (commitChange) {
            const clamped = Math.max(0, Math.min(100, Number(inp.value || 0)));
            inp.value = String(clamped);
            syncSwModSummaryDom(card);
          }
          editor.classList.add('hidden');
          pill.classList.remove('hidden');
        };
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          pill.classList.add('hidden');
          editor.classList.remove('hidden');
          inp.focus();
          inp.select();
        });
        inp.addEventListener('click', (e) => e.stopPropagation());
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            closeSwUbak(true);
            markModCardDirty(card);
            clearTimeout(modTimer);
            modDirty = false;
            saveScheduleTarget(collectModulePlanUpdates(true), false);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            closeSwUbak(false);
          }
        });
        inp.addEventListener('blur', () => closeSwUbak(true));
      }
    }

    card.querySelectorAll('.btn-toggle-swmod-meta').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        card.querySelector('.sw-mod-meta-drawer')?.classList.toggle('hidden');
      });
    });

    const descTa = /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.sw-mod-content-inp'));
    descTa?.addEventListener('focus', () => {
      if (descTa.rows < 2) descTa.rows = 2;
    });
    descTa?.addEventListener('blur', () => {
      if (!descTa.value.trim()) descTa.rows = 1;
    });

    card.querySelectorAll('.sw-mod-tchip').forEach((chip) => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('is-on');
        syncSwModSummaryDom(card);
        markModCardDirty(card);
        clearTimeout(modTimer);
        modTimer = setTimeout(flushModulesSilent, 400);
      });
    });

    const addSel = /** @type {HTMLSelectElement | null} */ (card.querySelector('.sw-mod-add-teacher-sel'));
    addSel?.addEventListener('change', () => {
      const val = addSel.value;
      if (!val) return;
      const tObj = tMap.get(val);
      if (tObj) {
        const picker = card.querySelector('.sw-mod-init-picker');
        const newChip = document.createElement('button');
        newChip.type = 'button';
        newChip.className = 'init-chip sw-mod-tchip is-on';
        newChip.dataset.val = tObj.id;
        newChip.title = tObj.name;
        newChip.textContent = tObj.initials;
        newChip.addEventListener('click', () => {
          newChip.classList.toggle('is-on');
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          clearTimeout(modTimer);
          modTimer = setTimeout(flushModulesSilent, 400);
        });
        picker?.insertBefore(newChip, addSel);
        addSel.querySelector(`option[value="${CSS.escape(val)}"]`)?.remove();
      }
      addSel.value = '';
      syncSwModSummaryDom(card);
      markModCardDirty(card);
      clearTimeout(modTimer);
      modTimer = setTimeout(flushModulesSilent, 400);
    });

    card
      .querySelectorAll('.sw-mod-title-inp, .sw-mod-ubak-inp, .sw-mod-extra-inits, .sw-mod-content-inp')
      .forEach((inp) => {
        inp.addEventListener('input', () => {
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          clearTimeout(modTimer);
          modTimer = setTimeout(flushModulesSilent, 500);
        });
        inp.addEventListener('change', () => {
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          if (inp.classList.contains('sw-mod-title-inp') || inp.classList.contains('sw-mod-ubak-inp')) {
            clearTimeout(modTimer);
            modDirty = false;
            saveScheduleTarget(collectModulePlanUpdates(true), false);
          } else {
            markModCardDirty(card);
            flushModulesSilent();
          }
        });
      });

    const linksBox = card.querySelector('.sw-mod-links-box');
    const linksJson = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-links-json'));
    const linksChips = card.querySelector('.sw-mod-links-chips');
    const linkAdder = card.querySelector('.sw-mod-link-adder');
    const urlInp = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-url'));
    const lblInp = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-lbl'));
    const linkBtn = card.querySelector('.sw-mod-link-btn');

    const readMLinks = () => {
      try {
        return normalizeLinksArray(JSON.parse(linksJson?.value || '[]'));
      } catch {
        return [];
      }
    };
    const writeMLinks = (arr) => {
      const clean = normalizeLinksArray(arr);
      if (linksJson) linksJson.value = JSON.stringify(clean);
      if (linksChips)
        linksChips.innerHTML = renderLinksChipsHtml(clean, {
          addMoreTitle: 'Tilføj endnu et link til modulet'
        });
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
      markModCardDirty(card);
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
    [urlInp, lblInp].forEach((inp) => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitMLink();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMAdder();
        }
      });
    });
    linksChips?.addEventListener('click', (e) => {
      const rem = /** @type {HTMLElement} */ (e.target).closest('.les-link-remove');
      if (rem) {
        const idx = Number(/** @type {HTMLElement} */ (rem).dataset.lidx);
        writeMLinks(readMLinks().filter((_, i) => i !== idx));
        return;
      }
      if (/** @type {HTMLElement} */ (e.target).closest('.les-link-add-more')) openMAdder();
    });
  });

  // Print A4 Modul-indholdsplan for ugen (eller valgt spor)
  zoneEl.querySelector('#btn-print-sw-modules')?.addEventListener('click', () => {
    flushAllPendingSaves();
    const freshSwNow = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
    const freshPropNow = activeProp ? (freshSwNow.proposals || []).find((p) => p.id === activeProp.id) : null;
    const rawCommonNow = freshPropNow ? freshPropNow.schedule || [] : freshSwNow.schedule || [];
    const freshCtx = resolveActiveSpecialWeekTrackContext(freshSwNow, rawCommonNow, customDays);
    const latestSched = freshCtx.editorSchedule;
    const st = computeVisualScheduleStats(latestSched, undefined, null, customDays);
    const activeLeaderIds =
      (freshCtx.activeSubTrack?.leaders?.length ? freshCtx.activeSubTrack.leaders : sw.leaders) || [];
    const leadersTxt = activeLeaderIds.map((e) => tMap.get(e)?.name || e).join(', ') || 'Ikke angivet';
    const wLinks = normalizeLinksArray(sw.links);

    const w = window.open('', '_blank', 'width=980,height=820');
    if (!w) {
      showToast('Tillad pop-up vinduer for at udskrive.');
      return;
    }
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
      <div class="bar no-print"><span>Modul-indholdsplan: ${escapeHtml(editorTitle)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · ${escapeHtml(freshSem.title)}</div>
          <h1>${escapeHtml(sw.icon || '')} ${escapeHtml(editorTitle)}</h1>
          <div class="meta"><strong>Tidspunkt:</strong> ${escapeHtml(fullDateTimeTxt)} · <strong>Ansvarlige:</strong> ${escapeHtml(leadersTxt)} · <strong>UV-timer:</strong> ${st.hours} t. (${st.ubakPct}% UBAK)</div>
        </div>
        ${wLinks.length ? `<div class="links-box"><strong>🔗 Dokumenter &amp; links til ugen:</strong> ${wLinks.map((l) => `${escapeHtml(l.label)} (${escapeHtml(l.url)})`).join(' · ')}</div>` : ''}
        ${sw.scheduleNotes && sw.scheduleNotes.replace(/<[^>]*>/g, '').trim() ? `<div class="links-box"><strong>📝 Note til skemaet:</strong><div>${sanitizeHtmlBasic(sw.scheduleNotes)}</div></div>` : ''}
        ${dayColumns
          .map((col) => {
            const mods = latestSched
              .filter((b) => b.type !== 'pause' && b.day === col.key)
              .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
            if (!mods.length) return '';
            const dh = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
            return `
            <h3>${escapeHtml(dh)}</h3>
            <table>
              <thead><tr><th style="width:82px;">Tid</th><th style="width:190px;">Modul</th><th style="width:72px;">Lærere</th><th>Indholdsplan &amp; Links</th><th style="width:52px;">UBAK</th></tr></thead>
              <tbody>
                ${mods
                  .map((m) => {
                    const ml = normalizeLinksArray(m.links);
                    const mInits =
                      (Array.isArray(m.teachers) ? m.teachers : [])
                        .map((v) => tMap.get(v)?.initials || v)
                        .filter(Boolean)
                        .join('+') || '—';
                    const originNote = m._isInheritedCommon || m._isCommonInCombined ? ' (🌐 Fælles)' : '';
                    return `<tr>
                    <td><strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong></td>
                    <td><strong>${escapeHtml(m.title)}${escapeHtml(originNote)}</strong>${m.note ? `<div style="color:#475569;font-size:11px;">${escapeHtml(m.note)}</div>` : ''}</td>
                    <td>${escapeHtml(mInits)}</td>
                    <td>${escapeHtml(m.content || '—')}${ml.length ? `<div style="margin-top:3px;font-size:11px;color:#0369a1;">🔗 ${ml.map((x) => `${escapeHtml(x.label)}`).join(' · ')}</div>` : ''}</td>
                    <td>${m.type === 'undervisning' ? `${m.ubakPct ?? 0}%` : 'Samvær'}</td>
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          `;
          })
          .join('')}
      </div></body></html>`);
    w.document.close();
  });
}

/** @param {Element} root @param {string} sel */
function readInpTrim(root, sel) {
  const el = /** @type {HTMLInputElement | null} */ (root.querySelector(sel));
  return (el?.value || '').trim();
}
