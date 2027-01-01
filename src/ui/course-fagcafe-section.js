/**
 * Sammenklappeligt Fagcafe & Elev-pitch kort allernederst på fagsiden (`src/ui/course-fagcafe-section.js`).
 */
import {
  deleteLocalCafeBlob,
  ingestCafeImage,
  resolveCafeImageDisplayUrl
} from '../data/cafe-media-service.js';
import { evaluateCafeCompleteness, normalizeCafeConfig } from '../domain/fagcafe-engine.js';
import { getCourseSectionOpenPref } from './course-section-prefs.js';
import {
  bindCafeMiniRteEvents,
  readCafeMiniRteHtml,
  renderLanguageAwareCafeFieldsHtml
} from './fagcafe-rte.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * @param {{ store: any, offering: any }} ctx
 */
export function renderCourseFagcafeSectionHtml({ store, offering }) {
  const cafe = normalizeCafeConfig(offering.cafe, offering.group);
  const comp = evaluateCafeCompleteness(offering);
  const isOpen = getCourseSectionOpenPref(store?.currentUser?.id, offering.id, 'fagcafe', false);
  const langLabel = String(offering.language || 'Dansk');

  return `
    <details class="card collapsible-card course-prose-section" id="course-fagcafe-details" data-course-sec="fagcafe" ${isOpen ? 'open' : ''}>
      <summary class="collapsible-summary course-prose-summary">
        <div class="summary-left">
          <span class="summary-title">☕ Fagcafe &amp; Elev-pitch</span>
          <span class="badge ${comp.isIncomplete ? 'badge-neutral' : 'badge-ok'}">
            ${comp.isIncomplete ? `Mangler ${[comp.missingDa ? 'dansk pitch' : '', comp.missingEn ? 'engelsk pitch' : '', comp.missingImages ? 'fotos' : ''].filter(Boolean).join(' + ')}` : `✓ Klar (${cafe.images.length}/4 fotos)`}
          </span>
          <span class="badge badge-info">Sprog: ${escapeHtml(langLabel)}</span>
          <span class="small muted">Udelades fra officiel tilsyns-PDF</span>
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;margin-bottom:.8rem;">
          <span class="small muted">Felterne følger fagets undervisningssprog: <strong>${escapeHtml(langLabel)}</strong></span>
          <button type="button" class="btn btn-sm btn-outline" id="cf-btn-open-studio">☕ Åbn samlet Fagcafe-studie →</button>
        </div>

        ${renderLanguageAwareCafeFieldsHtml(offering, cafe)}

        <div class="fc-img-manager" style="margin-top:.85rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.45rem;">
            <strong class="small">🖼 Fotos til Fagcafe (${cafe.images.length}/4) — auto-komprimeres automatisk</strong>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <label class="btn btn-sm btn-primary" style="cursor:pointer;margin:0;">
                + Tilføj foto(s)
                <input type="file" id="cf-file-inp" accept="image/*" multiple style="display:none;" />
              </label>
              <button type="button" class="btn btn-sm btn-outline" id="cf-btn-add-url">+ Indsæt billed-URL</button>
            </div>
          </div>
          <div class="fc-thumbs-row">
            ${cafe.images
              .map(
                (im) => `
              <div class="fc-thumb-card">
                <div class="fc-thumb-img-wrap">
                  <img data-cf-img-id="${escapeHtml(im.id)}" alt="" style="object-position:center ${im.focus};" />
                  ${im.pendingUpload ? '<span class="fc-local-pill" title="Gemt lokalt — uploades når Firebase Storage slås til">Lokal</span>' : ''}
                </div>
                <div class="fc-thumb-tools">
                  <button type="button" class="fc-foc-btn ${im.focus === 'top' ? 'is-on' : ''}" data-imgid="${escapeHtml(im.id)}" data-foc="top">Top</button>
                  <button type="button" class="fc-foc-btn ${im.focus === 'center' ? 'is-on' : ''}" data-imgid="${escapeHtml(im.id)}" data-foc="center">Midt</button>
                  <button type="button" class="fc-foc-btn ${im.focus === 'bottom' ? 'is-on' : ''}" data-imgid="${escapeHtml(im.id)}" data-foc="bottom">Bund</button>
                  <button type="button" class="fc-del-img-btn" data-imgid="${escapeHtml(im.id)}" title="Fjern billede">×</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    </details>
  `;
}

/**
 * @param {{ container: HTMLElement, store: any, sem: any, offering: any, getFreshOffering: () => any, onRerenderDetail: (off?: any) => void }} ctx
 */
export function bindCourseFagcafeSectionEvents({
  container,
  store,
  sem,
  offering,
  getFreshOffering,
  onRerenderDetail
}) {
  const sec = container.querySelector('#course-fagcafe-details');
  if (!(sec instanceof HTMLElement)) return;

  const curOff = getFreshOffering();
  const curCafe = normalizeCafeConfig(curOff.cafe, curOff.group);
  for (const im of curCafe.images) {
    const imgEl = sec.querySelector(`img[data-cf-img-id="${CSS.escape(im.id)}"]`);
    if (imgEl instanceof HTMLImageElement) {
      resolveCafeImageDisplayUrl(im).then((url) => {
        if (url && document.body.contains(imgEl)) imgEl.src = url;
      });
    }
  }

  const saveTextPatch = async (silent = true) => {
    const latest = getFreshOffering();
    const base = normalizeCafeConfig(latest.cafe, latest.group);
    const nextPatch = { ...base, enabled: true };
    if (sec.querySelector('.fc-ed-pitch-da')) {
      nextPatch.pitchDa = readCafeMiniRteHtml(sec, '.fc-ed-pitch-da');
    }
    if (sec.querySelector('.fc-ed-pitch-en')) {
      nextPatch.pitchEn = readCafeMiniRteHtml(sec, '.fc-ed-pitch-en');
    }
    const titleEnEl = /** @type {HTMLInputElement | null} */ (sec.querySelector('.fc-inp-title-en'));
    if (titleEnEl) {
      nextPatch.titleEn = (titleEnEl.value || '').trim();
    }
    await store.autoSaveOffering(offering.id, { cafe: nextPatch }, 'Opdateret Fagcafe-pitch', silent);
  };

  bindCafeMiniRteEvents(sec, () => {
    saveTextPatch(true);
  });

  sec.querySelector('.fc-inp-title-en')?.addEventListener('change', () => saveTextPatch(true));

  sec.querySelector('#cf-btn-open-studio')?.addEventListener('click', () => {
    import('./fagcafe-view.js').then((m) =>
      m.openFagcafeModal(store, { initialPeriodId: offering.periodId })
    );
  });

  sec.querySelector('#cf-file-inp')?.addEventListener('change', async (e) => {
    const fileInp = /** @type {HTMLInputElement | null} */ (e.target);
    const files = Array.from(fileInp?.files || []);
    if (!files.length) return;
    await saveTextPatch(true);
    const latest = getFreshOffering();
    const nextCafe = normalizeCafeConfig(latest.cafe, latest.group);
    const room = Math.max(0, 4 - nextCafe.images.length);
    for (const f of files.slice(0, room)) {
      const item = await ingestCafeImage({ file: f, semId: sem.id, offeringId: offering.id });
      nextCafe.images.push(item);
    }
    await store.autoSaveOffering(offering.id, { cafe: nextCafe }, 'Tilføjede Fagcafe-billede', true);
    showToast('✓ Billede føjet til Fagcafe');
    onRerenderDetail();
  });

  sec.querySelector('#cf-btn-add-url')?.addEventListener('click', async () => {
    const url = prompt('Indsæt billed-URL (fx fra vih.dk):');
    if (!url || !url.trim()) return;
    await saveTextPatch(true);
    const latest = getFreshOffering();
    const nextCafe = normalizeCafeConfig(latest.cafe, latest.group);
    if (nextCafe.images.length >= 4) {
      showToast('Maks. 4 billeder pr. fag.');
      return;
    }
    nextCafe.images.push({
      id: `cimg-${Date.now()}`,
      url: url.trim(),
      focus: 'center',
      pendingUpload: false
    });
    await store.autoSaveOffering(offering.id, { cafe: nextCafe }, 'Tilføjede Fagcafe-billede', true);
    onRerenderDetail();
  });

  sec.querySelectorAll('.fc-foc-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await saveTextPatch(true);
      const imgId = /** @type {HTMLElement} */ (btn).dataset.imgid || '';
      const foc = /** @type {'top' | 'center' | 'bottom'} */ (
        /** @type {HTMLElement} */ (btn).dataset.foc || 'center'
      );
      const latest = getFreshOffering();
      const nextCafe = normalizeCafeConfig(latest.cafe, latest.group);
      nextCafe.images = nextCafe.images.map((im) => (im.id === imgId ? { ...im, focus: foc } : im));
      await store.autoSaveOffering(offering.id, { cafe: nextCafe }, 'Justerede billedfokus', true);
      onRerenderDetail();
    });
  });

  sec.querySelectorAll('.fc-del-img-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await saveTextPatch(true);
      const imgId = /** @type {HTMLElement} */ (btn).dataset.imgid || '';
      const latest = getFreshOffering();
      const nextCafe = normalizeCafeConfig(latest.cafe, latest.group);
      const target = nextCafe.images.find((im) => im.id === imgId);
      if (target?.localBlobId) await deleteLocalCafeBlob(target.localBlobId);
      nextCafe.images = nextCafe.images.filter((im) => im.id !== imgId);
      await store.autoSaveOffering(offering.id, { cafe: nextCafe }, 'Fjernede Fagcafe-billede', true);
      onRerenderDetail();
    });
  });
}
