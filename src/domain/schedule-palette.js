/**
 * VIH Skema-paletter & Farvepalette:
 * - NORMAL_PALETTE: Fagblokke til grundskema og normaluger (1-til-1 match med fagene)
 * - DISRUPTION_PALETTE: Standard forstyrrelser & hurtig-indslag (kan frit tilpasses af brugeren i appen!)
 * - SPECIAL_WEEK_PALETTE: Tilpassede brikker til Rejser & Temauger
 * - BLOCK_COLOR_SWATCHES: Fast farvepalette så to moduler altid let får præcis samme farve
 */

export const TIMELINE_CONFIG = {
  startHour: 7,
  endHour: 22,
  pixelPerHour: 38
};

export const DAYS_5 = [
  { key: 'man', label: 'Mandag' },
  { key: 'tir', label: 'Tirsdag' },
  { key: 'ons', label: 'Onsdag' },
  { key: 'tor', label: 'Torsdag' },
  { key: 'fre', label: 'Fredag' }
];

export const DAYS_7 = [...DAYS_5, { key: 'lor', label: 'Lørdag' }, { key: 'son', label: 'Søndag' }];

export const BLOCK_COLOR_SWATCHES = [
  { color: '#38bdf8', textColor: '#0f172a', label: 'Lyseblå (Idræt 1)' },
  { color: '#2563eb', textColor: '#ffffff', label: 'Kongeblå (Idræt 2)' },
  { color: '#0284c7', textColor: '#ffffff', label: 'Havblå (Fordybelse)' },
  { color: '#0d9488', textColor: '#ffffff', label: 'Teal (Teamdyst / Teammøde)' },
  { color: '#22c55e', textColor: '#ffffff', label: 'Grøn (Kompetencefag)' },
  { color: '#eab308', textColor: '#0f172a', label: 'Gul (Inspirationsfag)' },
  { color: '#f59e0b', textColor: '#0f172a', label: 'Rav (Fagcafé / Tur)' },
  { color: '#f97316', textColor: '#ffffff', label: 'Orange (DGL)' },
  { color: '#ef4444', textColor: '#ffffff', label: 'Rød (Fællesmøde / Aflyst)' },
  { color: '#ec4899', textColor: '#ffffff', label: 'Pink (Fællesskab / Event)' },
  { color: '#e879f9', textColor: '#ffffff', label: 'Fuchsia (Fællessang)' },
  { color: '#c084fc', textColor: '#ffffff', label: 'Lys Lilla (Morgensamling)' },
  { color: '#a855f7', textColor: '#ffffff', label: 'Lilla (Connected)' },
  { color: '#7c3aed', textColor: '#ffffff', label: 'Dyb Lilla (Højskoleaften)' },
  { color: '#64748b', textColor: '#ffffff', label: 'Skifergrå (BUFFER / Lærermøde)' },
  { color: '#e2e8f0', textColor: '#334155', label: 'Lys Grå (Måltid / Pause)' }
];

export const NORMAL_PALETTE = [
  {
    id: 'b_idraet1',
    title: 'Idræt 1',
    color: '#38bdf8',
    textColor: '#0f172a',
    duration: 90,
    type: 'undervisning',
    ubakPct: 20
  },
  {
    id: 'b_idraet2',
    title: 'Idræt 2',
    color: '#2563eb',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 20
  },
  {
    id: 'b_kompetence',
    title: 'Kompetencefag',
    color: '#22c55e',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 40
  },
  {
    id: 'b_inspiration',
    title: 'Inspirationsfag',
    color: '#eab308',
    textColor: '#0f172a',
    duration: 90,
    type: 'undervisning',
    ubakPct: 50
  },
  {
    id: 'b_dgl',
    title: 'DGL',
    color: '#f97316',
    textColor: '#ffffff',
    duration: 75,
    type: 'undervisning',
    ubakPct: 100
  },
  {
    id: 'b_morgensamling',
    title: 'Morgensamling',
    color: '#c084fc',
    textColor: '#ffffff',
    duration: 30,
    type: 'undervisning',
    ubakPct: 100
  },
  {
    id: 'b_connected',
    title: 'Connected',
    color: '#a855f7',
    textColor: '#ffffff',
    duration: 30,
    type: 'undervisning',
    ubakPct: 100
  },
  {
    id: 'b_faellessang',
    title: 'Fællessang',
    color: '#e879f9',
    textColor: '#ffffff',
    duration: 45,
    type: 'undervisning',
    ubakPct: 60
  },
  {
    id: 'b_rytme',
    title: 'Fælles Rytme',
    color: '#ec4899',
    textColor: '#ffffff',
    duration: 45,
    type: 'undervisning',
    ubakPct: 60
  },
  {
    id: 'b_aften',
    title: 'Højskoleaften',
    color: '#7c3aed',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 90
  },
  {
    id: 'b_faellesmoede',
    title: 'Fællesmøde',
    color: '#ef4444',
    textColor: '#ffffff',
    duration: 60,
    type: 'undervisning',
    ubakPct: 100
  },
  {
    id: 'b_team',
    title: 'Teammøde',
    color: '#0d9488',
    textColor: '#ffffff',
    duration: 60,
    type: 'samvaer',
    ubakPct: 100
  },
  {
    id: 'b_fordybelse',
    title: 'Fagfordybelse',
    color: '#0284c7',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 40
  },
  {
    id: 'b_buffer',
    title: 'BUFFER',
    color: '#64748b',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 50
  },
  {
    id: 'b_meal',
    title: 'Måltid / Pause',
    color: '#e2e8f0',
    textColor: '#334155',
    duration: 45,
    type: 'pause',
    ubakPct: 0
  }
];

export const DISRUPTION_PALETTE = [
  {
    id: 'd_teamdyst',
    title: '🏆 Teamdyst',
    color: '#0d9488',
    textColor: '#ffffff',
    duration: 120,
    defaultStart: '10:00',
    type: 'samvaer',
    ubakPct: 100,
    quickOnOffDay: true
  },
  {
    id: 'd_faellesskab',
    title: '🤝 Fællesskab',
    color: '#ec4899',
    textColor: '#ffffff',
    duration: 120,
    defaultStart: '14:00',
    type: 'samvaer',
    ubakPct: 100,
    quickOnOffDay: true
  },
  {
    id: 'd_fagcafe',
    title: '🤔 Fagcafé / Fagvalg',
    color: '#f59e0b',
    textColor: '#0f172a',
    duration: 90,
    defaultStart: '13:30',
    type: 'undervisning',
    ubakPct: 60,
    quickOnOffDay: false
  },
  {
    id: 'd_event',
    title: '📣 Særarrangement / Gæst',
    color: '#7c3aed',
    textColor: '#ffffff',
    duration: 120,
    defaultStart: '14:00',
    type: 'undervisning',
    ubakPct: 80,
    quickOnOffDay: false
  },
  {
    id: 'd_udays',
    title: '🧭 U-Days / Fremtidsdag',
    color: '#0284c7',
    textColor: '#ffffff',
    duration: 240,
    defaultStart: '09:00',
    type: 'undervisning',
    ubakPct: 100,
    quickOnOffDay: false
  },
  {
    id: 'd_pf',
    title: '🗓️ PF-møde / Lærermøde',
    color: '#64748b',
    textColor: '#ffffff',
    duration: 120,
    defaultStart: '10:00',
    type: 'pause',
    ubakPct: 0,
    quickOnOffDay: false
  },
  {
    id: 'd_brand',
    title: '🚨 Brandøvelse / Praktisk',
    color: '#f97316',
    textColor: '#ffffff',
    duration: 45,
    defaultStart: '12:45',
    type: 'samvaer',
    ubakPct: 50,
    quickOnOffDay: false
  },
  {
    id: 'd_cancel',
    title: '⚡ Aflyst / Restitution',
    color: '#ef4444',
    textColor: '#ffffff',
    duration: 180,
    defaultStart: '09:00',
    type: 'pause',
    ubakPct: 0,
    quickOnOffDay: false
  }
];

export const SPECIAL_WEEK_PALETTE = [
  {
    id: 's_talk',
    title: 'Oplæg / Fælles UV',
    color: '#2563eb',
    textColor: '#ffffff',
    duration: 90,
    type: 'undervisning',
    ubakPct: 80
  },
  {
    id: 's_workshop',
    title: 'Workshop / Gruppearbejde',
    color: '#38bdf8',
    textColor: '#0f172a',
    duration: 120,
    type: 'undervisning',
    ubakPct: 60
  },
  {
    id: 's_activity',
    title: 'Aktivitet / Praktik',
    color: '#22c55e',
    textColor: '#ffffff',
    duration: 120,
    type: 'undervisning',
    ubakPct: 40
  },
  {
    id: 's_teamdyst',
    title: '🏆 Teamdyst',
    color: '#0d9488',
    textColor: '#ffffff',
    duration: 120,
    type: 'samvaer',
    ubakPct: 100
  },
  {
    id: 's_faellesskab',
    title: '🤝 Fællesskab',
    color: '#ec4899',
    textColor: '#ffffff',
    duration: 120,
    type: 'samvaer',
    ubakPct: 100
  },
  {
    id: 's_excursion',
    title: 'Ekskursion / Tur',
    color: '#f59e0b',
    textColor: '#0f172a',
    duration: 180,
    type: 'undervisning',
    ubakPct: 70
  },
  {
    id: 's_reflect',
    title: 'Refleksion / Evaluering',
    color: '#ef4444',
    textColor: '#ffffff',
    duration: 60,
    type: 'undervisning',
    ubakPct: 100
  },
  {
    id: 's_evening',
    title: 'Aftenprogram / Samvær',
    color: '#7c3aed',
    textColor: '#ffffff',
    duration: 90,
    type: 'samvaer',
    ubakPct: 100
  },
  {
    id: 's_meal',
    title: 'Måltid / Pause',
    color: '#e2e8f0',
    textColor: '#334155',
    duration: 45,
    type: 'pause',
    ubakPct: 0
  },
  {
    id: 's_travel',
    title: 'Transport / Praktisk',
    color: '#64748b',
    textColor: '#ffffff',
    duration: 90,
    type: 'pause',
    ubakPct: 0
  }
];

export function computeContrastTextColor(hex) {
  const clean = String(hex || '#2563eb').replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#0f172a' : '#ffffff';
}
