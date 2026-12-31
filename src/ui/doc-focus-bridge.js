/**
 * Dybdelink-bro og bruger-hukommelse for sammenklappelige lovkravs-sektioner og FFD-tjeklisten
 * (`src/ui/doc-focus-bridge.js`).
 */

const STORAGE_PREFIX = 'vih_law_and_docs_prefs_v1';
/** @type {Map<string, Record<string, any>>} */
const memByUser = new Map();

/** @type {{ targetId: string, expiresAt: number } | null} */
let pendingDocSectionFocus = null;

/**
 * @param {string | null | undefined} userId
 */
function readBag(userId) {
  const key = `${STORAGE_PREFIX}::${
    String(userId || 'anon')
      .trim()
      .toLowerCase() || 'anon'
  }`;
  if (memByUser.has(key)) return memByUser.get(key) || {};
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
  memByUser.set(key, parsed);
  return parsed;
}

/**
 * @param {string | null | undefined} userId
 * @param {Record<string, any>} bag
 */
function writeBag(userId, bag) {
  const key = `${STORAGE_PREFIX}::${
    String(userId || 'anon')
      .trim()
      .toLowerCase() || 'anon'
  }`;
  memByUser.set(key, bag);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(bag));
    } catch {}
  }
}

/**
 * @param {string | null | undefined} userId
 * @param {string} prefKey
 * @param {boolean} defaultOpen
 * @returns {boolean}
 */
export function getLawOrDocOpenPref(userId, prefKey, defaultOpen) {
  const bag = readBag(userId);
  return typeof bag[prefKey] === 'boolean' ? bag[prefKey] : Boolean(defaultOpen);
}

/**
 * @param {string | null | undefined} userId
 * @param {string} prefKey
 * @param {boolean} isOpen
 */
export function setLawOrDocOpenPref(userId, prefKey, isOpen) {
  const bag = readBag(userId);
  bag[prefKey] = Boolean(isOpen);
  writeBag(userId, bag);
}

/**
 * Binder `toggle`-hukommelse på alle `<details data-doc-pref="...">` i containeren.
 * @param {HTMLElement} container
 * @param {string | null | undefined} userId
 */
export function bindRememberedDetails(container, userId) {
  container.querySelectorAll('details[data-doc-pref]').forEach((el) => {
    if (!(el instanceof HTMLDetailsElement)) return;
    const prefKey = el.dataset.docPref || '';
    if (!prefKey) return;
    el.addEventListener('toggle', () => {
      setLawOrDocOpenPref(userId, prefKey, el.open);
    });
  });
}

/**
 * Registrerer at næste visning skal åbne, scrolle til og fremhæve en specifik dokument-boks (`#id`).
 * @param {string} targetId
 */
export function requestDocSectionFocus(targetId) {
  if (!targetId) return;
  pendingDocSectionFocus = {
    targetId,
    expiresAt: Date.now() + 4000
  };
}

/**
 * Forbruger og udfører et ventende dybdelink-fokus i containeren (åbner `<details>`, ruller i fokus og flasher).
 * @param {HTMLElement} container
 * @param {string | null | undefined} [userId]
 */
export function consumePendingDocSectionFocus(container, userId = '') {
  if (!pendingDocSectionFocus) return;
  if (pendingDocSectionFocus.expiresAt < Date.now()) {
    pendingDocSectionFocus = null;
    return;
  }
  const { targetId } = pendingDocSectionFocus;
  const el = container.querySelector(`#${CSS.escape(targetId)}`);
  if (!(el instanceof HTMLElement)) return;
  pendingDocSectionFocus = null;

  if (el instanceof HTMLDetailsElement) {
    el.open = true;
    if (el.dataset.docPref) {
      setLawOrDocOpenPref(userId, el.dataset.docPref, true);
    }
  } else {
    const parentDet = el.closest('details');
    if (parentDet instanceof HTMLDetailsElement) {
      parentDet.open = true;
      if (parentDet.dataset.docPref) {
        setLawOrDocOpenPref(userId, parentDet.dataset.docPref, true);
      }
    }
  }

  setTimeout(() => {
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    el.classList.add('mcal-row-flash');
    const editable = el.querySelector('.rte-editable, input:not([disabled]), textarea:not([disabled])');
    if (editable instanceof HTMLElement) {
      editable.focus?.({ preventScroll: true });
    }
    setTimeout(() => el.classList.remove('mcal-row-flash'), 1600);
  }, 45);
}
