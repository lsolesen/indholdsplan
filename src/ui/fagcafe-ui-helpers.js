/**
 * UI-hjælpere til Fagcafe: scroll-/fokus-bevarelse, portræt-venlig beskæring,
 * billed-hydrering og skolelogo på forside/bagside-slides (src/ui/fagcafe-ui-helpers.js).
 */
import { resolveCafeImageDisplayUrl } from '../data/cafe-media-service.js';
import { sanitizeSvgMarkup } from './sanitizer.js';
import { escapeHtml } from './utils.js';

/**
 * @param {string} val
 */
function escAttrVal(val) {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/**
 * Oversætter focus ('top' | 'center' | 'bottom') til portræt-venlig CSS object-position,
 * så hoveder på gruppebilleder ikke klippes af som standard.
 * @param {string} [focus]
 */
export function resolveCafeFocusCss(focus) {
  if (focus === 'top') return '50% 12%';
  if (focus === 'bottom') return '50% 88%';
  return '50% 30%';
}

/**
 * @param {HTMLElement} root
 * @param {Map<string, import('../domain/fagcafe-engine.js').CafeImageItem>} imgMap
 */
export async function hydrateCafeImages(root, imgMap) {
  const els = root.querySelectorAll('img[data-cafe-img-id]');
  for (const el of els) {
    const id = /** @type {HTMLElement} */ (el).dataset.cafeImgId || '';
    const item = imgMap.get(id);
    if (!item) continue;
    const url = await resolveCafeImageDisplayUrl(item);
    if (url && document.body.contains(el)) {
      /** @type {HTMLImageElement} */ (el).src = url;
    }
  }
}

/**
 * @param {any} settings
 */
export function renderSchoolSlideLogoHtml(settings) {
  if (settings?.logoSvg) {
    const clean = sanitizeSvgMarkup(settings.logoSvg);
    if (clean) return `<div class="fc-slide-logo">${clean}</div>`;
  }
  if (settings?.logoImageUrl) {
    return `<div class="fc-slide-logo"><img src="${escapeHtml(settings.logoImageUrl)}" alt="${escapeHtml(settings.schoolName || 'Logo')}" /></div>`;
  }
  return '';
}

/**
 * Gemmer scroll-position og aktivt fokus i Fagcafe-overlayet før en gen-tegning.
 * @param {HTMLElement} overlay
 */
export function captureCafeUiState(overlay) {
  const scrollEl = overlay.querySelector('.fc-studio-body');
  const scrollTop = scrollEl ? scrollEl.scrollTop : 0;
  const scrollLeft = scrollEl ? scrollEl.scrollLeft : 0;
  const active = document.activeElement;
  let focusSelector = '';
  let fallbackCardOid = '';

  if (active instanceof HTMLElement && overlay.contains(active)) {
    const cardEl = active.closest('.fc-edit-card');
    if (cardEl instanceof HTMLElement) {
      fallbackCardOid = cardEl.dataset.oid || '';
    }
    if (active.id) {
      focusSelector = `#${escAttrVal(active.id)}`;
    } else if (active.matches('.fc-btn-toggle-edit') && active.dataset.oid) {
      focusSelector = `.fc-btn-toggle-edit[data-oid="${escAttrVal(active.dataset.oid)}"]`;
    } else if (active.matches('.fc-foc-btn') && active.dataset.imgid && active.dataset.foc) {
      focusSelector = `.fc-foc-btn[data-imgid="${escAttrVal(active.dataset.imgid)}"][data-foc="${escAttrVal(active.dataset.foc)}"]`;
    } else if (active.matches('.fc-period-chk') && active instanceof HTMLInputElement) {
      focusSelector = `.fc-period-chk[value="${escAttrVal(active.value)}"]`;
    } else if (active.matches('.fc-grp-chk') && active instanceof HTMLInputElement) {
      focusSelector = `.fc-grp-chk[value="${escAttrVal(active.value)}"]`;
    } else if (active.matches('.fc-lang-btn') && active.dataset.lang) {
      focusSelector = `.fc-lang-btn[data-lang="${escAttrVal(active.dataset.lang)}"]`;
    } else if (active.matches('.fc-btn-add-url') && fallbackCardOid) {
      focusSelector = `.fc-edit-card[data-oid="${escAttrVal(fallbackCardOid)}"] .fc-btn-add-url`;
    }
  }

  return { scrollTop, scrollLeft, focusSelector, fallbackCardOid };
}

/**
 * Gendanner scroll-position og fokus uden at browseren scroller/hopper.
 * @param {HTMLElement} overlay
 * @param {{ scrollTop: number, scrollLeft: number, focusSelector: string, fallbackCardOid: string }} uiSnap
 */
export function restoreCafeUiState(overlay, uiSnap) {
  const scrollEl = overlay.querySelector('.fc-studio-body');
  if (scrollEl) {
    scrollEl.scrollTop = uiSnap.scrollTop;
    scrollEl.scrollLeft = uiSnap.scrollLeft;
  }

  let target = uiSnap.focusSelector ? overlay.querySelector(uiSnap.focusSelector) : null;
  if ((!target || /** @type {HTMLButtonElement} */ (target).disabled) && uiSnap.fallbackCardOid) {
    target = overlay.querySelector(
      `.fc-edit-card[data-oid="${escAttrVal(uiSnap.fallbackCardOid)}"] .fc-btn-toggle-edit`
    );
  }
  if (target instanceof HTMLElement && !(/** @type {HTMLButtonElement} */ (target).disabled)) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
  }
}

/**
 * Vurderer tekstlængde (uden HTML-tags) så storskærmsslidet automatisk kan vælge
 * en passende tekst- og billedskalering uden at ødelægge layoutet.
 * @param {string} html
 * @returns {'fc-len-short' | 'fc-len-medium' | 'fc-len-long'}
 */
export function getCafePitchDensityClass(html) {
  const plain = String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 260) return 'fc-len-short';
  if (plain.length <= 520) return 'fc-len-medium';
  return 'fc-len-long';
}
