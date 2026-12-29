/**
 * Orchestrator for Visuel Skemaeditor (src/ui/visual-schedule.js) — header/palet, gitter, drag-and-drop og events ligger i src/ui/visual-schedule-*.js.
 */
import {
  computeVisualScheduleStats,
  evaluateDayViggoStatus,
  getWeekDatesMap,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { healScheduleBlocksArray } from '../domain/schedule-block-id.js';
import {
  DAYS_5,
  DAYS_7,
  NORMAL_PALETTE,
  SPECIAL_WEEK_PALETTE,
  TIMELINE_CONFIG
} from '../domain/schedule-palette.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { bindRichEditors, createCompactNoteEditorHtml } from './rich-editor.js';
import { renderScheduleImportModalHtml } from './schedule-import-modal.js';
import { renderScheduleListViewHtml } from './schedule-list-view.js';
import {
  measurePresentationAvailableBodyHeight,
  renderDayCheckInfoModal,
  renderHousePulseModal,
  renderPresentationOverlayHtml
} from './schedule-overlays.js';
import { renderVisualScheduleBlockModalHtml } from './visual-schedule-block-modal.js';
import { bindVisualScheduleDragAndResizeEvents } from './visual-schedule-dnd.js';
import { bindVisualScheduleToolbarAndModalEvents } from './visual-schedule-events.js';
import { renderVisualScheduleGridHtml } from './visual-schedule-grid.js';
import {
  buildActiveDisruptionList,
  buildChecklistChips,
  renderVisualSchedulePaletteHtml,
  renderVisualScheduleTopHeaderHtml
} from './visual-schedule-header-palette.js';

/** @type {(() => void) | null} */
let cleanupPresentationViewportSync = null;

function clearPresentationViewportSync() {
  if (typeof cleanupPresentationViewportSync === 'function') {
    cleanupPresentationViewportSync();
    cleanupPresentationViewportSync = null;
  }
}

function supportsBrowserNativeFullscreen() {
  return Boolean(
    typeof document !== 'undefined' &&
      document.fullscreenEnabled !== false &&
      typeof document.documentElement?.requestFullscreen === 'function'
  );
}

function isBrowserNativeFullscreen() {
  return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
}

function requestBrowserNativeFullscreen() {
  if (!supportsBrowserNativeFullscreen() || isBrowserNativeFullscreen()) return;
  try {
    const p = document.documentElement.requestFullscreen();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

function exitBrowserNativeFullscreen() {
  if (typeof document === 'undefined' || !document.fullscreenElement) return;
  try {
    const p = document.exitFullscreen?.();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

/** @type {Map<string, { bySig: Record<string, { left: number, top: number }> }>} */
const savedScheduleScrollMap = new Map();
/** @type {Map<string, { id: string, expiresAt: number }>} */
const pendingEditIdByScheduleKey = new Map();
/** @type {WeakMap<HTMLElement, string>} */
const activeScrollKeyByContainer = new WeakMap();
const VSCHED_PREFS_STORAGE_KEY = 'vih_vsched_editor_prefs_v1';
/** @type {{ viewLayout: 'list' | 'grid', previewAudience: 'staff' | 'student', showListPauses: boolean }} */
const persistedVschedViewPrefs = (() => {
  /** @type {{ viewLayout: 'grid' | 'list', previewAudience: 'staff' | 'student', showListPauses: boolean }} */
  const defaults = { viewLayout: 'grid', previewAudience: 'staff', showListPauses: true };
  if (typeof sessionStorage === 'undefined') return defaults;
  try {
    const raw = sessionStorage.getItem(VSCHED_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      viewLayout: parsed?.viewLayout === 'list' ? 'list' : 'grid',
      previewAudience: parsed?.previewAudience === 'student' ? 'student' : 'staff',
      showListPauses: parsed?.showListPauses !== false
    };
  } catch {
    return defaults;
  }
})();

/**
 * @param {Partial<{ viewLayout: 'grid' | 'list', previewAudience: 'staff' | 'student', showListPauses: boolean }>} patch
 */
function updatePersistedVschedPrefs(patch) {
  Object.assign(persistedVschedViewPrefs, patch);
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(VSCHED_PREFS_STORAGE_KEY, JSON.stringify(persistedVschedViewPrefs));
  } catch {}
}

/**
 * @param {HTMLElement} el
 * @param {HTMLElement} rootContainer
 */
function getScrollElementSig(el, rootContainer) {
  if (el === rootContainer) return '__container__';
  if (el === rootContainer.parentElement) return '__parent_card__';
  const stableClasses = (el.getAttribute('class') || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((c) => !c.startsWith('is-') && c !== 'drag-over' && c !== 'hidden');
  return `${el.tagName.toLowerCase()}.${stableClasses.join('.')}`;
}

/**
 * @param {string} schedKey
 * @param {HTMLElement} rootContainer
 * @param {HTMLElement} targetEl
 */
function recordSingleScrollOffset(schedKey, rootContainer, targetEl) {
  if (!schedKey || !rootContainer || !targetEl) return;
  let entry = savedScheduleScrollMap.get(schedKey);
  if (!entry) {
    entry = { bySig: {} };
    savedScheduleScrollMap.set(schedKey, entry);
  }
  const sig = getScrollElementSig(targetEl, rootContainer);
  entry.bySig[sig] = { left: targetEl.scrollLeft, top: targetEl.scrollTop };
}

/**
 * @param {string} schedKey
 * @param {HTMLElement} rootContainer
 */
function captureScheduleScrollState(schedKey, rootContainer) {
  if (!schedKey || !(rootContainer instanceof HTMLElement)) return;
  if (!rootContainer.querySelector('[class*="vsched"]')) return;
  let entry = savedScheduleScrollMap.get(schedKey);
  if (!entry) {
    entry = { bySig: {} };
    savedScheduleScrollMap.set(schedKey, entry);
  }
  /** @type {HTMLElement[]} */
  const candidates = [rootContainer];
  if (rootContainer.parentElement instanceof HTMLElement) {
    candidates.push(rootContainer.parentElement);
  }
  rootContainer.querySelectorAll('[class]').forEach((node) => {
    if (node instanceof HTMLElement) candidates.push(node);
  });
  for (const el of candidates) {
    const sig = getScrollElementSig(el, rootContainer);
    const isScrollable = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    if (el.scrollLeft > 0 || el.scrollTop > 0 || (entry.bySig[sig] && isScrollable)) {
      entry.bySig[sig] = { left: el.scrollLeft, top: el.scrollTop };
    }
  }
}

/**
 * @param {string} schedKey
 * @param {HTMLElement} rootContainer
 */
function restoreScheduleScrollState(schedKey, rootContainer) {
  if (!schedKey || !(rootContainer instanceof HTMLElement)) return;
  const entry = savedScheduleScrollMap.get(schedKey);
  if (!entry) return;
  if (Object.keys(entry.bySig).length === 0) return;
  /** @type {HTMLElement[]} */
  const candidates = [rootContainer];
  if (rootContainer.parentElement instanceof HTMLElement) {
    candidates.push(rootContainer.parentElement);
  }
  rootContainer.querySelectorAll('[class]').forEach((node) => {
    if (node instanceof HTMLElement) candidates.push(node);
  });
  for (const el of candidates) {
    const pos = entry.bySig[getScrollElementSig(el, rootContainer)];
    if (!pos) continue;
    if (el.scrollLeft !== pos.left) el.scrollLeft = pos.left;
    if (el.scrollTop !== pos.top) el.scrollTop = pos.top;
  }
}

export function mountVisualScheduleEditor(
  container,
  {
    schedule,
    baseSchedule = null,
    mode = 'base',
    dayCount = 5,
    customDays = null,
    travelMeta = null,
    title = 'Ugeskema',
    subtitle = '',
    semesterTitle = '',
    semester = null,
    weekNum = null,
    weekObj = null,
    teachersList = [],
    weekChecklistItems = [],
    disruptionPalette = null,
    onSaveDisruptionPalette = null,
    onResetDisruptionPalette = null,
    isAlternateTemplate = false,
    viggoFallbackPrefix = '',
    onToggleViggoDay = null,
    onBatchViggoWeek = null,
    onChecklistItemPlaced = null,
    onSaveLinkedLesson = null,
    onBlockMoved = null,
    onMoveBlockToIsoDate = null,
    onToggleOffDay = null,
    onToggleHolidayTeaching = null,
    onOpenSpecialDay = null,
    onOpenCentralDayTypes: _onOpenCentralDayTypes = null,
    onNavigateWeek = null,
    onChange: rawOnChange = null,
    scheduleNotesHtml = '',
    scheduleNoteConfig = null,
    onAfterRender = null,
    extraActionsHtml = '',
    contextBadge = '',
    contextTone = 'live',
    compactHeader = false,
    moreMenuItems = [],
    emptyStarterActions = [],
    allowClearSchedule = false,
    onRecordScheduleTrash = null,
    subTracksForExport = [],
    onCreateProposalFromImport = null,
    onImportMultiTrack = null,
    readOnly = false,
    initialEditBlockId = null,
    inheritedTrackLabel = '',
    onEditInCommonSchedule = null,
    onExcludeCommonBlockOnTrack = null,
    onCustomizeCommonBlockOnTrack = null,
    onSelectCombinedBlock = null
  }
) {
  const days =
    Array.isArray(customDays) && customDays.length > 0 ? customDays : dayCount === 7 ? DAYS_7 : DAYS_5;
  const healedIncoming = healScheduleBlocksArray((schedule || []).map((b) => ({ ...b })));
  const schedScrollKey = [
    mode || 'default',
    semester?.id || semesterTitle || '',
    weekNum ?? '',
    Array.isArray(customDays) && customDays.length > 0
      ? `${customDays[0].key}..${customDays[customDays.length - 1].key}`
      : String(dayCount || 5),
    weekNum != null ? String(title || '').split(' — ')[0] : title || ''
  ].join('::');
  const pendingEntry = pendingEditIdByScheduleKey.get(schedScrollKey) || null;
  pendingEditIdByScheduleKey.delete(schedScrollKey);
  const resumedEditId = pendingEntry && pendingEntry.expiresAt >= Date.now() ? pendingEntry.id : null;

  const checklistChips = buildChecklistChips(weekChecklistItems);
  const initialDisruptions = buildActiveDisruptionList(disruptionPalette);
  const state = {
    items: normalizeScheduleForColumns(healedIncoming.list, customDays),
    editingId: initialEditBlockId || resumedEditId || null,
    /** @type {string | null} */
    unsavedDraftBlockId: null,
    /** @type {'list' | 'grid'} */
    viewLayout: persistedVschedViewPrefs.viewLayout,
    showListPauses: persistedVschedViewPrefs.showListPauses,
    /** @type {'staff' | 'student'} */
    previewAudience: persistedVschedViewPrefs.previewAudience,
    showHousePulseModal: false,
    showSpecialSongsToggle: false,
    /** @type {string | null} */
    dayCheckInfoKey: null,
    showPresentationModal: false,
    showPaletteEditorModal: false,
    showScheduleImportModal: false,
    presentationZoom: 'fit',
    measuredPresentBodyH: 0,
    startH: TIMELINE_CONFIG.startHour,
    endH: TIMELINE_CONFIG.endHour,
    taggedDisruptions: initialDisruptions,
    allPaletteItems: [...NORMAL_PALETTE, ...initialDisruptions, ...SPECIAL_WEEK_PALETTE, ...checklistChips]
  };

  const focusModalTitleInput = () => {
    const titleInp = /** @type {HTMLInputElement | null} */ (
      container.querySelector('#vm-form .vm-inline-title-inp, #vm-form input[name="title"]')
    );
    if (titleInp) {
      titleInp.focus?.({ preventScroll: true });
      titleInp.select?.();
    }
  };

  if (container instanceof HTMLElement) {
    const alreadyBound = activeScrollKeyByContainer.has(container);
    activeScrollKeyByContainer.set(container, schedScrollKey);
    if (!alreadyBound) {
      container.addEventListener(
        'scroll',
        (ev) => {
          const activeKey = activeScrollKeyByContainer.get(container);
          if (activeKey && ev.target instanceof HTMLElement) {
            recordSingleScrollOffset(activeKey, container, ev.target);
          }
        },
        { capture: true, passive: true }
      );
    }
  }

  const onChange =
    typeof rawOnChange === 'function'
      ? (nextCleanSched) => {
          captureScheduleScrollState(schedScrollKey, container);
          if (state.editingId) {
            pendingEditIdByScheduleKey.set(schedScrollKey, {
              id: state.editingId,
              expiresAt: Date.now() + 1500
            });
          } else {
            pendingEditIdByScheduleKey.delete(schedScrollKey);
          }
          const mcBefore = typeof document !== 'undefined' ? document.querySelector('.main-canvas') : null;
          const winX = typeof window !== 'undefined' ? window.scrollX : 0;
          const winY = typeof window !== 'undefined' ? window.scrollY : 0;
          const mcTop = mcBefore instanceof HTMLElement ? mcBefore.scrollTop : 0;
          const mcLeft = mcBefore instanceof HTMLElement ? mcBefore.scrollLeft : 0;
          const restoreViewport = () => {
            const mcAfter = typeof document !== 'undefined' ? document.querySelector('.main-canvas') : null;
            if (mcAfter instanceof HTMLElement) {
              if (mcAfter.scrollTop !== mcTop) mcAfter.scrollTop = mcTop;
              if (mcAfter.scrollLeft !== mcLeft) mcAfter.scrollLeft = mcLeft;
            }
            if (typeof window !== 'undefined' && (window.scrollX !== winX || window.scrollY !== winY)) {
              window.scrollTo(winX, winY);
            }
          };
          const res = rawOnChange(nextCleanSched);
          restoreViewport();
          if (res && typeof res.then === 'function') {
            res
              .then(() => {
                restoreViewport();
                requestAnimationFrame(restoreViewport);
              })
              .catch(() => {});
          } else {
            requestAnimationFrame(restoreViewport);
          }
          return res;
        }
      : null;

  const closePresentationOverlay = () => {
    state.showPresentationModal = false;
    state.measuredPresentBodyH = 0;
    clearPresentationViewportSync();
    exitBrowserNativeFullscreen();
  };

  const pxPerHour = TIMELINE_CONFIG.pixelPerHour;
  const datesMap =
    Array.isArray(customDays) && customDays.length > 0
      ? Object.fromEntries(customDays.map((c) => [c.key, c.isoDate]))
      : semester && weekNum
        ? getWeekDatesMap(semester, weekNum)
        : null;
  const holidayMap = new Map(((semester && semester.holidays) || []).map((h) => [h.date, h.name]));
  const teacherMap = new Map((teachersList || []).map((t) => [t.id, t]));
  const inheritedSeedBlocks = state.items.filter((x) => x._isInheritedCommon);

  function commit(newItems) {
    const cleanOwn = stripInheritedBlocksForTrackSave(newItems);
    state.items = [...inheritedSeedBlocks, ...cleanOwn];
    render();
    if (onChange) onChange(cleanOwn);
  }

  container.innerHTML = `
    <div class="vsched-wrap">
      <div class="vsched-top-slot"></div>
      <div class="vsched-main">
        <div class="vsched-pal-slot"></div>
        <div class="vsched-right-col">
          <div class="vsched-grid-slot"></div>
          ${
            scheduleNoteConfig
              ? `
            <div class="sched-note-under-box">
              ${createCompactNoteEditorHtml(
                scheduleNoteConfig.id || 'rte-sched-note',
                scheduleNoteConfig.label || '📝 Kort note til skemaet',
                scheduleNoteConfig.initialHtml || '',
                scheduleNoteConfig.placeholder || 'Skriv en kort formateret note under skemaet...'
              )}
            </div>
          `
              : ''
          }
        </div>
      </div>
    </div>
    <div class="vsched-modals-slot"></div>
  `;

  const topSlot = container.querySelector('.vsched-top-slot');
  const mainEl = container.querySelector('.vsched-main');
  const palSlot = container.querySelector('.vsched-pal-slot');
  const gridSlot = container.querySelector('.vsched-grid-slot');
  const modalsSlot = container.querySelector('.vsched-modals-slot');

  if (scheduleNoteConfig && typeof scheduleNoteConfig.onSave === 'function') {
    bindRichEditors(container.querySelector('.sched-note-under-box'), (_id, val) => {
      scheduleNoteConfig.onSave(val);
    });
  }

  function render() {
    captureScheduleScrollState(schedScrollKey, container);
    rawRender();
    restoreScheduleScrollState(schedScrollKey, container);
    queueMicrotask(() => restoreScheduleScrollState(schedScrollKey, container));
  }

  function rawRender() {
    const effBase = mode === 'week_override' ? baseSchedule : null;
    const effWeekObj =
      mode === 'week_override'
        ? weekObj ||
          (semester && weekNum ? (semester.weeks || []).find((w) => w.week === Number(weekNum)) : null)
        : null;
    state.taggedDisruptions = buildActiveDisruptionList(disruptionPalette);
    state.allPaletteItems = [
      ...NORMAL_PALETTE,
      ...state.taggedDisruptions,
      ...SPECIAL_WEEK_PALETTE,
      ...checklistChips
    ];

    const stats = computeVisualScheduleStats(
      state.items,
      ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'],
      effBase,
      customDays,
      semester,
      effWeekObj
    );
    const annotatedItems = stats.annotated;
    const hasAnyStaffItems = annotatedItems.some(
      (b) => !b._isOverwritten && (b.staffOnly || Boolean((b.teacherNote || '').trim()))
    );
    const dayStatusMap = stats.dayStatusMap || {};

    const viggoByDay = {};
    const viggoEntriesForWeek = [];
    let viggoSyncedCount = 0;
    if (semester && (mode === 'week_override' || mode === 'special')) {
      for (const d of days) {
        const iso = datesMap ? datesMap[d.key] || '' : '';
        const fbKey = viggoFallbackPrefix
          ? `${viggoFallbackPrefix}::${d.key}`
          : `wk${weekNum || 0}::${d.key}`;
        const vInfo = evaluateDayViggoStatus({
          mode,
          dayKey: d.key,
          isoDate: iso,
          fallbackViggoKey: fbKey,
          dayStatus: dayStatusMap[d.key] || null,
          annotatedDayBlocks: annotatedItems.filter((b) => b.day === d.key),
          baseDayBlocks: (effBase || []).filter((b) => b.day === d.key),
          isAlternateTemplate,
          viggoSyncedDates: semester.viggoSyncedDates || {}
        });
        viggoByDay[d.key] = vInfo;
        if (vInfo.showDot) {
          viggoEntriesForWeek.push({
            dayKey: d.key,
            viggoKey: vInfo.viggoKey,
            sig: vInfo.sig,
            status: vInfo.status
          });
          if (vInfo.status === 'synced') viggoSyncedCount++;
        }
      }
    }

    state.startH = TIMELINE_CONFIG.startHour;
    state.endH = TIMELINE_CONFIG.endHour;
    for (const b of annotatedItems) {
      if (b._isOverwritten) continue;
      const sm = timeToMinutes(b.start);
      const em = timeToMinutes(b.end);
      if (sm < state.startH * 60) state.startH = Math.max(0, Math.floor(sm / 60));
      if (em > state.endH * 60) state.endH = Math.min(24, Math.ceil(em / 60));
    }
    const totalHeight = (state.endH - state.startH) * pxPerHour;
    const hoursArr = [];
    for (let h = state.startH; h <= state.endH; h++) hoursArr.push(h);

    const ownEditableBlocks = stripInheritedBlocksForTrackSave(state.items);

    topSlot.innerHTML = renderVisualScheduleTopHeaderHtml({
      items: state.items,
      readOnly,
      allowClearSchedule,
      contextBadge,
      contextTone,
      compactHeader,
      moreMenuItems,
      viewLayout: state.viewLayout,
      stats,
      viggoEntriesForWeek,
      viggoSyncedCount,
      onBatchViggoWeek,
      extraActionsHtml,
      semester,
      weekNum,
      mode,
      hasAnyStaffItems,
      previewAudience: state.previewAudience,
      title,
      emptyStarterActions
    });
    updatePersistedVschedPrefs({
      previewAudience: /** @type {'staff' | 'student'} */ (state.previewAudience)
    });
    updatePersistedVschedPrefs({ viewLayout: /** @type {'list' | 'grid'} */ (state.viewLayout) });

    const hidePalette = state.viewLayout === 'list' || readOnly;
    palSlot.innerHTML = hidePalette
      ? ''
      : renderVisualSchedulePaletteHtml({
          mode,
          checklistChips,
          taggedDisruptions: state.taggedDisruptions,
          onSaveDisruptionPalette
        });
    palSlot.classList.toggle('hidden', hidePalette);
    mainEl?.classList.toggle('is-no-palette', hidePalette);

    if (state.viewLayout === 'list') {
      gridSlot.innerHTML = renderScheduleListViewHtml({
        days,
        annotatedItems,
        stats,
        dayStatusMap,
        viggoByDay,
        datesMap,
        holidayMap,
        teacherMap,
        travelMeta,
        semester,
        weekNum,
        mode,
        showPauses: state.showListPauses,
        audience: state.previewAudience,
        readOnly,
        isPresentation: false,
        showCog: Boolean(mode === 'week_override' && onToggleOffDay)
      });
    } else {
      gridSlot.innerHTML = renderVisualScheduleGridHtml({
        days,
        stats,
        datesMap,
        holidayMap,
        dayStatusMap,
        travelMeta,
        mode,
        onToggleOffDay,
        viggoByDay,
        totalHeight,
        hoursArr,
        pxPerHour,
        annotatedItems,
        previewAudience: state.previewAudience,
        startH: state.startH,
        semester,
        weekNum,
        readOnly
      });
    }

    modalsSlot.innerHTML = `
      <div class="modal ${state.editingId ? '' : 'hidden'}" id="vsched-modal">
        ${
          state.editingId
            ? renderVisualScheduleBlockModalHtml(
                annotatedItems.find((x) => x.id === state.editingId),
                days,
                {
                  semester,
                  weekNum,
                  mode,
                  datesMap,
                  annotatedItems,
                  teacherMap,
                  teachersList,
                  showSpecialSongsToggle: state.showSpecialSongsToggle,
                  inheritedTrackLabel,
                  onEditInCommonSchedule,
                  onCustomizeCommonBlockOnTrack,
                  onExcludeCommonBlockOnTrack
                }
              )
            : ''
        }
      </div>

      <div class="modal ${state.showHousePulseModal ? '' : 'hidden'}" id="house-pulse-modal">
        ${state.showHousePulseModal ? renderHousePulseModal({ annotatedItems, daysList: days, dStatusMap: dayStatusMap, title, datesMap, holidayMap, semester, weekNum, teacherMap }) : ''}
      </div>

      <div class="modal ${state.dayCheckInfoKey ? '' : 'hidden'}" id="day-check-info-modal">
        ${state.dayCheckInfoKey ? renderDayCheckInfoModal({ dKey: state.dayCheckInfoKey, daysList: days, dayChecksMap: stats.dayChecks, dStatusMap: dayStatusMap, datesMap }) : ''}
      </div>

      <div class="modal ${state.showPaletteEditorModal ? '' : 'hidden'}" id="palette-editor-modal">
        ${
          state.showPaletteEditorModal
            ? `
          <div class="modal-card" style="max-width:780px;">
            <div class="modal-head">
              <div class="modal-head-text">
                <h2 style="margin:0;">🧩 Tilpas skemabrikker (Forstyrrelser & Indslag)</h2>
                <p class="muted small" style="margin:.2rem 0 0;">
                  Redigér de brikker du kan trække ind i ugeskemaet fra venstre kolonne.
                </p>
              </div>
              <button type="button" class="modal-close-corner" id="pal-modal-close" title="Luk">✕</button>
            </div>
            <div id="pal-ed-host"></div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:.9rem;padding-top:.7rem;border-top:1px solid var(--border);gap:.5rem;flex-wrap:wrap;">
              <div style="display:flex;gap:.45rem;">
                <button type="button" class="btn btn-sm btn-outline" id="btn-pal-add-row">+ Nyt element</button>
                ${onResetDisruptionPalette ? `<button type="button" class="btn btn-sm btn-outline" id="btn-pal-reset">↺ Nulstil standard</button>` : ''}
              </div>
              <div style="display:flex;gap:.45rem;">
                <button type="button" class="btn btn-sm btn-outline" id="pal-modal-cancel">Annullér</button>
                <button type="button" class="btn btn-primary btn-sm" id="btn-pal-save">✓ Gem mine brikker</button>
              </div>
            </div>
          </div>
        `
            : ''
        }
      </div>

      <div class="modal ${state.showScheduleImportModal ? '' : 'hidden'}" id="schedule-import-modal">
        ${
          state.showScheduleImportModal
            ? renderScheduleImportModalHtml({
                title,
                subtitle,
                daysList: days,
                datesMap,
                hasExistingBlocks: ownEditableBlocks.length > 0,
                canImportAsProposal: typeof onCreateProposalFromImport === 'function',
                supportsMultiTrack: typeof onImportMultiTrack === 'function'
              })
            : ''
        }
      </div>

            <div id="vpresent-modal-host">${
              state.showPresentationModal
                ? renderPresentationOverlayHtml({
                    annotatedItems,
                    daysList: days,
                    stats,
                    dStatusMap: dayStatusMap,
                    viggoByDay,
                    presentationZoom: state.presentationZoom,
                    title,
                    subtitle,
                    datesMap,
                    travelMeta,
                    semester,
                    weekNum,
                    teacherMap,
                    mode,
                    hasWeekNav: typeof onNavigateWeek === 'function',
                    presentationLayout: state.viewLayout,
                    showListPauses: state.showListPauses,
                    availableBodyHeightPx: state.measuredPresentBodyH,
                    isNativeFullscreen: isBrowserNativeFullscreen(),
                    canUseNativeFullscreen: supportsBrowserNativeFullscreen()
                  })
                : ''
            }</div>
    `;

    if (state.showPresentationModal && state.viewLayout === 'grid' && state.presentationZoom === 'fit') {
      const presHost = modalsSlot.querySelector('#vpresent-modal-host');
      const overlayEl = /** @type {HTMLElement | null} */ (
        presHost?.querySelector('#vsched-present-overlay') || null
      );
      const realAvailH = measurePresentationAvailableBodyHeight(overlayEl);
      if (realAvailH > 0 && Math.abs(realAvailH - state.measuredPresentBodyH) >= 3 && presHost) {
        state.measuredPresentBodyH = realAvailH;
        presHost.innerHTML = renderPresentationOverlayHtml({
          annotatedItems,
          daysList: days,
          stats,
          dStatusMap: dayStatusMap,
          viggoByDay,
          presentationZoom: state.presentationZoom,
          title,
          subtitle,
          datesMap,
          travelMeta,
          semester,
          weekNum,
          teacherMap,
          mode,
          hasWeekNav: typeof onNavigateWeek === 'function',
          presentationLayout: state.viewLayout,
          showListPauses: state.showListPauses,
          availableBodyHeightPx: state.measuredPresentBodyH,
          isNativeFullscreen: isBrowserNativeFullscreen(),
          canUseNativeFullscreen: supportsBrowserNativeFullscreen()
        });
      }
    }

    clearPresentationViewportSync();
    if (state.showPresentationModal && typeof window !== 'undefined') {
      let vpRaf = null;
      const onVpChange = () => {
        if (!state.showPresentationModal || !container.querySelector('#vsched-present-overlay')) {
          clearPresentationViewportSync();
          return;
        }
        if (vpRaf) cancelAnimationFrame(vpRaf);
        vpRaf = requestAnimationFrame(() => {
          vpRaf = null;
          state.measuredPresentBodyH = 0;
          render();
        });
      };
      window.addEventListener('resize', onVpChange);
      document.addEventListener('fullscreenchange', onVpChange);
      cleanupPresentationViewportSync = () => {
        if (vpRaf) cancelAnimationFrame(vpRaf);
        window.removeEventListener('resize', onVpChange);
        document.removeEventListener('fullscreenchange', onVpChange);
      };
    }

    bindVisualScheduleToolbarAndModalEvents({
      container,
      state,
      days,
      datesMap,
      customDays,
      dayCount,
      travelMeta,
      title,
      subtitle,
      semesterTitle,
      semester,
      weekNum,
      baseSchedule,
      scheduleNotesHtml,
      teachersList,
      mode,
      readOnly,
      allowClearSchedule,
      moreMenuItems,
      emptyStarterActions,
      subTracksForExport,
      annotatedItems,
      onRecordScheduleTrash,
      onCreateProposalFromImport,
      onImportMultiTrack,
      onNavigateWeek,
      onOpenSpecialDay,
      onSelectCombinedBlock,
      onToggleViggoDay,
      onBatchViggoWeek,
      onSaveDisruptionPalette,
      onResetDisruptionPalette,
      onEditInCommonSchedule,
      onCustomizeCommonBlockOnTrack,
      onExcludeCommonBlockOnTrack,
      onMoveBlockToIsoDate,
      onSaveLinkedLesson,
      onBlockMoved,
      updatePersistedVschedPrefs,
      requestBrowserNativeFullscreen,
      exitBrowserNativeFullscreen,
      isBrowserNativeFullscreen,
      closePresentationOverlay,
      clearPendingEditKey: () => pendingEditIdByScheduleKey.delete(schedScrollKey),
      focusModalTitleInput,
      commit,
      render
    });

    bindVisualScheduleDragAndResizeEvents({
      container,
      state,
      pxPerHour,
      mode,
      readOnly,
      annotatedItems,
      onToggleOffDay,
      onToggleHolidayTeaching,
      onOpenSpecialDay,
      onSelectCombinedBlock,
      onChecklistItemPlaced,
      onBlockMoved,
      commit,
      render,
      focusModalTitleInput
    });

    if (typeof onAfterRender === 'function') onAfterRender(container);
  }

  if (typeof window !== 'undefined' && !window.__vihEscBound) {
    window.__vihEscBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const topModalClose =
        document.querySelector('#vsched-modal:not(.hidden) #vm-close') ||
        document.querySelector('#house-pulse-modal:not(.hidden) #hp-close') ||
        document.querySelector('#day-check-info-modal:not(.hidden) #dc-info-close') ||
        document.querySelector('#palette-editor-modal:not(.hidden) #pal-modal-close') ||
        document.getElementById('vp-close');
      if (topModalClose instanceof HTMLElement) topModalClose.click();
    });
  }

  render();
}
