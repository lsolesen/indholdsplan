/**
 * Fastholder brugerens præcise scroll-position og fokus under synkrone og asynkrone
 * del-opdateringer i UI'et (fx skift mellem "✓ Gældende" og "💡 Forslag" eller mellem Spor).
 *
 * Forhindrer at midlertidig `innerHTML`-udskiftning kollapser dokumentets højde og
 * tvinger browserens `window.scrollY` op i toppen.
 */

/**
 * @param {HTMLElement | null | undefined} hostEl
 * @returns {Array<{ el: HTMLElement, top: number, left: number }>}
 */
function captureAncestorScrollOffsets(hostEl) {
  /** @type {Array<{ el: HTMLElement, top: number, left: number }>} */
  const list = [];
  if (typeof document === 'undefined') return list;

  /** @type {Set<HTMLElement>} */
  const seen = new Set();
  const addCandidate = (node) => {
    if (!(node instanceof HTMLElement) || seen.has(node)) return;
    seen.add(node);
    if (node.scrollTop > 0 || node.scrollLeft > 0) {
      list.push({ el: node, top: node.scrollTop, left: node.scrollLeft });
    }
  };

  let cur = hostEl instanceof HTMLElement ? hostEl : null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    addCandidate(cur);
    cur = cur.parentElement;
  }
  addCandidate(document.querySelector('.main-canvas'));
  addCandidate(document.getElementById('app-content'));
  return list;
}

/**
 * Kører `actionFn` (synkron eller asynkron) uden at siden hopper i scroll eller mister fokus.
 *
 * @template T
 * @param {HTMLElement | null | undefined} hostEl
 * @param {() => T} actionFn
 * @param {{ resolveFocusEl?: () => HTMLElement | null }} [options]
 * @returns {T}
 */
export function preserveViewportDuring(hostEl, actionFn, options = {}) {
  const hasWin = typeof window !== 'undefined';
  const hasDoc = typeof document !== 'undefined';
  const winX = hasWin ? window.scrollX || 0 : 0;
  const winY = hasWin ? window.scrollY || 0 : 0;
  const docTop = hasDoc && document.documentElement ? document.documentElement.scrollTop || 0 : 0;
  const bodyTop = hasDoc && document.body ? document.body.scrollTop || 0 : 0;
  const savedAncestors = captureAncestorScrollOffsets(hostEl);

  const canPinHeight = hostEl instanceof HTMLElement;
  const prevMinHeight = canPinHeight ? hostEl.style.minHeight || '' : '';
  const measuredHeight = canPinHeight ? Number(hostEl.offsetHeight || 0) : 0;
  if (canPinHeight && measuredHeight > 40) {
    hostEl.style.minHeight = `${measuredHeight}px`;
  }

  const restoreScrollAndFocus = (releasePin = false) => {
    if (releasePin && canPinHeight) {
      if (prevMinHeight) hostEl.style.minHeight = prevMinHeight;
      else hostEl.style.minHeight = '';
    }
    for (const item of savedAncestors) {
      if (item.el.isConnected) {
        if (item.el.scrollTop !== item.top) item.el.scrollTop = item.top;
        if (item.el.scrollLeft !== item.left) item.el.scrollLeft = item.left;
      }
    }
    if (hasDoc && document.documentElement && docTop > 0 && document.documentElement.scrollTop !== docTop) {
      document.documentElement.scrollTop = docTop;
    }
    if (hasDoc && document.body && bodyTop > 0 && document.body.scrollTop !== bodyTop) {
      document.body.scrollTop = bodyTop;
    }
    if (hasWin && (window.scrollX !== winX || window.scrollY !== winY)) {
      window.scrollTo(winX, winY);
    }
    if (typeof options.resolveFocusEl === 'function') {
      const target = options.resolveFocusEl();
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }
  };

  const finalizeCycle = () => {
    restoreScrollAndFocus(false);
    queueMicrotask(() => restoreScrollAndFocus(false));
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        restoreScrollAndFocus(true);
      });
    } else {
      restoreScrollAndFocus(true);
    }
  };

  try {
    const result = actionFn();
    if (result && typeof (/** @type {any} */ (result).then) === 'function') {
      restoreScrollAndFocus(false);
      return /** @type {any} */ (
        /** @type {Promise<any>} */ (result).finally(() => {
          finalizeCycle();
        })
      );
    }
    finalizeCycle();
    return result;
  } catch (err) {
    restoreScrollAndFocus(true);
    throw err;
  }
}
