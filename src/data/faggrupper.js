/**
 * Letvægts-konstanter for VIHs 6 faggrupper og minimum-UBAK.
 * Udskilt fra den 675 KB store seed-f2027.js, så hovedbundlen starter lynhurtigt uden at hente seed-data.
 */
export const FAGGRUPPER = {
  idraet_b1: { id: 'idraet_b1', label: 'Idræt 1 (Blok 1)', minUbak: 20, color: '#0284c7' },
  idraet_b2: { id: 'idraet_b2', label: 'Idræt 2 (Blok 2)', minUbak: 20, color: '#2563eb' },
  kompetence: { id: 'kompetence', label: 'Kompetencefag', minUbak: 40, color: '#7c3aed' },
  inspiration: { id: 'inspiration', label: 'Inspirationsfag', minUbak: 10, color: '#d97706' },
  dgl: { id: 'dgl', label: 'Det Gælder Livet', minUbak: 100, color: '#f97316' },
  faelles: { id: 'faelles', label: 'Fællesfag', minUbak: 60, color: '#059669' }
};
