import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { idbStorage } from '../src/data/idb-storage.js';
import { store } from '../src/data/store.js';
import { getGroupMinUbak } from '../src/domain/faggrupper.js';
import { renderInitialSetupScreen, renderStorageLockedScreen } from '../src/ui/initial-setup-view.js';
import { installDomTestHarness } from './helpers/dom-harness.js';

describe('Storage Safety Gate: Ingen uønsket auto-seed & beskyttelse mod låst IndexedDB', () => {
  beforeAll(() => {
    installDomTestHarness();
  });

  afterEach(async () => {
    idbStorage.openFailed = false;
    idbStorage._seedFallbackMode = false;
    await idbStorage.clearAllStores();
    localStorage.clear();
  });

  it('auto-seeder IKKE en tom database når autoSeedIfEmpty er false, og skriver 0 records', async () => {
    await idbStorage.clearAllStores();
    localStorage.clear();

    await store.init({ autoSeedIfEmpty: false });

    expect(store.needsInitialSetup).toBe(true);
    expect(store.storageOpenFailed).toBe(false);
    expect(store.state).toBeNull();
    expect(await idbStorage.getRecord('globals', 'app_globals')).toBeNull();
    expect(await idbStorage.getAllRecords('semesters')).toEqual([]);
  });

  it('opretter først F2027-startdata efter eksplicit bekræftelse i opsætningsskærmen', async () => {
    await idbStorage.clearAllStores();
    localStorage.clear();

    await store.init({ autoSeedIfEmpty: false });
    expect(store.needsInitialSetup).toBe(true);

    const host = document.createElement('div');
    document.body.appendChild(host);
    let completed = false;
    renderInitialSetupScreen(host, store, () => {
      completed = true;
    });

    const seedBtn = /** @type {HTMLButtonElement | null} */ (host.querySelector('#btn-init-load-seed'));
    const chk = /** @type {HTMLInputElement | null} */ (host.querySelector('#chk-confirm-seed-init'));
    expect(seedBtn).not.toBeNull();
    expect(chk).not.toBeNull();
    expect(seedBtn?.disabled).toBe(true);

    // Klik før afkrydsning må ikke starte seeding
    seedBtn?.click();
    expect(store.needsInitialSetup).toBe(true);

    // Efter eksplicit afkrydsning aktiveres knappen og opretter startdata
    if (chk && seedBtn) {
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      expect(seedBtn.disabled).toBe(false);
      seedBtn.click();
      await vi.waitFor(() => expect(completed).toBe(true), { timeout: 4000 });
    }

    expect(store.needsInitialSetup).toBe(false);
    expect(store.state?.semesters?.F2027).toBeTruthy();
    host.remove();
  });

  it('blokerer skrivning og viser sikkerhedsskærm hvis IndexedDB ikke kunne åbnes (openFailed)', async () => {
    idbStorage.openFailed = true;
    idbStorage._circuitOpen = true;

    await store.init({ autoSeedIfEmpty: false });

    expect(store.storageOpenFailed).toBe(true);
    expect(store.needsInitialSetup).toBe(false);
    expect(store.state).toBeNull();
    expect(idbStorage._seedFallbackMode).toBe(true);

    // putRecord må aldrig lyve med true når circuit-breaker er åben
    const writeOk = await idbStorage.putRecord('globals', { id: 'app_globals', schemaVersion: 1 });
    expect(writeOk).toBe(false);

    const host = document.createElement('div');
    renderStorageLockedScreen(host);
    expect(host.innerHTML).toContain('Lokal database er midlertidigt låst');
    expect(host.querySelector('#btn-reload-locked-storage')).not.toBeNull();
  });
  it('respekterer semesterets gemte minimums-UBAK (sem.groupMeta.minUbakPct) fremfor hardcodet standard', () => {
    const sem = {
      groupMeta: {
        inspiration: { minUbakPct: 40 },
        idraet: { minUbakPct: 30 }
      }
    };
    expect(getGroupMinUbak(sem, 'inspiration')).toBe(40);
    expect(getGroupMinUbak(sem, 'idraet_b1')).toBe(30);
    expect(getGroupMinUbak(sem, 'idraet_b2')).toBe(30);
    expect(getGroupMinUbak(sem, 'kompetence')).toBe(40);
    expect(getGroupMinUbak(null, 'inspiration')).toBe(10);
  });
});
