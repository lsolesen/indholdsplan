/**
 * Sikker opstartsskærm ved tom database eller låst IndexedDB (src/ui/initial-setup-view.js).
 * Sikrer at appen aldrig overskriver brugerens data med start-seed uden eksplicit bekræftelse.
 */
import { escapeHtml, showToast } from './utils.js';

/**
 * Vises hvis browserens IndexedDB ikke kunne åbnes (fx låst af anden fane).
 * Der skrives 0 bytes til disk i denne tilstand.
 * @param {HTMLElement} container
 */
export function renderStorageLockedScreen(container) {
  container.innerHTML = `
    <div class="card" style="max-width:620px;margin:2.5rem auto;padding:1.6rem;">
      <div style="display:flex;align-items:center;gap:.65rem;margin-bottom:.75rem;">
        <span style="font-size:1.75rem;">🛡️</span>
        <div>
          <h1 style="margin:0;font-size:1.3rem;">Lokal database er midlertidigt låst</h1>
          <p class="muted small" style="margin:.15rem 0 0;">Dine gemte data er beskyttet — der er ikke skrevet eller overskrevet noget.</p>
        </div>
      </div>
      <p class="small" style="line-height:1.55;">
        Browseren kunne ikke åbne den lokale IndexedDB-database inden for tidsgrænsen. Det sker typisk, hvis en anden fane med Indholdsplanen står åben, eller hvis browseren opdaterer lageret.
      </p>
      <ol class="small" style="line-height:1.6;padding-left:1.25rem;margin:.75rem 0 1.1rem;">
        <li>Luk eventuelle andre faner med VIH Indholdsplan.</li>
        <li>Klik på <strong>Genindlæs siden</strong> herunder for at hente dine gemte data.</li>
      </ol>
      <button type="button" class="btn btn-primary" id="btn-reload-locked-storage">🔄 Genindlæs siden</button>
    </div>
  `;

  container.querySelector('#btn-reload-locked-storage')?.addEventListener('click', () => {
    window.location.reload();
  });
}

/**
 * Vises kun når databasen er helt tom. Kræver aktivt valg (JSON-backup eller bekræftet F2027-startdata).
 * @param {HTMLElement} container
 * @param {any} store
 * @param {() => void} onComplete
 */
export function renderInitialSetupScreen(container, store, onComplete) {
  const isCloud = store.mode === 'firebase';
  container.innerHTML = `
    <div class="card" style="max-width:680px;margin:2.2rem auto;padding:1.75rem;">
      <div style="display:flex;align-items:center;gap:.65rem;margin-bottom:.65rem;">
        <span style="font-size:1.75rem;">👋</span>
        <div>
          <h1 style="margin:0;font-size:1.35rem;">Ingen indholdsplaner fundet endnu</h1>
          <p class="muted small" style="margin:.15rem 0 0;">
            ${isCloud ? 'Firestore-databasen er tom.' : 'Denne browser har ingen gemte data endnu.'} Vælg hvordan du vil starte — appen indlæser aldrig startdata uden din bekræftelse.
          </p>
        </div>
      </div>

      <div id="init-setup-error" class="sw-create-err hidden" role="alert" style="margin:.75rem 0;"></div>

      <div style="display:grid;gap:1rem;margin-top:1.1rem;">
        <section style="padding:1rem;border:1px solid var(--border);border-radius:10px;background:var(--color-surface-50);">
          <h2 style="margin:0 0 .35rem;font-size:1.05rem;">1. Gendan fra en eksisterende JSON-backup (anbefalet)</h2>
          <p class="small muted" style="margin:0 0 .75rem;">
            Har du allerede en backup-fil fra en anden browser eller fra lokal klargøring, kan du indlæse hele databasen her.
          </p>
          <label class="btn btn-primary" style="margin:0;cursor:pointer;display:inline-flex;align-items:center;gap:.4rem;">
            ⬆ Vælg JSON-backup og indlæs
            <input type="file" id="inp-init-restore-backup" accept=".json" style="display:none;" />
          </label>
        </section>

        <section style="padding:1rem;border:1px solid var(--border);border-radius:10px;">
          <h2 style="margin:0 0 .35rem;font-size:1.05rem;">2. Start forfra med F2027-skabelondata</h2>
          <p class="small muted" style="margin:0 0 .65rem;">
            Opretter standard-lærere, F2027-skabelon og grundskema, så du kan bygge videre derfra.
          </p>
          <label class="small" style="display:flex;align-items:flex-start;gap:.5rem;margin-bottom:.75rem;cursor:pointer;">
            <input type="checkbox" id="chk-confirm-seed-init" style="margin-top:3px;" />
            <span>Jeg bekræfter, at jeg vil oprette startdata (F2027-skabelon) i denne tomme database.</span>
          </label>
          <button type="button" class="btn btn-outline" id="btn-init-load-seed" disabled>
            🌱 Indlæs startdata (F2027)
          </button>
        </section>
      </div>
    </div>
  `;

  const errBox = /** @type {HTMLElement | null} */ (container.querySelector('#init-setup-error'));
  const showErr = (msg) => {
    if (!errBox) return;
    errBox.textContent = String(msg || 'Ukendt fejl');
    errBox.classList.remove('hidden');
  };

  const chk = /** @type {HTMLInputElement | null} */ (container.querySelector('#chk-confirm-seed-init'));
  const seedBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector('#btn-init-load-seed'));

  chk?.addEventListener('change', () => {
    if (seedBtn) seedBtn.disabled = !chk.checked;
  });

  seedBtn?.addEventListener('click', async () => {
    if (!chk?.checked) return;
    seedBtn.disabled = true;
    seedBtn.textContent = '⏳ Indlæser startdata...';
    try {
      await store.initializeWithSeedData();
      showToast('✓ Startdata (F2027) er indlæst');
      onComplete();
    } catch (err) {
      showErr(`Kunne ikke indlæse startdata: ${escapeHtml(err?.message || 'Ukendt fejl')}`);
      seedBtn.disabled = false;
      seedBtn.textContent = '🌱 Indlæs startdata (F2027)';
    }
  });

  container.querySelector('#inp-init-restore-backup')?.addEventListener('change', async (e) => {
    const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      await store.importInitialBackupJson(txt);
      showToast('✓ Backup indlæst!');
      onComplete();
    } catch (err) {
      showErr(`Kunne ikke indlæse backup-filen: ${err?.message || 'Ugyldig JSON'}`);
    }
  });
}
