import { presenceService } from '../data/presence-service.js';
import {
  buildDateRangeColumns,
  checklistItemMatchesWeek,
  computeVisualScheduleStats,
  formatDanishDate,
  formatSpecialDateTimeSpan,
  formatTimeWithPeriod,
  getDanishWeekdayShort,
  getIsoWeekNumber,
  getMasterCalendarWeekDigest,
  getWeekDatesMap,
  normalizeWeekDayModeEntry
} from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { suggestScheduleAppImportName } from '../domain/schedule-app-import.js';
import { getSpecialWeeksCoveringIsoRange } from '../domain/special-week-coverage.js';
import { summarizeSubTracksHoursAndUbak } from '../domain/special-week-tracks.js';
import { renderHalfYearCalendar } from './halfyear-calendar.js';
import { normalizeLinksArray } from './links-helper.js';
import { jumpToMasterCalendarRange } from './master-calendar.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import {
  bindProposalsBar,
  createProposalFromImportedSchedule,
  getSelectedProposalId,
  promptAndCreateScheduleProposal,
  renderProposalsBarHtml
} from './proposals-bar.js';
import { openSpecialWeekShareModal } from './share-modal.js';
import {
  bindSpecialWeekModulesPlanEvents,
  renderSpecialWeekModulesPlanHtml
} from './special-week-modules-plan.js';
import {
  bindSpecialWeekSubTracksEvents,
  promptAndCreateSubTrack,
  renderSpecialWeekSubTracksBarHtml,
  resolveActiveSpecialWeekTrackContext,
  setSelectedSpecialWeekSubTrack
} from './special-week-tracks-bar.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, showToast, showUndoToast } from './utils.js';
import { preserveViewportDuring } from './viewport-anchor.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

let flowSubTab = 'weeks';
let selectedWeekNum = 2;
let selectedTplId = null;
const selectedTrackByWeek = {}; // { [weekNum]: specialWeekId }
const WK_MCAL_PREF_KEY = 'vih_ov_show_mcal_strip_v1';
let showWeekMcalStrip = (() => {
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(WK_MCAL_PREF_KEY) !== '0';
  } catch {
    return true;
  }
})();
/** @type {number | null} */
let wkAdvancedOpenWeek = null;
let ovAdvOutsideBound = false;

function ensureOvAdvOutsideListener() {
  if (ovAdvOutsideBound || typeof document === 'undefined') return;
  ovAdvOutsideBound = true;
  document.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement | null} */ (e.target);
    if (t && typeof t.closest === 'function' && t.closest('.wk-adv-wrap')) return;
    wkAdvancedOpenWeek = null;
    document.querySelectorAll('.wk-adv-popover:not(.hidden)').forEach((el) => {
      el.classList.add('hidden');
    });
    document.querySelectorAll('.wk-adv-trigger.is-open').forEach((btn) => {
      btn.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    });
  });
}

function getActivePeriodsForWeek(sem, wk) {
  return (sem.periods || []).filter((p) => wk >= Number(p.startWeek) && wk <= Number(p.endWeek));
}

export function setOverviewSubTab(st) {
  if (['halfyear', 'weeks', 'daytypes', 'templates'].includes(st)) flowSubTab = st;
}
export function selectOverviewWeekInView(wkNum) {
  if (Number(wkNum) >= 1) selectedWeekNum = Number(wkNum);
  flowSubTab = 'weeks';
}
export function getOverviewSubTab() {
  return flowSubTab;
}

export function renderOverviewFlow(container, store, _navigateToCourse) {
  const sem = store.getSemester();
  const templates = store.ensureScheduleTemplates(sem);
  if (!selectedTplId || !templates.some((t) => t.id === selectedTplId)) {
    selectedTplId = templates[0].id;
  }

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Oversigt over forløb — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">Scroll gennem alle kursusuger i rækkefølge med forstyrrelser, helligdage og specialuger, eller administrér grundskemaer og perioder.</p>
      </div>
      <div class="head-actions">
        ${renderLivePresenceHostHtml({ semId: sem.id, view: 'overview' })}
      </div>
    </div>

    <div class="subtabs">
      <button class="subtab-btn ${flowSubTab === 'halfyear' ? 'active' : ''}" data-st="halfyear">📅 Kalender</button>
      <button class="subtab-btn ${flowSubTab === 'weeks' ? 'active' : ''}" data-st="weeks">📆 Ugeskemaer (uge 1–${(sem.weeks || []).length})</button>
      ${
        store.isAdmin()
          ? `
        <button class="subtab-btn ${flowSubTab === 'templates' ? 'active' : ''}" data-st="templates">🗓️ Grundskemaer & Perioder</button>
      `
          : ''
      }
      <button class="subtab-btn ${flowSubTab === 'daytypes' ? 'active' : ''}" data-st="daytypes">⚙️ Helligdage & Dagstyper</button>
    </div>

    <div id="flow-sub-body"></div>
  `;

  container.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      flowSubTab = btn.dataset.st;
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: flowSubTab } })
      );
    });
  });

  const body = container.querySelector('#flow-sub-body');
  if (flowSubTab === 'halfyear') {
    renderHalfYearCalendar(body, store, (wkNum) => {
      selectedWeekNum = wkNum;
      flowSubTab = 'weeks';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
  } else if (flowSubTab === 'weeks') {
    renderWeekByWeekView(body, store, sem, templates);
  } else if (flowSubTab === 'daytypes') {
    renderCentralDayTypesView(body, store, sem);
  } else if (flowSubTab === 'templates' && store.isAdmin()) {
    renderTemplatesView(body, store, sem, templates);
  } else {
    renderWeekByWeekView(body, store, sem, templates);
  }
}

function renderWeekByWeekView(body, store, sem, templates) {
  ensureOvAdvOutsideListener();
  const weeks = sem.weeks || [];
  presenceService.updateLocalContext({
    semId: sem.id,
    view: 'overview',
    entityId: `week_${selectedWeekNum}`
  });
  const activeWeek = weeks.find((w) => w.week === selectedWeekNum) || weeks[0];
  const prevWeek = weeks.find((w) => w.week === activeWeek.week - 1);
  const activeWkDates = getWeekDatesMap(sem, activeWeek.week);
  const overlappingSwInWeek = getSpecialWeeksCoveringIsoRange(
    sem.specialWeeks || [],
    activeWkDates.man || '',
    activeWkDates.son || '',
    activeWeek.week
  );
  const matchingSpecials = (sem.specialWeeks || []).filter(
    (sw) => sw.week === activeWeek.week && sw.category !== 'saerlig_dag'
  );
  const specialDaysInWeek = overlappingSwInWeek.filter((sw) => sw.category === 'saerlig_dag');
  const weekChecklist = (sem.checklist || []).filter(
    (c) => !c.archived && !c.done && !c.targetOfferingId && checklistItemMatchesWeek(c, activeWeek.week)
  );

  const tpl = store.getTemplateForWeek(sem, activeWeek);
  const prevTpl = prevWeek ? store.getTemplateForWeek(sem, prevWeek) : tpl;
  const isScheduleSwitch =
    activeWeek.kind === 'normal' && prevWeek && prevWeek.kind === 'normal' && tpl.id !== prevTpl.id;
  const activePeriods = getActivePeriodsForWeek(sem, activeWeek.week);
  const isSpecialWeek =
    activeWeek.kind === 'rejseuge' || activeWeek.kind === 'temauge' || activeWeek.kind === 'special';
  const activeSwIdForHero =
    isSpecialWeek && matchingSpecials.length > 0
      ? selectedTrackByWeek[activeWeek.week] &&
        matchingSpecials.some((s) => s.id === selectedTrackByWeek[activeWeek.week])
        ? selectedTrackByWeek[activeWeek.week]
        : matchingSpecials[0].id
      : null;
  const activeHeroSw = activeSwIdForHero
    ? matchingSpecials.find((s) => s.id === activeSwIdForHero) || matchingSpecials[0]
    : null;
  const displayedOvernightNights = activeHeroSw
    ? Number(activeHeroSw.overnightNights || 0)
    : Number(activeWeek.overnightNights || 0);
  const overnightTitleAttr = activeHeroSw
    ? `Antal overnatninger uden for skolen på "${activeHeroSw.title}"`
    : 'Antal overnatninger uden for skolen i denne uge';

  body.innerHTML = `
    <!-- Kompakt 1-linjes uge-strip med pile i siderne -->
    <div class="card wk-strip-compact-card">
      <button type="button" class="wk-strip-arrow" id="btn-prev-wk" title="Forrige uge" ${activeWeek.week <= weeks[0]?.week ? 'disabled' : ''}>‹</button>
      <div class="week-strip" style="flex:1;min-width:0;">
        ${weeks
          .map((w, idx) => {
            const isSel = w.week === activeWeek.week;
            const isRejse = w.kind === 'rejseuge';
            const isTema = w.kind === 'temauge' || w.kind === 'special';
            const wkSpecials = (sem.specialWeeks || []).filter(
              (sw) => sw.week === w.week && sw.category !== 'saerlig_dag'
            );
            const swCount = wkSpecials.length;
            const sdCount = (sem.specialWeeks || []).filter(
              (sw) => sw.week === w.week && sw.category === 'saerlig_dag'
            ).length;
            const propCount =
              (w.proposals?.length || 0) + wkSpecials.reduce((acc, s) => acc + (s.proposals?.length || 0), 0);
            const hasOverride = Array.isArray(w.overrideSchedule) && w.overrideSchedule.length > 0;
            const bad = w.teachingHours < 17 || w.teachingDays < 4;
            const wTpl = store.getTemplateForWeek(sem, w);
            const pW = idx > 0 ? weeks[idx - 1] : null;
            const pWTpl = pW ? store.getTemplateForWeek(sem, pW) : wTpl;
            const switched = w.kind === 'normal' && pW && pW.kind === 'normal' && wTpl.id !== pWTpl.id;

            const subIcon = isRejse
              ? swCount > 1
                ? `✈️×${swCount}`
                : '✈️'
              : isTema
                ? swCount > 1
                  ? `🎭×${swCount}`
                  : '🎭'
                : propCount > 0
                  ? `💡${propCount}`
                  : sdCount > 0
                    ? '⭐'
                    : hasOverride
                      ? '⚡'
                      : switched
                        ? '🔀'
                        : '·';

            return `
            <button class="wk-pill ${isSel ? 'active' : ''} ${isRejse ? 'is-rejse' : isTema ? 'is-tema' : ''} ${hasOverride ? 'has-override' : ''} ${bad ? 'is-bad' : ''}"
                    data-wk="${w.week}"
                    title="Uge ${w.week}: ${escapeHtml(w.title)}${swCount > 1 ? ` (${swCount} parallelle skemaer/spor)` : ''}">
              <div class="wk-pill-num">U${w.week}</div>
              <div class="wk-pill-sub">${subIcon}</div>
            </button>
          `;
          })
          .join('')}
      </div>
      <button type="button" class="wk-strip-arrow" id="btn-next-wk" title="Næste uge" ${activeWeek.week >= weeks[weeks.length - 1]?.week ? 'disabled' : ''}>›</button>
    </div>

    ${(() => {
      const compactPeriods = activePeriods.filter((p) => p.id !== 'HELE');
      const wkDates = getWeekDatesMap(sem, activeWeek.week);
      const holMap = new Map((sem.holidays || []).map((h) => [h.date, h.name]));
      const dayNamesShort = { man: 'Man', tir: 'Tir', ons: 'Ons', tor: 'Tor', fre: 'Fre' };
      const allDayNames = {
        man: 'Man',
        tir: 'Tir',
        ons: 'Ons',
        tor: 'Tor',
        fre: 'Fre',
        lor: 'Lør',
        son: 'Søn'
      };
      const weekHolidays = Object.entries(wkDates)
        .filter(([dk, iso]) => dayNamesShort[dk] && holMap.has(iso))
        .map(([dk, iso]) => ({
          dk,
          dayLabel: dayNamesShort[dk],
          name: holMap.get(iso),
          active: Boolean(activeWeek.activeHolidayDays?.[dk])
        }));
      const weekDayModes = Object.entries(activeWeek.offDays || {})
        .map(([dk, raw]) => ({ dk, dayLabel: dayNamesShort[dk], entry: normalizeWeekDayModeEntry(raw) }))
        .filter((x) => x.dayLabel && x.entry);
      const isoToDayLbl = Object.fromEntries(
        Object.entries(wkDates).map(([dk, iso]) => [iso, allDayNames[dk] || dk])
      );
      const earlyDepartures = (sem.specialWeeks || []).filter(
        (sw) =>
          sw.week !== activeWeek.week &&
          sw.category !== 'saerlig_dag' &&
          sw.startDate &&
          isoToDayLbl[sw.startDate]
      );

      const helpTip =
        activeWeek.kind === 'normal'
          ? `Bygger på ${tpl.name}. Helligdage og lukkede fridage (🏖️ Fri) tømmes automatisk for normalundervisning. Træk forstyrrelser ind fra venstre, eller klik på et fag for at redigere dagens indhold.`
          : `Knyttet til ${matchingSpecials.length} forløb under Rejser, Temauger & Dage.`;

      const digest = getMasterCalendarWeekDigest(store.getMasterCalendar(), sem, activeWeek.week);
      const digestCount = digest.vihItems.length + digest.campusItems.length + digest.coordNotes.length;
      const isAlternateTpl = Boolean(
        activeWeek.kind === 'normal' && templates.length > 0 && tpl.id !== templates[0].id
      );
      const hasActiveAdvanced = Boolean(
        activeWeek.flyttedag ||
          displayedOvernightNights > 0 ||
          (activeWeek.kind === 'normal' && (activeWeek.overrideSchedule || isAlternateTpl))
      );
      const isAdvOpen = wkAdvancedOpenWeek === activeWeek.week;

      return `
        <div class="card wk-hero-card wk-unified-card">
          <div class="wk-hero-top">
            <div class="wk-hero-left-col">
              <div class="wk-hero-title-group">
                <span class="wk-hero-num">Uge ${activeWeek.week}</span>
                <input type="text" id="wk-edit-title" class="wk-hero-title-inp" value="${escapeHtml(activeWeek.title)}" placeholder="Ugeoverskrift..." title="Klik for at omdøbe ugens overskrift" />
                <div class="wk-hero-badges">
                  ${isSpecialWeek ? `<span class="badge badge-info">${activeWeek.kind === 'rejseuge' ? '✈️ Rejseuge' : '🎭 Temauge'}</span>` : ''}
                  ${!isSpecialWeek ? compactPeriods.map((p) => `<span class="wk-period-tag">${escapeHtml(p.id)}: U${p.startWeek}–${p.endWeek}</span>`).join('') : ''}
                  ${!isSpecialWeek ? `<span class="wk-period-tag wk-tpl-tag ${isScheduleSwitch ? 'is-switch' : ''}" title="Aktivt grundskema for Uge ${activeWeek.week} (kan ændres under Avanceret)">${isScheduleSwitch ? '🔀 ' : '🗓️ '}${escapeHtml(tpl.name)}</span>` : ''}
                  ${activeWeek.overrideSchedule ? '<span class="badge badge-warn">⚡ Tilpasset</span>' : ''}
                  ${activeWeek.flyttedag ? '<span class="badge badge-info" title="Markeret som flyttedag (Tilskudsbekendtgørelsen § 12 stk. 4)">⇄ Flyttedag</span>' : ''}
                  ${displayedOvernightNights > 0 ? `<span class="badge badge-neutral" title="${escapeHtml(overnightTitleAttr)}">🌙 ${displayedOvernightNights} overnat.</span>` : ''}
                  ${weekHolidays.map((h) => `<span class="wk-event-chip is-hol" title="Helligdag (${h.active ? 'undervisning slået til' : 'automatisk undervisningsfri'})">🎉 ${h.dayLabel}: ${escapeHtml(h.name)}</span>`).join('')}
                  ${weekDayModes
                    .map((dm) =>
                      dm.entry.mode === 'alt_program'
                        ? `<button type="button" class="wk-event-chip is-alt btn-quick-reopen-offday" data-day="${dm.dk}" title="Normalfag udgår — eleverne har alternativt program (klik for at nulstille til normaldag)">🔄 ${dm.dayLabel} (Alt. program): ${escapeHtml(dm.entry.label)} ×</button>`
                        : `<button type="button" class="wk-event-chip is-off btn-quick-reopen-offday" data-day="${dm.dk}" title="Undervisningsfri dag (klik for at genåbne normalundervisning)">🏖️ ${dm.dayLabel} (Fri): ${escapeHtml(dm.entry.label)} ×</button>`
                    )
                    .join('')}
                  ${earlyDepartures
                    .map(
                      (ed) => `
                    <button type="button" class="wk-event-chip is-travel btn-open-special-day" data-swid="${escapeHtml(ed.id)}" title="Afrejse / opstart i denne uge — klik for at åbne forløbet">
                      🛫 Afrejse ${isoToDayLbl[ed.startDate]}: ${escapeHtml(ed.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}${ed.startTime ? ` ${escapeHtml(formatTimeWithPeriod(ed.startTime))}` : ''} ↗
                    </button>
                  `
                    )
                    .join('')}
                </div>
              </div>

              <div class="wk-hero-subnote">
                <span class="muted" style="font-size:.76rem;">📝</span>
                <input type="text" id="wk-edit-notes" class="wk-hero-note-inp" value="${escapeHtml(activeWeek.notes || '')}" placeholder="Tilføj kort bemærkning under ugeoverskriften..." />
              </div>
            </div>

            <div class="wk-hero-controls">
              ${
                digestCount > 0
                  ? `
                <button type="button"
                        class="btn btn-sm btn-outline wk-mcal-toggle-btn ${showWeekMcalStrip ? 'is-open' : ''}"
                        id="btn-toggle-wk-mcal"
                        aria-expanded="${showWeekMcalStrip ? 'true' : 'false'}"
                        title="${showWeekMcalStrip ? 'Skjul Årskalender-rækken' : 'Vis ugens punkter fra Årskalenderen'}">
                  🗓️ Årskalender (${digestCount}) <span class="wk-mcal-chev">${showWeekMcalStrip ? '▴' : '▾'}</span>
                </button>
              `
                  : ''
              }

              <div class="wk-adv-wrap">
                <button type="button"
                        class="btn btn-sm btn-outline wk-adv-trigger ${hasActiveAdvanced ? 'has-active-meta' : ''} ${isAdvOpen ? 'is-open' : ''}"
                        id="btn-wk-adv-trigger"
                        aria-expanded="${isAdvOpen ? 'true' : 'false'}"
                        title="Grundskema, flyttedag, overnatninger og nulstilling">
                  ⚙️ Avanceret${hasActiveAdvanced ? '<span class="wk-adv-dot" aria-hidden="true"></span>' : ''}
                </button>
                <div class="wk-adv-popover ${isAdvOpen ? '' : 'hidden'}" id="wk-adv-popover">
                  <div class="wk-adv-head">
                    <strong>Ugeindstillinger · Uge ${activeWeek.week}</strong>
                  </div>
                  ${
                    activeWeek.kind === 'normal'
                      ? `
                    <label class="wk-adv-field">
                      <span class="wk-adv-lbl">Grundskema</span>
                      <select id="sel-wk-tpl" class="wk-adv-select" title="Vælg grundskema for Uge ${activeWeek.week}">
                        ${templates.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === tpl.id ? 'selected' : ''}>🗓️ ${escapeHtml(t.name)}</option>`).join('')}
                      </select>
                    </label>
                  `
                      : ''
                  }
                  <label class="wk-adv-row" title="Markér som flyttedag (Tilskudsbekendtgørelsen § 12 stk. 4)">
                    <span class="wk-adv-row-lbl">
                      <input type="checkbox" id="wk-edit-flyt" ${activeWeek.flyttedag ? 'checked' : ''} />
                      <span>⇄ Flyttedag <small>(§ 12 stk. 4)</small></span>
                    </span>
                  </label>
                  <label class="wk-adv-row" title="${escapeHtml(overnightTitleAttr)}">
                    <span>🌙 Overnatninger ude</span>
                    <input type="number" id="wk-edit-nights" class="wk-nights-inp" value="${displayedOvernightNights}" min="0" max="16" />
                  </label>
                  ${
                    activeWeek.kind === 'normal' && activeWeek.overrideSchedule
                      ? `
                    <button type="button" class="btn btn-sm btn-danger-outline wk-adv-reset-btn" id="btn-reset-override" title="Fjern manuelle skematilpasninger på ugen">↺ Nulstil til ${escapeHtml(tpl.name)}</button>
                  `
                      : ''
                  }
                  <p class="wk-adv-help">${escapeHtml(helpTip)}</p>
                </div>
              </div>
            </div>
          </div>

          ${(() => {
            if (digestCount === 0) return '';
            const mondayIso = wkDates.man || sem.startDate;
            return `
              <div class="wk-mcal-digest-strip ${showWeekMcalStrip ? '' : 'hidden'}" id="wk-mcal-digest-strip">
                <div class="wmds-items">
                  <span class="wmds-lbl">🗓️ Årskalender i Uge ${activeWeek.week}:</span>
                  ${digest.vihItems
                    .map((it) => {
                      const cat = CALENDAR_CATEGORIES[it.category] || CALENDAR_CATEGORIES.faellesskab;
                      const normSt = normalizeCalendarStatus(it.status, it.title);
                      const stIco = normSt === 'proposal' ? '💡 ' : normSt === 'planned' ? '📅 ' : '';
                      return `<span class="wmds-chip" style="background:${cat.bg};color:${cat.fg};" title="🔵 VIH (${it.dayLabel} ${formatDanishDate(it.isoDate)})">${escapeHtml(it.dayLabel)}: ${stIco}<strong>${escapeHtml(it.title)}</strong></span>`;
                    })
                    .join('')}
                  ${digest.campusItems
                    .map(
                      (ci) => `
                    <span class="wmds-chip ${ci.track === 'vies' ? 'is-vies' : 'is-kursus'}" title="${ci.track === 'vies' ? '🟠 VIES' : '🟣 Kursus'} (${ci.dayLabel} ${formatDanishDate(ci.isoDate)})">
                      ${ci.track === 'vies' ? '🟠' : '🟣'} ${escapeHtml(ci.dayLabel)}: ${escapeHtml(ci.title)}
                    </span>
                  `
                    )
                    .join('')}
                  ${digest.coordNotes
                    .map(
                      (cn) => `
                    <span class="wmds-chip is-coord" title="Koordineringsnote (${cn.dayLabel})">⚠️ ${escapeHtml(cn.dayLabel)}: ${escapeHtml(cn.note)}</span>
                  `
                    )
                    .join('')}
                </div>
                <button type="button" class="btn-link-inline" id="btn-jump-mcal-from-wk" data-iso="${escapeHtml(mondayIso)}" style="white-space:nowrap;">
                  Åbn i Årskalender →
                </button>
              </div>
            `;
          })()}

          ${
            specialDaysInWeek.length > 0
              ? `
            <div class="wk-specdays-strip">
              ${specialDaysInWeek
                .map((sd) => {
                  const mode = sd.weekIntegration || 'replace_daytime';
                  return `
                  <div class="wk-sd-item">
                    <div class="wk-sd-left">
                      <span class="badge badge-warn">⭐ Særligt forløb</span>
                      <strong>${escapeHtml(sd.icon || '⭐')} ${escapeHtml(sd.title)}</strong>
                      <span class="small muted">(${escapeHtml(formatSpecialDateTimeSpan(sd))})</span>
                      ${normalizeLinksArray(sd.links)
                        .map(
                          (lnk) =>
                            `<a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="chip" style="margin:0;font-size:.72rem;text-decoration:none;background:#f0f9ff;color:#0369a1;border:1px solid #bae6fd;">🔗 ${escapeHtml(lnk.label)} ↗</a>`
                        )
                        .join('')}
                    </div>
                    <div class="wk-sd-right">
                      <select class="wk-sd-mode-sel" data-swid="${escapeHtml(sd.id)}" title="Vælg hvordan forløbet vises i ugeskemaet herunder">
                        <option value="replace_daytime" ${mode === 'replace_daytime' ? 'selected' : ''}>🔄 Erstatter dagskema (beholder aften)</option>
                        <option value="replace_all" ${mode === 'replace_all' ? 'selected' : ''}>🔄 Erstatter hele dagen</option>
                        <option value="separate" ${mode === 'separate' ? 'selected' : ''}>📋 Kun separat plan (vis normalfag)</option>
                      </select>
                      <button type="button" class="btn btn-sm btn-outline btn-open-special-day" data-swid="${escapeHtml(sd.id)}">
                        Redigér forløb (${(sd.schedule || []).length} moduler) →
                      </button>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          `
              : ''
          }

          <div id="wk-visual-host" class="wk-inline-sched-slot"></div>
        </div>
      `;
    })()}

    <div id="wk-extra-below-host"></div>

    <div id="day-mode-modal" class="modal hidden">
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;" id="dmm-heading">⚙️ Dagstype i ugeskemaet</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Vælg om eleverne har alternativt program (normalfag udgår) eller egentlig undervisningsfri.</p>
          </div>
          <button type="button" class="modal-close-corner" id="dmm-close" title="Luk">✕</button>
        </div>
        <div id="dmm-body"></div>
      </div>
    </div>
  `;

  body.querySelectorAll('.wk-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedWeekNum = Number(btn.dataset.wk);
      renderWeekByWeekView(body, store, sem, templates);
    });
  });
  body.querySelector('#btn-prev-wk')?.addEventListener('click', () => {
    const idx = weeks.findIndex((w) => w.week === selectedWeekNum);
    if (idx > 0) {
      selectedWeekNum = weeks[idx - 1].week;
      renderWeekByWeekView(body, store, sem, templates);
    }
  });
  body.querySelector('#btn-next-wk')?.addEventListener('click', () => {
    const idx = weeks.findIndex((w) => w.week === selectedWeekNum);
    if (idx >= 0 && idx < weeks.length - 1) {
      selectedWeekNum = weeks[idx + 1].week;
      renderWeekByWeekView(body, store, sem, templates);
    }
  });

  body.querySelector('#btn-toggle-wk-mcal')?.addEventListener('click', (e) => {
    showWeekMcalStrip = !showWeekMcalStrip;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(WK_MCAL_PREF_KEY, showWeekMcalStrip ? '1' : '0');
      } catch {}
    }
    const stripEl = body.querySelector('#wk-mcal-digest-strip');
    stripEl?.classList.toggle('hidden', !showWeekMcalStrip);
    const btnEl = /** @type {HTMLElement} */ (e.currentTarget);
    btnEl.classList.toggle('is-open', showWeekMcalStrip);
    btnEl.setAttribute('aria-expanded', showWeekMcalStrip ? 'true' : 'false');
    btnEl.title = showWeekMcalStrip ? 'Skjul Årskalender-rækken' : 'Vis ugens punkter fra Årskalenderen';
    const chev = btnEl.querySelector('.wk-mcal-chev');
    if (chev) chev.textContent = showWeekMcalStrip ? '▴' : '▾';
  });

  const advTrigger = body.querySelector('#btn-wk-adv-trigger');
  const advPopover = body.querySelector('#wk-adv-popover');
  advTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.more-menu-dropdown:not(.hidden)').forEach((dd) => {
      dd.classList.add('hidden');
    });
    const nextOpen = wkAdvancedOpenWeek !== activeWeek.week;
    wkAdvancedOpenWeek = nextOpen ? activeWeek.week : null;
    advPopover?.classList.toggle('hidden', !nextOpen);
    advTrigger.classList.toggle('is-open', nextOpen);
    advTrigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  });
  advPopover?.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  body
    .querySelector('#wk-edit-title')
    ?.addEventListener('change', (e) => store.updateWeek(activeWeek.week, { title: e.target.value }));
  body
    .querySelector('#wk-edit-notes')
    ?.addEventListener('change', (e) => store.updateWeek(activeWeek.week, { notes: e.target.value }));
  body
    .querySelector('#wk-edit-flyt')
    ?.addEventListener('change', (e) => store.updateWeek(activeWeek.week, { flyttedag: e.target.checked }));
  body.querySelector('#wk-edit-nights')?.addEventListener('change', (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const nextNights = Math.max(0, Math.min(16, Number(inp.value) || 0));
    if (activeHeroSw) {
      store.updateSpecialWeek(activeHeroSw.id, { overnightNights: nextNights });
    } else {
      store.updateWeek(activeWeek.week, { overnightNights: nextNights });
    }
  });

  // Bekræftelse ved skift af grundskema hvis ugen har tilpasninger!
  body.querySelector('#sel-wk-tpl')?.addEventListener('change', (e) => {
    if (activeWeek.overrideSchedule && activeWeek.overrideSchedule.length > 0) {
      const ok = confirm(
        `Skift af grundskema på Uge ${activeWeek.week} nulstiller ugens indlagte forstyrrelser/tilpasninger. Vil du fortsætte?`
      );
      if (!ok) {
        e.target.value = tpl.id;
        return;
      }
    }
    store.updateWeek(activeWeek.week, { scheduleTemplateId: e.target.value, overrideSchedule: null });
  });

  // Bekræftelse ("Accepter") på "Nulstil til grundskema" så man aldrig mister arbejde ved fejlklik!
  body.querySelector('#btn-reset-override')?.addEventListener('click', () => {
    const ok = confirm(
      `Vil du nulstille Uge ${activeWeek.week} til "${tpl.name}"?\n\nAlle forstyrrelser og ændringer, du har lagt ind på denne uges skema, fjernes.`
    );
    if (!ok) return;
    store.resetWeekOverride(activeWeek.week);
    showToast(`Uge ${activeWeek.week} er nulstillet til ${tpl.name}`);
  });

  body.querySelectorAll('.btn-central-viggo').forEach((vBtn) => {
    vBtn.addEventListener('click', async () => {
      const synced = await store.toggleViggoDaySync(vBtn.dataset.vkey, '');
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  body.querySelector('#btn-jump-mcal-from-wk')?.addEventListener('click', (e) => {
    const focusIso = e.currentTarget.dataset.iso;
    const yr = (sem.startDate || '2027-01-01').slice(0, 4);
    const isSpring = Number((sem.startDate || '2027-01-01').slice(5, 7)) <= 6;
    jumpToMasterCalendarRange({
      startDate: isSpring ? `${yr}-01-01` : `${yr}-08-01`,
      endDate: isSpring ? `${yr}-06-30` : `${yr}-12-31`,
      focusIso
    });
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar' } }));
  });

  body.querySelectorAll('.btn-open-special-day').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectSpecialWeekInView(btn.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  body.querySelectorAll('.wk-sd-mode-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await store.updateSpecialWeek(sel.dataset.swid, { weekIntegration: sel.value }, false);
      showToast('✓ Opdaterede visning af særligt forløb i ugeskemaet');
    });
  });

  body.querySelectorAll('.btn-quick-reopen-offday').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.setWeekOffDay(activeWeek.week, btn.dataset.day, '');
      showToast('✓ Genåbnede normalundervisning på dagen');
    });
  });

  const host = body.querySelector('#wk-visual-host');
  const belowHost = body.querySelector('#wk-extra-below-host');

  if (isSpecialWeek && matchingSpecials.length > 0) {
    const activeSwId =
      selectedTrackByWeek[activeWeek.week] &&
      matchingSpecials.some((s) => s.id === selectedTrackByWeek[activeWeek.week])
        ? selectedTrackByWeek[activeWeek.week]
        : matchingSpecials[0].id;
    const chosenSw = matchingSpecials.find((s) => s.id === activeSwId) || matchingSpecials[0];

    const swProposals = chosenSw.proposals || [];
    const activePropId = getSelectedProposalId('special', chosenSw.id, swProposals);
    const activeProp = activePropId ? swProposals.find((p) => p.id === activePropId) : null;
    const chosenCustomDays = buildDateRangeColumns(chosenSw.startDate, chosenSw.endDate);
    const daysForTpl = chosenCustomDays
      ? chosenCustomDays.map((c) => c.key)
      : chosenSw.dayCount === 7
        ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']
        : ['man', 'tir', 'ons', 'tor', 'fre'];
    const dayColsForBar = chosenCustomDays || daysForTpl.map((k) => ({ key: k, label: k.toUpperCase() }));

    // Skemaeksempler (`activeProp`) gælder for Fællesskemaet og nedarves live på sporene!
    const baseCommonRaw = activeProp ? activeProp.schedule || [] : chosenSw.schedule || [];
    const trackCtx = resolveActiveSpecialWeekTrackContext(chosenSw, baseCommonRaw, chosenCustomDays);
    const shownSchedule = trackCtx.editorSchedule;

    const swChecklist = (sem.checklist || []).filter(
      (c) =>
        !c.archived &&
        !c.done &&
        !c.targetOfferingId &&
        checklistItemMatchesWeek(c, activeWeek.week) &&
        (!c.sourceId || c.sourceType !== 'special' || c.sourceId === chosenSw.id)
    );

    const rerenderOvWeek = () =>
      preserveViewportDuring(body, () => renderWeekByWeekView(body, store, sem, templates));

    const insertInlineTemplate = async () => {
      const tplBlocks = [];
      daysForTpl.forEach((d, i) => {
        tplBlocks.push({
          id: `t1-${i}`,
          day: d,
          title: 'Morgenmad',
          start: '07:30',
          end: '08:15',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        tplBlocks.push({
          id: `t2-${i}`,
          day: d,
          title: 'Formiddagsmodul',
          start: '09:00',
          end: '12:00',
          color: '#2563eb',
          textColor: '#ffffff',
          type: 'undervisning',
          ubakPct: 55,
          note: ''
        });
        tplBlocks.push({
          id: `t3-${i}`,
          day: d,
          title: 'Frokost',
          start: '12:00',
          end: '12:45',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        tplBlocks.push({
          id: `t4-${i}`,
          day: d,
          title: 'Eftermiddagsmodul',
          start: '13:30',
          end: '16:00',
          color: '#22c55e',
          textColor: '#ffffff',
          type: 'undervisning',
          ubakPct: 55,
          note: ''
        });
        tplBlocks.push({
          id: `t5-${i}`,
          day: d,
          title: 'Aftensamling / Fællesskab',
          start: '19:30',
          end: '21:00',
          color: '#7c3aed',
          textColor: '#ffffff',
          type: 'samvaer',
          ubakPct: 0,
          note: ''
        });
      });
      if (activeProp && trackCtx.mode === 'common') {
        await store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: tplBlocks }
          },
          false
        );
      } else if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        await store.updateSpecialWeekSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          { schedule: tplBlocks },
          false
        );
      } else {
        await store.updateSpecialWeek(chosenSw.id, { schedule: tplBlocks });
      }
      showToast(`⚡ Indsatte ${daysForTpl.length}-dags skabelon`);
    };

    const insertInlineMealsOnly = async () => {
      const mealBlocks = [];
      daysForTpl.forEach((d, i) => {
        mealBlocks.push({
          id: `m1-${i}`,
          day: d,
          title: 'Morgenmad',
          start: '07:30',
          end: '08:15',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        mealBlocks.push({
          id: `m2-${i}`,
          day: d,
          title: 'Frokost',
          start: '12:00',
          end: '12:45',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        mealBlocks.push({
          id: `m3-${i}`,
          day: d,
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
      if (activeProp && trackCtx.mode === 'common') {
        await store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: mealBlocks }
          },
          false
        );
      } else {
        await store.updateSpecialWeek(chosenSw.id, { schedule: mealBlocks });
      }
      showToast('☕ Indsatte dagens måltider');
    };

    const copyNormalWeekIntoInlineSw = async () => {
      if (
        shownSchedule.length > 0 &&
        !confirm(
          'Vil du kopiere alle moduler fra normalugens fagskema (Idræt, Kompetence, Fællesfag osv.) ind her?\n\n(Du kan altid tømme skemaet igen under ⋯ i hjørnet).'
        )
      ) {
        return;
      }
      if (activeProp) {
        await store.loadBaseScheduleIntoProposal({
          targetKind: 'special',
          targetId: chosenSw.id,
          proposalId: activeProp.id
        });
      } else {
        await store.applyBaseScheduleToSpecialWeek(chosenSw.id);
      }
      showToast('🗓️ Kopierede normalugens fagskema ind');
    };

    host.innerHTML = `
      <div class="wk-embedded-vsched">
        <div class="parallel-tracks-bar compact">
          <div class="ptb-tabs">
            ${matchingSpecials
              .map((sw) => {
                const swCols = buildDateRangeColumns(sw.startDate, sw.endDate);
                const trkSum = summarizeSubTracksHoursAndUbak(sw.schedule || [], sw.subTracks, (sched) =>
                  computeVisualScheduleStats(sched, undefined, null, swCols)
                );
                const hasSched = trkSum.avgHours > 0 || (sw.schedule || []).length > 0;
                const pCnt = (sw.proposals || []).length;
                const cleanName = sw.title
                  .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
                  .replace(/\s*\((Rejseuge|Hjemmespor|Temauge)\)\s*$/i, '');
                return `
                <button type="button" class="ptb-tab ${sw.id === chosenSw.id ? 'active' : ''}" data-swid="${escapeHtml(sw.id)}">
                  <span>${escapeHtml(sw.icon || '✈️')} ${escapeHtml(cleanName)}</span>
                  <span class="ptb-meta ${hasSched ? 'is-ok' : 'is-warn'}">${hasSched ? `✓ ${trkSum.avgHours} t.` : '⚠ Tomt'}${pCnt ? ` · 💡${pCnt}` : ''}</span>
                </button>
              `;
              })
              .join('')}
            <button type="button" class="prop-add-pill" id="btn-add-parallel-track" title="Tilføj parallelt forløb i Uge ${activeWeek.week} (fx Hjemmespor)">+ Forløb</button>
          </div>
          <div class="head-actions">
            <button type="button" class="btn btn-sm ${chosenSw.studentShare?.enabled || chosenSw.staffShare?.enabled ? 'btn-primary' : 'btn-outline'}" id="btn-inline-sw-share" title="Del skemaet med eleverne via QR-kode og direkte link">
              📱 ${chosenSw.studentShare?.enabled || chosenSw.staffShare?.enabled ? 'QR aktiv ✓' : 'QR & Del'}
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-goto-special-tab">Åbn forløbsside (formål &amp; stamdata) →</button>
          </div>
        </div>

        ${renderProposalsBarHtml({
          targetKind: 'special',
          targetId: chosenSw.id,
          proposals: swProposals,
          activeProposalId: activePropId,
          liveLabel: trackCtx.hasTracks ? 'Gældende Fællesskema' : 'Gældende',
          scopePrefix: trackCtx.hasTracks ? '🌐 Fællesskema:' : '',
          hideWhenEmpty: true
        })}

        ${renderSpecialWeekSubTracksBarHtml(chosenSw, trackCtx, store.state.teachers, dayColsForBar, activeProp ? activeProp.name : '')}

        <div id="sw-single-host"></div>
      </div>
    `;
    if (belowHost) {
      belowHost.innerHTML = renderSpecialWeekModulesPlanHtml({
        sem,
        sw: chosenSw,
        trackCtx,
        activeProp,
        customDays: chosenCustomDays,
        shownSchedule,
        teachersList: store.state.teachers
      });
    }

    const bindSwPropsAndTracks = () => {
      bindProposalsBar(host, store, {
        targetKind: 'special',
        targetId: chosenSw.id,
        proposals: swProposals,
        onRerender: rerenderOvWeek
      });
      bindSpecialWeekSubTracksEvents(host, store, chosenSw, trackCtx, {
        onRerender: rerenderOvWeek
      });
    };
    bindSwPropsAndTracks();

    host.querySelectorAll('.ptb-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedTrackByWeek[activeWeek.week] = /** @type {HTMLElement} */ (btn).dataset.swid;
        rerenderOvWeek();
      });
    });

    host.querySelector('#btn-add-parallel-track')?.addEventListener('click', async () => {
      const name = prompt(
        `Navn på nyt parallelt forløb i Uge ${activeWeek.week} (fx "Hjemme på VIH" eller "Kulturrejse"):`
      );
      if (!name || !name.trim()) return;
      const isHome = name.toLowerCase().includes('hjemme');
      const created = await store.addSpecialWeek({
        week: activeWeek.week,
        category: isHome ? 'hjemmespor' : 'rejseuge',
        icon: isHome ? '🏡' : '✈️',
        title: `Uge ${activeWeek.week} — ${name.trim()}`,
        subtitle: '',
        dayCount: isHome ? 5 : 7,
        leaders: store.currentUser ? [store.currentUser.id] : [],
        overnightNights: 0,
        purpose: ''
      });
      selectedTrackByWeek[activeWeek.week] = created.id;
      showToast(`Tilføjede "${created.title}"`);
    });

    host.querySelector('#btn-inline-sw-share')?.addEventListener('click', () => {
      openSpecialWeekShareModal(store, chosenSw.id);
    });

    host.querySelector('#btn-goto-special-tab')?.addEventListener('click', () => {
      selectSpecialWeekInView(chosenSw.id);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });

    const swContextBadge =
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? `${trackCtx.activeSubTrack.icon} Spor: ${trackCtx.activeSubTrack.name}`
        : trackCtx.mode === 'all'
          ? '👁️ Alle spor samlet'
          : activeProp
            ? `💡 Eksempel: ${activeProp.name}`
            : trackCtx.hasTracks
              ? '🌐 Fællesskema'
              : '✓ Gældende skema';

    const swContextTone =
      trackCtx.mode === 'track'
        ? 'track'
        : activeProp
          ? 'draft'
          : trackCtx.hasTracks && trackCtx.mode === 'common'
            ? 'common'
            : 'live';

    const swMoreItems = [
      {
        label: '💡 + Nyt skemaeksempel / udkast...',
        sub: trackCtx.hasTracks
          ? 'Lav alternativt udkast til 🌐 Fællesskemaet'
          : 'Afprøv en variant uden at røre det gældende skema',
        onClick: () =>
          promptAndCreateScheduleProposal(store, {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposals: swProposals,
            basis: 'current',
            onRerender: rerenderOvWeek
          })
      },
      {
        label: '🔀 + Tilføj spor (nedarver fra Fællesskema)...',
        sub: 'Fx Boldspil og Cykling med fælles morgen-/aftensamling',
        onClick: () => promptAndCreateSubTrack(store, chosenSw, trackCtx, rerenderOvWeek)
      },
      ...(trackCtx.mode === 'common'
        ? [
            {
              dividerBefore: true,
              label: `⚡ Indsæt ${daysForTpl.length}-dags temaskabelon`,
              sub: 'Måltider + formiddags-, eftermiddags- og aftenmodul',
              onClick: insertInlineTemplate
            },
            {
              label: '☕ Indsæt kun måltider',
              sub: 'Morgenmad, frokost og aftensmad',
              onClick: insertInlineMealsOnly
            },
            {
              label: '🗓️ Kopiér normalugens fagskema ind',
              sub: 'Indsætter almindelige fagblokke (Idræt, Kompetence m.fl.)',
              onClick: copyNormalWeekIntoInlineSw
            }
          ]
        : []),
      {
        dividerBefore: true,
        label: `🗑 Slet forløbet "${chosenSw.title}"`,
        danger: true,
        onClick: async () => {
          if (!confirm(`Vil du slette "${chosenSw.title}"?`)) return;
          delete selectedTrackByWeek[activeWeek.week];
          const trash = await store.deleteSpecialWeek(chosenSw.id);
          showUndoToast(
            `🗑 "${chosenSw.title}" flyttet til papirkurven`,
            trash ? () => store.restoreTrashItem(trash.id) : null
          );
        }
      }
    ];

    const swEmptyStarters =
      trackCtx.mode === 'common'
        ? [
            {
              label: `⚡ Indsæt ${daysForTpl.length}-dags temaskabelon`,
              primary: true,
              onClick: insertInlineTemplate
            },
            { label: '☕ Start kun med måltider', onClick: insertInlineMealsOnly },
            {
              label: '🔀 Opdel i Fællesskema + Spor',
              onClick: () => promptAndCreateSubTrack(store, chosenSw, trackCtx, rerenderOvWeek)
            }
          ]
        : [];

    const saveInlineSwScheduleTarget = (newSched, silent = false) => {
      if (activeProp && trackCtx.mode === 'common') {
        return store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: newSched }
          },
          silent
        );
      }
      if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        return store.updateSpecialWeekSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          { schedule: newSched },
          silent
        );
      }
      return store.updateSpecialWeek(chosenSw.id, { schedule: newSched }, silent);
    };

    mountVisualScheduleEditor(host.querySelector('#sw-single-host'), {
      schedule: shownSchedule,
      mode: 'special',
      dayCount: daysForTpl.length,
      customDays: chosenCustomDays,
      travelMeta: {
        startDate: chosenSw.startDate,
        startTime: chosenSw.startTime,
        endDate: chosenSw.endDate,
        endTime: chosenSw.endTime
      },
      title: chosenSw.title,
      subtitle: chosenSw.subtitle || `Uge ${chosenSw.week}`,
      semesterTitle: sem.title,
      semester: sem,
      weekNum: activeWeek.week,
      contextBadge: swContextBadge,
      contextTone: swContextTone,
      compactHeader: true,
      moreMenuItems: swMoreItems,
      emptyStarterActions: swEmptyStarters,
      allowClearSchedule: trackCtx.mode !== 'all',
      subTracksForExport: trackCtx.subTracks || [],
      onCreateProposalFromImport: (blocks, propLabel) =>
        createProposalFromImportedSchedule(store, {
          targetKind: 'special',
          targetId: chosenSw.id,
          proposals: swProposals,
          customSchedule: blocks,
          label: propLabel,
          onRerender: rerenderOvWeek
        }),
      onImportMultiTrack: async ({ commonBlocks, tracks, importMode }) => {
        const res = await store.importMultiTrackToSpecialWeek(chosenSw.id, {
          commonBlocks,
          tracks,
          importMode
        });
        showUndoToast(
          `📋 Importerede fællesskema + ${tracks.length} spor på "${chosenSw.title}"`,
          res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
        );
        rerenderOvWeek();
      },
      onRecordScheduleTrash: (prevBlocks, label) => {
        store.recordCustomSemesterTrash(
          'schedule_blocks',
          label,
          chosenSw.title,
          trackCtx.mode === 'track' && trackCtx.activeSubTrack
            ? {
                scopeKind: 'special_track',
                swId: chosenSw.id,
                trackId: trackCtx.activeSubTrack.id,
                previousSchedule: prevBlocks
              }
            : { scopeKind: 'special', swId: chosenSw.id, previousSchedule: prevBlocks }
        );
      },
      teachersList: store.state.teachers,
      weekChecklistItems: swChecklist,
      disruptionPalette: store.getDisruptionPalette(),
      onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
      onResetDisruptionPalette: () => store.resetDisruptionPalette(),
      viggoFallbackPrefix: trackCtx.activeSubTrack
        ? `${chosenSw.id}::${trackCtx.activeSubTrack.id}`
        : chosenSw.id,
      onToggleViggoDay: async (vKey, sig) => {
        const synced = await store.toggleViggoDaySync(vKey, sig);
        showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
      },
      onBatchViggoWeek: async (entries, targetState) => {
        await store.setViggoDaysBatch(entries, targetState);
        showToast(
          targetState
            ? `🔵 Markerede alle ${entries.length} dage i ugen som lagt i Viggo!`
            : '⚪ Nulstillede Viggo-markering for ugen'
        );
      },
      scheduleNotesHtml: chosenSw.scheduleNotes || '',
      scheduleNoteConfig: {
        id: 'rte-inline-sw-sched-note',
        label: '📝 Kort note til ugens skema',
        initialHtml: chosenSw.scheduleNotes || '',
        placeholder:
          'Skriv en kort note under skemaet (fx mødetid, transport, påklædning eller praktisk info)...',
        onSave: (val) => store.updateSpecialWeek(chosenSw.id, { scheduleNotes: val }, true)
      },
      readOnly: trackCtx.mode === 'all',
      initialEditBlockId: trackCtx.initialEditBlockId,
      inheritedTrackLabel: trackCtx.activeSubTrack
        ? `${trackCtx.activeSubTrack.icon} ${trackCtx.activeSubTrack.name}`
        : '',
      onEditInCommonSchedule: (cbid) => {
        setSelectedSpecialWeekSubTrack(chosenSw.id, '__common__', cbid);
        rerenderOvWeek();
      },
      onCustomizeCommonBlockOnTrack: async (cbid) => {
        if (!trackCtx.activeSubTrack) return;
        const clonedId = await store.customizeCommonBlockOnSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          cbid
        );
        if (clonedId) setSelectedSpecialWeekSubTrack(chosenSw.id, trackCtx.activeSubTrack.id, clonedId);
        showToast(`✂️ Oprettede lokal tilpasning på ${trackCtx.activeSubTrack.name}`);
        rerenderOvWeek();
      },
      onExcludeCommonBlockOnTrack: async (cbid) => {
        if (!trackCtx.activeSubTrack) return;
        await store.excludeCommonBlockOnSubTrack(chosenSw.id, trackCtx.activeSubTrack.id, cbid);
        showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
      },
      onSelectCombinedBlock: (blk) => {
        if (blk._fromSubTrackId)
          setSelectedSpecialWeekSubTrack(chosenSw.id, blk._fromSubTrackId, blk._fromSubTrackBlockId || null);
        else setSelectedSpecialWeekSubTrack(chosenSw.id, '__common__', blk._commonBlockId || blk.id);
        rerenderOvWeek();
      },
      onAfterRender: () => bindSwPropsAndTracks(),
      onNavigateWeek: (delta) => {
        const idx = weeks.findIndex((w) => w.week === selectedWeekNum);
        const nxt = weeks[idx + delta];
        if (nxt) {
          selectedWeekNum = nxt.week;
          rerenderOvWeek();
        }
      },
      onChecklistItemPlaced: (chkId, dayKey) => {
        if (!activeProp) {
          store.markChecklistPlacedOnSchedule(chkId, activeWeek.week, dayKey);
          showToast(`👌 Krydsede punktet af på Kalendertjeklisten (lagt i Uge ${activeWeek.week})`);
        } else {
          showToast('📌 Punkt lagt ind i eksemplet (krydses af på tjeklisten, når eksemplet gøres gældende)');
        }
      },
      onMoveBlockToIsoDate: (updatedBlk, targetIso) =>
        store.moveScheduleBlockToIsoDate({
          targetIso,
          updatedBlock: updatedBlk,
          preferSpecial: true,
          excludeSwId: chosenSw.id
        }),
      onChange: (newSched) => saveInlineSwScheduleTarget(newSched, false)
    });

    bindSpecialWeekModulesPlanEvents({
      zoneEl: belowHost || host,
      store,
      sem,
      sw: chosenSw,
      trackCtx,
      activeProp,
      customDays: chosenCustomDays,
      resolveTrackContext: (freshSwNow, rawCommonNow) =>
        resolveActiveSpecialWeekTrackContext(freshSwNow, rawCommonNow, chosenCustomDays),
      saveScheduleTarget: saveInlineSwScheduleTarget,
      flushKey: 'ov::sw_modules'
    });
  } else {
    const wkProposals = activeWeek.proposals || [];
    const activePropId = getSelectedProposalId('week', activeWeek.week, wkProposals);
    const activeProp = activePropId ? wkProposals.find((p) => p.id === activePropId) : null;
    const effectiveSchedule = activeProp
      ? activeProp.schedule || []
      : activeWeek.overrideSchedule || tpl.schedule || [];

    if (belowHost) belowHost.innerHTML = '';
    host.innerHTML = `
      <div class="wk-embedded-vsched">
        ${renderProposalsBarHtml({
          targetKind: 'week',
          targetId: activeWeek.week,
          proposals: wkProposals,
          activeProposalId: activePropId,
          hideWhenEmpty: true
        })}
        <div id="normal-wk-editor"></div>
      </div>
    `;

    const bindWkProps = () =>
      bindProposalsBar(host, store, {
        targetKind: 'week',
        targetId: activeWeek.week,
        proposals: wkProposals,
        onRerender: () =>
          preserveViewportDuring(body, () => renderWeekByWeekView(body, store, sem, templates))
      });
    bindWkProps();

    mountVisualScheduleEditor(host.querySelector('#normal-wk-editor'), {
      schedule: effectiveSchedule,
      baseSchedule: tpl.schedule || [],
      mode: 'week_override',
      dayCount: 5,
      title: activeProp
        ? `Uge ${activeWeek.week} — ${activeProp.name}`
        : `Uge ${activeWeek.week} — ${activeWeek.title}`,
      subtitle: activePeriods.map((p) => p.name).join(' · ') || `Uge ${activeWeek.week}`,
      semesterTitle: sem.title,
      semester: sem,
      weekNum: activeWeek.week,
      weekObj: activeWeek,
      scheduleNotesHtml: activeWeek.scheduleNotes || '',
      scheduleNoteConfig: {
        id: 'rte-normal-wk-sched-note',
        label: `📝 Kort note til skemaet (Uge ${activeWeek.week})`,
        initialHtml: activeWeek.scheduleNotes || '',
        placeholder:
          'Skriv evt. en kort formateret note under ugeskemaet (fx særlige tidspunkter, omlægninger eller beskeder til ugen)...',
        onSave: (val) => store.updateWeek(activeWeek.week, { scheduleNotes: val }, true)
      },
      contextBadge: activeProp
        ? `💡 Eksempel: ${activeProp.name}`
        : activeWeek.overrideSchedule
          ? '⚡ Tilpasset ugeskema'
          : `🗓️ ${tpl.name}`,
      contextTone: activeProp ? 'draft' : 'live',
      compactHeader: true,
      onCreateProposalFromImport: (blocks, propLabel) =>
        createProposalFromImportedSchedule(store, {
          targetKind: 'week',
          targetId: activeWeek.week,
          proposals: wkProposals,
          customSchedule: blocks,
          label: propLabel,
          onRerender: () => renderWeekByWeekView(body, store, sem, templates)
        }),
      moreMenuItems: [
        {
          label: '💡 + Nyt skemaeksempel / udkast...',
          sub: 'Afprøv en variant af ugeskemaet uden at ændre det gældende',
          onClick: () =>
            promptAndCreateScheduleProposal(store, {
              targetKind: 'week',
              targetId: activeWeek.week,
              proposals: wkProposals,
              basis: 'current',
              onRerender: () => renderWeekByWeekView(body, store, sem, templates)
            })
        },
        ...(activeWeek.overrideSchedule && !activeProp
          ? [
              {
                dividerBefore: true,
                label: '↺ Nulstil til ugens Grundskema',
                sub: 'Fjerner manuelle tilpasninger i denne uge',
                danger: true,
                onClick: async () => {
                  if (!confirm(`Vil du nulstille Uge ${activeWeek.week} til ${tpl.name}?`)) return;
                  const trash = await store.resetWeekOverride(activeWeek.week);
                  showUndoToast(
                    `↺ Nulstillede Uge ${activeWeek.week} til Grundskemaet`,
                    trash ? () => store.restoreTrashItem(trash.id) : null
                  );
                }
              }
            ]
          : [])
      ],
      onAfterRender: () => bindWkProps(),
      teachersList: store.state.teachers,
      weekChecklistItems: weekChecklist,
      disruptionPalette: store.getDisruptionPalette(),
      onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
      onResetDisruptionPalette: () => store.resetDisruptionPalette(),
      isAlternateTemplate: Boolean(templates.length > 0 && tpl.id !== templates[0].id),
      viggoFallbackPrefix: `wk${activeWeek.week}`,
      onToggleViggoDay: async (vKey, sig) => {
        const synced = await store.toggleViggoDaySync(vKey, sig);
        showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
      },
      onBatchViggoWeek: async (entries, targetState) => {
        await store.setViggoDaysBatch(entries, targetState);
        showToast(
          targetState
            ? `🔵 Markerede ${entries.length} tilpassede dage i Uge ${activeWeek.week} som lagt i Viggo!`
            : '⚪ Nulstillede Viggo-markering for ugen'
        );
      },
      onNavigateWeek: (delta) => {
        const idx = weeks.findIndex((w) => w.week === selectedWeekNum);
        const nxt = weeks[idx + delta];
        if (nxt) {
          selectedWeekNum = nxt.week;
          renderWeekByWeekView(body, store, sem, templates);
        }
      },
      onToggleOffDay: (dayKey) => {
        const dayTitleMap = { man: 'Mandag', tir: 'Tirsdag', ons: 'Onsdag', tor: 'Torsdag', fre: 'Fredag' };
        const wkDatesMap = getWeekDatesMap(sem, activeWeek.week);
        const iso = wkDatesMap[dayKey] || '';
        const holObj = (sem.holidays || []).find((h) => h.date === iso);
        const isHolActive = Boolean(activeWeek.activeHolidayDays?.[dayKey]);
        const curEntry = normalizeWeekDayModeEntry(activeWeek.offDays?.[dayKey]);
        const dmModal = body.querySelector('#day-mode-modal');
        const dmBody = body.querySelector('#dmm-body');
        const dmHeading = body.querySelector('#dmm-heading');
        if (!dmModal || !dmBody) return;

        if (dmHeading)
          dmHeading.textContent = `⚙️ ${dayTitleMap[dayKey] || dayKey}${iso ? ' (' + formatDanishDate(iso) + ')' : ''} · Uge ${activeWeek.week}`;
        const defAlt =
          curEntry?.mode === 'alt_program'
            ? curEntry.label
            : /gensyn/i.test(activeWeek.title)
              ? 'Gensynsweekend'
              : 'Alternativt program';
        const defOff =
          curEntry?.mode === 'off_day'
            ? curEntry.label
            : /restitution/i.test(activeWeek.title)
              ? 'Restitutionsdag'
              : 'Undervisningsfri';

        dmBody.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:.65rem;">
            ${
              holObj
                ? `
              <div class="dmm-option-box ${isHolActive ? 'is-selected' : ''}" style="border-color:#fca5a5;background:#fef2f2;">
                <div style="font-weight:700;font-size:.88rem;color:#991b1b;margin-bottom:.2rem;">🎉 Helligdag: ${escapeHtml(holObj.name)}</div>
                <div class="small muted" style="margin-bottom:.5rem;">
                  Helligdage er som standard undervisningsfri i skemaet. Brug kun override herunder, hvis I ekstraordinært gennemfører normalundervisning på selve helligdagen.
                </div>
                <button type="button" class="btn btn-sm ${isHolActive ? 'btn-outline' : 'btn-primary'}" id="dmm-toggle-hol">
                  ${isHolActive ? '🏖️ Luk normalundervisning igen (standard for helligdag)' : '✓ Override helligdag: Gennemfør normalundervisning'}
                </button>
              </div>
            `
                : ''
            }

            <div class="dmm-option-box ${curEntry?.mode === 'alt_program' ? 'is-selected' : ''}">
              <div style="font-weight:700;font-size:.88rem;margin-bottom:.2rem;">🔄 Alternativt program (Normalfag udgår — eleverne har IKKE fri)</div>
              <div class="small muted" style="margin-bottom:.45rem;">Brug ved fx afrejsedag eller fællesdag: Normalfag aflyses automatisk, måltider står kvar, og du lægger dagens alternative programbrikker ind.</div>
              <div style="display:flex;gap:.4rem;">
                <input type="text" id="dmm-alt-inp" value="${escapeHtml(defAlt)}" placeholder="Fx Afrejsedag, Fællesdag..." style="flex:1;" />
                <button type="button" class="btn btn-primary btn-sm" id="dmm-save-alt">Sæt alt. program</button>
              </div>
            </div>

            <div class="dmm-option-box ${curEntry?.mode === 'off_day' ? 'is-selected' : ''}">
              <div style="font-weight:700;font-size:.88rem;margin-bottom:.2rem;">🏖️ Undervisningsfri / Restitutionsdag</div>
              <div class="small muted" style="margin-bottom:.45rem;">Brug ved fx Restitutionsfredag, hvor eleverne reelt har fri uden skemalagt program (dækkes evt. af en Flyttedag).</div>
              <div style="display:flex;gap:.4rem;">
                <input type="text" id="dmm-off-inp" value="${escapeHtml(defOff)}" placeholder="Fx Restitutionsfredag..." style="flex:1;" />
                <button type="button" class="btn btn-outline btn-sm" id="dmm-save-off">Sæt fridag</button>
              </div>
            </div>

            ${
              curEntry
                ? `
              <button type="button" class="btn btn-outline" id="dmm-restore-normal" style="width:100%;">
                ↺ Nulstil til normal skemadag (alle normalfag kører)
              </button>
            `
                : ''
            }

            <div style="padding-top:.45rem;border-top:1px solid var(--border);display:flex;justify-content:flex-end;">
              <button type="button" class="btn-link-inline" id="dmm-goto-central">⚙️ Se & redigér alle semestrets helligdage og dagstyper samlet →</button>
            </div>
          </div>
        `;
        dmModal.classList.remove('hidden');

        const closeDm = () => dmModal.classList.add('hidden');
        body.querySelector('#dmm-close')?.addEventListener('click', closeDm, { once: true });
        dmModal.onclick = (ev) => {
          if (ev.target === dmModal) closeDm();
        };

        dmBody.querySelector('#dmm-toggle-hol')?.addEventListener('click', async () => {
          closeDm();
          await store.toggleWeekHolidayTeaching(activeWeek.week, dayKey);
          showToast(
            isHolActive
              ? `🎉 ${holObj.name} sat tilbage til undervisningsfri`
              : `✓ Override slået til: Normalundervisning vises på ${holObj.name}`
          );
        });
        dmBody.querySelector('#dmm-save-alt')?.addEventListener('click', async () => {
          const lbl = (dmBody.querySelector('#dmm-alt-inp')?.value || '').trim() || 'Alternativt program';
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, { mode: 'alt_program', label: lbl });
          showToast(`🔄 ${dayTitleMap[dayKey]} sat til alternativt program (${lbl})`);
        });
        dmBody.querySelector('#dmm-save-off')?.addEventListener('click', async () => {
          const lbl = (dmBody.querySelector('#dmm-off-inp')?.value || '').trim() || 'Undervisningsfri';
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, { mode: 'off_day', label: lbl });
          showToast(`🏖️ ${dayTitleMap[dayKey]} markeret undervisningsfri (${lbl})`);
        });
        dmBody.querySelector('#dmm-restore-normal')?.addEventListener('click', async () => {
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, '');
          showToast(`✓ ${dayTitleMap[dayKey]} er normal skemadag igen`);
        });
        dmBody.querySelector('#dmm-goto-central')?.addEventListener('click', () => {
          closeDm();
          flowSubTab = 'daytypes';
          window.dispatchEvent(
            new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'daytypes' } })
          );
        });
      },
      onToggleHolidayTeaching: async (dayKey) => {
        await store.toggleWeekHolidayTeaching(activeWeek.week, dayKey);
      },
      onOpenSpecialDay: (swId) => {
        selectSpecialWeekInView(swId);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
      },
      onChecklistItemPlaced: (chkId, dayKey) => {
        if (!activeProp) {
          store.markChecklistPlacedOnSchedule(chkId, activeWeek.week, dayKey);
          showToast(`👌 Krydsede punktet af på Kalendertjeklisten (lagt i Uge ${activeWeek.week})`);
        } else {
          showToast('📌 Punkt lagt ind i forslaget (krydses af på tjeklisten, når forslaget gøres gældende)');
        }
      },
      onSaveLinkedLesson: async (offeringId, lessonData, silent = false) => {
        await store.upsertLinkedLessonFromSchedule(offeringId, lessonData, silent);
        showToast('✓ Opdaterede indholdsplanen direkte fra ugeskemaet!');
      },
      onMoveBlockToIsoDate: (updatedBlk, targetIso) =>
        store.moveScheduleBlockToIsoDate({
          targetIso,
          updatedBlock: updatedBlk,
          preferSpecial: false
        }),
      onBlockMoved: (oldBlk, newBlk) => {
        if (!activeProp) {
          store.syncLinkedLessonOnBlockMove(activeWeek.week, oldBlk, newBlk);
        }
      },
      onChange: (newBlocks) => {
        if (activeProp) {
          store.updateScheduleProposal(
            {
              targetKind: 'week',
              targetId: activeWeek.week,
              proposalId: activeProp.id,
              updates: { schedule: newBlocks }
            },
            true
          );
        } else {
          store.saveWeekOverrideSchedule(activeWeek.week, newBlocks, true);
        }
      }
    });
  }
}

function renderTemplatesView(body, store, sem, templates) {
  const activeTpl = templates.find((t) => t.id === selectedTplId) || templates[0];
  const periods = sem.periods || [];
  const allGroups = Object.values(FAGGRUPPER);

  body.innerHTML = `
    <details class="card collapsible-card" style="margin-bottom:1rem;">
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">Perioder & Fagskift (${periods.length})</span>
          <div class="summary-pills">
            ${periods.map((p) => `<span class="chip"><strong>${escapeHtml(p.id)}</strong> U${p.startWeek}–${p.endWeek}</span>`).join('')}
          </div>
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:72px;">Kode</th>
                <th style="width:185px;">Periodenavn</th>
                <th style="width:78px;">Fra uge</th>
                <th style="width:78px;">Til uge</th>
                <th>Fagkategorier der skifter / følger denne periode</th>
                <th style="width:52px;"></th>
              </tr>
            </thead>
            <tbody>
              ${periods
                .map(
                  (p) => `
                <tr class="per-row" data-pid="${escapeHtml(p.id)}">
                  <td><strong>${escapeHtml(p.id)}</strong></td>
                  <td><input type="text" class="per-name full-w" value="${escapeHtml(p.name)}" /></td>
                  <td><input type="number" class="per-start full-w" min="1" max="52" value="${p.startWeek}" /></td>
                  <td><input type="number" class="per-end full-w" min="1" max="52" value="${p.endWeek}" /></td>
                  <td>
                    <div class="per-groups-wrap">
                      ${allGroups
                        .map((g) => {
                          const checked = (p.groups || []).includes(g.id);
                          return `
                          <label class="per-grp-chip ${checked ? 'is-on' : ''}">
                            <input type="checkbox" class="per-grp-chk" value="${g.id}" ${checked ? 'checked' : ''} />
                            <span class="dot" style="background:${g.color};margin-right:3px;"></span>${escapeHtml(g.label)}
                          </label>
                        `;
                        })
                        .join('')}
                    </div>
                  </td>
                  <td><button type="button" class="btn btn-sm btn-danger-outline btn-del-per" data-pid="${escapeHtml(p.id)}" title="Fjern periode">×</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <form id="add-period-form" class="inline-form" style="margin-top:.85rem;padding-top:.75rem;border-top:1px solid var(--border);">
          <input type="text" name="id" placeholder="Kode (fx K3)" required style="width:95px;" />
          <input type="text" name="name" placeholder="Navn (fx Komp./Insp. K3)" required style="min-width:190px;flex:1;" />
          <input type="number" name="startWeek" min="1" max="52" placeholder="Fra uge" required style="width:88px;" />
          <input type="number" name="endWeek" min="1" max="52" placeholder="Til uge" required style="width:88px;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Opret periode</button>
        </form>
      </div>
    </details>

    <div class="card" style="margin-bottom:1rem;">
      <div class="section-head">
        <div>
          <h2>Grundskemaer & Periode-tilknytning</h2>
          <p class="muted small">Vælg, opret eller importér et grundskema og klik på en periode herunder for at tilknytte det til de uger. Import fra den gamle skema-app opretter altid et nyt grundskema uden at overskrive eksisterende skemaer eller uger.</p>
        </div>
        <div class="head-actions">
          <select id="sel-active-tpl">
            ${templates.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === activeTpl.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-outline btn-sm" id="btn-rename-tpl" title="Omdøb det valgte grundskema">✏️ Omdøb</button>
          ${
            templates.length > 1 && activeTpl.id !== templates[0].id
              ? `<button type="button" class="btn btn-danger-outline btn-sm" id="btn-delete-tpl" title="Fjern dette ekstra grundskema (kan gendannes fra Papirkurven)">🗑 Fjern</button>`
              : ''
          }
          <button type="button" class="btn btn-primary btn-sm" id="btn-new-tpl">+ Opret ekstra grundskema</button>
          <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;flex-direction:row;" title="Opretter et nyt grundskema fra en Skema-JSON-fil uden at overskrive eksisterende skemaer eller uger">
            📥 Importér Skema-JSON
            <input type="file" id="inp-import-schedule" accept=".json,application/json" style="display:none;" />
          </label>
        </div>
      </div>

      <div class="inline-form" style="padding-top:.6rem;border-top:1px solid var(--border);">
        <span class="small"><strong>Tilknyt "${escapeHtml(activeTpl.name)}" til periode:</strong></span>
        ${periods
          .map((p) => {
            const normalInRange = (sem.weeks || []).filter(
              (w) => w.week >= p.startWeek && w.week <= p.endWeek && w.kind === 'normal'
            );
            const assignedCount = normalInRange.filter(
              (w) => (w.scheduleTemplateId || templates[0].id) === activeTpl.id
            ).length;
            const isAllActive = normalInRange.length > 0 && assignedCount === normalInRange.length;
            return `
            <button type="button" class="btn btn-sm ${isAllActive ? 'btn-primary' : 'btn-outline'} btn-assign-range" data-from="${p.startWeek}" data-to="${p.endWeek}">
              ${isAllActive ? '✓ ' : ''}${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})
            </button>
          `;
          })
          .join('')}
      </div>
    </div>

    <div class="card" id="tpl-visual-host"></div>
  `;

  body.querySelectorAll('.per-row').forEach((row) => {
    const pid = row.dataset.pid;
    const saveRow = () => {
      const name = row.querySelector('.per-name').value.trim();
      const startWeek = Number(row.querySelector('.per-start').value || 1);
      const endWeek = Number(row.querySelector('.per-end').value || startWeek);
      const groups = [...row.querySelectorAll('.per-grp-chk:checked')].map((c) => c.value);
      store.updatePeriod(pid, { name, startWeek, endWeek, groups });
    };
    row.querySelector('.per-name')?.addEventListener('change', saveRow);
    row.querySelector('.per-start')?.addEventListener('change', saveRow);
    row.querySelector('.per-end')?.addEventListener('change', saveRow);
    row.querySelectorAll('.per-grp-chk').forEach((chk) => chk.addEventListener('change', saveRow));
  });

  body.querySelectorAll('.btn-del-per').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.dataset.pid;
      if (confirm(`Fjern perioden ${pid}?`)) {
        store.deletePeriod(pid);
        showToast(`Fjernede perioden ${pid}`);
      }
    });
  });

  body.querySelector('#add-period-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addPeriod({
      id: fd.get('id'),
      name: fd.get('name'),
      startWeek: Number(fd.get('startWeek')),
      endWeek: Number(fd.get('endWeek')),
      groups: ['kompetence', 'inspiration']
    });
    showToast(`Oprettede perioden "${fd.get('name')}"`);
  });

  body.querySelector('#sel-active-tpl')?.addEventListener('change', (e) => {
    selectedTplId = e.target.value;
    renderTemplatesView(body, store, sem, templates);
  });

  body.querySelector('#btn-new-tpl')?.addEventListener('click', async () => {
    const name = prompt('Navn på nyt grundskema (fx "Grundskema Periode 2-3"):');
    if (!name || !name.trim()) return;
    const created = await store.createScheduleTemplate(name.trim(), activeTpl.id);
    selectedTplId = created.id;
    showToast(`Oprettede "${created.name}"`);
  });

  body.querySelector('#btn-rename-tpl')?.addEventListener('click', async () => {
    const nextName = prompt('Nyt navn på grundskemaet:', activeTpl.name);
    if (!nextName || !nextName.trim() || nextName.trim() === activeTpl.name) return;
    await store.saveScheduleTemplate(activeTpl.id, null, nextName.trim());
    showToast(`Omdøbte grundskema til "${nextName.trim()}"`);
  });

  body.querySelector('#btn-delete-tpl')?.addEventListener('click', async () => {
    if (
      !confirm(
        `Vil du fjerne det ekstra grundskema "${activeTpl.name}"?\n\n(Eventuelle uger på dette skema skifter tilbage til "${templates[0].name}", og skemaet kan gendannes fra Papirkurven).`
      )
    ) {
      return;
    }
    const deletedName = activeTpl.name;
    selectedTplId = templates[0].id;
    const trash = await store.deleteScheduleTemplate(activeTpl.id);
    showUndoToast(
      `🗑 Fjernede grundskemaet "${deletedName}"`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  });

  body.querySelector('#inp-import-schedule')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const file = inp.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const suggested = suggestScheduleAppImportName(
        json,
        templates.map((t) => t.name || ''),
        file.name
      );
      const chosenName = prompt(
        'Navn på det nye importerede grundskema (eksisterende grundskemaer og uger overskrives ikke):',
        suggested
      );
      if (chosenName === null) {
        inp.value = '';
        return;
      }
      const res = await store.importFromScheduleAppJson(json, {
        preferredName: chosenName.trim() || suggested,
        fileName: file.name
      });
      if (res.ok && res.activeTemplateId) {
        selectedTplId = res.activeTemplateId;
      }
      showToast(res.message);
    } catch {
      showToast('Kunne ikke læse JSON-filen.');
    } finally {
      inp.value = '';
    }
  });

  body.querySelectorAll('.btn-assign-range').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const from = Number(btn.dataset.from);
      const to = Number(btn.dataset.to);
      await store.assignTemplateToWeekRange(from, to, activeTpl.id);
      showToast(`"${activeTpl.name}" er nu aktivt for normaluger i uge ${from}–${to}`);
    });
  });

  mountVisualScheduleEditor(body.querySelector('#tpl-visual-host'), {
    schedule: activeTpl.schedule || [],
    mode: 'base',
    dayCount: 5,
    title: `${activeTpl.name} — ${sem.title}`,
    contextBadge: '🗓️ Grundskema-skabelon',
    allowClearSchedule: true,
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash('schedule_blocks', label, activeTpl.name, {
        scopeKind: 'template',
        tplId: activeTpl.id,
        previousSchedule: prevBlocks
      });
    },
    subtitle: 'Normaluge-grundskema (styrer auto-generering af lektionsdatoer)',
    semesterTitle: sem.title,
    onChange: (newSched) => store.saveScheduleTemplate(activeTpl.id, newSched)
  });
}

function renderCentralDayTypesView(body, store, sem) {
  const isAdmin = store.isAdmin();
  const weeksMap = new Map((sem.weeks || []).map((w) => [w.week, w]));
  const dayNames = {
    man: 'Mandag',
    tir: 'Tirsdag',
    ons: 'Onsdag',
    tor: 'Torsdag',
    fre: 'Fredag',
    lor: 'Lørdag',
    son: 'Søndag'
  };
  const rows = [];

  // 1) Helligdage inden for (eller tæt på) kursusperioden
  for (const h of sem.holidays || []) {
    const wk = getIsoWeekNumber(h.date);
    const wObj = weeksMap.get(wk);
    const parts = h.date.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dk = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'][dt.getUTCDay()];
    const overridden = Boolean(wObj?.activeHolidayDays?.[dk]);
    const inCourse = h.date >= sem.startDate && h.date <= sem.endDate;
    rows.push({
      sortDate: h.date,
      week: wk,
      inCourse,
      dayKey: dk,
      dayLabel: `${dayNames[dk] || ''} ${formatDanishDate(h.date)}`.trim(),
      kind: 'holiday',
      title: h.name,
      overridden,
      isoDate: h.date
    });
  }

  // 2) Fridage & Alternative programdage på de enkelte uger (`w.offDays`)
  for (const w of sem.weeks || []) {
    const dMap = getWeekDatesMap(sem, w.week);
    for (const [dk, raw] of Object.entries(w.offDays || {})) {
      const entry = normalizeWeekDayModeEntry(raw);
      if (!entry) continue;
      const iso = dMap[dk] || '';
      rows.push({
        sortDate: iso || `2027-99-${w.week}`,
        week: w.week,
        inCourse: true,
        dayKey: dk,
        dayLabel: `${dayNames[dk] || dk} ${iso ? formatDanishDate(iso) : ''}`.trim(),
        kind: entry.mode, // 'alt_program' | 'off_day'
        title: entry.label,
        isoDate: iso
      });
    }
  }

  // 3) Særlige dage / Forløb (`category === 'saerlig_dag'`)
  for (const sd of (sem.specialWeeks || []).filter((s) => s.category === 'saerlig_dag')) {
    const span = sd.startDate
      ? sd.startDate === sd.endDate
        ? `${getDanishWeekdayShort(sd.startDate)} ${formatDanishDate(sd.startDate)}`
        : `${formatDanishDate(sd.startDate)} – ${formatDanishDate(sd.endDate)}`
      : `Uge ${sd.week}`;
    rows.push({
      sortDate: sd.startDate || `2027-99-${sd.week}`,
      week: sd.week,
      inCourse: true,
      dayKey: '',
      dayLabel: span,
      kind: 'special_day',
      title: sd.title,
      icon: sd.icon || '⭐',
      integration: sd.weekIntegration || 'replace_daytime',
      swId: sd.id
    });
  }

  rows.sort((a, b) => (a.sortDate || '').localeCompare(b.sortDate || ''));

  body.innerHTML = `
    <div class="card" style="margin-bottom:1rem;">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">⚙️ Central oversigt: Helligdage, Fridage, Alternative dage & Særlige forløb</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Samlet liste over alle afvigende enkeltdage på tværs af semesteret — ændringer her slår direkte igennem i både <em>Uge-for-uge skemaerne</em>, <em>UBAK-timeregnskabet</em> og <em>fagenes lektionsplaner</em>.
          </p>
        </div>
      </div>

      ${
        isAdmin
          ? `
        <div class="two-col" style="margin-bottom:1rem;gap:.85rem;">
          <form id="central-add-daymode-form" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.7rem .85rem;">
            <div class="small" style="font-weight:700;margin-bottom:.4rem;">+ Tilføj Fridag eller Alternativ programdag på dato</div>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <input type="date" name="isoDate" value="${escapeHtml(sem.startDate)}" required style="width:142px;" />
              <select name="mode" style="width:175px;">
                <option value="alt_program">🔄 Alternativt program</option>
                <option value="off_day">🏖️ Undervisningsfri</option>
              </select>
              <input type="text" name="label" placeholder="Årsag / titel (fx Afrejsedag, Restitution)..." required style="flex:1;min-width:160px;" />
              <button type="submit" class="btn btn-primary btn-sm">Tilføj</button>
            </div>
          </form>

          <form id="central-add-holiday-form" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.7rem .85rem;">
            <div class="small" style="font-weight:700;margin-bottom:.4rem;">+ Tilføj Helligdag til kalenderen</div>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <input type="date" name="isoDate" value="${escapeHtml(sem.startDate)}" required style="width:142px;" />
              <input type="text" name="name" placeholder="Navn på helligdag (fx Grundlovsdag)..." required style="flex:1;min-width:180px;" />
              <button type="submit" class="btn btn-outline btn-sm">+ Helligdag</button>
            </div>
          </form>
        </div>
      `
          : ''
      }

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="width:70px;">Uge</th>
              <th style="width:185px;">Dato / Dag</th>
              <th style="width:200px;">Dagstype</th>
              <th>Titel / Begivenhed</th>
              <th style="width:95px;text-align:center;">Viggo</th>
              <th style="width:265px;">Skema-handling / Indstilling</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr style="${!r.inCourse ? 'opacity:.55;' : ''}">
                <td>
                  ${
                    r.inCourse && weeksMap.has(r.week)
                      ? `<button type="button" class="btn-link-inline btn-jump-wk-from-central" data-wk="${r.week}">Uge ${r.week} →</button>`
                      : `<span class="muted">U${r.week || '—'}</span>`
                  }
                </td>
                <td><strong>${escapeHtml(r.dayLabel)}</strong>${!r.inCourse ? ' <span class="small muted">(uden for kursus)</span>' : ''}</td>
                <td>
                  ${
                    r.kind === 'holiday'
                      ? r.overridden
                        ? '<span class="badge badge-ok">🎉 Helligdag (UV aktiv)</span>'
                        : '<span class="badge badge-bad">🎉 Helligdag (Fri)</span>'
                      : r.kind === 'alt_program'
                        ? '<span class="badge badge-info">🔄 Alternativt program</span>'
                        : r.kind === 'off_day'
                          ? '<span class="badge badge-warn">🏖️ Undervisningsfri</span>'
                          : '<span class="badge badge-warn">⭐ Særligt forløb</span>'
                  }
                </td>
                <td><strong>${r.icon ? `${escapeHtml(r.icon)} ` : ''}${escapeHtml(r.title)}</strong></td>
                <td style="text-align:center;">
                  ${(() => {
                    if (!r.inCourse) return '<span class="muted">—</span>';
                    if (r.kind === 'special_day') {
                      const sdObj = (sem.specialWeeks || []).find((s) => s.id === r.swId);
                      const cols = sdObj ? buildDateRangeColumns(sdObj.startDate, sdObj.endDate) || [] : [];
                      if (cols.length === 0) return '<span class="muted">—</span>';
                      return (
                        `<div style="display:inline-flex;gap:4px;align-items:center;justify-content:center;">` +
                        cols
                          .map((c) => {
                            const rec = sem.viggoSyncedDates?.[c.isoDate];
                            const isSyn = Boolean(rec && rec.synced);
                            return `<button type="button" class="viggo-day-dot ${isSyn ? 'is-synced' : 'is-pending'} btn-central-viggo" data-vkey="${escapeHtml(c.isoDate)}" title="${escapeHtml(c.label)} (${escapeHtml(c.shortDate)}): ${isSyn ? '✓ Lagt i Viggo' : 'Mangler i Viggo — klik for at markere'}">V</button>`;
                          })
                          .join('') +
                        `</div>`
                      );
                    }
                    if (!r.isoDate) return '<span class="muted">—</span>';
                    const rec = sem.viggoSyncedDates?.[r.isoDate];
                    const isSyn = Boolean(rec && rec.synced);
                    return `<button type="button" class="viggo-day-dot ${isSyn ? 'is-synced' : 'is-pending'} btn-central-viggo" data-vkey="${escapeHtml(r.isoDate)}" title="${isSyn ? '✓ Lagt i Viggo — klik for at fjerne' : 'Mangler i Viggo — klik for at markere'}">V</button>`;
                  })()}
                </td>
                <td>
                  ${
                    r.kind === 'holiday'
                      ? `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        r.inCourse && weeksMap.has(r.week) && isAdmin
                          ? `
                        <button type="button" class="btn btn-sm btn-outline btn-central-hol-override" data-wk="${r.week}" data-dk="${escapeHtml(r.dayKey)}">
                          ${r.overridden ? '🏖️ Sæt som fri (standard)' : '⚙️ Override: Vis UV'}
                        </button>
                      `
                          : '<span class="small muted">Automatisk fri</span>'
                      }
                      ${isAdmin ? `<button type="button" class="btn-icon-subtle btn-central-del-hol" data-iso="${escapeHtml(r.isoDate)}" title="Fjern helligdag fra kalenderen">×</button>` : ''}
                    </div>
                  `
                      : (r.kind === 'alt_program' || r.kind === 'off_day')
                        ? `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        isAdmin
                          ? `
                        <select class="central-daymode-sel" data-wk="${r.week}" data-dk="${escapeHtml(r.dayKey)}" data-lbl="${escapeHtml(r.title)}" style="font-size:.78rem;padding:.2rem .4rem;width:auto;">
                          <option value="alt_program" ${r.kind === 'alt_program' ? 'selected' : ''}>🔄 Alternativt program</option>
                          <option value="off_day" ${r.kind === 'off_day' ? 'selected' : ''}>🏖️ Undervisningsfri</option>
                          <option value="normal">↺ Gendan normaldag</option>
                        </select>
                      `
                          : ''
                      }
                      <button type="button" class="btn btn-sm btn-outline btn-jump-wk-from-central" data-wk="${r.week}">Åbn uge →</button>
                    </div>
                  `
                        : `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        isAdmin
                          ? `
                        <select class="central-sd-int-sel" data-swid="${escapeHtml(r.swId)}" style="font-size:.78rem;padding:.2rem .4rem;width:auto;">
                          <option value="replace_daytime" ${r.integration === 'replace_daytime' ? 'selected' : ''}>Erstatter dagskema</option>
                          <option value="replace_all" ${r.integration === 'replace_all' ? 'selected' : ''}>Erstatter hele dagen</option>
                          <option value="separate" ${r.integration === 'separate' ? 'selected' : ''}>Kun separat plan</option>
                        </select>
                      `
                          : ''
                      }
                      <button type="button" class="btn btn-sm btn-outline btn-open-special-day" data-swid="${escapeHtml(r.swId)}">Redigér →</button>
                    </div>
                  `
                  }
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  body.querySelectorAll('.btn-jump-wk-from-central').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedWeekNum = Number(btn.dataset.wk);
      flowSubTab = 'weeks';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
  });

  body.querySelectorAll('.btn-central-viggo').forEach((vBtn) => {
    vBtn.addEventListener('click', async () => {
      const synced = await store.toggleViggoDaySync(vBtn.dataset.vkey, '');
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  body.querySelector('#btn-jump-mcal-from-wk')?.addEventListener('click', (e) => {
    const focusIso = e.currentTarget.dataset.iso;
    const yr = (sem.startDate || '2027-01-01').slice(0, 4);
    const isSpring = Number((sem.startDate || '2027-01-01').slice(5, 7)) <= 6;
    jumpToMasterCalendarRange({
      startDate: isSpring ? `${yr}-01-01` : `${yr}-08-01`,
      endDate: isSpring ? `${yr}-06-30` : `${yr}-12-31`,
      focusIso
    });
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar' } }));
  });

  body.querySelectorAll('.btn-open-special-day').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectSpecialWeekInView(btn.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  if (!isAdmin) return;

  body.querySelector('#central-add-daymode-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const iso = fd.get('isoDate');
    const ok = await store.setDayModeByIsoDate(iso, fd.get('mode'), fd.get('label'));
    if (!ok) showToast('Vælg en hverdag (Man–Fre) inden for semesteret.');
    else showToast('✓ Dagstype tilføjet til ugeskemaet og den centrale liste');
  });

  body.querySelector('#central-add-holiday-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addSemesterHoliday(fd.get('isoDate'), fd.get('name'));
    showToast('🎉 Helligdag tilføjet');
  });

  body.querySelectorAll('.btn-central-hol-override').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.toggleWeekHolidayTeaching(Number(btn.dataset.wk), btn.dataset.dk);
      showToast('Opdaterede helligdags-override');
    });
  });

  body.querySelectorAll('.btn-central-del-hol').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Fjern denne helligdag fra semestrets kalender?')) return;
      await store.deleteSemesterHoliday(btn.dataset.iso);
      showToast('Helligdag fjernet');
    });
  });

  body.querySelectorAll('.central-daymode-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const wk = Number(sel.dataset.wk);
      const dk = sel.dataset.dk;
      const val = sel.value;
      if (val === 'normal') {
        await store.setWeekOffDay(wk, dk, '');
        showToast('✓ Gendannet til normal skemadag');
      } else {
        await store.setWeekOffDay(wk, dk, { mode: val, label: sel.dataset.lbl || 'Alternativt program' });
        showToast('✓ Opdaterede dagstype');
      }
    });
  });

  body.querySelectorAll('.central-sd-int-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await store.updateSpecialWeek(sel.dataset.swid, { weekIntegration: sel.value }, false);
      showToast('✓ Opdaterede samspil med ugeskemaet');
    });
  });
}
