import { describe, expect, it } from 'vitest';
import {
  buildNewOfferingPayloadFromTemplate,
  parseLegacyCourseTemplateJson
} from '../src/domain/course-template-import.js';

describe('Opret nyt fag fra tidligere semester eller legacy JSON', () => {
  it('parser både enkelt legacy-fag og array af fag samt renser HTML', () => {
    const raw = JSON.stringify({
      semester: 'E2023',
      title: 'Kajak & Hav',
      language: 'Dansk',
      ubakPct: 30,
      purpose: '<p>Lær teknik</p><script>evil()</script>',
      lessons: [{ title: 'Makkerredning', content: 'Øvelser i fjorden' }]
    });
    const res = parseLegacyCourseTemplateJson(raw);
    expect(res.error).toBe('');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.purpose).toContain('<p>Lær teknik</p>');
    expect(res.items[0]?.purpose).not.toContain('<script>');
    expect(res.items[0]?.previousLessons).toHaveLength(1);
  });

  it('respekterer afkrydsninger ved bygning af nyt fag-payload', () => {
    const tpl = parseLegacyCourseTemplateJson(
      JSON.stringify({
        title: 'Salsa',
        ubakPct: 50,
        purpose: '<p>Dans</p>',
        cafe: { pitchDa: '<p>Kom med!</p>' },
        lessons: [{ title: 'Grundtrin', content: 'Rytme' }]
      })
    ).items[0];

    const payload = buildNewOfferingPayloadFromTemplate({
      title: 'Salsa & Tango',
      group: 'inspiration',
      periodId: 'K2',
      language: 'Dansk',
      teachers: ['jd@vih.dk'],
      template: tpl,
      includeProse: true,
      includeUbak: false,
      includeCafe: true,
      includeLessons: true
    });

    expect(payload.title).toBe('Salsa & Tango');
    expect(payload.purpose).toContain('Dans');
    expect(payload.ubakPct).toBeUndefined();
    expect(payload.cafe?.pitchDa).toContain('Kom med!');
    expect(payload.previousLessons).toHaveLength(1);
  });
});
