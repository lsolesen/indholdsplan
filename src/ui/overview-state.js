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

let ovAdvOutsideBound = false;

export function ensureOvAdvOutsideListener() {
  if (ovAdvOutsideBound || typeof document === 'undefined') return;
  ovAdvOutsideBound = true;
  document.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement | null} */ (e.target);
    if (t && typeof t.closest === 'function' && t.closest('.wk-adv-wrap')) return;
    ovFlowState.wkAdvancedOpenWeek = null;
    document.querySelectorAll('.wk-adv-popover:not(.hidden)').forEach((el) => {
      el.classList.add('hidden');
    });
    document.querySelectorAll('.wk-adv-trigger.is-open').forEach((btn) => {
      btn.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    });
  });
}

export function getActivePeriodsForWeek(sem, wk) {
  return (sem.periods || []).filter((p) => wk >= Number(p.startWeek) && wk <= Number(p.endWeek));
}
