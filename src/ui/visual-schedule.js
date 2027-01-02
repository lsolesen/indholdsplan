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
import { normalizeScheduleListFilters, renderScheduleListViewHtml } from './schedule-list-view.js';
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
/** @type {{ zoom: string, expiresAt: number } | null} */
let pendingResumePresentation = null;
/** @type {WeakMap<HTMLElement, string>} */
const activeScrollKeyByContainer = new WeakMap();
/** @type {Map<string, string>} */
const selectedDayKeyByScheduleKey = new Map();
const VSCHED_PREFS_STORAGE_KEY = 'vih_vsched_editor_prefs_v1';
/** @type {Map<string, 'weekdays' | 'grid'>} */
const explicitWeekSpanByScheduleKey = new Map();
/** @type {{ viewLayout: 'day' | 'weekdays' | 'grid' | 'list', showStaffItems: boolean, showBookingOverlay: boolean, previewAudience: 'staff' | 'student', showListPauses: boolean, listFilters: ReturnType<typeof normalizeScheduleListFilters> }} */
const persistedVschedViewPrefs = (() => {
  const defaultFilters = normalizeScheduleListFilters(null, true);
  /** @type {{ viewLayout: 'day' | 'weekdays' | 'grid' | 'list', showStaffItems: boolean, showBookingOverlay: boolean, previewAudience: 'staff' | 'student', showListPauses: boolean, listFilters: ReturnType<typeof normalizeScheduleListFilters> }} */
  const defaults = {
    viewLayout: 'grid',
    showStaffItems: true,
    showBookingOverlay: false,
    previewAudience: 'staff',
    showListPauses: true,
    listFilters: defaultFilters
  };
  if (typeof sessionStorage === 'undefined') return defaults;
  try {
    const raw = sessionStorage.getItem(VSCHED_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const showPauses = parsed?.showListPauses !== false;
    const listFilters = normalizeScheduleListFilters(parsed?.listFilters, showPauses);
    /** @type {'day' | 'weekdays' | 'grid' | 'list'} */
    const vl =
      parsed?.viewLayout === 'list'
        ? 'list'
        : parsed?.viewLayout === 'day'
          ? 'day'
          : parsed?.viewLayout === 'weekdays'
            ? 'weekdays'
            : 'grid';
    const showStaffItems =
      typeof parsed?.showStaffItems === 'boolean'
        ? parsed.showStaffItems
        : parsed?.previewAudience !== 'student';
    const showBookingOverlay = Boolean(parsed?.showBookingOverlay);
    /** @type {'staff' | 'student'} */
    const aud = showStaffItems || showBookingOverlay ? 'staff' : 'student';
    return {
      viewLayout: vl,
      showStaffItems,
      showBookingOverlay,
      previewAudience: aud,
      showListPauses: listFilters.pause,
      listFilters
    };
  } catch {
    return defaults;
  }
})();

/**
 * @param {Partial<{ viewLayout: 'day' | 'weekdays' | 'grid' | 'list', showStaffItems: boolean, showBookingOverlay: boolean, previewAudience: 'staff' | 'student', showListPauses: boolean, listFilters: ReturnType<typeof normalizeScheduleListFilters> }>} patch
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
    isStaffOnlyTrack = false,
    staffOverlayBlocks = [],
    governanceState = '',
    governanceLabel: _governanceLabel = '',
    onRenameLiveSchedule: _onRenameLiveSchedule = null,
    initialEditBlockId = null,
    inheritedTrackLabel = '',
    trackTransferTargets = [],
    onTransferBlockToTrack = null,
    onEditInCommonSchedule = null,
    onExcludeCommonBlockOnTrack = null,
    onCustomizeCommonBlockOnTrack = null,
    onSelectCombinedBlock = null,
    presentationTracks = [],
    presentationTrackGroups = [],
    onSelectPresentationTrack = null
  }
) {
  const supportsWeekdaysToggle =
    !(Array.isArray(customDays) && customDays.length > 0) && (mode === 'week_override' || mode === 'base');
  const days =
    Array.isArray(customDays) && customDays.length > 0
      ? customDays
      : supportsWeekdaysToggle || dayCount === 7
        ? DAYS_7
        : DAYS_5;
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
  const resumedPres =
    pendingResumePresentation && pendingResumePresentation.expiresAt >= Date.now()
      ? pendingResumePresentation
      : null;
  pendingResumePresentation = null;

  const checklistChips = buildChecklistChips(weekChecklistItems);
  const initialDisruptions = buildActiveDisruptionList(disruptionPalette);
  const storedDayForKey = selectedDayKeyByScheduleKey.get(schedScrollKey) || '';
  const todayLocalIso = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const todayMatchedDay = days.find((d) => d.isoDate === todayLocalIso || d.key === todayLocalIso);
  const initialSelectedDayKey =
    storedDayForKey && days.some((d) => d.key === storedDayForKey)
      ? storedDayForKey
      : todayMatchedDay
        ? todayMatchedDay.key
        : days[0]?.key || 'man';

  const incomingDirectOverlays = healedIncoming.list.filter((b) => b._isStaffOverlay);
  const cleanIncomingOwnAndCommon = healedIncoming.list.filter((b) => !b._isStaffOverlay);
  const normalizedAvailableOverlays = normalizeScheduleForColumns(
    (Array.isArray(staffOverlayBlocks) && staffOverlayBlocks.length > 0
      ? staffOverlayBlocks
      : incomingDirectOverlays
    ).map((b) => ({ ...b })),
    customDays
  );

  const hasWeekendItemsInitially = cleanIncomingOwnAndCommon.some(
    (b) => b && (b.day === 'lor' || b.day === 'son')
  );
  /** @type {'day' | 'weekdays' | 'list' | 'grid'} */
  const initViewLayout = (() => {
    const pref = persistedVschedViewPrefs.viewLayout;
    if (pref === 'list' || pref === 'day') return pref;
    if (!supportsWeekdaysToggle) return 'grid';
    const explicitSpan = explicitWeekSpanByScheduleKey.get(schedScrollKey);
    if (explicitSpan) return explicitSpan;
    return hasWeekendItemsInitially ? 'grid' : 'weekdays';
  })();
  const initShowStaff = isStaffOnlyTrack ? true : persistedVschedViewPrefs.showStaffItems;
  const initShowBookings =
    incomingDirectOverlays.length > 0 ? true : persistedVschedViewPrefs.showBookingOverlay;
  /** @type {'staff' | 'student'} */
  const initPreviewAud = initShowStaff || initShowBookings ? 'staff' : 'student';

  const state = {
    items: normalizeScheduleForColumns(cleanIncomingOwnAndCommon, customDays),
    availableOverlayBlocks: normalizedAvailableOverlays,
    supportsWeekdaysToggle,
    recordExplicitWeekSpan: (/** @type {'weekdays' | 'grid'} */ span) => {
      explicitWeekSpanByScheduleKey.set(schedScrollKey, span);
    },
    editingId: initialEditBlockId || resumedEditId || null,
    /** @type {string | null} */
    unsavedDraftBlockId: null,
    /** @type {'day' | 'weekdays' | 'list' | 'grid'} */
    viewLayout: initViewLayout,
    selectedDayKey: initialSelectedDayKey,
    showListPauses: persistedVschedViewPrefs.showListPauses,
    listFilters: { ...persistedVschedViewPrefs.listFilters },
    showStaffItems: initShowStaff,
    showBookingOverlay: initShowBookings,
    /** @type {'staff' | 'student'} */
    previewAudience: initPreviewAud,
    showHousePulseModal: false,
    showSpecialSongsToggle: false,
    /** @type {string | null} */
    dayCheckInfoKey: null,
    showPresentationModal: Boolean(resumedPres),
    showPaletteEditorModal: false,
    showScheduleImportModal: false,
    presentationZoom: resumedPres?.zoom || 'fit',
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

  const preservePresentationAcrossRemount = () => {
    if (!state.showPresentationModal) return;
    pendingResumePresentation = {
      zoom: state.presentationZoom || 'fit',
      expiresAt: Date.now() + 2500
    };
  };

  const closePresentationOverlay = () => {
    pendingResumePresentation = null;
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

  const govCls =
    governanceState === 'live'
      ? 'is-governed-live'
      : governanceState === 'proposal'
        ? 'is-governed-proposal'
        : '';
  container.innerHTML = `
    <div class="vsched-wrap ${govCls}">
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
    const hasAnyStaffItems = stats.annotated.some(
      (b) => !b._isOverwritten && (b.staffOnly || Boolean((b.teacherNote || '').trim()))
    );
    const hasAnyBookingOverlay = !isStaffOnlyTrack && state.availableOverlayBlocks.length > 0;
    const activeOverlays =
      hasAnyBookingOverlay && state.showBookingOverlay ? state.availableOverlayBlocks : [];
    const annotatedItems =
      activeOverlays.length > 0 ? [...stats.annotated, ...activeOverlays] : stats.annotated;
    state.previewAudience =
      isStaffOnlyTrack || state.showStaffItems || (hasAnyBookingOverlay && state.showBookingOverlay)
        ? 'staff'
        : 'student';
    const dayStatusMap = stats.dayStatusMap || {};

    const viggoByDay = {};
    const viggoEntriesForWeek = [];
    let viggoSyncedCount = 0;
    if (semester && (mode === 'week_override' || mode === 'special')) {
      const viggoDaysPool =
        supportsWeekdaysToggle &&
        !annotatedItems.some((b) => !b._isOverwritten && (b.day === 'lor' || b.day === 'son'))
          ? DAYS_5
          : days;
      for (const d of viggoDaysPool) {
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
    const effPxPerHour = state.viewLayout === 'day' ? Math.max(pxPerHour, 46) : pxPerHour;
    const totalHeight = (state.endH - state.startH) * effPxPerHour;
    const hoursArr = [];
    for (let h = state.startH; h <= state.endH; h++) hoursArr.push(h);

    const ownEditableBlocks = stripInheritedBlocksForTrackSave(state.items);

    const hasWeekendActivityNow = annotatedItems.some(
      (b) => !b._isOverwritten && (b.day === 'lor' || b.day === 'son')
    );
    const activeGridDays = supportsWeekdaysToggle && state.viewLayout === 'weekdays' ? DAYS_5 : days;
    const activeListDays =
      supportsWeekdaysToggle &&
      !hasWeekendActivityNow &&
      explicitWeekSpanByScheduleKey.get(schedScrollKey) !== 'grid'
        ? DAYS_5
        : days;

    topSlot.innerHTML = renderVisualScheduleTopHeaderHtml({
      items: state.items,
      readOnly,
      isStaffOnlyTrack,
      allowClearSchedule,
      contextBadge,
      contextTone,
      compactHeader,
      moreMenuItems,
      supportsWeekdaysToggle,
      hasWeekendActivity: hasWeekendActivityNow,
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
      hasAnyBookingOverlay,
      showStaffItems: state.showStaffItems,
      showBookingOverlay: state.showBookingOverlay,
      previewAudience: state.previewAudience,
      title,
      emptyStarterActions
    });
    if (!days.some((d) => d.key === state.selectedDayKey)) {
      state.selectedDayKey = days[0]?.key || 'man';
    }
    selectedDayKeyByScheduleKey.set(schedScrollKey, state.selectedDayKey);

    updatePersistedVschedPrefs({
      ...(isStaffOnlyTrack
        ? {}
        : {
            showStaffItems: state.showStaffItems,
            showBookingOverlay: state.showBookingOverlay,
            previewAudience: /** @type {'staff' | 'student'} */ (state.previewAudience)
          }),
      viewLayout: /** @type {'day' | 'weekdays' | 'list' | 'grid'} */ (state.viewLayout),
      listFilters: { ...state.listFilters },
      showListPauses: state.listFilters.pause
    });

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
        days: activeListDays,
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
        showPauses: state.listFilters.pause,
        listFilters: state.listFilters,
        audience: isStaffOnlyTrack ? 'staff' : state.previewAudience,
        showStaffItems: isStaffOnlyTrack ? true : state.showStaffItems,
        showBookingOverlay: hasAnyBookingOverlay && state.showBookingOverlay,
        isStaffOnlyTrack,
        readOnly,
        isPresentation: false,
        showCog: Boolean(mode === 'week_override' && onToggleOffDay)
      });
    } else {
      gridSlot.innerHTML = renderVisualScheduleGridHtml({
        days: state.viewLayout === 'day' ? days : activeGridDays,
        stats,
        datesMap,
        holidayMap,
        teacherMap,
        dayStatusMap,
        travelMeta,
        mode,
        onToggleOffDay,
        viggoByDay,
        totalHeight,
        hoursArr,
        pxPerHour: effPxPerHour,
        annotatedItems,
        previewAudience: isStaffOnlyTrack ? 'staff' : state.previewAudience,
        showStaffItems: isStaffOnlyTrack ? true : state.showStaffItems,
        showBookingOverlay: hasAnyBookingOverlay && state.showBookingOverlay,
        isStaffOnlyTrack,
        startH: state.startH,
        semester,
        weekNum,
        readOnly,
        singleDayMode: state.viewLayout === 'day',
        selectedDayKey: state.selectedDayKey,
        baseSchedule: effBase,
        rawItems: state.items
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
                  trackTransferTargets,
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
                    supportsWeekdaysToggle,
                    selectedDayKey: state.selectedDayKey,
                    showListPauses: state.listFilters.pause,
                    listFilters: state.listFilters,
                    showStaffItems: isStaffOnlyTrack ? true : state.showStaffItems,
                    showBookingOverlay: hasAnyBookingOverlay && state.showBookingOverlay,
                    isStaffOnlyTrack,
                    presentationTracks,
                    presentationTrackGroups,
                    availableBodyHeightPx: state.measuredPresentBodyH,
                    isNativeFullscreen: isBrowserNativeFullscreen(),
                    canUseNativeFullscreen: supportsBrowserNativeFullscreen()
                  })
                : ''
            }</div>
    `;

    if (state.showPresentationModal && state.viewLayout !== 'list' && state.presentationZoom === 'fit') {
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
          supportsWeekdaysToggle,
          selectedDayKey: state.selectedDayKey,
          showListPauses: state.listFilters.pause,
          listFilters: state.listFilters,
          showStaffItems: isStaffOnlyTrack ? true : state.showStaffItems,
          showBookingOverlay: hasAnyBookingOverlay && state.showBookingOverlay,
          isStaffOnlyTrack,
          presentationTracks,
          presentationTrackGroups,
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
      isStaffOnlyTrack,
      allowClearSchedule,
      moreMenuItems,
      emptyStarterActions,
      subTracksForExport,
      viggoEntriesForWeek,
      annotatedItems,
      onRecordScheduleTrash,
      onCreateProposalFromImport,
      onImportMultiTrack,
      onNavigateWeek,
      onOpenSpecialDay,
      onSelectCombinedBlock,
      onSelectPresentationTrack,
      preservePresentationAcrossRemount,
      onToggleViggoDay,
      onBatchViggoWeek,
      onSaveDisruptionPalette,
      onResetDisruptionPalette,
      onEditInCommonSchedule,
      onCustomizeCommonBlockOnTrack,
      onExcludeCommonBlockOnTrack,
      onTransferBlockToTrack,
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
      pxPerHour: effPxPerHour,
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
