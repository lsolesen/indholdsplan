import { describe, expect, it } from 'vitest';
import {
  analyzeOfferingSchedule,
  computeVisualScheduleStats,
  formatSpecialDateTimeSpan
} from '../src/domain/calendar-engine.js';
import { evaluateLawChecklistReport } from '../src/domain/law-checklist.js';
import { formatScheduleBlockTypeLabel, SPECIAL_WEEK_PALETTE } from '../src/domain/schedule-palette.js';
import { parseSmartScheduleText } from '../src/domain/schedule-text-io.js';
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
import { buildPublicSpecialWeekShareDoc } from '../src/domain/student-share.js';
import { calculateCompliance } from '../src/domain/ubak-engine.js';
import { createInitialSeed } from './helpers/seed-fixtures.js';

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

describe('Rejse-/temabrikker, UBAK-nulstilling på ikke-UV & Elev-/Lærer-QR adskillelse', () => {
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

  it('håndterer interne booking-/lærerspor (staffOnly) med baggrunds-overlay uden elev-lækage eller UBAK-forvrængning', async () => {
    const {
      buildEffectiveSubTrackSchedule,
      buildProjectedStaffOverlayBlocks,
      stripInheritedBlocksForTrackSave,
      summarizeSubTracksHoursAndUbak
    } = await import('../src/domain/special-week-tracks.js');
    const { buildPublicSpecialWeekShareDoc } = await import('../src/domain/student-share.js');
    const { computeVisualScheduleStats } = await import('../src/domain/calendar-engine.js');

    const commonSchedule = [
      {
        id: 'c1',
        day: 'man',
        start: '08:00',
        end: '09:00',
        title: 'Morgensamling',
        type: 'undervisning',
        ubakPct: 100
      },
      { id: 'c2', day: 'man', start: '12:00', end: '12:45', title: 'Frokost', type: 'pause', ubakPct: 0 }
    ];
    const subTracks = [
      {
        id: 'trk-bold',
        name: 'Boldspil',
        icon: '🏐',
        color: '#0284c7',
        staffOnly: false,
        leaders: [],
        excludedCommonIds: [],
        schedule: [
          {
            id: 'b1',
            day: 'man',
            start: '10:00',
            end: '12:00',
            title: 'Beachvolley',
            type: 'undervisning',
            ubakPct: 50
          }
        ]
      },
      {
        id: 'trk-book',
        name: 'Bookinger',
        icon: '🔒',
        color: '#475569',
        staffOnly: true,
        leaders: [],
        excludedCommonIds: [],
        schedule: [
          {
            id: 'bk1',
            day: 'man',
            start: '10:00',
            end: '12:00',
            title: 'Padelbaner 1-4 (La Santa)',
            type: 'praktisk',
            note: 'Lagoon'
          }
        ]
      }
    ];

    const effBooking = buildEffectiveSubTrackSchedule(commonSchedule, subTracks[1]);
    expect(effBooking).toHaveLength(1);
    expect(effBooking[0].id).toBe('bk1');
    expect(effBooking[0].staffOnly).toBe(true);

    const summary = summarizeSubTracksHoursAndUbak(commonSchedule, subTracks, (s) =>
      computeVisualScheduleStats(s)
    );
    expect(summary.avgHours).toBe(3);
    expect(summary.worstUbakPct).toBe(67);

    const overlays = buildProjectedStaffOverlayBlocks(subTracks);
    expect(overlays).toHaveLength(1);
    expect(overlays[0].id).toBe('ovl::trk-book::bk1');
    expect(overlays[0]._isStaffOverlay).toBe(true);

    const mixedWithOverlay = [...buildEffectiveSubTrackSchedule(commonSchedule, subTracks[0]), ...overlays];
    const strippedForSave = stripInheritedBlocksForTrackSave(mixedWithOverlay);
    expect(strippedForSave.map((x) => x.id)).toEqual(['b1']);

    const fakeSem = { id: 'F2027', title: 'Forår 2027', startDate: '2027-01-04', weeks: [{ week: 10 }] };
    const sw = {
      id: 'sw-lasanta',
      week: 10,
      category: 'rejseuge',
      title: 'La Santa Sport',
      schedule: commonSchedule,
      subTracks,
      studentShare: { enabled: true, shareId: 'sh_stud12345', trackMode: 'student_choice' },
      staffShare: { enabled: true, shareId: 'sh_staf12345', trackMode: 'student_choice' }
    };

    const studDoc = buildPublicSpecialWeekShareDoc(fakeSem, sw, [], {}, { audience: 'student' });
    const staffDoc = buildPublicSpecialWeekShareDoc(fakeSem, sw, [], {}, { audience: 'staff' });

    expect(studDoc.data.subTracks.map((t) => t.id)).toEqual(['trk-bold']);
    expect(staffDoc.data.subTracks.map((t) => t.id)).toEqual(['trk-bold', 'trk-book']);
  });

  it('rydder automatisk fredagens normalskema i uge 8 ved afrejse til uge 9-rejser og fjerner også flyttede grundskema-brikker på alt_program/off_day', async () => {
    const { buildEffectiveNormalWeekSchedule } = await import('../src/domain/calendar-engine.js');

    const baseSched = [
      {
        id: 'f-meal1',
        day: 'fre',
        start: '07:30',
        end: '08:00',
        title: 'Morgenmad',
        type: 'pause',
        ubakPct: 0
      },
      {
        id: 'f-idr1',
        day: 'fre',
        start: '08:00',
        end: '09:30',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 20
      },
      {
        id: 'f-komp',
        day: 'fre',
        start: '10:00',
        end: '11:50',
        title: 'Kompetencefag',
        type: 'undervisning',
        ubakPct: 40
      },
      {
        id: 'f-rytme',
        day: 'fre',
        start: '13:30',
        end: '14:15',
        title: 'Fælles Rytme',
        type: 'undervisning',
        ubakPct: 60
      }
    ];
    // Simulér at Kompetencefag og Fælles Rytme tidligere har fået keepOnOffDay: true ved en flytning i overrideSchedule
    const overrideWithStaleFlag = baseSched.map((b) =>
      b.id === 'f-komp' || b.id === 'f-rytme' ? { ...b, keepOnOffDay: true } : { ...b }
    );

    // 1) Manuel Afrejsedag (alt_program) fjerner ALLE normale fagbrikker (også de tidligere flyttede), og beholder kun måltider
    const semManualAlt = {
      startDate: '2027-01-04',
      endDate: '2027-06-27',
      holidays: [],
      specialWeeks: [],
      weeks: [{ week: 8, kind: 'normal', offDays: { fre: { mode: 'alt_program', label: 'Afrejsedag' } } }]
    };
    const resAlt = buildEffectiveNormalWeekSchedule(
      semManualAlt,
      semManualAlt.weeks[0],
      overrideWithStaleFlag,
      baseSched
    );
    expect(resAlt.blocks.filter((b) => b.day === 'fre').map((b) => b.title)).toEqual(['Morgenmad']);

    // 2) Uge 9-rejse med startdato fredag 26/02 kl. 04:00 i Uge 8 rydder hele fredagens normalskema automatisk og sætter cross_week_travel
    const semCrossTravel = {
      startDate: '2027-01-04',
      endDate: '2027-06-27',
      holidays: [],
      weeks: [{ week: 8, kind: 'normal', offDays: {} }],
      specialWeeks: [
        {
          id: 'sw-playitas',
          week: 9,
          category: 'rejseuge',
          icon: '😎',
          title: 'Uge 9 — Playitas (Rejseuge)',
          startDate: '2027-02-26',
          endDate: '2027-03-05',
          startTime: '04:00',
          endTime: '22:30'
        }
      ]
    };
    const resTravel = buildEffectiveNormalWeekSchedule(
      semCrossTravel,
      semCrossTravel.weeks[0],
      overrideWithStaleFlag,
      baseSched
    );
    expect(resTravel.dayStatusMap.fre?.kind).toBe('cross_week_travel');
    expect(resTravel.blocks.filter((b) => b.day === 'fre')).toHaveLength(0);

    // 3) Sen afrejse kl. 13:00 bevarer formiddagens undervisning (08:00–11:50), men rydder eftermiddagen fra kl. 13:00
    const semLateDep = {
      ...semCrossTravel,
      specialWeeks: [{ ...semCrossTravel.specialWeeks[0], startTime: '13:00' }]
    };
    const resLate = buildEffectiveNormalWeekSchedule(
      semLateDep,
      semLateDep.weeks[0],
      overrideWithStaleFlag,
      baseSched
    );
    expect(resLate.blocks.filter((b) => b.day === 'fre').map((b) => b.title)).toEqual([
      'Morgenmad',
      'Idræt 1',
      'Kompetencefag'
    ]);
  });
});

describe('Flerdages særskema (saerlig_dag) med aftenstart kl. 18:30 (Forræder-scenariet)', () => {
  it('bevarer dagskemaet før startTime kl. 18:30 på flerdages saerlig_dag (Forræder) og erstatter kun overlappende aften', async () => {
    const { buildEffectiveNormalWeekSchedule } = await import('../src/domain/calendar-engine.js');

    const baseSched = [
      { id: 't-m1', day: 'tir', start: '07:25', end: '07:55', title: 'Morgenmad', type: 'pause', ubakPct: 0 },
      {
        id: 't-ms',
        day: 'tir',
        start: '08:00',
        end: '08:30',
        title: 'Morgensamling',
        type: 'undervisning',
        ubakPct: 100
      },
      {
        id: 't-id1',
        day: 'tir',
        start: '08:40',
        end: '10:10',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 25
      },
      {
        id: 't-kmp',
        day: 'tir',
        start: '10:25',
        end: '11:55',
        title: 'Kompetencefag',
        type: 'undervisning',
        ubakPct: 40
      },
      { id: 't-m2', day: 'tir', start: '12:00', end: '12:30', title: 'Frokost', type: 'pause', ubakPct: 0 },
      {
        id: 't-ins',
        day: 'tir',
        start: '13:30',
        end: '15:30',
        title: 'Inspirationsfag',
        type: 'undervisning',
        ubakPct: 35
      },
      { id: 't-m3', day: 'tir', start: '17:30', end: '18:00', title: 'Aftensmad', type: 'pause', ubakPct: 0 },
      {
        id: 't-hsa',
        day: 'tir',
        start: '19:15',
        end: '21:00',
        title: 'Højskoleaften',
        type: 'undervisning',
        ubakPct: 90
      },
      {
        id: 'o-id1',
        day: 'ons',
        start: '08:40',
        end: '10:10',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 25
      },
      {
        id: 'r-id1',
        day: 'tor',
        start: '08:40',
        end: '10:10',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 25
      },
      {
        id: 'r-hyg',
        day: 'tor',
        start: '19:00',
        end: '20:00',
        title: 'Hyggeaften',
        type: 'samvaer',
        ubakPct: 0
      },
      {
        id: 'f-id1',
        day: 'fre',
        start: '08:40',
        end: '10:10',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 25
      },
      {
        id: 'f-efm',
        day: 'fre',
        start: '13:30',
        end: '15:00',
        title: 'Fælles fredag',
        type: 'undervisning',
        ubakPct: 70
      }
    ];

    const sem = {
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      holidays: [],
      weeks: [{ week: 49, kind: 'normal', title: 'NORMAL', offDays: {} }],
      specialWeeks: [
        {
          id: 'sw-forraeder',
          week: 49,
          category: 'saerlig_dag',
          icon: '🎭',
          title: 'Forræder',
          startDate: '2026-12-01',
          endDate: '2026-12-04',
          startTime: '18:30',
          endTime: '12:00',
          weekIntegration: 'replace_daytime',
          schedule: [
            {
              id: 'fr-t0',
              day: '2026-12-01',
              start: '18:00',
              end: '19:00',
              title: 'Lærermøde: Prikker',
              type: 'undervisning',
              staffOnly: true,
              ubakPct: 0
            },
            {
              id: 'fr-t1',
              day: '2026-12-01',
              start: '19:00',
              end: '20:30',
              title: 'Opstart & Afsnit 1',
              type: 'undervisning',
              ubakPct: 80
            },
            {
              id: 'fr-o1',
              day: '2026-12-02',
              start: '08:15',
              end: '12:00',
              title: 'Bombeleg & O-løb',
              type: 'undervisning',
              ubakPct: 65
            },
            {
              id: 'fr-r1',
              day: '2026-12-03',
              start: '10:15',
              end: '12:00',
              title: 'Samvær & Runde bord',
              type: 'undervisning',
              ubakPct: 60
            },
            {
              id: 'fr-r2',
              day: '2026-12-03',
              start: '18:15',
              end: '21:00',
              title: 'Aftenprogram: Lockdown',
              type: 'undervisning',
              ubakPct: 60
            },
            {
              id: 'fr-f1',
              day: '2026-12-04',
              start: '09:45',
              end: '12:00',
              title: 'Finale i Globen',
              type: 'undervisning',
              ubakPct: 75
            }
          ]
        }
      ],
      baseSchedule: baseSched,
      scheduleTemplates: [{ id: 'tpl-1', name: 'Grundskema', schedule: baseSched }]
    };

    const eff = buildEffectiveNormalWeekSchedule(sem, sem.weeks[0], baseSched, baseSched);
    const tueTitles = eff.blocks.filter((b) => b.day === 'tir').map((b) => b.title);

    // Tirsdag: Hele dagskemaet før 18:30 bevares, Højskoleaften kl. 19:15 erstattes af Forræder
    expect(tueTitles).toContain('Morgensamling');
    expect(tueTitles).toContain('Idræt 1');
    expect(tueTitles).toContain('Kompetencefag');
    expect(tueTitles).toContain('Inspirationsfag');
    expect(tueTitles).toContain('Aftensmad');
    expect(tueTitles).toContain('Opstart & Afsnit 1');
    expect(tueTitles).not.toContain('Højskoleaften');
    expect(eff.dayStatusMap.tir?.shortLabel).toBe('Forræder (fra 18:30)');

    // Torsdag: Dagskema + overlappende Hyggeaften erstattes af Forræder
    const thuTitles = eff.blocks.filter((b) => b.day === 'tor').map((b) => b.title);
    expect(thuTitles).toEqual(['Samvær & Runde bord', 'Aftenprogram: Lockdown']);

    // Fredag (tidlig sluttid 12:00): Formiddag erstattes af Finale, eftermiddagens Fælles fredag 13:30-15:00 bevares
    const friTitles = eff.blocks.filter((b) => b.day === 'fre').map((b) => b.title);
    expect([...friTitles].sort()).toEqual(['Finale i Globen', 'Fælles fredag'].sort());

    // Tirsdag tæller stadig som hel undervisningsdag i Uge 49 (ingen falsk !-advarsel)
    const stats = computeVisualScheduleStats(baseSched, undefined, baseSched, null, sem, sem.weeks[0]);
    expect(stats.dayChecks.tir.fullDay).toBe(true);

    // Lektionsplaner: Tirsdag dagtimer aflyses IKKE, men tirsdag aften + onsdag formiddag aflyses
    const idrOffering = { id: 'o-idr', title: 'Fodbold', group: 'idraet_b1', periodId: 'P2' };
    const { lessonAlerts } = analyzeOfferingSchedule(
      sem,
      idrOffering,
      [
        { id: 'les-tue-am', date: '2026-12-01', time: '08:40-10:10', title: 'Tirsdag formiddag' },
        { id: 'les-tue-ev', date: '2026-12-01', time: '19:15-21:00', title: 'Tirsdag aften' },
        { id: 'les-wed-am', date: '2026-12-02', time: '08:40-10:10', title: 'Onsdag formiddag' }
      ],
      { startWeek: 43, endWeek: 51 }
    );
    expect(lessonAlerts.has('les-tue-am')).toBe(false);
    expect(lessonAlerts.get('les-tue-ev')?.source).toBe('saerlig_dag');
    expect(lessonAlerts.get('les-wed-am')?.source).toBe('saerlig_dag');
  });
});

describe('UI-advarsel på delvise start- og slutdage i særskema', () => {
  it('skjuler falsk !-måltidsadvarsel på særskemaets startdag ved aftenstart (Start 18:30)', async () => {
    const { installDomTestHarness } = await import('./helpers/dom-harness.js');
    installDomTestHarness();

    const { buildDateRangeColumns, computeVisualScheduleStats } = await import(
      '../src/domain/calendar-engine.js'
    );
    const { renderVisualScheduleGridHtml } = await import('../src/ui/visual-schedule-grid.js');
    const { renderPresentationOverlayHtml } = await import('../src/ui/schedule-overlays.js');

    const cols = buildDateRangeColumns('2026-12-01', '2026-12-04');
    if (!cols) throw new Error('Forventede datokolonner');

    const schedule = [
      // Tirsdag 01/12 har kun aftenmodul (1/2 måltidssider) pga. Start 18:30 -> ingen !
      {
        id: 'b-tue',
        day: '2026-12-01',
        start: '19:00',
        end: '20:30',
        title: 'Opstart',
        type: 'undervisning',
        ubakPct: 80
      },
      // Onsdag 02/12 mangler eftermiddag/aften på en hel særskema-dag -> skal vise !
      {
        id: 'b-wed',
        day: '2026-12-02',
        start: '09:00',
        end: '11:30',
        title: 'Formiddag',
        type: 'undervisning',
        ubakPct: 60
      },
      // Torsdag 03/12 har både formiddag og eftermiddag -> ingen !
      {
        id: 'b-thu1',
        day: '2026-12-03',
        start: '09:00',
        end: '11:30',
        title: 'Formiddag',
        type: 'undervisning',
        ubakPct: 60
      },
      {
        id: 'b-thu2',
        day: '2026-12-03',
        start: '14:00',
        end: '16:00',
        title: 'Eftermiddag',
        type: 'undervisning',
        ubakPct: 60
      },
      // Fredag 04/12 slutter kl. 12:00 og har kun formiddag -> ingen !
      {
        id: 'b-fri',
        day: '2026-12-04',
        start: '09:45',
        end: '12:00',
        title: 'Finale',
        type: 'undervisning',
        ubakPct: 75
      }
    ];

    const stats = computeVisualScheduleStats(schedule, undefined, null, cols);
    const datesMap = Object.fromEntries(cols.map((c) => [c.key, c.isoDate]));
    const travelMeta = {
      startDate: '2026-12-01',
      startTime: '18:30',
      endDate: '2026-12-04',
      endTime: '12:00'
    };

    const gridHtml = renderVisualScheduleGridHtml({
      days: cols,
      stats,
      datesMap,
      holidayMap: new Map(),
      dayStatusMap: {},
      travelMeta,
      mode: 'special',
      onToggleOffDay: null,
      viggoByDay: {},
      totalHeight: 700,
      hoursArr: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
      pxPerHour: 48,
      annotatedItems: stats.annotated,
      previewAudience: 'staff',
      startH: 7,
      semester: null,
      weekNum: 49,
      readOnly: false
    });

    expect(gridHtml).toContain('Start 18:30');
    expect(gridHtml).toContain('Slut 12:00');
    const warnDays = [...gridHtml.matchAll(/class="day-check-dot is-warn" data-day="([^"]+)"/g)].map(
      (m) => m[1]
    );
    expect(warnDays).toEqual(['2026-12-02']);

    const presHtml = renderPresentationOverlayHtml({
      annotatedItems: stats.annotated,
      daysList: cols,
      stats,
      dStatusMap: {},
      datesMap,
      travelMeta,
      mode: 'special',
      title: 'Forræder'
    });
    const presWarnMatches = presHtml.match(/day-check-dot is-warn/g) || [];
    expect(presWarnMatches).toHaveLength(1);
  });
});

describe('Kursusperiode-afgrænsning & specialuge uden oprettet forløb (Uge 32 INTROUGE-scenariet)', () => {
  it('tømmer dage før semester.startDate og efter semester.endDate i normaluge-skemaet', async () => {
    const {
      buildEffectiveNormalWeekSchedule,
      computeVisualScheduleStats,
      evaluateDayViggoStatus,
      getWeekDatesMap
    } = await import('../src/domain/calendar-engine.js');
    const { renderVisualScheduleGridHtml } = await import('../src/ui/visual-schedule-grid.js');

    const baseSched = [
      {
        id: 'm1',
        day: 'man',
        start: '08:00',
        end: '09:30',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 25
      },
      {
        id: 't1',
        day: 'tir',
        start: '08:45',
        end: '10:00',
        title: 'DGL',
        type: 'undervisning',
        ubakPct: 100
      },
      {
        id: 'f1',
        day: 'fre',
        start: '10:00',
        end: '11:50',
        title: 'Kompetencefag',
        type: 'undervisning',
        ubakPct: 40
      },
      {
        id: 's1',
        day: 'son',
        start: '14:00',
        end: '16:00',
        title: 'Ankomst & Velkomst',
        type: 'samvaer',
        ubakPct: 0
      }
    ];

    // Efterårskursus 2026 starter søndag 2026-08-09 (sidste dag i Uge 32)
    const sem = {
      id: 'E2026',
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      holidays: [],
      specialWeeks: [],
      weeks: [{ week: 32, kind: 'normal', title: 'OPSTART', offDays: {} }]
    };

    const eff = buildEffectiveNormalWeekSchedule(sem, sem.weeks[0], baseSched, baseSched);
    expect(eff.dayStatusMap.man?.kind).toBe('outside_semester');
    expect(eff.dayStatusMap.man?.label).toBe('Før kursusstart');
    expect(eff.dayStatusMap.fre?.kind).toBe('outside_semester');
    expect(eff.dayStatusMap.lor?.kind).toBe('outside_semester');
    expect(eff.dayStatusMap.son).toBeUndefined();
    expect(eff.blocks.map((b) => b.title)).toEqual(['Ankomst & Velkomst']);

    const stats = computeVisualScheduleStats(baseSched, undefined, baseSched, null, sem, sem.weeks[0]);
    expect(stats.hours).toBe(0);
    expect(stats.samvaerHours).toBe(2);
    expect(stats.daysCount).toBe(0);

    const viggoMon = evaluateDayViggoStatus({
      mode: 'week_override',
      dayKey: 'man',
      isoDate: '2026-08-03',
      dayStatus: eff.dayStatusMap.man,
      annotatedDayBlocks: [],
      baseDayBlocks: baseSched.filter((b) => b.day === 'man')
    });
    expect(viggoMon.showDot).toBe(false);

    const days = [
      { key: 'man', label: 'Mandag' },
      { key: 'son', label: 'Søndag' }
    ];
    const gridHtml = renderVisualScheduleGridHtml({
      days,
      stats,
      datesMap: getWeekDatesMap(sem, 32),
      holidayMap: new Map(),
      dayStatusMap: eff.dayStatusMap,
      travelMeta: null,
      mode: 'week_override',
      onToggleOffDay: () => {},
      viggoByDay: { man: viggoMon },
      totalHeight: 700,
      hoursArr: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
      pxPerHour: 48,
      annotatedItems: eff.blocks,
      previewAudience: 'staff',
      startH: 7,
      semester: sem,
      weekNum: 32,
      readOnly: false
    });
    expect(gridHtml).toContain('Før kursusstart');
    expect(gridHtml).not.toContain('class="day-check-dot is-warn" data-day="man"');
    expect(gridHtml).not.toContain('class="vcol-cog-btn vcol-cog-float" data-day="man"');
  });

  it('falder IKKE tilbage til normalugens grundskema når en specialuge mangler et forløb i sem.specialWeeks', async () => {
    const { installDomTestHarness } = await import('./helpers/dom-harness.js');
    installDomTestHarness();
    const { mountOverviewWeekScheduleHost } = await import('../src/ui/overview-week-schedule-host.js');

    const body = document.createElement('div');
    body.innerHTML = '<div id="wk-visual-host"></div><div id="wk-extra-below-host"></div>';

    let createdPayload = null;
    let rerendered = 0;
    const store = {
      currentUser: { id: 'lo@vih.dk' },
      state: { teachers: [] },
      addSpecialWeek: async (payload) => {
        createdPayload = payload;
        return { id: 'sw-created-u32', ...payload };
      },
      updateWeek: async () => {}
    };

    mountOverviewWeekScheduleHost({
      body,
      store,
      sem: {
        id: 'E2026',
        title: 'Efterårskursus 2026',
        startDate: '2026-08-09',
        endDate: '2026-12-19',
        weeks: [{ week: 32, kind: 'temauge', title: 'INTROUGE' }],
        specialWeeks: []
      },
      templates: [],
      weeks: [{ week: 32, kind: 'temauge', title: 'INTROUGE' }],
      activeWeek: { week: 32, kind: 'temauge', title: 'INTROUGE' },
      matchingSpecials: [],
      weekChecklist: [],
      tpl: {
        id: 'tpl-1',
        name: 'Grundskema',
        schedule: [
          {
            id: 'b1',
            day: 'man',
            start: '08:00',
            end: '09:30',
            title: 'Idræt 1',
            type: 'undervisning',
            ubakPct: 25
          }
        ]
      },
      activePeriods: [],
      isSpecialWeek: true,
      rerenderWeekView: () => {
        rerendered += 1;
      }
    });

    expect(body.querySelector('#normal-wk-editor')).toBeNull();
    expect(body.innerHTML).not.toContain('Idræt 1');
    expect(body.innerHTML).toContain('Intet forløb oprettet for Uge 32 (INTROUGE)');

    body.querySelector('#btn-create-missing-sw')?.dispatchEvent(new Event('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));

    expect(createdPayload?.week).toBe(32);
    expect(createdPayload?.category).toBe('temauge');
    expect(createdPayload?.startDate).toBe('2026-08-09');
    expect(createdPayload?.endDate).toBe('2026-08-09');
    expect(rerendered).toBe(1);
  });
});

describe('Normale fagbrikker inde i temauger / intro- og outrouger', () => {
  it('genererer, bevarer og kobler normale fagbrikker der ligger inde i en intro- eller outrouge', async () => {
    const { analyzeOfferingSchedule, generateLessonsForOffering, resolveScheduleBlockLink } = await import(
      '../src/domain/calendar-engine.js'
    );

    const sem = {
      id: 'E2026',
      startDate: '2026-08-09',
      endDate: '2026-12-19',
      holidays: [],
      periods: [{ id: 'P5', name: 'Periode 5', startWeek: 43, endWeek: 51, groups: ['idraet_b1'] }],
      weeks: [{ week: 51, kind: 'temauge', title: 'OUTROUGE' }],
      specialWeeks: [
        {
          id: 'sw-outro',
          week: 51,
          category: 'temauge',
          title: 'Uge 51 — Outrouge',
          startDate: '2026-12-14',
          endDate: '2026-12-19',
          schedule: [
            {
              id: 'out-idr1',
              day: '2026-12-14',
              start: '13:00',
              end: '14:30',
              title: 'Idræt 1',
              type: 'undervisning',
              ubakPct: 25
            },
            {
              id: 'out-galla',
              day: '2026-12-15',
              start: '16:00',
              end: '22:00',
              title: 'Galla',
              type: 'samvaer',
              ubakPct: 0
            }
          ]
        }
      ],
      offerings: [],
      baseSchedule: [],
      scheduleTemplates: []
    };

    const offering = {
      id: 'off-fodbold',
      title: 'Fodbold',
      group: 'idraet_b1',
      periodId: 'P5',
      ubakPct: 25,
      teachers: ['lo@vih.dk'],
      lessons: []
    };
    sem.offerings.push(offering);

    // 1) Lektionsgenerering opretter mandagens Idræt 1 direkte fra Outrougens skema
    const generated = generateLessonsForOffering(sem, offering);
    expect(generated.map((l) => `${l.date} ${l.time}`)).toEqual(['2026-12-14 13:00-14:30']);

    // 2) Analyse auto-aflyser IKKE mandagens Idræt 1, men aflyser stadig tirsdag (hvor der kun er Galla)
    const lessons = [
      { id: 'les-mon', date: '2026-12-14', time: '13:00-14:30', title: 'Sidste træning' },
      { id: 'les-tue', date: '2026-12-15', time: '10:00-11:30', title: 'Skulle aflyses' }
    ];
    offering.lessons = lessons;
    const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, lessons, sem.periods[0]);
    expect(lessonAlerts.has('les-mon')).toBe(false);
    expect(lessonAlerts.get('les-tue')?.type).toBe('auto_cancelled');

    // 3) Klik-kobling virker på ISO-dato-brikken inde i temaugen
    const link = resolveScheduleBlockLink(
      sem,
      51,
      sem.specialWeeks[0].schedule[0],
      sem.specialWeeks[0].schedule
    );
    expect(link?.kind).toBe('parallel');
    expect(link?.items?.[0]?.offering.id).toBe('off-fodbold');
    expect(link?.items?.[0]?.lesson?.id).toBe('les-mon');
  });
});

describe('Forløbets huskeliste på specialuger (sw.todos)', () => {
  it('understøtter tilføjelse, afkrydsning og sletning på Forløbets huskeliste (sw.todos)', async () => {
    const { installDomTestHarness } = await import('./helpers/dom-harness.js');
    installDomTestHarness();
    const { bindSpecialWeekTodosWidget, renderSpecialWeekTodosCardHtml } = await import(
      '../src/ui/special-week-todos.js'
    );

    const sw = { id: 'sw-forraeder', week: 49, title: 'Forræder', todos: [] };
    let rerenders = 0;
    const store = {
      currentUser: { id: 'lo@vih.dk' },
      state: { teachers: [{ id: 'lo@vih.dk', name: 'Lars Olesen', initials: 'LO' }] },
      updateSpecialWeek: async (_id, patch) => {
        Object.assign(sw, patch);
      }
    };

    const host = document.createElement('div');
    const mount = () => {
      host.innerHTML = renderSpecialWeekTodosCardHtml(sw, store);
      bindSpecialWeekTodosWidget(host, store, sw, () => {
        rerenders += 1;
        mount();
      });
    };
    mount();

    // Tilføj punkt
    const inp = /** @type {HTMLInputElement} */ (host.querySelector('#sw-todo-add-form input[name="title"]'));
    const dateInp = /** @type {HTMLInputElement} */ (
      host.querySelector('#sw-todo-add-form input[name="date"]')
    );
    dateInp.value = '2026-11-28';
    inp.value = 'Bestil fakler og kapper';
    host
      .querySelector('#sw-todo-add-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));

    expect(sw.todos).toHaveLength(1);
    expect(sw.todos[0].title).toBe('Bestil fakler og kapper');
    expect(sw.todos[0].date).toBe('2026-11-28');
    expect(sw.todos[0].owner).toBe('lo@vih.dk');
    expect(sw.todos[0].done).toBe(false);
    expect(rerenders).toBe(1);

    // Ving punkt af
    host.querySelector('.swtodo-chk')?.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sw.todos[0].done).toBe(true);

    // Slet punkt
    host.querySelector('.swtodo-del-btn')?.dispatchEvent(new Event('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(sw.todos).toHaveLength(0);
  });
});
