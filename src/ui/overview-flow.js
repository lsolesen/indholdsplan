/**
 * Orchestrator for Oversigt over forløb (src/ui/overview-flow.js) — undervisninger ligger i src/ui/overview-*.js.
 */
import { presenceService } from '../data/presence-service.js';
import { checklistItemMatchesWeek, getWeekDatesMap } from '../domain/calendar-engine.js';
import { getSpecialWeeksCoveringIsoRange } from '../domain/special-week-coverage.js';
import { renderHalfYearCalendar } from './halfyear-calendar.js';
import { renderCentralDayTypesView } from './overview-daytypes-view.js';
import { ensureOvAdvOutsideListener, getActivePeriodsForWeek, ovFlowState } from './overview-state.js';
import { renderTemplatesView } from './overview-templates-view.js';
import { renderOverviewWeekHeaderAndModal } from './overview-week-header.js';
import { mountOverviewWeekScheduleHost } from './overview-week-schedule-host.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { escapeHtml } from './utils.js';

export function setOverviewSubTab(st) {
  if (['halfyear', 'weeks', 'daytypes', 'templates'].includes(st)) ovFlowState.flowSubTab = st;
}
export function selectOverviewWeekInView(wkNum) {
  if (Number(wkNum) >= 1) ovFlowState.selectedWeekNum = Number(wkNum);
  ovFlowState.flowSubTab = 'weeks';
}
export function getOverviewSubTab() {
  return ovFlowState.flowSubTab;
}

export function renderOverviewFlow(container, store, _navigateToCourse) {
  const sem = store.getSemester();
  const templates = store.ensureScheduleTemplates(sem);
  if (!ovFlowState.selectedTplId || !templates.some((t) => t.id === ovFlowState.selectedTplId)) {
    ovFlowState.selectedTplId = templates[0].id;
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
      <button class="subtab-btn ${ovFlowState.flowSubTab === 'halfyear' ? 'active' : ''}" data-st="halfyear">📅 Kalender</button>
      <button class="subtab-btn ${ovFlowState.flowSubTab === 'weeks' ? 'active' : ''}" data-st="weeks">📆 Ugeskemaer${(() => {
        const wks = (sem.weeks || []).map((w) => Number(w?.week)).filter(Boolean);
        return wks.length > 1
          ? ` (uge ${wks[0]}–${wks[wks.length - 1]})`
          : wks.length === 1
            ? ` (uge ${wks[0]})`
            : '';
      })()}</button>
      ${
        store.isAdmin()
          ? `
        <button class="subtab-btn ${ovFlowState.flowSubTab === 'templates' ? 'active' : ''}" data-st="templates">🗓️ Grundskemaer & Perioder</button>
      `
          : ''
      }
      <button class="subtab-btn ${ovFlowState.flowSubTab === 'daytypes' ? 'active' : ''}" data-st="daytypes">⚙️ Helligdage & Dagstyper</button>
    </div>

    <div id="flow-sub-body"></div>
  `;

  container.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ovFlowState.flowSubTab = btn.dataset.st;
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: ovFlowState.flowSubTab } })
      );
    });
  });

  const body = container.querySelector('#flow-sub-body');
  if (ovFlowState.flowSubTab === 'halfyear') {
    renderHalfYearCalendar(body, store, (wkNum) => {
      ovFlowState.selectedWeekNum = wkNum;
      ovFlowState.flowSubTab = 'weeks';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
  } else if (ovFlowState.flowSubTab === 'weeks') {
    renderWeekByWeekView(body, store, sem, templates);
  } else if (ovFlowState.flowSubTab === 'daytypes') {
    renderCentralDayTypesView(body, store, sem, () =>
      renderOverviewFlow(container, store, _navigateToCourse)
    );
  } else if (ovFlowState.flowSubTab === 'templates' && store.isAdmin()) {
    renderTemplatesView(body, store, sem, templates, () =>
      renderOverviewFlow(container, store, _navigateToCourse)
    );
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
    entityId: `week_${ovFlowState.selectedWeekNum}`
  });
  const activeWeek = weeks.find((w) => w.week === ovFlowState.selectedWeekNum) || weeks[0];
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
      ? ovFlowState.selectedTrackByWeek[activeWeek.week] &&
        matchingSpecials.some((s) => s.id === ovFlowState.selectedTrackByWeek[activeWeek.week])
        ? ovFlowState.selectedTrackByWeek[activeWeek.week]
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
  const rerenderWeekView = () => renderWeekByWeekView(body, store, sem, templates);
  const rerenderOverview = () =>
    renderOverviewFlow(/** @type {HTMLElement} */ (body.parentElement || body), store);

  const weekCtx = {
    body,
    store,
    sem,
    templates,
    weeks,
    activeWeek,
    prevWeek,
    activeWkDates,
    overlappingSwInWeek,
    matchingSpecials,
    specialDaysInWeek,
    weekChecklist,
    tpl,
    prevTpl,
    isScheduleSwitch,
    activePeriods,
    isSpecialWeek,
    activeSwIdForHero,
    activeHeroSw,
    displayedOvernightNights,
    overnightTitleAttr,
    rerenderWeekView,
    rerenderOverview
  };

  renderOverviewWeekHeaderAndModal(weekCtx);
  mountOverviewWeekScheduleHost(weekCtx);
}
