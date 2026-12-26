import { archiveService } from './data/archive-service.js';
import { idbStorage } from './data/idb-storage.js';
import { presenceService } from './data/presence-service.js';
import { songbookService } from './data/songbook-service.js';
import { store } from './data/store.js';
import { syncEngine } from './data/sync-engine.js';
import { parseStudentShareHash } from './domain/student-share.js';
import { renderAboutPlan } from './ui/about-plan.js';
import { renderChecklistView } from './ui/checklist-view.js';
import { renderCourses, selectCourseInView, setCourseGroupFilterTab } from './ui/courses.js';
import { renderDashboard, setComplianceSubTab } from './ui/dashboard.js';
import { closeDatePicker, initGlobalDatePicker, isDatePickerOpen } from './ui/date-picker.js';
import {
  installGlobalRuntimeGuards,
  renderFatalBootstrapError,
  renderViewSafely
} from './ui/error-boundary.js';
import { flushAllPendingSaves, flushAndClearFlushers } from './ui/flush-queue.js';
import { renderGuidanceTeams } from './ui/guidance-teams.js';
import {
  getMasterCalendarSubView,
  isCalendarSoloModeActive,
  jumpToMasterCalendarRange,
  renderMasterCalendarView,
  setCalendarSoloMode,
  setMasterCalendarSubView
} from './ui/master-calendar.js';
import {
  getOverviewSubTab,
  renderOverviewFlow,
  selectOverviewWeekInView,
  setOverviewSubTab
} from './ui/overview-flow.js';
import { installLivePresenceDomTracking } from './ui/presence-bar.js';
import { renderPrintView } from './ui/print-view.js';
import { renderPulseView } from './ui/pulse-view.js';
import { sanitizeSvgMarkup } from './ui/sanitizer.js';
import { renderSettingsView } from './ui/settings-view.js';
import {
  getShortCourseSubTab,
  openShortCourseByAnnualId,
  renderShortCoursesView,
  selectShortCourseSubTab
} from './ui/short-courses-view.js';
import { renderSpecialWeeks } from './ui/special-weeks.js';
import { mountStudentPortalRoute, unmountStudentPortalRoute } from './ui/student-portal.js';
import { renderTeachers } from './ui/teachers.js';
import { escapeHtml, renderTeacherUserOptionsHtml, showToast } from './ui/utils.js';
import { renderVersions } from './ui/versions.js';

const VALID_VIEWS = [
  'pulse',
  'calendar',
  'shortcourses',
  'about',
  'compliance',
  'overview',
  'checklist',
  'fag',
  'mycourses',
  'idraet',
  'kompetence',
  'inspiration',
  'dgl',
  'faelles',
  'special',
  'guidance',
  'team',
  'teachers',
  'versions',
  'settings',
  'print'
];
const COURSE_VIEWS = ['fag', 'mycourses', 'idraet', 'kompetence', 'inspiration', 'dgl', 'faelles'];
const LEGACY_GROUP_VIEWS = ['idraet', 'kompetence', 'inspiration', 'dgl', 'faelles'];
const LONG_COURSE_VIEWS = [
  'about',
  'compliance',
  'print',
  'overview',
  'checklist',
  'fag',
  'mycourses',
  'idraet',
  'kompetence',
  'inspiration',
  'dgl',
  'faelles',
  'special',
  'guidance',
  'team'
];

let currentView = 'pulse';
let activeCourseSubId = null;
let deferredRemoteUpdate = false;
let sidebarCollapsed = Boolean(idbStorage.loadPrefs().sidebarCollapsed);

function applySidebarCollapsedUi() {
  const shell = document.querySelector('.app-shell');
  const btn = document.getElementById('btn-collapse-sidebar');
  if (shell) {
    shell.classList.toggle('is-sidebar-collapsed', sidebarCollapsed);
  }
  if (btn) {
    btn.textContent = sidebarCollapsed ? '»' : '«';
    btn.title = sidebarCollapsed
      ? 'Udvid venstremenu (Alt+M)'
      : 'Minimér venstremenu for mere arbejdsro (Alt+M)';
    btn.setAttribute('aria-expanded', String(!sidebarCollapsed));
  }
}

function setSidebarCollapsed(nextVal) {
  sidebarCollapsed = Boolean(nextVal);
  idbStorage.savePrefs({ sidebarCollapsed });
  applySidebarCollapsedUi();
}

function isUserActivelyEditingDom() {
  if (document.body.classList.contains('is-dragging-vsched')) return true;
  if (document.querySelector('.modal:not(.hidden)')) return true;
  if (!document.getElementById('sb-user-popover')?.classList.contains('hidden')) return true;
  if (isDatePickerOpen()) return true;

  const ae = document.activeElement;
  if (!ae || ae === document.body) return false;
  const tag = (ae.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (ae instanceof HTMLInputElement) {
    const type = (ae.type || 'text').toLowerCase();
    if (!['button', 'submit', 'checkbox', 'radio', 'file'].includes(type)) return true;
  }
  if ((ae instanceof HTMLElement && ae.isContentEditable) || ae.closest('[contenteditable="true"]'))
    return true;
  return false;
}

/**
 * Afgør om en indkommende baggrunds-opdatering fra en kollega faktisk berører den skærm,
 * brugeren står på lige nu — så 25 kollegers saves i andre fag ikke genbygger DOM'en unødigt!
 */
function isRemoteScopeRelevantToCurrentView(scope) {
  if (!scope || scope.wildcard) return true;
  const areas = scope.areas || new Set();
  if (areas.has('global')) return true;

  if (currentView === 'calendar') {
    return (
      areas.has('calendar') || areas.has('annual') || areas.has('long_special') || areas.has('long_meta')
    );
  }
  if (currentView === 'shortcourses') {
    if (!areas.has('short') && !areas.has('annual')) return false;
    if (scope.shortYearIds?.size > 0 && !scope.shortYearIds.has(store.currentShortYearId)) return false;
    return true;
  }
  if (currentView === 'teachers' || currentView === 'settings') {
    return areas.has('global');
  }

  // Lange kurser & Min hverdag
  if (scope.semIds?.size > 0 && !scope.semIds.has(store.currentSemesterId)) {
    return false;
  }
  // Hvis brugeren står inde på ét specifikt fag, ignorér kollegers rettelser i andre fag!
  if (
    COURSE_VIEWS.includes(currentView) &&
    activeCourseSubId &&
    areas.size === 1 &&
    areas.has('long_course')
  ) {
    if (scope.offeringIds?.size > 0 && !scope.offeringIds.has(activeCourseSubId)) {
      return false;
    }
  }
  // Hvis brugeren står på Om Indholdsplanen / Vejledning / Team / Kalendertjekliste, ignorér rent lektions-gem i et fag
  if (
    ['about', 'guidance', 'team', 'checklist', 'special'].includes(currentView) &&
    areas.size === 1 &&
    areas.has('long_course')
  ) {
    return false;
  }
  return true;
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '');
  if (!raw) return { view: store.isCalendarOnlyUser() ? 'calendar' : 'pulse', sub: null };
  let [view, sub] = raw.split('/');
  if (view === 'kalender') view = 'calendar';
  if (view === 'kalender-solo') {
    setCalendarSoloMode(true);
    view = 'calendar';
  }
  if (!VALID_VIEWS.includes(view))
    return { view: store.isCalendarOnlyUser() ? 'calendar' : 'pulse', sub: null };
  if (store.isCalendarOnlyUser()) return { view: 'calendar', sub: null };
  if (view === 'versions' && !store.isAdmin()) return { view: 'pulse', sub: null };
  return { view, sub: sub ? decodeURIComponent(sub) : null };
}

function navigateTo(view, sub = null, replace = false) {
  flushAllPendingSaves();
  const targetHash = sub ? `#/${view}/${encodeURIComponent(sub)}` : `#/${view}`;
  if (window.location.hash === targetHash) {
    applyRouteFromHash();
    return;
  }
  if (replace) {
    history.replaceState(null, '', targetHash);
    applyRouteFromHash();
  } else {
    window.location.hash = targetHash;
  }
}

function ensureActiveSidebarSectionExpanded(view) {
  const openDetails = (id) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
  };
  if (view === 'calendar') openDetails('sb-sec-calendar');
  else if (view === 'shortcourses') openDetails('sb-sec-short');
  else if (LONG_COURSE_VIEWS.includes(view)) openDetails('sb-sec-long');
  else if (['versions', 'settings'].includes(view)) openDetails('nav-admin-section');
}

function applyRouteFromHash() {
  const shareRoute = parseStudentShareHash(window.location.hash);
  if (shareRoute) {
    flushAllPendingSaves();
    mountStudentPortalRoute(document.getElementById('app-content'), store, shareRoute.shareId);
    return;
  }
  unmountStudentPortalRoute();
  flushAllPendingSaves();
  const { view, sub } = parseHash();
  currentView = view;
  activeCourseSubId = null;

  if (view === 'overview' && sub === 'ubak') {
    currentView = 'compliance';
    setComplianceSubTab('checklist');
  } else if (view === 'overview' && sub) {
    setOverviewSubTab(sub);
  }

  if (view === 'print') {
    currentView = 'compliance';
    setComplianceSubTab('pdf');
  } else if (view === 'compliance') {
    setComplianceSubTab(sub === 'pdf' ? 'pdf' : 'checklist');
  }

  if (view === 'calendar' && sub) {
    setMasterCalendarSubView(sub);
  }
  if (view === 'shortcourses') {
    selectShortCourseSubTab(sub || 'courses', sub ? null : undefined);
  }

  if (COURSE_VIEWS.includes(view)) {
    if (LEGACY_GROUP_VIEWS.includes(view)) {
      setCourseGroupFilterTab(view);
      currentView = 'fag';
    } else if (view === 'mycourses') {
      setCourseGroupFilterTab('all');
      currentView = 'fag';
    }
    const isSubGroupTab = sub && ['all', ...LEGACY_GROUP_VIEWS].includes(sub);
    if (isSubGroupTab) {
      setCourseGroupFilterTab(sub);
      selectCourseInView(null, null);
    } else {
      activeCourseSubId = sub || null;
      selectCourseInView(sub || null, undefined);
    }
  } else {
    selectCourseInView(null, null);
  }

  ensureActiveSidebarSectionExpanded(currentView);
  renderActiveView({ preserveScroll: false });
}

function renderFirebaseAuthGate(root) {
  document.querySelector('.app-shell')?.classList.add('is-calendar-solo');
  const isLoading = store.authStatus === 'loading';
  root.innerHTML = `
    <div class="auth-gate-wrap">
      <div class="card auth-gate-card">
        <div class="brand-logo" style="width:56px;height:56px;font-size:1.25rem;margin:0 auto .85rem;">VIH</div>
        <h1 style="margin:0 0 .35rem;font-size:1.35rem;text-align:center;">VIH Indholdsplan &amp; Årskalender</h1>
        <p class="muted small" style="text-align:center;margin:0 0 1.2rem;">
          Fælles planlægningsplatform for <strong>Vejle Idrætshøjskole (@vih.dk)</strong> og <strong>Vejle Idrætsefterskole (@vies.dk)</strong>.
        </p>

        ${
          store.authError
            ? `
          <div style="background:var(--color-bad-bg);border:1px solid var(--color-bad-text);color:var(--color-bad-text);padding:.65rem .85rem;border-radius:8px;font-size:.83rem;margin-bottom:1rem;">
            ⚠️ ${escapeHtml(store.authError)}
          </div>
        `
            : ''
        }

        ${
          isLoading
            ? `
          <div style="text-align:center;padding:1rem 0;color:var(--color-text-muted);font-weight:600;">
            🔄 Kontrollerer login og synkroniserer med skyen...
          </div>
        `
            : `
          <button type="button" class="btn btn-primary" id="btn-google-login" style="width:100%;justify-content:center;padding:.65rem 1rem;font-size:.95rem;">
            🔐 Log ind med Google Workspace (@vih.dk / @vies.dk)
          </button>
        `
        }
      </div>
    </div>
  `;

  root.querySelector('#btn-google-login')?.addEventListener('click', () => {
    store.signInWithGoogle();
  });
}

function renderHeader() {
  const semSelect = document.getElementById('semester-select');
  const shortYearSelect = document.getElementById('shortyear-select');
  const userSelect = document.getElementById('user-select');
  const userWrap = document.getElementById('user-select-wrap');
  const fbUserBox = document.getElementById('firebase-user-box');
  const modeBadge = document.getElementById('mode-badge');
  const settings = store.getSettings();
  window.__vihSettings = settings;

  const logoHost = document.getElementById('sidebar-logo-host');
  if (logoHost) {
    const cleanLogo = settings.logoSvg ? sanitizeSvgMarkup(settings.logoSvg) : '';
    if (cleanLogo) {
      logoHost.innerHTML = cleanLogo;
      logoHost.classList.add('has-svg');
    } else {
      logoHost.textContent = settings.shortCode || 'VIH';
      logoHost.classList.remove('has-svg');
    }
  }

  // Skjul ikke-kalender sektioner for kalender-only brugere (VIES / Kursus)
  const isCalOnly = store.isCalendarOnlyUser();
  document.getElementById('nav-btn-pulse')?.classList.toggle('hidden', isCalOnly);
  document.getElementById('sb-sec-long')?.classList.toggle('hidden', isCalOnly);
  document.getElementById('sb-sec-short')?.classList.toggle('hidden', isCalOnly);
  document.getElementById('nav-btn-teachers')?.classList.toggle('hidden', isCalOnly);
  document
    .getElementById('nav-btn-aarsplan')
    ?.classList.toggle('hidden', store.currentUser?.role === 'calendar_vies');

  if (semSelect) {
    semSelect.innerHTML = store
      .getAllSemesters()
      .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id))
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}" ${s.id === store.currentSemesterId ? 'selected' : ''}>${escapeHtml(s.id)} — ${escapeHtml(s.title)}${s._isStub ? ' ☁️' : ''}</option>`
      )
      .join('');
  }

  if (shortYearSelect) {
    shortYearSelect.innerHTML = store
      .getShortCourseYearIdsSorted()
      .map(
        (yId) =>
          `<option value="${escapeHtml(yId)}" ${yId === store.currentShortYearId ? 'selected' : ''}>Skoleåret ${escapeHtml(yId)}</option>`
      )
      .join('');
  }

  const longBadge = document.getElementById('sb-long-badge');
  if (longBadge) longBadge.textContent = store.currentSemesterId || 'F2027';
  const shortBadge = document.getElementById('sb-short-badge');
  if (shortBadge) {
    const sy = String(store.currentShortYearId || '2026/2027');
    shortBadge.textContent = sy.includes('/') ? `${sy.slice(2, 4)}/${sy.slice(-2)}` : sy;
  }

  const curSem = store.getSemester();
  const miniSemChip = document.getElementById('btn-mini-sem-expand');
  if (miniSemChip) {
    miniSemChip.textContent =
      currentView === 'shortcourses' ? shortBadge?.textContent || 'Korte' : store.currentSemesterId || 'VIH';
    miniSemChip.title = `Aktiv periode: ${currentView === 'shortcourses' ? store.currentShortYearId : curSem?.title || store.currentSemesterId} — klik for at folde menuen ud`;
  }
  const mobSemPill = document.getElementById('mobile-sem-pill');
  if (mobSemPill) {
    mobSemPill.textContent = store.currentSemesterId || 'VIH';
    mobSemPill.title = `Aktivt semester: ${curSem?.title || store.currentSemesterId}`;
  }
  applySidebarCollapsedUi();

  // Opdatér Gemini-stil bund-brugerbar + popover
  const curU = store.currentUser;
  const uInits = (curU?.initials || (curU?.name || 'VI').slice(0, 2)).toUpperCase();
  const uName = curU?.name || 'Ukendt bruger';
  const uRoleTxt = store.isAdmin() ? 'Redaktør / Admin' : isCalOnly ? 'Kalender-adgang' : 'Underviser';

  const avEl = document.getElementById('sb-user-avatar');
  if (avEl) avEl.textContent = uInits;
  const nmEl = document.getElementById('sb-user-name');
  if (nmEl) nmEl.textContent = uName;
  const rlEl = document.getElementById('sb-user-role');
  if (rlEl) rlEl.textContent = `${uRoleTxt} · ${store.mode === 'local' ? 'Lokalt' : 'Sky'}`;

  const popNm = document.getElementById('sb-pop-user-name');
  if (popNm) popNm.textContent = uName;
  const popEm = document.getElementById('sb-pop-user-email');
  if (popEm) popEm.textContent = `${curU?.id || ''} (${uRoleTxt})`;

  if (store.mode === 'local') {
    if (modeBadge) {
      modeBadge.textContent = 'Gemt lokalt';
      modeBadge.title = 'Alle ændringer gemmes automatisk på denne computer';
      modeBadge.className = 'badge badge-info';
    }
    if (userSelect) {
      userSelect.innerHTML = renderTeacherUserOptionsHtml(store.state.teachers, store.currentUser?.id || '');
    }
    if (userWrap) userWrap.style.display = '';
    fbUserBox?.classList.add('hidden');
  } else {
    if (modeBadge) {
      modeBadge.textContent = 'Delt i skyen';
      modeBadge.title = 'Fælles online-tilstand — alle ændringer deles automatisk';
      modeBadge.className = 'badge badge-ok';
    }
    if (userWrap) userWrap.style.display = 'none';
    if (fbUserBox && store.currentUser) {
      fbUserBox.classList.remove('hidden');
      fbUserBox.innerHTML = `
        <div class="fbu-info">
          <strong>${escapeHtml(store.currentUser.name)}</strong>
          <span>${escapeHtml(store.currentUser.id)}</span>
        </div>
        <button type="button" class="btn btn-sm btn-outline" id="btn-sidebar-signout" style="padding:.18rem .48rem;font-size:.73rem;">Log ud</button>
      `;
      fbUserBox.querySelector('#btn-sidebar-signout')?.addEventListener('click', () => {
        flushAllPendingSaves();
        store.signOutUser();
      });
    }
  }

  const isAdmin = store.isAdmin();
  const adminSec = document.getElementById('nav-admin-section');
  if (adminSec) adminSec.style.display = isAdmin ? '' : 'none';
  const popVerBtn = document.getElementById('btn-pop-open-versions');
  if (popVerBtn) popVerBtn.style.display = isAdmin ? '' : 'none';
  const popSetBtn = document.getElementById('btn-pop-open-settings');
  if (popSetBtn) popSetBtn.style.display = isCalOnly ? 'none' : '';

  // Aktiv markering på både menu-punkter og sektioner
  const calSub = getMasterCalendarSubView();
  const scSub = getShortCourseSubTab();
  document.querySelectorAll('.nav-btn').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    const v = btn.dataset.view;
    const sub = btn.dataset.sub;
    let isAct = false;
    if (v === 'calendar' && currentView === 'calendar') {
      isAct = sub ? sub === calSub : true;
    } else if (v === 'shortcourses' && currentView === 'shortcourses') {
      isAct = sub ? sub === scSub : true;
    } else if (v === 'fag') {
      isAct = COURSE_VIEWS.includes(currentView);
    } else {
      isAct = v === currentView;
    }
    btn.classList.toggle('active', isAct);
  });

  document
    .getElementById('sb-sec-calendar')
    ?.classList.toggle('has-active-child', currentView === 'calendar');
  document
    .getElementById('sb-sec-long')
    ?.classList.toggle('has-active-child', LONG_COURSE_VIEWS.includes(currentView));
  document
    .getElementById('sb-sec-short')
    ?.classList.toggle('has-active-child', currentView === 'shortcourses');
  document
    .getElementById('nav-admin-section')
    ?.classList.toggle('has-active-child', ['versions', 'settings'].includes(currentView));

  document.querySelectorAll('.mbn-btn').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    const v = btn.dataset.mbnView;
    const isActive = v === currentView || (v === 'fag' && COURSE_VIEWS.includes(currentView));
    btn.classList.toggle('active', isActive);
  });
}

function renderActiveView({ preserveScroll = true } = {}) {
  const root = document.getElementById('app-content');
  if (!root) return;

  if (store.mode === 'firebase' && store.authStatus !== 'ready') {
    renderFirebaseAuthGate(root);
    return;
  }

  const prevWindowY = preserveScroll ? window.scrollY : 0;
  const mcalScrollEl = preserveScroll ? root.querySelector('.mcal-sheets-scroll') : null;
  const prevMcalTop = mcalScrollEl ? mcalScrollEl.scrollTop : 0;

  closeDatePicker();
  flushAndClearFlushers();
  deferredRemoteUpdate = false;

  if (store.isCalendarOnlyUser()) {
    currentView = 'calendar';
  } else if (currentView === 'versions' && !store.isAdmin()) {
    currentView = 'pulse';
  }
  const soloNow = currentView === 'calendar' && isCalendarSoloModeActive(store);
  document.querySelector('.app-shell')?.classList.toggle('is-calendar-solo', soloNow);
  const curUser = store.currentUser;
  const activeScopeId =
    currentView === 'shortcourses'
      ? store.currentShortYearId || '2026/2027'
      : store.getSemester()?.id || store.currentSemesterId || 'F2027';
  if (curUser?.id) {
    presenceService.updateLocalContext({
      userId: curUser.id,
      userName: curUser.name || curUser.id,
      initials: curUser.initials || '??',
      semId: activeScopeId,
      view: currentView
    });
  }
  renderHeader();

  const openCourse = (courseId) => navigateTo('fag', courseId);

  const dispatchCurrentView = () => {
    if (currentView === 'pulse') renderPulseView(root, store);
    else if (currentView === 'calendar') renderMasterCalendarView(root, store);
    else if (currentView === 'shortcourses') renderShortCoursesView(root, store);
    else if (currentView === 'about') renderAboutPlan(root, store);
    else if (currentView === 'compliance') renderDashboard(root, store, openCourse);
    else if (currentView === 'overview') renderOverviewFlow(root, store, openCourse);
    else if (currentView === 'checklist') renderChecklistView(root, store);
    else if (COURSE_VIEWS.includes(currentView)) renderCourses(root, store, currentView);
    else if (currentView === 'special') renderSpecialWeeks(root, store);
    else if (currentView === 'guidance') renderGuidanceTeams(root, store, 'guidance');
    else if (currentView === 'team') renderGuidanceTeams(root, store, 'team');
    else if (currentView === 'teachers') renderTeachers(root, store);
    else if (currentView === 'versions') renderVersions(root, store);
    else if (currentView === 'settings') renderSettingsView(root, store);
    else if (currentView === 'print') renderPrintView(root, store);
  };

  renderViewSafely(root, currentView, dispatchCurrentView, {
    onRetry: () => renderActiveView({ preserveScroll: false }),
    onGoHome: () => navigateTo(store.isCalendarOnlyUser() ? 'calendar' : 'pulse', null, false)
  });

  if (preserveScroll) {
    const newMcalScroll = root.querySelector('.mcal-sheets-scroll');
    if (newMcalScroll && prevMcalTop > 0) newMcalScroll.scrollTop = prevMcalTop;
    if (prevWindowY > 0) window.scrollTo(0, prevWindowY);
  }
}

async function bootstrap() {
  const appRoot = document.getElementById('app-content');

  // 1. Isoleret, login-fri Elev-visning (#/elev/<shareId>)
  const directStudentShare = parseStudentShareHash(window.location.hash);
  if (directStudentShare) {
    await mountStudentPortalRoute(appRoot, store, directStudentShare.shareId);
    window.addEventListener('hashchange', () => {
      const nextShare = parseStudentShareHash(window.location.hash);
      if (nextShare) {
        mountStudentPortalRoute(appRoot, store, nextShare.shareId);
      } else {
        window.location.reload();
      }
    });
    return;
  }

  // 2. Vis synlig opstartsstatus med det samme (aldrig tom hvid skærm!)
  if (appRoot) {
    appRoot.innerHTML = `
      <div class="card" style="max-width:460px;margin:3.5rem auto;text-align:center;padding:1.8rem 1.4rem;">
        <div style="font-weight:800;font-size:1.05rem;margin-bottom:.35rem;">🔄 Åbner VIH Indholdsplan...</div>
        <div class="small muted">Indlæser dine planer og ugeskemaer</div>
      </div>
    `;
  }

  // 3. Initialisér datamotoren (deadlock-sikret mod blokerede faner via 1.5s timeout i idb-storage.js)
  await store.init();

  // 4. Start sangbog & historisk arkiv asynkront i baggrunden så første skærmtegning ALDRIG blokeres af store JSON-fetches!
  Promise.all([songbookService.init(store.getSettings().activeSongbookId), archiveService.init()]).catch(
    () => {}
  );

  initGlobalDatePicker(() => store.getSemester()?.startDate || '');
  installLivePresenceDomTracking();
  presenceService.onNewerVersionDetected((newVer) => {
    showToast(`✨ En kollega kører en nyere version (v${newVer}) — genindlæs gerne siden når du har tid.`);
  });

  if (idbStorage.wasBlockedByOtherTab) {
    setTimeout(() => {
      showToast(
        '💡 Tip: Luk evt. andre ældre faner med Indholdsplanen, så lokal database-lagring har fri adgang.'
      );
    }, 600);
  }

  // 5. Fokus- & Scope-beskyttet abonnent: Kollegers baggrunds-saves i andre fag genbygger ikke skærmen!
  store.subscribe((_state, meta) => {
    if (meta?.source === 'remote') {
      if (!isRemoteScopeRelevantToCurrentView(meta.scope)) {
        return;
      }
      if (isUserActivelyEditingDom()) {
        deferredRemoteUpdate = true;
        const pill = document.getElementById('autosave-pill');
        if (pill) pill.textContent = '🔄 Ny opdatering klar';
        return;
      }
    }
    renderActiveView({ preserveScroll: true });
  });

  document.addEventListener('focusout', () => {
    if (!deferredRemoteUpdate) return;
    setTimeout(() => {
      if (deferredRemoteUpdate && !isUserActivelyEditingDom()) {
        renderActiveView({ preserveScroll: true });
      }
    }, 120);
  });

  // Luk bruger-popover ved klik udenfor + afvikl evt. udskudt kollega-opdatering
  const userPopover = document.getElementById('sb-user-popover');
  const userTrigger = document.getElementById('btn-sb-user-trigger');
  const closeUserPopover = () => {
    userPopover?.classList.add('hidden');
    userTrigger?.setAttribute('aria-expanded', 'false');
  };

  document.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (
      userPopover &&
      !userPopover.classList.contains('hidden') &&
      target &&
      !target.closest('#sb-user-dock-wrap')
    ) {
      closeUserPopover();
    }
    if (deferredRemoteUpdate) {
      setTimeout(() => {
        if (deferredRemoteUpdate && !isUserActivelyEditingDom()) {
          renderActiveView({ preserveScroll: true });
        }
      }, 90);
    }
  });

  userTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const nextHidden = !userPopover?.classList.contains('hidden');
    userPopover?.classList.toggle('hidden', nextHidden);
    userTrigger.setAttribute('aria-expanded', String(!nextHidden));
  });

  document.getElementById('btn-pop-open-settings')?.addEventListener('click', () => {
    closeUserPopover();
    document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
    navigateTo('settings', null);
  });
  document.getElementById('btn-pop-open-versions')?.addEventListener('click', () => {
    closeUserPopover();
    document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
    navigateTo('versions', null);
  });
  document.getElementById('btn-pop-toggle-sidebar')?.addEventListener('click', () => {
    closeUserPopover();
    setSidebarCollapsed(!sidebarCollapsed);
  });

  document.getElementById('btn-collapse-sidebar')?.addEventListener('click', () => {
    setSidebarCollapsed(!sidebarCollapsed);
  });

  document.getElementById('btn-mini-sem-expand')?.addEventListener('click', () => {
    setSidebarCollapsed(false);
    setTimeout(() => document.getElementById('semester-select')?.focus(), 50);
  });

  // Når venstremenuen er minimeret til ikonskinne, folder et klik på en sektions-overskrift menuen ud (eller åbner sektionen)
  document.querySelectorAll('.sb-tree-summary').forEach((sumEl) => {
    sumEl.addEventListener('click', (e) => {
      if (sidebarCollapsed && window.innerWidth >= 901) {
        e.preventDefault();
        setSidebarCollapsed(false);
        const det = sumEl.closest('details');
        if (det instanceof HTMLDetailsElement) det.open = true;
      }
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      setSidebarCollapsed(!sidebarCollapsed);
    } else if (e.key === 'Escape') {
      if (userPopover && !userPopover.classList.contains('hidden')) {
        closeUserPopover();
      } else if (
        !store.isCalendarOnlyUser() &&
        isCalendarSoloModeActive(store) &&
        !document.querySelector('.modal:not(.hidden)')
      ) {
        setCalendarSoloMode(false);
        if ((window.location.hash || '').startsWith('#/kalender-solo')) {
          history.replaceState(null, '', '#/calendar');
        }
        renderActiveView({ preserveScroll: true });
      }
    }
  });

  document.getElementById('btn-mobile-menu')?.addEventListener('click', () => {
    document.querySelector('.sidebar')?.classList.toggle('is-mobile-open');
  });
  document.getElementById('mobile-sem-pill')?.addEventListener('click', () => {
    document.querySelector('.sidebar')?.classList.toggle('is-mobile-open');
  });
  document.querySelectorAll('.mbn-btn').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', () => {
      document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
      const target = btn.dataset.mbnView;
      const sub = btn.dataset.mbnSub || null;
      if (target) navigateTo(target, sub);
    });
  });

  document.querySelectorAll('.nav-btn').forEach((el) => {
    const btn = /** @type {HTMLElement} */ (el);
    btn.addEventListener('click', () => {
      closeUserPopover();
      document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
      const target = btn.dataset.view;
      const sub = btn.dataset.sub || null;
      if (target === 'overview') navigateTo('overview', getOverviewSubTab());
      else if (target === 'shortcourses') {
        selectShortCourseSubTab(sub || 'courses', null);
        navigateTo('shortcourses', sub || 'courses');
      } else if (target === 'fag') {
        selectCourseInView(null, null);
        navigateTo('fag', null);
      } else {
        navigateTo(target, sub);
      }
    });
  });

  document.getElementById('shortyear-select')?.addEventListener('change', async (e) => {
    flushAllPendingSaves();
    await store.setCurrentShortYear(/** @type {HTMLSelectElement} */ (e.target).value);
    if (currentView !== 'shortcourses') {
      navigateTo('shortcourses', getShortCourseSubTab());
    }
  });

  document.getElementById('semester-select')?.addEventListener('change', async (e) => {
    flushAllPendingSaves();
    const targetSemId = /** @type {HTMLSelectElement} */ (e.target).value;
    const pill = document.getElementById('autosave-pill');
    if (pill && store.state.semesters?.[targetSemId]?._isStub) {
      pill.textContent = `⏳ Indlæser ${targetSemId}...`;
    }
    await store.setCurrentSemester(targetSemId);
  });

  document.getElementById('user-select')?.addEventListener('change', (e) => {
    flushAllPendingSaves();
    store.setDemoUser(/** @type {HTMLSelectElement} */ (e.target).value);
    closeUserPopover();
    if (store.isCalendarOnlyUser()) navigateTo('calendar', null, true);
  });

  window.addEventListener('vih:navigate', (e) => {
    if (e.detail?.openShortAnnualCourse && e.detail?.yearId) {
      openShortCourseByAnnualId(store, e.detail.yearId, e.detail.openShortAnnualCourse);
    }
    if (e.detail?.focusLessonId && e.detail?.sub) {
      selectCourseInView(e.detail.sub, e.detail.focusLessonId);
    }
    if (e.detail?.focusWeekNum) {
      selectOverviewWeekInView(e.detail.focusWeekNum);
    }
    if (e.detail?.calendarRange) {
      jumpToMasterCalendarRange(e.detail.calendarRange);
    }
    navigateTo(e.detail.view, e.detail.sub || null);
  });

  window.addEventListener('hashchange', () => applyRouteFromHash());

  window.addEventListener('vih:saved', (e) => {
    const pill = document.getElementById('autosave-pill');
    if (!pill) return;
    const t = e.detail?.at
      ? new Date(e.detail.at).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })
      : '';
    const txt = deferredRemoteUpdate ? `✓ Gemt ${t} · 🔄 Sync` : `✓ Gemt ${t}`;
    pill.textContent = txt;
    pill.title = txt;
    pill.classList.add('flash');
    setTimeout(() => pill.classList.remove('flash'), 900);
  });

  const updateSyncStatusPill = (st = syncEngine.getStatus()) => {
    const el = document.getElementById('sync-status-pill');
    if (!el) return;
    if (st.isSyncing) {
      el.textContent = '🔄 Synkroniserer...';
      el.className = 'sync-status-line is-syncing';
    } else if (!st.isOnline) {
      el.textContent = st.pendingCount > 0 ? `🟠 Offline (${st.pendingCount})` : '🟠 Offline';
      el.className = 'sync-status-line is-offline';
    } else {
      el.textContent = st.pendingCount > 0 ? `🟢 Online (${st.pendingCount})` : '🟢 Online';
      el.className = 'sync-status-line is-online';
    }
    el.title = el.textContent;
  };
  syncEngine.onStatusChange(updateSyncStatusPill);
  updateSyncStatusPill();

  window.addEventListener('vih:sync-complete', (e) => {
    showToast(`✓ Synkroniserede ${e.detail?.count || ''} offline-ændringer uden konflikter!`);
  });

  if ('serviceWorker' in navigator) {
    let swHadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!swHadController) {
        swHadController = true;
        return;
      }
      showToast(
        '✨ Ny version af VIH Indholdsplan er klar — genindlæs gerne når du er færdig med at skrive.'
      );
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  let deferredPwaPrompt = null;
  const installBtn = document.getElementById('btn-install-pwa');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    installBtn?.classList.remove('hidden');
  });
  installBtn?.addEventListener('click', async () => {
    if (!deferredPwaPrompt) return;
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice;
    deferredPwaPrompt = null;
    installBtn.classList.add('hidden');
  });

  if (!window.location.hash) navigateTo(store.isCalendarOnlyUser() ? 'calendar' : 'pulse', null, true);
  else applyRouteFromHash();
}

installGlobalRuntimeGuards(showToast);
bootstrap().catch((err) => renderFatalBootstrapError(document.getElementById('app-content'), err));
