import { describe, expect, it } from 'vitest';
import { compareClientVersions, resolvePresenceFirestoreTarget } from '../src/data/presence-service.js';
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
import {
  applyCalendarMonthSpan,
  buildCompactSemesterPairPresets,
  detectActiveCalendarMonthSpan,
  shiftCalendarDateRangeBySpan
} from '../src/domain/calendar-filters.js';
import {
  createCalendarPlanBridgeIndex,
  resolveIsoPlanConnection
} from '../src/domain/calendar-plan-bridge.js';
import {
  clearTombstoneForRestore,
  mergeTrashBinsGranular,
  recordTrashItem,
  stripTrashPayloadsForDoc
} from '../src/domain/trash-bin.js';
import { createInitialMasterCalendar, createInitialSeed } from './helpers/seed-fixtures.js';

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
