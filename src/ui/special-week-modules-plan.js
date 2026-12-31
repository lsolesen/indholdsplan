import { filterEligiblePlanModules, renderModulePlanFilterPillsHtml } from './module-plan-filter.js';
/**
 * Fælles Modul-indholdsplan komponent for Rejser, Temauger & Særlige dage (`src/ui/special-week-modules-plan.js`).
 * Vises både inde på `✈️ Rejser & Temauger` og direkte under ugeskemaet på `🗓️ Oversigt over forløb`,
 * når en rejseuge eller temauge er valgt.
 */

import {
  computeVisualScheduleStats,
  formatDanishDate,
  formatShortDayMonth,
  formatSpecialDateTimeSpan,
  getWeekDatesMap,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { DAYS_5, DAYS_7, formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { sanitizeHtmlBasic } from './rich-editor.js';
import { escapeHtml, showToast } from './utils.js';

let swModAllCollapsed = false;
/** @type {Map<string, boolean>} */
const swModulesPlanCardOpenBySwId = new Map();
/** @type {Map<string, boolean>} */
const swModExplicitCollapsed = new Map();

/** @param {string} bid */
function isSwModCollapsed(bid) {
  return swModExplicitCollapsed.has(bid) ? Boolean(swModExplicitCollapsed.get(bid)) : swModAllCollapsed;
}

/** @param {Element} root @param {string} sel */
function readInpTrim(root, sel) {
  const el = /** @type {HTMLInputElement | null} */ (root.querySelector(sel));
  return (el?.value || '').trim();
}

/**
 * @param {any} sem
 * @param {any} sw
 * @param {Array<any> | null} customDays
 */
function resolveModulePlanDayColumns(sem, sw, customDays) {
  if (Array.isArray(customDays) && customDays.length > 0) return customDays;
  const fullWeekMap = getWeekDatesMap(sem, sw.week);
  return (sw.dayCount === 7 ? DAYS_7 : DAYS_5).map((d) => ({
    key: d.key,
    weekdayKey: d.key,
    label: d.label,
    isoDate: fullWeekMap[d.key] || '',
    shortDate: fullWeekMap[d.key] ? formatShortDayMonth(fullWeekMap[d.key]) : ''
  }));
}

/**
 * @param {string | undefined} type
 * @param {number | undefined} ubakPct
 * @param {string} [extraCls]
 */
function renderModuleTypeBadgeHtml(type, ubakPct, extraCls = '') {
  if (type === 'undervisning') {
    return `<span class="badge badge-neutral ${extraCls}">${ubakPct ?? 50}% UBAK</span>`;
  }
  const toneCls = type === 'frivillig' ? 'badge-ok' : 'badge-neutral';
  return `<span class="badge ${toneCls} ${extraCls}">${escapeHtml(formatScheduleBlockTypeLabel(type))}</span>`;
}

/**
 * Renderer kortet `📋 Indholdsplan for moduler` under det visuelle skema.
 * @param {any} opts
 * @returns {string}
 */
export function renderSpecialWeekModulesPlanHtml({
  sem,
  sw,
  trackCtx,
  activeProp = null,
  customDays = null,
  shownSchedule = [],
  teachersList = [],
  cardTitle = '',
  cardSubtitle = ''
}) {
  const dayColumns = resolveModulePlanDayColumns(sem, sw, customDays);
  const nonPauseModules = filterEligiblePlanModules((shownSchedule || []).filter((b) => !b?._isStaffOverlay));
  const tMap = new Map((teachersList || []).map((t) => [t.id, t]));
  const primaryLeaders = (sw.leaders || []).map((id) => tMap.get(id)).filter(Boolean);
  const allActiveTeachers = (teachersList || []).filter((t) => !t.archived);
  const chipPool = primaryLeaders.length > 0 ? primaryLeaders : allActiveTeachers.slice(0, 8);

  const modSectionSuffix =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? ` — ${escapeHtml(trackCtx.activeSubTrack.icon)} ${escapeHtml(trackCtx.activeSubTrack.name)}`
      : trackCtx.mode === 'all'
        ? ' — 👁️ Alle spor samlet'
        : activeProp
          ? ` — 💡 ${escapeHtml(activeProp.name)}`
          : trackCtx.hasTracks
            ? ' — 🌐 Fællesskema'
            : '';

  const isCardOpen = swModulesPlanCardOpenBySwId.get(sw.id) ?? true;

  return `
    <details class="card collapsible-card" id="sw-modules-plan-card" style="margin-top:1rem;" ${isCardOpen ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">${cardTitle ? `${escapeHtml(cardTitle)} (${nonPauseModules.length} moduler${modSectionSuffix})` : `📋 Indholdsplan for moduler (${nonPauseModules.length} moduler${modSectionSuffix})`}</span>
          <span class="small muted">${cardSubtitle ? escapeHtml(cardSubtitle) : trackCtx.mode === 'track' && trackCtx.activeSubTrack ? `Forløb for ${escapeHtml(trackCtx.activeSubTrack.name)}` : 'Undervisere, beskrivelser & UBAK'}</span>
        </div>
        <div class="summary-right-tools">
          ${
            nonPauseModules.length > 0
              ? `
            <button type="button" class="btn btn-sm btn-outline" id="btn-sw-toggle-fold-all">
              ${swModAllCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-print-sw-modules">🖨 Udskriv</button>
          `
              : ''
          }
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </div>
      </summary>
      <div class="collapsible-body">

      ${
        nonPauseModules.length === 0
          ? `
        <div class="empty-box">
          Ingen moduler i dette skema endnu — brug opstartsvalgene eller træk brikker ind i skemaet herover, så dukker modulerne automatisk op her.
        </div>
      `
          : `
        ${renderModulePlanFilterPillsHtml(nonPauseModules, 'sw-modplan')}
        <div class="sw-modplan-days">
          ${dayColumns
            .map((col) => {
              const dayMods = nonPauseModules
                .filter((b) => b.day === col.key)
                .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
              if (dayMods.length === 0) return '';
              const dayHdr = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
              return `
              <div class="sw-mod-daygroup">
                <div class="sw-mod-dayhead">${escapeHtml(dayHdr)}</div>
                <div class="lesson-cards-stack">
                  ${dayMods
                    .map((m) => {
                      const mLinks = normalizeLinksArray(m.links);
                      const collapsed = isSwModCollapsed(m.id);
                      const modTeachers = Array.isArray(m.teachers) ? m.teachers : [];
                      const compactInits =
                        modTeachers.map((v) => tMap.get(v)?.initials || v).join('+') || '—';
                      const extraInits = modTeachers
                        .filter((v) => !chipPool.some((ct) => ct.id === v || ct.initials === v))
                        .map((v) => tMap.get(v)?.initials || v)
                        .join(', ');

                      if (m._isInheritedCommon || trackCtx.mode === 'all') {
                        const originLbl =
                          m._isInheritedCommon || m._isCommonInCombined
                            ? '🌐 Fælles'
                            : m._fromSubTrackName
                              ? `${m._fromSubTrackIcon || '🎯'} ${m._fromSubTrackName}`
                              : '';
                        const dispTitle =
                          m._fromSubTrackId && m._origTitle ? m._origTitle : m.title || '(Uden titel)';
                        return `
                        <div class="lcard3 sw-mod-readonly-card" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                          <div class="sw-mrc-top">
                            <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                            ${originLbl ? `<span class="vslist-origin-badge ${m._fromSubTrackId ? 'is-track' : 'is-common'}">${escapeHtml(originLbl)}</span>` : ''}
                            <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                            <strong class="sum-title">${escapeHtml(dispTitle)}</strong>
                            ${mLinks.length > 0 ? `<span class="badge badge-info">🔗 ${mLinks.length}</span>` : ''}
                            ${renderModuleTypeBadgeHtml(m.type, m.ubakPct)}
                            ${
                              m._isInheritedCommon
                                ? `
                              <span class="sw-mrc-actions">
                                <button type="button" class="btn-link-tiny btn-mod-customize-common" data-cbid="${escapeHtml(m._commonBlockId)}" title="Lav en lokal kopi kun på dette spor">✂️ Tilpas på spor</button>
                                <button type="button" class="btn-link-tiny btn-mod-exclude-common" data-cbid="${escapeHtml(m._commonBlockId)}" title="Skjul fællesmodulet på dette spor">🚫 Undtag</button>
                              </span>
                            `
                                : ''
                            }
                          </div>
                          ${(m.content || '').trim() ? `<div class="sw-mrc-desc">${escapeHtml(m.content)}</div>` : ''}
                        </div>
                      `;
                      }

                      return `
                      <div class="lcard3 sw-mod-card ${collapsed ? 'is-collapsed' : ''}" data-bid="${escapeHtml(m.id)}" style="border-left: 4px solid ${escapeHtml(m.color || '#2563eb')};">
                        <div class="lcard3-summary-bar" data-toggle-swmod="${escapeHtml(m.id)}" title="Klik for at folde modulet ud">
                          <span class="lcard3-chevron">▸</span>
                          <span class="sum-dt" style="min-width:98px;font-weight:700;">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                          <span class="chip sum-inits sw-sum-inits">${escapeHtml(compactInits)}</span>
                          <span class="sum-title sw-sum-title">${escapeHtml(m.title || '(Uden titel)')}</span>
                          ${m.tentative ? '<span class="badge badge-warn">💡 Forslag</span>' : ''}
                          <span class="badge sw-sum-links ${mLinks.length > 0 ? '' : 'hidden'}" style="background:var(--color-brand-50);color:var(--color-brand-700);">🔗 ${mLinks.length}</span>
                          ${renderModuleTypeBadgeHtml(m.type, m.ubakPct, m.type === 'undervisning' ? 'sw-sum-ubak' : '')}
                        </div>

                        <div class="lcard3-expanded daycard-simple">
                          <div class="daycard-head">
                            <div class="daycard-head-left">
                              <button type="button" class="lcard3-fold-btn" data-toggle-swmod="${escapeHtml(m.id)}" title="Fold sammen til 1 linje">▾</button>
                              <span class="daycard-dt-pill btn-toggle-swmod-meta" title="Klik for at vælge lærere">
                                <strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong>
                              </span>
                              <button type="button" class="chip daycard-inits-pill sw-dc-inits btn-toggle-swmod-meta" title="Tildelte lærere på modulet (klik for at ændre)">${escapeHtml(compactInits)}</button>
                              ${
                                m.type === 'undervisning'
                                  ? `<span class="daycard-ubak-wrap sw-ubak-wrap">
                                     <button type="button" class="badge badge-neutral daycard-ubak-pill sw-dc-ubak" title="Klik for at rette UBAK-% for dette modul">${m.ubakPct ?? 50}% UBAK</button>
                                     <label class="lcard3-ubak-inline daycard-ubak-editor sw-ubak-editor hidden" title="UBAK-% for dette modul">
                                       <span>UBAK</span>
                                       <input type="number" class="sw-mod-ubak-inp" min="0" max="100" value="${m.ubakPct ?? 50}" />
                                       <span>%</span>
                                     </label>
                                   </span>`
                                  : renderModuleTypeBadgeHtml(m.type, undefined)
                              }
                            </div>
                            <div class="daycard-head-right">
                              <div class="daycard-hover-tools">
                                <button type="button" class="daycard-tool-btn sw-mod-link-btn ${mLinks.length > 0 ? 'has-links' : ''}" title="Tilføj eller vis links til modulet">🔗${mLinks.length > 0 ? ` ${mLinks.length}` : ''}</button>
                                <button type="button" class="daycard-tool-btn btn-toggle-swmod-meta" title="Vælg specifikke lærere for modulet">⚙️</button>
                              </div>
                            </div>
                          </div>

                          <div class="daycard-meta-drawer sw-mod-meta-drawer ${modTeachers.length === 0 ? '' : 'hidden'}">
                            <span class="small muted" style="font-weight:700;">Lærere på modulet:</span>
                            <div class="init-picker sw-mod-init-picker">
                              ${chipPool
                                .map((t) => {
                                  const on = modTeachers.includes(t.id) || modTeachers.includes(t.initials);
                                  return `<button type="button" class="init-chip sw-mod-tchip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                                })
                                .join('')}
                              <select class="sw-mod-add-teacher-sel" style="font-size:.75rem;padding:2px 5px;max-width:138px;" title="Tilføj anden lærer fra skolen">
                                <option value="">+ Anden lærer...</option>
                                ${allActiveTeachers
                                  .filter((t) => !chipPool.some((cp) => cp.id === t.id))
                                  .map(
                                    (t) =>
                                      `<option value="${escapeHtml(t.id)}">${escapeHtml(t.initials)} — ${escapeHtml(t.name)}</option>`
                                  )
                                  .join('')}
                              </select>
                              <input type="text" class="les-extra-inits sw-mod-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="Ekstra init." style="width:82px;font-size:.76rem;padding:2px 5px;" />
                            </div>
                          </div>

                          <div class="daycard-body">
                            <input type="text" class="sw-mod-title-inp daycard-title-inp" value="${escapeHtml(m.title)}" placeholder="Modultitel / emne..." />
                            <textarea class="sw-mod-content-inp daycard-desc-inp full-w" rows="${(m.content || '').trim() ? 2 : 1}" placeholder="Kort beskrivelse af modulet (valgfrit)...">${escapeHtml(m.content || '')}</textarea>

                            <div class="les-links-box sw-mod-links-box ${mLinks.length > 0 ? '' : 'hidden'}">
                              <input type="hidden" class="sw-mod-links-json" value="${escapeHtml(JSON.stringify(mLinks))}" />
                              <div class="les-links-chips sw-mod-links-chips">${renderLinksChipsHtml(mLinks, { addMoreTitle: 'Tilføj endnu et link til modulet' })}</div>
                              <div class="les-link-adder hidden sw-mod-link-adder">
                                <input type="url" class="les-link-url-inp sw-mod-url" placeholder="Indsæt URL (fx oplæg, rute, arbejdsark, video)..." />
                                <input type="text" class="les-link-lbl-inp sw-mod-lbl" placeholder="Kort tekst (valgfrit)" />
                                <button type="button" class="btn btn-sm btn-primary sw-mod-link-add">Tilføj</button>
                                <button type="button" class="btn btn-sm btn-outline sw-mod-link-close">✕</button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              </div>
            `;
            })
            .join('')}
        </div>
      `
      }
      </div>
    </details>
  `;
}

/**
 * Binder interaktioner, auto-gem og A4-udskrift på `📋 Indholdsplan for moduler`.
 * @param {any} opts
 */
export function bindSpecialWeekModulesPlanEvents({
  zoneEl,
  store,
  sem,
  sw,
  trackCtx,
  activeProp = null,
  customDays = null,
  resolveTrackContext,
  saveScheduleTarget,
  readCurrentRawSchedule = null,
  flushKey = 'sw::modules'
}) {
  if (!zoneEl) return;
  const planDetails = zoneEl.querySelector('#sw-modules-plan-card');
  if (planDetails instanceof HTMLDetailsElement) {
    planDetails.addEventListener('toggle', () => {
      swModulesPlanCardOpenBySwId.set(sw.id, planDetails.open);
    });
  }
  const dayColumns = resolveModulePlanDayColumns(sem, sw, customDays);
  const tMap = new Map((store.state.teachers || []).map((t) => [t.id, t]));
  const editorTitle =
    trackCtx.mode === 'track' && trackCtx.activeSubTrack
      ? `${sw.title} — ${trackCtx.activeSubTrack.name}`
      : activeProp && trackCtx.mode === 'common'
        ? `${sw.title} — ${activeProp.name}`
        : sw.title;
  const fullDateTimeTxt = formatSpecialDateTimeSpan(sw);

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let modTimer;
  let modDirty = false;
  /** @type {Set<string>} */
  const dirtyModIds = new Set();

  const markModCardDirty = (cardEl) => {
    modDirty = true;
    const bid = cardEl instanceof HTMLElement ? cardEl.dataset.bid : '';
    if (bid) dirtyModIds.add(bid);
  };

  const collectModulePlanUpdates = (onlyDirty = true) => {
    const curRaw =
      typeof readCurrentRawSchedule === 'function'
        ? readCurrentRawSchedule()
        : (() => {
            const freshSw = (store.getSemester().specialWeeks || []).find((s) => s.id === sw.id) || sw;
            const freshProp = activeProp
              ? (freshSw.proposals || []).find((p) => p.id === activeProp.id)
              : null;
            const freshTrack =
              trackCtx.mode === 'track' && trackCtx.activeSubTrack
                ? (freshSw.subTracks || []).find((t) => t.id === trackCtx.activeSubTrack.id)
                : null;
            return trackCtx.mode === 'track' && freshTrack
              ? freshTrack.schedule || []
              : freshProp && trackCtx.mode === 'common'
                ? freshProp.schedule || []
                : freshSw.schedule || [];
          })();
    const curSched = customDays
      ? normalizeScheduleForColumns(
          curRaw.map((b) => ({ ...b })),
          customDays
        )
      : curRaw.map((b) => ({ ...b }));

    const touched = new Set(dirtyModIds);
    if (onlyDirty) dirtyModIds.clear();
    const domMap = new Map();
    zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
      const bid = /** @type {HTMLElement} */ (card).dataset.bid || '';
      if (onlyDirty && !touched.has(bid)) return;
      let mLinks = [];
      try {
        mLinks = normalizeLinksArray(
          JSON.parse(
            /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-links-json'))?.value || '[]'
          )
        );
      } catch {
        mLinks = [];
      }
      const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-ubak-inp'));
      const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(
        (b) => /** @type {HTMLElement} */ (b).dataset.val || ''
      );
      const extraRaw = readInpTrim(card, '.sw-mod-extra-inits');
      const extraList = extraRaw
        ? extraRaw
            .split(/[,/\s+]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])].filter(Boolean);
      domMap.set(bid, {
        title: readInpTrim(card, '.sw-mod-title-inp'),
        teachers: mergedTeachers,
        content:
          /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.sw-mod-content-inp'))?.value || '',
        links: mLinks,
        ...(ubakEl ? { ubakPct: Number(ubakEl.value || 0) } : {})
      });
    });

    return curSched.map((b) => {
      const upd = domMap.get(b.id);
      if (!upd) return b;
      return {
        ...b,
        title: upd.title || b.title,
        teachers: upd.teachers,
        content: upd.content,
        links: upd.links,
        ubakPct: b.type === 'undervisning' ? (upd.ubakPct ?? b.ubakPct ?? 50) : 0
      };
    });
  };

  const flushModulesSilent = () => {
    if (!modDirty || dirtyModIds.size === 0 || !document.body.contains(zoneEl)) return;
    clearTimeout(modTimer);
    modDirty = false;
    saveScheduleTarget(collectModulePlanUpdates(), true);
  };
  registerPendingFlush(flushModulesSilent, flushKey);

  zoneEl.querySelectorAll('.btn-mod-customize-common').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const cbid = /** @type {HTMLElement} */ (btn).dataset.cbid || '';
      await store.customizeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`✂️ Oprettede lokal kopi på ${trackCtx.activeSubTrack.name}`);
    });
  });
  zoneEl.querySelectorAll('.btn-mod-exclude-common').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!trackCtx.activeSubTrack) return;
      flushAllPendingSaves();
      const cbid = /** @type {HTMLElement} */ (btn).dataset.cbid || '';
      await store.excludeCommonBlockOnSubTrack(sw.id, trackCtx.activeSubTrack.id, cbid);
      showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
    });
  });

  zoneEl.querySelector('#btn-sw-toggle-fold-all')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    swModAllCollapsed = !swModAllCollapsed;
    swModExplicitCollapsed.clear();
    zoneEl
      .querySelectorAll('.sw-mod-card')
      .forEach((c) => c.classList.toggle('is-collapsed', swModAllCollapsed));
    /** @type {HTMLElement} */ (e.currentTarget).textContent = swModAllCollapsed
      ? '▦ Åbn alle'
      : '▤ Fold alle';
  });

  zoneEl.querySelectorAll('[data-toggle-swmod]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const bid = /** @type {HTMLElement} */ (el).dataset.toggleSwmod || '';
      const card = zoneEl.querySelector(`.sw-mod-card[data-bid="${bid}"]`);
      if (!card) return;
      const next = !card.classList.contains('is-collapsed');
      swModExplicitCollapsed.set(bid, next);
      card.classList.toggle('is-collapsed', next);
    });
  });

  const syncSwModSummaryDom = (card) => {
    const titleVal = readInpTrim(card, '.sw-mod-title-inp');
    const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-ubak-inp'));
    const selectedChips = [...card.querySelectorAll('.sw-mod-tchip.is-on')].map(
      (b) => /** @type {HTMLElement} */ (b).dataset.val || ''
    );
    const extraRaw = readInpTrim(card, '.sw-mod-extra-inits');
    const extraList = extraRaw
      ? extraRaw
          .split(/[,/\s+]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : [];
    const merged = [...new Set([...selectedChips, ...extraList])].filter(Boolean);
    const initsTxt = merged.map((v) => tMap.get(v)?.initials || v).join('+') || '—';

    const sTitle = card.querySelector('.sw-sum-title');
    if (sTitle) sTitle.textContent = titleVal || '(Uden titel)';
    const sInits = card.querySelector('.sw-sum-inits');
    if (sInits) sInits.textContent = initsTxt;
    const dInits = card.querySelector('.sw-dc-inits');
    if (dInits) dInits.textContent = initsTxt;
    if (ubakEl) {
      const sUbak = card.querySelector('.sw-sum-ubak');
      if (sUbak) sUbak.textContent = `${ubakEl.value || 0}% UBAK`;
      const dUbak = card.querySelector('.sw-dc-ubak');
      if (dUbak) dUbak.textContent = `${ubakEl.value || 0}% UBAK`;
    }
  };

  zoneEl.querySelectorAll('.sw-mod-card').forEach((card) => {
    const swUbakWrap = card.querySelector('.sw-ubak-wrap');
    if (swUbakWrap) {
      const pill = swUbakWrap.querySelector('.sw-dc-ubak');
      const editor = swUbakWrap.querySelector('.sw-ubak-editor');
      const inp = swUbakWrap.querySelector('.sw-mod-ubak-inp');
      if (pill instanceof HTMLElement && editor instanceof HTMLElement && inp instanceof HTMLInputElement) {
        const closeSwUbak = (commitChange = true) => {
          if (commitChange) {
            const clamped = Math.max(0, Math.min(100, Number(inp.value || 0)));
            inp.value = String(clamped);
            syncSwModSummaryDom(card);
          }
          editor.classList.add('hidden');
          pill.classList.remove('hidden');
        };
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          pill.classList.add('hidden');
          editor.classList.remove('hidden');
          inp.focus();
          inp.select();
        });
        inp.addEventListener('click', (e) => e.stopPropagation());
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            closeSwUbak(true);
            markModCardDirty(card);
            clearTimeout(modTimer);
            modDirty = false;
            saveScheduleTarget(collectModulePlanUpdates(true), false);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            closeSwUbak(false);
          }
        });
        inp.addEventListener('blur', () => closeSwUbak(true));
      }
    }

    card.querySelectorAll('.btn-toggle-swmod-meta').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        card.querySelector('.sw-mod-meta-drawer')?.classList.toggle('hidden');
      });
    });

    const descTa = /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.sw-mod-content-inp'));
    descTa?.addEventListener('focus', () => {
      if (descTa.rows < 2) descTa.rows = 2;
    });
    descTa?.addEventListener('blur', () => {
      if (!descTa.value.trim()) descTa.rows = 1;
    });

    card.querySelectorAll('.sw-mod-tchip').forEach((chip) => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('is-on');
        syncSwModSummaryDom(card);
        markModCardDirty(card);
        clearTimeout(modTimer);
        modTimer = setTimeout(flushModulesSilent, 400);
      });
    });

    const addSel = /** @type {HTMLSelectElement | null} */ (card.querySelector('.sw-mod-add-teacher-sel'));
    addSel?.addEventListener('change', () => {
      const val = addSel.value;
      if (!val) return;
      const tObj = tMap.get(val);
      if (tObj) {
        const picker = card.querySelector('.sw-mod-init-picker');
        const newChip = document.createElement('button');
        newChip.type = 'button';
        newChip.className = 'init-chip sw-mod-tchip is-on';
        newChip.dataset.val = tObj.id;
        newChip.title = tObj.name;
        newChip.textContent = tObj.initials;
        newChip.addEventListener('click', () => {
          newChip.classList.toggle('is-on');
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          clearTimeout(modTimer);
          modTimer = setTimeout(flushModulesSilent, 400);
        });
        picker?.insertBefore(newChip, addSel);
        addSel.querySelector(`option[value="${CSS.escape(val)}"]`)?.remove();
      }
      addSel.value = '';
      syncSwModSummaryDom(card);
      markModCardDirty(card);
      clearTimeout(modTimer);
      modTimer = setTimeout(flushModulesSilent, 400);
    });

    card
      .querySelectorAll('.sw-mod-title-inp, .sw-mod-ubak-inp, .sw-mod-extra-inits, .sw-mod-content-inp')
      .forEach((inp) => {
        inp.addEventListener('input', () => {
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          clearTimeout(modTimer);
          modTimer = setTimeout(flushModulesSilent, 500);
        });
        inp.addEventListener('change', () => {
          syncSwModSummaryDom(card);
          markModCardDirty(card);
          if (inp.classList.contains('sw-mod-title-inp') || inp.classList.contains('sw-mod-ubak-inp')) {
            clearTimeout(modTimer);
            modDirty = false;
            saveScheduleTarget(collectModulePlanUpdates(true), false);
          } else {
            markModCardDirty(card);
            flushModulesSilent();
          }
        });
      });

    const linksBox = card.querySelector('.sw-mod-links-box');
    const linksJson = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-links-json'));
    const linksChips = card.querySelector('.sw-mod-links-chips');
    const linkAdder = card.querySelector('.sw-mod-link-adder');
    const urlInp = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-url'));
    const lblInp = /** @type {HTMLInputElement | null} */ (card.querySelector('.sw-mod-lbl'));
    const linkBtn = card.querySelector('.sw-mod-link-btn');

    const readMLinks = () => {
      try {
        return normalizeLinksArray(JSON.parse(linksJson?.value || '[]'));
      } catch {
        return [];
      }
    };
    const writeMLinks = (arr) => {
      const clean = normalizeLinksArray(arr);
      if (linksJson) linksJson.value = JSON.stringify(clean);
      if (linksChips) {
        linksChips.innerHTML = renderLinksChipsHtml(clean, {
          addMoreTitle: 'Tilføj endnu et link til modulet'
        });
      }
      if (linkBtn) {
        linkBtn.innerHTML = clean.length > 0 ? `🔗 ${clean.length}` : '🔗';
        linkBtn.classList.toggle('has-links', clean.length > 0);
      }
      const sumLnk = card.querySelector('.sw-sum-links');
      if (sumLnk) {
        sumLnk.textContent = `🔗 ${clean.length}`;
        sumLnk.classList.toggle('hidden', clean.length === 0);
      }
      const adderOpen = linkAdder && !linkAdder.classList.contains('hidden');
      linksBox?.classList.toggle('hidden', clean.length === 0 && !adderOpen);
      markModCardDirty(card);
      flushModulesSilent();
    };
    const openMAdder = () => {
      linksBox?.classList.remove('hidden');
      linkAdder?.classList.remove('hidden');
      urlInp?.focus();
    };
    const closeMAdder = () => {
      linkAdder?.classList.add('hidden');
      if (urlInp) urlInp.value = '';
      if (lblInp) lblInp.value = '';
      if (readMLinks().length === 0) linksBox?.classList.add('hidden');
    };
    const commitMLink = () => {
      let u = (urlInp?.value || '').trim();
      if (!u) return;
      if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
      const lbl = (lblInp?.value || '').trim() || deriveLinkLabel(u);
      if (urlInp) urlInp.value = '';
      if (lblInp) lblInp.value = '';
      linkAdder?.classList.add('hidden');
      writeMLinks([...readMLinks(), { url: u, label: lbl }]);
      showToast(`🔗 Link "${lbl}" føjet til modulet`);
    };

    linkBtn?.addEventListener('click', () => {
      if (linkAdder?.classList.contains('hidden')) openMAdder();
      else closeMAdder();
    });
    card.querySelector('.sw-mod-link-add')?.addEventListener('click', commitMLink);
    card.querySelector('.sw-mod-link-close')?.addEventListener('click', closeMAdder);
    [urlInp, lblInp].forEach((inp) => {
      inp?.addEventListener('keydown', (ev) => {
        const e = /** @type {KeyboardEvent} */ (ev);
        if (e.key === 'Enter') {
          e.preventDefault();
          commitMLink();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMAdder();
        }
      });
    });
    linksChips?.addEventListener('click', (e) => {
      const rem = /** @type {HTMLElement} */ (e.target).closest('.les-link-remove');
      if (rem) {
        const idx = Number(/** @type {HTMLElement} */ (rem).dataset.lidx);
        writeMLinks(readMLinks().filter((_, i) => i !== idx));
        return;
      }
      if (/** @type {HTMLElement} */ (e.target).closest('.les-link-add-more')) openMAdder();
    });
  });

  zoneEl.querySelector('#btn-print-sw-modules')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    flushAllPendingSaves();
    const freshSemNow = store.getSemester();
    const freshSwNow = (freshSemNow.specialWeeks || []).find((s) => s.id === sw.id) || sw;
    const freshPropNow = activeProp ? (freshSwNow.proposals || []).find((p) => p.id === activeProp.id) : null;
    const rawCommonNow = freshPropNow ? freshPropNow.schedule || [] : freshSwNow.schedule || [];
    const freshCtx = resolveTrackContext(freshSwNow, rawCommonNow);
    const latestSched = freshCtx.editorSchedule;
    const st = computeVisualScheduleStats(latestSched, undefined, null, customDays);
    const activeLeaderIds =
      (freshCtx.activeSubTrack?.leaders?.length ? freshCtx.activeSubTrack.leaders : sw.leaders) || [];
    const leadersTxt = activeLeaderIds.map((e) => tMap.get(e)?.name || e).join(', ') || 'Ikke angivet';
    const wLinks = normalizeLinksArray(sw.links);

    const w = window.open('', '_blank', 'width=980,height=820');
    if (!w) {
      showToast('Tillad pop-up vinduer for at udskrive.');
      return;
    }
    w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>${escapeHtml(sw.title)} — Modul-indholdsplan</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; }
        .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
        .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .sheet { max-width: 820px; margin: 16px auto; padding: 0 14px; }
        .hdr { border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 12px; }
        h1 { margin: 2px 0 4px; font-size: 21px; }
        .meta { font-size: 12px; color: #475569; }
        .links-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; font-size: 11.5px; margin-bottom: 12px; }
        h3 { margin: 14px 0 6px; font-size: 13.5px; color: #1e3a8a; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 8px; }
        th, td { border-bottom: 1px solid #e2e8f0; padding: 6px 5px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #475569; }
        @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
      </style></head><body>
      <div class="bar no-print"><span>Modul-indholdsplan: ${escapeHtml(editorTitle)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · ${escapeHtml(freshSemNow.title)}</div>
          <h1>${escapeHtml(sw.icon || '')} ${escapeHtml(editorTitle)}</h1>
          <div class="meta"><strong>Tidspunkt:</strong> ${escapeHtml(fullDateTimeTxt)} · <strong>Ansvarlige:</strong> ${escapeHtml(leadersTxt)} · <strong>UV-timer:</strong> ${st.hours} t. (${st.ubakPct}% UBAK) · <strong>Pæd. samvær:</strong> ${st.samvaerHours} t.</div>
        </div>
        ${wLinks.length ? `<div class="links-box"><strong>🔗 Dokumenter &amp; links til ugen:</strong> ${wLinks.map((l) => `${escapeHtml(l.label)} (${escapeHtml(l.url)})`).join(' · ')}</div>` : ''}
        ${sw.scheduleNotes && sw.scheduleNotes.replace(/<[^>]*>/g, '').trim() ? `<div class="links-box"><strong>📝 Note til skemaet:</strong><div>${sanitizeHtmlBasic(sw.scheduleNotes)}</div></div>` : ''}
        ${dayColumns
          .map((col) => {
            const mods = latestSched
              .filter((b) => b.type !== 'pause' && b.type !== 'praktisk' && b.day === col.key)
              .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
            if (!mods.length) return '';
            const dh = col.isoDate ? `${col.label} (${formatDanishDate(col.isoDate)})` : col.label;
            return `
            <h3>${escapeHtml(dh)}</h3>
            <table>
              <thead><tr><th style="width:82px;">Tid</th><th style="width:190px;">Modul</th><th style="width:72px;">Lærere</th><th>Beskrivelse &amp; Links</th><th style="width:78px;">Type / UBAK</th></tr></thead>
              <tbody>
                ${mods
                  .map((m) => {
                    const ml = normalizeLinksArray(m.links);
                    const mInits =
                      (Array.isArray(m.teachers) ? m.teachers : [])
                        .map((v) => tMap.get(v)?.initials || v)
                        .filter(Boolean)
                        .join('+') || '—';
                    const originNote = m._isInheritedCommon || m._isCommonInCombined ? ' (🌐 Fælles)' : '';
                    return `<tr>
                    <td><strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong></td>
                    <td><strong>${escapeHtml(m.title)}${escapeHtml(originNote)}</strong>${m.note ? `<div style="color:#475569;font-size:11px;">${escapeHtml(m.note)}</div>` : ''}</td>
                    <td>${escapeHtml(mInits)}</td>
                    <td>${escapeHtml(m.content || '—')}${ml.length ? `<div style="margin-top:3px;font-size:11px;color:#0369a1;">🔗 ${ml.map((x) => `${escapeHtml(x.label)}`).join(' · ')}</div>` : ''}</td>
                    <td>${escapeHtml(formatScheduleBlockTypeLabel(m.type, { ubakPct: m.ubakPct ?? 0 }))}</td>
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          `;
          })
          .join('')}
      </div></body></html>`);
    w.document.close();
  });
}
