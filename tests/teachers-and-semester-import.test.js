import { describe, expect, it } from 'vitest';
import { minutesToTime, snap5, snap15, timeToMinutes } from '../src/domain/schedule-time.js';
import {
  computeDanishHolidaysForYear,
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport
} from '../src/domain/semester-importer.js';
import { auditGoLiveReadiness, healSemesterIntegrity } from '../src/domain/semester-integrity.js';
import {
  buildSingleTeacherUpgradeMap,
  canonicalizeSemesterTeacherRefs,
  canonicalizeShortCourseYearTeacherRefs,
  dedupeTeachersAndBuildAliasMap,
  sanitizeCanonicalTeacherTokens
} from '../src/domain/teacher-dedup.js';
import { createInitialSeed } from './helpers/seed-fixtures.js';

describe('5. Isoleret Enkelt-Semester Importør (Gamle Indholdsplaner)', () => {
  it('beregner danske helligdage korrekt for historiske år (inkl. Store bededag <= 2023)', () => {
    const h2023 = computeDanishHolidaysForYear(2023);
    const h2026 = computeDanishHolidaysForYear(2026);
    expect(h2023.some((h) => h.name === 'Store bededag')).toBe(true);
    expect(h2026.some((h) => h.name === 'Store bededag')).toBe(false);
    expect(h2026.find((h) => h.name === 'Påskedag')?.date).toBe('2026-04-05');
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
              {
                date: '2025-08-18',
                time: '10:20-11:50',
                title: 'Opstart på banen',
                content: 'Pasningsøvelser'
              }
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

describe('15. Go-Live datareparation, parathedstjek & skematider (v51)', () => {
  it('konverterer og afrunder skematider sikkert (schedule-time.js)', () => {
    expect(timeToMinutes('08:30')).toBe(510);
    expect(timeToMinutes('14.45')).toBe(885);
    expect(minutesToTime(510)).toBe('08:30');
    expect(minutesToTime(1500)).toBe('24:00');
    expect(snap15(518)).toBe(525);
    expect(snap15(517)).toBe(510);
    expect(snap5(512)).toBe(510);
    expect(snap5(513)).toBe(515);
  });

  it('reparerer manglende arrays, dublet-IDer og ugyldige UBAK-værdier uden at miste data', () => {
    const brokenSem = {
      id: 'TEST-2027',
      title: 'Test',
      weeks: null,
      offerings: [
        {
          id: 'o1',
          title: 'MTB',
          ubakPct: 145,
          teachers: null,
          lessons: [
            { id: 'l1', date: '2027-01-10', ubakPct: -10, links: 'not-array' },
            { id: 'l1', date: '2027-01-10', ubakPct: 50 },
            null
          ]
        },
        { id: 'o1', title: 'Dublet-fag' }
      ],
      specialWeeks: [{ id: 'sw1', week: 5, title: 'Tema', schedule: null, leaders: null, dayCount: 0 }]
    };

    const { repairedCount } = healSemesterIntegrity(brokenSem);
    expect(repairedCount).toBeGreaterThan(5);
    expect(Array.isArray(brokenSem.weeks)).toBe(true);
    expect(brokenSem.offerings).toHaveLength(1);
    expect(brokenSem.offerings[0].ubakPct).toBe(100);
    expect(brokenSem.offerings[0].lessons).toHaveLength(1);
    expect(brokenSem.offerings[0].lessons[0].ubakPct).toBe(0);
    expect(Array.isArray(brokenSem.offerings[0].lessons[0].links)).toBe(true);
    expect(brokenSem.specialWeeks[0].dayCount).toBe(5);
    expect(Array.isArray(brokenSem.specialWeeks[0].schedule)).toBe(true);
  });

  it('rapporterer Go-Live parathedsstatus korrekt for et semester', () => {
    const seed = createInitialSeed();
    const f27 = seed.semesters.F2027;
    const report = auditGoLiveReadiness(f27, seed.teachers, { isCloudMode: true, pendingOfflineOps: 0 });
    expect(report.readyForLaunch).toBe(true);
    expect(report.checks.find((c) => c.id === 'gl-cloud')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'gl-admins')?.status).toBe('ok');

    const noAdminReport = auditGoLiveReadiness(f27, [], { isCloudMode: false, pendingOfflineOps: 0 });
    expect(noAdminReport.readyForLaunch).toBe(false);
    expect(noAdminReport.badCount).toBe(1);
  });
});

describe('Lærer-deduplikering, E-mail-beskyttelse & Profil-opgradering på tværs af planer', () => {
  it('fletter dublerede E2026/F2027-lærere (fx lars.olesen@vih.dk -> lars@vih.dk og co@vih.dk -> casper@vih.dk) uden at miste reelt tidligere lærere', () => {
    const mixedTeachers = [
      {
        id: 'lars@vih.dk',
        name: 'Lars Olesen',
        initials: 'LO',
        employment: 'fast',
        role: 'admin',
        archived: false
      },
      {
        id: 'karsten@vih.dk',
        name: 'Karsten Thor Lund',
        initials: 'KL',
        employment: 'fast',
        role: 'teacher',
        archived: false
      },
      {
        id: 'casper@vih.dk',
        name: 'Casper Vestergaard Olsen',
        initials: 'CO',
        employment: 'fast',
        role: 'teacher',
        archived: false
      },
      {
        id: 'soren@vih.dk',
        name: 'Søren Sinnbeck',
        initials: 'SS',
        employment: 'fast',
        role: 'teacher',
        archived: false
      },
      {
        id: 'lars.olesen@vih.dk',
        name: 'Lars Olesen',
        initials: 'LO',
        employment: 'fast',
        role: 'teacher',
        archived: true,
        historicalFromSemester: 'E2026'
      },
      {
        id: 'karsten.lund@vih.dk',
        name: 'Karsten Thor Lund',
        initials: 'KL',
        employment: 'fast',
        role: 'teacher',
        archived: true,
        historicalFromSemester: 'E2026'
      },
      {
        id: 'co@vih.dk',
        name: 'CO (Underviser)',
        initials: 'CO',
        employment: 'fast',
        role: 'teacher',
        archived: true,
        historicalFromSemester: 'E2026'
      },
      {
        id: 'soren.sinnbeck@vih.dk',
        name: 'Søren Sinnbeck',
        initials: 'SI',
        employment: 'fast',
        role: 'teacher',
        archived: true,
        historicalFromSemester: 'E2026'
      },
      {
        id: 'katrine.hist@vih.dk',
        name: 'Katrine',
        initials: 'KA',
        employment: 'fast',
        role: 'teacher',
        archived: true,
        historicalFromSemester: 'F2026'
      }
    ];

    const { canonicalTeachers, aliasToCanonicalId } = dedupeTeachersAndBuildAliasMap(mixedTeachers);
    expect(canonicalTeachers.length).toBe(5);
    expect(aliasToCanonicalId.get('lars.olesen@vih.dk')).toBe('lars@vih.dk');
    expect(aliasToCanonicalId.get('karsten.lund@vih.dk')).toBe('karsten@vih.dk');
    expect(aliasToCanonicalId.get('co@vih.dk')).toBe('casper@vih.dk');
    expect(aliasToCanonicalId.get('soren.sinnbeck@vih.dk')).toBe('soren@vih.dk');
    expect(canonicalTeachers.some((t) => t.id === 'hist:katrine' && t.archived)).toBe(true);

    const semE26 = {
      id: 'E2026',
      offerings: [
        {
          id: 'cops',
          title: 'COPS - Polititræning',
          teachers: ['lars.olesen@vih.dk'],
          lessons: [{ id: 'l1', teacher: 'lars.olesen@vih.dk', teachers: ['lars.olesen@vih.dk'] }]
        }
      ],
      specialWeeks: []
    };
    const fixes = canonicalizeSemesterTeacherRefs(semE26, aliasToCanonicalId);
    expect(fixes).toBeGreaterThan(0);
    expect(semE26.offerings[0].teachers).toEqual(['lars@vih.dk']);
    expect(semE26.offerings[0].lessons[0].teacher).toBe('lars@vih.dk');
  });

  it('opfinder aldrig @vih.dk-mails ved import og afviser ukendte/tilfældige e-mails ved tilknytning på fag', () => {
    const canonicalList = [
      {
        id: 'lars@vih.dk',
        name: 'Lars Olesen',
        initials: 'LO',
        employment: 'fast',
        role: 'admin',
        aliases: ['lars.olesen@vih.dk']
      },
      { id: 'metteb@vih.dk', name: 'Mette Bjerre', initials: 'MB', employment: 'fast', role: 'teacher' }
    ];

    const cleaned = sanitizeCanonicalTeacherTokens(
      ['LO', 'lars.olesen@vih.dk', 'tilfaeldig.person@vih.dk', 'ukendt@gmail.com', 'MB'],
      canonicalList
    );
    expect(cleaned).toEqual(['lars@vih.dk', 'metteb@vih.dk']);

    const impRes = normalizeSingleSemesterForImport(
      {
        id: 'E2025',
        title: 'Efterår 2025',
        startDate: '2025-08-10',
        endDate: '2025-12-20',
        offerings: [
          {
            title: 'Bold',
            group: 'idraet_b1',
            periodId: 'P1',
            teachers: ['LO', 'Gæstelærer X', 'fremmed@vih.dk']
          }
        ]
      },
      { existingTeachers: canonicalList, createUnknownTeachers: false }
    );
    expect(impRes.addedTeachers).toHaveLength(0);
    expect(impRes.semester.offerings[0].teachers[0]).toBe('lars@vih.dk');
    expect(impRes.semester.offerings[0].teachers.some((x) => x.includes('@') && x !== 'lars@vih.dk')).toBe(
      false
    );
  });

  it('opgraderer både hist:-ID, alias-mails, entydige initialer og fuldt navn på tværs af lange og korte kurser ved e-mail-skift', () => {
    const teachers = [
      {
        id: 'katrine@vih.dk',
        name: 'Katrine Lund',
        initials: 'KA',
        employment: 'fast',
        role: 'teacher',
        aliases: ['hist:katrine', 'katrine.lund@vih.dk']
      },
      {
        id: 'lars@vih.dk',
        name: 'Lars Olesen',
        initials: 'LO',
        employment: 'fast',
        role: 'admin'
      }
    ];

    const remap = buildSingleTeacherUpgradeMap(teachers[0], teachers, ['hist:katrine']);
    const sem = {
      id: 'E2026',
      offerings: [
        {
          id: 'o1',
          title: 'Boldspil',
          teachers: ['hist:katrine', 'LO'],
          updatedBy: 'katrine.lund@vih.dk',
          lessons: [{ id: 'l1', teacher: 'KA', teachers: ['KA', 'Katrine Lund'] }],
          todos: [{ id: 't1', owner: 'hist:katrine' }],
          practiceStories: [{ id: 'ps1', authorId: 'katrine.lund@vih.dk' }]
        }
      ],
      specialWeeks: [
        {
          id: 'sw1',
          week: 38,
          leaders: ['KA'],
          schedule: [{ id: 'b1', teachers: ['hist:katrine'] }],
          subTracks: [{ id: 'tr1', leaders: ['Katrine Lund'], schedule: [] }]
        }
      ],
      checklist: [{ id: 'c1', owner: 'hist:katrine' }],
      crossThemes: [{ id: 'ct1', owner: 'KA' }]
    };

    const shortYr = {
      id: '2026/2027',
      sharedWeekFrames: { '2027-U27': { schedule: [{ id: 'sb1', teachers: ['KA'] }] } },
      courses: [
        {
          id: 'sc1',
          title: 'Sommerkursus',
          leaders: ['hist:katrine'],
          schedule: [{ id: 'scb1', teachers: ['katrine.lund@vih.dk'] }],
          subTracks: [{ id: 'sctr1', leaders: ['KA'], schedule: [] }]
        }
      ]
    };

    expect(canonicalizeSemesterTeacherRefs(sem, remap)).toBeGreaterThan(0);
    expect(canonicalizeShortCourseYearTeacherRefs(shortYr, remap)).toBeGreaterThan(0);

    expect(sem.offerings[0].teachers).toEqual(['katrine@vih.dk', 'LO']);
    expect(sem.offerings[0].updatedBy).toBe('katrine@vih.dk');
    expect(sem.offerings[0].lessons[0].teacher).toBe('katrine@vih.dk');
    expect(sem.offerings[0].lessons[0].teachers).toEqual(['katrine@vih.dk']);
    expect(sem.offerings[0].todos[0].owner).toBe('katrine@vih.dk');
    expect(sem.offerings[0].practiceStories[0].authorId).toBe('katrine@vih.dk');
    expect(sem.specialWeeks[0].leaders).toEqual(['katrine@vih.dk']);
    expect(sem.specialWeeks[0].schedule[0].teachers).toEqual(['katrine@vih.dk']);
    expect(sem.specialWeeks[0].subTracks[0].leaders).toEqual(['katrine@vih.dk']);
    expect(sem.checklist[0].owner).toBe('katrine@vih.dk');
    expect(sem.crossThemes[0].owner).toBe('katrine@vih.dk');
    expect(shortYr.courses[0].leaders).toEqual(['katrine@vih.dk']);
    expect(shortYr.courses[0].schedule[0].teachers).toEqual(['katrine@vih.dk']);
    expect(shortYr.courses[0].subTracks[0].leaders).toEqual(['katrine@vih.dk']);
    expect(shortYr.sharedWeekFrames['2027-U27'].schedule[0].teachers).toEqual(['katrine@vih.dk']);
  });
});
