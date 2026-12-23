/**
 * Startdata for Skolens Årsplan til Slots- og Kulturstyrelsen & Bestyrelsen
 * (jf. Højskolelovens § 9 stk. 5, § 15 stk. 2 og Tilskudsbekendtgørelsen § 12 & § 20).
 *
 * Indeholder skoleårene 2026/2027 (VIHs faktiske datoer for E2026, F2027 og sommerens korte kurser)
 * samt 2027/2028 (med både hovedudkast og et alternativt Forslag B til dato-simulering).
 */

export const ANNUAL_COURSE_TYPES = {
  long: {
    id: 'long',
    label: 'Langt kursus (≥ 12 uger)',
    short: 'Langt (≥12u)',
    takstLabel: 'Takst 3',
    takstNum: 3,
    color: '#1d4ed8',
    bg: '#dbeafe',
    fg: '#1e40af'
  },
  medium: {
    id: 'medium',
    label: 'Mellemlangt kursus (2–11 uger)',
    short: 'Mellem (2–11u)',
    takstLabel: 'Takst 2',
    takstNum: 2,
    color: '#0284c7',
    bg: '#e0f2fe',
    fg: '#0369a1'
  },
  short: {
    id: 'short',
    label: 'Kort højskolekursus (4 døgn – < 2 uger)',
    short: 'Kort (<2u)',
    takstLabel: 'Takst 1',
    takstNum: 1,
    color: '#059669',
    bg: '#d1fae5',
    fg: '#065f46'
  },
  commercial: {
    id: 'commercial',
    label: 'Øvrig kursusvirksomhed / Udlejning (uden for loven)',
    short: 'Uden for lov',
    takstLabel: 'Ingen tilskud',
    takstNum: 0,
    color: '#7e22ce',
    bg: '#faf5ff',
    fg: '#6b21a8'
  }
};

const SEED_ANNUAL_PLANS = {
  '2026/2027': {
    id: '2026/2027',
    label: 'Skoleåret 2026/2027',
    startDate: '2026-08-01',
    endDate: '2027-07-31',
    schoolName: 'Vejle Idrætshøjskole',
    schoolCode: '361303',
    approvedDate: '2026-06-18',
    amendmentNumber: 1,
    amendmentDate: '2026-09-01',
    boardChair: '',
    principalName: 'Søren Steiniche',
    notes: 'Godkendt af bestyrelsen 18.06.2026 (Ændringsskema nr. 1 pr. 01.09.2026: Forårskursus F2027 start 06.01.2027 – slut 27.06.2027 med 1 afkortet startuge + 24 hele uger).',
    updatedAt: '2026-12-23T08:00:00Z',
    courses: [
      {
        id: 'ap-e2026',
        title: 'Efterårskursus 2026 — Idræt, Fællesskab & Dannelse',
        courseType: 'long',
        startDate: '2026-08-09',
        endDate: '2026-12-19',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 1995,
        priceDayWeekly: 1395,
        expectedStudents: 95,
        linkedSemesterId: 'E2026',
        notes: 'Opstart søndag 9/8, afslutning lørdag 19/12 (19 hele kursusuger á 7 døgn).'
      },
      {
        id: 'ap-f2027',
        title: 'Forårskursus 2027 — Idræt, Fællesskab & Dannelse',
        courseType: 'long',
        startDate: '2027-01-06',
        endDate: '2027-06-27',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 2095,
        priceDayWeekly: 1465,
        expectedStudents: 135,
        linkedSemesterId: 'F2027',
        notes: 'Opstart onsdag 6/1 (1 afkortet startuge på 5 døgn = 0,65 uge) + 24 hele kursusuger frem til søndag 27/6.'
      },
      {
        id: 'ap-som27-outdoor',
        title: 'Outdoor & Adventure (Sommerkursus Uge 27)',
        courseType: 'short',
        startDate: '2027-07-03',
        endDate: '2027-07-09',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5195,
        priceDayWeekly: 3995,
        expectedStudents: 36,
        linkedSemesterId: '',
        notes: 'Kort voksenkursus (uge 27, lørdag–fredag).'
      },
      {
        id: 'ap-som27-yoga',
        title: 'Yoga & Højskole (Sommerkursus Uge 27)',
        courseType: 'short',
        startDate: '2027-07-03',
        endDate: '2027-07-09',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5195,
        priceDayWeekly: 3995,
        expectedStudents: 32,
        linkedSemesterId: '',
        notes: 'Kort voksenkursus sideløbende i uge 27.'
      },
      {
        id: 'ap-som27-fam1',
        title: 'Familiehøjskole — Børn fra 6 år (Uge 27)',
        courseType: 'short',
        startDate: '2027-07-03',
        endDate: '2027-07-09',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 4695,
        priceDayWeekly: 3595,
        expectedStudents: 65,
        linkedSemesterId: '',
        notes: 'Familiekursus uge 27.'
      },
      {
        id: 'ap-som27-fam2',
        title: 'Familiehøjskole — Børn fra 6 år (Uge 28)',
        courseType: 'short',
        startDate: '2027-07-10',
        endDate: '2027-07-16',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 4695,
        priceDayWeekly: 3595,
        expectedStudents: 75,
        linkedSemesterId: '',
        notes: 'Familiekursus uge 28.'
      },
      {
        id: 'ap-som27-golf',
        title: 'Golf & Højskole (Sommerkursus Uge 28)',
        courseType: 'short',
        startDate: '2027-07-10',
        endDate: '2027-07-16',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5695,
        priceDayWeekly: 4495,
        expectedStudents: 44,
        linkedSemesterId: '',
        notes: 'Emnekursus uge 28.'
      },
      {
        id: 'ap-som27-fit360',
        title: 'Fitness 360 (Sommerkursus Uge 30)',
        courseType: 'short',
        startDate: '2027-07-24',
        endDate: '2027-07-30',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5195,
        priceDayWeekly: 3995,
        expectedStudents: 45,
        linkedSemesterId: '',
        notes: 'Kort voksenkursus uge 30.'
      },
      {
        id: 'ap-som27-fam3',
        title: 'Familiehøjskole — Børn fra 6 år (Uge 30)',
        courseType: 'short',
        startDate: '2027-07-24',
        endDate: '2027-07-30',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 4695,
        priceDayWeekly: 3595,
        expectedStudents: 70,
        linkedSemesterId: '',
        notes: 'Familiekursus uge 30.'
      }
    ],
    proposals: []
  },

  '2027/2028': {
    id: '2027/2028',
    label: 'Skoleåret 2027/2028',
    startDate: '2027-08-01',
    endDate: '2028-07-31',
    schoolName: 'Vejle Idrætshøjskole',
    schoolCode: '361303',
    approvedDate: '',
    amendmentNumber: 0,
    amendmentDate: '',
    boardChair: '',
    principalName: 'Søren Steiniche',
    notes: 'Arbejdsudkast til bestyrelsens godkendelse i juni 2027 — sammenlign gældende udkast med Forslag B i fanebladet herover.',
    updatedAt: '2026-12-23T08:00:00Z',
    courses: [
      {
        id: 'ap-e2027',
        title: 'Efterårskursus 2027 — Boldspil, Fitness, Outdoor & Yoga',
        courseType: 'long',
        startDate: '2027-08-11',
        endDate: '2027-12-21',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 2095,
        priceDayWeekly: 1465,
        expectedStudents: 98,
        linkedSemesterId: 'E2027',
        notes: 'Onsdag 11/8 til tirsdag 21/12 2027 (133 døgn = 19 hele kursusuger).'
      },
      {
        id: 'ap-f2028',
        title: 'Forårskursus 2028 — Idræt, Fællesskab & Dannelse',
        courseType: 'long',
        startDate: '2028-01-05',
        endDate: '2028-06-25',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 2145,
        priceDayWeekly: 1495,
        expectedStudents: 138,
        linkedSemesterId: 'F2028',
        notes: 'Onsdag 5/1 til søndag 25/6 2028 (1 afkortet startuge på 5 døgn + 24 hele uger = 24,65 uger).'
      },
      {
        id: 'ap-som28-uge27',
        title: 'Sommerkurser Uge 27 (Outdoor, Yoga & Familiehøjskole)',
        courseType: 'short',
        startDate: '2028-07-01',
        endDate: '2028-07-07',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5295,
        priceDayWeekly: 4095,
        expectedStudents: 130,
        linkedSemesterId: '',
        notes: 'Samlet post for uge 27 sommerkurser (kan splittes i enkeltkurser før godkendelse).'
      },
      {
        id: 'ap-som28-uge28',
        title: 'Sommerkurser Uge 28 (Golf & Familiehøjskole)',
        courseType: 'short',
        startDate: '2028-07-08',
        endDate: '2028-07-14',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5495,
        priceDayWeekly: 4295,
        expectedStudents: 115,
        linkedSemesterId: '',
        notes: 'Uge 28 sommerkurser.'
      },
      {
        id: 'ap-som28-uge30',
        title: 'Sommerkurser Uge 30 (Fitness 360 & Familiehøjskole)',
        courseType: 'short',
        startDate: '2028-07-22',
        endDate: '2028-07-28',
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 5295,
        priceDayWeekly: 4095,
        expectedStudents: 115,
        linkedSemesterId: '',
        notes: 'Uge 30 sommerkurser.'
      }
    ],
    proposals: [
      {
        id: 'approp-2728-b',
        name: 'Forslag B: Søndagsopstart E27 + 5-døgns Nytårskursus (0,65)',
        authorInitials: 'LO',
        updatedAt: '2026-12-23T08:00:00Z',
        notes: 'Tester tidligere søndagsopstart på E2027 (20 hele uger) samt et kort 5-døgns nytårskursus (0,65 tilskudsuge).',
        courses: [
          {
            id: 'apb-e2027',
            title: 'Efterårskursus 2027 (19 hele uger · Søndagsopstart)',
            courseType: 'long',
            startDate: '2027-08-08',
            endDate: '2027-12-18',
            weekSplitMode: 'rolling',
            breakStart: '',
            breakEnd: '',
            breakNote: '',
            priceBoardWeekly: 2095,
            priceDayWeekly: 1465,
            expectedStudents: 98,
            linkedSemesterId: 'E2027',
            notes: 'Søndag 8/8 til lørdag 18/12 2027 (133 døgn = 19 hele kursusuger).'
          },
          {
            id: 'apb-nytaar',
            title: 'Nytårshøjskole — Bevægelse & Fællesskab (5 døgn · 0,65 uge)',
            courseType: 'short',
            startDate: '2027-12-28',
            endDate: '2028-01-01',
            weekSplitMode: 'rolling',
            breakStart: '',
            breakEnd: '',
            breakNote: '',
            priceBoardWeekly: 4495,
            priceDayWeekly: 3495,
            expectedStudents: 70,
            linkedSemesterId: '',
            notes: 'Kort kursus på 5 døgn (mindst 4 døgn -> udløser 0,65 kursusuge på Takst 1).'
          },
          {
            id: 'apb-f2028',
            title: 'Forårskursus 2028 (25 hele uger · Søndagsopstart)',
            courseType: 'long',
            startDate: '2028-01-09',
            endDate: '2028-07-01',
            weekSplitMode: 'rolling',
            breakStart: '',
            breakEnd: '',
            breakNote: '',
            priceBoardWeekly: 2145,
            priceDayWeekly: 1495,
            expectedStudents: 138,
            linkedSemesterId: 'F2028',
            notes: 'Søndag 9/1 til lørdag 1/7 2028 (175 døgn = 25 hele kursusuger, 0 afkortede).'
          },
          {
            id: 'apb-som28',
            title: 'Sommerkurser Uge 27, 28 & 30 (Samlet)',
            courseType: 'short',
            startDate: '2028-07-08',
            endDate: '2028-07-14',
            weekSplitMode: 'rolling',
            breakStart: '',
            breakEnd: '',
            breakNote: '',
            priceBoardWeekly: 5295,
            priceDayWeekly: 4095,
            expectedStudents: 360,
            linkedSemesterId: '',
            notes: '3 sommeruger samlet i simuleringen.'
          }
        ]
      }
    ]
  }
};

export function createInitialAnnualPlans() {
  return JSON.parse(JSON.stringify(SEED_ANNUAL_PLANS));
}

export function buildEmptySchoolYearPlan(startYear = 2028) {
  const endYear = Number(startYear) + 1;
  const id = `${startYear}/${endYear}`;
  return {
    id,
    label: `Skoleåret ${id}`,
    startDate: `${startYear}-08-01`,
    endDate: `${endYear}-07-31`,
    schoolName: 'Vejle Idrætshøjskole',
    schoolCode: '361303',
    approvedDate: '',
    amendmentNumber: 0,
    amendmentDate: '',
    boardChair: '',
    principalName: 'Søren Steiniche',
    notes: '',
    updatedAt: new Date().toISOString(),
    courses: [
      {
        id: `ap-e${startYear}`,
        title: `Efterårskursus ${startYear}`,
        courseType: 'long',
        startDate: `${startYear}-08-09`,
        endDate: `${startYear}-12-19`,
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 2145,
        priceDayWeekly: 1495,
        expectedStudents: 98,
        linkedSemesterId: `E${startYear}`,
        notes: ''
      },
      {
        id: `ap-f${endYear}`,
        title: `Forårskursus ${endYear}`,
        courseType: 'long',
        startDate: `${endYear}-01-06`,
        endDate: `${endYear}-06-27`,
        weekSplitMode: 'rolling',
        breakStart: '',
        breakEnd: '',
        breakNote: '',
        priceBoardWeekly: 2195,
        priceDayWeekly: 1545,
        expectedStudents: 138,
        linkedSemesterId: `F${endYear}`,
        notes: ''
      }
    ],
    proposals: []
  };
}
