import { songbookService } from '../data/songbook-service.js';
import { syncEngine } from '../data/sync-engine.js';
import { auditGoLiveReadiness } from '../domain/semester-integrity.js';
import { firebaseConfig, USE_FIREBASE } from '../firebase-config.js';
import { bindPaletteEditorLogic } from './palette-editor.js';
import { sanitizeSvgMarkup } from './sanitizer.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

/** @type {'branding' | 'songbook' | 'palette' | 'cloud'} */
let activeSettingsTab = 'branding';
let songSearchQuery = '';

function renderBrandingTabHtml(s) {
  return `
    <section class="card" style="max-width:760px;">
      <h2>🎨 Skolens branding &amp; logo</h2>
      <div class="logo-preview-row">
        <div class="logo-preview-box">
          ${
            s.logoSvg
              ? sanitizeSvgMarkup(s.logoSvg)
              : s.logoImageUrl
                ? `<img src="${escapeHtml(s.logoImageUrl)}" alt="Logo" style="max-width:68px;max-height:52px;object-fit:contain;display:block;" />`
                : `<div class="brand-logo" style="width:52px;height:52px;font-size:1.2rem;">${escapeHtml(s.shortCode || 'VIH')}</div>`
          }
        </div>
        <div>
          <label class="btn btn-primary btn-sm" style="margin:0;cursor:pointer;flex-direction:row;">
            ⬆ Upload logo (SVG, PNG eller JPG)
            <input type="file" id="inp-logo-svg" accept=".svg,.png,.jpg,.jpeg,.webp,image/*" style="display:none;" />
          </label>
          ${s.logoSvg || s.logoImageUrl ? '<button type="button" class="btn btn-sm btn-danger-outline" id="btn-clear-logo" style="margin-left:.4rem;">Fjern logo</button>' : ''}
          <div class="small muted" style="margin-top:.35rem;">Vises i venstremenuen, på Fagcafe-slides (forside/bagside), ugeskemaer og PDF.</div>
        </div>
      </div>

      <form id="settings-brand-form" class="stack-form" style="margin-top:1rem;">
        <label>Skolens navn
          <input type="text" name="schoolName" value="${escapeHtml(s.schoolName || '')}" />
        </label>
        <label>Kort navn / Initialer
          <input type="text" name="shortCode" value="${escapeHtml(s.shortCode || 'VIH')}" style="width:120px;" />
        </label>
        <label>Sidefod på udskrifter
          <input type="text" name="footerText" value="${escapeHtml(s.footerText || '')}" />
        </label>
      </form>
    </section>
  `;
}

function renderSongbookTabHtml(editions, hsbSongs, filteredHsb, customSongs) {
  return `
    <div class="two-col">
      <section class="card">
        <div class="section-head">
          <div>
            <h2>📖 Højskolesangbogen (${hsbSongs.length} sange indlæst)</h2>
            <p class="muted small">Læses fra statisk fil i <code>public/songbooks/</code> — fylder 0 bytes i Firestore.</p>
          </div>
          <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;flex-direction:row;" title="Indlæs en ny udgave som JSON-fil">
            📂 Indlæs JSON-udgave
            <input type="file" id="inp-upload-songbook" accept=".json" style="display:none;" />
          </label>
        </div>

        <div class="form-grid" style="margin-bottom:.75rem;">
          <label style="margin:0;">Aktiv udgave
            <select id="sel-songbook-edition">
              ${editions.map((ed) => `<option value="${escapeHtml(ed.id)}" ${ed.id === songbookService.activeBookId ? 'selected' : ''}>${escapeHtml(ed.name)} (${ed.songCount} sange)</option>`).join('')}
            </select>
          </label>
          <label style="margin:0;">Søg i alle ${hsbSongs.length} sange (nr., titel eller kategori)
            <input type="search" id="inp-search-hsb" value="${escapeHtml(songSearchQuery)}" placeholder="Fx 142, Morgen, Forår, Livstræet..." />
          </label>
        </div>

        <div class="table-wrap" style="max-height:410px;overflow-y:auto;">
          <table>
            <thead><tr><th style="width:65px;">Nr.</th><th>Titel</th><th style="width:155px;">Kategori</th></tr></thead>
            <tbody>
              ${filteredHsb
                .map(
                  (song) => `
                <tr>
                  <td><strong>#${escapeHtml(song.nr)}</strong></td>
                  <td>${escapeHtml(song.title)}</td>
                  <td><span class="badge badge-neutral">${escapeHtml(song.category || '')}</span></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="small muted" style="margin-top:.45rem;">
          Viser ${filteredHsb.length} af ${hsbSongs.length} sange. Ved en ny udgave lægges fx <code>hsb-20.json</code> i <code>public/songbooks/</code> og tilføjes i <code>catalog.json</code>.
        </div>
      </section>

      <section class="card">
        <h2>🎵 Skolens egne sange</h2>
        <p class="muted small">Tilføj skolens egne sange her (fx <code>VIH-1</code>), så de også kan slås op med <code>#VIH-1</code> i lektionsplaner og morgensamlinger.</p>
        <form id="add-custom-song-form" class="inline-form" style="margin:.65rem 0 .85rem;">
          <input type="text" name="nr" placeholder="Kode (fx VIH-3)" required style="width:125px;" />
          <input type="text" name="title" placeholder="Sangens titel..." required style="flex:1;" />
          <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
        </form>
        <div class="chip-wrap">
          ${
            customSongs
              .map(
                (cs, idx) => `
            <span class="chip" style="background:#fef9c3;color:#854d0e;display:inline-flex;align-items:center;gap:6px;">
              <strong>#${escapeHtml(cs.nr)}</strong> ${escapeHtml(cs.title)}
              <button type="button" class="btn-del-custom-song" data-idx="${idx}" style="border:none;background:none;cursor:pointer;color:#991b1b;font-weight:800;padding:0;">×</button>
            </span>
          `
              )
              .join('') || '<span class="small muted">Ingen egne sange endnu.</span>'
          }
        </div>
      </section>
    </div>
  `;
}

function renderPaletteTabHtml() {
  return `
    <section class="card" id="settings-palette-card">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">🧩 Hurtig-indslag &amp; Forstyrrelsesbrikker i Ugeskemaet</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Tilpas de elementer (fx <strong>🏆 Teamdyst</strong> og <strong>🤝 Fællesskab</strong>), som du kan trække ind i ugeskemaerne — elementer med <strong>⚡ Hurtigknap</strong> ligger direkte som 1-klik knapper på Restitutions- og Fridage.
          </p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-outline" id="btn-pal-add-row">+ Nyt element</button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-pal-reset">↺ Nulstil standard</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-pal-save">✓ Gem brikker</button>
        </div>
      </div>
      <div id="pal-ed-host"></div>
    </section>
  `;
}

function renderCloudAndSystemTabHtml(store, goLiveAudit) {
  const isCloud = store.mode === 'firebase';
  const diag = store.getStorageDiagnostics();
  const systemChecks = goLiveAudit.checks.filter((c) => c.category === 'system');
  const envRows = [
    {
      key: 'VITE_USE_FIREBASE',
      ok: USE_FIREBASE,
      desc: 'Slår sky-drift og Google-login til (sættes til true i deploy.yml eller .env.local).'
    },
    {
      key: 'VITE_FIREBASE_PROJECT_ID',
      ok: Boolean(firebaseConfig.projectId),
      desc: 'Firebase-projektets unikke ID fra Firebase Console.'
    },
    {
      key: 'VITE_FIREBASE_AUTH_DOMAIN',
      ok: Boolean(firebaseConfig.authDomain),
      desc: 'Domæne til Google-login (typisk <projekt>.firebaseapp.com).'
    },
    {
      key: 'VITE_FIREBASE_API_KEY',
      ok: Boolean(firebaseConfig.apiKey),
      desc: 'Klient-nøgle fra Firebase Web App-konfigurationen.'
    },
    {
      key: 'VITE_FIREBASE_STORAGE_BUCKET',
      ok: Boolean(firebaseConfig.storageBucket),
      desc: 'Lager til Fagcafe-fotos og vedhæftninger i skyen.'
    },
    {
      key: 'VITE_FIREBASE_APP_ID',
      ok: Boolean(firebaseConfig.appId),
      desc: 'Web App-identifikator fra Firebase Console.'
    }
  ];
  const configuredKeys = envRows.slice(1).filter((r) => r.ok).length;

  return `
    <div class="card" style="margin-bottom:1.1rem;padding:.8rem 1.05rem;background:var(--color-surface-50);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
          <span class="badge badge-ok">🛡️ Produktions-arkitektur aktiv</span>
          <strong style="font-size:.86rem;">Lagring: ${escapeHtml(diag.engine)}</strong>
          <span class="chip" style="margin:0;">Indholdsplaner i systemet: <strong>${diag.totalSemesters}</strong> (${diag.loadedSemestersInRam} aktivt i RAM · ${diag.lazyStubSemesters} i hvile/lazy-load)</span>
        </div>
        <span class="small muted">${
          !isCloud
            ? '💾 Lokal lagring'
            : diag.pendingOfflineOps > 0
              ? `🟠 ${diag.pendingOfflineOps} offline-ændringer i kø`
              : '🟢 Synkroniseret'
        }</span>
      </div>
    </div>

    <div class="two-col">
      <section class="card">
        <div class="section-head">
          <div>
            <h2 style="margin:0;">☁️ Firestore &amp; Google-login</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Konfiguration indlæses sikkert ved build (GitHub Secrets / lokal <code>.env.local</code> — aldrig i git).
            </p>
          </div>
          <span class="badge ${isCloud ? 'badge-ok' : 'badge-info'}">
            ${isCloud ? '☁️ Sky-drift aktiv' : '🧪 Lokal testtilstand'}
          </span>
        </div>

        <div class="small" style="margin:.75rem 0;padding:.65rem .8rem;border-radius:8px;background:var(--color-surface-50);border:1px solid var(--border);line-height:1.45;">
          ${
            isCloud
              ? '<strong>Sikker adgang aktiv:</strong> Test-brugerskifteren er slået fra. Alle brugere logger ind med Google (<code>@vih.dk</code> / <code>@vies.dk</code>), og adgang håndhæves af <code>firestore.rules</code>.'
              : '<strong>Lokal testtilstand:</strong> Data gemmes kun i denne browser. Så snart <code>VITE_USE_FIREBASE=true</code> aktiveres i GitHub Actions eller i din lokale <code>.env.local</code>, låses adgangen til rigtigt Google-login.'
          }
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Miljøvariabel (build-tid)</th><th style="width:95px;">Status</th><th>Formål</th></tr></thead>
            <tbody>
              ${envRows
                .map(
                  (r) => `
                <tr>
                  <td><code>${escapeHtml(r.key)}</code></td>
                  <td><span class="badge ${r.ok ? 'badge-ok' : 'badge-neutral'}">${r.ok ? '✓ Sat' : 'Ikke sat'}</span></td>
                  <td class="small muted">${escapeHtml(r.desc)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <p class="small muted" style="margin:.55rem 0 0;">
          <strong>${configuredKeys}/5</strong> Firebase-nøgler er indlæst i dette build.
        </p>
      </section>

      <section class="card">
        <h2 style="margin-top:0;">🚀 Go-Live &amp; Data-sundhed</h2>
        <ol class="small" style="padding-left:1.2rem;line-height:1.65;margin:.5rem 0 1rem;">
          <li><strong>GitHub Secrets (online):</strong> Indsæt de 6 <code>VITE_FIREBASE_*</code>-nøgler i repoets Actions Secrets, og udrul <code>firestore.rules</code> i Firebase Console.</li>
          <li><strong>Aktivér sky-drift:</strong> Skift <code>VITE_USE_FIREBASE: 'false'</code> til <code>'true'</code> i <code>.github/workflows/deploy.yml</code> og push til <code>main</code>. (Samme nøgler kan også ligge i en lokal <code>.env.local</code> for at koble din lokale maskine på samme database.)</li>
          <li><strong>Flyt eksisterende data op:</strong> Eksportér en fuld JSON-backup under <strong>Planer, Klon &amp; Backup</strong>, log ind med Google på online-sitet, og importér backup-filen.</li>
        </ol>

        <div class="golive-audit-card" style="padding-top:.85rem;border-top:1px solid var(--border);">
          <div class="section-head" style="margin-bottom:.65rem;">
            <div>
              <h3 style="margin:0;">🩺 Teknisk datakvalitet &amp; systemtjek</h3>
              <p class="muted small" style="margin:.15rem 0 0;">Tjekker at datastruktur, ID'er og admin-adgang er klar til Firestore-lagring.</p>
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="btn-run-integrity-check">🩺 Kør data-tjek</button>
          </div>

          <div class="golive-check-grid" style="grid-template-columns:1fr;">
            ${systemChecks
              .map((chk) => {
                const badgeCls =
                  chk.status === 'ok'
                    ? 'badge-ok'
                    : chk.status === 'bad'
                      ? 'badge-bad'
                      : chk.status === 'warn'
                        ? 'badge-warn'
                        : 'badge-info';
                const badgeTxt =
                  chk.status === 'ok'
                    ? '✓ OK'
                    : chk.status === 'bad'
                      ? '✕ Kritisk'
                      : chk.status === 'warn'
                        ? '⚠ Obs'
                        : 'ℹ Info';
                return `
                <div class="golive-check-row is-${escapeHtml(chk.status)}">
                  <div class="gcr-top">
                    <strong>${escapeHtml(chk.label)}</strong>
                    <div style="display:inline-flex;align-items:center;gap:.35rem;">
                      <span class="badge ${badgeCls}">${badgeTxt}</span>
                      ${chk.targetView ? `<button type="button" class="link-btn btn-golive-jump" data-view="${escapeHtml(chk.targetView)}">Åbn →</button>` : ''}
                    </div>
                  </div>
                  <div class="small muted">${escapeHtml(chk.detail)}</div>
                </div>
              `;
              })
              .join('')}
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderSettingsView(container, store) {
  const s = store.getSettings();
  const editions = songbookService.getEditions();
  const activeBook = songbookService.getActiveBook();
  const hsbSongs = activeBook.songs || [];
  const customSongs = s.customSongs || [];
  const activeSem = store.getSemester();
  const syncSt = syncEngine.getStatus();
  const goLiveAudit = auditGoLiveReadiness(activeSem, store.state.teachers, {
    isCloudMode: store.mode === 'firebase',
    pendingOfflineOps: syncSt.pendingCount
  });

  const q = songSearchQuery.trim().toLowerCase();
  const filteredHsb = q
    ? hsbSongs
        .filter(
          (x) =>
            String(x.nr).toLowerCase().includes(q) ||
            x.title.toLowerCase().includes(q) ||
            (x.category || '').toLowerCase().includes(q)
        )
        .slice(0, 80)
    : hsbSongs.slice(0, 40);

  const tabBodyHtml =
    activeSettingsTab === 'songbook'
      ? renderSongbookTabHtml(editions, hsbSongs, filteredHsb, customSongs)
      : activeSettingsTab === 'palette'
        ? renderPaletteTabHtml()
        : activeSettingsTab === 'cloud'
          ? renderCloudAndSystemTabHtml(store, goLiveAudit)
          : renderBrandingTabHtml(s);

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>⚙️ Indstillinger &amp; Sky-drift</h1>
        <p class="subtitle">Skolens branding, Højskolesangbogen, ugeskema-brikker samt Firestore- og teknisk driftstatus.</p>
      </div>
    </div>

    <div class="subtabs" role="tablist" aria-label="Indstillingsfaner">
      <button type="button" class="subtab-btn ${activeSettingsTab === 'branding' ? 'active' : ''}" data-stab="branding" role="tab">🎨 Skole &amp; Branding</button>
      <button type="button" class="subtab-btn ${activeSettingsTab === 'songbook' ? 'active' : ''}" data-stab="songbook" role="tab">📖 Sangbog &amp; Egne sange</button>
      <button type="button" class="subtab-btn ${activeSettingsTab === 'palette' ? 'active' : ''}" data-stab="palette" role="tab">🧩 Skemabrikker</button>
      <button type="button" class="subtab-btn ${activeSettingsTab === 'cloud' ? 'active' : ''}" data-stab="cloud" role="tab">☁️ Sky, Firestore &amp; Drift</button>
    </div>

    ${tabBodyHtml}
  `;

  container.querySelectorAll('[data-stab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = /** @type {'branding' | 'songbook' | 'palette' | 'cloud'} */ (
        /** @type {HTMLElement} */ (btn).dataset.stab || 'branding'
      );
      activeSettingsTab = next;
      renderSettingsView(container, store);
    });
  });

  container.querySelector('#inp-logo-svg')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement | null} */ (e.target);
    const file = inp?.files?.[0];
    if (!file) return;
    const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    if (isSvg) {
      const txt = await file.text();
      const cleanSvg = sanitizeSvgMarkup(txt);
      if (!cleanSvg) {
        showToast('Ikke en gyldig eller sikker SVG-fil.');
        return;
      }
      await store.updateSettings({ logoSvg: cleanSvg, logoImageUrl: '' });
      showToast('SVG-logo uploadet!');
      return;
    }
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Kunne ikke læse billedet'));
        el.src = objUrl;
      });
      const el = /** @type {HTMLImageElement} */ (img);
      const natW = el.naturalWidth || 320;
      const natH = el.naturalHeight || 120;
      const scale = Math.min(1, 420 / natW, 180 / natH);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(natW * scale));
      canvas.height = Math.max(1, Math.round(natH * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const dataUrl = canvas.toDataURL(mime, 0.88);
      await store.updateSettings({ logoImageUrl: dataUrl, logoSvg: '' });
      showToast('Logo uploadet!');
    } catch {
      showToast('Kunne ikke indlæse logo-billedet.');
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  });

  container.querySelector('#btn-clear-logo')?.addEventListener('click', async () => {
    await store.updateSettings({ logoSvg: '', logoImageUrl: '' });
    showToast('Logo fjernet');
  });

  const bForm = /** @type {HTMLFormElement | null} */ (container.querySelector('#settings-brand-form'));
  bForm?.addEventListener('change', () => {
    const fd = new FormData(bForm);
    store.updateSettings({
      schoolName: fdStr(fd, 'schoolName').trim(),
      shortCode: fdStr(fd, 'shortCode').trim() || 'VIH',
      footerText: fdStr(fd, 'footerText').trim()
    });
  });

  container.querySelector('#sel-songbook-edition')?.addEventListener('change', async (e) => {
    const bookId = /** @type {HTMLSelectElement} */ (e.target).value;
    await songbookService.loadBook(bookId);
    await store.updateSettings({ activeSongbookId: bookId });
    showToast(`Skiftede til ${songbookService.getActiveBook().name}`);
  });

  container.querySelector('#inp-upload-songbook')?.addEventListener('change', async (e) => {
    const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const newId = songbookService.registerUploadedBook(data);
      if (!newId) {
        showToast('JSON-filen skal indeholde et "songs"-array.');
        return;
      }
      await store.updateSettings({ activeSongbookId: newId });
      showToast(`Indlæste "${data.name || newId}" (${data.songs.length} sange)`);
    } catch {
      showToast('Kunne ikke læse JSON-filen.');
    }
  });

  container.querySelector('#inp-search-hsb')?.addEventListener('input', (e) => {
    songSearchQuery = /** @type {HTMLInputElement} */ (e.target).value;
    renderSettingsView(container, store);
    const inp = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-search-hsb'));
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  container.querySelector('#add-custom-song-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const next = [
      ...customSongs,
      { nr: fdStr(fd, 'nr').trim().toUpperCase(), title: fdStr(fd, 'title').trim() }
    ];
    await store.updateSettings({ customSongs: next });
    showToast('Egen sang tilføjet');
  });

  container.querySelectorAll('.btn-del-custom-song').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = customSongs.filter((_, i) => i !== Number(/** @type {HTMLElement} */ (btn).dataset.idx));
      await store.updateSettings({ customSongs: next });
    });
  });

  const palCard = container.querySelector('#settings-palette-card');
  if (palCard) {
    bindPaletteEditorLogic(palCard, {
      initialItems: store.getDisruptionPalette(),
      onSave: (newList) => store.saveDisruptionPalette(newList),
      onReset: () => store.resetDisruptionPalette()
    });
  }

  container.querySelector('#btn-run-integrity-check')?.addEventListener('click', () => {
    const fixed = store.runSemesterIntegrityCheck();
    showToast(
      fixed > 0
        ? `🩺 Data-tjek færdig: reparerede ${fixed} mindre datastruktur-afvigelse(r) automatisk!`
        : '✓ Data-tjek færdig: Alle arrays, fag, lektioner og specialuger er 100% sunde.'
    );
  });

  container.querySelectorAll('.btn-golive-jump').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = /** @type {HTMLElement} */ (btn).dataset.view;
      if (targetView) {
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: targetView } }));
      }
    });
  });
}
