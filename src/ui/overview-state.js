import { getIsoWeekNumber } from '../domain/calendar-engine.js';

/**
 * Delt visnings-state og hjælpefunktioner for Oversigt over forløb (src/ui/overview-*.js).
 */
export const WK_MCAL_PREF_KEY = 'vih_ov_show_mcal_strip_v1';

const OV_WEEK_STORAGE_KEY = 'vih_ov_selected_wk';

let _selectedWeekNum = (() => {
  try {
    const saved = Number(globalThis.sessionStorage?.getItem(OV_WEEK_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= 1 && saved <= 53) return saved;
  } catch {
    // ignore storage errors
  }
  return getIsoWeekNumber(new Date().toISOString().slice(0, 10)) || 2;
})();

export const ovFlowState = {
  flowSubTab: 'weeks',
  get selectedWeekNum() {
    return _selectedWeekNum;
  },
  set selectedWeekNum(val) {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 1) return;
    _selectedWeekNum = num;
    try {
      globalThis.sessionStorage?.setItem(OV_WEEK_STORAGE_KEY, String(num));
    } catch {
      // ignore storage errors
    }
  },
  /** @type {string | null} */
  selectedTplId: null,
  /** @type {Record<number, string>} */
  selectedTrackByWeek: {},
  showWeekMcalStrip: (() => {
    if (typeof localStorage === 'undefined') return true;
    try {
      return localStorage.getItem(WK_MCAL_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  })(),
  /** @type {number | null} */
  wkAdvancedOpenWeek: null
};

let _ovAdvOutsideBound = false;

export function ensureOvAdvOutsideListener() {
  // Ugeindstillinger på normaluger vises nu som et roligt udklapspanel i selve ugekortet
  // og lukkes bevidst på knappen i stedet for ved tilfældige klik udenfor.
  _ovAdvOutsideBound = true;
}

export function getActivePeriodsForWeek(sem, wk) {
  return (sem.periods || []).filter((p) => wk >= Number(p.startWeek) && wk <= Number(p.endWeek));
}
