/**
 * Fagcafe-modul: Periode-styring, auto-udfoldede ufuldstændige fag, sprog fra Indholdsplanen,
 * mini-RTE formatering, logo på forside/bagside-slide og mobilvenligt offentligt Elev-katalog.
 */

import {
  deleteLocalCafeBlob,
  ingestCafeImage,
  resolveCafeImageDisplayUrl,
  syncPendingCafeUploads
} from '../data/cafe-media-service.js';
import {
  countPendingCafeUploads,
  evaluateCafeCompleteness,
  extractCleanFallbackPitch,
  formatCafePitchRichHtml,
  getFagcafeOfferingsForPeriods,
  hasCafeTextContent,
  normalizeCafeConfig,
  normalizeFagcafeShareConfig,
  resolveCafeSlideLayout,
  resolveOfferingLanguageMode,
  truncateCafePitch
} from '../domain/fagcafe-engine.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { renderQrCodeSvg } from '../domain/qr-code.js';
import { buildStudentShareUrl } from '../domain/student-share.js';
import { buildTeacherLookup } from '../domain/ubak-engine.js';
import {
  bindCafeMiniRteEvents,
  readCafeMiniRteHtml,
  renderLanguageAwareCafeFieldsHtml
} from './fagcafe-rte.js';
import { sanitizeRichHtml, sanitizeSvgMarkup } from './sanitizer.js';
import { escapeHtml, showToast } from './utils.js';

const CAFE_GROUPS = [
  { key: 'idraet_b1', label: '⛳ Idræt 1' },
  { key: 'idraet_b2', label: '⛳ Idræt 2' },
  { key: 'kompetence', label: '🎓 Kompetence' },
  { key: 'inspiration', label: '💡 Inspiration' }
];

const cafeState = {
  /** @type {'studio' | 'present' | 'student'} */
  mode: 'studio',
  /** @type {string[]} */
  activePeriodIds: [],
  /** @type {string[]} */
  enabledGroups: ['idraet_b1', 'idraet_b2', 'kompetence', 'inspiration'],
  slideIdx: 0,
  studentLang: 'da',
  /** @type {Map<string, boolean>} */
  manualOpenMap: new Map(),
  initializedForSemId: ''
};

/**
 * @param {string[]} emails
 * @param {any} teacherLookup
 * @returns {string[]}
 */
function getTeacherInitialsList(emails, teacherLookup) {
  if (!Array.isArray(emails) || emails.length === 0) return [];
  const inits = [];
  for (const raw of emails) {
    const t = teacherLookup.resolve(String(raw || '').trim());
    if (t?.initials) inits.push(String(t.initials));
  }
  return [...new Set(inits)];
}

/**
 * @param {string[]} inits
 * @param {'sm' | 'lg'} [size='sm']
 */
function renderInitialPillsHtml(inits, size = 'sm') {
  if (!inits.length) return '';
  const cls = size === 'lg' ? 'fc-init-pill is-lg' : 'fc-init-pill';
  return `<span class="fc-init-pills">${inits.map((i) => `<span class="${cls}">${escapeHtml(i)}</span>`).join('')}</span>`;
}

/**
 * @param {HTMLElement} root
 * @param {Map<string, import('../domain/fagcafe-engine.js').CafeImageItem>} imgMap
 */
async function hydrateCafeImages(root, imgMap) {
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
function renderSchoolSlideLogoHtml(settings) {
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
 * @param {any} store
 * @param {{ initialPeriodId?: string }} [opts]
 */
const FAGCAFE_GROUP_TOGGLES = [
  { key: 'inspiration', label: 'Inspirationsfag' },
  { key: 'kompetence', label: 'Kompetencefag' },
  { key: 'idraet_b1', label: 'Idræt 1' },
  { key: 'idraet_b2', label: 'Idræt 2' },
  { key: 'dgl', label: 'DGL' },
  { key: 'faelles', label: 'Fællesfag' }
];

export function openFagcafeModal(store, opts = {}) {
  const sem = store.getSemester();
  if (!sem) return;

  const shareCfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
  if (shareCfg.enabled && shareCfg.shareId) {
    store._syncPublicShareForFagcafe?.(sem);
  }
  if (cafeState.initializedForSemId !== sem.id) {
    cafeState.initializedForSemId = sem.id;
    cafeState.manualOpenMap.clear();
    cafeState.activePeriodIds = shareCfg.activePeriodIds.length
      ? [...shareCfg.activePeriodIds]
      : (sem.periods || [])
          .filter((p) => p.id !== 'HELE')
          .slice(0, 1)
          .map((p) => p.id);
    cafeState.enabledGroups = [...shareCfg.enabledGroups];
  }
  if (
    opts.initialPeriodId &&
    opts.initialPeriodId !== 'HELE' &&
    !cafeState.activePeriodIds.includes(opts.initialPeriodId)
  ) {
    cafeState.activePeriodIds = [opts.initialPeriodId];
  }

  let overlay = document.getElementById('fagcafe-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'fagcafe-overlay';
    overlay.className = 'fagcafe-overlay';
    document.body.appendChild(overlay);
  }

  const exitNativeFullscreenIfActive = () => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const onFullscreenChange = () => {
    if (typeof document !== 'undefined' && !document.fullscreenElement && cafeState.mode === 'present') {
      cafeState.mode = 'studio';
      render();
    }
  };
  document.addEventListener('fullscreenchange', onFullscreenChange);

  const closeOverlay = () => {
    exitNativeFullscreenIfActive();
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    window.removeEventListener('keydown', onKeyNav);
    overlay?.remove();
  };

  /** @param {KeyboardEvent} e */
  const onKeyNav = (e) => {
    if (cafeState.mode !== 'present') {
      if (e.key === 'Escape') closeOverlay();
      return;
    }
    const count = getFagcafeOfferingsForPeriods(
      sem,
      cafeState.activePeriodIds,
      cafeState.enabledGroups
    ).length;
    const totalSlides = count > 0 ? count + 2 : 1;
    if (e.key === 'Escape') {
      exitNativeFullscreenIfActive();
      cafeState.mode = 'studio';
      render();
    } else if (e.key === 'Home' || e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      cafeState.slideIdx = 0;
      render();
    } else if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      cafeState.slideIdx = Math.min(totalSlides - 1, cafeState.slideIdx + 1);
      render();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      cafeState.slideIdx = Math.max(0, cafeState.slideIdx - 1);
      render();
    }
  };
  window.addEventListener('keydown', onKeyNav);

  const saveOfferingCafe = async (offeringId, nextCafe, silent = true) => {
    await store.autoSaveOffering(offeringId, { cafe: nextCafe }, 'Opdateret Fagcafe', silent);
  };

  const persistActiveFilterToShareIfEnabled = async () => {
    const latestCfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    if (latestCfg.enabled || latestCfg.shareId) {
      await store.saveSemesterFagcafeShareConfig({
        activePeriodIds: cafeState.activePeriodIds,
        enabledGroups: cafeState.enabledGroups
      });
    }
  };

  const getPublicShareUrl = () => {
    const cfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    if (!cfg.enabled || !cfg.shareId) return '';
    const base = typeof window !== 'undefined' ? window.location.href : 'https://vih.dk/';
    return buildStudentShareUrl(base, cfg.shareId);
  };

  const isOfferingCardExpanded = (off) => {
    if (cafeState.manualOpenMap.has(off.id)) {
      return Boolean(cafeState.manualOpenMap.get(off.id));
    }
    return evaluateCafeCompleteness(off).isIncomplete;
  };

  const renderOverviewBookendSlideHtml = (offerings, teacherLookup, settings, isOutro = false) => {
    const periodLabels = (sem.periods || [])
      .filter((p) => cafeState.activePeriodIds.includes(p.id))
      .map((p) => `${p.name} (Uge ${p.startWeek}–${p.endWeek})`)
      .join(' · ');
    const shareUrl = getPublicShareUrl();
    const qrSvg = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 196, margin: 2 }) : '';
    const colCount = offerings.length <= 6 ? 2 : offerings.length <= 12 ? 3 : 4;
    const logoHtml = renderSchoolSlideLogoHtml(settings);

    return `
      <div class="fc-slide fc-slide-overview ${shareUrl ? 'has-qr-aside' : ''}">
        <div class="fc-ov-main">
          <div class="fc-ov-brand-head">
            ${logoHtml}
            <div>
              <div class="fc-slide-kicker">${escapeHtml((settings?.schoolName || 'VEJLE IDRÆTSHØJSKOLE').toUpperCase())} · FAGCAFE${isOutro ? ' · OPSAMLING & FAGVALG' : ''}</div>
              <h1>${escapeHtml(isOutro ? `Klar til fagvalg — ${periodLabels || sem.title}` : periodLabels || sem.title)}</h1>
            </div>
          </div>
          <div class="fc-overview-grid" style="grid-template-columns: repeat(${colCount}, minmax(0, 1fr));">
            ${offerings
              .map((o, idx) => {
                const inits = getTeacherInitialsList(o.teachers, teacherLookup);
                const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#2563eb' };
                const lMode = resolveOfferingLanguageMode(o.language);
                const langTag = lMode === 'en' ? '🇬🇧 EN' : lMode === 'bilingual' ? '🇩🇰 / 🇬🇧' : '🇩🇰 DA';
                return `
                  <button type="button" class="fc-ov-item fc-jump-slide-btn" data-slide="${idx + 1}" style="border-left:4px solid ${escapeHtml(grp.color)};">
                    <div class="fc-ov-item-top">
                      <strong class="fc-ov-title">${escapeHtml(o.title)}</strong>
                      ${renderInitialPillsHtml(inits)}
                    </div>
                    <div class="fc-ov-meta">${escapeHtml(grp.label)} · ${langTag}</div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
        ${
          shareUrl
            ? `
          <aside class="fc-ov-qr-panel">
            <div class="fc-qr-card">
              <div class="fc-qr-kicker">📱 ELEV-KATALOG</div>
              <div class="fc-qr-svg-wrap">${qrSvg}</div>
              <strong>Læs om fagene på mobilen</strong>
              <span class="small muted">Scan QR-koden for at åbne fagkataloget</span>
            </div>
          </aside>
        `
            : ''
        }
      </div>
    `;
  };

  const render = () => {
    if (!overlay) return;
    const settings = store.getSettings();
    const teacherLookup = buildTeacherLookup(store.state.teachers);
    const offerings = getFagcafeOfferingsForPeriods(sem, cafeState.activePeriodIds, cafeState.enabledGroups);
    const pendingUploads = countPendingCafeUploads(sem);
    const liveShareCfg = normalizeFagcafeShareConfig(sem.fagcafeShare, sem);
    const shareUrl = getPublicShareUrl();
    const periodHeadline =
      (sem.periods || [])
        .filter((p) => cafeState.activePeriodIds.includes(p.id))
        .map((p) => `${p.name} (Uge ${p.startWeek}–${p.endWeek})`)
        .join(' · ') || sem.title;

    /** @type {Map<string, import('../domain/fagcafe-engine.js').CafeImageItem>} */
    const imgMap = new Map();
    for (const o of offerings) {
      const c = normalizeCafeConfig(o.cafe, o.group);
      for (const im of c.images) imgMap.set(im.id, im);
    }

    // 1) STORSKÆRMS-PRÆSENTATION
    if (cafeState.mode === 'present') {
      const totalSlides = offerings.length > 0 ? offerings.length + 2 : 1;
      if (cafeState.slideIdx >= totalSlides) cafeState.slideIdx = Math.max(0, totalSlides - 1);

      let slideHtml = '';
      const isIntro = cafeState.slideIdx === 0;
      const isOutro = offerings.length > 0 && cafeState.slideIdx === totalSlides - 1;

      if (isIntro || isOutro) {
        slideHtml = renderOverviewBookendSlideHtml(offerings, teacherLookup, settings, isOutro);
      } else {
        const off = offerings[cafeState.slideIdx - 1];
        const cafe = normalizeCafeConfig(off.cafe, off.group);
        const layout = resolveCafeSlideLayout(cafe, off.language);
        const inits = getTeacherInitialsList(off.teachers, teacherLookup);
        const grp = FAGGRUPPER[off.group] || { label: off.group, color: '#2563eb' };
        const fallbackPlain = truncateCafePitch(
          extractCleanFallbackPitch(off.description || off.purpose || ''),
          cafe.images.length > 0 ? 440 : 620
        );
        const daHtml = hasCafeTextContent(cafe.pitchDa)
          ? sanitizeRichHtml(formatCafePitchRichHtml(cafe.pitchDa))
          : sanitizeRichHtml(formatCafePitchRichHtml(fallbackPlain));
        const enHtml = hasCafeTextContent(cafe.pitchEn)
          ? sanitizeRichHtml(formatCafePitchRichHtml(cafe.pitchEn))
          : layout === 'english_only'
            ? sanitizeRichHtml(formatCafePitchRichHtml(fallbackPlain))
            : '';
        const hasPhotos = cafe.images.length > 0;

        const imgsHtml = cafe.images
          .map(
            (im) => `
            <div class="fc-photo-frame">
              <img data-cafe-img-id="${escapeHtml(im.id)}" alt="${escapeHtml(off.title)}" style="object-position: center ${im.focus};" />
            </div>
          `
          )
          .join('');

        if (layout === 'bilingual') {
          slideHtml = `
            <div class="fc-slide fc-slide-bilingual">
              <div class="fc-slide-main">
                <div>
                  <div class="fc-slide-kicker" style="color:${grp.color};">${escapeHtml(grp.label)} · ${escapeHtml(off.periodId)} · 🇩🇰 / 🇬🇧</div>
                  <div class="fc-slide-title-row">
                    <h1>${escapeHtml(off.title)}</h1>
                    ${renderInitialPillsHtml(inits, 'lg')}
                  </div>
                  <div class="fc-pitch-da fc-rich-prose">${daHtml || '<p class="muted"><em>Beskrivelse kommer snart.</em></p>'}</div>
                </div>
                ${hasPhotos ? `<div class="fc-photo-strip fc-strip-${cafe.images.length}">${imgsHtml}</div>` : ''}
              </div>
              <aside class="fc-slide-en-side">
                <div class="fc-en-flag">🇬🇧 ENGLISH</div>
                <h2>${escapeHtml(cafe.titleEn || off.title)}</h2>
                <div class="fc-pitch-en fc-rich-prose">${enHtml}</div>
              </aside>
            </div>
          `;
        } else {
          const isEnOnly = layout === 'english_only';
          const primaryTitle = isEnOnly && cafe.titleEn ? cafe.titleEn : off.title;
          const primaryHtml = isEnOnly ? enHtml : daHtml;
          const flagLbl = isEnOnly ? '🇬🇧 ENGLISH' : '🇩🇰';

          if (hasPhotos) {
            slideHtml = `
              <div class="fc-slide fc-slide-danish">
                <div class="fc-slide-main">
                  <div class="fc-slide-kicker" style="color:${grp.color};">${escapeHtml(grp.label)} · ${escapeHtml(off.periodId)} · ${flagLbl}</div>
                  <div class="fc-slide-title-row">
                    <h1>${escapeHtml(primaryTitle)}</h1>
                    ${renderInitialPillsHtml(inits, 'lg')}
                  </div>
                  <div class="fc-pitch-da fc-rich-prose">${primaryHtml || '<p class="muted"><em>Beskrivelse kommer snart.</em></p>'}</div>
                </div>
                <div class="fc-slide-gallery fc-gal-${cafe.images.length}">
                  ${imgsHtml}
                </div>
              </div>
            `;
          } else {
            slideHtml = `
              <div class="fc-slide fc-slide-danish-textonly">
                <div class="fc-slide-main" style="border-left:6px solid ${escapeHtml(grp.color)};padding-left:2.2rem;">
                  <div class="fc-slide-kicker" style="color:${grp.color};">${escapeHtml(grp.label)} · ${escapeHtml(off.periodId)} · ${flagLbl}</div>
                  <div class="fc-slide-title-row">
                    <h1>${escapeHtml(primaryTitle)}</h1>
                    ${renderInitialPillsHtml(inits, 'lg')}
                  </div>
                  <div class="fc-pitch-da fc-rich-prose">${primaryHtml || '<p class="muted"><em>Beskrivelse kommer snart.</em></p>'}</div>
                </div>
              </div>
            `;
          }
        }
      }

      overlay.innerHTML = `
        <div class="fc-present-shell">
          <div class="fc-present-stage">${slideHtml}</div>
          <div class="fc-present-controls">
            <div style="display:flex;gap:.45rem;align-items:center;">
              <button type="button" class="btn btn-sm btn-outline" id="fc-btn-prev" ${cafeState.slideIdx === 0 ? 'disabled' : ''}>← Forrige</button>
              <button type="button" class="btn btn-sm ${isIntro ? 'btn-primary' : 'btn-outline'}" id="fc-btn-home" title="Tilbage til oversigten (H)">⊞ Oversigt</button>
              ${
                offerings.length > 0
                  ? `<button type="button" class="btn btn-sm ${isOutro ? 'btn-primary' : 'btn-outline'}" id="fc-btn-outro" title="Hop til afsluttende QR-oversigt">📱 Afslutning &amp; QR</button>`
                  : ''
              }
            </div>
            <span class="small muted">Slide <strong>${cafeState.slideIdx + 1}</strong> / ${totalSlides}</span>
            <div style="display:flex;gap:.45rem;">
              <button type="button" class="btn btn-sm btn-primary" id="fc-btn-next" ${cafeState.slideIdx >= totalSlides - 1 ? 'disabled' : ''}>Næste →</button>
              <button type="button" class="btn btn-sm btn-outline" id="fc-btn-exit-present" title="Afslut storskærm (Esc)">✕</button>
            </div>
          </div>
        </div>
      `;

      overlay.querySelectorAll('.fc-jump-slide-btn').forEach((b) => {
        b.addEventListener('click', () => {
          cafeState.slideIdx = Number(/** @type {HTMLElement} */ (b).dataset.slide || 0);
          render();
        });
      });
      overlay.querySelector('#fc-btn-home')?.addEventListener('click', () => {
        cafeState.slideIdx = 0;
        render();
      });
      overlay.querySelector('#fc-btn-outro')?.addEventListener('click', () => {
        cafeState.slideIdx = totalSlides - 1;
        render();
      });
      overlay.querySelector('#fc-btn-prev')?.addEventListener('click', () => {
        cafeState.slideIdx = Math.max(0, cafeState.slideIdx - 1);
        render();
      });
      overlay.querySelector('#fc-btn-next')?.addEventListener('click', () => {
        cafeState.slideIdx = Math.min(totalSlides - 1, cafeState.slideIdx + 1);
        render();
      });
      overlay.querySelector('#fc-btn-exit-present')?.addEventListener('click', () => {
        exitNativeFullscreenIfActive();
        cafeState.mode = 'studio';
        render();
      });
      hydrateCafeImages(overlay, imgMap);
      return;
    }

    // 2) STUDIO & DELBART ELEV-KATALOG
    const incompleteCount = offerings.filter((o) => evaluateCafeCompleteness(o).isIncomplete).length;
    const hasAnyEnglishInPreview = offerings.some((o) => {
      const lm = resolveOfferingLanguageMode(o.language);
      const c = normalizeCafeConfig(o.cafe, o.group);
      return lm === 'en' || lm === 'bilingual' || hasCafeTextContent(c.pitchEn);
    });

    overlay.innerHTML = `
      <div class="fc-studio-shell">
        <div class="fc-studio-header">
          <div>
            <h2 style="margin:0;">☕ Fagcafe — ${escapeHtml(periodHeadline)}</h2>
            <p class="small muted" style="margin:.15rem 0 0;">
              ${escapeHtml(sem.title)}
            </p>
          </div>
          <div style="display:flex;gap:.45rem;flex-wrap:wrap;align-items:center;">
            ${
              pendingUploads > 0
                ? `<button type="button" class="btn btn-sm btn-outline" id="fc-btn-sync-storage" title="Billeder gemmes lokalt indtil Firebase Storage slås til">☁️ ${pendingUploads} lokale billeder</button>`
                : ''
            }
            <button type="button" class="btn btn-sm ${cafeState.mode === 'studio' ? 'btn-primary' : 'btn-outline'}" id="fc-tab-studio">✏️ Redigér fag (${offerings.length}${incompleteCount ? ` · ${incompleteCount} mangler` : ''})</button>
            <button type="button" class="btn btn-sm ${cafeState.mode === 'student' ? 'btn-primary' : 'btn-outline'}" id="fc-tab-student">🔗 Del ${liveShareCfg.enabled ? '🟢' : ''}</button>
            <button type="button" class="btn btn-sm btn-primary" id="fc-btn-start-present" ${offerings.length === 0 ? 'disabled' : ''}>📺 Start storskærm</button>
            <button type="button" class="btn btn-sm btn-outline fc-icon-close-btn" id="fc-btn-close" title="Luk Fagcafe (Esc)" aria-label="Luk">✕</button>
          </div>
        </div>

        <div class="fc-filter-strip">
          <div class="fc-filter-block">
            <span class="small muted" style="font-weight:700;">Åbne perioder:</span>
            ${(sem.periods || [])
              .filter((p) => p.id !== 'HELE')
              .map(
                (p) => `
              <label class="chip fc-chk-chip">
                <input type="checkbox" class="fc-period-chk" value="${escapeHtml(p.id)}" ${cafeState.activePeriodIds.includes(p.id) ? 'checked' : ''} />
                <span>${escapeHtml(p.id)} (U${p.startWeek}–U${p.endWeek})</span>
              </label>
            `
              )
              .join('')}
          </div>
          <div class="fc-filter-block">
            <span class="small muted" style="font-weight:700;">Faggrupper:</span>
            ${CAFE_GROUPS.map(
              (g) => `
              <label class="chip fc-chk-chip">
                <input type="checkbox" class="fc-grp-chk" value="${g.key}" ${cafeState.enabledGroups.includes(g.key) ? 'checked' : ''} />
                <span>${g.label}</span>
              </label>
            `
            ).join('')}
          </div>
        </div>

        <div class="fc-studio-body">
          ${
            cafeState.mode === 'student'
              ? `
            <div class="fc-portal-shell">
              <div class="card fc-share-banner" style="margin-bottom:1rem;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;">
                  <div style="flex:1;min-width:260px;">
                    <label class="checkbox-line" style="font-size:.95rem;">
                      <input type="checkbox" id="fc-chk-enable-share" ${liveShareCfg.enabled ? 'checked' : ''} />
                      <span><strong>Aktivér offentligt Elev-katalog (link &amp; QR-kode uden login)</strong></span>
                    </label>
                    <p class="small muted" style="margin:.25rem 0 0;">
                      ${
                        liveShareCfg.enabled && shareUrl
                          ? 'QR-koden vises automatisk på både forside- og afslutningsslidet i storskærmsvisningen.'
                          : 'Slå til for at oprette ét fast link og en QR-kode til eleverne.'
                      }
                    </p>
                    ${
                      shareUrl
                        ? `
                      <div style="display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;margin-top:.65rem;">
                        <input type="text" readonly value="${escapeHtml(shareUrl)}" style="flex:1;min-width:220px;font-size:.82rem;background:var(--color-surface-50);" onclick="this.select()" />
                        <button type="button" class="btn btn-sm btn-primary" id="fc-btn-copy-link">📋 Kopiér elev-link</button>
                        <a class="btn btn-sm btn-outline" href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener">↗ Åbn elev-siden i ny fane</a>
                      </div>
                    `
                        : ''
                    }
                  </div>
                  ${
                    shareUrl
                      ? `<div class="fc-mini-qr-box" title="QR-kode til elev-kataloget">${renderQrCodeSvg(shareUrl, { sizePx: 112, margin: 2 })}</div>`
                      : ''
                  }
                </div>
              </div>

              <header class="card fc-portal-header">
                <div class="fc-portal-head-top">
                  <div>
                    <div class="small muted" style="font-weight:800;letter-spacing:.06em;text-transform:uppercase;">
                      ${escapeHtml(settings?.schoolName || 'Vejle Idrætshøjskole')} · ${escapeHtml(sem.title)} · <strong>${offerings.length}</strong> fag
                    </div>
                    <h1 class="fc-portal-h1">${escapeHtml(periodHeadline)}</h1>
                  </div>
                  ${
                    hasAnyEnglishInPreview
                      ? `
                    <div style="display:flex;gap:.35rem;">
                      <button type="button" class="btn btn-sm ${cafeState.studentLang === 'da' ? 'btn-primary' : 'btn-outline'} fc-lang-btn" data-lang="da">🇩🇰 Dansk</button>
                      <button type="button" class="btn btn-sm ${cafeState.studentLang === 'en' ? 'btn-primary' : 'btn-outline'} fc-lang-btn" data-lang="en">🇬🇧 English</button>
                    </div>
                  `
                      : ''
                  }
                </div>
              </header>

              <div class="fc-student-grid">
                ${offerings
                  .map((o) => {
                    const cafe = normalizeCafeConfig(o.cafe, o.group);
                    const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#2563eb' };
                    const inits = getTeacherInitialsList(o.teachers, teacherLookup);
                    const lMode = resolveOfferingLanguageMode(o.language);
                    const hasEn = hasCafeTextContent(cafe.pitchEn);
                    const isDanishOnly = lMode === 'da' && !hasEn;
                    const isEnglishOnly = lMode === 'en';
                    const fallbackTxt = truncateCafePitch(
                      extractCleanFallbackPitch(o.description || o.purpose || ''),
                      360
                    );
                    const daHtml = hasCafeTextContent(cafe.pitchDa)
                      ? formatCafePitchRichHtml(cafe.pitchDa)
                      : formatCafePitchRichHtml(fallbackTxt);
                    const enHtml = hasEn
                      ? formatCafePitchRichHtml(cafe.pitchEn)
                      : isEnglishOnly
                        ? formatCafePitchRichHtml(fallbackTxt)
                        : '';
                    const useEn =
                      cafeState.studentLang === 'en'
                        ? Boolean(enHtml)
                        : isEnglishOnly && !hasCafeTextContent(cafe.pitchDa);
                    const bodyHtml = useEn ? enHtml : daHtml;
                    const hero = cafe.images[0];
                    const langPill = isEnglishOnly
                      ? '<span class="badge badge-info">🇬🇧 English</span>'
                      : isDanishOnly
                        ? cafeState.studentLang === 'en'
                          ? '<span class="badge badge-warn">🇩🇰 Taught in Danish</span>'
                          : '<span class="badge badge-neutral">🇩🇰 Dansk</span>'
                        : '<span class="badge badge-neutral">🇩🇰 / 🇬🇧</span>';
                    return `
                      <article class="fc-student-card" style="border-top:3px solid ${escapeHtml(grp.color)};">
                        ${
                          hero
                            ? `<div class="fc-sc-hero"><img data-cafe-img-id="${escapeHtml(hero.id)}" alt="${escapeHtml(o.title)}" style="object-position:center ${hero.focus};" />${langPill ? `<div class="fc-sc-lang-overlay">${langPill}</div>` : ''}</div>`
                            : `<div class="fc-sc-hero fc-sc-hero-empty" style="background:${escapeHtml(grp.color)}16;color:${escapeHtml(grp.color)};">${escapeHtml(grp.label)}${langPill ? `<div class="fc-sc-lang-overlay">${langPill}</div>` : ''}</div>`
                        }
                        <div class="fc-sc-body">
                          <div class="fc-sc-meta-row">
                            <span class="fc-grp-tag" style="color:${escapeHtml(grp.color)};">${escapeHtml(grp.label)} · ${escapeHtml(o.periodId)}</span>
                            ${renderInitialPillsHtml(inits)}
                          </div>
                          <h3>${escapeHtml(useEn && cafe.titleEn ? cafe.titleEn : o.title)}</h3>
                          <div class="small fc-sc-prose">${sanitizeRichHtml(bodyHtml) || '<em class="muted">Beskrivelse kommer snart.</em>'}</div>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : offerings.length === 0
                ? '<div class="card muted" style="text-align:center;padding:2rem;">Vælg mindst én aktiv periode og faggruppe ovenfor.</div>'
                : `
            <div class="fc-edit-list">
              ${offerings
                .map((o) => {
                  const cafe = normalizeCafeConfig(o.cafe, o.group);
                  const comp = evaluateCafeCompleteness(o);
                  const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#2563eb' };
                  const inits = getTeacherInitialsList(o.teachers, teacherLookup);
                  const isExp = isOfferingCardExpanded(o);
                  const missingParts = [
                    comp.missingDa ? 'dansk pitch' : '',
                    comp.missingEn ? 'engelsk pitch' : '',
                    comp.missingImages ? 'fotos' : ''
                  ].filter(Boolean);
                  return `
                    <div class="card fc-edit-card ${isExp ? 'is-editing' : ''}" data-oid="${escapeHtml(o.id)}">
                      <div class="fc-edit-top">
                        <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
                          <strong>${escapeHtml(o.title)}</strong>
                          ${renderInitialPillsHtml(inits)}
                          <span class="badge badge-neutral">${escapeHtml(grp.label)} · ${escapeHtml(o.periodId)}</span>
                          <span class="badge badge-info">${escapeHtml(o.language || 'Dansk')}</span>
                          ${
                            comp.isIncomplete
                              ? `<span class="badge badge-warn">Mangler ${escapeHtml(missingParts.join(' + '))}</span>`
                              : `<span class="badge badge-ok">✓ Klar (${cafe.images.length}/4 fotos)</span>`
                          }
                        </div>
                        <button type="button" class="btn btn-sm btn-outline fc-btn-toggle-edit" data-oid="${escapeHtml(o.id)}">
                          ${isExp ? 'Fold sammen' : '✏️ Redigér'}
                        </button>
                      </div>
                      ${
                        isExp
                          ? `
                        <div class="fc-edit-drawer">
                          ${renderLanguageAwareCafeFieldsHtml(o, cafe)}

                          <div class="fc-img-manager" style="margin-top:.8rem;">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.45rem;">
                              <strong class="small">🖼 Billeder (${cafe.images.length}/4) — auto-komprimeres</strong>
                              <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
                                <label class="btn btn-sm btn-primary" style="cursor:pointer;margin:0;">
                                  + Tilføj foto(s)
                                  <input type="file" class="fc-file-inp" accept="image/*" multiple style="display:none;" />
                                </label>
                                <button type="button" class="btn btn-sm btn-outline fc-btn-add-url">+ Indsæt billed-URL</button>
                              </div>
                            </div>
                            <div class="fc-thumbs-row">
                              ${cafe.images
                                .map(
                                  (im) => `
                                <div class="fc-thumb-card">
                                  <div class="fc-thumb-img-wrap">
                                    <img data-cafe-img-id="${escapeHtml(im.id)}" alt="" style="object-position:center ${im.focus};" />
                                    ${im.pendingUpload ? '<span class="fc-local-pill">Lokal</span>' : ''}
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
                      `
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          }
        </div>
      </div>
    `;

    // Saml også thumbnails fra åbne redigeringskort til billed-hydrering
    for (const o of offerings) {
      const c = normalizeCafeConfig(o.cafe, o.group);
      for (const im of c.images) imgMap.set(im.id, im);
    }
    hydrateCafeImages(overlay, imgMap);

    overlay.querySelector('#fc-btn-close')?.addEventListener('click', closeOverlay);
    overlay.querySelector('#fc-tab-studio')?.addEventListener('click', () => {
      cafeState.mode = 'studio';
      render();
    });

    const persistEnabledGroups = async (nextGroups) => {
      const unique = FAGCAFE_GROUP_TOGGLES.map((g) => g.key).filter((k) => nextGroups.includes(k));
      cafeState.enabledGroups = unique;
      const prevShare = sem.fagcafeShare && typeof sem.fagcafeShare === 'object' ? sem.fagcafeShare : {};
      sem.fagcafeShare = { ...prevShare, enabledGroups: unique };
      if (typeof store.saveSemesterFagcafeShare === 'function') {
        await store.saveSemesterFagcafeShare(sem.id, sem.fagcafeShare);
      } else if (typeof store.updateSemesterMeta === 'function') {
        await store.updateSemesterMeta({ fagcafeShare: sem.fagcafeShare }, false);
      } else {
        store._persistLocal?.({ kind: 'semester', entityId: sem.id });
        store._markSaved?.();
      }
      if (normalizeFagcafeShareConfig(sem.fagcafeShare, sem).enabled) {
        store._syncPublicShareForFagcafe?.(sem);
      }
      render();
    };

    overlay.querySelectorAll('.fc-toggle-group').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const grp = /** @type {HTMLElement} */ (btn).dataset.grp || '';
        if (!grp) return;
        const current = Array.isArray(cafeState.enabledGroups)
          ? cafeState.enabledGroups
          : normalizeFagcafeShareConfig(sem.fagcafeShare, sem).enabledGroups;
        const next = current.includes(grp) ? current.filter((x) => x !== grp) : [...current, grp];
        await persistEnabledGroups(next);
      });
    });

    overlay.querySelector('#fc-tab-student')?.addEventListener('click', () => {
      cafeState.mode = 'student';
      if (normalizeFagcafeShareConfig(sem.fagcafeShare, sem).enabled) {
        store._syncPublicShareForFagcafe?.(sem);
      }
      render();
    });
    overlay.querySelector('#fc-btn-start-present')?.addEventListener('click', () => {
      cafeState.slideIdx = 0;
      cafeState.mode = 'present';
      render();
      overlay?.requestFullscreen?.().catch(() => {});
    });

    overlay.querySelector('#fc-chk-enable-share')?.addEventListener('change', async (e) => {
      const enabled = /** @type {HTMLInputElement} */ (e.target).checked;
      await store.saveSemesterFagcafeShareConfig({
        enabled,
        activePeriodIds: cafeState.activePeriodIds,
        enabledGroups: cafeState.enabledGroups
      });
      showToast(enabled ? '📱 Elev-katalog og QR-kode er nu aktiv!' : 'Elev-link slået fra');
      render();
    });

    overlay.querySelector('#fc-btn-copy-link')?.addEventListener('click', async () => {
      const url = getPublicShareUrl();
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        showToast('📋 Elev-link kopieret til udklipsholderen');
      } catch {
        showToast('Markér og kopiér linket fra feltet');
      }
    });

    overlay.querySelector('#fc-btn-sync-storage')?.addEventListener('click', async () => {
      const res = await syncPendingCafeUploads(store);
      showToast(
        res.uploaded > 0
          ? `☁️ Uploadede ${res.uploaded} billeder til Firebase Storage!`
          : 'Firebase Storage er ikke slået til endnu — billederne ligger trygt lokalt.'
      );
      render();
    });

    overlay.querySelectorAll('.fc-period-chk').forEach((el) => {
      el.addEventListener('change', async () => {
        cafeState.activePeriodIds = [...overlay.querySelectorAll('.fc-period-chk:checked')].map(
          (x) => /** @type {HTMLInputElement} */ (x).value
        );
        await persistActiveFilterToShareIfEnabled();
        render();
      });
    });

    overlay.querySelectorAll('.fc-grp-chk').forEach((el) => {
      el.addEventListener('change', async () => {
        cafeState.enabledGroups = [...overlay.querySelectorAll('.fc-grp-chk:checked')].map(
          (x) => /** @type {HTMLInputElement} */ (x).value
        );
        await persistActiveFilterToShareIfEnabled();
        render();
      });
    });

    overlay.querySelectorAll('.fc-lang-btn').forEach((el) => {
      el.addEventListener('click', () => {
        cafeState.studentLang = /** @type {HTMLElement} */ (el).dataset.lang === 'en' ? 'en' : 'da';
        render();
      });
    });

    overlay.querySelectorAll('.fc-btn-toggle-edit').forEach((el) => {
      el.addEventListener('click', () => {
        const oid = /** @type {HTMLElement} */ (el).dataset.oid || '';
        const off = (sem.offerings || []).find((x) => x.id === oid);
        if (!off) return;
        cafeState.manualOpenMap.set(oid, !isOfferingCardExpanded(off));
        render();
      });
    });

    // Bind alle åbne redigeringskort (flere kort kan stå åbne samtidigt!)
    overlay.querySelectorAll('.fc-edit-card.is-editing').forEach((cardEl) => {
      if (!(cardEl instanceof HTMLElement)) return;
      const oid = cardEl.dataset.oid || '';
      const getLatestOff = () => (sem.offerings || []).find((o) => o.id === oid);
      if (!getLatestOff()) return;

      const saveCardText = async () => {
        const curOff = getLatestOff();
        if (!curOff) return;
        const cur = normalizeCafeConfig(curOff.cafe, curOff.group);
        const next = { ...cur };
        if (cardEl.querySelector('.fc-ed-pitch-da')) {
          next.pitchDa = readCafeMiniRteHtml(cardEl, '.fc-ed-pitch-da');
        }
        if (cardEl.querySelector('.fc-ed-pitch-en')) {
          next.pitchEn = readCafeMiniRteHtml(cardEl, '.fc-ed-pitch-en');
        }
        const tEn = /** @type {HTMLInputElement | null} */ (cardEl.querySelector('.fc-inp-title-en'));
        if (tEn) {
          next.titleEn = (tEn.value || '').trim();
        }
        await saveOfferingCafe(oid, next, true);
      };

      bindCafeMiniRteEvents(cardEl, () => {
        saveCardText();
      });
      cardEl.querySelector('.fc-inp-title-en')?.addEventListener('change', () => saveCardText());

      cardEl.querySelector('.fc-file-inp')?.addEventListener('change', async (e) => {
        const fileInp = /** @type {HTMLInputElement | null} */ (e.target);
        const files = Array.from(fileInp?.files || []);
        if (files.length === 0) return;
        await saveCardText();
        const curOff = getLatestOff();
        if (!curOff) return;
        const cur = normalizeCafeConfig(curOff.cafe, curOff.group);
        const room = Math.max(0, 4 - cur.images.length);
        for (const f of files.slice(0, room)) {
          const item = await ingestCafeImage({ file: f, semId: sem.id, offeringId: oid });
          cur.images.push(item);
        }
        cafeState.manualOpenMap.set(oid, true);
        await saveOfferingCafe(oid, cur, false);
        render();
      });

      cardEl.querySelector('.fc-btn-add-url')?.addEventListener('click', async () => {
        const url = prompt('Indsæt billed-URL (fx fra vih.dk):');
        if (!url || !url.trim()) return;
        await saveCardText();
        const curOff = getLatestOff();
        if (!curOff) return;
        const cur = normalizeCafeConfig(curOff.cafe, curOff.group);
        if (cur.images.length >= 4) {
          showToast('Der kan maks. være 4 billeder pr. fag.');
          return;
        }
        cur.images.push({ id: `cimg-${Date.now()}`, url: url.trim(), focus: 'center', pendingUpload: false });
        cafeState.manualOpenMap.set(oid, true);
        await saveOfferingCafe(oid, cur, false);
        render();
      });

      cardEl.querySelectorAll('.fc-foc-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await saveCardText();
          const curOff = getLatestOff();
          if (!curOff) return;
          const imgId = /** @type {HTMLElement} */ (btn).dataset.imgid || '';
          const foc = /** @type {'top' | 'center' | 'bottom'} */ (
            /** @type {HTMLElement} */ (btn).dataset.foc || 'center'
          );
          const cur = normalizeCafeConfig(curOff.cafe, curOff.group);
          cur.images = cur.images.map((im) => (im.id === imgId ? { ...im, focus: foc } : im));
          cafeState.manualOpenMap.set(oid, true);
          await saveOfferingCafe(oid, cur, false);
          render();
        });
      });

      cardEl.querySelectorAll('.fc-del-img-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await saveCardText();
          const curOff = getLatestOff();
          if (!curOff) return;
          const imgId = /** @type {HTMLElement} */ (btn).dataset.imgid || '';
          const cur = normalizeCafeConfig(curOff.cafe, curOff.group);
          const target = cur.images.find((im) => im.id === imgId);
          if (target?.localBlobId) await deleteLocalCafeBlob(target.localBlobId);
          cur.images = cur.images.filter((im) => im.id !== imgId);
          cafeState.manualOpenMap.set(oid, true);
          await saveOfferingCafe(oid, cur, false);
          render();
        });
      });
    });
  };

  render();
}
