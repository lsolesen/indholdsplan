/**
 * Bruger-specifik hukommelse for sammenklappelige sektioner og visningsform (Liste vs. Ugerækker)
 * på Fag & Lektionsplaner (`src/ui/course-section-prefs.js`).
 */

const STORAGE_PREFIX = 'vih_course_ui_prefs_v1';

/** @type {Map<string, Record<string, any>>} */
const memoryPrefsByUser = new Map();

/**
 * @param {string | null | undefined} userId
 * @returns {string}
 */
function resolveStorageKey(userId) {
  const clean =
    String(userId || 'anon')
      .trim()
      .toLowerCase() || 'anon';
  return `${STORAGE_PREFIX}::${clean}`;
}

/**
 * @param {string | null | undefined} userId
 * @returns {Record<string, any>}
 */
function readUserPrefsBag(userId) {
  const key = resolveStorageKey(userId);
  if (memoryPrefsByUser.has(key)) {
    return memoryPrefsByUser.get(key) || {};
  }
  /** @type {Record<string, any>} */
  let parsed = {};
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') parsed = obj;
      }
    } catch {}
  }
  memoryPrefsByUser.set(key, parsed);
  return parsed;
}

/**
 * @param {string | null | undefined} userId
 * @param {Record<string, any>} bag
 */
function writeUserPrefsBag(userId, bag) {
  const key = resolveStorageKey(userId);
  memoryPrefsByUser.set(key, bag);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(bag));
    } catch {}
  }
}

/**
 * Læser om en given sektion (`meta`, `purpose`, `todos`, `lessons`, `notes`, `ubak`, `stories`) skal være åben.
 * Bruger gemt præference pr. fag hvis den findes, ellers brugerens seneste valg for sektionstypen, ellers `defaultOpen`.
 *
 * @param {string | null | undefined} userId
 * @param {string} offeringId
 * @param {string} sectionKey
 * @param {boolean} defaultOpen
 * @returns {boolean}
 */
export function getCourseSectionOpenPref(userId, offeringId, sectionKey, defaultOpen) {
  const bag = readUserPrefsBag(userId);
  const perCourseKey = `sec::${offeringId}::${sectionKey}`;
  if (typeof bag[perCourseKey] === 'boolean') return bag[perCourseKey];
  const globalSecKey = `sec_default::${sectionKey}`;
  if (typeof bag[globalSecKey] === 'boolean') return bag[globalSecKey];
  return Boolean(defaultOpen);
}

/**
 * Gemmer åben/lukket status for en sektion på fagsiden for den aktuelle bruger.
 *
 * @param {string | null | undefined} userId
 * @param {string} offeringId
 * @param {string} sectionKey
 * @param {boolean} isOpen
 */
export function setCourseSectionOpenPref(userId, offeringId, sectionKey, isOpen) {
  const bag = readUserPrefsBag(userId);
  bag[`sec::${offeringId}::${sectionKey}`] = Boolean(isOpen);
  bag[`sec_default::${sectionKey}`] = Boolean(isOpen);
  writeUserPrefsBag(userId, bag);
}

/**
 * Binder `toggle`-lyttere på alle `<details data-course-sec="...">` i containeren.
 *
 * @param {HTMLElement} container
 * @param {string | null | undefined} userId
 * @param {string} offeringId
 */
export function bindCourseCollapsibleSections(container, userId, offeringId) {
  container.querySelectorAll('details[data-course-sec]').forEach((det) => {
    if (!(det instanceof HTMLDetailsElement)) return;
    const secKey = det.dataset.courseSec || '';
    if (!secKey) return;
    det.addEventListener('toggle', () => {
      setCourseSectionOpenPref(userId, offeringId, secKey, det.open);
    });
  });
}

/**
 * Henter brugerens foretrukne lektionsplan-layout (`'list'` eller `'week_matrix'`) for et fag.
 *
 * @param {string | null | undefined} userId
 * @param {string} offeringId
 * @returns {'list' | 'week_matrix'}
 */
export function getCourseLessonLayoutPref(userId, offeringId) {
  const bag = readUserPrefsBag(userId);
  const perCourse = bag[`layout::${offeringId}`];
  if (perCourse === 'week_matrix' || perCourse === 'list') return perCourse;
  const globalPref = bag.layout_default;
  return globalPref === 'week_matrix' ? 'week_matrix' : 'list';
}

/**
 * Gemmer brugerens foretrukne lektionsplan-layout (`'list'` eller `'week_matrix'`).
 *
 * @param {string | null | undefined} userId
 * @param {string} offeringId
 * @param {'list' | 'week_matrix'} layout
 */
export function setCourseLessonLayoutPref(userId, offeringId, layout) {
  const bag = readUserPrefsBag(userId);
  const clean = layout === 'week_matrix' ? 'week_matrix' : 'list';
  bag[`layout::${offeringId}`] = clean;
  bag.layout_default = clean;
  writeUserPrefsBag(userId, bag);
}
