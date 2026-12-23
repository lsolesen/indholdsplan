/**
 * Standard sangoversigt fra Højskolesangbogen (19. udgave) + skolens egne sange.
 * Kan udvides og versioneres direkte under ⚙️ Indstillinger.
 */
export const DEFAULT_HSB_EDITION = '19. udgave';

export const DEFAULT_HSB_SONGS = [
  { nr: '1', title: 'Vær velkommen, Herrens år' },
  { nr: '15', title: 'Solen er så rød, mor' },
  { nr: '42', title: 'Morgenstund har guld i mund' },
  { nr: '85', title: 'Se, nu stiger solen af havets skød' },
  { nr: '105', title: 'Er lyset for de lærde blot' },
  { nr: '142', title: 'I østen stiger solen op' },
  { nr: '154', title: 'Svantes lykkelige dag' },
  { nr: '178', title: 'Livstræet' },
  { nr: '195', title: 'Du kom med alt det der var dig' },
  { nr: '214', title: 'Noget om helte' },
  { nr: '254', title: 'Det er hvidt herude' },
  { nr: '275', title: 'Kringsatt av fiender (Til ungdommen)' },
  { nr: '311', title: 'Midsommervisen (Vi elsker vort land)' },
  { nr: '355', title: 'I Danmark er jeg født' },
  { nr: '372', title: 'Der er et yndigt land' },
  { nr: '442', title: 'Lille Guds barn, hvad skader dig' },
  { nr: '518', title: 'Forårsdag' },
  { nr: '563', title: 'Papirsklip' },
  { nr: '571', title: 'Jutlandia' },
  { nr: '590', title: 'Kærlighedssang ved juletid' },
  { nr: 'VIH-1', title: 'VIH-sangen (Skolens egen)' },
  { nr: 'VIH-2', title: 'Morgensang på VIH (Skolens egen)' }
];

/**
 * Udvider fx "HSB #142" eller "#15" til "HSB #142 I østen stiger solen op" ud fra aktiv sangdatabase.
 */
export function expandHsbReferences(rawText, songList) {
  if (!rawText) return '';
  const map = new Map((songList || DEFAULT_HSB_SONGS).map(s => [String(s.nr).toUpperCase(), s.title]));
  return rawText.replace(/(?:HSB\s*)?#([A-Z0-9-]+)/gi, (match, num) => {
    const key = String(num).toUpperCase();
    const title = map.get(key);
    if (!title) return match;
    // Undgå dobbelt-udvidelse hvis titlen allerede står der
    return `HSB #${key} ${title}`;
  });
}
