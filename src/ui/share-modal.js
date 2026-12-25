/**
 * Lærer-modal til deling af Temauger/Rejser og Lektionsplaner med elever via QR-kode & direkte link (`src/ui/share-modal.js`).
 * - Genererer knivskarp offline vektor-QR (`renderQrCodeSvg`), PNG-download, fuldskærms-QR til projektor og A4 QR-opslag.
 * - Lader læreren styre præcis hvad og hvordan planen vises på elevernes telefoner (uden login og uden adgang til andet).
 */

import { renderQrCodeSvg } from '../domain/qr-code.js';
import { normalizeSpecialWeekSubTracks } from '../domain/special-week-tracks.js';
import {
  buildStudentShareUrl,
  normalizeCourseShareConfig,
  normalizeShortCourseSharesMap,
  normalizeSpecialWeekShareConfig
} from '../domain/student-share.js';
import { escapeHtml, showToast } from './utils.js';

const MODAL_HOST_ID = 'vih-student-share-modal-host';

function getCurrentBaseUrl() {
  if (typeof window === 'undefined') return 'https://vih.dk/';
  return `${window.location.origin}${window.location.pathname}`;
}

function ensureModalHost() {
  let el = document.getElementById(MODAL_HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = MODAL_HOST_ID;
    document.body.appendChild(el);
  }
  return el;
}

function downloadQrSvgAsPng(svgMarkup, filenameBase) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `${filenameBase || 'VIH-QR'}.png`;
      a.click();
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

function openQrPrintPoster({ title, subtitle, shareUrl, studentMessage }) {
  const bigQrSvg = renderQrCodeSvg(shareUrl, { sizePx: 380, margin: 3 });
  const schoolName = window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole';
  const w = window.open('', '_blank', 'width=860,height=920');
  if (!w) {
    showToast('Tillad pop-up vinduer for at udskrive QR-opslaget.');
    return;
  }
  w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8"/>
    <title>QR-opslag — ${escapeHtml(title)}</title>
    <style>
      @page { size: A4 portrait; margin: 16mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; text-align: center; }
      .bar { background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; }
      .bar button { background: #2563eb; color: #fff; border: none; padding: 7px 16px; border-radius: 6px; font-weight: 700; cursor: pointer; }
      .poster { max-width: 620px; margin: 28px auto; padding: 28px 24px; border: 2px solid #cbd5e1; border-radius: 18px; }
      .kicker { font-size: 12px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #1d4ed8; }
      h1 { font-size: 30px; margin: 8px 0 6px; line-height: 1.18; }
      .sub { font-size: 16px; color: #475569; margin-bottom: 18px; font-weight: 600; }
      .msg { background: #eff6ff; color: #1e3a8a; border-radius: 10px; padding: 10px 14px; font-size: 14px; margin: 0 auto 18px; max-width: 480px; }
      .qr-box { display: inline-block; padding: 14px; border: 2px solid #0f172a; border-radius: 16px; background: #fff; margin: 8px 0 18px; }
      .hint { font-size: 16px; font-weight: 700; margin-bottom: 6px; }
      .url { font-size: 11.5px; color: #64748b; word-break: break-all; font-family: monospace; }
      @media print { .no-print { display: none !important; } .poster { border: none; margin: 10mm auto; } }
    </style></head><body>
    <div class="bar no-print"><span>QR-opslag til elever: ${escapeHtml(title)}</span><button onclick="window.print()">🖨 Udskriv A4 QR-opslag</button></div>
    <div class="poster">
      <div class="kicker">${escapeHtml(schoolName)}</div>
      <h1>${escapeHtml(title)}</h1>
      ${subtitle ? `<div class="sub">${escapeHtml(subtitle)}</div>` : ''}
      ${studentMessage ? `<div class="msg">${escapeHtml(studentMessage)}</div>` : ''}
      <div class="qr-box">${bigQrSvg}</div>
      <div class="hint">📱 Scan med kameraet på din telefon for at åbne programmet</div>
      <div class="small" style="color:#475569;margin-bottom:10px;">Kræver intet login — kan gemmes på hjemmeskærmen</div>
      <div class="url">${escapeHtml(shareUrl)}</div>
    </div></body></html>`);
  w.document.close();
}

/**
 * Åbner delings- og QR-modalen for en Temauge / Rejseuge / Særlig dag.
 */
export async function openSpecialWeekShareModal(store, swId) {
  const host = ensureModalHost();
  let showProjectorQr = false;

  // Hvis forløbet aldrig har fået et shareId endnu, klargør et inaktivt eller aktivt token når læreren slår til
  const getFreshSw = () => (store.getSemester()?.specialWeeks || []).find((s) => s.id === swId) || null;

  const renderModal = () => {
    const sw = getFreshSw();
    if (!sw) {
      host.innerHTML = '';
      return;
    }
    const cfg = normalizeSpecialWeekShareConfig(sw.studentShare);
    const subTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const shareUrl = cfg.enabled && cfg.shareId ? buildStudentShareUrl(getCurrentBaseUrl(), cfg.shareId) : '';
    const qrSvg = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 196, margin: 2 }) : '';
    const cleanTitle =
      String(sw.title || '')
        .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
        .trim() || sw.title;

    host.innerHTML = `
      <div class="modal" id="student-share-modal">
        <div class="modal-card share-modal-card" style="max-width:680px;">
          <div class="modal-head">
            <div class="modal-head-text">
              <h2 style="margin:0;">📱 Del skema med elever — ${escapeHtml(cleanTitle)}</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Eleverne får kun adgang til dette skema (uden login, uden interne noter og uden adgang til resten af systemet).
              </p>
            </div>
            <button type="button" class="modal-close-corner" id="btn-share-close" title="Luk">✕</button>
          </div>

          <div class="share-enable-banner ${cfg.enabled ? 'is-active' : ''}">
            <div>
              <strong>${cfg.enabled ? '🟢 Elev-link & QR-kode er aktiv' : '⚪ Elev-link er slået fra'}</strong>
              <div class="small muted">${cfg.enabled ? 'Opdateres automatisk når du retter i skemaet eller sporene.' : 'Slå til for at oprette QR-kode og direkte mobil-link til eleverne.'}</div>
            </div>
            <button type="button" class="btn btn-sm ${cfg.enabled ? 'btn-outline' : 'btn-primary'}" id="btn-share-toggle-enable">
              ${cfg.enabled ? 'Slå deling fra' : '📲 Aktivér elev-link & QR'}
            </button>
          </div>

          ${
            cfg.enabled && shareUrl
              ? `
            <div class="share-qr-hero">
              <div class="share-qr-frame" id="btn-share-projector" title="Klik for at vise QR-koden i stort format på storskærm/projektor">
                ${qrSvg}
                <span class="small muted">Klik for storskærm ⛶</span>
              </div>

              <div class="share-link-col">
                <label class="small" style="margin-bottom:.35rem;">Direkte elev-link (virker på mobil uden login)
                  <div class="share-url-row">
                    <input type="text" id="inp-share-url" value="${escapeHtml(shareUrl)}" readonly />
                    <button type="button" class="btn btn-sm btn-primary" id="btn-share-copy">📋 Kopiér</button>
                  </div>
                </label>

                <div class="share-quick-btns">
                  <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline" style="text-decoration:none;">↗ Åbn elevvisning</a>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-png">⬇ Gem QR (PNG)</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-poster">🖨 Print QR-opslag</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-fullscreen">⛶ Storskærm</button>
                </div>

                <label class="small" style="margin:.55rem 0 0;">Kort besked øverst til eleverne (valgfri)
                  <input type="text" id="inp-share-msg" value="${escapeHtml(cfg.studentMessage)}" placeholder="Fx Husk pas, drikkedunk og mødetid i forhallen kl. 04:15..." />
                </label>
              </div>
            </div>

            <div class="share-settings-box">
              <div class="small" style="font-weight:800;margin-bottom:.45rem;">⚙️ Bestem hvordan skemaet vises for eleverne</div>

              <div class="form-grid" style="margin-bottom:.55rem;">
                <label class="small" style="margin:0;">Standardvisning på mobil
                  <select id="sel-share-layout">
                    <option value="list" ${cfg.defaultLayout === 'list' ? 'selected' : ''}>☰ Dagsprogram / Liste (skarpest på mobil)</option>
                    <option value="grid" ${cfg.defaultLayout === 'grid' ? 'selected' : ''}>▦ Visuelt ugeskema (tidsgitter)</option>
                  </select>
                </label>

                ${
                  subTracks.length > 0
                    ? `
                  <label class="small" style="margin:0;">Spor-visning (fx La Santa spor)
                    <select id="sel-share-trackmode">
                      <option value="student_choice" ${cfg.trackMode === 'student_choice' ? 'selected' : ''}>🔀 Eleven vælger selv spor (${subTracks.length} spor + Fælles)</option>
                      <option value="common_only" ${cfg.trackMode === 'common_only' ? 'selected' : ''}>🌐 Vis kun Fællesskemaet</option>
                      ${subTracks.map((tr) => `<option value="${escapeHtml(tr.id)}" ${cfg.trackMode === tr.id ? 'selected' : ''}>${escapeHtml(tr.icon)} Lås til kun: ${escapeHtml(tr.name)}</option>`).join('')}
                    </select>
                  </label>
                `
                    : `<div></div>`
                }
              </div>

              <div class="share-checks-grid">
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="allowLayoutSwitch" ${cfg.allowLayoutSwitch ? 'checked' : ''} />
                  <span>Lad elever skifte mellem Liste &amp; Skema</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showDescriptions" ${cfg.showDescriptions ? 'checked' : ''} />
                  <span>Vis modulbeskrivelser, sange &amp; modullinks</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showTeachers" ${cfg.showTeachers ? 'checked' : ''} />
                  <span>Vis undervisere på moduler &amp; spor</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showWeekLinks" ${cfg.showWeekLinks ? 'checked' : ''} />
                  <span>Vis ugens dokumenter/links (fx pakkeliste)</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showScheduleNotes" ${cfg.showScheduleNotes ? 'checked' : ''} />
                  <span>Vis afrejsetider &amp; note under skemaet</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showPauses" ${cfg.showPauses ? 'checked' : ''} />
                  <span>Vis måltider &amp; pauser</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showPurpose" ${cfg.showPurpose ? 'checked' : ''} />
                  <span>Vis overordnet formålstekst</span>
                </label>
              </div>
            </div>

            <div class="share-modal-foot">
              <button type="button" class="btn btn-sm btn-danger-outline" id="btn-share-regen" title="Opretter en helt ny kode og spærrer det gamle link">
                ↻ Nyt link (spær gammelt)
              </button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-share-done">Færdig</button>
            </div>
          `
              : ''
          }
        </div>
      </div>

      ${
        showProjectorQr && shareUrl
          ? `
        <div class="modal share-projector-overlay" id="share-projector-modal">
          <div class="share-projector-card">
            <div class="small muted" style="font-weight:800;text-transform:uppercase;letter-spacing:1.2px;">Scan med telefonens kamera</div>
            <h2 style="margin:.25rem 0 .65rem;font-size:1.65rem;">${escapeHtml(cleanTitle)}</h2>
            <div class="share-projector-qr">${renderQrCodeSvg(shareUrl, { sizePx: 360, margin: 3 })}</div>
            <div style="margin-top:.75rem;font-family:monospace;font-size:.86rem;color:var(--color-text-muted);word-break:break-all;">${escapeHtml(shareUrl)}</div>
            <button type="button" class="btn btn-primary" id="btn-close-projector" style="margin-top:1rem;">Luk storskærm</button>
          </div>
        </div>
      `
          : ''
      }
    `;

    const closeAll = () => {
      host.innerHTML = '';
    };
    host.querySelector('#btn-share-close')?.addEventListener('click', closeAll);
    host.querySelector('#btn-share-done')?.addEventListener('click', closeAll);
    host.querySelector('#student-share-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeAll();
    });

    host.querySelector('#btn-share-toggle-enable')?.addEventListener('click', async () => {
      await store.saveSpecialWeekStudentShareConfig(sw.id, { enabled: !cfg.enabled });
      showToast(!cfg.enabled ? '🟢 Elev-link & QR-kode er nu aktiv!' : '⚪ Elev-deling er slået fra');
      renderModal();
    });

    host.querySelector('#btn-share-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('📋 Elev-link kopieret til udklipsholder!');
      } catch {
        const inp = /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-share-url'));
        inp?.select();
        showToast('Markér og kopiér linket (Ctrl+C)');
      }
    });

    host.querySelector('#btn-share-png')?.addEventListener('click', () => {
      downloadQrSvgAsPng(
        renderQrCodeSvg(shareUrl, { sizePx: 900, margin: 3 }),
        `QR-${cleanTitle.replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, '-')}`
      );
      showToast('⬇ Downloadede QR-kode som PNG');
    });

    host.querySelector('#btn-share-poster')?.addEventListener('click', () => {
      openQrPrintPoster({
        title: cleanTitle,
        subtitle: sw.subtitle || '',
        shareUrl,
        studentMessage: cfg.studentMessage
      });
    });

    const openProj = () => {
      showProjectorQr = true;
      renderModal();
    };
    host.querySelector('#btn-share-projector')?.addEventListener('click', openProj);
    host.querySelector('#btn-share-fullscreen')?.addEventListener('click', openProj);
    host.querySelector('#btn-close-projector')?.addEventListener('click', () => {
      showProjectorQr = false;
      renderModal();
    });
    host.querySelector('#share-projector-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        showProjectorQr = false;
        renderModal();
      }
    });

    const savePatch = async (patch) => {
      await store.saveSpecialWeekStudentShareConfig(sw.id, patch);
      renderModal();
    };

    host.querySelector('#sel-share-layout')?.addEventListener('change', (e) => {
      savePatch({
        defaultLayout: /** @type {HTMLSelectElement} */ (e.target).value === 'grid' ? 'grid' : 'list'
      });
    });
    host.querySelector('#sel-share-trackmode')?.addEventListener('change', (e) => {
      savePatch({ trackMode: /** @type {HTMLSelectElement} */ (e.target).value });
    });
    host.querySelector('#inp-share-msg')?.addEventListener('change', (e) => {
      savePatch({ studentMessage: /** @type {HTMLInputElement} */ (e.target).value });
    });
    host.querySelectorAll('[data-sh-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const el = /** @type {HTMLInputElement} */ (chk);
        const key = el.dataset.shChk || '';
        if (key) savePatch({ [key]: el.checked });
      });
    });

    host.querySelector('#btn-share-regen')?.addEventListener('click', async () => {
      if (!confirm('Vil du oprette en ny QR-kode og spærre det hidtidige elev-link?')) return;
      await store.saveSpecialWeekStudentShareConfig(sw.id, { enabled: true }, { regenerateToken: true });
      showToast('↻ Nyt elev-link og ny QR-kode oprettet');
      renderModal();
    });
  };

  renderModal();
}

/**
 * Åbner delings- og QR-modalen for et fags Lektionsplan.
 */
export async function openCourseShareModal(store, offeringId) {
  const host = ensureModalHost();
  let showProjectorQr = false;

  const getFreshOff = () => (store.getSemester()?.offerings || []).find((o) => o.id === offeringId) || null;

  const renderModal = () => {
    const offering = getFreshOff();
    if (!offering) {
      host.innerHTML = '';
      return;
    }
    const cfg = normalizeCourseShareConfig(offering.studentShare);
    const shareUrl = cfg.enabled && cfg.shareId ? buildStudentShareUrl(getCurrentBaseUrl(), cfg.shareId) : '';
    const qrSvg = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 196, margin: 2 }) : '';

    host.innerHTML = `
      <div class="modal" id="student-share-modal">
        <div class="modal-card share-modal-card" style="max-width:660px;">
          <div class="modal-head">
            <div class="modal-head-text">
              <h2 style="margin:0;">📱 Del lektionsplan med elever — ${escapeHtml(offering.title)}</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Eleverne ser kun dette fags lektionsplan på mobilen — uden login, uden bænken/interne noter og uden adgang til andet.
              </p>
            </div>
            <button type="button" class="modal-close-corner" id="btn-share-close" title="Luk">✕</button>
          </div>

          <div class="share-enable-banner ${cfg.enabled ? 'is-active' : ''}">
            <div>
              <strong>${cfg.enabled ? '🟢 Elev-link & QR-kode er aktiv' : '⚪ Elev-link er slået fra'}</strong>
              <div class="small muted">${cfg.enabled ? 'Opdateres automatisk når du retter i lektionsplanen.' : 'Slå til for at dele fagets lektionsplan via QR eller direkte link.'}</div>
            </div>
            <button type="button" class="btn btn-sm ${cfg.enabled ? 'btn-outline' : 'btn-primary'}" id="btn-share-toggle-enable">
              ${cfg.enabled ? 'Slå deling fra' : '📲 Aktivér elev-link & QR'}
            </button>
          </div>

          ${
            cfg.enabled && shareUrl
              ? `
            <div class="share-qr-hero">
              <div class="share-qr-frame" id="btn-share-projector" title="Klik for storskærms-QR til undervisningslokalet">
                ${qrSvg}
                <span class="small muted">Klik for storskærm ⛶</span>
              </div>

              <div class="share-link-col">
                <label class="small" style="margin-bottom:.35rem;">Direkte elev-link til lektionsplanen
                  <div class="share-url-row">
                    <input type="text" id="inp-share-url" value="${escapeHtml(shareUrl)}" readonly />
                    <button type="button" class="btn btn-sm btn-primary" id="btn-share-copy">📋 Kopiér</button>
                  </div>
                </label>

                <div class="share-quick-btns">
                  <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline" style="text-decoration:none;">↗ Åbn elevvisning</a>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-png">⬇ Gem QR (PNG)</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-poster">🖨 Print QR-opslag</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-fullscreen">⛶ Storskærm</button>
                </div>

                <label class="small" style="margin:.55rem 0 0;">Kort besked øverst til holdet (valgfri)
                  <input type="text" id="inp-share-msg" value="${escapeHtml(cfg.studentMessage)}" placeholder="Fx Husk udendørssko og drikkedunk til alle moduler..." />
                </label>
              </div>
            </div>

            <div class="share-settings-box">
              <div class="small" style="font-weight:800;margin-bottom:.45rem;">⚙️ Bestem hvordan lektionsplanen vises for eleverne</div>

              <div style="max-width:340px;margin-bottom:.55rem;">
                <label class="small" style="margin:0;">Startvisning når eleven åbner linket
                  <select id="sel-share-filter">
                    <option value="upcoming" ${cfg.defaultFilter === 'upcoming' ? 'selected' : ''}>Kommende gange først (med "Næste gang" fremhævet)</option>
                    <option value="all" ${cfg.defaultFilter === 'all' ? 'selected' : ''}>Alle undervisningsgange fra start til slut</option>
                  </select>
                </label>
              </div>

              <div class="share-checks-grid">
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showContent" ${cfg.showContent ? 'checked' : ''} />
                  <span>Vis beskrivelse / indhold under emnet</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showLinks" ${cfg.showLinks ? 'checked' : ''} />
                  <span>Vis links &amp; materialer på lektionerne</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showTeachers" ${cfg.showTeachers ? 'checked' : ''} />
                  <span>Vis undervisere</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showCancelledAndSpecial" ${cfg.showCancelledAndSpecial ? 'checked' : ''} />
                  <span>Vis aflyste datoer &amp; rejse-/temauger</span>
                </label>
                ${
                  offering.enableSongLog
                    ? `
                  <label class="checkbox-line small" style="margin:0;">
                    <input type="checkbox" data-sh-chk="showSongs" ${cfg.showSongs ? 'checked' : ''} />
                    <span>Vis valgte sange på gangene</span>
                  </label>
                `
                    : ''
                }
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" data-sh-chk="showPurposeAndDesc" ${cfg.showPurposeAndDesc ? 'checked' : ''} />
                  <span>Vis "Om faget &amp; formål" øverst</span>
                </label>
              </div>
            </div>

            <div class="share-modal-foot">
              <button type="button" class="btn btn-sm btn-danger-outline" id="btn-share-regen" title="Opretter en helt ny kode og spærrer det gamle link">
                ↻ Nyt link (spær gammelt)
              </button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-share-done">Færdig</button>
            </div>
          `
              : ''
          }
        </div>
      </div>

      ${
        showProjectorQr && shareUrl
          ? `
        <div class="modal share-projector-overlay" id="share-projector-modal">
          <div class="share-projector-card">
            <div class="small muted" style="font-weight:800;text-transform:uppercase;letter-spacing:1.2px;">Scan for at åbne lektionsplanen</div>
            <h2 style="margin:.25rem 0 .65rem;font-size:1.65rem;">${escapeHtml(offering.title)}</h2>
            <div class="share-projector-qr">${renderQrCodeSvg(shareUrl, { sizePx: 360, margin: 3 })}</div>
            <div style="margin-top:.75rem;font-family:monospace;font-size:.86rem;color:var(--color-text-muted);word-break:break-all;">${escapeHtml(shareUrl)}</div>
            <button type="button" class="btn btn-primary" id="btn-close-projector" style="margin-top:1rem;">Luk storskærm</button>
          </div>
        </div>
      `
          : ''
      }
    `;

    const closeAll = () => {
      host.innerHTML = '';
    };
    host.querySelector('#btn-share-close')?.addEventListener('click', closeAll);
    host.querySelector('#btn-share-done')?.addEventListener('click', closeAll);
    host.querySelector('#student-share-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeAll();
    });

    host.querySelector('#btn-share-toggle-enable')?.addEventListener('click', async () => {
      await store.saveCourseStudentShareConfig(offering.id, { enabled: !cfg.enabled });
      showToast(
        !cfg.enabled ? '🟢 Elev-link & QR-kode til lektionsplanen er aktiv!' : '⚪ Elev-deling er slået fra'
      );
      renderModal();
    });

    host.querySelector('#btn-share-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('📋 Elev-link kopieret til udklipsholder!');
      } catch {
        const inp = /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-share-url'));
        inp?.select();
        showToast('Markér og kopiér linket (Ctrl+C)');
      }
    });

    host.querySelector('#btn-share-png')?.addEventListener('click', () => {
      downloadQrSvgAsPng(
        renderQrCodeSvg(shareUrl, { sizePx: 900, margin: 3 }),
        `QR-${offering.title.replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, '-')}`
      );
      showToast('⬇ Downloadede QR-kode som PNG');
    });

    host.querySelector('#btn-share-poster')?.addEventListener('click', () => {
      openQrPrintPoster({
        title: offering.title,
        subtitle: offering.periodId || '',
        shareUrl,
        studentMessage: cfg.studentMessage
      });
    });

    const openProj = () => {
      showProjectorQr = true;
      renderModal();
    };
    host.querySelector('#btn-share-projector')?.addEventListener('click', openProj);
    host.querySelector('#btn-share-fullscreen')?.addEventListener('click', openProj);
    host.querySelector('#btn-close-projector')?.addEventListener('click', () => {
      showProjectorQr = false;
      renderModal();
    });
    host.querySelector('#share-projector-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        showProjectorQr = false;
        renderModal();
      }
    });

    const savePatch = async (patch) => {
      await store.saveCourseStudentShareConfig(offering.id, patch);
      renderModal();
    };

    host.querySelector('#sel-share-filter')?.addEventListener('change', (e) => {
      savePatch({
        defaultFilter: /** @type {HTMLSelectElement} */ (e.target).value === 'all' ? 'all' : 'upcoming'
      });
    });
    host.querySelector('#inp-share-msg')?.addEventListener('change', (e) => {
      savePatch({ studentMessage: /** @type {HTMLInputElement} */ (e.target).value });
    });
    host.querySelectorAll('[data-sh-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const el = /** @type {HTMLInputElement} */ (chk);
        const key = el.dataset.shChk || '';
        if (key) savePatch({ [key]: el.checked });
      });
    });

    host.querySelector('#btn-share-regen')?.addEventListener('click', async () => {
      if (!confirm('Vil du oprette en ny QR-kode og spærre det hidtidige elev-link?')) return;
      await store.saveCourseStudentShareConfig(offering.id, { enabled: true }, { regenerateToken: true });
      showToast('↻ Nyt elev-link og ny QR-kode oprettet');
      renderModal();
    });
  };

  renderModal();
}

/**
 * Åbner 3-profil QR- & Delingsmodalen for et Kort Højskolekursus:
 * 1) 📱 Kursist-skema (mobilvenligt dagsprogram / ugeskema m. sporvalg)
 * 2) 📖 Lektions- & moduloversigt
 * 3) 🏛️ Officiel Indholdsplan til Ministeriet / vih.dk (inkl. Ministerie-tjekliste, årsrammer, Krydsskema & UBAK)
 */
export async function openShortCourseShareModal(store, courseId, initialTab = 'schedule') {
  const host = ensureModalHost();
  /** @type {'schedule' | 'lessons' | 'ministry'} */
  let activeProfile = initialTab === 'lessons' || initialTab === 'ministry' ? initialTab : 'schedule';
  let showProjectorQr = false;

  const getFreshCourse = () =>
    (store.getShortCourseYear()?.courses || []).find((c) => c.id === courseId) || null;

  const PROFILE_META = {
    schedule: {
      tabLabel: '📱 1. Kursist-skema',
      heading: 'Kursist-skema (Mobil & Opslagstavle)',
      desc: 'Mobil-skarpt dagsprogram og ugeskema til deltagerne (inkl. sporvalg på fx Familiehøjskole) — uden ministerietal.'
    },
    lessons: {
      tabLabel: '📖 2. Moduloversigt',
      heading: 'Modul- & Indholdsoversigt',
      desc: 'Kronologisk gennemgang af alle kursets moduler, beskrivelser, undervisere og materialer.'
    },
    ministry: {
      tabLabel: '🏛️ 3. Ministerie-plan',
      heading: 'Officiel Indholdsplan (Ministeriet & vih.dk)',
      desc: 'Komplet lovpligtig indholdsplan med 10-punkts Ministerie-tjekliste, årsrammer, Krydsskema og UBAK-procenter.'
    }
  };

  const renderModal = () => {
    const course = getFreshCourse();
    if (!course) {
      host.innerHTML = '';
      return;
    }
    const shares = normalizeShortCourseSharesMap(course.shares);
    /** @type {Record<string, any>} */
    const curCfg = shares[activeProfile];
    const pMeta = PROFILE_META[activeProfile];
    const subTracks = normalizeSpecialWeekSubTracks(course.subTracks);
    const shareUrl =
      curCfg.enabled && curCfg.shareId ? buildStudentShareUrl(getCurrentBaseUrl(), curCfg.shareId) : '';
    const qrSvg = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 192, margin: 2 }) : '';

    host.innerHTML = `
      <div class="modal" id="student-share-modal">
        <div class="modal-card share-modal-card" style="max-width:710px;">
          <div class="modal-head">
            <div class="modal-head-text">
              <h2 style="margin:0;">📱 QR-koder &amp; Delingslinks — ${escapeHtml(course.title)}</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Hver visning har sit eget link og sin egen QR-kode uden krav om login og uden adgang til resten af systemet.
              </p>
            </div>
            <button type="button" class="modal-close-corner" id="btn-share-close" title="Luk">✕</button>
          </div>

          <div class="subtabs" style="margin-bottom:.75rem;">
            ${['schedule', 'lessons', 'ministry']
              .map((pk) => {
                const isOn = Boolean(shares[pk]?.enabled);
                return `
                <button type="button" class="subtab-btn sc-share-tab ${activeProfile === pk ? 'active' : ''}" data-sc-p="${pk}">
                  <span>${PROFILE_META[pk].tabLabel}</span>
                  ${isOn ? '<span class="badge badge-ok" style="padding:1px 5px;font-size:.65rem;">Aktiv</span>' : ''}
                </button>
              `;
              })
              .join('')}
          </div>

          <div class="share-enable-banner ${curCfg.enabled ? 'is-active' : ''}">
            <div>
              <strong>${curCfg.enabled ? '🟢 ' : '⚪ '}${escapeHtml(pMeta.heading)}</strong>
              <div class="small muted">${escapeHtml(pMeta.desc)}</div>
            </div>
            <button type="button" class="btn btn-sm ${curCfg.enabled ? 'btn-outline' : 'btn-primary'}" id="btn-share-toggle-enable">
              ${curCfg.enabled ? 'Slå dette link fra' : '📲 Aktivér link & QR'}
            </button>
          </div>

          ${
            curCfg.enabled && shareUrl
              ? `
            <div class="share-qr-hero">
              <div class="share-qr-frame" id="btn-share-projector" title="Klik for storskærms-QR">
                ${qrSvg}
                <span class="small muted">Klik for storskærm ⛶</span>
              </div>

              <div class="share-link-col">
                <label class="small" style="margin-bottom:.35rem;">Direkte link (${escapeHtml(pMeta.heading)})
                  <div class="share-url-row">
                    <input type="text" id="inp-share-url" value="${escapeHtml(shareUrl)}" readonly />
                    <button type="button" class="btn btn-sm btn-primary" id="btn-share-copy">📋 Kopiér</button>
                  </div>
                </label>

                <div class="share-quick-btns">
                  <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline" style="text-decoration:none;">↗ Åbn visning</a>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-png">⬇ Gem QR (PNG)</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-poster">🖨 Print QR-opslag</button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-share-fullscreen">⛶ Storskærm</button>
                </div>

                ${
                  activeProfile !== 'ministry'
                    ? `
                  <label class="small" style="margin:.55rem 0 0;">Kort besked øverst til kursisterne (valgfri)
                    <input type="text" id="inp-share-msg" value="${escapeHtml(curCfg.studentMessage || '')}" placeholder="Fx Velkommen på Vejle Idrætshøjskole — indkvartering fra kl. 14:30..." />
                  </label>
                `
                    : ''
                }
              </div>
            </div>

            <div class="share-settings-box">
              <div class="small" style="font-weight:800;margin-bottom:.45rem;">⚙️ Indstillinger for denne deling</div>

              ${
                activeProfile === 'schedule'
                  ? `
                <div class="form-grid" style="margin-bottom:.55rem;">
                  <label class="small" style="margin:0;">Standardvisning på mobil
                    <select id="sel-share-layout">
                      <option value="list" ${curCfg.defaultLayout === 'list' ? 'selected' : ''}>☰ Dagsprogram / Liste</option>
                      <option value="grid" ${curCfg.defaultLayout === 'grid' ? 'selected' : ''}>▦ Visuelt ugeskema</option>
                    </select>
                  </label>
                  ${
                    subTracks.length > 0
                      ? `
                    <label class="small" style="margin:0;">Spor-visning
                      <select id="sel-share-trackmode">
                        <option value="student_choice" ${curCfg.trackMode === 'student_choice' ? 'selected' : ''}>🔀 Kursisten vælger selv spor (${subTracks.length} spor)</option>
                        <option value="common_only" ${curCfg.trackMode === 'common_only' ? 'selected' : ''}>🌐 Kun Fællesskemaet</option>
                        ${subTracks.map((tr) => `<option value="${escapeHtml(tr.id)}" ${curCfg.trackMode === tr.id ? 'selected' : ''}>${escapeHtml(tr.icon)} Kun: ${escapeHtml(tr.name)}</option>`).join('')}
                      </select>
                    </label>
                  `
                      : '<div></div>'
                  }
                </div>
                <div class="share-checks-grid">
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="allowLayoutSwitch" ${curCfg.allowLayoutSwitch ? 'checked' : ''} /><span>Lad kursister skifte mellem Liste &amp; Skema</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="showDescriptions" ${curCfg.showDescriptions ? 'checked' : ''} /><span>Vis modulbeskrivelser &amp; links</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="showTeachers" ${curCfg.showTeachers ? 'checked' : ''} /><span>Vis undervisere</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="showPauses" ${curCfg.showPauses ? 'checked' : ''} /><span>Vis måltider &amp; pauser</span></label>
                </div>
              `
                  : activeProfile === 'lessons'
                    ? `
                <div class="share-checks-grid">
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="showTeachers" ${curCfg.showTeachers ? 'checked' : ''} /><span>Vis undervisere på modulerne</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="showLinks" ${curCfg.showLinks ? 'checked' : ''} /><span>Vis links &amp; dokumenter</span></label>
                </div>
              `
                    : `
                <div class="share-checks-grid">
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="includeChecklist" ${curCfg.includeChecklist ? 'checked' : ''} /><span>Vis 10-punkts Ministerie-tjekliste øverst</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="includeKrydsskema" ${curCfg.includeKrydsskema ? 'checked' : ''} /><span>Vis officielt Krydsskema (hele &amp; halve dage)</span></label>
                  <label class="checkbox-line small" style="margin:0;"><input type="checkbox" data-sh-chk="includeFrameworkDocs" ${curCfg.includeFrameworkDocs ? 'checked' : ''} /><span>Vis gældende årsrammer (værdigrundlag, åbenhed m.v.)</span></label>
                </div>
              `
              }
            </div>

            <div class="share-modal-foot">
              <button type="button" class="btn btn-sm btn-danger-outline" id="btn-share-regen">↻ Nyt link (spær gammelt)</button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-share-done">Færdig</button>
            </div>
          `
              : ''
          }
        </div>
      </div>

      ${
        showProjectorQr && shareUrl
          ? `
        <div class="modal share-projector-overlay" id="share-projector-modal">
          <div class="share-projector-card">
            <div class="small muted" style="font-weight:800;text-transform:uppercase;letter-spacing:1.2px;">${escapeHtml(pMeta.heading)}</div>
            <h2 style="margin:.25rem 0 .65rem;font-size:1.55rem;">${escapeHtml(course.title)}</h2>
            <div class="share-projector-qr">${renderQrCodeSvg(shareUrl, { sizePx: 360, margin: 3 })}</div>
            <div style="margin-top:.75rem;font-family:monospace;font-size:.86rem;color:var(--color-text-muted);word-break:break-all;">${escapeHtml(shareUrl)}</div>
            <button type="button" class="btn btn-primary" id="btn-close-projector" style="margin-top:1rem;">Luk storskærm</button>
          </div>
        </div>
      `
          : ''
      }
    `;

    const closeAll = () => {
      host.innerHTML = '';
    };
    host.querySelector('#btn-share-close')?.addEventListener('click', closeAll);
    host.querySelector('#btn-share-done')?.addEventListener('click', closeAll);
    host.querySelector('#student-share-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeAll();
    });

    host.querySelectorAll('.sc-share-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = /** @type {HTMLElement} */ (btn).dataset.scP;
        if (p === 'schedule' || p === 'lessons' || p === 'ministry') {
          activeProfile = p;
          renderModal();
        }
      });
    });

    host.querySelector('#btn-share-toggle-enable')?.addEventListener('click', async () => {
      await store.saveShortCourseShareProfile(course.id, activeProfile, { enabled: !curCfg.enabled });
      showToast(!curCfg.enabled ? `🟢 ${pMeta.heading} er nu aktiv!` : '⚪ Linket er slået fra');
      renderModal();
    });

    host.querySelector('#btn-share-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('📋 Link kopieret til udklipsholder!');
      } catch {
        /** @type {HTMLInputElement | null} */ (host.querySelector('#inp-share-url'))?.select();
      }
    });

    host.querySelector('#btn-share-png')?.addEventListener('click', () => {
      downloadQrSvgAsPng(
        renderQrCodeSvg(shareUrl, { sizePx: 900, margin: 3 }),
        `QR-${activeProfile}-${course.title.replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, '-')}`
      );
      showToast('⬇ Downloadede QR-kode som PNG');
    });

    host.querySelector('#btn-share-poster')?.addEventListener('click', () => {
      openQrPrintPoster({
        title: `${course.title} (${pMeta.heading})`,
        subtitle: course.subtitle || `${course.startDate} – ${course.endDate}`,
        shareUrl,
        studentMessage: curCfg.studentMessage || ''
      });
    });

    const openProj = () => {
      showProjectorQr = true;
      renderModal();
    };
    host.querySelector('#btn-share-projector')?.addEventListener('click', openProj);
    host.querySelector('#btn-share-fullscreen')?.addEventListener('click', openProj);
    host.querySelector('#btn-close-projector')?.addEventListener('click', () => {
      showProjectorQr = false;
      renderModal();
    });

    const savePatch = async (patch) => {
      await store.saveShortCourseShareProfile(course.id, activeProfile, patch);
      renderModal();
    };
    host.querySelector('#sel-share-layout')?.addEventListener('change', (e) => {
      savePatch({
        defaultLayout: /** @type {HTMLSelectElement} */ (e.target).value === 'grid' ? 'grid' : 'list'
      });
    });
    host.querySelector('#sel-share-trackmode')?.addEventListener('change', (e) => {
      savePatch({ trackMode: /** @type {HTMLSelectElement} */ (e.target).value });
    });
    host.querySelector('#inp-share-msg')?.addEventListener('change', (e) => {
      savePatch({ studentMessage: /** @type {HTMLInputElement} */ (e.target).value });
    });
    host.querySelectorAll('[data-sh-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const el = /** @type {HTMLInputElement} */ (chk);
        const k = el.dataset.shChk || '';
        if (k) savePatch({ [k]: el.checked });
      });
    });

    host.querySelector('#btn-share-regen')?.addEventListener('click', async () => {
      if (!confirm('Vil du oprette en ny kode og spærre det hidtidige link?')) return;
      await store.saveShortCourseShareProfile(
        course.id,
        activeProfile,
        { enabled: true },
        { regenerateToken: true }
      );
      showToast('↻ Nyt link og ny QR-kode oprettet');
      renderModal();
    });
  };

  renderModal();
}
