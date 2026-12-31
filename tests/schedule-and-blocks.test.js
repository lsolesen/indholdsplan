import { installDomTestHarness } from './helpers/dom-harness.js';

installDomTestHarness();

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

  it('understøtter 1-dags kalendervisning, hele ugen (alle dage) og de 5 kategori-toggles på listevisningen', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const { renderStaticScheduleListHtml } = await import('../src/ui/schedule-list-view.js');

    const host = document.createElement('div');
    document.body.appendChild(host);

    const customDays = [
      { key: '2027-02-26', label: 'Fredag', isoDate: '2027-02-26', weekdayKey: 'fre' },
      { key: '2027-02-27', label: 'Lørdag', isoDate: '2027-02-27', weekdayKey: 'lor' },
      { key: '2027-02-28', label: 'Søndag', isoDate: '2027-02-28', weekdayKey: 'son' }
    ];

    const schedule = [
      {
        id: 'm1',
        day: '2027-02-27',
        start: '07:00',
        end: '08:00',
        title: 'Morgenmad',
        type: 'pause',
        ubakPct: 0
      },
      {
        id: 'u1',
        day: '2027-02-27',
        start: '09:00',
        end: '10:30',
        title: 'Landevejscykling',
        type: 'undervisning',
        ubakPct: 60
      },
      {
        id: 's1',
        day: '2027-02-27',
        start: '14:00',
        end: '15:30',
        title: 'Fællessang & samvær',
        type: 'samvaer',
        ubakPct: 0
      },
      {
        id: 'p1',
        day: '2027-02-26',
        start: '11:00',
        end: '14:00',
        title: 'Ankomst & indkvartering',
        type: 'praktisk',
        ubakPct: 0
      },
      {
        id: 'l1',
        day: '2027-02-27',
        start: '18:00',
        end: '19:00',
        title: 'Lærermøde',
        type: 'praktisk',
        staffOnly: true,
        ubakPct: 0
      },
      {
        id: 'ovl::trk-book::bk1',
        day: '2027-02-27',
        start: '09:00',
        end: '17:00',
        title: '🔒 Cykler - 23 stk',
        type: 'praktisk',
        staffOnly: true,
        _isStaffOverlay: true,
        _fromSubTrackId: 'trk-book',
        _fromSubTrackName: 'Bookinger'
      }
    ];

    mountVisualScheduleEditor(host, {
      schedule,
      mode: 'special',
      dayCount: 3,
      customDays,
      title: 'La Santa Test',
      semesterTitle: 'Forår 2027'
    });

    // Standard er Hele ugen (alle 3 dage skemaet kører), og overlappende baggrunds-booking lægges side om side
    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(3);
    const uvBlk = host.querySelector('.vsched-block[data-bid="u1"]');
    const ovlBlk = host.querySelector('.vsched-block[data-bid="ovl::trk-book::bk1"]');
    expect(uvBlk?.classList.contains('is-side-by-side')).toBe(true);
    expect(ovlBlk?.classList.contains('is-side-by-side')).toBe(true);

    // Skift til `▢ 1 dag` via klik på Lørdag i kolonne-headeren
    const satZoomBtn = /** @type {HTMLElement} */ (
      host.querySelector('.btn-vcol-zoom-day[data-vday="2027-02-27"]')
    );
    expect(satZoomBtn).toBeTruthy();
    satZoomBtn.click();

    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(1);
    expect(host.querySelector('.vsched-drop-col')?.getAttribute('data-day')).toBe('2027-02-27');
    expect(host.querySelectorAll('.vsched-day-pill')).toHaveLength(3);
    expect(host.querySelector('.vdp-cnt')).toBeNull();

    // Bladr til næste dag (Søndag 28/02) og tilbage til Hele ugen
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-day-next')).click();
    expect(host.querySelector('.vsched-drop-col')?.getAttribute('data-day')).toBe('2027-02-28');

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(3);

    // Top-værktøjslinjen har uafhængige til/fra-filtre for `🔒 Lærer` og `📅 Bookinger`
    const staffLayerBtn = /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="staff"]')
    );
    const bookingsLayerBtn = /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="bookings"]')
    );
    expect(staffLayerBtn).toBeTruthy();
    expect(bookingsLayerBtn).toBeTruthy();

    // Slå `🔒 Lærer` FRA mens `📅 Bookinger` stadig er TIL -> bookinger vises stadig, men Lærermøde skjules!
    staffLayerBtn.click();
    expect(host.querySelector('.vsched-block[data-bid="l1"]')).toBeNull();
    expect(host.querySelector('.vsched-block[data-bid="ovl::trk-book::bk1"]')).toBeTruthy();

    // Slå også `📅 Bookinger` FRA -> ren elevvisning (hverken Lærermøde eller Bookinger vises)
    /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="bookings"]')
    ).click();
    expect(host.querySelector('.vsched-block[data-bid="ovl::trk-book::bk1"]')).toBeNull();

    // Tænd begge lag igen før vi afprøver `☰ Liste`
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-toggle-layer[data-vlayer="staff"]')).click();
    /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="bookings"]')
    ).click();

    // Skift til `☰ Liste` og afprøv kategori-toggles + uafhængige top-filtre
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="list"]')).click();
    const filterKeys = [...host.querySelectorAll('.vslist-filter-chip')].map((el) =>
      el.getAttribute('data-vslist-filter')
    );
    expect(filterKeys).toEqual(['undervisning', 'samvaer', 'pause', 'praktisk']);
    expect(host.querySelectorAll('.vslist-row')).toHaveLength(6);

    // Slå Måltider, Lærer og Bookinger fra -> kun Undervisning (1), Pæd. samvær (1) og Praktisk (1) vises = 3 rækker
    /** @type {HTMLElement} */ (host.querySelector('[data-vslist-filter="pause"]')).click();
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-toggle-layer[data-vlayer="staff"]')).click();
    /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="bookings"]')
    ).click();
    expect(host.querySelectorAll('.vslist-row')).toHaveLength(3);

    // Slå Undervisning fra -> 2 rækker tilbage
    /** @type {HTMLElement} */ (host.querySelector('[data-vslist-filter="undervisning"]')).click();
    expect(host.querySelectorAll('.vslist-row')).toHaveLength(2);

    // Tænd Lærer og Bookinger igen så `↺ Vis alle` nulstiller de 4 listefiltre til alle 6 rækker
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-toggle-layer[data-vlayer="staff"]')).click();
    /** @type {HTMLElement} */ (
      host.querySelector('.btn-vsched-toggle-layer[data-vlayer="bookings"]')
    ).click();

    // Statisk print-liste respekterer også listFilters
    const printedHtml = renderStaticScheduleListHtml(schedule, {
      days: customDays,
      listFilters: {
        undervisning: false,
        samvaer: false,
        frivillig: false,
        pause: false,
        praktisk: false,
        staff: true
      },
      audience: 'staff'
    });
    expect(printedHtml).toContain('Lærermøde');
    expect(printedHtml).not.toContain('Landevejscykling');
    expect(printedHtml).not.toContain('Morgenmad');

    // Klik `↺ Vis alle` -> alle 6 rækker vises igen
    /** @type {HTMLElement} */ (host.querySelector('.btn-vslist-reset-filters')).click();
    expect(host.querySelectorAll('.vslist-row')).toHaveLength(6);

    // Nulstil tilbage til grid for efterfølgende tests i samme session
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    host.remove();
  });

  it('holder Bookinger-sporet og Fællesskema + Bookinger-visningen helt enkel uden tællere, Lærer/Elev-toggle eller filterstøj', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const { renderSpecialWeekSubTracksBarHtml, resolveActiveSpecialWeekTrackContext } = await import(
      '../src/ui/special-week-tracks-bar.js'
    );

    const sw = {
      id: 'sw-playitas',
      title: 'Playitas',
      schedule: [
        {
          id: 'c1',
          day: 'man',
          start: '09:00',
          end: '11:00',
          title: 'Fælles træning',
          type: 'undervisning',
          ubakPct: 50
        }
      ],
      subTracks: [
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
              start: '09:00',
              end: '17:00',
              title: 'Cykler - 23 stk',
              type: 'praktisk'
            }
          ]
        }
      ]
    };

    const ctx = resolveActiveSpecialWeekTrackContext(sw, sw.schedule, null);
    const barHtml = renderSpecialWeekSubTracksBarHtml(sw, ctx, [], []);
    expect(barHtml).not.toContain('sw-st-meta');
    expect(barHtml).not.toContain('Alle samlet');
    expect(barHtml).not.toContain('Nedarves på 0 elev-spor');
    expect(barHtml).not.toContain('Vis bookinger bagved');

    const host = document.createElement('div');
    document.body.appendChild(host);
    mountVisualScheduleEditor(host, {
      schedule: sw.subTracks[0].schedule,
      mode: 'special',
      dayCount: 5,
      isStaffOnlyTrack: true,
      title: 'Playitas — Bookinger'
    });
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="list"]')).click();
    expect(host.querySelector('.vslist-filter-group')).toBeNull();
    expect(host.querySelector('.vsched-layer-filters')).toBeNull();
    expect(host.innerHTML).toContain('Internt lærerspor');
    expect(host.innerHTML).not.toContain('0</strong> UV-timer');
    expect(host.querySelector('.day-check-dot')).toBeNull();

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    host.remove();
  });

  it('viser tydelig GÆLDENDE-ramme omkring skemaet og understøtter 1-klik 💡 Forslag / ✓ Bekræftet på skemapunkter samt sammenklappelig modul-indholdsplan', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const { renderSpecialWeekModulesPlanHtml } = await import('../src/ui/special-week-modules-plan.js');

    /** @type {Array<any>} */
    let saved = [
      {
        id: 't1',
        day: 'man',
        start: '10:00',
        end: '12:00',
        title: 'Surfing på La Santa',
        type: 'undervisning',
        ubakPct: 50,
        tentative: true
      }
    ];

    const host = document.createElement('div');
    document.body.appendChild(host);

    mountVisualScheduleEditor(host, {
      schedule: saved,
      mode: 'special',
      dayCount: 5,
      title: 'Playitas',
      governanceState: 'live',
      governanceLabel: 'Model A (Endelig)',
      onChange: (next) => {
        saved = next.map((x) => ({ ...x }));
      }
    });

    expect(host.querySelector('.vsched-wrap.is-governed-live')).toBeTruthy();
    expect(host.querySelector('.vsched-gov-banner')).toBeNull();
    const tentGridBlk = host.querySelector('.vsched-block[data-bid="t1"]');
    expect(tentGridBlk?.classList.contains('is-tentative-block')).toBe(true);
    expect(tentGridBlk?.textContent).toContain('💡 Surfing på La Santa');
    expect(tentGridBlk?.querySelector('.vb-tentative-tag')).toBeNull();

    // Skift til Liste og klik 1 gang på `💡 Forslag` -> bliver straks `✓ Bekræftet` (`tentative: false`)
    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="list"]')).click();
    const tentBtn = /** @type {HTMLElement} */ (
      host.querySelector('.btn-vslist-toggle-tentative[data-bid="t1"]')
    );
    expect(tentBtn).toBeTruthy();
    expect(tentBtn.textContent).toContain('Forslag');
    tentBtn.click();
    expect(saved[0].tentative).toBe(false);

    // Verificér at Modul-indholdsplanen er et sammenklappeligt <details>-kort med ^
    const modHtml = renderSpecialWeekModulesPlanHtml({
      sem: { id: 'F2027', startDate: '2027-01-04', weeks: [{ week: 9 }] },
      sw: { id: 'sw-1', week: 9, title: 'Playitas', leaders: [] },
      trackCtx: { mode: 'common', hasTracks: false, activeSubTrack: null },
      shownSchedule: saved,
      teachersList: []
    });
    expect(modHtml).toContain('<details class="card collapsible-card" id="sw-modules-plan-card"');

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    host.remove();
  });

  it('giver 4-delt visningsskifter (1 dag / Hverdage / Hele ugen / Liste) på normaluger og udtrækker ugens frie UBAK-særindslag', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const { extractNormalWeekStandaloneModules } = await import('../src/domain/calendar-engine.js');

    const baseTpl = [
      {
        id: 'b1',
        day: 'man',
        start: '08:00',
        end: '09:30',
        title: 'Idræt 1',
        type: 'undervisning',
        ubakPct: 20
      }
    ];
    const overrideSched = [
      ...baseTpl,
      {
        id: 'x1',
        day: 'fre',
        start: '10:00',
        end: '12:00',
        title: 'Fest & Festkultur',
        type: 'undervisning',
        ubakPct: 80,
        isDisruption: true,
        content: 'Højskolens festkultur og fællesskab.'
      }
    ];
    const fakeSem = {
      id: 'F2027',
      startDate: '2027-01-04',
      periods: [{ id: 'P1', startWeek: 1, endWeek: 12 }],
      offerings: [
        {
          id: 'off-1',
          title: 'Boldspil',
          group: 'idraet_b1',
          scheduleBlockTitle: 'Idræt 1',
          periodId: 'P1',
          archived: false,
          lessons: []
        }
      ],
      weeks: [{ week: 2, kind: 'normal', title: 'NORMAL + INTRO', overrideSchedule: overrideSched }]
    };

    const standalone = extractNormalWeekStandaloneModules(fakeSem, 2, overrideSched, baseTpl);
    expect(standalone.map((m) => m.title)).toEqual(['Fest & Festkultur']);

    const host = document.createElement('div');
    document.body.appendChild(host);
    mountVisualScheduleEditor(host, {
      schedule: overrideSched,
      baseSchedule: baseTpl,
      mode: 'week_override',
      dayCount: 5,
      semester: fakeSem,
      weekNum: 2,
      weekObj: fakeSem.weeks[0],
      title: 'Uge 2 — NORMAL + INTRO'
    });

    const layoutBtns = [...host.querySelectorAll('.btn-vsched-layout')].map((b) =>
      b.getAttribute('data-vlayout')
    );
    expect(layoutBtns).toEqual(['day', 'weekdays', 'grid', 'list']);
    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(5);

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(7);
    expect(host.querySelector('.day-check-dot[data-day="lor"]')).toBeNull();
    expect(host.querySelector('.day-check-dot[data-day="son"]')).toBeNull();

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="weekdays"]')).click();
    expect(host.querySelectorAll('.vsched-drop-col')).toHaveLength(5);

    /** @type {HTMLElement} */ (host.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    host.remove();
  });

  it('har kompakt Bekræftet-checkbox (med 💡 når fravalgt) og kan både flytte brikker direkte til Bookinger-sporet og kopiere/indsætte på tværs af skemaer', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const { clearScheduleBlockClipboard, getScheduleBlockClipboard } = await import(
      '../src/ui/schedule-clipboard.js'
    );
    clearScheduleBlockClipboard();

    const customDays = [
      { key: '2027-02-26', label: 'Fredag', isoDate: '2027-02-26', weekdayKey: 'fre' },
      { key: '2027-02-27', label: 'Lørdag', isoDate: '2027-02-27', weekdayKey: 'lor' }
    ];

    /** @type {Array<any>} */
    let commonSched = [
      {
        id: 'top-bk-1',
        day: '2027-02-27',
        start: '10:00',
        end: '12:00',
        title: 'Padelbaner 1-4 (La Santa)',
        type: 'praktisk',
        ubakPct: 0,
        note: 'Lagoon'
      }
    ];
    /** @type {Array<any>} */
    let bookingTrackSched = [];

    const host = document.createElement('div');
    document.body.appendChild(host);

    const mountCommon = () =>
      mountVisualScheduleEditor(host, {
        schedule: commonSched,
        mode: 'special',
        dayCount: 2,
        customDays,
        title: 'Playitas — Fællesskema',
        trackTransferTargets: [
          { id: 'trk-book', name: 'Bookinger', label: '🔒 Bookinger', isStaffOnly: true }
        ],
        onTransferBlockToTrack: async ({ block, targetTrackId, transferMode, remainingSourceBlocks }) => {
          if (transferMode === 'move') commonSched = remainingSourceBlocks.map((x) => ({ ...x }));
          if (targetTrackId === 'trk-book') {
            bookingTrackSched = [...bookingTrackSched, { ...block, id: 'moved-bk-1', staffOnly: true }];
          }
          mountCommon();
        },
        onChange: (next) => {
          commonSched = next.map((x) => ({ ...x }));
        }
      });

    mountCommon();

    // 1) Åbn brikken og tjek den kompakte Bekræftet-checkbox: fravalg viser `💡 Bekræftet` og gemmer `tentative: true`
    /** @type {HTMLElement} */ (host.querySelector('.vsched-block[data-bid="top-bk-1"]')).click();
    const confChk = /** @type {HTMLInputElement} */ (host.querySelector('#vm-confirmed-chk'));
    const confTxt = /** @type {HTMLElement} */ (host.querySelector('#vm-confirmed-txt'));
    expect(confChk).toBeTruthy();
    expect(confChk.checked).toBe(true);
    expect(confTxt.textContent).toBe('Bekræftet');

    confChk.checked = false;
    confChk.dispatchEvent(new Event('change', { bubbles: true }));
    expect(confTxt.textContent).toBe('💡 Bekræftet');

    // 2) Kopiér brikken til udklipsholderen (`📋 Kopiér`)
    /** @type {HTMLElement} */ (host.querySelector('#vm-copy-clip')).click();
    expect(getScheduleBlockClipboard()?.block?.title).toBe('Padelbaner 1-4 (La Santa)');
    expect(getScheduleBlockClipboard()?.block?.tentative).toBe(true);

    // 3) Åbn brikken igen og flyt den med 1 klik fra Fællesskema direkte over til `🔒 Bookinger`
    /** @type {HTMLElement} */ (host.querySelector('.vsched-block[data-bid="top-bk-1"]')).click();
    const moveToBookingBtn = /** @type {HTMLElement} */ (
      host.querySelector('.btn-vm-transfer-track[data-target-track="trk-book"][data-transfer-mode="move"]')
    );
    expect(moveToBookingBtn).toBeTruthy();
    moveToBookingBtn.click();
    await Promise.resolve();

    expect(commonSched).toHaveLength(0);
    expect(bookingTrackSched).toHaveLength(1);
    expect(bookingTrackSched[0].title).toBe('Padelbaner 1-4 (La Santa)');
    expect(bookingTrackSched[0].staffOnly).toBe(true);

    // 4) Gå ind på et helt andet ugeskema (fx Normaluge med `Hele ugen`) og klik `📥 Indsæt` -> lander på Lørdag (`lor`)!
    /** @type {Array<any>} */
    let otherWeekSched = [];
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    mountVisualScheduleEditor(host2, {
      schedule: otherWeekSched,
      mode: 'week_override',
      dayCount: 7,
      title: 'Uge 12 — Andet skema',
      onChange: (next) => {
        otherWeekSched = next.map((x) => ({ ...x }));
      }
    });
    /** @type {HTMLElement} */ (host2.querySelector('.btn-vsched-layout[data-vlayout="grid"]')).click();
    const pasteBtn = /** @type {HTMLElement} */ (host2.querySelector('#btn-vsched-paste-clip'));
    expect(pasteBtn).toBeTruthy();
    pasteBtn.click();

    expect(otherWeekSched).toHaveLength(1);
    expect(otherWeekSched[0].title).toBe('Padelbaner 1-4 (La Santa)');
    expect(otherWeekSched[0].day).toBe('lor');
    expect(otherWeekSched[0].tentative).toBe(true);

    // Ryd udklipsholderen med `×`
    /** @type {HTMLElement} */ (host2.querySelector('#btn-vsched-clear-clip')).click();
    expect(getScheduleBlockClipboard()).toBeNull();
    expect(host2.querySelector('#btn-vsched-paste-clip')).toBeNull();

    host.remove();
    host2.remove();
  });

  it('holder fuldskærms-skemaet rent uden Hvad sker der i huset, Print A4 og UV/pæd. samvær/UBAK, bruger kun ikoner på Vindue/Fuldskærm og har sporskifter der bevarer fuldskærm', async () => {
    const { mountVisualScheduleEditor } = await import('../src/ui/visual-schedule.js');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const tracksData = {
      __common__: [
        {
          id: 'c1',
          day: 'man',
          start: '09:00',
          end: '11:00',
          title: 'Fælles morgentræning',
          type: 'undervisning',
          ubakPct: 60
        }
      ],
      'trk-cykl': [
        {
          id: 'cy1',
          day: 'man',
          start: '09:00',
          end: '12:00',
          title: 'Landevejscykling',
          type: 'undervisning',
          ubakPct: 50
        }
      ]
    };
    let activeTrackId = '__common__';
    const mountPresTest = () =>
      mountVisualScheduleEditor(host, {
        schedule: tracksData[activeTrackId],
        mode: 'special',
        dayCount: 5,
        title: activeTrackId === '__common__' ? 'Playitas — Fællesskema' : 'Playitas — Cykling',
        subtitle: 'Fre 26/02 kl. 04:00 → Fre 05/03 kl. 22:30',
        presentationTracks: [
          { id: '__common__', label: '🌐 Fællesskema', active: activeTrackId === '__common__' },
          { id: 'trk-cykl', label: '🚴 Cykling', active: activeTrackId === 'trk-cykl' }
        ],
        onSelectPresentationTrack: (nextId) => {
          activeTrackId = nextId;
          mountPresTest();
        }
      });
    mountPresTest();
    /** @type {HTMLElement} */ (host.querySelector('#btn-vsched-present')).click();
    const overlay = /** @type {HTMLElement} */ (host.querySelector('#vsched-present-overlay'));
    expect(overlay).toBeTruthy();
    expect(overlay.querySelector('#vp-open-hp')).toBeNull();
    expect(overlay.querySelector('#vp-print')).toBeNull();
    expect(overlay.textContent).not.toContain('UV-timer');
    expect(overlay.textContent).not.toContain('pæd. samvær');
    expect(overlay.textContent).not.toContain('UBAK');
    expect(overlay.querySelector('.vb-ubak')).toBeNull();
    const fsBtn = overlay.querySelector('#vp-native-fs');
    if (fsBtn) {
      expect((fsBtn.textContent || '').trim()).toBe('');
      expect(fsBtn.querySelector('svg')).toBeTruthy();
    }
    const cyklBtn = /** @type {HTMLElement} */ (overlay.querySelector('[data-vptrack="trk-cykl"]'));
    expect(cyklBtn).toBeTruthy();
    cyklBtn.click();
    const overlayAfter = /** @type {HTMLElement} */ (host.querySelector('#vsched-present-overlay'));
    expect(overlayAfter).toBeTruthy();
    expect(overlayAfter.textContent).toContain('Playitas — Cykling');
    expect(overlayAfter.textContent).toContain('Landevejscykling');
    /** @type {HTMLElement} */ (overlayAfter.querySelector('#vp-close')).click();
    host.remove();
  });
});
