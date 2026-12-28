import { describe, expect, it } from 'vitest';
import { archiveService } from '../src/data/archive-service.js';
import { compareClientVersions, resolvePresenceFirestoreTarget } from '../src/data/presence-service.js';
import { createInitialAnnualPlans } from '../src/data/seed-aarsplan.js';
import { createInitialMasterCalendar } from '../src/data/seed-calendar.js';
import { createInitialSeed } from '../src/data/seed-f2027.js';
import { createInitialShortCourseYears } from '../src/data/seed-short-courses.js';
import { migrateAndNormalizeState, SCHEMA_VERSION } from '../src/data/store-migration.js';
import {
  assembleMasterCalendarFromShards,
  mergeCalendarYearDaysGranular,
  mergeCourseGranular,
  mergeSemesterMetaGranular,
  mergeShortCourseYearGranular,
  mergeSingleShortCourseGranular,
  mergeSpecialWeekGranular,
  splitMasterCalendarByYear
} from '../src/data/sync-engine.js';
import { evaluateAnnualCourseRow, evaluateSchoolYearPlan } from '../src/domain/aarsplan-engine.js';
import {
  applySpanItemMutationOnCalendarDays,
  createCalendarDayItemId,
  detectContiguousEventSpanForItem,
  getCalendarTrackItems
} from '../src/domain/calendar-day-items.js';
import {
  analyzeOfferingSchedule,
  annotateWeekDisruptions,
  buildEffectiveNormalWeekSchedule,
  buildMonthCalendarGrid,
  computeVisualScheduleStats,
  formatSpecialDateTimeSpan,
  isCompleteIsoDate
} from '../src/domain/calendar-engine.js';
import {
  ALL_CATEGORY_IDS,
  ALL_STAGE_IDS,
  applyCalendarMonthSpan,
  buildCompactSemesterPairPresets,
  createAllOnCalendarFilterState,
  DEFAULT_CALENDAR_PRESETS,
  detectActiveCalendarMonthSpan,
  isAllCalendarFiltersEnabled,
  matchesMatrixMultiFilter,
  resetAllCalendarFiltersOn,
  shiftCalendarDateRangeBySpan,
  toggleIdInFilterList
} from '../src/domain/calendar-filters.js';
import {
  cleanSpecialWeekCalendarTitle,
  createCalendarPlanBridgeIndex,
  resolveIsoPlanConnection,
  summarizeSpecialWeekCalendarSync
} from '../src/domain/calendar-plan-bridge.js';
import {
  computeOrphanedSpanDates,
  computeQuickSpanDates,
  detectContiguousEventSpan,
  inferSemesterCalendarRange,
  inferTypedCalendarStatus,
  nextCalendarStatus,
  normalizeCalendarStatus,
  summarizeCalendarRangeStatuses
} from '../src/domain/calendar-status.js';
import {
  getNormalizedPracticeStories,
  getSplitPurposeAndDescription
} from '../src/domain/course-prose-helpers.js';
import {
  filterCourseLessonsForLookup,
  findFocusLessonInCourse,
  getLocalTodayIso,
  groupDailyAgendaItems,
  resolveInitialDayFilter
} from '../src/domain/daily-lookup.js';
import { sanitizeRichHtmlPure, sanitizeSvgMarkupPure } from '../src/domain/html-whitelist.js';
import {
  formatUtcIso,
  getIsoWeekFromUtcDate,
  parseHmToMinutes,
  parseIsoUtc
} from '../src/domain/iso-date-utils.js';
import { evaluateLawChecklistReport } from '../src/domain/law-checklist.js';
import { calculateLessonPlanWeightedUbak, parseLessonDurationHours } from '../src/domain/lesson-ubak.js';
import {
  classifyTimelineUrgency,
  evaluateCrossPlanPulseStatus,
  formatTeacherNudgeMessage,
  isPlanClosed
} from '../src/domain/pulse-status-engine.js';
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
  parseScheduleAppJsonToTemplates,
  suggestScheduleAppImportName
} from '../src/domain/schedule-app-import.js';
import { createUniqueScheduleBlockId, healScheduleBlocksArray } from '../src/domain/schedule-block-id.js';
import {
  computeDayBlocksSideBySideLayout,
  formatBlockHorizontalStyle
} from '../src/domain/schedule-layout.js';
import {
  computeContrastTextColor,
  formatScheduleBlockTypeLabel,
  SPECIAL_WEEK_PALETTE
} from '../src/domain/schedule-palette.js';
import {
  buildScheduleAiPromptText,
  parseSmartScheduleText,
  resolveDayHeaderToKeys,
  serializeScheduleToSmartText
} from '../src/domain/schedule-text-io.js';
import { minutesToTime, snap5, snap15, timeToMinutes } from '../src/domain/schedule-time.js';
import {
  computeDanishHolidaysForYear,
  extractCandidateSemestersFromJson,
  normalizeSingleSemesterForImport
} from '../src/domain/semester-importer.js';
import { auditGoLiveReadiness, healSemesterIntegrity } from '../src/domain/semester-integrity.js';
import {
  buildCombinedShortCourseTeachers,
  buildShortCourseTeacherWeekSchedule,
  collectShortCourseWeekActiveTeachers,
  evaluateKrydsskemaForSchedule,
  evaluateShortCourseCompliance,
  getNormalizedSeasonExternalTeachers,
  getNormalizedWeekSharedFrames,
  isSharedFrameActiveForCourse,
  parseShortCourseWeekNumber,
  resolveActiveSharedFrameIdsForCourse,
  resolveEffectiveShortCourseDocs,
  summarizeShortCourseYearOverview
} from '../src/domain/short-courses-engine.js';
import {
  getCrossWeekTravelOverlap,
  getSpecialWeekCoverageForDate,
  getSpecialWeeksCoveringIsoRange
} from '../src/domain/special-week-coverage.js';
import {
  inferPrimaryWeekForDateRange,
  resolveSpecialWeekNumberOnMetaEdit
} from '../src/domain/special-week-dates.js';
import {
  buildCombinedAllTracksSchedule,
  buildEffectiveSubTrackSchedule,
  listExcludedCommonBlocks,
  normalizeSpecialWeekSubTracks,
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../src/domain/special-week-tracks.js';
import {
  buildPublicCourseShareDoc,
  buildPublicShortCourseShareDoc,
  buildPublicShortCourseTeacherWeekShareDoc,
  buildPublicSpecialWeekShareDoc,
  buildStudentShareUrl,
  generateRandomShareId,
  normalizeTeacherWeekShareConfig,
  parseStudentShareHash
} from '../src/domain/student-share.js';
import {
  buildSingleTeacherUpgradeMap,
  canonicalizeSemesterTeacherRefs,
  canonicalizeShortCourseYearTeacherRefs,
  dedupeTeachersAndBuildAliasMap,
  sanitizeCanonicalTeacherTokens
} from '../src/domain/teacher-dedup.js';
import {
  clearTombstoneForRestore,
  mergeTrashBinsGranular,
  recordTrashItem,
  stripTrashPayloadsForDoc
} from '../src/domain/trash-bin.js';
import {
  calculateCompliance,
  calculateTeacherHoursBreakdown,
  getEffectiveUbakPct,
  teacherTokensMatchUser
} from '../src/domain/ubak-engine.js';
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

describe('2. SLKS Årsplan- & Tilskudsmotor (1,00 hele uger / 0,65 afkortede & korte uger)', () => {
  it('beregner E2026 (133 døgn = 19,00 uger) og F2027 (173 døgn = 24 hele + 1 afkortet = 24,65 uger) eksakt', () => {
    const e26 = evaluateAnnualCourseRow({
      id: 'e26',
      courseType: 'long',
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      expectedStudents: 95
    });
    expect(e26.netDays).toBe(133);
    expect(e26.wholeWeeks).toBe(19);
    expect(e26.shortenedWeeks).toBe(0);
    expect(e26.subsidyWeeks).toBe(19);
    expect(e26.wasteDays).toBe(0);

    const f27 = evaluateAnnualCourseRow({
      id: 'f27',
      courseType: 'long',
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      expectedStudents: 135
    });
    expect(f27.netDays).toBe(173);
    expect(f27.wholeWeeks).toBe(24);
    expect(f27.shortenedWeeks).toBe(1);
    expect(f27.subsidyWeeks).toBe(24.65);
    expect(f27.wasteDays).toBe(0);
  });

  it('advarer ved spilddage (1–3 restdøgn på langt kursus) og giver 0,65 uge på 4–6 døgns kort kursus', () => {
    const withWaste = evaluateAnnualCourseRow({
      id: 'waste',
      courseType: 'long',
      startDate: '2027-01-08',
      endDate: '2027-06-27',
      expectedStudents: 100
    });
    expect(withWaste.netDays).toBe(171); // 24*7 + 3 restdøgn (< 4 døgn!)
    expect(withWaste.shortenedWeeks).toBe(0);
    expect(withWaste.wasteDays).toBe(3);
    expect(withWaste.status).toBe('warn');

    const short5d = evaluateAnnualCourseRow({
      id: 'short5',
      courseType: 'short',
      startDate: '2027-12-28',
      endDate: '2028-01-01',
      expectedStudents: 60
    });
    expect(short5d.netDays).toBe(5);
    expect(short5d.wholeWeeks).toBe(0);
    expect(short5d.shortenedWeeks).toBe(1);
    expect(short5d.subsidyWeeks).toBe(0.65);

    const tooShort3d = evaluateAnnualCourseRow({
      id: 'short3',
      courseType: 'short',
      startDate: '2027-07-01',
      endDate: '2027-07-03',
      expectedStudents: 40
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
      id: 'c1',
      title: 'Fodbold',
      group: 'idraet_b1',
      periodId: 'P1',
      teachers: ['a@vih.dk'],
      ubakPct: 20,
      plannedHours: 30,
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
    expect(merged.lessons.find((x) => x.id === 'l1').title).toBe('Opstart & Pres');
    expect(merged.lessons.find((x) => x.id === 'l2').title).toBe('Pasninger i trekanter');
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

describe('7. Opdelt Formål/Fagbeskrivelse & Flere Praksisfortællinger (v36)', () => {
  it('splitter automatisk punktopstillet formål og brødtekst-beskrivelse uden datatab', () => {
    const off = {
      purpose:
        '<ul><li>At styrke fællesskabet</li><li>At lære teknik</li></ul><p>I dette fag arbejder vi praktisk og teoretisk med bevægelse i naturen.</p>'
    };
    const res = getSplitPurposeAndDescription(off);
    expect(res.purpose).toContain('<ul>');
    expect(res.description).toContain('I dette fag arbejder vi praktisk');
  });

  it('udtrækker flere selvstændige praksisfortællinger med forfatter-initialer fra eksisterende HTML', () => {
    const teachers = [{ id: 'karsten@vih.dk', name: 'Karsten Thor Lund', initials: 'KL' }];
    const off = {
      updatedAt: '2026-01-15T10:00:00Z',
      practiceStory:
        '<h3>Praksisfortælling om udstråling (KL)</h3><p>Vi trænede kropssprog.</p><h3>Praksisfortælling om kommunikation</h3><p>To hold på fire mål.</p>'
    };
    const stories = getNormalizedPracticeStories(off, teachers);
    expect(stories).toHaveLength(2);
    expect(stories[0].authorInitials).toBe('KL');
    expect(stories[0].date).toBe('2026-01-15');
    expect(stories[1].title).toContain('kommunikation');
  });
});

describe('8. Fridage & Helligdage uden falske Overskriver-etiketter (v39)', () => {
  it('viser ikke "Overskriver: Udvalgsmøder" når Teamdyst lægges på en helligdag/fridag som 2. påskedag', () => {
    const sem = {
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      holidays: [{ date: '2027-03-29', name: '2. påskedag' }],
      specialWeeks: []
    };
    const baseSched = [
      {
        id: 'b1',
        day: 'man',
        title: 'Udvalgsmøder',
        start: '19:00',
        end: '20:00',
        type: 'samvaer',
        ubakPct: 80
      }
    ];
    const weekObj = { week: 13, kind: 'normal' };
    const overrideSched = [
      ...baseSched,
      {
        id: 'dis1',
        day: 'man',
        title: '🏆 Teamdyst',
        start: '19:00',
        end: '21:00',
        type: 'samvaer',
        ubakPct: 80,
        isDisruption: true,
        keepOnOffDay: true
      }
    ];

    const { blocks } = buildEffectiveNormalWeekSchedule(sem, weekObj, overrideSched, baseSched);
    const monBlocks = blocks.filter((b) => b.day === 'man');
    expect(monBlocks).toHaveLength(1);
    expect(monBlocks[0].title).toBe('🏆 Teamdyst');
    expect(monBlocks[0]._overwrites).toEqual([]);
  });
});

describe('Datovælger-grid med ISO-ugenumre & validering af komplette datoer', () => {
  it('afviser halve årstal (fx Chromes "0002-10-12" under indtastning) og godkender kun reelle datoer', () => {
    expect(isCompleteIsoDate('0002-10-12')).toBe(false);
    expect(isCompleteIsoDate('0020-10-12')).toBe(false);
    expect(isCompleteIsoDate('0202-10-12')).toBe(false);
    expect(isCompleteIsoDate('2026-02-30')).toBe(false);
    expect(isCompleteIsoDate('')).toBe(false);
    expect(isCompleteIsoDate('2026-10-12')).toBe(true);
    expect(isCompleteIsoDate('2024-02-29')).toBe(true);
  });

  it('bygger et 6-ugers mandag-søndag kalendergrid med korrekte danske ISO-ugenumre', () => {
    // Oktober 2026: 1. oktober 2026 er torsdag (uge 40), mandag 12. oktober er uge 42 (Frivillighedsuge)
    const oct2026 = buildMonthCalendarGrid(2026, 9);
    expect(oct2026).toHaveLength(6);
    expect(oct2026[0].week).toBe(40);
    expect(oct2026[0].days[0].iso).toBe('2026-09-28');
    expect(oct2026[0].days[0].inMonth).toBe(false);
    expect(oct2026[2].week).toBe(42);
    expect(oct2026[2].days[0].iso).toBe('2026-10-12');
    expect(oct2026[2].days[0].inMonth).toBe(true);
    expect(oct2026[2].days[6].isWeekend).toBe(true);
  });

  it('viser enkeltstående startdato i formatSpecialDateTimeSpan uden at kræve slutdato', () => {
    const txt = formatSpecialDateTimeSpan({
      startDate: '2026-10-12',
      endDate: '',
      startTime: '08:30',
      endTime: ''
    });
    expect(txt).toContain('Fra Man 12/10');
  });
});

describe('9. Rejseuger med afrejse fredag i nabouge (La Santa U45/U46 & U8/U9)', () => {
  it('vælger hovedugen ud fra flest hverdage (fre U45 -> fre U46 giver Uge 46, ikke Uge 45)', () => {
    const laSantaE26 = inferPrimaryWeekForDateRange('2026-11-06', '2026-11-13', 46);
    expect(laSantaE26.primaryWeek).toBe(46);
    expect(laSantaE26.spannedWeeks).toEqual([45, 46]);
    expect(laSantaE26.primaryWeekWeekdays).toBe(5);

    const laSantaF27 = inferPrimaryWeekForDateRange('2027-02-26', '2027-03-05', 9);
    expect(laSantaF27.primaryWeek).toBe(9);

    const skiF27 = inferPrimaryWeekForDateRange('2027-02-27', '2027-03-05', 9);
    expect(skiF27.primaryWeek).toBe(9);

    const advF27 = inferPrimaryWeekForDateRange('2027-05-30', '2027-06-05', 22);
    expect(advF27.primaryWeek).toBe(22);

    // Kun afrejse-fredag indtastet endnu: bevarer eksisterende uge 46
    const onlyFriStart = inferPrimaryWeekForDateRange('2026-11-06', '', 46);
    expect(onlyFriStart.primaryWeek).toBe(46);
  });

  it('respekterer manuelt valgt ugenummer og overskriver det ikke ved redigering af øvrige felter', () => {
    expect(
      resolveSpecialWeekNumberOnMetaEdit({
        prevStartDate: '2026-11-06',
        prevEndDate: '2026-11-13',
        prevWeek: 45,
        nextStartDate: '2026-11-06',
        nextEndDate: '2026-11-13',
        formWeek: 46,
        weekWasManuallyEdited: true
      })
    ).toBe(46);

    expect(
      resolveSpecialWeekNumberOnMetaEdit({
        prevStartDate: '',
        prevEndDate: '',
        prevWeek: 46,
        nextStartDate: '2026-11-06',
        nextEndDate: '2026-11-13',
        formWeek: 46,
        weekWasManuallyEdited: false
      })
    ).toBe(46);
  });

  it('aflyser IKKE mandag–torsdag i uge 45 ved afrejse fredag uge 45 til La Santa (uge 46), kun overlappende afrejsetid', () => {
    const sem = {
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      holidays: [],
      weeks: [
        { week: 45, kind: 'normal', title: 'NORMAL' },
        { week: 46, kind: 'rejseuge', title: 'La Santa' }
      ],
      specialWeeks: [
        {
          id: 'sw-lasanta-e26',
          week: 46,
          category: 'rejseuge',
          title: 'Uge 46 — La Santa',
          startDate: '2026-11-06',
          endDate: '2026-11-13',
          startTime: '06:00',
          endTime: '22:00'
        }
      ],
      baseSchedule: [],
      scheduleTemplates: []
    };
    const offering = { id: 'o1', title: 'Fodbold', group: 'idraet_b1', periodId: 'P2' };
    const lessons = [
      { id: 'l-mon', date: '2026-11-02', time: '10:20-11:50', title: 'Mandag U45' },
      { id: 'l-wed', date: '2026-11-04', time: '14:00-15:30', title: 'Onsdag U45' },
      { id: 'l-fri', date: '2026-11-06', time: '08:00-09:30', title: 'Fredag U45 (afrejse)' },
      { id: 'l-u46', date: '2026-11-09', time: '10:20-11:50', title: 'Mandag U46' }
    ];

    const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, lessons, { startWeek: 40, endWeek: 50 });
    expect(lessonAlerts.has('l-mon')).toBe(false);
    expect(lessonAlerts.has('l-wed')).toBe(false);
    expect(lessonAlerts.get('l-fri')?.type).toBe('auto_cancelled');
    expect(lessonAlerts.get('l-fri')?.source).toBe('rejse_afrejse');
    expect(lessonAlerts.get('l-u46')?.source).toBe('specialuge');

    // Sen afrejse kl. 14:00 må ikke aflyse en morgenlektion 08:00-09:30 samme fredag
    const lateDep = getCrossWeekTravelOverlap(
      [{ ...sem.specialWeeks[0], startTime: '14:00' }],
      '2026-11-06',
      { start: 8 * 60, end: 9 * 60 + 30 },
      45
    );
    expect(lateDep).toBeNull();
  });
});

describe('10. Varigheds-vægtet UBAK-procent på hele lektionsplanen', () => {
  it('beregner varighed fra tidsintervaller og vægter UBAK efter lektionernes faktiske timetal', () => {
    expect(parseLessonDurationHours('10:20-11:50').hours).toBe(1.5);
    expect(parseLessonDurationHours('08:45–11:45').hours).toBe(3);

    const lessons = [
      { id: '1', time: '10:20-11:50', title: 'Normalgang 1', ubakPct: 20, archived: false },
      { id: '2', time: '10:20-11:50', title: 'Normalgang 2', ubakPct: 20, archived: false },
      { id: '3', time: '10:20-11:50', title: 'Normalgang 3', ubakPct: 20, archived: false },
      { id: '4', time: '10:20-11:50', title: 'Normalgang 4', ubakPct: 20, archived: false },
      { id: '5', time: '09:00-12:00', title: 'Blokdag', ubakPct: 80, archived: false },
      { id: '6', time: '10:20-11:50', title: 'Aflyst dag', ubakPct: 100, cancelled: true, archived: false },
      { id: '7', time: '10:20-11:50', title: 'Bænk-idé', ubakPct: 100, benched: true, archived: false }
    ];
    // 4 x 1.5t @ 20% = 6t -> 1.2t UBAK; 1 x 3.0t @ 80% = 3t -> 2.4t UBAK
    // I alt: 3.6t / 9.0t = 40.0% (hvor uvægtet gennemsnit ville have været 32.0%)
    const summary = calculateLessonPlanWeightedUbak(lessons, { defaultUbakPct: 20 });
    expect(summary.activeCount).toBe(5);
    expect(summary.totalHours).toBe(9);
    expect(summary.ubakHours).toBe(3.6);
    expect(summary.weightedUbakPct).toBe(40);

    const eff = getEffectiveUbakPct({ ubakPct: 20, useLessonAvgUbak: true, lessons });
    expect(eff).toBe(40);
  });
});

describe('11. Dagligt mobil-opslag på Hjem & Lektionsplaner (src/domain/daily-lookup.js)', () => {
  it('grupperer dagens moduler kronologisk og vælger automatisk I dag på mobil (og Hele ugen på computer)', () => {
    const items = [
      {
        id: '2',
        kind: 'lesson',
        date: '2027-01-13',
        time: '14:00-15:30',
        courseTitle: 'Fodbold',
        color: '#0284c7',
        title: 'Eftermiddag',
        content: '',
        isCancelled: false
      },
      {
        id: '1',
        kind: 'lesson',
        date: '2027-01-13',
        time: '08:00-08:30',
        courseTitle: 'Connected',
        color: '#059669',
        title: 'Morgen',
        content: '',
        isCancelled: false
      },
      {
        id: '3',
        kind: 'lesson',
        date: '2027-01-15',
        time: '08:00-09:30',
        courseTitle: 'Fodbold',
        color: '#0284c7',
        title: 'Fredag',
        content: '',
        isCancelled: false
      }
    ];
    const groups = groupDailyAgendaItems(items, '2027-01-13');
    expect(groups).toHaveLength(2);
    expect(groups[0].isToday).toBe(true);
    expect(groups[0].items.map((i) => i.id)).toEqual(['1', '2']);
    expect(resolveInitialDayFilter(groups, '2027-01-13', true)).toBe('2027-01-13');
    expect(resolveInitialDayFilter(groups, '2027-01-13', false)).toBe('all');

    // Hvis i dag er tirsdag uden moduler, fokuserer mobil automatisk på næste undervisningsdag (onsdag)
    const groupsTue = groupDailyAgendaItems(items, '2027-01-12');
    expect(groupsTue[0].isNextUpcoming).toBe(true);
    expect(resolveInitialDayFilter(groupsTue, '2027-01-12', true)).toBe('2027-01-13');
  });

  it('finder dagens eller næste lektion på faget og filtrerer overståede gange fra i Kommende-visning', () => {
    const lessons = [
      { id: 'l1', date: '2027-01-11', time: '10:20-11:50', title: 'Overstået', archived: false },
      { id: 'l2', date: '2027-01-13', time: '14:00-15:30', title: 'I dag', archived: false },
      { id: 'l3', date: '2027-01-15', time: '08:00-09:30', title: 'Kommende', archived: false }
    ];
    expect(findFocusLessonInCourse(lessons, '2027-01-13')).toEqual({
      lessonId: 'l2',
      kind: 'today',
      date: '2027-01-13'
    });
    expect(findFocusLessonInCourse(lessons, '2027-01-12')).toEqual({
      lessonId: 'l2',
      kind: 'next',
      date: '2027-01-13'
    });

    const up = filterCourseLessonsForLookup(lessons, 'upcoming', '2027-01-13');
    expect(up.visible.map((l) => l.id)).toEqual(['l2', 'l3']);
    expect(up.hiddenPastCount).toBe(1);

    // Afsluttet fag falder automatisk tilbage til alle gange, så listen aldrig ser tom ud
    const finished = filterCourseLessonsForLookup(lessons, 'upcoming', '2027-06-30');
    expect(finished.visible).toHaveLength(3);
    expect(finished.hiddenPastCount).toBe(0);

    expect(getLocalTodayIso(new Date(2027, 0, 6, 9, 30))).toBe('2027-01-06');
  });
});

describe('12. Dato-først logik for temauger & rejser (ingen falske aflysninger ud fra ugenummer)', () => {
  it('markerer KUN de faktiske datoer i en delvis temauge (fx Folkemødet ons–lør aflyser IKKE man–tir i samme uge)', () => {
    const sem = {
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      holidays: [],
      weeks: [{ week: 24, kind: 'temauge', title: 'FOLKEMØDET' }],
      specialWeeks: [
        {
          id: 'sw-folkemode',
          week: 24,
          category: 'temauge',
          title: 'Uge 24 — Folkemødet på Bornholm',
          startDate: '2027-06-16',
          endDate: '2027-06-19',
          startTime: '06:00',
          endTime: '23:30'
        }
      ],
      baseSchedule: [],
      scheduleTemplates: []
    };
    const offering = { id: 'o-fm', title: 'Fodbold', group: 'idraet_b1', periodId: 'P3' };
    const lessons = [
      { id: 'l-mon24', date: '2027-06-14', time: '10:20-11:50', title: 'Mandag før Folkemødet' },
      { id: 'l-tue24', date: '2027-06-15', time: '14:00-15:30', title: 'Tirsdag før Folkemødet' },
      { id: 'l-wed24', date: '2027-06-16', time: '14:00-15:30', title: 'Onsdag på Folkemødet' }
    ];

    const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, lessons, { startWeek: 18, endWeek: 25 });
    expect(lessonAlerts.has('l-mon24')).toBe(false);
    expect(lessonAlerts.has('l-tue24')).toBe(false);
    expect(lessonAlerts.get('l-wed24')?.type).toBe('auto_cancelled');
    expect(lessonAlerts.get('l-wed24')?.source).toBe('specialuge');

    // Direkte domænetjek: dato-overlap over ugegrænse finder kun de faktiske overlappende forløb
    const u24Overlap = getSpecialWeeksCoveringIsoRange(sem.specialWeeks, '2027-06-14', '2027-06-20', 24);
    expect(u24Overlap).toHaveLength(1);
    const u23Overlap = getSpecialWeeksCoveringIsoRange(sem.specialWeeks, '2027-06-07', '2027-06-13', 23);
    expect(u23Overlap).toHaveLength(0);

    // Fallback: En udateret temauge i uge 15 dækker stadig hele ugen indtil datoer er sat
    const undatedCov = getSpecialWeekCoverageForDate(
      [
        { id: 'sw-nodate', week: 15, category: 'temauge', title: 'Udateret tema', startDate: '', endDate: '' }
      ],
      '2027-04-13',
      { start: 600, end: 690 },
      { week: 15, kind: 'temauge', title: 'Udateret tema' }
    );
    expect(undatedCov?.isDateBased).toBe(false);
    expect(undatedCov?.kind).toBe('temauge');
  });

  it('evaluerer den lovpligtige FFD-tjekliste gennem den delte domænemotor (src/domain/law-checklist.js)', () => {
    const seed = createInitialSeed();
    const f27 = seed.semesters.F2027;
    const comp = calculateCompliance(f27, seed.teachers);
    const report = evaluateLawChecklistReport(f27, comp);

    expect(report.totalCount).toBe(15);
    expect(report.section1.length).toBe(2);
    expect(report.section2.length).toBe(13);
    expect(report.items.find((i) => i.id === 'law-12')?.ok).toBe(true);
    expect(report.items.find((i) => i.id === 'law-15')?.ok).toBe(true);
    expect(report.items.find((i) => i.id === 'law-12')?.pdfRef).toContain('UBAK');
  });
});

describe('13. Side-om-side placering af overlappende skemabrikker (src/domain/schedule-layout.js)', () => {
  it('fordeler 2 og 3 overlappende brikker side om side, mens tilstødende tider får fuld bredde', () => {
    const layout = computeDayBlocksSideBySideLayout([
      { id: 'a', start: '09:00', end: '12:00', title: 'Hold A: Klatring' },
      { id: 'b', start: '09:00', end: '12:00', title: 'Hold B: Kajak' },
      { id: 'c', start: '12:00', end: '12:45', title: 'Frokost' },
      { id: 'd', start: '13:30', end: '15:30', title: 'Spor 1' },
      { id: 'e', start: '14:00', end: '15:00', title: 'Spor 2' },
      { id: 'f', start: '14:30', end: '16:00', title: 'Spor 3' }
    ]);

    // 2 overlappende brikker -> 50% / 50%
    expect(layout.get('a')).toMatchObject({
      colIndex: 0,
      totalCols: 2,
      leftPct: 0,
      widthPct: 50,
      isSideBySide: true
    });
    expect(layout.get('b')).toMatchObject({
      colIndex: 1,
      totalCols: 2,
      leftPct: 50,
      widthPct: 50,
      isSideBySide: true
    });

    // Tilstødende 12:00–12:45 overlapper ikke 09:00–12:00 -> 100% bredde
    expect(layout.get('c')).toMatchObject({ colIndex: 0, totalCols: 1, widthPct: 100, isSideBySide: false });
    expect(formatBlockHorizontalStyle(layout.get('c'), 2, 3)).toBe('left:2px;right:2px;');

    // 3 samtidige brikker -> 3 kolonner side om side
    expect(layout.get('d')?.totalCols).toBe(3);
    expect(layout.get('e')?.totalCols).toBe(3);
    expect(layout.get('f')?.totalCols).toBe(3);
    expect(formatBlockHorizontalStyle(layout.get('a'), 2, 2)).toContain('width:calc(50.0000%');
  });

  it('udvider colSpan over fri nabokolonne, når kun en del af tidsrummet har 3 kolonner', () => {
    const layout = computeDayBlocksSideBySideLayout([
      { id: 'long', start: '09:00', end: '12:00', title: 'Lang blok' },
      { id: 'top', start: '09:00', end: '10:00', title: 'Kort 1' },
      { id: 'bot1', start: '10:30', end: '12:00', title: 'Kort 2a' },
      { id: 'bot2', start: '10:30', end: '12:00', title: 'Kort 2b' }
    ]);
    // 3 kolonner i klyngen, men 'top' overlapper kun 'long' (kol 0), så 'top' udvider sig over kol 1 + 2 (colSpan = 2)
    expect(layout.get('long')).toMatchObject({ colIndex: 0, colSpan: 1, totalCols: 3 });
    expect(layout.get('top')).toMatchObject({ colIndex: 1, colSpan: 2, totalCols: 3 });
  });

  it('respekterer parallelWithNormal i annotateWeekDisruptions, mens aflysende forstyrrelser fortsat overskriver normalskemaet', () => {
    const base = [
      {
        id: 'b1',
        day: 'man',
        start: '10:20',
        end: '11:50',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 20
      }
    ];

    // 1) Parallelt element aflyser IKKE normalskemaet
    const parallelSched = annotateWeekDisruptions(
      [
        ...base,
        {
          id: 'p1',
          day: 'man',
          start: '10:20',
          end: '11:50',
          title: 'Valgfag (parallelt)',
          parallelWithNormal: true,
          isDisruption: false
        }
      ],
      base
    );
    expect(parallelSched.find((b) => b.id === 'b1')?._isOverwritten).toBeFalsy();
    expect(parallelSched.find((b) => b.id === 'p1')?._isDisruption).toBeFalsy();

    // 2) Forstyrrelse (aflyser normalskemaet) markerer fortsat grundskemabrikken som _isOverwritten
    const cancelSched = annotateWeekDisruptions(
      [
        ...base,
        { id: 'd1', day: 'man', start: '10:20', end: '11:50', title: '📣 Særarrangement', isDisruption: true }
      ],
      base
    );
    expect(cancelSched.find((b) => b.id === 'b1')?._isOverwritten).toBe(true);
    expect(cancelSched.find((b) => b.id === 'd1')?._overwrites).toHaveLength(1);
  });

  it('viser flyttede normalbrikker, staffOnly-møder og parallelle brikker side om side i normaluger uden at skjule hinanden', () => {
    const base = [
      { id: 'm5', day: 'man', start: '12:00', end: '12:30', title: 'Frokost', type: 'pause', ubakPct: 0 },
      { id: 'm6', day: 'man', start: '12:30', end: '13:00', title: 'Rengøring', type: 'samvaer', ubakPct: 0 },
      {
        id: 'm7',
        day: 'man',
        start: '14:00',
        end: '15:40',
        title: 'Inspirationsfag',
        type: 'undervisning',
        ubakPct: 50
      }
    ];

    const annotated = annotateWeekDisruptions(
      [
        ...base,
        // 1) Lærermøde (staffOnly) hen over Frokost & Rengøring må ALDRIG skjule elevernes brikker
        {
          id: 'pf1',
          day: 'man',
          start: '12:15',
          end: '13:15',
          title: 'PF-møde',
          staffOnly: true,
          isDisruption: true
        },
        // 2) Flyttet/ny fagbrik uden isDisruption:true skal ligge side om side med Inspirationsfag
        {
          id: 'extra1',
          day: 'man',
          start: '14:30',
          end: '16:00',
          title: 'Fagfordybelse',
          type: 'undervisning',
          ubakPct: 40
        },
        // 3) Parallel brik oven i en aktiv forstyrrelse må heller aldrig skjules
        {
          id: 'dis1',
          day: 'tir',
          start: '10:00',
          end: '11:50',
          title: 'Fest & Festkultur',
          isDisruption: true
        },
        {
          id: 'par1',
          day: 'tir',
          start: '10:20',
          end: '11:50',
          title: 'Idræt 2 (delhold)',
          isDisruption: false,
          parallelWithNormal: true
        }
      ],
      base
    );

    const visibleMon = annotated.filter(
      (b) => b.day === 'man' && !b._isOverwritten && !b._underDisruptionMeal
    );
    expect(visibleMon.map((b) => b.id)).toEqual(['m5', 'm6', 'm7', 'pf1', 'extra1']);

    const visibleTue = annotated.filter(
      (b) => b.day === 'tir' && !b._isOverwritten && !b._underDisruptionMeal
    );
    expect(visibleTue.map((b) => b.id)).toEqual(['dis1', 'par1']);
  });
});

describe('14. Delte ISO-dato-hjælpere & kontrastfarve (iso-date-utils & schedule-palette)', () => {
  it('parser og afviser ugyldige ISO-datoer, beregner ugenummer og parser klokkeslæt', () => {
    const dt = parseIsoUtc('2026-11-06');
    expect(dt).not.toBeNull();
    expect(formatUtcIso(dt)).toBe('2026-11-06');
    expect(getIsoWeekFromUtcDate(dt)).toBe(45);
    expect(parseIsoUtc('2027-02-30')).toBeNull();
    expect(parseHmToMinutes('08.30')).toBe(510);
    expect(parseHmToMinutes('25:99')).toBeNull();
  });

  it('beregner korrekt tekstkontrast for lyse og mørke skemafarver', () => {
    expect(computeContrastTextColor('#fef08a')).toBe('#0f172a');
    expect(computeContrastTextColor('#1d4ed8')).toBe('#ffffff');
    expect(computeContrastTextColor('')).toBe('#ffffff');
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

describe('16. Semesterkalender: 3-trins statusmodel, semester-interval & flerdages-spænd (v52)', () => {
  it('skelner skarpt mellem 💡 Forslag, 📅 Planlagt og ✅ Fastlagt (inkl. legacy tentative)', () => {
    expect(normalizeCalendarStatus('tentative', 'Evt. Galla')).toBe('proposal');
    expect(normalizeCalendarStatus('tentative', 'Fredericia + Danmarksindsamlingen?')).toBe('proposal');
    expect(normalizeCalendarStatus('tentative', 'Fælles fagdag')).toBe('planned');
    expect(normalizeCalendarStatus('planned', 'Idrætsdag')).toBe('planned');
    expect(normalizeCalendarStatus('confirmed', 'Introweekend')).toBe('confirmed');

    // Nyindtastning i tom celle starter som 'planned', medmindre '?' eller 'Evt.' indgår -> 'proposal'
    expect(inferTypedCalendarStatus('Musik på scenen', null)).toBe('planned');
    expect(inferTypedCalendarStatus('Evt. Musik på scenen?', null)).toBe('proposal');
    expect(
      inferTypedCalendarStatus('Musik på scenen', { title: 'Musik på scenen', status: 'confirmed' })
    ).toBe('confirmed');

    // 1-klik fremrykning: Forslag -> Planlagt -> Fastlagt
    expect(nextCalendarStatus('proposal')).toBe('planned');
    expect(nextCalendarStatus('planned')).toBe('confirmed');
    expect(nextCalendarStatus('confirmed')).toBe('confirmed');
  });

  it('udleder korrekt halvårs-interval fra det aktive semester', () => {
    const presets = [
      { id: 'E2026', start: '2026-08-01', end: '2026-12-31' },
      { id: 'F2027', start: '2027-01-01', end: '2027-06-30' }
    ];
    expect(
      inferSemesterCalendarRange({ id: 'E2026', startDate: '2026-08-09', endDate: '2026-12-19' }, presets)
    ).toEqual({
      presetId: 'E2026',
      startDate: '2026-08-01',
      endDate: '2026-12-31'
    });
    expect(
      inferSemesterCalendarRange({ id: 'CUSTOM', startDate: '2028-08-12', endDate: '2028-12-18' }, presets)
    ).toEqual({
      presetId: 'custom',
      startDate: '2028-08-01',
      endDate: '2028-12-31'
    });
  });

  it('finder sammenhængende flerdages-spænd, rydder rest-datoer ved forkortelse og tæller stadier', () => {
    const days = {
      '2027-02-05': {
        vih: { title: 'Aktivitetsweekend', status: 'confirmed' },
        vies: { title: 'Skolekomedie', status: 'confirmed' }
      },
      '2027-02-06': { vih: { title: 'Aktivitetsweekend', status: 'confirmed' } },
      '2027-02-07': { vih: { title: 'Aktivitetsweekend', status: 'confirmed' } },
      '2027-02-10': { vih: { title: 'Foredragsaften', status: 'planned' } },
      '2027-02-12': { vih: { title: 'Evt. Koncert?', status: 'proposal' } }
    };

    const span = detectContiguousEventSpan(days, '2027-02-06', 'vih');
    expect(span).toEqual({ origStartIso: '2027-02-05', origEndIso: '2027-02-07', dayCount: 3 });

    const orphans = computeOrphanedSpanDates('2027-02-05', '2027-02-07', '2027-02-05', '2027-02-06');
    expect(orphans).toEqual(['2027-02-07']);

    const sum = summarizeCalendarRangeStatuses(
      days,
      ['2027-02-05', '2027-02-06', '2027-02-07', '2027-02-10', '2027-02-12'],
      'vih',
      2
    );
    expect(sum.confirmedDays).toBe(3);
    expect(sum.confirmedEvents).toBe(1);
    expect(sum.plannedEvents).toBe(1);
    expect(sum.proposalEvents).toBe(1);
    expect(sum.unplacedDrawerCount).toBe(2);
    expect(sum.overlapDays).toBe(1);

    expect(computeQuickSpanDates('2027-02-05', 'weekend')).toEqual({
      startIso: '2027-02-05',
      endIso: '2027-02-07'
    });
  });
});

describe('17. To-vejs bro mellem Semesterkalender og Temauger, Særlige dage & Dagstyper (v53)', () => {
  it('fjerner uge-præfiks rent og finder live-koblinger til specialWeeks, offDays og skemabrikker', () => {
    expect(cleanSpecialWeekCalendarTitle('Uge 9 — Sportsrejse til Club La Santa')).toBe(
      'Sportsrejse til Club La Santa'
    );
    expect(cleanSpecialWeekCalendarTitle('Familiedag (Omlagt undervisningsdag)')).toBe(
      'Familiedag (Omlagt undervisningsdag)'
    );

    const sems = {
      F2027: {
        id: 'F2027',
        startDate: '2027-01-06',
        endDate: '2027-06-27',
        weeks: [
          {
            week: 7,
            kind: 'normal',
            offDays: { fre: { mode: 'off_day', label: 'Restitution fredag' } },
            overrideSchedule: [
              { id: 'blk-scene', day: 'tor', start: '19:30', end: '21:00', title: 'Musik på scenen' }
            ]
          },
          { week: 8, kind: 'normal', offDays: {} }
        ],
        specialWeeks: [
          {
            id: 'sw-familiedag',
            week: 16,
            category: 'saerlig_dag',
            icon: '⭐',
            title: 'Familiedag',
            startDate: '2027-04-22',
            endDate: '2027-04-22'
          }
        ]
      }
    };

    // 1) Særlig dag spejles live i kalenderen selv når kalendercellen er tom
    const swConn = resolveIsoPlanConnection(sems, '2027-04-22', null);
    expect(swConn.hasPlanLink).toBe(true);
    expect(swConn.kind).toBe('special_week');
    expect(swConn.specialWeekId).toBe('sw-familiedag');

    // 2) Fridag / Alternativt program spejles live fra ugens offDays
    const offConn = resolveIsoPlanConnection(sems, '2027-02-19', null);
    expect(offConn.hasPlanLink).toBe(true);
    expect(offConn.kind).toBe('day_mode');
    expect(offConn.label).toBe('Restitution fredag');

    // 3) Verificeret skemabrik skudt ned i ugeskemaet
    const blkConn = resolveIsoPlanConnection(sems, '2027-02-18', {
      title: 'Musik på scenen',
      category: 'scene_kultur',
      linkedPlan: { kind: 'schedule_block', semId: 'F2027', week: 7, blockId: 'blk-scene' }
    });
    expect(blkConn.hasPlanLink).toBe(true);
    expect(blkConn.kind).toBe('schedule_block');

    // 4) Fagdag på en hverdag i kalenderen UDEN skemakobling udløser needsPlanLinkHint
    const unlinkedFagdag = resolveIsoPlanConnection(sems, '2027-02-24', {
      title: 'Idrætsdag 1/2',
      category: 'fagdag',
      status: 'planned'
    });
    expect(unlinkedFagdag.hasPlanLink).toBe(false);
    expect(unlinkedFagdag.needsPlanLinkHint).toBe(true);
  });

  it('opsummerer Årskalender-synk og VIES/Kursus-aktivitet på en Temauge eller Særlig dag', () => {
    const sw = {
      id: 'sw-perf',
      week: 5,
      category: 'temauge',
      title: 'Uge 5 — Performanceuge',
      startDate: '2027-02-01',
      endDate: '2027-02-03'
    };
    const calDays = {
      '2027-02-01': { vih: { title: 'Performanceuge', status: 'confirmed' }, vies: { title: 'Teateruge' } },
      '2027-02-02': {
        vih: { title: 'Performanceuge', status: 'confirmed' },
        kursus: { title: 'Konference i hal' }
      },
      '2027-02-03': { vih: { title: 'Performanceuge', status: 'confirmed' }, coordNote: 'Foredragssal deles' }
    };

    const rep = summarizeSpecialWeekCalendarSync(sw, calDays, []);
    expect(rep.allSynced).toBe(true);
    expect(rep.vihSyncedCount).toBe(3);
    expect(rep.dominantStatus).toBe('confirmed');
    expect(rep.viesOverlaps).toHaveLength(1);
    expect(rep.kursusOverlaps).toHaveLength(1);
    expect(rep.coordNotes).toHaveLength(1);
  });
});

describe('18. Fællesskema + Spor med nedarvning på Rejseuger & Temauger (La Santa-modellen, v54)', () => {
  const commonLaSanta = [
    {
      id: 'cm-morgen',
      day: 'man',
      start: '08:30',
      end: '09:00',
      title: 'Morgensamling',
      type: 'samvaer',
      ubakPct: 100
    },
    {
      id: 'cm-frokost',
      day: 'man',
      start: '12:30',
      end: '13:15',
      title: 'Frokost',
      type: 'pause',
      ubakPct: 0
    },
    {
      id: 'cm-aften',
      day: 'man',
      start: '19:30',
      end: '21:00',
      title: 'Aftensamling & Fællessang',
      type: 'undervisning',
      ubakPct: 80
    }
  ];

  const subTracks = normalizeSpecialWeekSubTracks([
    {
      id: 'trk-bold',
      name: 'Boldspil',
      icon: '🏐',
      schedule: [
        {
          id: 'b-1',
          day: 'man',
          start: '09:30',
          end: '12:00',
          title: 'Beachvolley & Padel',
          type: 'undervisning',
          ubakPct: 30
        },
        {
          id: 'b-2',
          day: 'man',
          start: '14:00',
          end: '16:30',
          title: 'Turnering',
          type: 'undervisning',
          ubakPct: 40
        }
      ]
    },
    {
      id: 'trk-cykel',
      name: 'Cykling',
      icon: '🚴',
      excludedCommonIds: ['cm-frokost'],
      schedule: [
        {
          id: 'c-1',
          day: 'man',
          start: '09:15',
          end: '15:15',
          title: 'Lang bjergtur på Lanzarote',
          type: 'undervisning',
          ubakPct: 20
        }
      ]
    }
  ]);

  it('nedarver Fællesskemaets moduler på hvert spor, respekterer undtagelser og renser ved lagring', () => {
    const boldEffective = buildEffectiveSubTrackSchedule(commonLaSanta, subTracks[0]);
    expect(boldEffective).toHaveLength(5);
    expect(boldEffective[0].title).toBe('Morgensamling');
    expect(boldEffective[0]._isInheritedCommon).toBe(true);
    expect(boldEffective[1].title).toBe('Beachvolley & Padel');
    expect(boldEffective[4].title).toBe('Aftensamling & Fællessang');

    const cykelEffective = buildEffectiveSubTrackSchedule(commonLaSanta, subTracks[1]);
    expect(cykelEffective).toHaveLength(3);
    expect(cykelEffective.some((b) => b.title === 'Frokost')).toBe(false);
    expect(listExcludedCommonBlocks(commonLaSanta, subTracks[1]).map((b) => b.id)).toEqual(['cm-frokost']);

    const savedForCykel = stripInheritedBlocksForTrackSave(cykelEffective);
    expect(savedForCykel).toHaveLength(1);
    expect(savedForCykel[0].id).toBe('c-1');
    expect(savedForCykel[0]._subTrackId).toBeUndefined();
  });

  it('kombinerer alle spor til samlet overblik og beregner gennemsnit + worst-case elev-UBAK på tværs af spor', () => {
    const combined = buildCombinedAllTracksSchedule(commonLaSanta, subTracks);
    expect(combined).toHaveLength(6);
    expect(combined.some((b) => b.title.includes('🏐 Boldspil: Beachvolley & Padel'))).toBe(true);
    expect(combined.some((b) => b.title.includes('🚴 Cykling: Lang bjergtur'))).toBe(true);

    const sum = summarizeSubTracksHoursAndUbak(commonLaSanta, subTracks, (sched) =>
      computeVisualScheduleStats(sched)
    );
    expect(sum.hasTracks).toBe(true);
    expect(sum.trackSummaries).toHaveLength(2);
    expect(sum.trackSummaries[0].stats.hours).toBe(6.5);
    expect(sum.trackSummaries[1].stats.hours).toBe(7.5);
    expect(sum.avgHours).toBe(7);
    expect(sum.worstUbakPct).toBeLessThan(sum.trackSummaries[0].stats.ubakPct);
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

describe('20. Rene tidspunkter uden Morgen/Aften & Skemaeksempler med Spor-nedarvning (v57)', () => {
  it('formaterer dato- og tidsspænd helt rent uden Morgen/Sen aften-etiketter', () => {
    const span = formatSpecialDateTimeSpan({
      startDate: '2027-06-16',
      endDate: '2027-06-19',
      startTime: '06:00',
      endTime: '23:30'
    });
    expect(span).toBe('Ons 16/06 kl. 06:00 → Lør 19/06 kl. 23:30');
    expect(span).not.toContain('Morgen');
    expect(span).not.toContain('Sen aften');
  });

  it('lader under-spor nedarve live fra et valgt Fællesskema-eksempel (proposal)', () => {
    const proposalCommon = [
      {
        id: 'p-morg',
        day: 'ons',
        start: '08:15',
        end: '09:00',
        title: 'Fælles optakt (Eksempel B)',
        type: 'samvaer',
        ubakPct: 100
      }
    ];
    const track = {
      id: 'trk-debat',
      name: 'Debatspor',
      icon: '🎤',
      schedule: [
        {
          id: 'd-1',
          day: 'ons',
          start: '10:00',
          end: '12:00',
          title: 'Debat på hovedscenen',
          type: 'undervisning',
          ubakPct: 90
        }
      ],
      excludedCommonIds: []
    };
    const eff = buildEffectiveSubTrackSchedule(proposalCommon, track);
    expect(eff).toHaveLength(2);
    expect(eff[0].title).toBe('Fælles optakt (Eksempel B)');
    expect(eff[0]._isInheritedCommon).toBe(true);
    expect(eff[1].title).toBe('Debat på hovedscenen');
  });
});

describe('21. Kalender Multi-Toggle Filtre, Sommer (Jun–Aug) & Skoleårs-presets (v58)', () => {
  it('har Sommer 2027 fra 1. juni til 31. august samt hele skoleår 2026/2027 og 2027/2028', () => {
    const som27 = DEFAULT_CALENDAR_PRESETS.find((p) => p.id === 'SOM2027');
    expect(som27?.label).toBe('Sommer 2027');
    expect(som27?.start).toBe('2027-06-01');
    expect(som27?.end).toBe('2027-08-31');

    const sy2728 = DEFAULT_CALENDAR_PRESETS.find((p) => p.id === 'SY2728');
    expect(sy2728?.label).toBe('Hele 2027/2028');
    expect(sy2728?.start).toBe('2027-08-01');
    expect(sy2728?.end).toBe('2028-07-31');
  });

  it('lader brugeren toggle enkelte stadier og kategorier fra/til og tænder alt ved klik på Alle', () => {
    let fs = createAllOnCalendarFilterState();
    expect(isAllCalendarFiltersEnabled(fs)).toBe(true);

    // Sluk kun 'proposal' (Forslag) og kategorien 'personale'
    fs.enabledStages = /** @type {Array<'proposal' | 'planned' | 'confirmed'>} */ (
      toggleIdInFilterList(fs.enabledStages, 'proposal', ALL_STAGE_IDS)
    );
    fs.enabledCategories = toggleIdInFilterList(fs.enabledCategories, 'personale', ALL_CATEGORY_IDS);
    expect(isAllCalendarFiltersEnabled(fs)).toBe(false);

    // En fastlagt fællesskabs-begivenhed vises stadig
    expect(
      matchesMatrixMultiFilter({
        dObj: {},
        hol: '',
        track: 'vih',
        effectiveItem: { title: 'Fællesaften', category: 'faellesskab' },
        normStatus: 'confirmed',
        planConn: null,
        filterState: fs
      })
    ).toBe(true);

    // En personale-begivenhed og et forslag skjules
    expect(
      matchesMatrixMultiFilter({
        dObj: {},
        hol: '',
        track: 'vih',
        effectiveItem: { title: 'PF-møde', category: 'personale' },
        normStatus: 'confirmed',
        planConn: null,
        filterState: fs
      })
    ).toBe(false);
    expect(
      matchesMatrixMultiFilter({
        dObj: {},
        hol: '',
        track: 'vih',
        effectiveItem: { title: 'Evt. Koncert?', category: 'scene_kultur' },
        normStatus: 'proposal',
        planConn: null,
        filterState: fs
      })
    ).toBe(false);

    // Klik på 'Alle' tænder samtlige stadier og kategorier igen
    fs = resetAllCalendarFiltersOn(fs);
    expect(isAllCalendarFiltersEnabled(fs)).toBe(true);
    expect(fs.enabledStages).toEqual(ALL_STAGE_IDS);
    expect(fs.enabledCategories).toEqual(ALL_CATEGORY_IDS);
  });
});

describe('22. Kompakt Kalender-stepper, Multi-User Sync på tværs af versioner & Universel Papirkurv (v59)', () => {
  it('bygger kompakte E26/F27 semesterpar, skifter mellem 1/3/6/12 mdr og bladrer frem/tilbage med pilene', () => {
    const pairE26 = buildCompactSemesterPairPresets({ id: 'E2026', startDate: '2026-08-09' });
    expect(pairE26.map((p) => p.label)).toEqual(['E26', 'F27', 'E27', 'F28']);
    expect(pairE26[0].start).toBe('2026-08-01');
    expect(pairE26[1].start).toBe('2027-01-01');

    const pairF27 = buildCompactSemesterPairPresets({ id: 'F2027', startDate: '2027-01-06' });
    expect(pairF27.map((p) => p.label)).toEqual(['F27', 'E27', 'F28', 'E28']);

    const span3 = applyCalendarMonthSpan('2027-01-01', 3);
    expect(span3).toEqual({ startDate: '2027-01-01', endDate: '2027-03-31', monthsCount: 3 });
    expect(detectActiveCalendarMonthSpan('2027-01-01', '2027-03-31')).toBe(3);

    const nextQ = shiftCalendarDateRangeBySpan('2027-01-01', '2027-03-31', 1);
    expect(nextQ).toEqual({ startDate: '2027-04-01', endDate: '2027-06-30' });
    const prevQ = shiftCalendarDateRangeBySpan('2027-04-01', '2027-06-30', -1);
    expect(prevQ).toEqual({ startDate: '2027-01-01', endDate: '2027-03-31' });
  });

  it('fletter samtidig redigering af description, practiceStories og forskellige spor på samme rejseuge uden datatab', () => {
    // To kolleger redigerer hhv. description og en ny praksisfortælling på samme fag
    const remoteCourse = {
      id: 'o1',
      title: 'Fodbold',
      updatedAt: '2027-01-10T10:00:00Z',
      description: '<p>Ny fagbeskrivelse fra Kollega A</p>',
      fieldTimestamps: { description: '2027-01-10T10:00:00Z' },
      practiceStories: [
        { id: 'ps-1', title: 'Historie 1', content: '<p>A</p>', updatedAt: '2027-01-09T08:00:00Z' }
      ],
      lessons: [{ id: 'l1', date: '2027-01-12', title: 'Afleveringer', updatedAt: '2027-01-10T10:00:00Z' }]
    };
    const localCourse = {
      id: 'o1',
      title: 'Fodbold',
      updatedAt: '2027-01-10T10:01:00Z',
      description: '<p>Gammel beskrivelse hos B</p>',
      fieldTimestamps: { description: '2027-01-08T08:00:00Z', practiceStories: '2027-01-10T10:01:00Z' },
      practiceStories: [
        { id: 'ps-1', title: 'Historie 1', content: '<p>A</p>', updatedAt: '2027-01-09T08:00:00Z' },
        {
          id: 'ps-2',
          title: 'Historie 2 fra Kollega B',
          content: '<p>B</p>',
          updatedAt: '2027-01-10T10:01:00Z'
        }
      ],
      lessons: [{ id: 'l1', date: '2027-01-12', title: 'Afleveringer', updatedAt: '2027-01-10T10:00:00Z' }]
    };

    const mergedCourse = mergeCourseGranular(remoteCourse, localCourse);
    expect(mergedCourse.description).toBe('<p>Ny fagbeskrivelse fra Kollega A</p>');
    expect(mergedCourse.practiceStories).toHaveLength(2);

    // To kolleger redigerer hvert sit spor (Boldspil vs. Cykling) på La Santa samtidig
    const remoteSw = {
      id: 'sw-lasanta',
      week: 9,
      title: 'La Santa',
      updatedAt: '2027-01-10T10:02:00Z',
      subTracks: [
        {
          id: 'trk-bold',
          name: 'Boldspil',
          updatedAt: '2027-01-10T10:02:00Z',
          schedule: [{ id: 'b1', title: 'Beachvolley' }]
        },
        { id: 'trk-cykel', name: 'Cykling', updatedAt: '2027-01-10T09:00:00Z', schedule: [] }
      ]
    };
    const localSw = {
      id: 'sw-lasanta',
      week: 9,
      title: 'La Santa',
      updatedAt: '2027-01-10T10:03:00Z',
      subTracks: [
        { id: 'trk-bold', name: 'Boldspil', updatedAt: '2027-01-10T09:00:00Z', schedule: [] },
        {
          id: 'trk-cykel',
          name: 'Cykling',
          updatedAt: '2027-01-10T10:03:00Z',
          schedule: [{ id: 'c1', title: 'Bjergtur' }]
        }
      ]
    };
    const mergedSw = mergeSpecialWeekGranular(remoteSw, localSw);
    expect(mergedSw.subTracks.find((t) => t.id === 'trk-bold')?.schedule).toHaveLength(1);
    expect(mergedSw.subTracks.find((t) => t.id === 'trk-cykel')?.schedule).toHaveLength(1);
  });

  it('bevarer ukendte fremtidige felter og højeste schemaVersion når en ældre klient synkroniserer, samt håndterer Papirkurv', () => {
    expect(compareClientVersions('4.20.0', '4.19.0')).toBeGreaterThan(0);

    const newerCloudSem = {
      id: 'F2027',
      title: 'Forår 2027',
      schemaVersion: 45,
      futureFeatureConfig: { enabled: true },
      metaUpdatedAt: '2027-01-10T09:00:00Z',
      weeks: [{ week: 2, updatedAt: '2027-01-10T09:00:00Z', futureWeekFlag: 'keep-me' }]
    };
    const olderClientLocalSem = {
      id: 'F2027',
      title: 'Forår 2027 (rettet af ældre fane)',
      schemaVersion: 40,
      metaUpdatedAt: '2027-01-10T10:00:00Z',
      weeks: [{ week: 2, updatedAt: '2027-01-10T10:00:00Z', notes: 'Ny note' }]
    };

    const mergedSem = mergeSemesterMetaGranular(newerCloudSem, olderClientLocalSem);
    expect(mergedSem.title).toBe('Forår 2027 (rettet af ældre fane)');
    expect(mergedSem.schemaVersion).toBe(45);
    expect(mergedSem.futureFeatureConfig).toEqual({ enabled: true });
    expect(mergedSem.weeks[0].futureWeekFlag).toBe('keep-me');
    expect(mergedSem.weeks[0].notes).toBe('Ny note');

    // Papirkurv optagelse, fletning & tombstone-rydning ved gendannelse
    const host = { deletedIds: { 'sw-1': '2027-01-10T10:00:00Z' }, trashBin: [] };
    const tr = recordTrashItem(host, {
      kind: 'special_week',
      title: 'Folkemødet',
      payload: { id: 'sw-1' },
      userMeta: { email: 'lars@vih.dk', name: 'Lars Olesen', initials: 'LO' }
    });
    expect(host.trashBin).toHaveLength(1);
    expect(mergeTrashBinsGranular([], host.trashBin, {})).toHaveLength(1);

    clearTombstoneForRestore(host, 'sw-1');
    expect(host.deletedIds['sw-1']).toBeUndefined();
    expect(tr?.kindLabel).toContain('Temauge');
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

describe('24. Korte Højskolekurser: Krydsskema, Fælles ugeramme, Årsrammer, Ministerie-tjekliste & 3 QR-profiler (v61)', () => {
  it('beregner Krydsskema med 90-minutters netto-krav, fratrækker måltidspauser og summerer 2 halve grænsedage til 1 hel dag', () => {
    const cols = [
      { key: 'd_2027-07-03', label: 'Lør 03/07', isoDate: '2027-07-03' },
      { key: 'd_2027-07-04', label: 'Søn 04/07', isoDate: '2027-07-04' },
      { key: 'd_2027-07-05', label: 'Man 05/07', isoDate: '2027-07-05' },
      { key: 'd_2027-07-06', label: 'Tir 06/07', isoDate: '2027-07-06' },
      { key: 'd_2027-07-07', label: 'Ons 07/07', isoDate: '2027-07-07' }
    ];
    const sched = [
      // Lørdag ankomstdag: 19:00-20:45 = 105 min aften (>= 90m -> 1 kryds på grænsedag = 0,5 dag)
      {
        id: 's1',
        day: 'd_2027-07-03',
        start: '19:00',
        end: '20:45',
        title: 'Velkomst',
        type: 'undervisning',
        ubakPct: 100
      },
      // Søndag: Formiddag 09:00-12:00 (180m) + Eftermiddag 13:00-15:00 med indlejret 45m pause (kun 75m netto -> udløser IKKE eftermiddagskryds!) + Aften 19:30-21:00 (90m -> kryds!) => 2 krydser = 1,0 dag
      {
        id: 's2',
        day: 'd_2027-07-04',
        start: '09:00',
        end: '12:00',
        title: 'Formiddag',
        type: 'undervisning',
        ubakPct: 50
      },
      {
        id: 's3p',
        day: 'd_2027-07-04',
        start: '13:30',
        end: '14:15',
        title: 'Kaffepause',
        type: 'pause',
        ubakPct: 0
      },
      {
        id: 's3',
        day: 'd_2027-07-04',
        start: '13:00',
        end: '15:00',
        title: 'Kort ekskursion',
        type: 'undervisning',
        ubakPct: 50
      },
      {
        id: 's4',
        day: 'd_2027-07-04',
        start: '19:30',
        end: '21:00',
        title: 'Højskoleaften',
        type: 'samvaer',
        ubakPct: 100
      },
      // Mandag & Tirsdag: fulde dage (2 krydser hver)
      {
        id: 'm1',
        day: 'd_2027-07-05',
        start: '09:00',
        end: '12:00',
        title: 'M-AM',
        type: 'undervisning',
        ubakPct: 60
      },
      {
        id: 'm2',
        day: 'd_2027-07-05',
        start: '14:00',
        end: '16:30',
        title: 'M-PM',
        type: 'undervisning',
        ubakPct: 60
      },
      {
        id: 't1',
        day: 'd_2027-07-06',
        start: '09:00',
        end: '12:00',
        title: 'T-AM',
        type: 'undervisning',
        ubakPct: 60
      },
      {
        id: 't2',
        day: 'd_2027-07-06',
        start: '14:00',
        end: '16:30',
        title: 'T-PM',
        type: 'undervisning',
        ubakPct: 60
      },
      // Onsdag afrejsedag: 08:30-10:15 = 105 min formiddag (1 kryds på grænsedag = 0,5 dag)
      {
        id: 'o1',
        day: 'd_2027-07-07',
        start: '08:30',
        end: '10:15',
        title: 'Afrunding',
        type: 'undervisning',
        ubakPct: 100
      }
    ];

    const kr = evaluateKrydsskemaForSchedule(sched, cols);
    expect(kr.dayRows[0].dayCredit).toBe(0.5);
    expect(kr.dayRows[1].afternoonMin).toBe(75);
    expect(kr.dayRows[1].afternoonCross).toBe(false);
    expect(kr.dayRows[1].eveningCross).toBe(true);
    expect(kr.dayRows[1].dayCredit).toBe(1);
    expect(kr.dayRows[4].dayCredit).toBe(0.5);
    // 3 fulde dage + 2 halve grænsedage = 4 hele undervisningsdage!
    expect(kr.fullDaysOnly).toBe(3);
    expect(kr.halfDaysCount).toBe(2);
    expect(kr.effectiveTeachingDays).toBe(4);
  });

  it('evaluerer Uge 27 Outdoor & Familiehøjskole (inkl. Fælles ugeramme, Voksen-/Børnespor, årsramme-overstyring & 3 QR-profiler)', () => {
    const seed = createInitialSeed();
    const annualPlans = createInitialAnnualPlans();
    const shortYears = createInitialShortCourseYears(annualPlans);
    const y2627 = shortYears['2026/2027'];

    const outdoor = y2627.courses.find((c) => c.annualCourseId === 'ap-som27-outdoor');
    const fam1 = y2627.courses.find((c) => c.annualCourseId === 'ap-som27-fam1');
    expect(outdoor).toBeTruthy();
    expect(fam1).toBeTruthy();

    const outComp = evaluateShortCourseCompliance(outdoor, y2627, seed.teachers);
    expect(outComp.courseDays).toBe(7);
    expect(outComp.subsidyWeeks).toBe(1);
    expect(outComp.hoursOk).toBe(true);
    expect(outComp.daysOk).toBe(true);
    expect(outComp.ubakOk).toBe(true);
    expect(outComp.allReadyForMinistry).toBe(true);

    const famComp = evaluateShortCourseCompliance(fam1, y2627, seed.teachers);
    expect(famComp.trackReports).toHaveLength(2);
    expect(famComp.allReadyForMinistry).toBe(true);

    // Overstyring af ét årsramme-afsnit på enkeltkursus
    const withOverride = {
      ...outdoor,
      docOverrides: {
        teachingLanguage: '<p>Undervisningen foregår på <strong>engelsk og dansk</strong>.</p>'
      }
    };
    const docs = resolveEffectiveShortCourseDocs(y2627, withOverride);
    expect(docs.find((d) => d.key === 'teachingLanguage')?.isOverridden).toBe(true);
    expect(docs.find((d) => d.key === 'purposeAndValues')?.isOverridden).toBe(false);

    // 3 offentlige QR-/delingsprofiler (fjerner interne noter og rå e-mails)
    const shareReadyCourse = {
      ...fam1,
      internalNotes: 'HEMMELIG INTERN SOMMERNOTE',
      shares: {
        schedule: { enabled: true, shareId: 'sh_sc_sched_test' },
        lessons: { enabled: true, shareId: 'sh_sc_less_test' },
        ministry: { enabled: true, shareId: 'sh_sc_min_test' }
      }
    };
    for (const pKey of /** @type {const} */ (['schedule', 'lessons', 'ministry'])) {
      const pub = buildPublicShortCourseShareDoc(y2627, shareReadyCourse, pKey, seed.teachers, {
        shortCode: 'VIH'
      });
      const json = JSON.stringify(pub);
      expect(pub).toBeTruthy();
      expect(json).not.toContain('HEMMELIG INTERN SOMMERNOTE');
      expect(json).not.toContain('dina@vih.dk');
    }

    const yrSummary = summarizeShortCourseYearOverview(
      y2627,
      seed.teachers,
      seed.semesters,
      annualPlans['2026/2027']
    );
    expect(yrSummary.totalCourses).toBe(7);
    expect(yrSummary.readyCount).toBeGreaterThanOrEqual(2);
    expect(yrSummary.combinedLawOk).toBe(true);
  });
});

describe('25. Smart Skema-tekst Import, 2-vejs Eksport & AI-Prompt Generator (v62)', () => {
  const summerCols = [
    { key: 'd_2027-07-03', label: 'Lør 03/07', isoDate: '2027-07-03' },
    { key: 'd_2027-07-04', label: 'Søn 04/07', isoDate: '2027-07-04' },
    { key: 'd_2027-07-05', label: 'Man 05/07', isoDate: '2027-07-05' },
    { key: 'd_2027-07-06', label: 'Tir 06/07', isoDate: '2027-07-06' },
    { key: 'd_2027-07-07', label: 'Ons 07/07', isoDate: '2027-07-07' },
    { key: 'd_2027-07-08', label: 'Tor 08/07', isoDate: '2027-07-08' },
    { key: 'd_2027-07-09', label: 'Fre 09/07', isoDate: '2027-07-09' }
  ];
  const teachers = [
    { id: 'soren@vih.dk', name: 'Søren Sinnbeck', initials: 'SS' },
    { id: 'thomas@vih.dk', name: 'Thomas Gejl', initials: 'TG' },
    { id: 'dina@vih.dk', name: 'Dina Knudsen', initials: 'DK' }
  ];

  it('opløser både enkeltdage, datoer (3/7) og dags-intervaller (Søndag-Torsdag, Alle dage) til de rette kolonner', () => {
    expect(resolveDayHeaderToKeys('Lørdag 3/7', summerCols)).toEqual(['d_2027-07-03']);
    expect(resolveDayHeaderToKeys('Søndag-Torsdag', summerCols)).toEqual([
      'd_2027-07-04',
      'd_2027-07-05',
      'd_2027-07-06',
      'd_2027-07-07',
      'd_2027-07-08'
    ]);
    expect(resolveDayHeaderToKeys('Mandag, Onsdag', summerCols)).toEqual(['d_2027-07-05', 'd_2027-07-07']);
    expect(resolveDayHeaderToKeys('Alle dage', summerCols)).toHaveLength(7);
  });

  it('parser tider, auto-genkender måltider, læser valgfrie | detaljer og opdeler [Fælles] + [Spor: ...] korrekt', () => {
    const raw = `
      [Fælles]
      Søndag-Torsdag
      07:45-08:30 Morgenmad
      8.30 - 9.15 Morgensamling & Fællessang | 100% | @SS,DK | 📍 Foredragssalen | Dagens oplæg og højskolesang.

      Lørdag 3/7
      19:15-21:15 Velkomst & rundvisning | 100% | @SS | Introduktion til ugen.

      [Spor: Voksne]
      Søndag 4/7
      09:30-12:00 Vandring i Ådalen | 55% | @TG | 📍 Ådalen | Natursyn og fællesskab i bevægelse.

      [Spor: Børn 6-15 år]
      Søndag 4/7
      09:30-12:00 Motorik, bold & leg | 50% | @DK | Idrætsglæde og venskaber.
    `;

    const res = parseSmartScheduleText(raw, {
      daysList: summerCols,
      teachersList: teachers,
      mode: 'special'
    });

    expect(res.warnings).toHaveLength(0);
    // 5 morgenmad + 5 morgensamling + 1 velkomst = 11 fællesmoduler
    expect(res.commonBlocks).toHaveLength(11);
    expect(res.hasTracks).toBe(true);
    expect(res.tracks).toHaveLength(2);
    expect(res.tracks[0].name).toBe('Voksne');
    expect(res.tracks[0].icon).toBe('🧑');
    expect(res.tracks[1].icon).toBe('🧒');

    const breakfast = res.commonBlocks.find((b) => b.title === 'Morgenmad');
    expect(breakfast?.type).toBe('pause');
    expect(breakfast?.ubakPct).toBe(0);

    const ms = res.commonBlocks.find((b) => b.title.includes('Morgensamling'));
    expect(ms?.start).toBe('08:30');
    expect(ms?.end).toBe('09:15');
    expect(ms?.ubakPct).toBe(100);
    expect(ms?.teachers).toEqual(['soren@vih.dk', 'dina@vih.dk']);
    expect(ms?.note).toBe('Foredragssalen');
    expect(ms?.content).toBe('Dagens oplæg og højskolesang.');

    // Round-trip eksport til Smart Skema-tekst og tilbage igen
    const exported = serializeScheduleToSmartText({
      schedule: res.commonBlocks,
      subTracks: res.tracks,
      daysList: summerCols,
      teachersList: teachers
    });
    expect(exported).toContain('[Fælles]');
    expect(exported).toContain('[Spor: 🧑 Voksne]');
    expect(exported).toContain('@SS,DK');

    const reparsed = parseSmartScheduleText(exported, {
      daysList: summerCols,
      teachersList: teachers
    });
    expect(reparsed.totalModulesCount).toBe(res.totalModulesCount);
    expect(reparsed.tracks).toHaveLength(2);

    // AI-prompt indeholder både datoer og lærerinitialer
    const promptTxt = buildScheduleAiPromptText({
      title: 'Familiehøjskole Uge 27',
      daysList: summerCols,
      teachersList: teachers
    });
    expect(promptTxt).toContain('Lør 03/07');
    expect(promptTxt).toContain('SS (Søren)');
  });
});

describe('26. Produktions- & Skaleringshærdning: Presence-stier, Slank TrashBin, Granulær Skema-/Tekst-sync & O(1) Kalender-indeks (v63)', () => {
  it('router Presence-dokumenter sikkert både for F2027 og skoleår med skråstreg (2026/2027)', () => {
    expect(resolvePresenceFirestoreTarget('F2027')).toEqual({
      rootCol: 'semesters',
      docKey: 'F2027'
    });
    expect(resolvePresenceFirestoreTarget('2026/2027')).toEqual({
      rootCol: 'shortCourseYears',
      docKey: '2026_2027'
    });
    expect(resolvePresenceFirestoreTarget('')).toBeNull();
  });

  it('fjerner tunge payloads fra trashBin på topdokumenter (< 1 MiB garanti) og bevarer metadata', () => {
    const host = { trashBin: [] };
    recordTrashItem(host, {
      kind: 'short_course',
      title: 'Outdoor Uge 27',
      subtitle: 'Sommerkurser 2027',
      payload: { hugeArray: new Array(200).fill('x'.repeat(100)) }
    });
    const slim = stripTrashPayloadsForDoc(host.trashBin);
    expect(slim).toHaveLength(1);
    expect(slim[0].title).toBe('Outdoor Uge 27');
    expect(slim[0].payload).toBeUndefined();
    expect(slim[0].hasExternalPayload).toBe(true);
  });

  it('fletter samtidig redigering af skemabrikker og kursusbeskrivelse på både Temauger og Korte kurser uden datatab', () => {
    // Lærer A opdaterer skemaet kl. 10:02, mens Lærer B opdaterer kursusbeskrivelsen (overviewHtml) kl. 10:03
    const remoteScFromTeacherA = {
      id: 'sc-outdoor',
      title: 'Outdoor & Adventure',
      overviewHtml: '<p>Gammel beskrivelse</p>',
      schedule: [
        {
          id: 'b1',
          day: 'd_2027-07-04',
          start: '09:30',
          end: '12:00',
          title: 'Kajak på fjorden',
          updatedAt: '2027-05-01T10:02:00Z'
        },
        {
          id: 'b2',
          day: 'd_2027-07-04',
          start: '14:00',
          end: '16:30',
          title: 'Klatring i skoven',
          updatedAt: '2027-05-01T10:02:00Z'
        }
      ],
      fieldTimestamps: {
        overviewHtml: '2027-05-01T09:00:00Z',
        schedule: '2027-05-01T10:02:00Z',
        meta: '2027-05-01T09:00:00Z'
      },
      updatedAt: '2027-05-01T10:02:00Z'
    };

    const localScFromTeacherB = {
      id: 'sc-outdoor',
      title: 'Outdoor & Adventure',
      overviewHtml: '<p>Ny opdateret UBAK-beskrivelse fra Lærer B</p>',
      schedule: [
        {
          id: 'b1',
          day: 'd_2027-07-04',
          start: '09:30',
          end: '12:00',
          title: 'Gammel b1',
          updatedAt: '2027-05-01T09:00:00Z'
        }
      ],
      fieldTimestamps: {
        overviewHtml: '2027-05-01T10:03:00Z',
        schedule: '2027-05-01T09:00:00Z',
        meta: '2027-05-01T09:00:00Z'
      },
      updatedAt: '2027-05-01T10:03:00Z'
    };

    const mergedSc = mergeSingleShortCourseGranular(remoteScFromTeacherA, localScFromTeacherB);
    expect(mergedSc.overviewHtml).toContain('Ny opdateret UBAK-beskrivelse fra Lærer B');
    expect(mergedSc.schedule).toHaveLength(2);
    expect(mergedSc.schedule.find((b) => b.id === 'b1')?.title).toBe('Kajak på fjorden');
    expect(mergedSc.schedule.find((b) => b.id === 'b2')?.title).toBe('Klatring i skoven');

    // Samme garanti på SpecialWeek + yearDocsTimestamps på ShortCourseYear
    const mergedSw = mergeSpecialWeekGranular(
      {
        id: 'sw1',
        purpose: '<p>Ny formålstekst</p>',
        schedule: [{ id: 'm1', title: 'Gammel', updatedAt: '2027-05-01T09:00:00Z' }],
        fieldTimestamps: { purpose: '2027-05-01T10:05:00Z', schedule: '2027-05-01T09:00:00Z' },
        updatedAt: '2027-05-01T10:05:00Z'
      },
      {
        id: 'sw1',
        purpose: '<p>Gammel</p>',
        schedule: [
          { id: 'm1', title: 'Ny skemabrik', updatedAt: '2027-05-01T10:04:00Z' },
          { id: 'm2', title: 'Ekstra modul', updatedAt: '2027-05-01T10:04:00Z' }
        ],
        fieldTimestamps: { purpose: '2027-05-01T09:00:00Z', schedule: '2027-05-01T10:04:00Z' },
        updatedAt: '2027-05-01T10:04:00Z'
      }
    );
    expect(mergedSw.purpose).toBe('<p>Ny formålstekst</p>');
    expect(mergedSw.schedule).toHaveLength(2);
    expect(mergedSw.schedule.find((b) => b.id === 'm1')?.title).toBe('Ny skemabrik');

    const mergedYr = mergeShortCourseYearGranular(
      {
        id: '2026/2027',
        yearDocs: { purposeAndValues: 'A-ny', teachingLanguage: 'Dansk-gammel' },
        yearDocsTimestamps: {
          purposeAndValues: '2027-05-01T11:00:00Z',
          teachingLanguage: '2027-05-01T08:00:00Z'
        },
        courses: [],
        updatedAt: '2027-05-01T11:00:00Z'
      },
      {
        id: '2026/2027',
        yearDocs: { purposeAndValues: 'A-gammel', teachingLanguage: 'Dansk & Engelsk' },
        yearDocsTimestamps: {
          purposeAndValues: '2027-05-01T08:00:00Z',
          teachingLanguage: '2027-05-01T11:02:00Z'
        },
        courses: [],
        updatedAt: '2027-05-01T11:02:00Z'
      }
    );
    expect(mergedYr.yearDocs.purposeAndValues).toBe('A-ny');
    expect(mergedYr.yearDocs.teachingLanguage).toBe('Dansk & Engelsk');
  });

  it('giver identisk resultat med præ-bygget O(1) createCalendarPlanBridgeIndex som direkte opslag', () => {
    const seed = createInitialSeed();
    const idx = createCalendarPlanBridgeIndex(seed.semesters);
    const direct = resolveIsoPlanConnection(seed.semesters, '2027-03-01', null);
    const indexed = resolveIsoPlanConnection(idx, '2027-03-01', null);
    expect(indexed).toEqual(direct);
  });
});

describe('27. Skemamigrering (v40 -> v41+) med mange fagrevisioner samt ikke-F2027 aktivt semester (v64)', () => {
  it('migrerer eksisterende lokale data med >40 revisioner uden ReferenceError og fungerer også når kun E2026 er i RAM', () => {
    const seed = createInitialSeed();
    const seedsBundle = {
      createInitialSeed,
      createInitialMasterCalendar
    };

    // 1) Eksisterende F2027 med 45 auto-revisioner på et fag (udløste tidligere MAX_REVISIONS_PER_COURSE ReferenceError)
    const fakeRevs = Array.from({ length: 45 }, (_, idx) => ({
      id: `rev-${idx}`,
      at: `2026-11-${String((idx % 28) + 1).padStart(2, '0')}T10:00:00Z`,
      kind: 'auto',
      note: `Rettelse ${idx}`
    }));
    const rawF27State = {
      schemaVersion: 40,
      settings: seed.settings,
      teachers: seed.teachers,
      semesters: {
        F2027: {
          ...seed.semesters.F2027,
          offerings: seed.semesters.F2027.offerings.map((o, i) =>
            i === 0 ? { ...o, revisions: fakeRevs } : o
          )
        }
      }
    };

    const migratedF27 = migrateAndNormalizeState(rawF27State, seedsBundle);
    expect(migratedF27.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migratedF27.semesters.F2027.offerings[0].revisions.length).toBeLessThanOrEqual(32);

    // 2) Lazy-loaded opstart hvor kun E2026 (og IKKE F2027) ligger i semesters-mappet under migreringen
    const e26Clone = {
      ...JSON.parse(JSON.stringify(seed.semesters.F2027)),
      id: 'E2026',
      title: 'Efterårskursus 2026'
    };
    const rawE26Only = {
      schemaVersion: 40,
      settings: seed.settings,
      teachers: seed.teachers,
      semesters: { E2026: e26Clone }
    };

    const migratedE26 = migrateAndNormalizeState(rawE26Only, seedsBundle);
    expect(migratedE26.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migratedE26.semesters.E2026.id).toBe('E2026');
    expect(migratedE26.shortCourseYears['2026/2027']).toBeTruthy();
  });
});

describe('28. Tværgående Min Hverdag Statusmotor, Tidsvægtning, Rykkerliste & Initial-matching (v65)', () => {
  const sampleTeachers = [
    { id: 'lars@vih.dk', name: 'Lars Olesen', initials: 'LO', employment: 'fast', role: 'admin' },
    { id: 'mette@vih.dk', name: 'Mette Bjerre', initials: 'MB', employment: 'fast', role: 'teacher' }
  ];

  it('matcher undervisere på både initialer (E2026-import) og e-mail i timeregnskab og brugeropslag', () => {
    const e2026 = {
      id: 'E2026',
      title: 'Efterårskursus 2026',
      offerings: [
        {
          id: 'cops',
          title: 'COPS',
          group: 'idraet_b1',
          periodId: 'P4',
          plannedHours: 28,
          teachers: ['LO', 'MB']
        }
      ]
    };
    const tb = calculateTeacherHoursBreakdown(e2026, sampleTeachers);
    expect(tb.perTeacherMap.get('lars@vih.dk')?.hours).toBe(14);
    expect(tb.perTeacherMap.get('mette@vih.dk')?.courses.length).toBe(1);
    expect(teacherTokensMatchUser(['LO'], sampleTeachers[0])).toBe(true);
    expect(teacherTokensMatchUser(['LARS@VIH.DK'], sampleTeachers[0])).toBe(true);
  });

  it('vægter afsluttede fagperioder som overdue, respekterer isClosed og genererer rykkertekst pr. lærer', () => {
    const openPastSem = {
      id: 'E2026',
      title: 'Efterårskursus 2026',
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      periods: [{ id: 'P4', name: 'Periode 4', startDate: '2026-08-10', endDate: '2026-10-11' }],
      weeks: [{ week: 33, kind: 'normal', title: 'NORMAL' }],
      offerings: [
        {
          id: 'fit',
          title: 'Fitness 360',
          group: 'idraet_b1',
          periodId: 'P4',
          teachers: ['MB'],
          purpose: '<p>Styrke og bevægelsesglæde i fællesskab på højskolen.</p>',
          ubakExamples: '',
          practiceStory: '',
          lessons: [{ id: 'l1', date: '2026-08-12', title: 'Opstart' }]
        }
      ],
      specialWeeks: []
    };
    const closedOldSem = {
      ...openPastSem,
      id: 'E2025',
      isClosed: true
    };

    expect(isPlanClosed(closedOldSem, '2026-12-26')).toBe(true);
    expect(isPlanClosed(openPastSem, '2026-12-26')).toBe(false);
    expect(classifyTimelineUrgency('2026-08-10', '2026-10-11', '2026-12-26')).toBe('overdue');

    const status = evaluateCrossPlanPulseStatus({
      semesters: [openPastSem, closedOldSem],
      shortCourseYears: [],
      teachersList: sampleTeachers,
      user: sampleTeachers[1],
      isAdmin: true,
      activeSem: openPastSem,
      focusWeek: 33,
      nextWeek: 34,
      todayIso: '2026-12-26'
    });

    expect(status.myOverdueCount).toBe(1);
    expect(status.myItems[0].planId).toBe('E2026');
    expect(status.myItems[0].reason).toContain('UBAK-eksempler');
    expect(status.myItems[0].reason).toContain('Praksisfortælling');

    expect(status.teacherNudgeGroups.length).toBe(1);
    const msg = formatTeacherNudgeMessage(status.teacherNudgeGroups[0], 'urgent');
    expect(msg).toContain('Hej Mette,');
    expect(msg).toContain('Fitness 360');
  });

  it('respekterer omdøbning og sletning af kortkursus-afdelinger under 3-vejs sync uden zombie-afdelinger', () => {
    const remoteYr = {
      id: '2026/2027',
      departments: ['Sommerkurser 2027', 'Gammel Afdeling'],
      updatedAt: '2026-12-25T10:00:00Z'
    };
    const localYr = {
      id: '2026/2027',
      departments: ['Sommerkurser 2027', 'Vinterkurser 2027'],
      departmentsUpdatedAt: '2026-12-26T08:00:00Z',
      metaUpdatedAt: '2026-12-26T08:00:00Z',
      updatedAt: '2026-12-26T08:00:00Z'
    };
    const merged = mergeShortCourseYearGranular(remoteYr, localYr);
    expect(merged.departments).toEqual(['Sommerkurser 2027', 'Vinterkurser 2027']);
  });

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

  it('har 6 enkle rejse-/temabrikker, nulstiller UBAK på samvær/frivilligt/praktisk/måltid og tæller kun UV + samvær som krydser', () => {
    expect(SPECIAL_WEEK_PALETTE.map((p) => p.title)).toEqual([
      'Undervisning',
      'Pæd. samvær',
      '🤝 Fællesskab',
      'Frivillig aktivitet',
      'Transport / Praktisk',
      '🔒 Lærermøde / Intern',
      'Måltid'
    ]);
    for (const p of SPECIAL_WEEK_PALETTE) {
      if (p.type !== 'undervisning') {
        expect(p.ubakPct).toBe(0);
      }
    }
    expect(formatScheduleBlockTypeLabel('pause')).toBe('Måltid');
    expect(formatScheduleBlockTypeLabel('frivillig')).toBe('Frivilligt');
    expect(formatScheduleBlockTypeLabel('praktisk')).toBe('Praktisk');
    expect(formatScheduleBlockTypeLabel('samvaer')).toBe('Pæd. samvær');

    const dayCols = [{ key: '2027-03-02', label: 'Tirsdag', isoDate: '2027-03-02', weekdayKey: 'tir' }];
    const sampleBlocks = [
      {
        id: '1',
        day: '2027-03-02',
        start: '07:00',
        end: '07:45',
        title: 'Morgenmad',
        type: 'pause',
        ubakPct: 0
      },
      {
        id: '2',
        day: '2027-03-02',
        start: '08:00',
        end: '09:30',
        title: 'Transport',
        type: 'praktisk',
        ubakPct: 0
      },
      {
        id: '3',
        day: '2027-03-02',
        start: '10:00',
        end: '12:00',
        title: 'Skiundervisning',
        type: 'undervisning',
        ubakPct: 40
      },
      {
        id: '4',
        day: '2027-03-02',
        start: '14:00',
        end: '16:00',
        title: 'Frivillig tur',
        type: 'frivillig',
        ubakPct: 0
      },
      {
        id: '5',
        day: '2027-03-02',
        start: '19:00',
        end: '20:30',
        title: 'Sangaften',
        type: 'samvaer',
        ubakPct: 0
      }
    ];
    const stats = computeVisualScheduleStats(sampleBlocks, undefined, null, dayCols);
    expect(stats.hours).toBe(2);
    expect(stats.ubakHours).toBe(0.8);
    expect(stats.samvaerHours).toBe(1.5);
    expect(stats.daysCount).toBe(1);

    const parsed = parseSmartScheduleText(
      'Tirsdag\n09:00-10:30 Oplæg | 60%\n14:00-15:30 Volley | frivilligt | Hyggespil\n16:00-17:00 Bus | praktisk\n19:00-20:30 Aftenhygge | samvær',
      { daysList: [{ key: 'tir', label: 'Tirsdag' }] }
    );
    expect(parsed.flatBlocks.map((b) => [b.type, b.ubakPct])).toEqual([
      ['undervisning', 60],
      ['frivillig', 0],
      ['praktisk', 0],
      ['samvaer', 0]
    ]);
  });

  it('understøtter Sæson-baseret Standard-indholdsplan, eksakt Uge 27-nummerering og selektiv arv fra flere Fællesrammer på samme uge', () => {
    expect(parseShortCourseWeekNumber('', '2027-07-03', '2027-07-09')).toBe(27);
    expect(parseShortCourseWeekNumber('', '2027-07-10', '2027-07-16')).toBe(28);

    const yearDoc = {
      id: '2026/2027',
      label: 'Skoleåret 2026/2027',
      departments: ['Sommerkurser 2027', 'Vinterkurser 2027'],
      yearDocs: {
        purposeAndValues: '<p>Årets grundtekst om livsoplysning og højskolefællesskab.</p>',
        pedagogicalCommunity: '<p>Fælles samvær på tværs af holdene hele ugen.</p>',
        opennessAndAdmission: '<p>Kurserne er åbne for alle over 17,5 år.</p>',
        teachingLanguage: '<p>Undervisningen foregår på dansk.</p>',
        teacherQualifications: '<p>Varetages af højskolens fastansatte lærere.</p>'
      },
      seasonDocs: {
        'Vinterkurser 2027': {
          defaultApprover: 'Søren Sinnbeck (Vinter-forstander)',
          boardDelegationDate: '2026-10-01',
          docs: {
            purposeAndValues: '<p>Særlig vinter-standardtekst med fokus på vinterhøjskole og fordybelse.</p>'
          }
        }
      },
      defaultApprover: 'Søren Steiniche',
      boardDelegationDate: '2026-06-18',
      sharedWeekFrames: {
        '2027-U27': {
          week: 27,
          frames: [
            {
              id: 'fr-foredrag',
              name: 'Fælles foredrag',
              icon: '🎤',
              defaultForAll: true,
              schedule: [
                {
                  id: 'lec-1',
                  day: 'd_2027-07-04',
                  start: '19:30',
                  end: '21:15',
                  title: 'Fælles foredrag 1',
                  type: 'undervisning',
                  ubakPct: 100,
                  content: 'Livsoplysende foredrag for alle tre kurser.'
                }
              ]
            },
            {
              id: 'fr-meals',
              name: 'Fælles måltider',
              icon: '🍽️',
              defaultForAll: false,
              schedule: [
                {
                  id: 'meal-1',
                  day: 'd_2027-07-04',
                  start: '12:00',
                  end: '13:00',
                  title: 'Fælles frokost',
                  type: 'pause',
                  ubakPct: 0
                }
              ]
            }
          ]
        }
      },
      courses: []
    };

    const frames = getNormalizedWeekSharedFrames(yearDoc, '2027-U27');
    expect(frames).toHaveLength(2);

    const courseA = {
      id: 'sc-a',
      department: 'Sommerkurser 2027',
      title: 'Kursus A',
      startDate: '2027-07-03',
      endDate: '2027-07-09',
      activeSharedFrameIds: ['fr-foredrag', 'fr-meals'],
      schedule: [
        {
          id: 'a1',
          day: 'd_2027-07-04',
          start: '10:00',
          end: '14:00',
          title: 'Heldagstur',
          type: 'undervisning',
          ubakPct: 50,
          content: 'Tur'
        }
      ]
    };

    const courseC = {
      id: 'sc-c',
      department: 'Vinterkurser 2027',
      title: 'Kursus C',
      startDate: '2027-07-03',
      endDate: '2027-07-09',
      activeSharedFrameIds: ['fr-foredrag'],
      schedule: [
        {
          id: 'c1',
          day: 'd_2027-07-04',
          start: '10:00',
          end: '14:00',
          title: 'Heldagstur uden fællesfrokost',
          type: 'undervisning',
          ubakPct: 50,
          content: 'Tur'
        }
      ]
    };

    expect(isSharedFrameActiveForCourse(courseA, frames[1])).toBe(true);
    expect(isSharedFrameActiveForCourse(courseC, frames[1])).toBe(false);
    expect(resolveActiveSharedFrameIdsForCourse(courseC, frames)).toEqual(['fr-foredrag']);

    const compA = evaluateShortCourseCompliance(courseA, yearDoc, []);
    const compC = evaluateShortCourseCompliance(courseC, yearDoc, []);
    expect(compA.primaryKryds.uvHours).toBe(4.8);
    expect(compC.primaryKryds.uvHours).toBe(5.8);

    const cDocs = resolveEffectiveShortCourseDocs(yearDoc, courseC);
    expect(cDocs.find((d) => d.key === 'purposeAndValues')?.html).toContain('Årets grundtekst');
  });

  it('håndterer sæsonens eksterne timelærere i 25%-beregningen, bygger deduplikeret tværgående lærerskema m. overlap-alarm og saniterer login-fri QR-deling', () => {
    const globalTeachers = [
      { id: 'dina@vih.dk', name: 'Dina Knudsen', initials: 'DK', employment: 'fast', role: 'teacher' },
      { id: 'martin@vih.dk', name: 'Martin Olsen', initials: 'MO', employment: 'fast', role: 'teacher' },
      { id: 'nanna@vih.dk', name: 'Nanna Mikkelsen', initials: 'NM', employment: 'fast', role: 'teacher' }
    ];
    const externalTeachers = Array.from({ length: 10 }, (_, idx) => ({
      id: `ext:sommer-${idx + 1}`,
      name: idx === 0 ? 'Mads Musik' : `Ekstern Instruktør ${idx + 1}`,
      initials: idx === 0 ? 'MMU' : `E${idx + 1}`,
      season: 'Sommerkurser 2027',
      note: idx === 0 ? 'Musik' : 'Familieidræt',
      employment: 'timelaerer',
      isSeasonExternal: true
    }));

    const yearDoc = {
      id: '2026/2027',
      label: 'Skoleåret 2026/2027',
      departments: ['Sommerkurser 2027'],
      externalTeachers,
      teacherWeekShares: {
        '2027-U27::ext:sommer-1': normalizeTeacherWeekShareConfig({
          enabled: true,
          shareId: 'sh_music_u27_test',
          showMeals: true,
          message: 'Velkommen i Musikhuset'
        })
      },
      yearDocs: {},
      sharedWeekFrames: {
        '2027-U27': {
          week: 27,
          frames: [
            {
              id: 'fr-common',
              name: 'Fælles morgensang',
              icon: '🎵',
              defaultForAll: true,
              schedule: [
                {
                  id: 'ms-1',
                  day: 'd_2027-07-05',
                  start: '08:30',
                  end: '09:15',
                  title: 'Morgensamling & Fællessang',
                  type: 'undervisning',
                  ubakPct: 100,
                  teachers: ['ext:sommer-1', 'dina@vih.dk'],
                  content: 'Fællessang'
                }
              ]
            }
          ]
        }
      },
      courses: [
        {
          id: 'sc-fam',
          department: 'Sommerkurser 2027',
          title: 'Familiehøjskole (Uge 27)',
          icon: '👨‍👩‍👧‍👦',
          startDate: '2027-07-03',
          endDate: '2027-07-09',
          isFamilyCourse: true,
          leaders: ['dina@vih.dk', 'martin@vih.dk', 'nanna@vih.dk'],
          schedule: [],
          subTracks: [
            {
              id: 'tr-vok',
              name: 'Voksne',
              icon: '🧑',
              leaders: ['dina@vih.dk'],
              schedule: [
                {
                  id: 'v1',
                  day: 'd_2027-07-05',
                  start: '10:00',
                  end: '12:00',
                  title: 'Kor & sangglæde',
                  type: 'undervisning',
                  ubakPct: 60,
                  teachers: ['ext:sommer-1']
                }
              ]
            },
            {
              id: 'tr-brn',
              name: 'Børn',
              icon: '🧒',
              leaders: ['ext:sommer-2', 'ext:sommer-3', 'ext:sommer-4', 'ext:sommer-5'],
              schedule: [
                {
                  id: 'b1',
                  day: 'd_2027-07-05',
                  start: '13:00',
                  end: '15:00',
                  title: 'Børneband & leg',
                  type: 'undervisning',
                  ubakPct: 50,
                  teachers: ['ext:sommer-1', 'ext:sommer-2']
                },
                {
                  id: 'b2',
                  day: 'd_2027-07-06',
                  start: '09:30',
                  end: '12:30',
                  title: 'bold & motorik',
                  type: 'undervisning',
                  ubakPct: 50
                }
              ]
            }
          ]
        },
        {
          id: 'sc-out',
          department: 'Sommerkurser 2027',
          title: 'Outdoor (Uge 27)',
          icon: '🥾',
          startDate: '2027-07-03',
          endDate: '2027-07-09',
          leaders: ['martin@vih.dk'],
          schedule: [
            {
              id: 'o1',
              day: 'd_2027-07-05',
              start: '11:00',
              end: '12:00',
              title: 'Lejrbålssang i skoven',
              type: 'undervisning',
              ubakPct: 70,
              teachers: ['ext:sommer-1'],
              songs: '142; 215'
            }
          ],
          subTracks: []
        }
      ]
    };

    expect(getNormalizedSeasonExternalTeachers(yearDoc, 'Sommerkurser 2027')).toHaveLength(10);
    expect(buildCombinedShortCourseTeachers(globalTeachers, yearDoc, 'Sommerkurser 2027')).toHaveLength(13);

    // 1) 25%-tjek på Familiehøjskole: kun Dina på 0,375 t. morgensang vs. mange eksterne timer -> under 25% faste!
    const famCompLow = evaluateShortCourseCompliance(yearDoc.courses[0], yearDoc, globalTeachers);
    expect(famCompLow.fastTeacherPct).toBeLessThan(25);
    expect(famCompLow.ministryChecklist.find((m) => m.id === 'sc-law-9')?.ok).toBe(false);

    // 2) Tværgående lærerskema for Mads Musik: Fælles morgensang tælles KUN 1 gang + 2 kursus/spor-moduler + 1 overlap kl. 11-12!
    const musicSched = buildShortCourseTeacherWeekSchedule(
      yearDoc,
      '2027-U27',
      'ext:sommer-1',
      globalTeachers
    );
    expect(musicSched.blocks).toHaveLength(4);
    expect(musicSched.conflicts).toHaveLength(1);
    expect(musicSched.conflicts[0].overlapStart).toBe('11:00');

    const activeInWk = collectShortCourseWeekActiveTeachers(yearDoc, '2027-U27', globalTeachers);
    expect(activeInWk.some((x) => x.teacher.id === 'ext:sommer-1' && x.conflictsCount === 1)).toBe(true);

    // 3) Login-fri QR-deling eksponerer ingen @vih.dk e-mails
    const pubDoc = buildPublicShortCourseTeacherWeekShareDoc(
      yearDoc,
      '2027-U27',
      'ext:sommer-1',
      globalTeachers,
      { shortCode: 'VIH' }
    );
    expect(pubDoc?.subKind).toBe('teacher_week');
    expect(JSON.stringify(pubDoc)).not.toContain('dina@vih.dk');
    expect(JSON.stringify(pubDoc)).toContain('Mads Musik');
  });

  it('adskiller Elev-QR og Lærer-QR på temauger, så staffOnly-brikker og teacherNote tæller 0 UV/kryds, skjules for elever og vises for lærere', () => {
    const sw = {
      id: 'sw-perf',
      week: 5,
      category: 'temauge',
      title: 'Uge 5 — Performanceuge',
      startDate: '2027-02-01',
      endDate: '2027-02-02',
      studentShare: { enabled: true, shareId: 'sh_stud_perf_test' },
      staffShare: { enabled: true, shareId: 'sh_staff_perf_test' },
      schedule: [
        {
          id: 'b1',
          day: '2027-02-01',
          start: '08:30',
          end: '10:30',
          title: 'Brainstorm i grupper',
          type: 'undervisning',
          ubakPct: 70,
          note: 'Salen',
          teacherNote: 'RT+JK køber rekvisitter'
        },
        {
          id: 'b2',
          day: '2027-02-01',
          start: '09:00',
          end: '09:30',
          title: 'Lærermøde',
          type: 'undervisning',
          ubakPct: 100,
          staffOnly: true,
          teacherNote: 'Kaffe på lærerværelset'
        }
      ]
    };
    const cols = [
      { key: '2027-02-01', label: 'Mandag', isoDate: '2027-02-01', weekdayKey: 'man' },
      { key: '2027-02-02', label: 'Tirsdag', isoDate: '2027-02-02', weekdayKey: 'tir' }
    ];
    const stats = computeVisualScheduleStats(sw.schedule, undefined, null, cols);
    // b2 er staffOnly -> må ikke tælle med i UV-timer (kun b1 = 2,0 t.)
    expect(stats.hours).toBe(2);

    const sem = { id: 'F2027', title: 'Forår 2027' };
    const studentDoc = buildPublicSpecialWeekShareDoc(
      sem,
      sw,
      [],
      { shortCode: 'VIH' },
      { audience: 'student' }
    );
    const staffDoc = buildPublicSpecialWeekShareDoc(sem, sw, [], { shortCode: 'VIH' }, { audience: 'staff' });

    expect(studentDoc?.data.isStaffEdition).toBe(false);
    expect(studentDoc?.data.commonSchedule).toHaveLength(1);
    expect(JSON.stringify(studentDoc)).not.toContain('Lærermøde');
    expect(JSON.stringify(studentDoc)).not.toContain('køber rekvisitter');

    expect(staffDoc?.data.isStaffEdition).toBe(true);
    expect(staffDoc?.data.commonSchedule).toHaveLength(2);
    expect(JSON.stringify(staffDoc)).toContain('Lærermøde');
    expect(JSON.stringify(staffDoc)).toContain('køber rekvisitter');
  });

  it('genererer garanteret unikke brik-IDer og selvreparerer ødelagte $Date.now-skemaer, spøgelses-dubletter og halv-bredde kollisioner', () => {
    const ids = new Set();
    for (let i = 0; i < 200; i++) {
      const id = createUniqueScheduleBlockId('blk');
      expect(id).not.toContain('$Date');
      expect(id).not.toContain('$Math');
      ids.add(id);
    }
    expect(ids.size).toBe(200);

    // Simulér et skema ramt af $Date.now-buggen: to identiske spøgelses-kloner kl. 16:30 + en anden brik med samme ødelagte ID
    const deletedIds = {
      'blk-$Date.now()': '2026-12-28T08:00:00.000Z',
      'blk-$Date.now()-$Math.random().toString(36).slice(2, 5)': '2026-12-28T08:00:00.000Z',
      'legit-deleted-id': '2026-12-28T08:00:00.000Z'
    };
    const corruptedSchedule = [
      {
        id: 'blk-$Date.now()',
        day: '2027-01-06',
        start: '16:30',
        end: '18:00',
        title: 'Rundvisning',
        type: 'samvaer',
        note: ''
      },
      {
        id: 'blk-$Date.now()',
        day: '2027-01-06',
        start: '16:30',
        end: '18:00',
        title: 'Rundvisning',
        type: 'samvaer',
        note: ''
      },
      {
        id: 'blk-$Date.now()',
        day: '2027-01-07',
        start: '09:00',
        end: '12:00',
        title: 'Værdigrundlag',
        type: 'undervisning',
        ubakPct: 100,
        note: ''
      },
      {
        id: 'blk-$Date.now()-$Math.random().toString(36).slice(2, 5)',
        day: '2027-01-08',
        start: '09:00',
        end: '10:30',
        title: 'Undervisning',
        type: 'undervisning',
        ubakPct: 50
      },
      {
        id: 'blk-$Date.now()-$Math.random().toString(36).slice(2, 5)',
        day: '2027-01-08',
        start: '13:30',
        end: '15:00',
        title: 'Fællesskab',
        type: 'samvaer',
        ubakPct: 0
      }
    ];

    const healed = healScheduleBlocksArray(corruptedSchedule, deletedIds);
    expect(healed.fixed).toBeGreaterThan(0);
    // Spøgelses-klonen kl. 16:30 fjernes (5 -> 4 brikker), mens alle 4 reelle brikker bevares med unikke IDer!
    expect(healed.list).toHaveLength(4);
    const healedIds = new Set(healed.list.map((b) => b.id));
    expect(healedIds.size).toBe(4);
    for (const hid of healedIds) {
      expect(hid).not.toContain('$Date');
    }
    expect(deletedIds['blk-$Date.now()']).toBeUndefined();
    expect(deletedIds['legit-deleted-id']).toBe('2026-12-28T08:00:00.000Z');

    // Den reparerede 16:30-brik på Onsdag 06/01 får nu 100% fuld bredde (totalCols: 1)
    const wedBlocks = healed.list.filter((b) => b.day === '2027-01-06');
    const wedLayout = computeDayBlocksSideBySideLayout(wedBlocks);
    const singleStyle = formatBlockHorizontalStyle(wedLayout.get(wedBlocks[0].id), 1, 2);
    expect(singleStyle).toBe('left:1px;right:1px;');

    // Og healSemesterIntegrity reparerer automatisk specialWeeks og uge-overrides på hele semesteret
    const mockSem = {
      specialWeeks: [
        {
          id: 'sw-intro',
          week: 1,
          dayCount: 5,
          deletedIds: { 'blk-$Date.now()': '2026-12-28' },
          schedule: corruptedSchedule
        }
      ],
      weeks: [{ week: 2, kind: 'normal', overrideSchedule: corruptedSchedule }]
    };
    const semRep = healSemesterIntegrity(mockSem);
    expect(semRep.repairedCount).toBeGreaterThan(0);
    expect(mockSem.specialWeeks[0].schedule).toHaveLength(4);
    expect(mockSem.weeks[0].overrideSchedule).toHaveLength(4);
  });

  it('understøtter flere kalenderpunkter på samme dato (fx elev-weekend + lærer-møde) med uafhængige spænd, weekendkvoter og sletning', () => {
    const calDays = {};
    const now = '2026-12-28T09:00:00.000Z';
    const wkndId = createCalendarDayItemId();
    const staffId = createCalendarDayItemId();

    // 1) Læg Restitutionsweekend ind Fre 04/09 – Søn 06/09
    applySpanItemMutationOnCalendarDays({
      calDays,
      track: 'vih',
      dates: ['2026-09-04', '2026-09-05', '2026-09-06'],
      orphans: [],
      cleanTitle: 'Restitutionsweekend',
      targetRef: null,
      appendNew: false,
      savedItemId: wkndId,
      nowIso: now,
      buildUpdatedItem: () => ({
        title: 'Restitutionsweekend',
        category: 'weekend',
        weekendType: 'restitution',
        status: 'confirmed',
        audience: 'all'
      })
    });

    // 2) Tilføj PF-møde (Kun lærere) på Fre 04/09 uden at overskrive Restitutionsweekend
    applySpanItemMutationOnCalendarDays({
      calDays,
      track: 'vih',
      dates: ['2026-09-04'],
      orphans: [],
      cleanTitle: 'PF-møde',
      targetRef: null,
      appendNew: true,
      savedItemId: staffId,
      nowIso: now,
      buildUpdatedItem: () => ({
        title: 'PF-møde',
        category: 'personale',
        status: 'confirmed',
        audience: 'staff',
        time: '09:00-15:00'
      })
    });

    const friItems = getCalendarTrackItems(calDays['2026-09-04'], 'vih');
    expect(friItems).toHaveLength(2);
    expect(friItems.map((x) => x.title)).toEqual(['Restitutionsweekend', 'PF-møde']);

    // Uafhængig spænd-detektion for hvert af de to punkter på samme dato
    expect(detectContiguousEventSpanForItem(calDays, '2026-09-04', 'vih', { id: wkndId })).toEqual({
      origStartIso: '2026-09-04',
      origEndIso: '2026-09-06',
      dayCount: 3
    });
    expect(detectContiguousEventSpanForItem(calDays, '2026-09-04', 'vih', { id: staffId })).toEqual({
      origStartIso: '2026-09-04',
      origEndIso: '2026-09-04',
      dayCount: 1
    });

    // Slet KUN PF-møde på Fre 04/09 -> Restitutionsweekend skal blive stående!
    const delRes = applySpanItemMutationOnCalendarDays({
      calDays,
      track: 'vih',
      dates: ['2026-09-04'],
      orphans: [],
      cleanTitle: '',
      targetRef: { id: staffId },
      appendNew: false,
      savedItemId: staffId,
      nowIso: now,
      buildUpdatedItem: () => ({})
    });
    expect(delRes.removedEntries).toHaveLength(1);
    expect(getCalendarTrackItems(calDays['2026-09-04'], 'vih').map((x) => x.title)).toEqual([
      'Restitutionsweekend'
    ]);
  });

  it('parser gamle Skema-JSON-filer til nye grundskemaer med unikt navn, fagfarver og 0 overskrivning af uger', () => {
    const existing = ['Grundskema Standard', 'Grundskema Standard (Importeret)'];
    const legacyJson = {
      name: 'Grundskema Standard',
      schedule: [
        { id: 'dup-id', day: 'Mandag', title: 'Morgensamling', start: '08:00', end: '08:30' },
        { id: 'dup-id', day: 'tir', title: 'Kompetencefag', start: '09:00', end: '11:30' },
        { id: 'dup-id', day: 'ons', title: 'Frokost', start: '12:00', end: '12:45' }
      ],
      weeks: [{ week: 2, title: 'Gammel ugetitel' }]
    };

    expect(suggestScheduleAppImportName(legacyJson, existing, 'foraar-p2.json')).toBe(
      'Grundskema Standard (Importeret 2)'
    );
    expect(
      suggestScheduleAppImportName(
        { name: 'Skema', schedule: legacyJson.schedule },
        existing,
        'foraar_p2.json'
      )
    ).toBe('foraar p2');

    const parsed = parseScheduleAppJsonToTemplates(legacyJson, {
      existingTemplateNames: existing,
      fileName: 'foraar-p2.json',
      nowIso: '2026-12-28T10:00:00.000Z'
    });

    expect(parsed.ignoredWeeksCount).toBe(1);
    expect(parsed.templates).toHaveLength(1);
    expect(parsed.templates[0].name).toBe('Grundskema Standard (Importeret 2)');
    expect(parsed.templates[0].schedule).toHaveLength(3);
    expect(new Set(parsed.templates[0].schedule.map((b) => b.id)).size).toBe(3);
    expect(parsed.templates[0].schedule[0]).toMatchObject({
      day: 'man',
      type: 'undervisning',
      ubakPct: 100
    });
    expect(parsed.templates[0].schedule[1]).toMatchObject({
      day: 'tir',
      type: 'undervisning',
      ubakPct: 40
    });
    expect(parsed.templates[0].schedule[2]).toMatchObject({
      day: 'ons',
      type: 'pause',
      ubakPct: 0
    });
  });
});
