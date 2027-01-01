/**
 * Letvægts-konstanter for VIHs 6 faggrupper og minimum-UBAK.
 * Udskilt fra seed-data, så hovedbundlen starter lynhurtigt.
 */
export const FAGGRUPPER = {
  idraet_b1: { id: 'idraet_b1', label: 'Idræt 1', minUbak: 20, color: '#0284c7' },
  idraet_b2: { id: 'idraet_b2', label: 'Idræt 2', minUbak: 20, color: '#2563eb' },
  kompetence: { id: 'kompetence', label: 'Kompetencefag', minUbak: 40, color: '#7c3aed' },
  inspiration: { id: 'inspiration', label: 'Inspirationsfag', minUbak: 10, color: '#d97706' },
  dgl: { id: 'dgl', label: 'Det Gælder Livet', minUbak: 100, color: '#f97316' },
  faelles: { id: 'faelles', label: 'Fællesfag', minUbak: 60, color: '#059669' }
};

/**
 * Mapper en faggruppe-nøgle (fx 'idraet_b1' / 'idraet_b2') til dens bloknøgle i sem.groupMeta ('idraet').
 * @param {string} groupKey
 */
function getGroupMetaKey(groupKey) {
  if (groupKey === 'idraet_b1' || groupKey === 'idraet_b2') return 'idraet';
  return String(groupKey || '');
}

/**
 * Returnerer semesterets gældende minimums-UBAK (%) for en faggruppe
 * (læser først gemt værdi i sem.groupMeta, med FAGGRUPPER-standarden som fallback).
 * @param {any} sem
 * @param {string} groupKey
 * @returns {number}
 */
export function getGroupMinUbak(sem, groupKey) {
  const metaKey = getGroupMetaKey(groupKey);
  const gm = sem?.groupMeta?.[metaKey] || sem?.groupMeta?.[groupKey];
  if (gm && gm.minUbakPct !== undefined && gm.minUbakPct !== null && gm.minUbakPct !== '') {
    const n = Number(gm.minUbakPct);
    if (!Number.isNaN(n)) return Math.max(0, Math.min(100, n));
  }
  return FAGGRUPPER[groupKey]?.minUbak ?? 0;
}
