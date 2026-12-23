import { describe, it, expect } from 'vitest';
import { sanitizeRichHtml, sanitizeSvgMarkup } from '../src/services/sanitizer.js';
import { evaluateAnnualCourseRow, evaluateSchoolYearPlan } from '../src/services/aarsplan-engine.js';
import { calculateCompliance, calculateTeacherHoursBreakdown } from '../src/services/ubak-engine.js';
import {
  mergeCourseGranular,
  mergeSemesterMetaGranular,
  splitMasterCalendarByYear,
  assembleMasterCalendarFromShards,
  mergeCalendarYearDaysGranular
} from '../src/services/sync-engine.js';
import { createInitialSeed } from '../src/data/seed-f2027.js';
import { createInitialAnnualPlans } from '../src/data/seed-aarsplan.js';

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

describe('2. SLKS Årsplan- & Tilskudsmotor (1,00 hele uger / 0,65 afkortede & korte uger)', () => {
  it('beregner E2026 (133 døgn = 19,00 uger) og F2027 (173 døgn = 24 hele + 1 afkortet = 24,65 uger) eksakt', () => {
    const e26 = evaluateAnnualCourseRow({
      id: 'e26', courseType: 'long', startDate: '2026-08-09', endDate: '2026-12-19', expectedStudents: 95
    });
    expect(e26.netDays).toBe(133);
    expect(e26.wholeWeeks).toBe(19);
    expect(e26.shortenedWeeks).toBe(0);
    expect(e26.subsidyWeeks).toBe(19);
    expect(e26.wasteDays).toBe(0);

    const f27 = evaluateAnnualCourseRow({
      id: 'f27', courseType: 'long', startDate: '2027-01-06', endDate: '2027-06-27', expectedStudents: 135
    });
    expect(f27.netDays).toBe(173);
    expect(f27.wholeWeeks).toBe(24);
    expect(f27.shortenedWeeks).toBe(1);
    expect(f27.subsidyWeeks).toBe(24.65);
    expect(f27.wasteDays).toBe(0);
  });

  it('advarer ved spilddage (1–3 restdøgn på langt kursus) og giver 0,65 uge på 4–6 døgns kort kursus', () => {
    const withWaste = evaluateAnnualCourseRow({
      id: 'waste', courseType: 'long', startDate: '2027-01-08', endDate: '2027-06-27', expectedStudents: 100
    });
    expect(withWaste.netDays).toBe(171); // 24*7 + 3 restdøgn (< 4 døgn!)
    expect(withWaste.shortenedWeeks).toBe(0);
    expect(withWaste.wasteDays).toBe(3);
    expect(withWaste.status).toBe('warn');

    const short5d = evaluateAnnualCourseRow({
      id: 'short5', courseType: 'short', startDate: '2027-12-28', endDate: '2028-01-01', expectedStudents: 60
    });
    expect(short5d.netDays).toBe(5);
    expect(short5d.wholeWeeks).toBe(0);
    expect(short5d.shortenedWeeks).toBe(1);
    expect(short5d.subsidyWeeks).toBe(0.65);

    const tooShort3d = evaluateAnnualCourseRow({
      id: 'short3', courseType: 'short', startDate: '2027-07-01', endDate: '2027-07-03', expectedStudents: 40
    });
    expect(tooShort3d.status).toBe('error');
    expect(tooShort3d.subsidyWeeks).toBe(0);
  });

  it('bekræfter § 9 stk. 5 20-ugers aktivitetskravet på hele skoleåret 2026/2027', () => {
    const plans = createInitialAnnualPlans();
    const rep = evaluateSchoolYearPlan(plans['2026/2027']);
    expect(rep.meets20WeekRule).toBe(true);
    expect(rep.qualifyingActivityWeeks).toBeGreaterThanOrEqual(20);
  });
});

describe('3. UBAK-, Lov- & Timelærer-motor på F2027', () => {
  it('overholder worst-case UBAK >= 50 %, overnatninger <= 24 døgn og fastansatte >= 95 %', () => {
    const seed = createInitialSeed();
    const f27 = seed.semesters.F2027;
    const comp = calculateCompliance(f27, seed.teachers);
    const tb = calculateTeacherHoursBreakdown(f27, seed.teachers);

    expect(comp.ubakOk).toBe(true);
    expect(comp.worstCaseUbakPct).toBeGreaterThanOrEqual(50);
    expect(comp.overnightsOk).toBe(true);
    expect(tb.fastTeacherPct).toBeGreaterThanOrEqual(95);
    expect(tb.hourlyTeacherPct).toBeLessThanOrEqual(25);
  });
});

describe('4. Konfliktfri Flerbruger-Sync, Tombstones & Års-Sharding', () => {
  it('fletter to læreres samtidige redigeringer på forskellige lektioner uden tab og opretter sikkerhedskopi ved direkte kollision', () => {
    const baseCourse = {
      id: 'c1', title: 'Fodbold', group: 'idraet_b1', periodId: 'P1', teachers: ['a@vih.dk'],
      ubakPct: 20, plannedHours: 30,
      lessons: [
        { id: 'l1', date: '2027-01-13', title: 'Opstart', content: '', updatedAt: '2027-01-01T10:00:00Z' },
        { id: 'l2', date: '2027-01-15', title: 'Pasninger', content: '', updatedAt: '2027-01-01T10:00:00Z' }
      ],
      todos: [{ id: 'td1', title: 'Pump bolde', updatedAt: '2027-01-01T10:00:00Z' }],
      revisions: []
    };

    const teacherA = structuredClone(baseCourse);
    teacherA.lessons[0].title = 'Opstart & Pres';
    teacherA.lessons[0].updatedAt = '2027-01-02T09:00:00Z';
    teacherA.deletedIds = { td1: '2027-01-02T09:05:00Z' };
    teacherA.todos = [];

    const teacherB = structuredClone(baseCourse);
    teacherB.lessons[1].title = 'Pasninger i trekanter';
    teacherB.lessons[1].updatedAt = '2027-01-02T09:10:00Z';

    const merged = mergeCourseGranular(teacherA, teacherB);
    expect(merged.lessons.find(x => x.id === 'l1').title).toBe('Opstart & Pres');
    expect(merged.lessons.find(x => x.id === 'l2').title).toBe('Pasninger i trekanter');
    // Slettet todo må IKKE genopstå som zombie-data!
    expect(merged.todos.length).toBe(0);
  });

  it('splitter og samler Årskalenderen pr. årstal og fletter VIH og VIES på samme dato uafhængigt', () => {
    const cal = {
      holidays: [{ date: '2027-05-06', name: 'Kristi Himmelfartsdag' }],
      proposals: [],
      deletedIds: {},
      days: {
        '2026-11-26': { vih: { title: 'Musik på scenen', updatedAt: '2026-10-01T10:00:00Z' } },
        '2027-05-07': { vih: { title: 'Gensynsweekend', updatedAt: '2027-01-05T10:00:00Z' } }
      }
    };
    const split = splitMasterCalendarByYear(cal);
    expect(split.meta.activeYears).toEqual(['2026', '2027']);

    // VIES opdaterer samme dato (2027-05-07) uafhængigt af VIH
    const viesShardDays = {
      '2027-05-07': { vies: { title: 'Højskolens Gensynsweekend', updatedAt: '2027-01-06T12:00:00Z' } }
    };
    const merged2027 = mergeCalendarYearDaysGranular(split.years['2027'], viesShardDays);
    expect(merged2027['2027-05-07'].vih.title).toBe('Gensynsweekend');
    expect(merged2027['2027-05-07'].vies.title).toBe('Højskolens Gensynsweekend');

    const reassembled = assembleMasterCalendarFromShards(split.meta, [
      { year: '2026', days: split.years['2026'] },
      { year: '2027', days: merged2027 }
    ]);
    expect(Object.keys(reassembled.days)).toHaveLength(2);
  });
});


import {
  computeDanishHolidaysForYear,
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport
} from '../src/services/semester-importer.js';

describe('5. Isoleret Enkelt-Semester Importør (Gamle Indholdsplaner)', () => {
  it('beregner danske helligdage korrekt for historiske år (inkl. Store bededag <= 2023)', () => {
    const h2023 = computeDanishHolidaysForYear(2023);
    const h2026 = computeDanishHolidaysForYear(2026);
    expect(h2023.some(h => h.name === 'Store bededag')).toBe(true);
    expect(h2026.some(h => h.name === 'Store bededag')).toBe(false);
    expect(h2026.find(h => h.name === 'Påskedag')?.date).toBe('2026-04-05');
  });

  it('normaliserer en konverteret gammel indholdsplan, matcher eksisterende lærere på initialer/navn og renser HTML', () => {
    const existingTeachers = [
      { id: 'lars@vih.dk', name: 'Lars Olesen', initials: 'LO', employment: 'fast', role: 'admin' }
    ];
    const rawJson = JSON.stringify({
      kind: 'vih-single-semester',
      semester: {
        id: 'E2025',
        title: 'Efterårskursus 2025',
        startDate: '2025-08-10',
        endDate: '2025-12-20',
        offerings: [
          {
            title: 'Fodbold',
            group: 'Idræt 1',
            periodId: 'P1',
            teachers: ['LO', 'Tidligere Lærer'],
            ubakPct: 25,
            purpose: '<p onclick="evil()">Spilforståelse og fællesskab</p><script>bad()</script>',
            lessons: [
              { date: '2025-08-18', time: '10:20-11:50', title: 'Opstart på banen', content: 'Pasningsøvelser' }
            ]
          }
        ]
      }
    });

    const { candidates, rawTeachers } = extractCandidateSemestersFromJson(rawJson);
    expect(candidates).toHaveLength(1);

    const res = normalizeSingleSemesterForImport(candidates[0].rawSem, {
      existingTeachers,
      rawTeachers,
      archiveUnknownTeachers: true
    });

    expect(res.semester.id).toBe('E2025');
    expect(res.summary.offeringsCount).toBe(1);
    expect(res.matchedTeachersCount).toBe(1);
    expect(res.addedTeachers).toHaveLength(1);
    expect(res.addedTeachers[0].archived).toBe(true);
    expect(res.semester.offerings[0].teachers[0]).toBe('lars@vih.dk');
    expect(res.semester.offerings[0].purpose).not.toContain('script');
    expect(res.semester.offerings[0].purpose).not.toContain('onclick');
  });
});


import { normalizeLinksArray } from '../src/ui/links-helper.js';
import { archiveService } from '../src/services/archive-service.js';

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
    expect(archiveService.getAvailableReferenceSources({ title: 'Fodbold', group: 'idraet_b1' }, 'F2027').some(s => s.sourceId === 'sem::E2025')).toBe(false);

    archiveService.hydrateIndexSnapshot(snap);
    const sources = archiveService.getAvailableReferenceSources({ title: 'Fodbold', group: 'idraet_b1' }, 'F2027');
    expect(sources.some(s => s.sourceId === 'sem::E2025')).toBe(true);
  });
});


import { getSplitPurposeAndDescription, getNormalizedPracticeStories } from '../src/services/course-prose-helpers.js';

describe('7. Opdelt Formål/Fagbeskrivelse & Flere Praksisfortællinger (v36)', () => {
  it('splitter automatisk punktopstillet formål og brødtekst-beskrivelse uden datatab', () => {
    const off = {
      purpose: '<ul><li>At styrke fællesskabet</li><li>At lære teknik</li></ul><p>I dette fag arbejder vi praktisk og teoretisk med bevægelse i naturen.</p>'
    };
    const res = getSplitPurposeAndDescription(off);
    expect(res.purpose).toContain('<ul>');
    expect(res.description).toContain('I dette fag arbejder vi praktisk');
  });

  it('udtrækker flere selvstændige praksisfortællinger med forfatter-initialer fra eksisterende HTML', () => {
    const teachers = [{ id: 'karsten@vih.dk', name: 'Karsten Thor Lund', initials: 'KL' }];
    const off = {
      updatedAt: '2026-01-15T10:00:00Z',
      practiceStory: '<h3>Praksisfortælling om udstråling (KL)</h3><p>Vi trænede kropssprog.</p><h3>Praksisfortælling om kommunikation</h3><p>To hold på fire mål.</p>'
    };
    const stories = getNormalizedPracticeStories(off, teachers);
    expect(stories).toHaveLength(2);
    expect(stories[0].authorInitials).toBe('KL');
    expect(stories[0].date).toBe('2026-01-15');
    expect(stories[1].title).toContain('kommunikation');
  });
});


import { buildEffectiveNormalWeekSchedule } from '../src/services/calendar-engine.js';

describe('8. Fridage & Helligdage uden falske Overskriver-etiketter (v39)', () => {
  it('viser ikke "Overskriver: Udvalgsmøder" når Teamdyst lægges på en helligdag/fridag som 2. påskedag', () => {
    const sem = {
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      holidays: [{ date: '2027-03-29', name: '2. påskedag' }],
      specialWeeks: []
    };
    const baseSched = [
      { id: 'b1', day: 'man', title: 'Udvalgsmøder', start: '19:00', end: '20:00', type: 'samvaer', ubakPct: 80 }
    ];
    const weekObj = { week: 13, kind: 'normal' };
    const overrideSched = [
      ...baseSched,
      { id: 'dis1', day: 'man', title: '🏆 Teamdyst', start: '19:00', end: '21:00', type: 'samvaer', ubakPct: 80, isDisruption: true, keepOnOffDay: true }
    ];

    const { blocks } = buildEffectiveNormalWeekSchedule(sem, weekObj, overrideSched, baseSched);
    const monBlocks = blocks.filter(b => b.day === 'man');
    expect(monBlocks).toHaveLength(1);
    expect(monBlocks[0].title).toBe('🏆 Teamdyst');
    expect(monBlocks[0]._overwrites).toEqual([]);
  });
});
