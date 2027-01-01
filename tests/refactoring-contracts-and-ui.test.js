import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildNewOfferingPayloadFromTemplate,
  parseLegacyCourseTemplateJson
} from '../src/domain/course-template-import.js';
import { isOfferingInFagcafeGroups, normalizeFagcafeShareConfig } from '../src/domain/fagcafe-engine.js';
import { evaluateMandatoryWebsiteLinks, sanitizePublicWebsiteUrl } from '../src/domain/website-compliance.js';
import { renderCourseLessonsToolbarAndUbakHtml } from '../src/ui/course-lessons-toolbar.js';
import {
  renderCoursePageHeadAndMetaHtml,
  renderCourseWebsiteSectionHtml
} from '../src/ui/course-meta-and-todos.js';
import { renderDocWebsiteLinkBarHtml } from '../src/ui/doc-website-link-bar.js';
import { renderPulseEditorTabHtml } from '../src/ui/pulse-status-panels.js';
import { installDomTestHarness } from './helpers/dom-harness.js';

const MAX_MODULE_LINES = 625;
const LEGACY_FILE_CEILINGS = {
  'src/data/store-calendar-annual.js': 1089,
  'src/data/store-firestore.js': 930,
  'src/data/store-short-courses.js': 1466,
  'src/data/store-weeks-and-templates.js': 652,
  'src/data/store.js': 878,
  'src/data/sync-engine.js': 1187,
  'src/domain/calendar-engine.js': 2171,
  'src/domain/pulse-status-engine.js': 820,
  'src/domain/schedule-text-io.js': 978,
  'src/domain/semester-importer.js': 987,
  'src/domain/short-courses-engine.js': 1353,
  'src/domain/student-share.js': 892,
  'src/domain/ubak-engine.js': 649,
  'src/main.js': 1142,
  'src/ui/aarsplan-view.js': 1249,
  'src/ui/checklist-view.js': 747,
  'src/ui/course-lessons-cards.js': 669,
  'src/ui/course-overview.js': 642,
  'src/ui/course-sidepanel-dnd.js': 1084,
  'src/ui/dashboard.js': 688,
  'src/ui/fagcafe-view.js': 982,
  'src/ui/lesson-table-io.js': 961,
  'src/ui/master-calendar-modal.js': 881,
  'src/ui/master-calendar.js': 1343,
  'src/ui/overview-week-schedule-host.js': 1265,
  'src/ui/pulse-status-panels.js': 791,
  'src/ui/pulse-view.js': 1165,
  'src/ui/schedule-overlays.js': 726,
  'src/ui/share-modal.js': 974,
  'src/ui/short-course-detail.js': 1573,
  'src/ui/short-course-teacher-schedule.js': 762,
  'src/ui/short-courses-view.js': 957,
  'src/ui/special-week-modules-plan.js': 809,
  'src/ui/special-weeks.js': 1784,
  'src/ui/student-portal.js': 1278,
  'src/ui/versions.js': 970,
  'src/ui/visual-schedule-block-modal.js': 1128,
  'src/ui/visual-schedule-events.js': 767,
  'src/ui/visual-schedule.js': 1065
};

function listSrcJsFiles(dir = 'src', acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) listSrcJsFiles(full, acc);
    else if (ent.isFile() && full.endsWith('.js')) acc.push(full.replace(/\\/g, '/'));
  }
  return acc;
}

describe('Refactoring Safety Net: Arkitektur-ratchet, XSS, Kloning & UI-kontrakter', () => {
  beforeAll(() => {
    installDomTestHarness();
  });

  it('håndhæver 3-lags arkitektur (domain uden DOM/Firebase, ui uden direkte firebase-imports) og filstørrelses-ratchet', () => {
    const files = listSrcJsFiles('src');
    const oversized = [];
    const boundaryViolations = [];

    for (const rel of files) {
      if (rel.startsWith('src/data/seed-') || rel === 'src/data/hsb-songs.js') continue;
      const src = fs.readFileSync(rel, 'utf8');
      const lineCount = src.split(/\r?\n/).length;
      const allowed = LEGACY_FILE_CEILINGS[rel] ?? MAX_MODULE_LINES;
      if (lineCount > allowed) {
        oversized.push(`${rel} (${lineCount} linjer > tilladt ${allowed})`);
      }

      if (rel.startsWith('src/domain/')) {
        if (/\b(document|window|localStorage|sessionStorage|indexedDB)\b/.test(src)) {
          boundaryViolations.push(`${rel}: bruger browser-globals i src/domain/`);
        }
        if (/from\s+['"]firebase\//.test(src)) {
          boundaryViolations.push(`${rel}: importerer firebase i src/domain/`);
        }
      }
      if (rel.startsWith('src/ui/') && /from\s+['"]firebase\//.test(src)) {
        boundaryViolations.push(`${rel}: direkte firebase-import i src/ui/`);
      }
    }

    expect(boundaryViolations).toEqual([]);
    expect(oversized).toEqual([]);
  });

  it('afviser farlige URL-protokoller og escaper HTML i alle nye hjemmeside-komponenter (XSS-kontrakt)', () => {
    const maliciousUrl = 'javascript:alert(document.cookie)';
    const maliciousNote = '<img src=x onerror="alert(1)">Ret pris';

    expect(sanitizePublicWebsiteUrl(maliciousUrl)).toBe('');
    expect(sanitizePublicWebsiteUrl('data:text/html,<script>alert(1)</script>')).toBe('');

    const offering = {
      id: 'off-1',
      title: 'Fitness 360',
      group: 'idraet_b1',
      periodId: 'P1',
      plannedHours: 22,
      ubakPct: 25,
      language: 'Dansk',
      updatedAt: '2027-01-01T10:00:00Z',
      updatedBy: 'lo@vih.dk',
      updatedByName: 'Lars Olesen',
      updatedByInitials: 'LO',
      teachers: [],
      revisions: [],
      websiteUrl: maliciousUrl,
      websiteStatus: 'needs_update',
      websiteNote: maliciousNote
    };

    const host = document.createElement('div');
    host.innerHTML =
      renderCoursePageHeadAndMetaHtml({
        sem: { id: 'F2027', periods: [{ id: 'P1', name: 'Periode 1', startWeek: 2, endWeek: 8 }] },
        store: { currentUser: { id: 'lo@vih.dk' }, state: { teachers: [] } },
        offering,
        groupFilterKey: 'all',
        isAdmin: true,
        needsSemesterReview: false,
        grp: { id: 'idraet_b1', label: 'Idræt 1', color: '#2563eb', minUbak: 20 },
        periodObj: { id: 'P1', name: 'Periode 1', startWeek: 2, endWeek: 8 },
        effUbak: 25,
        underMin: false,
        tMap: new Map(),
        metaIncomplete: false,
        isCompactMobile: false,
        showSongs: false
      }) +
      renderCourseWebsiteSectionHtml({ store: { currentUser: { id: 'lo@vih.dk' } }, offering }) +
      renderDocWebsiteLinkBarHtml({
        urlKey: 'schoolValuesWebsiteUrl',
        checkedAtKey: 'schoolValuesWebsiteCheckedAt',
        checkedByKey: 'schoolValuesWebsiteCheckedBy',
        label: 'Link til Værdigrundlag',
        url: maliciousUrl,
        checkedAt: '',
        checkedBy: '',
        editable: true
      });

    // Ingen <a> må pege på javascript: eller data:, og ingen rå <img> må eksistere fra noten
    host.querySelectorAll('a').forEach((a) => {
      expect(a.getAttribute('href') || '').not.toMatch(/^(javascript|data):/i);
    });
    expect(host.querySelectorAll('img').length).toBe(0);
    // Layout-invariant: .page-head og #meta-details skal være søskende på øverste niveau (ikke nestet pga. manglende </div>)
    expect(host.querySelector('.page-head #meta-details')).toBeNull();
    expect(host.querySelector('#meta-details')).not.toBeNull();
  });

  it('bevarer websiteUrl ved fag-skabelon/kloning, men nulstiller tjek-status til nyt semester', () => {
    const prevOffering = {
      id: 'old-1',
      title: 'Outdoor',
      group: 'inspiration',
      periodId: 'P1',
      language: 'Dansk / Engelsk',
      plannedHours: 20,
      ubakPct: 30,
      websiteUrl: 'https://vih.dk/fag/outdoor',
      websiteStatus: 'ok',
      websiteNote: 'Gammel note',
      websiteCheckedAt: '2026-09-01T10:00:00Z',
      websiteCheckedBy: 'LO',
      lessons: []
    };

    const parsed = parseLegacyCourseTemplateJson(JSON.stringify(prevOffering));
    expect(parsed.error).toBe('');
    const tpl = parsed.items[0];
    const cloned = buildNewOfferingPayloadFromTemplate({
      title: tpl.title,
      group: 'inspiration',
      periodId: 'P1',
      language: tpl.language,
      teachers: [],
      template: tpl,
      includeProse: true,
      includeLessons: false
    });

    expect(cloned.websiteUrl).toBe('https://vih.dk/fag/outdoor');
    expect(cloned.websiteStatus).toBeUndefined();
    expect(cloned.websiteCheckedAt).toBeUndefined();
    expect(cloned.websiteCheckedBy).toBeUndefined();
    expect(cloned.websiteNote).toBeUndefined();
  });

  it('viser kun kompakte initialer på lektionsplanens ændringslinje med fuldt navn i title-tooltip', () => {
    const tMap = new Map([['lo@vih.dk', { id: 'lo@vih.dk', name: 'Lars Olesen', initials: 'LO' }]]);
    const html = renderCourseLessonsToolbarAndUbakHtml({
      offering: {
        lessonsUpdatedAt: '2027-01-01T10:00:00Z',
        lessonsUpdatedBy: 'lo@vih.dk',
        lessonsUpdatedByName: 'Lars Olesen',
        lessonsUpdatedByInitials: 'LO',
        revisions: [
          {
            timestamp: '2027-01-01T10:05:00Z',
            user: 'lo@vih.dk',
            userName: 'Lars Olesen',
            userInitials: 'LO'
          }
        ]
      },
      tMap,
      filledSlotCount: 4,
      nonCancelledLessons: new Array(10),
      weekSet: new Set([2, 3, 4]),
      cancelledLessonsCount: 0,
      focusLessonInfo: null,
      isReadMode: false,
      activeLessons: [],
      activeLookupFilter: 'all',
      todayIso: '2027-01-01',
      activeSideTab: null,
      benchedLessons: [],
      refLessons: [],
      openTargetChk: false,
      filterState: {},
      lessonLayout: 'list',
      weightedUbak: { totalHours: 15, ubakHours: 4, weightedPct: 26.7, filledHours: 6, filledPct: 25 },
      grp: { id: 'inspiration', label: 'Inspirationsfag', minUbak: 30, color: '#10b981' }
    });

    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    const who = wrap.querySelector('#les-audit-who');
    expect(who?.textContent?.trim()).toBe('LO');
    expect(who?.getAttribute('title')).toContain('Lars Olesen');
    const backupBtn = wrap.querySelector('.btn-open-history');
    expect(backupBtn?.textContent).toContain('af LO');
    expect(backupBtn?.textContent).not.toContain('Lars Olesen');
  });

  it('sorterer "needs_update"-fag øverst i Redaktørens hjemmeside-tjek og udelader allerede godkendte fag', () => {
    const sem = {
      id: 'F2027',
      offerings: [
        {
          id: 'o-ok',
          title: 'Allerede Tjekket',
          group: 'inspiration',
          periodId: 'P1',
          websiteUrl: 'https://vih.dk/fag/ok',
          websiteStatus: 'ok'
        },
        {
          id: 'o-unchecked',
          title: 'boldspil',
          group: 'idraet_b1',
          periodId: 'P1',
          websiteUrl: 'https://vih.dk/fag/bold'
        },
        {
          id: 'o-needs',
          title: 'Adventure',
          group: 'inspiration',
          periodId: 'P2',
          websiteUrl: 'https://vih.dk/fag/adventure',
          websiteStatus: 'needs_update',
          websiteCheckedBy: 'AB',
          websiteNote: 'Opdatér udstyrsliste'
        },
        {
          id: 'o-nolink',
          title: 'Morgensamling',
          group: 'faelles',
          periodId: 'P1'
        }
      ]
    };

    const html = renderPulseEditorTabHtml({
      crossStatus: { editorStructureItems: [], teacherNudgeGroups: [] },
      sem,
      blockCounts: [],
      compliance: null,
      upcomingUnconfirmed: [],
      nudgeFilterMode: 'urgent'
    });

    const host = document.createElement('div');
    host.innerHTML = html;
    const sec = host.querySelector('#pulse-website-audit-sec');
    expect(sec).not.toBeNull();
    expect(sec?.hasAttribute('open')).toBe(true); // auto-åben fordi needs_update > 0

    const items = [...host.querySelectorAll('#pulse-website-audit-sec .pac-item')];
    expect(items.length).toBe(2); // kun Adventure + boldspil (ikke o-ok og ikke o-nolink)
    expect(items[0].textContent).toContain('Adventure');
    expect(items[0].textContent).toContain('Opdatér udstyrsliste');
    expect(items[1].textContent).toContain('boldspil');
  });

  it('styrer både Fagcafe-udvalg og fagsidens synlighed fra sem.fagcafeShare.enabledGroups uden datatab', () => {
    const sem = {
      id: 'F2027',
      periods: [{ id: 'P1' }],
      fagcafeShare: { enabled: false, enabledGroups: ['inspiration'] }
    };
    const dglCourse = {
      id: 'dgl-1',
      group: 'dgl',
      cafe: { enabled: true, pitchDa: 'Bevares i DB', images: [] }
    };
    const inspCourse = { id: 'ins-1', group: 'inspiration' };

    const cfg1 = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    expect(isOfferingInFagcafeGroups(dglCourse, cfg1.enabledGroups)).toBe(false);
    expect(isOfferingInFagcafeGroups(inspCourse, cfg1.enabledGroups)).toBe(true);

    // Slå DGL til igen -> fagets eksisterende pitch er stadig intakt
    sem.fagcafeShare.enabledGroups = ['inspiration', 'dgl'];
    const cfg2 = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    expect(isOfferingInFagcafeGroups(dglCourse, cfg2.enabledGroups)).toBe(true);
    expect(dglCourse.cafe.pitchDa).toBe('Bevares i DB');
  });

  it('markerer lovpligtig hjemmeside-offentliggørelse som allOk=true når alle 4 links er indsat og bekræftet', () => {
    const sem = {
      id: 'F2027',
      startDate: '2027-01-06',
      schoolDocs: {
        schoolValuesWebsiteUrl: 'https://vih.dk/vaerdigrundlag',
        schoolValuesWebsiteCheckedAt: '2027-01-01T10:00:00Z',
        guidanceWebsiteUrl: 'https://vih.dk/vejledning',
        guidanceWebsiteCheckedAt: '2027-01-01T10:00:00Z',
        mentorWebsiteUrl: 'https://vih.dk/mentor',
        mentorWebsiteCheckedAt: '2027-01-01T10:00:00Z'
      },
      offerings: []
    };
    const annualPlans = {
      '2026/2027': {
        id: '2026/2027',
        startDate: '2026-08-01',
        endDate: '2027-07-31',
        websiteUrl: 'https://vih.dk/aarsplan',
        websiteCheckedAt: '2027-01-01T10:00:00Z'
      }
    };
    const report = evaluateMandatoryWebsiteLinks(sem, annualPlans);
    expect(report.allOk).toBe(true);
    expect(report.readyCount).toBe(4);
    expect(vi.isMockFunction).toBeDefined();
  });
});
