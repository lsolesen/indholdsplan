/**
 * Fejlskjold & runtime-beskyttelse for hele UI-laget (src/ui/).
 * Sikrer at en uventet synkron eller asynkron fejl i én visning aldrig giver hvid skærm eller låser navigationen.
 */

import { escapeHtml } from './utils.js';

let globalGuardsInstalled = false;
let lastGlobalToastAt = 0;

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isBenignOfflineError(err) {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    msg.includes('networkerror') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('unavailable')
  );
}

/**
 * @param {HTMLElement} root
 * @param {string} viewName
 * @param {unknown} err
 * @param {{ onRetry?: () => void, onGoHome?: () => void }} actions
 */
function mountErrorBoundaryCard(root, viewName, err, actions) {
  console.error(`[VIH ErrorBoundary] Fejl under visning af "${viewName}":`, err);
  const errText = err instanceof Error ? `${err.name}: ${err.message}` : String(err || 'Ukendt fejl');
  const stackText = err instanceof Error && err.stack ? err.stack : errText;

  root.innerHTML = `
    <section class="card err-boundary-card" role="alert">
      <div class="err-boundary-head">
        <span class="err-boundary-ico" aria-hidden="true">🛡️</span>
        <div>
          <h2 style="margin:0;">Denne visning stødte på en uventet fejl</h2>
          <p class="muted small" style="margin:.25rem 0 0;">
            Dine gemte data er i sikkerhed, og menuen virker stadig normalt. Prøv at genindlæse visningen eller gå tilbage til Hjem.
          </p>
        </div>
      </div>

      <div class="err-boundary-actions">
        <button type="button" class="btn btn-primary btn-sm" id="btn-eb-retry">↻ Prøv igen</button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-eb-home">🏠 Gå til Hjem</button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-eb-copy">📋 Kopiér fejldetaljer</button>
      </div>

      <details class="err-boundary-details">
        <summary class="small muted">Vis tekniske detaljer (visning: ${escapeHtml(viewName)})</summary>
        <pre class="err-boundary-pre">${escapeHtml(stackText)}</pre>
      </details>
    </section>
  `;

  root.querySelector('#btn-eb-retry')?.addEventListener('click', () => {
    if (typeof actions.onRetry === 'function') actions.onRetry();
  });
  root.querySelector('#btn-eb-home')?.addEventListener('click', () => {
    if (typeof actions.onGoHome === 'function') actions.onGoHome();
  });
  root.querySelector('#btn-eb-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(`Visning: ${viewName}\n${stackText}`);
    } catch {
      // Ignorér hvis udklipsholder ikke er tilgængelig
    }
  });
}

/**
 * Kører en views render-funktion (synkron eller asynkron) bag et sikkert fejlskjold.
 *
 * @param {HTMLElement} root
 * @param {string} viewName
 * @param {() => void | Promise<void>} renderFn
 * @param {{ onRetry?: () => void, onGoHome?: () => void }} [actions]
 * @returns {boolean | Promise<boolean>}
 */
export function renderViewSafely(root, viewName, renderFn, actions = {}) {
  try {
    const res = renderFn();
    if (res && typeof res.then === 'function') {
      return res.then(
        () => true,
        (err) => {
          mountErrorBoundaryCard(root, viewName, err, actions);
          return false;
        }
      );
    }
    return true;
  } catch (err) {
    mountErrorBoundaryCard(root, viewName, err, actions);
    return false;
  }
}

/**
 * Viser en rolig genoprettelsesskærm hvis selve app-opstarten (`bootstrap`) fejler.
 * @param {HTMLElement | null} root
 * @param {unknown} err
 */
export function renderFatalBootstrapError(root, err) {
  console.error('[VIH Bootstrap] Kritisk opstartsfejl:', err);
  if (!root) return;
  const msg = err instanceof Error ? err.message : String(err || 'Ukendt opstartsfejl');
  root.innerHTML = `
    <section class="card err-boundary-card" role="alert">
      <div class="err-boundary-head">
        <span class="err-boundary-ico" aria-hidden="true">⚠️</span>
        <div>
          <h2 style="margin:0;">Appen kunne ikke starte helt op</h2>
          <p class="muted small" style="margin:.25rem 0 0;">
            Det skyldes som regel et kortvarigt netværksudfald eller en gammel browser-cache. Prøv at genindlæse siden.
          </p>
        </div>
      </div>
      <div class="err-boundary-actions">
        <button type="button" class="btn btn-primary btn-sm" id="btn-eb-reload">↻ Genindlæs appen</button>
      </div>
      <details class="err-boundary-details">
        <summary class="small muted">Teknisk fejlbesked</summary>
        <pre class="err-boundary-pre">${escapeHtml(msg)}</pre>
      </details>
    </section>
  `;
  root.querySelector('#btn-eb-reload')?.addEventListener('click', () => window.location.reload());
}

/**
 * Installerer globale lyttere mod ubehandlede runtime-fejl og Promise-afvisninger.
 * @param {(msg: string) => void} showToastFn
 */
export function installGlobalRuntimeGuards(showToastFn) {
  if (globalGuardsInstalled || typeof window === 'undefined') return;
  globalGuardsInstalled = true;

  const notifyOnce = (label, err) => {
    console.error(`[VIH RuntimeGuard] ${label}:`, err);
    if (isBenignOfflineError(err)) return;
    const now = Date.now();
    if (now - lastGlobalToastAt < 8000) return;
    lastGlobalToastAt = now;
    if (typeof showToastFn === 'function') {
      showToastFn('⚠️ En baggrundshandling stødte på en fejl — prøv evt. igen.');
    }
  };

  window.addEventListener('error', (ev) => {
    if (!ev.error) return;
    notifyOnce('Ubehandlet fejl', ev.error);
  });

  window.addEventListener('unhandledrejection', (ev) => {
    notifyOnce('Ubehandlet Promise-afvisning', ev.reason);
  });
}
