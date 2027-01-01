import { describe, expect, it } from 'vitest';
import { evaluateMandatoryWebsiteLinks, sanitizePublicWebsiteUrl } from '../src/domain/website-compliance.js';

describe('Lovpligtig offentliggørelse på hjemmesiden (vih.dk)', () => {
  it('normaliserer kun sikre http/https-links og afviser javascript:-URLs', () => {
    expect(sanitizePublicWebsiteUrl('vih.dk/vaerdigrundlag')).toBe('https://vih.dk/vaerdigrundlag');
    expect(sanitizePublicWebsiteUrl('https://vih.dk/aarsplan')).toBe('https://vih.dk/aarsplan');
    expect(sanitizePublicWebsiteUrl('javascript:alert(1)')).toBe('');
  });

  it('evaluerer alle 4 lovpligtige punkter + engelsksprogede fag korrekt', () => {
    const sem = {
      id: 'F2027',
      startDate: '2027-01-06',
      schoolDocs: {
        schoolValuesWebsiteUrl: 'https://vih.dk/vaerdigrundlag',
        schoolValuesWebsiteCheckedAt: '2027-01-01T10:00:00Z',
        schoolValuesWebsiteCheckedBy: 'LO',
        guidanceWebsiteUrl: 'https://vih.dk/vejledning',
        mentorWebsiteUrl: ''
      },
      offerings: [
        {
          id: 'o1',
          language: 'Dansk / Engelsk',
          websiteUrl: 'https://vih.dk/fag/design',
          websiteStatus: 'ok'
        },
        { id: 'o2', language: 'Engelsk', websiteUrl: '' }
      ]
    };
    const annualPlans = {
      '2026/2027': {
        id: '2026/2027',
        startDate: '2026-08-01',
        endDate: '2027-07-31',
        websiteUrl: 'https://vih.dk/aarsplan-26-27',
        websiteCheckedAt: '2027-01-01T10:00:00Z',
        websiteCheckedBy: 'LO'
      }
    };

    const res = evaluateMandatoryWebsiteLinks(sem, annualPlans);
    expect(res.totalCount).toBe(4);
    expect(res.linkedCount).toBe(3);
    expect(res.readyCount).toBe(2);
    expect(res.allOk).toBe(false);
    expect(res.nonDanishCoursesCount).toBe(2);
    expect(res.nonDanishCheckedCount).toBe(1);
  });
});
