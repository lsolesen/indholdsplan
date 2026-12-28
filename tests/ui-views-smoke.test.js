import { beforeAll, describe, expect, it } from 'vitest';
import { filterEligiblePlanModules, renderModulePlanFilterPillsHtml } from '../src/ui/module-plan-filter.js';
import {
  clearCapturedPrintWindows,
  createTestContainer,
  getCapturedPrintWindows,
  installDomTestHarness
} from './helpers/dom-harness.js';

describe('UI Smoke & Integration Suite: Alle menupunkter, underfaner, modaler, print & elev-portal', () => {
  /** @type {any} */
  let store;
  /** @type {any} */
  let ui;

  beforeAll(async () => {
    installDomTestHarness();

    const storeMod = await import('../src/data/store.js');
    store = storeMod.store;
    await store.init();

    const [
      pulseMod,
      mcalMod,
      mcalPrintMod,
      aboutMod,
      dashMod,
      printMod,
      ovMod,
      chkMod,
      coursesMod,
      swMod,
      gtMod,
      scMod,
      scPrintMod,
      teachersMod,
      versionsMod,
      settingsMod,
      shareModalMod,
      simModalMod,
      studentPortalMod
    ] = await Promise.all([
      import('../src/ui/pulse-view.js'),
      import('../src/ui/master-calendar.js'),
      import('../src/ui/master-calendar-print.js'),
      import('../src/ui/about-plan.js'),
      import('../src/ui/dashboard.js'),
      import('../src/ui/print-view.js'),
      import('../src/ui/overview-flow.js'),
      import('../src/ui/checklist-view.js'),
      import('../src/ui/courses.js'),
      import('../src/ui/special-weeks.js'),
      import('../src/ui/guidance-teams.js'),
      import('../src/ui/short-courses-view.js'),
      import('../src/ui/short-course-print.js'),
      import('../src/ui/teachers.js'),
      import('../src/ui/versions.js'),
      import('../src/ui/settings-view.js'),
      import('../src/ui/share-modal.js'),
      import('../src/ui/schedule-import-modal.js'),
      import('../src/ui/student-portal.js')
    ]);

    ui = {
      ...pulseMod,
      ...mcalMod,
      ...mcalPrintMod,
      ...aboutMod,
      ...dashMod,
      ...printMod,
      ...ovMod,
      ...chkMod,
      ...coursesMod,
      ...swMod,
      ...gtMod,
      ...scMod,
      ...scPrintMod,
      ...teachersMod,
      ...versionsMod,
      ...settingsMod,
      ...shareModalMod,
      ...simModalMod,
      ...studentPortalMod
    };
  });

  it('renderer Min hverdag (pulse-view.js) i alle 3 faner inkl. top-skifter og rykkerliste uden fejl', () => {
    const root = createTestContainer();
    for (const tab of ['week', 'missing', 'editor']) {
      ui.setPulseSubTab(tab);
      ui.renderPulseView(root, store);
      expect(root.innerHTML).toContain('pulse-sem-select');
      expect(root.innerHTML).toContain('pulse-shortyear-select');
      expect(root.innerHTML.length).toBeGreaterThan(250);
    }
    ui.setPulseSubTab('week');
  });

  it('renderer Kalender i alle 3 underfaner (Halvårskalender, Afdelinger på tværs & SLKS Årsplan) + 1-sides print', () => {
    const root = createTestContainer();

    for (const sub of ['matrix', 'sheets', 'aarsplan']) {
      ui.setMasterCalendarSubView(sub);
      ui.renderMasterCalendarView(root, store);
      expect(root.innerHTML.length).toBeGreaterThan(300);
    }

    clearCapturedPrintWindows();
    ui.openMasterCalendarPrintWindow(
      store.getMasterCalendar(),
      {
        subView: 'matrix',
        matrixTrack: 'vih',
        startDate: '2027-01-01',
        endDate: '2027-06-30',
        filters: {},
        searchQuery: ''
      },
      store.state.semesters
    );
    const wins = getCapturedPrintWindows();
    expect(wins.length).toBe(1);
    expect(wins[0].html).toContain('A4 landscape');
  });

  it('renderer Lange kurser: Om Indholdsplanen, Lovkrav & Tilsyn (inkl. Samlet PDF), Kalendertjekliste, Vejledning & Team', () => {
    const root = createTestContainer();

    ui.renderAboutPlan(root, store);
    expect(root.innerHTML).toContain('Om indholdsplanen');

    ui.setComplianceSubTab('checklist');
    ui.renderDashboard(root, store, () => {});
    expect(root.innerHTML).toContain('Lovpligtig Tjekliste');

    ui.setComplianceSubTab('pdf');
    ui.renderDashboard(root, store, () => {});
    expect(root.innerHTML.length).toBeGreaterThan(500);
    ui.setComplianceSubTab('checklist');

    ui.renderChecklistView(root, store);
    expect(root.innerHTML.length).toBeGreaterThan(200);

    ui.renderGuidanceTeams(root, store, 'guidance');
    expect(root.innerHTML).toContain('Vejledning');

    ui.renderGuidanceTeams(root, store, 'team');
    expect(root.innerHTML).toContain('Team');
  });

  it('renderer Oversigt over forløb (overview-flow.js) på både Normaluge, Specialuge (La Santa), Halvår, Fridage & Grundskemaer', () => {
    const root = createTestContainer();

    // Normaluge (Uge 2)
    ui.selectOverviewWeekInView(2);
    ui.renderOverviewFlow(root, store, () => {});
    expect(root.innerHTML).toContain('Oversigt over forløb');

    // Inline Specialuge med spor (Uge 9 — La Santa) inkl. Modul-indholdsplan direkte under skemaet
    ui.selectOverviewWeekInView(9);
    ui.renderOverviewFlow(root, store, () => {});
    expect(root.innerHTML).toContain('sw-modules-plan-card');
    expect(root.innerHTML).toContain('Indholdsplan for moduler');
    const filteredMods = filterEligiblePlanModules([
      { id: 'm1', type: 'undervisning', title: 'UV' },
      { id: 'm2', type: 'samvaer', title: 'Samvær' },
      { id: 'm3', type: 'frivillig', title: 'Frivillig' },
      { id: 'm4', type: 'praktisk', title: 'Rengøring' },
      { id: 'm5', type: 'pause', title: 'Frokost' }
    ]);
    expect(filteredMods.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(renderModulePlanFilterPillsHtml(filteredMods, 'test-mpf')).toContain('Undervisning');

    for (const sub of ['halfyear', 'daytypes', 'templates']) {
      ui.setOverviewSubTab(sub);
      ui.renderOverviewFlow(root, store, () => {});
      expect(root.innerHTML.length).toBeGreaterThan(200);
    }
    ui.setOverviewSubTab('weeks');
  });

  it('renderer Fag & Lektionsplaner (alle 6 faggruppe-faner + enkeltfags-editor + QR-delingsmodal)', async () => {
    const root = createTestContainer();

    for (const tab of ['all', 'idraet', 'kompetence', 'inspiration', 'dgl', 'faelles']) {
      ui.setCourseGroupFilterTab(tab);
      ui.selectCourseInView(null, null);
      ui.renderCourses(root, store, 'fag');
      expect(root.innerHTML).toContain('Fag &amp; Lektionsplaner');
    }

    const sampleCourse = store.getSemester().offerings[0];
    expect(sampleCourse).toBeTruthy();
    ui.selectCourseInView(sampleCourse.id);
    ui.renderCourses(root, store, 'fag');
    expect(root.innerHTML).toContain(sampleCourse.title);

    await ui.openCourseShareModal(store, sampleCourse.id);
    const modalHost = document.getElementById('vih-student-share-modal-host');
    expect(modalHost?.innerHTML).toContain('Del lektionsplan med elever');
    ui.selectCourseInView(null, null);
  });

  it('renderer Rejser & Temauger (special-weeks.js) inkl. aktivt forløb med spor og QR-delingsmodal', async () => {
    const root = createTestContainer();
    const swList = store.getSemester().specialWeeks || [];
    const laSanta = swList.find((s) => /santa/i.test(s.title)) || swList[0];
    expect(laSanta).toBeTruthy();

    ui.selectSpecialWeekInView(laSanta.id);
    ui.renderSpecialWeeks(root, store);
    expect(root.innerHTML).toContain(laSanta.title);

    await ui.openSpecialWeekShareModal(store, laSanta.id);
    const modalHost = document.getElementById('vih-student-share-modal-host');
    expect(modalHost?.innerHTML).toContain('QR-koder &amp; Mobil-skema');
    expect(modalHost?.innerHTML).toContain('Lærer-skema');
  });

  it('renderer Korte kurser (alle 4 faner + Outdoor & Familiehøjskole editor + Officiel PDF + 3 QR-profiler)', async () => {
    const root = createTestContainer();
    const yrDoc = store.getShortCourseYear();
    expect(yrDoc.courses.length).toBeGreaterThanOrEqual(2);

    for (const tab of ['courses', 'framework', 'compliance']) {
      ui.selectShortCourseSubTab(tab, null);
      ui.renderShortCoursesView(root, store);
      expect(root.innerHTML.length).toBeGreaterThan(250);
      expect(root.innerHTML).not.toContain('Udskriv samlet PDF');
    }

    const extraFrame = await store.saveShortCourseWeekNamedFrame(yrDoc.id, '2027-U27', {
      name: 'Fælles aftenforedrag',
      icon: '🎤',
      defaultForAll: false,
      week: 27,
      schedule: [
        {
          id: 'xf-1',
          day: 'd_2027-07-05',
          start: '19:30',
          end: '21:00',
          title: 'Fælles sommerforedrag',
          type: 'undervisning',
          ubakPct: 100,
          content: 'Fælles foredrag på tværs af hold.'
        }
      ]
    });
    expect(extraFrame?.id).toBeTruthy();
    await store.toggleShortCourseSharedFrame(yrDoc.courses[0].id, '2027-U27', extraFrame.id, true);
    const extMusic = await store.addShortCourseExternalTeacher(yrDoc.id, {
      name: 'Mads Musik',
      initials: 'MMU',
      season: 'Sommerkurser 2027',
      note: 'Musik'
    });
    expect(extMusic?.id).toMatch(/^ext:/);
    const tShare = await store.saveShortCourseTeacherWeekShare(yrDoc.id, '2027-U27', extMusic.id, {
      enabled: true
    });
    expect(tShare?.shareId).toMatch(/^sh_/);
    const portalRoot = createTestContainer();
    await ui.mountStudentPortalRoute(portalRoot, store, tShare.shareId);
    expect(portalRoot.innerHTML).toContain('Mads Musik');
    ui.unmountStudentPortalRoute();
    await store.saveShortCourseYearFrameworkDocs(
      yrDoc.id,
      { teachingLanguage: '<p>Dansk på alle skoleårets korte kurser.</p>' },
      {},
      false
    );
    // Opret nyt kort kursus direkte i Årsplanen -> dukker automatisk op i Korte kurser!
    const apCreated = await store.addAnnualPlanCourse('2026/2027', null, {
      courseType: 'short',
      title: 'Vinterhøjskole fra Årsplan',
      startDate: '2027-02-06',
      endDate: '2027-02-12'
    });
    expect(store.getShortCourseYear('2026/2027').courses.some((c) => c.annualCourseId === apCreated.id)).toBe(
      true
    );

    const famCourse = yrDoc.courses.find((c) => c.isFamilyCourse) || yrDoc.courses[0];
    ui.selectShortCourseSubTab('courses', famCourse.id);
    ui.renderShortCoursesView(root, store);
    expect(root.innerHTML).toContain('Krydsskema');

    clearCapturedPrintWindows();
    ui.openShortCourseOfficialPrint({
      yearDoc: yrDoc,
      courses: [famCourse],
      teachersList: store.state.teachers
    });
    expect(getCapturedPrintWindows().length).toBe(1);
    expect(getCapturedPrintWindows()[0].html).toContain('Ministerie-tjekliste');

    await ui.openShortCourseShareModal(store, famCourse.id, 'ministry');
    const modalHost = document.getElementById('vih-student-share-modal-host');
    expect(modalHost?.innerHTML).toContain('QR-koder');
    ui.selectShortCourseSubTab('courses', null);
  });

  it('renderer Lærere, Admin (Backup/Papirkurv & Indstillinger), Smart Skema-import modal og login-fri Elev-portal', async () => {
    const root = createTestContainer();

    ui.renderTeachers(root, store);
    expect(root.innerHTML).toContain('teachers-search-inp');
    const searchEl = root.querySelector('#teachers-search-inp');
    expect(searchEl).toBeTruthy();
    searchEl.value = 'Mette';
    searchEl.dispatchEvent(new Event('input'));
    expect(root.querySelector('#teachers-main-tbody')?.innerHTML).toContain('Mette');
    searchEl.value = '';
    searchEl.dispatchEvent(new Event('input'));

    ui.renderVersions(root, store);
    expect(root.innerHTML).toContain('Papirkurv');
    expect(root.innerHTML).toContain('Korte kurser');
    expect(root.innerHTML).toContain('2026/2027');

    // Ikke-admin lærer kan hverken åbne versions-admin eller lukke planer
    const adminEmail = store.currentUser.id;
    const regularTeacher = store.state.teachers.find((t) => t.role === 'teacher' && !t.archived);
    if (regularTeacher) {
      store.setDemoUser(regularTeacher.id);
      await store.setSemesterClosed(store.currentSemesterId, true);
      expect(store.isSemesterClosed(store.currentSemesterId)).toBe(false);
      const nonAdminRoot = createTestContainer();
      ui.renderVersions(nonAdminRoot, store);
      expect(nonAdminRoot.innerHTML).toContain('Kun for Redaktør');
      store.setDemoUser(adminEmail);
    }
    const scYearId = store.currentShortYearId;

    // Lås snapshot, eksportér, slet & gendan kortkursus-skoleår
    const scSnap = await store.createApprovedShortCourseSnapshot(scYearId, 'v1.0 Sommer', 'Godkendt', {
      readyCount: 2,
      totalCourses: 2
    });
    expect(scSnap?.id).toMatch(/^scsnap-/);
    const scBlob = await store.getApprovedShortCourseSnapshotBlob(scYearId, scSnap.id);
    expect(scBlob?.frozenData?.yearId).toBe(scYearId);
    const exportedScJson = await store.exportSingleShortCourseYearJson('2027/2028');
    expect(exportedScJson).toContain('vih-single-short-course-year');
    await store.deleteShortCourseYear('2027/2028');
    expect(store.getShortCourseYearIdsSorted()).not.toContain('2027/2028');
    const backups = await store.listDeletedSemesterBackups();
    const scBackup = backups.find((b) => b.shortYearId === '2027/2028');
    expect(scBackup).toBeTruthy();
    await store.restoreDeletedSemesterBackup(scBackup.id);
    expect(store.getShortCourseYearIdsSorted()).toContain('2027/2028');
    await store.setCurrentShortYear('2026/2027');

    ui.renderSettingsView(root, store);
    expect(root.innerHTML).toContain('Sangbog');

    // Smart Skema-tekst & AI-import modal
    const modalEl = document.createElement('div');
    modalEl.innerHTML = ui.renderScheduleImportModalHtml({
      title: 'Testskema',
      daysList: [{ key: 'man', label: 'Mandag' }],
      canImportAsProposal: true,
      supportsMultiTrack: true
    });
    document.body.appendChild(modalEl);
    ui.bindScheduleImportModalLogic(modalEl, {
      title: 'Testskema',
      daysList: [{ key: 'man', label: 'Mandag' }],
      teachersList: store.state.teachers,
      supportsMultiTrack: true,
      onClose: () => {},
      onCommitSingleSchedule: async () => {}
    });
    const ta = modalEl.querySelector('#sim-input-ta');
    expect(ta).toBeTruthy();
    ta.value = 'Mandag\n08:30-10:00 Morgensamling | 100% | Testbeskrivelse';
    ta.dispatchEvent(new Event('input'));
    expect(modalEl.querySelector('#sim-live-preview')?.innerHTML).toContain('moduler');
    modalEl.remove();

    // Login-fri Elev-portal (#/elev/<shareId>)
    const sampleSw = store.getSemester().specialWeeks[0];
    const swShareCfg = await store.saveSpecialWeekStudentShareConfig(sampleSw.id, { enabled: true });
    expect(swShareCfg?.shareId).toMatch(/^sh_/);

    await ui.mountStudentPortalRoute(root, store, swShareCfg.shareId);
    expect(root.innerHTML.length).toBeGreaterThan(150);
    ui.unmountStudentPortalRoute();
  });
});
