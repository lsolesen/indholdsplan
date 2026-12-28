/**
 * Letvægts-kategorier, spor og auto-kategorisering for den tværgående Årskalender (VIH · VIES · KURSUS).
 * Udskilt fra seed-calendar.js, så kalender-metadata fylder < 4 KB i hovedbundlen.
 */

import { inferTypedCalendarStatus } from './calendar-status.js';

export const CALENDAR_CATEGORIES = {
  weekend: {
    id: 'weekend',
    label: '🏡 Weekend',
    short: 'Weekend',
    color: '#0284c7',
    bg: '#e0f2fe',
    fg: '#0369a1'
  },
  rejse_tema: {
    id: 'rejse_tema',
    label: '✈️ Rejse & Temauge',
    short: 'Rejse/Tema',
    color: '#2563eb',
    bg: '#dbeafe',
    fg: '#1e40af'
  },
  scene_kultur: {
    id: 'scene_kultur',
    label: '🎭 På scenen & Live fra',
    short: 'Scenen/Kultur',
    color: '#7c3aed',
    bg: '#ede9fe',
    fg: '#5b21b6'
  },
  fagdag: {
    id: 'fagdag',
    label: '⚡ Fagdag & Omlagt UV',
    short: 'Fagdag',
    color: '#d97706',
    bg: '#fef3c7',
    fg: '#92400e'
  },
  faellesskab: {
    id: 'faellesskab',
    label: '🤝 Fællesskab & Tradition',
    short: 'Fællesskab',
    color: '#059669',
    bg: '#d1fae5',
    fg: '#065f46'
  },
  hus_praktisk: {
    id: 'hus_praktisk',
    label: '🧹 Hus & Praktisk',
    short: 'Praktisk',
    color: '#475569',
    bg: '#f1f5f9',
    fg: '#334155'
  },
  personale: {
    id: 'personale',
    label: '👥 Personale & Møder',
    short: 'Personale',
    color: '#dc2626',
    bg: '#fee2e2',
    fg: '#991b1b'
  }
};

export const WEEKEND_SUBTYPES = {
  aktivitetsweekend: {
    id: 'aktivitetsweekend',
    label: 'Aktivitetsweekend (inkl. introweekend)',
    short: 'Aktivitetswk.'
  },
  restitution: { id: 'restitution', label: 'Restitutionsweekend', short: 'Restitution' },
  aaben_weekend: { id: 'aaben_weekend', label: 'Åben weekend (inkl. m. café)', short: 'Åben wk.' },
  introfest: { id: 'introfest', label: 'Introfest', short: 'Introfest' },
  weekendarrangement: { id: 'weekendarrangement', label: 'Weekendarrangement', short: 'Wk.arrang.' },
  rejseweekend: { id: 'rejseweekend', label: 'Rejseweekend', short: 'Rejsewk.' }
};

export const CALENDAR_TRACKS = {
  vih: { id: 'vih', label: '🔵 VIH', fullLabel: 'Vejle Idrætshøjskole', color: '#1d4ed8', bg: '#eff6ff' },
  vies: {
    id: 'vies',
    label: '🟠 VIES',
    fullLabel: 'Vejle Idrætsefterskole',
    color: '#ea580c',
    bg: '#fff7ed'
  },
  kursus: { id: 'kursus', label: '🟣 KURSUS', fullLabel: 'Kursuscenter', color: '#7e22ce', bg: '#faf5ff' }
};

export function autoInferVihMetaFromTitle(rawTitle, existing = /** @type {any} */ (null)) {
  const title = String(rawTitle || '').trim();
  const t = title.toLowerCase();
  const inferredStatus = inferTypedCalendarStatus(title, existing);

  if (existing && existing.category && existing.customCategoryLocked) {
    return {
      category: existing.category,
      weekendType: existing.weekendType || '',
      status: inferredStatus,
      audience: existing.audience || 'all'
    };
  }

  if (t.includes('introweekend') || t.includes('aktivitetsweekend')) {
    return { category: 'weekend', weekendType: 'aktivitetsweekend', status: inferredStatus, audience: 'all' };
  }
  if (t.includes('restitutionsweekend')) {
    return { category: 'weekend', weekendType: 'restitution', status: inferredStatus, audience: 'all' };
  }
  if (t.includes('åben weekend')) {
    return { category: 'weekend', weekendType: 'aaben_weekend', status: inferredStatus, audience: 'all' };
  }
  if (t.includes('introfest')) {
    return { category: 'weekend', weekendType: 'introfest', status: inferredStatus, audience: 'all' };
  }
  if (t.includes('weekendarrangement')) {
    return {
      category: 'weekend',
      weekendType: 'weekendarrangement',
      status: inferredStatus,
      audience: 'all'
    };
  }
  if (
    [
      'rejseuge',
      'la santa',
      'adventurerejse',
      'vih eller rejse',
      'folkemøde',
      'performanceuge',
      'frivillighedsuge',
      'knæk cancer',
      'forræder',
      'temadage'
    ].some((k) => t.includes(k))
  ) {
    const wsub = ['rejseuge', 'la santa', 'adventurerejse', 'vih eller rejse'].some((k) => t.includes(k))
      ? 'rejseweekend'
      : '';
    return { category: 'rejse_tema', weekendType: wsub, status: inferredStatus, audience: 'all' };
  }
  if (
    [
      'på scenen',
      'live fra',
      'courage to care',
      'fredericia',
      'danmarksindsamling',
      'koncert',
      'foredrag'
    ].some((k) => t.includes(k))
  ) {
    return { category: 'scene_kultur', weekendType: '', status: inferredStatus, audience: 'all' };
  }
  if (
    [
      'kompetencedag',
      'kompetencefag',
      'idrætsdag',
      'idræt 1 / 2',
      '5. klasses',
      'u-days',
      'dm i skills',
      'styrkeløft'
    ].some((k) => t.includes(k))
  ) {
    return { category: 'fagdag', weekendType: '', status: inferredStatus, audience: 'all' };
  }
  if (
    [
      'pf-møde',
      'årsmøde ffd',
      'forårsmødet',
      'idrætsmøde',
      'højskoledag',
      'julefrokost ansatte',
      'lærermøde'
    ].some((k) => t.includes(k))
  ) {
    return { category: 'personale', weekendType: '', status: inferredStatus, audience: 'staff' };
  }
  if (
    [
      'ankomst',
      'sidste dag',
      'outro',
      'farvel',
      'hovedrengøring',
      'arbejdsdag',
      'værelsesskifte',
      'møder til frokost'
    ].some((k) => t.includes(k))
  ) {
    return { category: 'hus_praktisk', weekendType: '', status: inferredStatus, audience: 'all' };
  }
  const wsub = t.includes('gensynsweekend') || t.includes('sort fjord') ? 'weekendarrangement' : '';
  return {
    category: existing?.category || 'faellesskab',
    weekendType: existing?.weekendType || wsub,
    status: inferredStatus,
    audience: existing?.audience || 'all'
  };
}
