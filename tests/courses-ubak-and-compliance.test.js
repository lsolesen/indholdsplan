import { describe, expect, it } from 'vitest';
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
import { calculateLessonPlanWeightedUbak, parseLessonDurationHours } from '../src/domain/lesson-ubak.js';
import {
  classifyTimelineUrgency,
  evaluateCrossPlanPulseStatus,
  formatTeacherNudgeMessage,
  isPlanClosed
} from '../src/domain/pulse-status-engine.js';
import {
  calculateCompliance,
  calculateTeacherHoursBreakdown,
  getEffectiveUbakPct,
  teacherTokensMatchUser
} from '../src/domain/ubak-engine.js';
import { createInitialSeed } from './helpers/seed-fixtures.js';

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
});
