/**
 * Delt visnings-state og hjælpefunktioner for Oversigt over forløb (src/ui/overview-*.js).
 */
export const WK_MCAL_PREF_KEY = 'vih_ov_show_mcal_strip_v1';

export const ovFlowState = {
  flowSubTab: 'weeks',
  selectedWeekNum: 2,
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
