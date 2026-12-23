import { store } from './services/store.js';
import { idbStorage } from './services/idb-storage.js';
import { syncEngine } from './services/sync-engine.js';
import { songbookService } from './services/songbook-service.js';
import { archiveService } from './services/archive-service.js';
import { flushAllPendingSaves, flushAndClearFlushers } from './services/flush-queue.js';
import { renderPulseView } from './ui/pulse-view.js';
import { renderMasterCalendarView, isCalendarSoloModeActive, setCalendarSoloMode, setMasterCalendarSubView } from './ui/master-calendar.js';
import { renderAboutPlan } from './ui/about-plan.js';
import { renderOverviewFlow, setOverviewSubTab, getOverviewSubTab } from './ui/overview-flow.js';
import { renderChecklistView } from './ui/checklist-view.js';
import { renderCourses, selectCourseInView } from './ui/courses.js';
import { renderSpecialWeeks } from './ui/special-weeks.js';
import { renderGuidanceTeams } from './ui/guidance-teams.js';
import { renderTeachers } from './ui/teachers.js';
import { renderVersions } from './ui/versions.js';
import { renderSettingsView } from './ui/settings-view.js';
import { renderPrintView } from './ui/print-view.js';
import { sanitizeSvgMarkup } from './services/sanitizer.js';
import { escapeHtml, showToast } from './ui/utils.js';

const VALID_VIEWS = ['pulse', 'calendar', 'about', 'overview', 'checklist', 'idraet', 'kompetence', 'inspiration', 'dgl', 'faelles', 'special', 'guidance', 'teachers', 'versions', 'settings', 'print'];
const COURSE_VIEWS = ['idraet', 'kompetence', 'inspiration', 'dgl', 'faelles'];

let currentView = 'pulse';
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
    btn.title = sidebarCollapsed ? 'Udvid venstremenu (Alt+M)' : 'Minimér venstremenu for mere arbejdsro (Alt+M)';
    btn.setAttribute('aria-expanded', String(!sidebarCollapsed));
  }
}

function setSidebarCollapsed(nextVal) {
  sidebarCollapsed = Boolean(nextVal);
  idbStorage.savePrefs({ sidebarCollapsed });
  applySidebarCollapsedUi();
}

/**
 * Tjekker om brugeren aktivt sidder og taster i et felt, trækker en brik eller arbejder i en åben modal.
 * Forhindrer at 29 kollegers live-opdateringer stjæler tastefokus eller nulstiller ugemt input!
 */
function isUserActivelyEditingDom() {
  if (document.body.classList.contains('is-dragging-vsched')) return true;
  if (document.querySelector('.modal:not(.hidden)')) return true;

  const ae = document.activeElement;
  if (!ae || ae === document.body) return false;
  const tag = (ae.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (ae.type || 'text').toLowerCase();
    if (!['button', 'submit', 'checkbox', 'radio', 'file'].includes(type)) return true;
  }
  if (ae.isContentEditable || ae.closest('[contenteditable="true"]')) return true;
  return false;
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
  if (!VALID_VIEWS.includes(view)) return { view: store.isCalendarOnlyUser() ? 'calendar' : 'pulse', sub: null };
  if (store.isCalendarOnlyUser()) return { view: 'calendar', sub: null };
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

function applyRouteFromHash() {
  flushAllPendingSaves();
  const { view, sub } = parseHash();
  currentView = view;

  if (view === 'overview' && sub) {
    setOverviewSubTab(sub);
  }
  if (view === 'calendar' && sub) {
    setMasterCalendarSubView(sub);
  }
  if (COURSE_VIEWS.includes(view)) {
    selectCourseInView(sub || null);
  } else {
    selectCourseInView(null);
  }

  if (['versions', 'settings'].includes(view)) {
    const det = document.querySelector('.nav-admin-details');
    if (det) det.open = true;
  }

  renderActiveView({ preserveScroll: false });
}

function renderFirebaseAuthGate(root) {
  document.querySelector('.app-shell')?.classList.add('is-calendar-solo');
  const isLoading = store.authStatus === 'loading';
  root.innerHTML = `
    <div class="auth-gate-wrap">
      <div class="card auth-gate-card">
        <div class="brand-logo" style="width:56px;height:56px;font-size:1.25rem;margin:0 auto .85rem;">VIH</div>
        <h1 style="margin:0 0 .35rem;font-size:1.35rem;text-align:center;">VIH Indholdsplan & Årskalender</h1>
        <p class="muted small" style="text-align:center;margin:0 0 1.2rem;">
          Fælles planlægningsplatform for <strong>Vejle Idrætshøjskole (@vih.dk)</strong> og <strong>Vejle Idrætsefterskole (@vies.dk)</strong>.
        </p>

        ${store.authError ? `
          <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:.65rem .85rem;border-radius:8px;font-size:.83rem;margin-bottom:1rem;">
            ⚠️ ${escapeHtml(store.authError)}
          </div>
        ` : ''}

        ${isLoading ? `
          <div style="text-align:center;padding:1rem 0;color:#475569;font-weight:600;">
            🔄 Kontrollerer login og synkroniserer med skyen...
          </div>
        ` : `
          <button type="button" class="btn btn-primary" id="btn-google-login" style="width:100%;justify-content:center;padding:.65rem 1rem;font-size:.95rem;">
            🔐 Log ind med Google Workspace (@vih.dk / @vies.dk)
          </button>
        `}
      </div>
    </div>
  `;

  root.querySelector('#btn-google-login')?.addEventListener('click', () => {
    store.signInWithGoogle();
  });
}

function renderHeader() {
  const semSelect = document.getElementById('semester-select');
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

  semSelect.innerHTML = store.getAllSemesters()
    .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id))
    .map(s => `<option value="${escapeHtml(s.id)}" ${s.id === store.currentSemesterId ? 'selected' : ''}>${escapeHtml(s.id)} — ${escapeHtml(s.title)}${s._isStub ? ' ☁️' : ''}</option>`)
    .join('');

  const miniSemChip = document.getElementById('btn-mini-sem-expand');
  if (miniSemChip) {
    const curSem = store.getSemester();
    miniSemChip.textContent = store.currentSemesterId || 'VIH';
    miniSemChip.title = `Aktivt semester: ${curSem?.title || store.currentSemesterId} — klik for at udvide menuen`;
  }
  applySidebarCollapsedUi();

  if (store.mode === 'local') {
    modeBadge.textContent = 'Gemt lokalt';
    modeBadge.title = 'Alle ændringer gemmes automatisk på denne computer';
    modeBadge.className = 'badge badge-info';
    userSelect.innerHTML = store.state.teachers
      .filter(t => !t.archived)
      .map(t => {
        const rLbl = t.role === 'admin' ? 'Admin' : t.role === 'calendar_vies' ? 'Kun Kalender · VIES' : t.role === 'calendar_kursus' ? 'Kun Kalender · Kursus' : 'Lærer';
        return `<option value="${escapeHtml(t.id)}" ${t.id === store.currentUser?.id ? 'selected' : ''}>${escapeHtml(t.name)} (${rLbl})</option>`;
      })
      .join('');
    userWrap.style.display = '';
    fbUserBox?.classList.add('hidden');
  } else {
    modeBadge.textContent = 'Delt i skyen';
    modeBadge.title = 'Fælles online-tilstand — alle ændringer deles automatisk';
    modeBadge.className = 'badge badge-ok';
    userWrap.style.display = 'none';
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
  const printNavBtn = document.getElementById('nav-print-btn');
  if (adminSec) adminSec.style.display = isAdmin ? '' : 'none';
  if (printNavBtn) printNavBtn.style.display = isAdmin ? '' : 'none';

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === currentView);
  });
}

function renderActiveView({ preserveScroll = true } = {}) {
  const root = document.getElementById('app-content');
  if (!root) return;

  // Hvis Firebase-tilstand kræver login før adgang
  if (store.mode === 'firebase' && store.authStatus !== 'ready') {
    renderFirebaseAuthGate(root);
    return;
  }

  const prevWindowY = preserveScroll ? window.scrollY : 0;
  const mcalScrollEl = preserveScroll ? root.querySelector('.mcal-sheets-scroll') : null;
  const prevMcalTop = mcalScrollEl ? mcalScrollEl.scrollTop : 0;

  // Tøm altid eventuelle ugemte ændringer INDEN vi rydder flusher-listen!
  flushAndClearFlushers();
  deferredRemoteUpdate = false;

  if (store.isCalendarOnlyUser()) {
    currentView = 'calendar';
  }
  const soloNow = currentView === 'calendar' && isCalendarSoloModeActive(store);
  document.querySelector('.app-shell')?.classList.toggle('is-calendar-solo', soloNow);
  renderHeader();

  const openCourse = (courseId) => navigateTo('idraet', courseId);

  if (currentView === 'pulse') renderPulseView(root, store);
  else if (currentView === 'calendar') renderMasterCalendarView(root, store);
  else if (currentView === 'about') renderAboutPlan(root, store);
  else if (currentView === 'overview') renderOverviewFlow(root, store, openCourse);
  else if (currentView === 'checklist') renderChecklistView(root, store);
  else if (COURSE_VIEWS.includes(currentView)) renderCourses(root, store, currentView);
  else if (currentView === 'special') renderSpecialWeeks(root, store);
  else if (currentView === 'guidance') renderGuidanceTeams(root, store);
  else if (currentView === 'teachers') renderTeachers(root, store);
  else if (currentView === 'versions') renderVersions(root, store);
  else if (currentView === 'settings') renderSettingsView(root, store);
  else if (currentView === 'print') renderPrintView(root, store);

  if (preserveScroll) {
    const newMcalScroll = root.querySelector('.mcal-sheets-scroll');
    if (newMcalScroll && prevMcalTop > 0) newMcalScroll.scrollTop = prevMcalTop;
    if (prevWindowY > 0) window.scrollTo(0, prevWindowY);
  }
}

async function bootstrap() {
  await store.init();
  await Promise.all([songbookService.init(store.getSettings().activeSongbookId), archiveService.init()]);

  // Fokus-beskyttet abonnent: Kollegers baggrunds-saves må ALDRIG afbryde aktiv indtastning!
  store.subscribe((_state, meta) => {
    if (meta?.source === 'remote' && isUserActivelyEditingDom()) {
      deferredRemoteUpdate = true;
      const pill = document.getElementById('autosave-pill');
      if (pill) pill.textContent = '🔄 Ny kollega-opdatering klar';
      return;
    }
    renderActiveView({ preserveScroll: true });
  });

  // Når brugeren forlader et tekstfelt eller lukker en modal, påføres en evt. udskudt kollega-opdatering blødt!
  document.addEventListener('focusout', () => {
    if (!deferredRemoteUpdate) return;
    setTimeout(() => {
      if (deferredRemoteUpdate && !isUserActivelyEditingDom()) {
        renderActiveView({ preserveScroll: true });
      }
    }, 120);
  });
  document.addEventListener('click', () => {
    if (!deferredRemoteUpdate) return;
    setTimeout(() => {
      if (deferredRemoteUpdate && !isUserActivelyEditingDom()) {
        renderActiveView({ preserveScroll: true });
      }
    }, 90);
  });

  document.getElementById('btn-collapse-sidebar')?.addEventListener('click', () => {
    setSidebarCollapsed(!sidebarCollapsed);
  });

  document.getElementById('btn-mini-sem-expand')?.addEventListener('click', () => {
    setSidebarCollapsed(false);
    setTimeout(() => document.getElementById('semester-select')?.focus(), 50);
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      setSidebarCollapsed(!sidebarCollapsed);
    } else if (e.key === 'Escape' && !store.isCalendarOnlyUser() && isCalendarSoloModeActive(store) && !document.querySelector('.modal:not(.hidden)')) {
      setCalendarSoloMode(false);
      if ((window.location.hash || '').startsWith('#/kalender-solo')) {
        history.replaceState(null, '', '#/calendar');
      }
      renderActiveView({ preserveScroll: true });
    }
  });

  document.getElementById('btn-mobile-menu')?.addEventListener('click', () => {
    document.querySelector('.sidebar')?.classList.toggle('is-mobile-open');
  });

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelector('.sidebar')?.classList.remove('is-mobile-open');
      const target = btn.dataset.view;
      if (target === 'overview') navigateTo('overview', getOverviewSubTab());
      else navigateTo(target, null);
    });
  });

  document.getElementById('semester-select').addEventListener('change', async (e) => {
    flushAllPendingSaves();
    const targetSemId = e.target.value;
    const pill = document.getElementById('autosave-pill');
    if (pill && store.state.semesters?.[targetSemId]?._isStub) {
      pill.textContent = `⏳ Indlæser ${targetSemId}...`;
    }
    await store.setCurrentSemester(targetSemId);
  });

  document.getElementById('user-select').addEventListener('change', (e) => {
    flushAllPendingSaves();
    store.setDemoUser(e.target.value);
    if (store.isCalendarOnlyUser()) navigateTo('calendar', null, true);
  });

  window.addEventListener('vih:navigate', (e) => {
    navigateTo(e.detail.view, e.detail.sub || null);
  });

  window.addEventListener('hashchange', () => applyRouteFromHash());

  window.addEventListener('vih:saved', (e) => {
    const pill = document.getElementById('autosave-pill');
    if (!pill) return;
    const t = e.detail?.at ? new Date(e.detail.at).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
    const txt = deferredRemoteUpdate ? `✓ Gemt ${t} · 🔄 Sync klar` : `✓ Auto-gemt ${t}`;
    pill.textContent = txt;
    pill.title = txt;
    pill.classList.add('flash');
    setTimeout(() => pill.classList.remove('flash'), 900);
  });

  if (store.migratedToIndexedDb) {
    setTimeout(() => {
      showToast('✓ Dine indholdsplaner er gemt og klar på enheden!');
    }, 450);
  } else if (store.migratedFromKey) {
    setTimeout(() => {
      showToast('✓ Dine tidligere data er automatisk migreret!');
    }, 400);
  }

  // PWA Service Worker, Offline-status & Install-knap
  const updateSyncStatusPill = (st = syncEngine.getStatus()) => {
    const el = document.getElementById('sync-status-pill');
    if (!el) return;
    if (st.isSyncing) {
      el.textContent = '🔄 Synkroniserer ændringer...';
      el.className = 'sync-status-line is-syncing';
    } else if (!st.isOnline) {
      el.textContent = st.pendingCount > 0
        ? `🟠 Offline · ${st.pendingCount} ændring(er) i kø`
        : '🟠 Offline · Gemmer på enheden';
      el.className = 'sync-status-line is-offline';
    } else {
      el.textContent = st.pendingCount > 0
        ? `🟢 Online · ${st.pendingCount} klar til sync`
        : '🟢 Online · Klar til offline-brug';
      el.className = 'sync-status-line is-online';
    }
  };
  const origUpdateSync = updateSyncStatusPill;
  const wrappedSyncPill = (st = syncEngine.getStatus()) => {
    origUpdateSync(st);
    const el = document.getElementById('sync-status-pill');
    if (el) el.title = el.textContent;
  };
  syncEngine.onStatusChange(wrappedSyncPill);
  wrappedSyncPill();

  window.addEventListener('vih:sync-complete', (e) => {
    showToast(`✓ Synkroniserede ${e.detail?.count || ''} offline-ændringer uden konflikter!`);
  });

  if ('serviceWorker' in navigator) {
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

bootstrap();
