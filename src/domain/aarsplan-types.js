/**
 * Domænekonstanter for kursustyper og takster på Skolens Årsplan
 * (jf. Højskolelovens § 9 stk. 5, § 15 stk. 2 og Tilskudsbekendtgørelsen § 12 & § 20).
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
