import { describe, expect, it } from 'vitest';
import { archiveService } from '../src/data/archive-service.js';
import { sanitizeRichHtmlPure, sanitizeSvgMarkupPure } from '../src/domain/html-whitelist.js';
import { encodeQrMatrix, renderQrCodeSvg } from '../src/domain/qr-code.js';
import {
  buildSemesterCatalogEntry,
  buildStubFromCatalogEntry,
  hasMeaningfulUpdates,
  makeCourseSnapshot,
  maybePrependDailyBackup,
  pruneCourseRevisions,
  stampTombstone
} from '../src/domain/revision-utils.js';
import {
  buildPublicCourseShareDoc,
  buildPublicSpecialWeekShareDoc,
  buildStudentShareUrl,
  generateRandomShareId,
  parseStudentShareHash
} from '../src/domain/student-share.js';
import { normalizeLinksArray } from '../src/ui/links-helper.js';
import { sanitizeRichHtml, sanitizeSvgMarkup } from '../src/ui/sanitizer.js';

describe('1. HTML & SVG Sanitizer (XSS & Word-paste beskyttelse)', () => {
  it('fjerner <script>, inline on*-events, javascript:-links og Word mso-styles men bevarer sikker formatering', () => {
    const dirty = `
      <!--StartFragment-->
      <p class="MsoNormal" style="mso-margin-top-alt:auto;color:red" onclick="alert(1)">
        <strong>Formål</strong> med <em>faget</em> <o:p></o:p>
      </p>
      <script>window.__hacked = true;</script>
      <a href="javascript:alert('xss')">Farligt link</a>
      <a href="https://vih.dk/fag" onclick="steal()">VIH Fag</a>
    `;
    const clean = sanitizeRichHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('mso-');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<strong>Formål</strong>');
    expect(clean).toContain('<em>faget</em>');
    expect(clean).toContain('href="https://vih.dk/fag"');
  });

  it('renser SVG-logo for <script>, <foreignObject> og onload-attributter', () => {
    const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><script>alert(1)</script><foreignObject><iframe></iframe></foreignObject><rect width="40" height="40" fill="#1d4ed8" onclick="bad()"/></svg>`;
    const cleanSvg = sanitizeSvgMarkup(maliciousSvg);
    expect(cleanSvg).toContain('<svg');
    expect(cleanSvg).toContain('<rect');
    expect(cleanSvg).not.toContain('<script');
    expect(cleanSvg).not.toContain('foreignObject');
    expect(cleanSvg).not.toContain('onload');
    expect(cleanSvg).not.toContain('onclick');
  });
});

describe('6. Link-protokollås & O(1) Arkiv-indeks Snapshot (v34)', () => {
  it('afviser javascript: og data: URLs på lektions- og ugelinks, men normaliserer https/mailto korrekt', () => {
    const cleaned = normalizeLinksArray([
      { url: 'javascript:alert(1)', label: 'XSS' },
      { url: 'data:text/html,<script>bad()</script>', label: 'DataXSS' },
      { url: 'docs.google.com/presentation/d/123', label: '' },
      { url: 'mailto:lars@vih.dk', label: 'Mail' }
    ]);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0].url).toBe('https://docs.google.com/presentation/d/123');
    expect(cleaned[0].label).toBe('Google Slides');
    expect(cleaned[1].url).toBe('mailto:lars@vih.dk');
  });

  it('kan eksportere og hydrere historisk lektions-indeks i O(1) uden at scanne hele semester-blobs', () => {
    archiveService.indexSemester({
      id: 'E2025',
      title: 'Efterårskursus 2025',
      startDate: '2025-08-10',
      offerings: [
        {
          id: 'e2025-p1-fodbold',
          title: 'Fodbold',
          group: 'idraet_b1',
          ubakPct: 25,
          lessons: [{ id: 'l1', date: '2025-08-18', title: 'Opstart & spilforståelse', content: 'Øvelser' }]
        }
      ]
    });
    const snap = archiveService.exportIndexSnapshot();
    archiveService.removeSemesterIndex('E2025');
    expect(
      archiveService
        .getAvailableReferenceSources({ title: 'Fodbold', group: 'idraet_b1' }, 'F2027')
        .some((s) => s.sourceId === 'sem::E2025')
    ).toBe(false);

    archiveService.hydrateIndexSnapshot(snap);
    const sources = archiveService.getAvailableReferenceSources(
      { title: 'Fodbold', group: 'idraet_b1' },
      'F2027'
    );
    expect(sources.some((s) => s.sourceId === 'sem::E2025')).toBe(true);
  });
});

describe('19. Ren 3-lags Arkitektur: Domæne-revisionsmotor & DOM-fri HTML-whitelist (v55)', () => {
  it('renser HTML og SVG rent i domænelaget (html-whitelist.js) helt uden DOMParser', () => {
    const clean = sanitizeRichHtmlPure(
      '<p onclick="bad()">Hej</p><script>evil()</script><a href="https://vih.dk">VIH</a>'
    );
    expect(clean).toBe(
      '<p>Hej</p><a href="https://vih.dk" target="_blank" rel="noopener noreferrer">VIH</a>'
    );
    expect(sanitizeSvgMarkupPure('<svg onload="x()"><script>bad()</script><circle r="5"/></svg>')).toContain(
      '<circle'
    );
  });

  it('håndterer fagsnapshots, dags-backups, revisionsbeskæring, katalog-stubs og tombstones rent i domænelaget', () => {
    const course = {
      id: 'o-mtb',
      title: 'Mountainbike',
      group: 'idraet_b1',
      periodId: 'P1',
      teachers: ['lars@vih.dk'],
      language: 'Dansk',
      plannedHours: 22,
      ubakPct: 25,
      purpose: '<p>Formål</p>',
      lessons: [{ id: 'l1', date: '2027-01-12', title: 'Spor i skoven' }]
    };

    expect(hasMeaningfulUpdates(course, { updatedAt: '2027-01-12T10:00:00Z' })).toBe(false);
    expect(hasMeaningfulUpdates(course, { ubakPct: 35 })).toBe(true);

    const slimSnap = makeCourseSnapshot(course, false);
    expect(slimSnap.purpose).toBeUndefined();
    const fullSnap = makeCourseSnapshot(course, true);
    expect(fullSnap.purpose).toBe('<p>Formål</p>');

    const withDaily = maybePrependDailyBackup(course, [], '2027-01-12T08:00:00.000Z', {
      email: 'lars@vih.dk',
      name: 'Lars Olesen',
      initials: 'LO'
    });
    expect(withDaily).toHaveLength(1);
    expect(withDaily[0].kind).toBe('daily');
    // Andet kald samme dag må ikke oprette dublet-dagsbackup
    expect(
      maybePrependDailyBackup(course, withDaily, '2027-01-12T11:00:00.000Z', {
        email: 'lars@vih.dk',
        name: 'Lars Olesen',
        initials: 'LO'
      })
    ).toHaveLength(1);

    const pruned = pruneCourseRevisions(withDaily);
    expect(pruned).toHaveLength(1);

    const catEntry = buildSemesterCatalogEntry({
      id: 'F2027',
      title: 'Forår 2027',
      totalWeeks: 25,
      specialWeeks: []
    });
    const stub = buildStubFromCatalogEntry(catEntry);
    expect(stub._isStub).toBe(true);

    const holder = {};
    stampTombstone(holder, 'item-1', '2027-01-12T12:00:00Z');
    expect(holder.deletedIds['item-1']).toBe('2027-01-12T12:00:00Z');
  });
});

describe('23. Offline QR-kode Generator & Sikker, Login-fri Elev-deling af Temauger og Lektionsplaner (v60)', () => {
  it('indkoder URL med æøå i gyldig ISO/IEC 18004 QR-matrix med finder-patterns og genererer skalerbar SVG', () => {
    const shareId = generateRandomShareId();
    expect(shareId).toMatch(/^sh_[a-z0-9]{15}$/);

    const url = buildStudentShareUrl('https://indholdsplan.vih.dk/app/', shareId);
    expect(url).toBe(`https://indholdsplan.vih.dk/app/#/elev/${shareId}`);
    expect(parseStudentShareHash(`#/elev/${shareId}`)).toEqual({ shareId });
    expect(parseStudentShareHash('#/idraet/fodbold')).toBeNull();

    const qr = encodeQrMatrix(url);
    expect(qr.size).toBe(qr.version * 4 + 17);
    // Top-left finder pattern hjørner og kerne skal altid være mørke (true)
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[0][6]).toBe(true);
    expect(qr.modules[6][0]).toBe(true);
    expect(qr.modules[3][3]).toBe(true);
    expect(qr.modules[1][1]).toBe(false);

    const svg = renderQrCodeSvg(url, { sizePx: 200 });
    expect(svg).toContain('<svg ');
    expect(svg).toContain('<path d="M');
  });

  it('projicerer La Santa med Fællesskema + Spor til eleverne og bortfiltrerer ALTID interne noter, UBAK og rå e-mails', () => {
    const teachers = [
      { id: 'martin@vih.dk', name: 'Martin Olsen', initials: 'MO' },
      { id: 'casper@vih.dk', name: 'Casper Vestergaard', initials: 'CO' }
    ];
    const sem = {
      id: 'F2027',
      title: 'Forårskursus 2027',
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      periods: [{ id: 'P1', name: 'Periode 1', startWeek: 2, endWeek: 8, groups: ['idraet_b1'] }],
      weeks: [{ week: 9, kind: 'rejseuge', title: 'La Santa' }]
    };
    const laSanta = {
      id: 'sw-lasanta',
      week: 9,
      category: 'rejseuge',
      icon: '✈️',
      title: 'Uge 9 — Club La Santa',
      startDate: '2027-02-26',
      endDate: '2027-03-05',
      leaders: ['martin@vih.dk'],
      internalNotes: 'HEMMELIG LÆRERNOTE: Hotelværelser og budgetkode 4410',
      purpose: '<p>Fælles sportsrejse</p>',
      links: [
        { url: 'https://vih.dk/pakkeliste', label: 'Pakkeliste' },
        { url: 'javascript:alert(1)', label: 'Ond URL' }
      ],
      studentShare: {
        enabled: true,
        shareId: 'sh_lasanta2027test',
        defaultLayout: 'list',
        trackMode: 'student_choice',
        showPurpose: false,
        studentMessage: 'Mødetid i forhallen kl. 04:15'
      },
      schedule: [
        {
          id: 'cm-1',
          day: 'd_2027-02-26',
          start: '08:30',
          end: '09:00',
          title: 'Morgensamling',
          type: 'samvaer',
          ubakPct: 100
        }
      ],
      subTracks: [
        {
          id: 'trk-bold',
          name: 'Boldspil',
          icon: '🏐',
          leaders: ['martin@vih.dk'],
          schedule: [
            {
              id: 'b-1',
              day: 'd_2027-02-26',
              start: '10:00',
              end: '12:00',
              title: 'Beachvolley',
              type: 'undervisning',
              ubakPct: 30
            }
          ]
        },
        {
          id: 'trk-cykel',
          name: 'Cykling',
          icon: '🚴',
          leaders: ['casper@vih.dk'],
          schedule: [
            {
              id: 'c-1',
              day: 'd_2027-02-26',
              start: '09:30',
              end: '14:30',
              title: 'Landevejstur',
              type: 'undervisning',
              ubakPct: 20
            }
          ]
        }
      ],
      proposals: [{ id: 'prop-secret', name: 'Hemmeligt kladdeforslag', schedule: [] }]
    };

    const pubSw = buildPublicSpecialWeekShareDoc(sem, laSanta, teachers, { shortCode: 'VIH' });
    const serializedSw = JSON.stringify(pubSw);
    expect(pubSw?.kind).toBe('special_week');
    expect(pubSw?.data.subTracks).toHaveLength(2);
    expect(pubSw?.data.weekLinks).toHaveLength(1);
    expect(serializedSw).not.toContain('HEMMELIG LÆRERNOTE');
    expect(serializedSw).not.toContain('martin@vih.dk');
    expect(serializedSw).not.toContain('ubakPct');
    expect(serializedSw).not.toContain('Hemmeligt kladdeforslag');
    expect(serializedSw).toContain('Martin (MO)');

    // Lektionsplan-deling: fjerner bænken, arkiverede rækker, interne noter, todos og revisioner
    const course = {
      id: 'off-fodbold',
      title: 'Fodbold',
      group: 'idraet_b1',
      periodId: 'P1',
      teachers: ['casper@vih.dk'],
      internalNotes: 'HEMMELIG WOD-BANK OG NOTER',
      todos: [{ id: 'td1', title: 'Køb nye bolde' }],
      revisions: [{ id: 'rev1', note: 'Intern historik' }],
      studentShare: {
        enabled: true,
        shareId: 'sh_fodbold2027test',
        defaultFilter: 'upcoming',
        studentMessage: 'Husk støvler!'
      },
      lessons: [
        {
          id: 'l1',
          date: '2027-01-12',
          time: '10:20-11:50',
          title: 'Opstart & pasninger',
          content: 'Øvelser på kunstgræs',
          ubakPct: 25
        },
        { id: 'l-bench', date: '', title: 'HEMMELIGT BÆNK-EMNE', benched: true },
        { id: 'l-arch', date: '2027-01-19', title: 'ARKIVERET EMNE', archived: true }
      ]
    };

    const pubCourse = buildPublicCourseShareDoc(sem, course, teachers, { shortCode: 'VIH' });
    const serializedCourse = JSON.stringify(pubCourse);
    expect(pubCourse?.kind).toBe('course_plan');
    expect(pubCourse?.data.lessons).toHaveLength(1);
    expect(pubCourse?.data.lessons[0].title).toBe('Opstart & pasninger');
    expect(serializedCourse).not.toContain('HEMMELIG WOD-BANK');
    expect(serializedCourse).not.toContain('HEMMELIGT BÆNK-EMNE');
    expect(serializedCourse).not.toContain('ARKIVERET EMNE');
    expect(serializedCourse).not.toContain('Køb nye bolde');
    expect(serializedCourse).not.toContain('casper@vih.dk');
    expect(serializedCourse).not.toContain('ubakPct');
  });
});
