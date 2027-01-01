/**
 * Kompakt hjemmeside-link bjælke lige under lovpligtige rammetekster (Værdigrundlag, Vejledning, Mentorindsats).
 */
import { sanitizePublicWebsiteUrl } from '../domain/website-compliance.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * @param {{
 *   urlKey: string,
 *   checkedAtKey: string,
 *   checkedByKey: string,
 *   label: string,
 *   url: string | undefined,
 *   checkedAt: string | undefined,
 *   checkedBy: string | undefined,
 *   editable: boolean
 * }} opts
 */
export function renderDocWebsiteLinkBarHtml({
  urlKey,
  checkedAtKey,
  checkedByKey,
  label,
  url,
  checkedAt,
  checkedBy,
  editable
}) {
  const safeUrl = sanitizePublicWebsiteUrl(url);
  const whenStr = checkedAt
    ? new Date(checkedAt).toLocaleDateString('da-DK', { day: '2-digit', month: '2-digit', year: '2-digit' })
    : '';
  const whoStr = String(checkedBy || '').trim();

  return `
    <div class="doc-web-link-bar" data-url-key="${escapeHtml(urlKey)}" data-at-key="${escapeHtml(checkedAtKey)}" data-by-key="${escapeHtml(checkedByKey)}" style="margin-top:.75rem;padding-top:.65rem;border-top:1px dashed var(--border);display:flex;align-items:flex-end;gap:.5rem;flex-wrap:wrap;">
      ${
        editable
          ? `
        <label style="flex:1;min-width:240px;margin:0;">
          <span class="small muted" style="font-weight:700;">🌐 ${escapeHtml(label)} (lovpligtigt på hjemmesiden)</span>
          <input type="url" class="doc-web-url-inp" value="${escapeHtml(safeUrl)}" placeholder="https://vih.dk/..." style="font-size:.84rem;" />
        </label>
      `
          : `<span class="small muted" style="font-weight:700;margin-right:auto;">🌐 ${escapeHtml(label)}</span>`
      }
      ${
        safeUrl
          ? `
        <a class="btn btn-sm btn-outline" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="margin-bottom:1px;">🌐 Åbn på vih.dk ↗</a>
        ${
          checkedAt
            ? `<span class="badge badge-ok" style="margin-bottom:4px;">✓ Tjekket${whoStr || whenStr ? ` (${escapeHtml([whoStr, whenStr].filter(Boolean).join(' · '))})` : ''}</span>`
            : ''
        }
        ${
          editable
            ? `<button type="button" class="btn btn-sm ${checkedAt ? 'btn-outline' : 'btn-primary'} btn-doc-web-confirm" style="margin-bottom:1px;">${checkedAt ? '↺ Bekræft igen' : '✓ Bekræft opdateret'}</button>`
            : ''
        }
      `
          : '<span class="badge badge-warn" style="margin-bottom:4px;">Mangler link til vih.dk</span>'
      }
    </div>
  `;
}

/**
 * Binder gem af URL + bekræftelsesknap for alle `.doc-web-link-bar` i containeren.
 * @param {HTMLElement} container
 * @param {{ currentUser?: { id?: string, name?: string, initials?: string } | null, saveSchoolDocs: (patch: Record<string, any>) => Promise<any> }} store
 * @param {() => void} onAfterChange
 */
export function bindDocWebsiteLinkBars(container, store, onAfterChange) {
  container.querySelectorAll('.doc-web-link-bar').forEach((bar) => {
    if (!(bar instanceof HTMLElement)) return;
    const urlKey = bar.dataset.urlKey || '';
    const atKey = bar.dataset.atKey || '';
    const byKey = bar.dataset.byKey || '';
    if (!urlKey) return;

    bar.querySelector('.doc-web-url-inp')?.addEventListener('change', async (e) => {
      const clean = sanitizePublicWebsiteUrl(/** @type {HTMLInputElement} */ (e.target).value);
      /** @type {Record<string, any>} */
      const patch = { [urlKey]: clean };
      if (!clean && atKey) {
        patch[atKey] = '';
        if (byKey) patch[byKey] = '';
      }
      await store.saveSchoolDocs(patch);
      showToast(clean ? '🌐 Hjemmeside-link gemt' : 'Hjemmeside-link fjernet');
      onAfterChange();
    });

    bar.querySelector('.btn-doc-web-confirm')?.addEventListener('click', async () => {
      const u = store.currentUser;
      const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
      /** @type {Record<string, any>} */
      const patch = {};
      if (atKey) patch[atKey] = new Date().toISOString();
      if (byKey) patch[byKey] = inits;
      await store.saveSchoolDocs(patch);
      showToast('✓ Bekræftet opdateret på vih.dk');
      onAfterChange();
    });
  });
}
