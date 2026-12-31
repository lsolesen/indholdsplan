import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderCalendarQuickModalHtml } from '../src/ui/master-calendar-modal.js';
import { filterEligiblePlanModules, renderModulePlanFilterPillsHtml } from '../src/ui/module-plan-filter.js';
import { computePresentationFitMetrics } from '../src/ui/schedule-overlays.js';
import { mountVisualScheduleEditor } from '../src/ui/visual-schedule.js';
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
      courseTeachersMod,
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
      import('../src/ui/course-teachers.js'),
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
      ...courseTeachersMod,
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

  it('renderer Kalender i alle 3 underfaner (Kalender, Afdelinger på tværs & SLKS Årsplan), Redaktion + 1-sides print', () => {
    const root = createTestContainer();

    for (const sub of ['matrix', 'sheets', 'aarsplan']) {
      ui.setMasterCalendarSubView(sub);
      ui.renderMasterCalendarView(root, store);
      expect(root.innerHTML.length).toBeGreaterThan(300);
    }
    ui.setMasterCalendarSubView('matrix');
    ui.renderMasterCalendarView(root, store);
    /** @type {HTMLElement | null} */ (root.querySelector('#btn-mcal-editorial'))?.click();
    expect(root.innerHTML).toContain('Viggo-huskeliste');
    /** @type {HTMLElement | null} */ (root.querySelector('#btn-mcal-editorial'))?.click();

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

  it('renderer Oversigt over forløb (overview-flow.js) på både Normaluge, Specialuge (La Santa), Halvår, Fridage & Grundskemaer (inkl. sikker Skema-JSON import)', async () => {
    const root = createTestContainer();

    ui.selectOverviewWeekInView(2);
    ui.renderOverviewFlow(root, store, () => {});
    expect(root.innerHTML).toContain('Oversigt over forløb');
    expect(root.querySelector('#btn-ov-goto-compliance')).toBeNull();
    expect(root.querySelector('#inp-import-schedule')).toBeNull();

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

    for (const sub of ['halfyear', 'daytypes']) {
      ui.setOverviewSubTab(sub);
      ui.renderOverviewFlow(root, store, () => {});
      expect(root.innerHTML.length).toBeGreaterThan(200);
      expect(root.querySelector('#inp-import-schedule')).toBeNull();
    }

    ui.setOverviewSubTab('templates');
    ui.renderOverviewFlow(root, store, () => {});
    expect(root.querySelector('#inp-import-schedule')).not.toBeNull();

    // Verificér at Skema-JSON-import opretter et NYT grundskema uden at overskrive baseSchedule, eksisterende skemaer eller uger
    const sem = store.getSemester();
    const beforeBaseJson = JSON.stringify(sem.baseSchedule);
    const beforeFirstTplJson = JSON.stringify(store.ensureScheduleTemplates(sem)[0]);
    const wk2 = sem.weeks.find((w) => w.week === 2);
    const beforeWk2Title = wk2.title;
    const beforeWk2Notes = wk2.notes;
    const beforeTplCount = sem.scheduleTemplates.length;

    const importRes = await store.importFromScheduleAppJson(
      {
        name: 'Grundskema Standard',
        schedule: [
          { day: 'Mandag', title: 'Idræt 1', start: '08:45', end: '10:15' },
          { day: 'tir', title: 'Frokost', start: '12:00', end: '12:45' }
        ],
        weeks: [{ week: 2, title: 'MÅ ALDRIG OVERSKRIVE', notes: 'MÅ IKKE RØRE NOTER' }]
      },
      { fileName: 'gammelt-skema-p2.json' }
    );

    expect(importRes.ok).toBe(true);
    expect(sem.scheduleTemplates.length).toBe(beforeTplCount + 1);
    expect(importRes.createdTemplates[0].name).toBe('Grundskema Standard (Importeret)');
    expect(importRes.createdTemplates[0].schedule.length).toBe(2);
    expect(importRes.createdTemplates[0].schedule[0].day).toBe('man');
    expect(importRes.createdTemplates[0].schedule[0].ubakPct).toBe(20);
    expect(JSON.stringify(sem.baseSchedule)).toBe(beforeBaseJson);
    expect(JSON.stringify(sem.scheduleTemplates[0])).toBe(beforeFirstTplJson);
    expect(wk2.title).toBe(beforeWk2Title);
    expect(wk2.notes).toBe(beforeWk2Notes);

    // Slet det ekstra importerede grundskema, verificér Papirkurv-gendannelse, og ryd op
    const trash = await store.deleteScheduleTemplate(importRes.activeTemplateId);
    expect(trash).toBeTruthy();
    expect(sem.scheduleTemplates.length).toBe(beforeTplCount);
    await store.restoreTrashItem(trash.id);
    expect(sem.scheduleTemplates.length).toBe(beforeTplCount + 1);
    const cleanupTrash = await store.deleteScheduleTemplate(importRes.activeTemplateId);
    sem.trashBin = (sem.trashBin || []).filter((t) => t.id !== cleanupTrash?.id);

    ui.setOverviewSubTab('weeks');
    await new Promise((r) => setTimeout(r, 20));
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
    expect(root.innerHTML).toContain('teacher-edit-modal');
    expect(root.innerHTML).not.toContain('Tilknyttede fag i');
    const searchEl = root.querySelector('#teachers-search-inp');
    expect(searchEl).toBeTruthy();
    searchEl.value = 'Mette';
    searchEl.dispatchEvent(new Event('input'));
    expect(root.querySelector('#teachers-main-tbody')?.innerHTML).toContain('Mette');
    searchEl.value = '';
    searchEl.dispatchEvent(new Event('input'));

    ui.renderCourseTeachers(root, store);
    expect(root.innerHTML).toContain('course-teachers-tbody');
    const sampleAssignedId = store.getSemester().offerings.find((o) => o.teachers?.length)?.teachers[0];
    if (sampleAssignedId) {
      const origGlobalEmp = store.state.teachers.find((t) => t.id === sampleAssignedId)?.employment;
      await store.setSemesterTeacherEmploymentOverride(sampleAssignedId, 'timelaerer');
      ui.renderCourseTeachers(root, store);
      expect(root.innerHTML).toContain('is-overridden');
      expect(store.state.teachers.find((t) => t.id === sampleAssignedId)?.employment).toBe(origGlobalEmp);
      await store.setSemesterTeacherEmploymentOverride(sampleAssignedId, '');
    }

    ui.renderVersions(root, store);
    expect(root.innerHTML).toContain('Papirkurv');
    expect(root.innerHTML).toContain('Korte kurser');
    expect(root.innerHTML).toContain('2026/2027');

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

    const sampleSw = store.getSemester().specialWeeks[0];
    const swShareCfg = await store.saveSpecialWeekStudentShareConfig(sampleSw.id, { enabled: true });
    expect(swShareCfg?.shareId).toMatch(/^sh_/);

    await ui.mountStudentPortalRoute(root, store, swShareCfg.shareId);
    expect(root.innerHTML.length).toBeGreaterThan(150);
    ui.unmountStudentPortalRoute();
  });

  it('håndterer hele skemaredigeringen stabilt: træk-og-slip, flytning uden dublering, oprettelse/gem uden titelarv, fuld bredde, resize og sletning', async () => {
    const host = createTestContainer();
    const customDays = [
      { key: '2027-01-06', label: 'Onsdag', isoDate: '2027-01-06', weekdayKey: 'ons' },
      { key: '2027-01-07', label: 'Torsdag', isoDate: '2027-01-07', weekdayKey: 'tor' },
      { key: '2027-01-08', label: 'Fredag', isoDate: '2027-01-08', weekdayKey: 'fre' }
    ];
    /** @type {Array<any>} */
    let savedSchedule = [];

    mountVisualScheduleEditor(host, {
      schedule: savedSchedule,
      mode: 'special',
      dayCount: 3,
      customDays,
      title: 'Introuge (Ankomst 6/1)',
      semesterTitle: 'Forår 2027',
      onChange: (next) => {
        savedSchedule = next.map((b) => ({ ...b }));
      }
    });

    const makeDt = () => ({
      effectAllowed: '',
      dropEffect: '',
      setData() {},
      getData() {
        return '';
      },
      setDragImage() {}
    });

    const chips = [...host.querySelectorAll('.palette-chip')];
    expect(chips.length).toBeGreaterThanOrEqual(2);
    const firstChip = /** @type {HTMLElement} */ (chips[0]);
    const secondChip = /** @type {HTMLElement} */ (chips[1]);
    const wedCol = /** @type {HTMLElement} */ (host.querySelector('.vsched-drop-col[data-day="2027-01-06"]'));
    const thuCol = /** @type {HTMLElement} */ (host.querySelector('.vsched-drop-col[data-day="2027-01-07"]'));

    firstChip.dispatchEvent(
      Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), {
        clientY: 10,
        dataTransfer: makeDt()
      })
    );
    wedCol.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        clientY: 86,
        dataTransfer: makeDt()
      })
    );

    secondChip.dispatchEvent(
      Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), {
        clientY: 10,
        dataTransfer: makeDt()
      })
    );
    thuCol.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        clientY: 162,
        dataTransfer: makeDt()
      })
    );

    expect(savedSchedule).toHaveLength(2);
    expect(savedSchedule[0].id).not.toBe(savedSchedule[1].id);
    expect(savedSchedule[0].id).not.toContain('$Date');

    // Flyt brik nr. 2 fra Torsdag til Fredag -> må ikke dublere sig selv
    const secondId = savedSchedule[1].id;
    const secondDomBlk = /** @type {HTMLElement} */ (
      host.querySelector(`.vsched-block[data-bid="${secondId}"]`)
    );
    secondDomBlk.dispatchEvent(
      Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), {
        clientY: 0,
        dataTransfer: makeDt()
      })
    );
    const freshFriCol = /** @type {HTMLElement} */ (
      host.querySelector('.vsched-drop-col[data-day="2027-01-08"]')
    );
    freshFriCol.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        clientY: 266,
        dataTransfer: makeDt()
      })
    );

    expect(savedSchedule).toHaveLength(2);
    expect(savedSchedule.find((b) => b.id === secondId)?.day).toBe('2027-01-08');
    expect(savedSchedule.filter((b) => b.day === '2027-01-07')).toHaveLength(0);

    await new Promise((r) => setTimeout(r, 240));

    // Klik på tomt felt på Onsdag -> omdøb -> klik Gem
    const wedColForClick1 = /** @type {HTMLElement} */ (
      host.querySelector('.vsched-drop-col[data-day="2027-01-06"]')
    );
    wedColForClick1.dispatchEvent(
      Object.assign(new Event('click', { bubbles: true, cancelable: true }), { clientY: 361 })
    );

    const modal = host.querySelector('#vsched-modal');
    expect(modal?.classList.contains('hidden')).toBe(false);
    let titleInp = /** @type {HTMLInputElement} */ (host.querySelector('#vm-form input[name="title"]'));
    expect(titleInp.value).toBe('Ny aktivitet');
    titleInp.value = 'Aftensmad & hygge';
    const form1 = /** @type {HTMLFormElement} */ (host.querySelector('#vm-form'));
    form1.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();

    expect(savedSchedule).toHaveLength(3);
    const savedDinner = savedSchedule.find((b) => b.title === 'Aftensmad & hygge');
    expect(savedDinner).toBeTruthy();
    const dinnerDom = /** @type {HTMLElement} */ (
      host.querySelector(`.vsched-block[data-bid="${savedDinner.id}"]`)
    );
    expect(dinnerDom.getAttribute('style')).toContain('left:1px;right:1px;');
    expect(dinnerDom.classList.contains('is-side-by-side')).toBe(false);

    // Klik på nyt tomt felt på Torsdag -> må ikke arve titlen fra forrige brik
    const thuColForClick2 = /** @type {HTMLElement} */ (
      host.querySelector('.vsched-drop-col[data-day="2027-01-07"]')
    );
    thuColForClick2.dispatchEvent(
      Object.assign(new Event('click', { bubbles: true, cancelable: true }), { clientY: 114 })
    );
    titleInp = /** @type {HTMLInputElement} */ (host.querySelector('#vm-form input[name="title"]'));
    expect(titleInp.value).toBe('Ny aktivitet');
    titleInp.value = 'Morgensamling Torsdag';
    const form2 = /** @type {HTMLFormElement} */ (host.querySelector('#vm-form'));
    form2.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();

    expect(savedSchedule).toHaveLength(4);

    // Slet én enkelt brik -> kun den valgte brik fjernes
    const blockToDelete = /** @type {HTMLElement} */ (
      host.querySelector(`.vsched-block[data-bid="${secondId}"]`)
    );
    blockToDelete.click();
    /** @type {HTMLElement} */ (host.querySelector('#vm-delete')).click();

    expect(savedSchedule).toHaveLength(3);
    expect(savedSchedule.find((b) => b.id === secondId)).toBeUndefined();

    // Resize af modullængde (.vb-resize)
    const firstId = savedSchedule[0].id;
    const origEnd = savedSchedule[0].end;
    const resizeHandle = /** @type {HTMLElement} */ (host.querySelector(`.vb-resize[data-bid="${firstId}"]`));
    resizeHandle.dispatchEvent(
      Object.assign(new Event('mousedown', { bubbles: true, cancelable: true }), { clientY: 100 })
    );
    window.dispatchEvent(
      Object.assign(new Event('mouseup', { bubbles: true, cancelable: true }), { clientY: 138 })
    );
    expect(savedSchedule.find((b) => b.id === firstId)?.end).not.toBe(origEnd);
  });

  it('starter Samspil med indholdsplan lukket i kalendermodalen, skjuler link/Viggo-ikoner på 6-mdr. kalenderen og viser flere punkter på samme dato', async () => {
    await store.updateMasterCalendarVihDetail({
      startIso: '2027-02-05',
      endIso: '2027-02-07',
      title: 'Restitutionsweekend',
      category: 'weekend',
      status: 'confirmed'
    });
    await store.updateMasterCalendarVihDetail({
      startIso: '2027-02-05',
      endIso: '2027-02-05',
      appendNew: true,
      title: 'PF-møde',
      category: 'personale',
      audience: 'staff',
      status: 'confirmed'
    });

    const root = createTestContainer();
    ui.setMasterCalendarSubView('matrix');
    ui.renderMasterCalendarView(root, store);

    expect(root.querySelector('.mm-plan-badge')).toBeNull();
    expect(root.querySelector('.mm-vdot')).toBeNull();
    const feb5Row = root.querySelector('[data-matrix-iso="2027-02-05"]');
    expect(feb5Row?.textContent).toContain('Restitutionsweekend');
    expect(feb5Row?.textContent).toContain('PF-møde');

    const modalHtml = renderCalendarQuickModalHtml({
      startIso: '2027-03-01',
      endIso: '2027-03-01',
      track: 'vih',
      cal: store.getMasterCalendar(),
      holidayMap: new Map(),
      store
    });
    const tmp = createTestContainer();
    tmp.innerHTML = modalHtml;
    const pushDetails = tmp.querySelector('details.mcal-push-details');
    expect(pushDetails).toBeTruthy();
    expect(pushDetails?.hasAttribute('open')).toBe(false);
  });

  it('efterlader ikke hængende drop-ghosts ved træk hen over dagene og tilpasser fuldskærm til skærmhøjde inkl. topbar og browser', () => {
    const stylesDirUrl = new URL('../src/styles/', import.meta.url);
    const cssText = [
      fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'),
      ...fs
        .readdirSync(stylesDirUrl)
        .filter((f) => f.endsWith('.css'))
        .map((f) => fs.readFileSync(new URL(f, stylesDirUrl), 'utf8'))
    ].join('\n');
    expect(cssText).toContain('@layer tokens, base, views, states;');
    expect(cssText).toContain('--color-brand-600');
    const domainTsCfg = JSON.parse(
      fs.readFileSync(new URL('../jsconfig.domain.json', import.meta.url), 'utf8')
    );
    expect(domainTsCfg.compilerOptions?.strictNullChecks).toBe(true);
    expect(cssText).toContain('.vsched-drop-col .drop-ghost.hidden');
    expect(cssText.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('!important');

    const fit = computePresentationFitMetrics({
      spanH: 15,
      viewportHeight: 720,
      topbarHeight: 68,
      gridHeadHeight: 54,
      verticalChromePx: 22
    });
    expect(fit.availBodyH).toBe(576);
    expect(fit.totalHeight).toBeLessThanOrEqual(fit.availBodyH);

    const host = createTestContainer();
    const customDays = [
      { key: '2027-01-06', label: 'Onsdag', isoDate: '2027-01-06', weekdayKey: 'ons' },
      { key: '2027-01-07', label: 'Torsdag', isoDate: '2027-01-07', weekdayKey: 'tor' },
      { key: '2027-01-08', label: 'Fredag', isoDate: '2027-01-08', weekdayKey: 'fre' }
    ];
    mountVisualScheduleEditor(host, {
      schedule: [
        { id: 'b1', day: '2027-01-06', start: '07:15', end: '08:00', title: 'Morgenmad', type: 'pause' },
        { id: 'b2', day: '2027-01-06', start: '19:30', end: '21:30', title: 'Højskoleaften', type: 'samvaer' }
      ],
      mode: 'special',
      dayCount: 3,
      customDays,
      title: 'Testskema'
    });

    const makeDt = () => ({
      effectAllowed: '',
      dropEffect: '',
      setData() {},
      getData() {
        return '';
      },
      setDragImage() {}
    });

    const countVisibleGhosts = () =>
      [...host.querySelectorAll('.drop-ghost')].filter((g) => !g.classList.contains('hidden')).length;

    const chip = /** @type {HTMLElement} */ (host.querySelector('.palette-chip'));
    const wedCol = /** @type {HTMLElement} */ (host.querySelector('.vsched-drop-col[data-day="2027-01-06"]'));
    const thuCol = /** @type {HTMLElement} */ (host.querySelector('.vsched-drop-col[data-day="2027-01-07"]'));
    const friCol = /** @type {HTMLElement} */ (host.querySelector('.vsched-drop-col[data-day="2027-01-08"]'));

    chip.dispatchEvent(
      Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), {
        clientY: 10,
        dataTransfer: makeDt()
      })
    );
    wedCol.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true, cancelable: true }), {
        clientY: 120,
        dataTransfer: makeDt()
      })
    );
    expect(countVisibleGhosts()).toBe(1);

    thuCol.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true, cancelable: true }), {
        clientY: 140,
        dataTransfer: makeDt()
      })
    );
    expect(countVisibleGhosts()).toBe(1);
    expect(wedCol.querySelector('.drop-ghost')?.classList.contains('hidden')).toBe(true);
    expect(wedCol.querySelector('.drop-ghost')?.innerHTML).toBe('');

    friCol.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true, cancelable: true }), {
        clientY: 160,
        dataTransfer: makeDt()
      })
    );
    expect(countVisibleGhosts()).toBe(1);
    expect(thuCol.querySelector('.drop-ghost')?.classList.contains('hidden')).toBe(true);

    friCol.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        clientY: 160,
        dataTransfer: makeDt()
      })
    );
    expect(countVisibleGhosts()).toBe(0);

    let fsRequested = 0;
    if (!document.documentElement) {
      // @ts-expect-error
      document.documentElement = document.createElement('html');
    }
    const origReqFs = document.documentElement.requestFullscreen;
    document.documentElement.requestFullscreen = () => {
      fsRequested += 1;
      return Promise.resolve();
    };
    const prevInnerH = window.innerHeight;
    window.innerHeight = 740;

    /** @type {HTMLElement} */ (host.querySelector('#btn-vsched-present')).click();
    expect(fsRequested).toBe(1);
    const presBody = host.querySelector('.vpresent-grid-body');
    expect(presBody).toBeTruthy();
    const renderedTotalH = Number(presBody?.getAttribute('data-fit-total-h') || 0);
    expect(renderedTotalH).toBeGreaterThan(0);
    expect(renderedTotalH).toBeLessThanOrEqual(740 - 64 - 52 - 22);

    /** @type {HTMLElement | null} */ (host.querySelector('#vp-close'))?.click();
    window.innerHeight = prevInnerH;
    document.documentElement.requestFullscreen = origReqFs;
  });

  it('fastholder scroll-position og fokus ved skift mellem Gældende og Forslag på ugeskemaet', async () => {
    const prop = await store.createScheduleProposal({
      targetKind: 'week',
      targetId: 2,
      name: 'Forslag Test',
      basis: 'current'
    });
    expect(prop?.id).toBeTruthy();

    const root = createTestContainer();
    ui.selectOverviewWeekInView(2);
    ui.renderOverviewFlow(root, store, () => {});

    window.scrollY = 460;
    let lastScrollToY = 460;
    const origScrollTo = window.scrollTo;
    window.scrollTo = (_x, y) => {
      window.scrollY = Number(y) || 0;
      lastScrollToY = window.scrollY;
    };

    // Simulér at browseren forsøger at nulstille window.scrollY under innerHTML-skift, og verificér at preserveViewportDuring genskaber 460px
    const draftTab = /** @type {HTMLElement | null} */ (
      root.querySelector(`[data-select-prop="${prop.id}"]`)
    );
    expect(draftTab).toBeTruthy();
    window.scrollY = 0;
    window.scrollY = 460;
    draftTab?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(window.scrollY).toBe(460);
    expect(lastScrollToY).toBe(460);

    const liveTab = /** @type {HTMLElement | null} */ (root.querySelector('[data-select-prop=""]'));
    expect(liveTab).toBeTruthy();
    liveTab?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(window.scrollY).toBe(460);

    window.scrollTo = origScrollTo;
    window.scrollY = 0;
    await store.deleteScheduleProposal({ targetKind: 'week', targetId: 2, proposalId: prop.id });
  });

  it('husker sammenklappet Formål ved klik på Bænken, placerer Interne arbejdsnoter åben under Lektionsplanen og skifter mellem Liste og Ugerækker', async () => {
    const root = createTestContainer();
    const sampleCourse =
      store.getSemester().offerings.find((o) => (o.lessons || []).length > 0) ||
      store.getSemester().offerings[0];
    expect(sampleCourse).toBeTruthy();

    ui.selectCourseInView(sampleCourse.id);
    ui.renderCourses(root, store, 'fag');

    // 1) Luk Formål ned -> klik på Bænken -> Formål skal FORBLIVE lukket!
    const purposeDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#course-purpose-details'));
    expect(purposeDet).toBeTruthy();
    purposeDet.open = false;
    purposeDet.dispatchEvent(new Event('toggle'));

    const benchBtn = /** @type {HTMLElement} */ (root.querySelector('.btn-toggle-sp[data-sp-tab="bench"]'));
    expect(benchBtn).toBeTruthy();
    benchBtn.click();

    const purposeAfterBench = /** @type {HTMLDetailsElement} */ (
      root.querySelector('#course-purpose-details')
    );
    expect(purposeAfterBench.open).toBe(false);

    // 2) Lektionsplan, Interne arbejdsnoter, UBAK og Praksisfortællinger har alle sammenklappelige <details>-kort, og Interne noter er åben lige efter Lektionsplanen
    const lessonsDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#course-lessons-section'));
    const notesDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#course-internal-notes-details'));
    const ubakDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#course-ubak-details'));
    const storiesDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#practice-stories-section'));
    expect(lessonsDet?.tagName).toBe('DETAILS');
    expect(notesDet?.open).toBe(true);
    expect(notesDet?.querySelector('.rte-toolbar')).toBeTruthy();
    expect(ubakDet?.tagName).toBe('DETAILS');
    expect(storiesDet?.tagName).toBe('DETAILS');

    const htmlOrder = root.innerHTML;
    expect(htmlOrder.indexOf('id="course-lessons-section"')).toBeLessThan(
      htmlOrder.indexOf('id="course-internal-notes-details"')
    );
    expect(htmlOrder.indexOf('id="course-internal-notes-details"')).toBeLessThan(
      htmlOrder.indexOf('id="course-ubak-details"')
    );

    // 3) Skift fra ☰ Liste til ▦ Ugerækker -> viser ugerække-tabellen og husker valget
    const matrixBtn = /** @type {HTMLElement} */ (root.querySelector('[data-les-layout="week_matrix"]'));
    expect(matrixBtn).toBeTruthy();
    matrixBtn.click();
    expect(root.querySelector('.les-wmatrix-table')).toBeTruthy();

    // Skift tilbage til ☰ Liste efter testen
    /** @type {HTMLElement} */ (root.querySelector('[data-les-layout="list"]')).click();
    ui.selectCourseInView(null, null);
  });
});
