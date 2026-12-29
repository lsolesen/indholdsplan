import fs from 'node:fs';

/** @type {string | null} */
let cachedF2027Json = null;
/** @type {string | null} */
let cachedMasterCalendarJson = null;

export function createInitialSeed() {
  if (cachedF2027Json === null) {
    cachedF2027Json = fs.readFileSync(new URL('../../public/seeds/f2027.json', import.meta.url), 'utf8');
  }
  return JSON.parse(cachedF2027Json);
}

export function createInitialMasterCalendar() {
  if (cachedMasterCalendarJson === null) {
    cachedMasterCalendarJson = fs.readFileSync(
      new URL('../../public/seeds/master-calendar.json', import.meta.url),
      'utf8'
    );
  }
  return JSON.parse(cachedMasterCalendarJson);
}
