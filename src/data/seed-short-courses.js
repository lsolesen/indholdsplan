/**
 * Startdata for Korte Højskolekurser på Vejle Idrætshøjskole (`src/data/seed-short-courses.js`).
 */

import { syncShortCoursesFromAnnualPlan } from '../domain/short-courses-engine.js';

function buildDefaultShortCourseYearFrameworkDocs() {
  return {
    purposeAndValues:
      '<p>Vejle Idrætshøjskoles korte kurser bygger på folkehøjskolelovens hovedsigte om <strong>livsoplysning, folkelig oplysning og demokratisk dannelse</strong>. Gennem idræt, bevægelse, foredrag, sang og samtale udfordres kursisterne både kropsligt og eksistentielt i mødet med andre mennesker på tværs af alder og baggrund.</p>',
    pedagogicalCommunity:
      '<p>Det pædagogisk tilrettelagte samvær er en integreret del af alle korte kurser på skolen. Dagen rammesættes af fælles morgensamlinger med sang fra Højskolesangbogen og livsoplysende oplæg, fælles måltider i spisesalen samt fælles aftenarrangementer, foredrag, sangaftener og højskoleaftener på tværs af ugens sideløbende kurser.</p>',
    opennessAndAdmission:
      '<p>Alle korte højskolekurser på Vejle Idrætshøjskole er <strong>åbne for alle</strong>, annonceres offentligt på <code>vih.dk</code> og i Højskoleforeningens katalog, og tilmelding sker individuelt og direkte til højskolen. Deltagere på almindelige korte kurser er fyldt 17½ år ved kursets start. På skolens <em>Familiehøjskole</em> deltager børn og unge sammen med forældre/bedsteforældre med et særskilt tilrettelagt undervisnings- og samværsprogram for både voksne og børn.</p>',
    teachingLanguage:
      '<p>Undervisning og fællessamlinger på skolens korte kurser foregår på <strong>dansk</strong>.</p>',
    teacherQualifications:
      '<p>Kurserne ledes og gennemføres af Vejle Idrætshøjskoles fastansatte højskolelærere i samspil med udvalgte timelærere og faglige gæsteundervisere, så kurserne bærer tydeligt præg af højskolens pædagogiske tradition og værdigrundlag, og så timelærerandelen samlet på skoleåret holdes væsentligt under lovens 25 %-grænse.</p>'
  };
}

export function buildEmptyShortCourseYearDoc(yearId, annualPlan = null) {
  const base = {
    id: yearId,
    label: annualPlan?.label || `Skoleåret ${yearId}`,
    departments: [],
    yearDocs: buildDefaultShortCourseYearFrameworkDocs(),
    defaultApprover: annualPlan?.principalName || 'Søren Steiniche (Forstander)',
    boardDelegationDate: annualPlan?.approvedDate || '2026-06-18',
    sharedWeekFrames: {},
    courses: [],
    deletedIds: {},
    updatedAt: '2026-12-25T08:00:00Z'
  };
  if (annualPlan) {
    return syncShortCoursesFromAnnualPlan(base, annualPlan).updatedYearDoc;
  }
  return base;
}

function buildUge27SharedWeekFrame() {
  const dates = [
    '2027-07-03',
    '2027-07-04',
    '2027-07-05',
    '2027-07-06',
    '2027-07-07',
    '2027-07-08',
    '2027-07-09'
  ];
  const blocks = [
    { id: 'u27-sat-din', day: 'd_2027-07-03', start: '18:00', end: '19:00', title: 'Aftensmad', type: 'pause', ubakPct: 0, color: '#e2e8f0', textColor: '#334155' },
    { id: 'u27-sat-vel', day: 'd_2027-07-03', start: '19:15', end: '21:15', title: 'Velkomst, fællessang & rundvisning på højskolen', type: 'undervisning', ubakPct: 100, color: '#7c3aed', textColor: '#ffffff', content: 'Introduktion til højskoleugen, skolens historie, fællessang fra Højskolesangbogen og mødet på tværs af ugens hold.' }
  ];

  const middleDates = dates.slice(1, 6);
  const eveTitles = [
    'Højskoleaften: Fortælling, sang & fællesskab',
    'Fælles foredrag i Foredragssalen: Det gode liv i bevægelse',
    'Sangaften & fortællinger fra Højskolesangbogen',
    'Åben højskoleaften: Kulturforedrag & debat',
    'Festaften med sang, indslag & kulturelt samvær'
  ];

  middleDates.forEach((iso, idx) => {
    const dk = `d_${iso}`;
    blocks.push(
      { id: `u27-bf-${idx}`, day: dk, start: '07:45', end: '08:30', title: 'Morgenmad', type: 'pause', ubakPct: 0, color: '#e2e8f0', textColor: '#334155' },
      { id: `u27-ms-${idx}`, day: dk, start: '08:30', end: '09:15', title: 'Morgensamling & Fællessang', type: 'undervisning', ubakPct: 100, color: '#a855f7', textColor: '#ffffff', content: 'Dagens morgensamling med livsoplysende oplæg ved højskolens lærere og fællessang fra Højskolesangbogen.' },
      { id: `u27-lu-${idx}`, day: dk, start: '12:15', end: '13:15', title: 'Frokost', type: 'pause', ubakPct: 0, color: '#e2e8f0', textColor: '#334155' },
      { id: `u27-dn-${idx}`, day: dk, start: '18:00', end: '19:00', title: 'Aftensmad', type: 'pause', ubakPct: 0, color: '#e2e8f0', textColor: '#334155' },
      { id: `u27-ev-${idx}`, day: dk, start: '19:30', end: '21:15', title: eveTitles[idx], type: 'undervisning', ubakPct: 100, color: '#7c3aed', textColor: '#ffffff', content: 'Fælles folkeoplysende aftenarrangement med oplæg, samtale og højskolesang for alle ugens kursister.' }
    );
  });

  blocks.push(
    { id: 'u27-fri-bf', day: 'd_2027-07-09', start: '07:45', end: '08:30', title: 'Morgenmad', type: 'pause', ubakPct: 0, color: '#e2e8f0', textColor: '#334155' },
    { id: 'u27-fri-afsl', day: 'd_2027-07-09', start: '08:30', end: '10:15', title: 'Afsluttende morgensamling, evaluering & farvelsang', type: 'undervisning', ubakPct: 100, color: '#a855f7', textColor: '#ffffff', content: 'Fælles afrunding på højskoleugen, refleksion over ugens temaer og fællessang inden hjemrejse.' }
  );

  return {
    week: 27,
    title: 'Fælles ugeramme — Sommerkurser Uge 27 (Lør 3/7 – Fre 9/7)',
    schedule: blocks,
    updatedAt: '2026-12-25T08:00:00Z'
  };
}

export function createInitialShortCourseYears(annualPlansMap = {}) {
  /** @type {Record<string, import('../types.js').ShortCourseYearDoc>} */
  const out = {};

  for (const [yearId, ap] of Object.entries(annualPlansMap || {})) {
    out[yearId] = buildEmptyShortCourseYearDoc(yearId, ap);
  }

  const y2627 = out['2026/2027'];
  if (y2627) {
    y2627.sharedWeekFrames['2027-U27'] = buildUge27SharedWeekFrame();
    const middleDates = ['2027-07-04', '2027-07-05', '2027-07-06', '2027-07-07', '2027-07-08'];

    const outdoor = y2627.courses.find((c) => c.annualCourseId === 'ap-som27-outdoor');
    if (outdoor) {
      outdoor.leaders = ['soren@vih.dk', 'thomas@vih.dk'];
      outdoor.approvedBy = 'Søren Steiniche (Forstander)';
      outdoor.approvedDate = '2027-05-15';
      outdoor.overviewHtml =
        '<p><strong>Outdoor &amp; Adventure</strong> kombinerer aktivt friluftsliv i Vejle Ådal og ved Vejle Fjord med højskolens dannelsestradition, natursyn, samarbejde og fællesskab. Kurset veksler mellem praktisk friluftsundervisning og refleksion over menneskets forhold til naturen, bæredygtighed og modet til at prøve nyt i forpligtende fællesskaber.</p>';
      outdoor.schedule = [];
      const amTopics = [
        'Natursyn, orientering & vandring i Vejle Ådal',
        'Havkajak & sikkerhed på Vejle Fjord',
        'Træklatring, grænser & tillid i fællesskabet',
        'Mountainbike & sporforståelse i Nørreskoven',
        'Bålmad, friluftshåndværk & bæredygtigt naturbrug'
      ];
      const pmTopics = [
        'Samarbejdsøvelser & lejrliv i skoven',
        'Kysttur & naturformidling langs fjorden',
        'Frilufts-etik, allemandsret & dansk naturkultur',
        'Adventure-stafet & fælles refleksion',
        'Opsamling i det fri: Hvad tager vi med hjem?'
      ];
      middleDates.forEach((iso, idx) => {
        const dk = `d_${iso}`;
        outdoor.schedule.push(
          {
            id: `out-am-${idx}`,
            day: dk,
            start: '09:30',
            end: '12:00',
            title: amTopics[idx],
            type: 'undervisning',
            ubakPct: 45,
            color: '#0284c7',
            textColor: '#ffffff',
            teachers: ['soren@vih.dk', 'thomas@vih.dk'],
            content: 'Praktisk friluftsundervisning kombineret med fælles oplæg om natursyn, sikkerhed, samarbejde og naturoplevelse.'
          },
          {
            id: `out-pm-${idx}`,
            day: dk,
            start: '14:00',
            end: '16:30',
            title: pmTopics[idx],
            type: 'undervisning',
            ubakPct: 55,
            color: '#059669',
            textColor: '#ffffff',
            teachers: ['thomas@vih.dk'],
            content: 'Fordybelse i friluftsliv, kultur- og naturformidling samt fælles erfaringsudveksling på holdet.'
          }
        );
      });
    }

    const fam1 = y2627.courses.find((c) => c.annualCourseId === 'ap-som27-fam1');
    if (fam1) {
      fam1.leaders = ['dina@vih.dk', 'martin@vih.dk', 'nanna@vih.dk'];
      fam1.approvedBy = 'Søren Steiniche (Forstander)';
      fam1.approvedDate = '2027-05-15';
      fam1.overviewHtml =
        '<p><strong>Familiehøjskole på Vejle Idrætshøjskole</strong> samler generationer om idræt, leg, sang, fortælling og højskolefællesskab. Formiddagene er opdelt i alderssvarende spor for hhv. voksne og børn med hver deres faglige og almene indhold, mens eftermiddage og aftener samler familierne på tværs til fælles idrætslege, naturture og kulturelt samvær.</p>';
      fam1.schedule = [];
      middleDates.forEach((iso, idx) => {
        fam1.schedule.push({
          id: `fam-pm-${idx}`,
          day: `d_${iso}`,
          start: '14:00',
          end: '16:30',
          title: 'Fælles familieidræt, leg & højskolefællesskab på tværs af generationer',
          type: 'undervisning',
          ubakPct: 60,
          color: '#0d9488',
          textColor: '#ffffff',
          teachers: ['dina@vih.dk', 'martin@vih.dk'],
          content: 'Samarbejdslege, boldspil, naturaktiviteter og fælles refleksion hvor børn, forældre og bedsteforældre mødes i bevægelsesglæde.'
        });
      });
      if (Array.isArray(fam1.subTracks) && fam1.subTracks.length >= 2) {
        fam1.subTracks[0].leaders = ['dina@vih.dk'];
        fam1.subTracks[1].leaders = ['martin@vih.dk', 'nanna@vih.dk'];
        fam1.subTracks[0].schedule = middleDates.map((iso, idx) => ({
          id: `fam-vok-${idx}`,
          day: `d_${iso}`,
          start: '09:30',
          end: '12:00',
          title: 'Voksenspor: Bevægelse, familieliv & livsoplysende samtaler',
          type: 'undervisning',
          ubakPct: 55,
          color: '#0284c7',
          textColor: '#ffffff',
          teachers: ['dina@vih.dk'],
          content: 'Idræt og fysisk træning for voksne kombineret med oplæg og dialog om familieliv, fællesskab og livsbalance.'
        }));
        fam1.subTracks[1].schedule = middleDates.map((iso, idx) => ({
          id: `fam-brn-${idx}`,
          day: `d_${iso}`,
          start: '09:30',
          end: '12:00',
          title: 'Børnespor (6–15 år): Idrætsglæde, fantasi, natur & nye venskaber',
          type: 'undervisning',
          ubakPct: 55,
          color: '#059669',
          textColor: '#ffffff',
          teachers: ['martin@vih.dk', 'nanna@vih.dk'],
          content: 'Aldersopdelt idræt, motorik, samarbejdslege og fortælling med fokus på fællesskab, mod og nysgerrighed.'
        }));
      }
    }
  }

  return out;
}
