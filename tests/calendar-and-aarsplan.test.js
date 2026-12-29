import { describe, expect, it } from 'vitest';
import { createInitialAnnualPlans } from '../src/data/seed-aarsplan.js';
import { evaluateAnnualCourseRow, evaluateSchoolYearPlan } from '../src/domain/aarsplan-engine.js';
import {
  applySpanItemMutationOnCalendarDays,
  createCalendarDayItemId,
  detectContiguousEventSpanForItem,
  getCalendarTrackItems
} from '../src/domain/calendar-day-items.js';
import {
  buildMonthCalendarGrid,
  formatSpecialDateTimeSpan,
  isCompleteIsoDate
} from '../src/domain/calendar-engine.js';
import {
  ALL_CATEGORY_IDS,
  ALL_STAGE_IDS,
  createAllOnCalendarFilterState,
  DEFAULT_CALENDAR_PRESETS,
  isAllCalendarFiltersEnabled,
  matchesMatrixMultiFilter,
  resetAllCalendarFiltersOn,
  toggleIdInFilterList
} from '../src/domain/calendar-filters.js';
import {
  cleanSpecialWeekCalendarTitle,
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

describe('Flere kalenderpunkter på samme dato, spænd & weekendkvoter', () => {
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
});
