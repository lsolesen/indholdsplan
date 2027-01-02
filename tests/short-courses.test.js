import { describe, expect, it } from 'vitest';
import { createInitialAnnualPlans } from '../src/data/seed-aarsplan.js';
import { createInitialShortCourseYears } from '../src/data/seed-short-courses.js';
import { mergeShortCourseYearGranular } from '../src/data/sync-engine.js';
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
  buildPublicShortCourseShareDoc,
  buildPublicShortCourseTeacherWeekShareDoc,
  normalizeTeacherWeekShareConfig
} from '../src/domain/student-share.js';
import { createInitialSeed } from './helpers/seed-fixtures.js';

describe('24. Korte Højskolekurser: Krydsskema, Fælles ugeramme, Årsrammer, Ministerie-tjekliste & 3 QR-profiler (v61)', () => {
  it('beregner Krydsskema med 90-minutters netto-krav, fratrækker måltidspauser og tæller kun hele dage (ingen 0,5-dage)', () => {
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
    expect(kr.dayRows[0].dayCredit).toBe(0);
    expect(kr.dayRows[1].afternoonMin).toBe(45);
    expect(kr.dayRows[1].afternoonCross).toBe(false);
    expect(kr.dayRows[1].eveningCross).toBe(true);
    expect(kr.dayRows[1].dayCredit).toBe(1);
    expect(kr.dayRows[4].dayCredit).toBe(0);
    // 3 fulde dage + 2 halve grænsedage = 4 hele undervisningsdage!
    expect(kr.fullDaysOnly).toBe(3);
    expect(kr.halfDaysCount).toBe(0);
    expect(kr.effectiveTeachingDays).toBe(3);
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

describe('Korte kurser: Afdelings-sync, Sæson-årsrammer, Eksterne timelærere & Lærerskema', () => {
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

  it('bruger dagens faktiske frokost/aftensmad som kryds-skillelinjer, beregner dags-UBAK og kræver kun fælles aktivitet på ankomst/afrejse', () => {
    const cols = [
      { key: '2027-07-03', label: 'Lørdag', isoDate: '2027-07-03' },
      { key: '2027-07-04', label: 'Søndag', isoDate: '2027-07-04' },
      { key: '2027-07-05', label: 'Mandag', isoDate: '2027-07-05' },
      { key: '2027-07-06', label: 'Tirsdag', isoDate: '2027-07-06' }
    ];
    const sched = [
      // Ankomstdag: kun et fælles måltid -> hasSharedActivity = true, dayCredit = 0
      {
        id: 'a1',
        day: '2027-07-03',
        start: '18:00',
        end: '19:00',
        title: 'Aftensmad',
        type: 'pause',
        ubakPct: 0
      },
      // Dag med sen frokost kl. 13:00–13:45 og modul kl. 11:15–12:45 (90 min FØR frokost, selvom det slutter efter 12:00)
      {
        id: 'b1',
        day: '2027-07-04',
        start: '11:15',
        end: '12:45',
        title: 'Formiddagsmodul',
        type: 'undervisning',
        ubakPct: 100
      },
      {
        id: 'b2',
        day: '2027-07-04',
        start: '13:00',
        end: '13:45',
        title: 'Frokost',
        type: 'pause',
        ubakPct: 0
      },
      {
        id: 'b3',
        day: '2027-07-04',
        start: '14:00',
        end: '15:30',
        title: 'Eftermiddagsmodul',
        type: 'undervisning',
        ubakPct: 50
      },
      {
        id: 'b4',
        day: '2027-07-04',
        start: '18:30',
        end: '19:15',
        title: 'Aftensmad',
        type: 'pause',
        ubakPct: 0
      }
      // Afrejsedag uden noget som helst
    ];

    const kr = evaluateKrydsskemaForSchedule(sched, cols);
    expect(kr.dayRows[0].isBoundaryDay).toBe(true);
    expect(kr.dayRows[0].hasSharedActivity).toBe(true);
    expect(kr.dayRows[0].dayCredit).toBe(0);

    expect(kr.dayRows[1].morningMin).toBe(90);
    expect(kr.dayRows[1].morningCross).toBe(true);
    expect(kr.dayRows[1].afternoonMin).toBe(90);
    expect(kr.dayRows[1].afternoonCross).toBe(true);
    expect(kr.dayRows[1].crossCount).toBe(2);
    expect(kr.dayRows[1].dayCredit).toBe(1);
    expect(kr.dayRows[1].uvHours).toBe(3);
    expect(kr.dayRows[1].ubakHours).toBe(2.3);
    expect(kr.dayRows[1].ubakPct).toBe(75);

    expect(kr.dayRows[3].isBoundaryDay).toBe(true);
    expect(kr.dayRows[3].hasSharedActivity).toBe(false);
    expect(kr.effectiveTeachingDays).toBe(1);
  });

  it('giver 0% egne lærere når ingen lærere er påsat, og håndhæver 25%-reglen for fastansatte', () => {
    const teachers = [
      { id: 'fast@vih.dk', name: 'Fast Lærer', initials: 'FL', employment: 'fast' },
      { id: 'ext@vih.dk', name: 'Ekstern Lærer', initials: 'EL', employment: 'timelaerer' }
    ];
    const yearDoc = { id: '2026/2027', label: 'Skoleåret 2026/2027', yearDocs: {}, courses: [] };

    const unassignedCourse = {
      id: 'sc-no-t',
      title: 'Uden lærere',
      startDate: '2027-07-03',
      endDate: '2027-07-09',
      leaders: [],
      schedule: [
        {
          id: 'm1',
          day: '2027-07-04',
          start: '09:00',
          end: '11:00',
          title: 'Modul 1',
          type: 'undervisning',
          ubakPct: 50
        }
      ]
    };
    const compNone = evaluateShortCourseCompliance(unassignedCourse, yearDoc, teachers);
    expect(compNone.fastTeacherPct).toBe(0);
    expect(compNone.ministryChecklist.find((m) => m.id === 'sc-law-9')?.ok).toBe(false);

    const lowFastCourse = {
      ...unassignedCourse,
      id: 'sc-low-fast',
      leaders: ['fast@vih.dk'],
      schedule: [
        {
          id: 'm1',
          day: '2027-07-04',
          start: '09:00',
          end: '10:00',
          title: 'Fast 1t',
          type: 'undervisning',
          ubakPct: 50,
          teachers: ['fast@vih.dk']
        },
        {
          id: 'm2',
          day: '2027-07-04',
          start: '10:00',
          end: '14:00',
          title: 'Ekstern 4t',
          type: 'undervisning',
          ubakPct: 50,
          teachers: ['ext@vih.dk']
        }
      ]
    };
    const compLow = evaluateShortCourseCompliance(lowFastCourse, yearDoc, teachers);
    expect(compLow.fastTeacherPct).toBe(20);
    expect(compLow.ministryChecklist.find((m) => m.id === 'sc-law-9')?.ok).toBe(false);

    const okFastCourse = {
      ...lowFastCourse,
      id: 'sc-ok-fast',
      schedule: [
        {
          id: 'm1',
          day: '2027-07-04',
          start: '09:00',
          end: '10:00',
          title: 'Fast 1t',
          type: 'undervisning',
          ubakPct: 50,
          teachers: ['fast@vih.dk']
        },
        {
          id: 'm2',
          day: '2027-07-04',
          start: '10:00',
          end: '13:00',
          title: 'Ekstern 3t',
          type: 'undervisning',
          ubakPct: 50,
          teachers: ['ext@vih.dk']
        }
      ]
    };
    const compOk = evaluateShortCourseCompliance(okFastCourse, yearDoc, teachers);
    expect(compOk.fastTeacherPct).toBe(25);
    expect(compOk.ministryChecklist.find((m) => m.id === 'sc-law-9')?.ok).toBe(true);
  });
});
