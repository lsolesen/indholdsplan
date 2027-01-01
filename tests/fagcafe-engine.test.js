import { describe, expect, it } from 'vitest';
import {
  countPendingCafeUploads,
  evaluateCafeCompleteness,
  formatCafePitchRichHtml,
  getFagcafeOfferingsForPeriods,
  normalizeCafeConfig,
  resolveCafeSlideLayout,
  resolveOfferingLanguageMode
} from '../src/domain/fagcafe-engine.js';

describe('Fagcafe domænemotor (sprog fra Indholdsplanen, fuldstændighed, HTML-pitch & periodefilter)', () => {
  it('aflæser sprogtilstand og slide-layout direkte fra fagets sprog i Indholdsplanen', () => {
    expect(resolveOfferingLanguageMode('Dansk')).toBe('da');
    expect(resolveOfferingLanguageMode('Engelsk')).toBe('en');
    expect(resolveOfferingLanguageMode('Dansk / Engelsk')).toBe('bilingual');

    const biCafe = normalizeCafeConfig({ pitchDa: 'Kom og dans!', pitchEn: 'Come dance!' }, 'inspiration');
    const enCafe = normalizeCafeConfig({ pitchEn: 'English only pitch' }, 'inspiration');
    expect(resolveCafeSlideLayout(biCafe, 'Dansk / Engelsk')).toBe('bilingual');
    expect(resolveCafeSlideLayout(enCafe, 'Engelsk')).toBe('english_only');
    expect(resolveCafeSlideLayout(biCafe, 'Dansk')).toBe('danish_only');
  });

  it('markerer fag som ufuldstændige (auto-åbne i redigering) når påkrævet sprog-pitch eller billeder mangler', () => {
    const missingEn = evaluateCafeCompleteness({
      language: 'Dansk / Engelsk',
      group: 'inspiration',
      cafe: { pitchDa: '<p>Dansk tekst</p>', pitchEn: '', images: [{ id: '1', url: 'https://vih.dk/a.jpg' }] }
    });
    expect(missingEn.missingDa).toBe(false);
    expect(missingEn.missingEn).toBe(true);
    expect(missingEn.isIncomplete).toBe(true);

    const completeDa = evaluateCafeCompleteness({
      language: 'Dansk',
      group: 'inspiration',
      cafe: {
        pitchDa: '<p><strong>Fed</strong> og klar</p>',
        images: [{ id: '1', url: 'https://vih.dk/a.jpg' }]
      }
    });
    expect(completeDa.isIncomplete).toBe(false);
  });

  it('bevarer fed, kursiv og punktlister i Fagcafe-beskrivelser og filtrerer på åbne perioder', () => {
    const rich = formatCafePitchRichHtml(
      '<p>Vi arbejder med <strong>håndværk</strong>:</p><ul><li>Snitte</li></ul>'
    );
    expect(rich).toContain('<strong>håndværk</strong>');
    expect(rich).toContain('<ul><li>Snitte</li></ul>');

    const sem = {
      offerings: [
        {
          id: 'o1',
          title: 'Salsa',
          group: 'inspiration',
          periodId: 'K2',
          archived: false,
          cafe: {
            enabled: true,
            pitchDa: 'Salsa!',
            images: [{ id: 'i1', url: '', localBlobId: 'b1', focus: 'center', pendingUpload: true }]
          }
        },
        { id: 'o2', title: 'Gammelt fag', group: 'inspiration', periodId: 'K1', archived: false },
        { id: 'o3', title: 'Morgensamling', group: 'faelles', periodId: 'HELE', archived: false }
      ]
    };

    const shown = getFagcafeOfferingsForPeriods(sem, ['K2'], ['inspiration']);
    expect(shown.map((o) => o.id)).toEqual(['o1']);
    expect(countPendingCafeUploads(sem)).toBe(1);
  });
});
