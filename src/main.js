import { parseStudentShareHash } from './domain/student-share.js';
import {
  installGlobalRuntimeGuards,
  renderFatalBootstrapError,
  renderViewSafely
} from './ui/error-boundary.js';
import { escapeHtml, renderTeacherUserOptionsHtml, showToast } from './ui/utils.js';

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
  'courseteachers',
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
  'team',
  'courseteachers'
];

// Cache af dynamisk indlæste UI-moduler: første besøg henter chunken asynkront,
// mens alle efterfølgende redigeringer og genoptegninger kører synkront uden flimmer.
const viewCache = {
  /** @type {typeof import('./ui/pulse-view.js') | null} */
  pulse: null,
  /** @type {typeof import('./ui/master-calendar.js') | null} */
  calendar: null,
  /** @type {typeof import('./ui/short-courses-view.js') | null} */
  shortcourses: null,
  /** @type {typeof import('./ui/about-plan.js') | null} */
  about: null,
  /** @type {typeof import('./ui/dashboard.js') | null} */
  compliance: null,
  /** @type {typeof import('./ui/overview-flow.js') | null} */
  overview: null,
  /** @type {typeof import('./ui/checklist-view.js') | null} */
  checklist: null,
  /** @type {typeof import('./ui/courses.js') | null} */
  courses: null,
  /** @type {typeof import('./ui/special-weeks.js') | null} */
  special: null,
  /** @type {typeof import('./ui/guidance-teams.js') | null} */
  guidance: null,
  /** @type {typeof import('./ui/course-teachers.js') | null} */
  courseteachers: null,
  /** @type {typeof import('./ui/teachers.js') | null} */
  teachers: null,
  /** @type {typeof import('./ui/versions.js') | null} */
  versions: null,
  /** @type {typeof import('./ui/settings-view.js') | null} */
  settings: null,
  /** @type {typeof import('./ui/print-view.js') | null} */
  print: null,
  /** @type {typeof import('./ui/student-portal.js') | null} */
  studentPortal: null
};

async function ensureViewModule(viewKey) {
  if (COURSE_VIEWS.includes(viewKey)) {
    if (!viewCache.courses) viewCache.courses = await import('./ui/courses.js');
    return viewCache.courses;
  }
  switch (viewKey) {
    case 'pulse':
      if (!viewCache.pulse) viewCache.pulse = await import('./ui/pulse-view.js');
      return viewCache.pulse;
    case 'calendar':
      if (!viewCache.calendar) viewCache.calendar = await import('./ui/master-calendar.js');
      return viewCache.calendar;
    case 'shortcourses':
      if (!viewCache.shortcourses) viewCache.shortcourses = await import('./ui/short-courses-view.js');
      return viewCache.shortcourses;
    case 'about':
      if (!viewCache.about) viewCache.about = await import('./ui/about-plan.js');
      return viewCache.about;
    case 'compliance':
      if (!viewCache.compliance) viewCache.compliance = await import('./ui/dashboard.js');
      return viewCache.compliance;
    case 'overview':
      if (!viewCache.overview) viewCache.overview = await import('./ui/overview-flow.js');
      return viewCache.overview;
    case 'checklist':
      if (!viewCache.checklist) viewCache.checklist = await import('./ui/checklist-view.js');
      return viewCache.checklist;
    case 'special':
      if (!viewCache.special) viewCache.special = await import('./ui/special-weeks.js');
      return viewCache.special;
    case 'guidance':
    case 'team':
      if (!viewCache.guidance) viewCache.guidance = await import('./ui/guidance-teams.js');
      return viewCache.guidance;
    case 'courseteachers':
      if (!viewCache.courseteachers) {
        viewCache.courseteachers = await import('./ui/course-teachers.js');
      }
      return viewCache.courseteachers;
    case 'teachers':
      if (!viewCache.teachers) viewCache.teachers = await import('./ui/teachers.js');
      return viewCache.teachers;
    case 'versions':
      if (!viewCache.versions) viewCache.versions = await import('./ui/versions.js');
      return viewCache.versions;
    case 'settings':
      if (!viewCache.settings) viewCache.settings = await import('./ui/settings-view.js');
      return viewCache.settings;
    case 'print':
      if (!viewCache.print) viewCache.print = await import('./ui/print-view.js');
      return viewCache.print;
    default:
      if (!viewCache.pulse) viewCache.pulse = await import('./ui/pulse-view.js');
      return viewCache.pulse;
  }
}

function getCachedViewModule(viewKey) {
  if (COURSE_VIEWS.includes(viewKey)) return viewCache.courses;
  if (viewKey === 'team') return viewCache.guidance;
  return viewCache[viewKey] || null;
}

function scheduleIdleChunkPrefetch(isCalOnly) {
  const runIdle =
    typeof window !== 'undefined' && 'requestIdleCallback' in window
      ? (fn) => window.requestIdleCallback(fn, { timeout: 2500 })
      : (fn) => setTimeout(fn, 900);

  runIdle(() => {
    if (isCalOnly) {
      ensureViewModule('calendar').catch(() => {});
      return;
    }
    for (const key of ['calendar', 'overview', 'fag', 'special', 'shortcourses']) {
      ensureViewModule(key).catch(() => {});
    }
  });
}

async function startTeacherWorkspace(appRoot) {
  const [
    { archiveService },
    { idbStorage },
    { presenceService },
    { songbookService },
    { store },
    { syncEngine },
    { closeDatePicker, initGlobalDatePicker, isDatePickerOpen },
    { flushAllPendingSaves, flushAndClearFlushers },
    { installLivePresenceDomTracking },
    { sanitizeSvgMarkup }
  ] = await Promise.all([
    import('./data/archive-service.js'),
    import('./data/idb-storage.js'),
    import('./data/presence-service.js'),
    import('./data/songbook-service.js'),
    import('./data/store.js'),
    import('./data/sync-engine.js'),
    import('./ui/date-picker.js'),
    import('./ui/flush-queue.js'),
    import('./ui/presence-bar.js'),
    import('./ui/sanitizer.js')
  ]);

  let currentView = 'pulse';
  let activeCourseSubId = null;
  let deferredRemoteUpdate = false;
  let sidebarCollapsed = Boolean(idbStorage.loadPrefs().sidebarCollapsed);
  let pendingCalendarSolo = false;
  let lastKnownCalSubTab = 'matrix';
  let lastKnownOverviewSubTab = 'weeks';
  let lastKnownShortSubTab = 'courses';
  let activeRenderSeq = 0;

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

    if (scope.semIds?.size > 0 && !scope.semIds.has(store.currentSemesterId)) {
      return false;
    }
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
    if (
      ['about', 'guidance', 'team', 'checklist', 'special'].includes(currentView) &&
      areas.size === 1 &&
      areas.has('long_course')
    ) {
      return false;
    }
    return true;
  }

  function isCalendarSoloNow() {
    if (viewCache.calendar) {
      return viewCache.calendar.isCalendarSoloModeActive(store);
    }
    return Boolean(store.isCalendarOnlyUser() || pendingCalendarSolo);
  }

  function parseHash() {
    const raw = (window.location.hash || '').replace(/^#\/?/, '');
    if (!raw) return { view: store.isCalendarOnlyUser() ? 'calendar' : 'pulse', sub: null };
    let [view, sub] = raw.split('/');
    if (view === 'kalender') view = 'calendar';
    if (view === 'kalender-solo') {
      pendingCalendarSolo = true;
      viewCache.calendar?.setCalendarSoloMode(true);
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

  async function applyRouteFromHash() {
    const shareRoute = parseStudentShareHash(window.location.hash);
    if (shareRoute) {
      flushAllPendingSaves();
      if (!viewCache.studentPortal) {
        viewCache.studentPortal = await import('./ui/student-portal.js');
      }
      await viewCache.studentPortal.mountStudentPortalRoute(
        document.getElementById('app-content'),
        store,
        shareRoute.shareId
      );
      return;
    }
    viewCache.studentPortal?.unmountStudentPortalRoute();
    flushAllPendingSaves();

    const { view, sub } = parseHash();
    currentView = view;
    activeCourseSubId = null;

    if (view === 'overview' && sub === 'ubak') {
      currentView = 'compliance';
      const compMod = /** @type {typeof import('./ui/dashboard.js')} */ (
        await ensureViewModule('compliance')
      );
      compMod.setComplianceSubTab('checklist');
    } else if (view === 'overview') {
      const ovMod = /** @type {typeof import('./ui/overview-flow.js')} */ (
        await ensureViewModule('overview')
      );
      if (sub) ovMod.setOverviewSubTab(sub);
      lastKnownOverviewSubTab = ovMod.getOverviewSubTab();
    }

    if (view === 'print') {
      currentView = 'compliance';
      const compMod = /** @type {typeof import('./ui/dashboard.js')} */ (
        await ensureViewModule('compliance')
      );
      compMod.setComplianceSubTab('pdf');
    } else if (view === 'compliance') {
      const compMod = /** @type {typeof import('./ui/dashboard.js')} */ (
        await ensureViewModule('compliance')
      );
      compMod.setComplianceSubTab(sub === 'pdf' ? 'pdf' : 'checklist');
    }

    if (view === 'calendar') {
      const calMod = /** @type {typeof import('./ui/master-calendar.js')} */ (
        await ensureViewModule('calendar')
      );
      if (pendingCalendarSolo) {
        calMod.setCalendarSoloMode(true);
        pendingCalendarSolo = false;
      }
      if (sub) calMod.setMasterCalendarSubView(sub);
      lastKnownCalSubTab = calMod.getMasterCalendarSubView();
    }

    if (view === 'shortcourses') {
      const scMod = /** @type {typeof import('./ui/short-courses-view.js')} */ (
        await ensureViewModule('shortcourses')
      );
      scMod.selectShortCourseSubTab(sub || 'courses', sub ? null : undefined);
      lastKnownShortSubTab = scMod.getShortCourseSubTab();
    }

    if (view === 'special' && sub) {
      const swMod = /** @type {typeof import('./ui/special-weeks.js')} */ (await ensureViewModule('special'));
      swMod.selectSpecialWeekInView(sub);
    }

    if (COURSE_VIEWS.includes(view)) {
      const cMod = /** @type {typeof import('./ui/courses.js')} */ (await ensureViewModule('fag'));
      if (LEGACY_GROUP_VIEWS.includes(view)) {
        cMod.setCourseGroupFilterTab(view);
        currentView = 'fag';
      } else if (view === 'mycourses') {
        cMod.setCourseGroupFilterTab('all');
        currentView = 'fag';
      }
      const isSubGroupTab = sub && ['all', ...LEGACY_GROUP_VIEWS].includes(sub);
      if (isSubGroupTab) {
        cMod.setCourseGroupFilterTab(sub);
        cMod.selectCourseInView(null, null);
      } else {
        activeCourseSubId = sub || null;
        cMod.selectCourseInView(sub || null, undefined);
      }
    } else {
      viewCache.courses?.selectCourseInView(null, null);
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
      } else if (settings.logoImageUrl) {
        logoHost.innerHTML = `<img src="${escapeHtml(settings.logoImageUrl)}" alt="${escapeHtml(settings.shortCode || 'VIH')}" style="width:100%;height:100%;object-fit:contain;display:block;" />`;
        logoHost.classList.add('has-svg');
      } else {
        logoHost.textContent = settings.shortCode || 'VIH';
        logoHost.classList.remove('has-svg');
      }
    }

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
        currentView === 'shortcourses'
          ? shortBadge?.textContent || 'Korte'
          : store.currentSemesterId || 'VIH';
      miniSemChip.title = `Aktiv periode: ${currentView === 'shortcourses' ? store.currentShortYearId : curSem?.title || store.currentSemesterId} — klik for at folde menuen ud`;
    }
    const mobSemPill = document.getElementById('mobile-sem-pill');
    if (mobSemPill) {
      mobSemPill.textContent = store.currentSemesterId || 'VIH';
      mobSemPill.title = `Aktivt semester: ${curSem?.title || store.currentSemesterId}`;
    }
    applySidebarCollapsedUi();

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
        userSelect.innerHTML = renderTeacherUserOptionsHtml(
          store.state.teachers,
          store.currentUser?.id || ''
        );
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

    const calSub = viewCache.calendar ? viewCache.calendar.getMasterCalendarSubView() : lastKnownCalSubTab;
    const scSub = viewCache.shortcourses
      ? viewCache.shortcourses.getShortCourseSubTab()
      : lastKnownShortSubTab;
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

  function invokeLoadedViewRender(root, viewKey, mod, openCourse) {
    if (viewKey === 'pulse') mod.renderPulseView(root, store);
    else if (viewKey === 'calendar') mod.renderMasterCalendarView(root, store);
    else if (viewKey === 'shortcourses') mod.renderShortCoursesView(root, store);
    else if (viewKey === 'about') mod.renderAboutPlan(root, store);
    else if (viewKey === 'compliance') mod.renderDashboard(root, store, openCourse);
    else if (viewKey === 'overview') mod.renderOverviewFlow(root, store, openCourse);
    else if (viewKey === 'checklist') mod.renderChecklistView(root, store);
    else if (COURSE_VIEWS.includes(viewKey)) mod.renderCourses(root, store, viewKey);
    else if (viewKey === 'special') mod.renderSpecialWeeks(root, store);
    else if (viewKey === 'guidance') mod.renderGuidanceTeams(root, store, 'guidance');
    else if (viewKey === 'team') mod.renderGuidanceTeams(root, store, 'team');
    else if (viewKey === 'courseteachers') mod.renderCourseTeachers(root, store);
    else if (viewKey === 'teachers') mod.renderTeachers(root, store);
    else if (viewKey === 'versions') mod.renderVersions(root, store);
    else if (viewKey === 'settings') mod.renderSettingsView(root, store);
    else if (viewKey === 'print') mod.renderPrintView(root, store);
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
    const soloNow = currentView === 'calendar' && isCalendarSoloNow();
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

    const targetView = currentView;
    const seq = ++activeRenderSeq;
    const openCourse = (courseId) => navigateTo('fag', courseId);

    const restoreSavedScroll = () => {
      if (!preserveScroll) return;
      const newMcalScroll = root.querySelector('.mcal-sheets-scroll');
      if (newMcalScroll && prevMcalTop > 0) newMcalScroll.scrollTop = prevMcalTop;
      if (prevWindowY > 0) window.scrollTo(0, prevWindowY);
    };

    const cachedMod = getCachedViewModule(targetView);
    if (cachedMod) {
      renderViewSafely(
        root,
        targetView,
        () => {
          invokeLoadedViewRender(root, targetView, cachedMod, openCourse);
        },
        {
          onRetry: () => renderActiveView({ preserveScroll: false }),
          onGoHome: () => navigateTo(store.isCalendarOnlyUser() ? 'calendar' : 'pulse', null, false)
        }
      );
      restoreSavedScroll();
      return;
    }

    renderViewSafely(
      root,
      targetView,
      async () => {
        const loadedMod = await ensureViewModule(targetView);
        if (seq !== activeRenderSeq) return;
        invokeLoadedViewRender(root, targetView, loadedMod, openCourse);
        renderHeader();
        restoreSavedScroll();
      },
      {
        onRetry: () => renderActiveView({ preserveScroll: false }),
        onGoHome: () => navigateTo(store.isCalendarOnlyUser() ? 'calendar' : 'pulse', null, false)
      }
    );
  }

  if (appRoot) {
    appRoot.innerHTML = `
      <div class="card" style="max-width:460px;margin:3.5rem auto;text-align:center;padding:1.8rem 1.4rem;">
        <div style="font-weight:800;font-size:1.05rem;margin-bottom:.35rem;">🔄 Åbner VIH Indholdsplan...</div>
        <div class="small muted">Indlæser dine planer og ugeskemaer</div>
      </div>
    `;
  }

  await store.init();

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
        isCalendarSoloNow() &&
        !document.querySelector('.modal:not(.hidden)')
      ) {
        pendingCalendarSolo = false;
        viewCache.calendar?.setCalendarSoloMode(false);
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
    btn.addEventListener('click', async () => {
      closeUserPopover();
      document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
      const target = btn.dataset.view;
      const sub = btn.dataset.sub || null;
      if (target === 'overview') {
        const ovSub = viewCache.overview ? viewCache.overview.getOverviewSubTab() : lastKnownOverviewSubTab;
        navigateTo('overview', ovSub);
      } else if (target === 'shortcourses') {
        const scMod = /** @type {typeof import('./ui/short-courses-view.js')} */ (
          await ensureViewModule('shortcourses')
        );
        scMod.selectShortCourseSubTab(sub || 'courses', null);
        lastKnownShortSubTab = scMod.getShortCourseSubTab();
        navigateTo('shortcourses', sub || 'courses');
      } else if (target === 'fag') {
        viewCache.courses?.selectCourseInView(null, null);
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
      const scSub = viewCache.shortcourses
        ? viewCache.shortcourses.getShortCourseSubTab()
        : lastKnownShortSubTab;
      navigateTo('shortcourses', scSub);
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

  window.addEventListener('vih:navigate', async (e) => {
    /** @type {Record<string, any>} */
    const detail = /** @type {any} */ (e).detail || {};
    if (detail.openShortAnnualCourse && detail.yearId) {
      const scMod = /** @type {typeof import('./ui/short-courses-view.js')} */ (
        await ensureViewModule('shortcourses')
      );
      scMod.openShortCourseByAnnualId(store, detail.yearId, detail.openShortAnnualCourse);
    }
    if (detail.shortSubTab !== undefined || detail.shortCourseId !== undefined) {
      const scMod = /** @type {typeof import('./ui/short-courses-view.js')} */ (
        await ensureViewModule('shortcourses')
      );
      scMod.selectShortCourseSubTab(detail.shortSubTab || 'courses', detail.shortCourseId);
      lastKnownShortSubTab = scMod.getShortCourseSubTab();
    }
    if (detail.specialWeekId) {
      const swMod = /** @type {typeof import('./ui/special-weeks.js')} */ (await ensureViewModule('special'));
      swMod.selectSpecialWeekInView(detail.specialWeekId);
    }
    if (detail.focusLessonId && detail.sub) {
      const cMod = /** @type {typeof import('./ui/courses.js')} */ (await ensureViewModule('fag'));
      cMod.selectCourseInView(detail.sub, detail.focusLessonId);
    }
    if (detail.focusWeekNum) {
      const ovMod = /** @type {typeof import('./ui/overview-flow.js')} */ (
        await ensureViewModule('overview')
      );
      ovMod.selectOverviewWeekInView(detail.focusWeekNum);
    }
    if (detail.calendarRange) {
      const calMod = /** @type {typeof import('./ui/master-calendar.js')} */ (
        await ensureViewModule('calendar')
      );
      calMod.jumpToMasterCalendarRange(detail.calendarRange);
    }
    navigateTo(detail.view, detail.sub || null);
  });

  window.addEventListener('hashchange', () => {
    applyRouteFromHash();
  });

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
      navigator.serviceWorker.register('./sw.js').catch(() => {});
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

  if (!window.location.hash) {
    navigateTo(store.isCalendarOnlyUser() ? 'calendar' : 'pulse', null, true);
  } else {
    await applyRouteFromHash();
  }

  scheduleIdleChunkPrefetch(store.isCalendarOnlyUser());
}

async function bootstrap() {
  const appRoot = document.getElementById('app-content');

  // 1. Isoleret, lynhurtig Elev-QR-rute (#/elev/<shareId>):
  // Indlæser KUN student-portal + letvægts public-share-client uden store.js og uden lærer-views!
  const directStudentShare = parseStudentShareHash(window.location.hash);
  if (directStudentShare) {
    const [{ publicShareClient }, studentPortalMod] = await Promise.all([
      import('./data/public-share-client.js'),
      import('./ui/student-portal.js')
    ]);
    viewCache.studentPortal = studentPortalMod;
    await studentPortalMod.mountStudentPortalRoute(appRoot, publicShareClient, directStudentShare.shareId);
    window.addEventListener('hashchange', () => {
      const nextShare = parseStudentShareHash(window.location.hash);
      if (nextShare) {
        studentPortalMod.mountStudentPortalRoute(appRoot, publicShareClient, nextShare.shareId);
      } else {
        window.location.reload();
      }
    });
    return;
  }

  await startTeacherWorkspace(appRoot);
}

installGlobalRuntimeGuards(showToast);
bootstrap().catch((err) => renderFatalBootstrapError(document.getElementById('app-content'), err));
