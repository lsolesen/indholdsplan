import { describe, expect, it } from 'vitest';
import { annotateWeekDisruptions, buildEffectiveNormalWeekSchedule } from '../src/domain/calendar-engine.js';
import {
  formatUtcIso,
  getIsoWeekFromUtcDate,
  parseHmToMinutes,
  parseIsoUtc
} from '../src/domain/iso-date-utils.js';
import {
  parseScheduleAppJsonToTemplates,
  suggestScheduleAppImportName
} from '../src/domain/schedule-app-import.js';
import { createUniqueScheduleBlockId, healScheduleBlocksArray } from '../src/domain/schedule-block-id.js';
import {
  computeDayBlocksSideBySideLayout,
  formatBlockHorizontalStyle
} from '../src/domain/schedule-layout.js';
import { computeContrastTextColor } from '../src/domain/schedule-palette.js';
import {
  buildScheduleAiPromptText,
  parseSmartScheduleText,
  resolveDayHeaderToKeys,
  serializeScheduleToSmartText
} from '../src/domain/schedule-text-io.js';
import { healSemesterIntegrity } from '../src/domain/semester-integrity.js';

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

describe('Skemabrik-ID selvreparation & sikker Skema-JSON import', () => {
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
