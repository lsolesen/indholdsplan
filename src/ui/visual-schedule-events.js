/**
 * Værktøjslinje-, print-, fuldskærms-, liste-, Viggo-, import-, palet- og brikmodal-events udskilt fra src/ui/visual-schedule.js.
 */
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import { minutesToTime, snap5, timeToMinutes } from '../domain/schedule-time.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { bindPaletteEditorLogic } from './palette-editor.js';
import { bindScheduleImportModalLogic } from './schedule-import-modal.js';
import { openBrandedWeekPrint } from './schedule-print.js';
import { showToast, showUndoToast } from './utils.js';
import { bindVisualScheduleBlockModalEvents } from './visual-schedule-block-modal.js';
import { paletteSectionOpenState } from './visual-schedule-header-palette.js';

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

/**
 * @param {{
 *   container: any,
 *   state: any,
 *   days: any,
 *   datesMap: any,
 *   customDays: any,
 *   dayCount: any,
 *   travelMeta: any,
 *   title: any,
 *   subtitle: any,
 *   semesterTitle: any,
 *   semester: any,
 *   weekNum: any,
 *   baseSchedule: any,
 *   scheduleNotesHtml: any,
 *   teachersList: any,
 *   mode: any,
 *   readOnly: any,
 *   allowClearSchedule: any,
 *   moreMenuItems: any,
 *   emptyStarterActions: any,
 *   subTracksForExport: any,
 *   annotatedItems: any,
 *   onRecordScheduleTrash: any,
 *   onCreateProposalFromImport: any,
 *   onImportMultiTrack: any,
 *   onNavigateWeek: any,
 *   onOpenSpecialDay: any,
 *   onSelectCombinedBlock: any,
 *   onToggleViggoDay: any,
 *   onBatchViggoWeek: any,
 *   onSaveDisruptionPalette: any,
 *   onResetDisruptionPalette: any,
 *   onEditInCommonSchedule: any,
 *   onCustomizeCommonBlockOnTrack: any,
 *   onExcludeCommonBlockOnTrack: any,
 *   onMoveBlockToIsoDate: any,
 *   onSaveLinkedLesson: any,
 *   onBlockMoved: any,
 *   updatePersistedVschedPrefs: any,
 *   requestBrowserNativeFullscreen: any,
 *   exitBrowserNativeFullscreen: any,
 *   isBrowserNativeFullscreen: any,
 *   closePresentationOverlay: any,
 *   clearPendingEditKey: any,
 *   focusModalTitleInput: any,
 *   commit: any,
 *   render: any
 * }} ctx
 */
export function bindVisualScheduleToolbarAndModalEvents({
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
  clearPendingEditKey,
  focusModalTitleInput,
  commit,
  render
}) {
  const effBase = mode === 'week_override' ? baseSchedule : null;

  const doPrint = () => {
    const liveNoteEl = container.closest('.card')?.querySelector('.rte-compact-editable');
    const effNotesHtml = liveNoteEl ? liveNoteEl.innerHTML : scheduleNotesHtml;
    openBrandedWeekPrint({
      title,
      subtitle,
      semesterTitle,
      schedule: state.items,
      dayCount,
      customDays,
      travelMeta,
      scheduleNotesHtml: effNotesHtml,
      semester,
      weekNum,
      baseSchedule: effBase,
      layout: state.viewLayout,
      showListPauses: state.showListPauses,
      audience: state.previewAudience
    });
  };
  container.querySelectorAll('.btn-vsched-aud').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.previewAudience =
        /** @type {HTMLElement} */ (btn).dataset.vaud === 'student' ? 'student' : 'staff';
      render();
    });
  });
  container.querySelector('#btn-vsched-print')?.addEventListener('click', doPrint);
  container.querySelector('#vp-print')?.addEventListener('click', doPrint);

  // Palet-sektioner: husk åben/lukket tilstand når brugeren folder sektioner sammen
  container.querySelectorAll('details.pal-sec[data-pal-sec]').forEach((det) => {
    det.addEventListener('toggle', () => {
      const dEl = /** @type {HTMLDetailsElement} */ (det);
      const key = dEl.dataset.palSec;
      if (key) paletteSectionOpenState[key] = dEl.open;
    });
  });

  // `⋯` Skemamenu i øverste højre hjørne + Tøm skemaet + Hurtig-opstart på tomt skema
  const moreTrigger = container.querySelector('#btn-vsched-more-trigger');
  const moreDropdown = container.querySelector('#vsched-more-dropdown');
  moreTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    moreDropdown?.classList.toggle('hidden');
  });

  const ownNow = stripInheritedBlocksForTrackSave(state.items);
  const runtimeMenuItems = [
    { id: '__print_schedule__' },
    ...(Array.isArray(moreMenuItems) ? moreMenuItems.filter(Boolean) : []),
    ...(!readOnly ? [{ id: '__open_text_import__' }] : []),
    ...(!readOnly && allowClearSchedule && ownNow.length > 0 ? [{ id: '__clear_schedule__' }] : [])
  ];

  container.querySelectorAll('.btn-vsched-more-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      moreDropdown?.classList.add('hidden');
      const idx = Number(/** @type {HTMLElement} */ (btn).dataset.midx);
      const chosen = runtimeMenuItems[idx];
      if (!chosen) return;
      if (chosen.id === '__print_schedule__') {
        doPrint();
        return;
      }
      if (chosen.id === '__open_text_import__') {
        state.showScheduleImportModal = true;
        render();
        return;
      }
      if (chosen.id === '__clear_schedule__') {
        if (
          !confirm(`Vil du tømme skemaet og fjerne alle ${ownNow.length} moduler her?

(Du kan straks fortryde eller gendanne fra Papirkurven).`)
        )
          return;
        const prevBackup = ownNow.map((x) => ({ ...x }));
        if (typeof onRecordScheduleTrash === 'function') {
          onRecordScheduleTrash(prevBackup, `Tømt skema: ${title}`);
        }
        commit([]);
        showUndoToast(`🧹 Tømte skemaet (${prevBackup.length} moduler)`, () => commit(prevBackup));
        return;
      }
      if (typeof chosen.onClick === 'function') {
        await chosen.onClick();
      }
    });
  });

  container.querySelector('#btn-vsched-open-import-empty')?.addEventListener('click', () => {
    state.showScheduleImportModal = true;
    render();
  });

  if (state.showScheduleImportModal) {
    const simModalEl = container.querySelector('#schedule-import-modal');
    if (simModalEl) {
      bindScheduleImportModalLogic(simModalEl, {
        title,
        subtitle,
        daysList: days,
        datesMap,
        customDays,
        teachersList,
        paletteItems: state.allPaletteItems,
        mode,
        currentSchedule: ownNow,
        currentSubTracks: subTracksForExport,
        supportsMultiTrack: typeof onImportMultiTrack === 'function',
        onClose: () => {
          state.showScheduleImportModal = false;
          render();
        },
        onCommitSingleSchedule: async (importedBlocks, importMode) => {
          state.showScheduleImportModal = false;
          if (importMode === 'merge') {
            commit([...ownNow, ...importedBlocks]);
            showToast(`➕ Flettede ${importedBlocks.length} moduler ind i skemaet!`);
          } else {
            const prevBackup = ownNow.map((x) => ({ ...x }));
            if (prevBackup.length > 0 && typeof onRecordScheduleTrash === 'function') {
              onRecordScheduleTrash(prevBackup, `Før tekst-import: ${title}`);
            }
            commit(importedBlocks);
            if (prevBackup.length > 0) {
              showUndoToast(
                `📋 Importerede ${importedBlocks.length} moduler (erstattede ${prevBackup.length})`,
                () => commit(prevBackup)
              );
            } else {
              showToast(`📋 Importerede ${importedBlocks.length} moduler til skemaet!`);
            }
          }
        },
        onCommitAsProposal:
          typeof onCreateProposalFromImport === 'function'
            ? async (importedBlocks, propLabel) => {
                state.showScheduleImportModal = false;
                await onCreateProposalFromImport(importedBlocks, propLabel);
              }
            : null,
        onCommitMultiTrack:
          typeof onImportMultiTrack === 'function'
            ? async (payload) => {
                state.showScheduleImportModal = false;
                await onImportMultiTrack(payload);
              }
            : null
      });
    }
  }

  container.querySelectorAll('.btn-vsched-starter-act').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(/** @type {HTMLElement} */ (btn).dataset.sidx);
      const act = Array.isArray(emptyStarterActions) ? emptyStarterActions[idx] : null;
      if (act && typeof act.onClick === 'function') {
        await act.onClick();
      }
    });
  });

  // 📺 Lærermøde / Fuldskærm-visning
  container.querySelector('#btn-vsched-present')?.addEventListener('click', () => {
    state.showPresentationModal = true;
    state.measuredPresentBodyH = 0;
    requestBrowserNativeFullscreen();
    render();
  });
  container.querySelector('#vp-native-fs')?.addEventListener('click', () => {
    state.measuredPresentBodyH = 0;
    if (isBrowserNativeFullscreen()) {
      exitBrowserNativeFullscreen();
    } else {
      requestBrowserNativeFullscreen();
    }
    render();
  });
  container.querySelector('#vp-close')?.addEventListener('click', () => {
    closePresentationOverlay();
    render();
  });
  container.querySelector('#vp-open-hp')?.addEventListener('click', () => {
    state.showHousePulseModal = true;
    render();
  });
  container.querySelectorAll('.btn-vsched-layout').forEach((lb) => {
    lb.addEventListener('click', () => {
      state.viewLayout = /** @type {HTMLElement} */ (lb).dataset.vlayout === 'list' ? 'list' : 'grid';
      render();
    });
  });
  container.querySelectorAll('.vp-layout-btn').forEach((lb) => {
    lb.addEventListener('click', () => {
      state.viewLayout = /** @type {HTMLElement} */ (lb).dataset.vplayout === 'list' ? 'list' : 'grid';
      render();
    });
  });
  container.querySelectorAll('.btn-vslist-toggle-pauses').forEach((pb) => {
    pb.addEventListener('click', () => {
      state.showListPauses = !state.showListPauses;
      updatePersistedVschedPrefs({ showListPauses: state.showListPauses });
      render();
    });
  });
  container.querySelectorAll('.btn-vslist-add-day').forEach((ab) => {
    ab.addEventListener('click', () => {
      if (readOnly) return;
      const dayKey = /** @type {HTMLElement} */ (ab).dataset.day || days[0]?.key || 'man';
      const dayExisting = state.items.filter((x) => x.day === dayKey && !x._isOverwritten);
      const lastEnd =
        dayExisting.length > 0 ? Math.max(...dayExisting.map((x) => timeToMinutes(x.end))) : 9 * 60;
      const startMin = Math.min(22 * 60, Math.max(8 * 60, snap5(lastEnd)));
      const newBlk = {
        id: createUniqueScheduleBlockId('blk'),
        day: dayKey,
        title: mode === 'special' ? 'Ny aktivitet' : 'Nyt indslag',
        keepOnOffDay: true,
        start: minutesToTime(startMin),
        end: minutesToTime(Math.min(24 * 60, startMin + 90)),
        color: mode === 'week_override' ? '#ec4899' : '#0284c7',
        textColor: '#ffffff',
        type: 'undervisning',
        ubakPct: 50,
        note: '',
        ...(mode === 'week_override' ? { isDisruption: false, parallelWithNormal: true } : {})
      };
      if (state.unsavedDraftBlockId) {
        state.items = state.items.filter((x) => x.id !== state.unsavedDraftBlockId);
      }
      state.items = [...state.items, newBlk];
      state.unsavedDraftBlockId = newBlk.id;
      state.editingId = newBlk.id;
      state.showSpecialSongsToggle = false;
      render();
      focusModalTitleInput();
    });
  });
  container.querySelectorAll('.vslist-row').forEach((rowEl) => {
    rowEl.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest('button, a')) return;
      const r = /** @type {HTMLElement} */ (rowEl);
      if (r.dataset.sdid && onOpenSpecialDay) {
        closePresentationOverlay();
        onOpenSpecialDay(r.dataset.sdid);
        return;
      }
      const blkObj = annotatedItems.find((x) => x.id === r.dataset.bid);
      if (readOnly) {
        if (blkObj && typeof onSelectCombinedBlock === 'function') {
          closePresentationOverlay();
          onSelectCombinedBlock(blkObj);
        }
        return;
      }
      if (state.unsavedDraftBlockId && state.unsavedDraftBlockId !== r.dataset.bid) {
        state.items = state.items.filter((x) => x.id !== state.unsavedDraftBlockId);
        state.unsavedDraftBlockId = null;
      }
      state.editingId = r.dataset.bid || null;
      state.showSpecialSongsToggle = false;
      render();
    });
  });
  container.querySelectorAll('.vp-zoom-btn').forEach((zb) => {
    zb.addEventListener('click', () => {
      state.presentationZoom = zb.dataset.zoom || 'fit';
      state.measuredPresentBodyH = 0;
      render();
    });
  });
  container.querySelector('#vp-prev-wk')?.addEventListener('click', () => {
    if (typeof onNavigateWeek === 'function') onNavigateWeek(-1);
  });
  container.querySelector('#vp-next-wk')?.addEventListener('click', () => {
    if (typeof onNavigateWeek === 'function') onNavigateWeek(1);
  });
  container.querySelectorAll('.vpresent-block').forEach((pBlk) => {
    pBlk.addEventListener('click', () => {
      if (pBlk.dataset.sdid && onOpenSpecialDay) {
        closePresentationOverlay();
        onOpenSpecialDay(pBlk.dataset.sdid);
        return;
      }
      if (readOnly) {
        const found = annotatedItems.find((x) => x.id === pBlk.dataset.bid);
        if (found && typeof onSelectCombinedBlock === 'function') {
          closePresentationOverlay();
          onSelectCombinedBlock(found);
        }
        return;
      }
      state.editingId = pBlk.dataset.bid;
      render();
    });
  });

  // Viggo dags-prik (Grå / Blå) & Uge-batch
  container.querySelectorAll('.viggo-day-dot').forEach((vBtn) => {
    vBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onToggleViggoDay === 'function') {
        onToggleViggoDay(vBtn.dataset.vkey, vBtn.dataset.vsig || '');
      }
    });
  });

  container.querySelector('#btn-viggo-week-batch')?.addEventListener('click', () => {
    if (typeof onBatchViggoWeek !== 'function') return;
    // Find de synlige viggo-prikker i denne uge
    const dots = [...container.querySelectorAll('.vsched-grid-head .viggo-day-dot')];
    const entries = dots.map((d) => ({ viggoKey: d.dataset.vkey, sig: d.dataset.vsig || '' }));
    const allAlreadySynced = dots.every((d) => d.classList.contains('is-synced'));
    onBatchViggoWeek(entries, !allAlreadySynced);
  });

  // 🧩 Tilpas hurtig-indslag & skemabrikker modal
  container.querySelectorAll('.btn-open-pal-editor').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      state.showPaletteEditorModal = true;
      render();
    });
  });
  if (state.showPaletteEditorModal) {
    const closePalModal = () => {
      state.showPaletteEditorModal = false;
      render();
    };
    container.querySelector('#pal-modal-close')?.addEventListener('click', closePalModal);
    container.querySelector('#pal-modal-cancel')?.addEventListener('click', closePalModal);
    const palModalEl = container.querySelector('#palette-editor-modal');
    palModalEl?.addEventListener('click', (e) => {
      if (e.target === palModalEl) closePalModal();
    });
    if (palModalEl) {
      bindPaletteEditorLogic(palModalEl, {
        initialItems: state.taggedDisruptions,
        onSave: async (newList) => {
          state.showPaletteEditorModal = false;
          if (onSaveDisruptionPalette) await onSaveDisruptionPalette(newList);
          else render();
        },
        onReset: async () => {
          state.showPaletteEditorModal = false;
          if (onResetDisruptionPalette) await onResetDisruptionPalette();
          else render();
        }
      });
    }
  }

  // Dagsstatus-indikator i venstre hjørne
  container.querySelectorAll('.day-check-dot').forEach((dot) => {
    dot.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!dot.dataset.day) return;
      state.dayCheckInfoKey = dot.dataset.day;
      render();
    });
  });
  container.querySelector('#dc-info-close')?.addEventListener('click', () => {
    state.dayCheckInfoKey = null;
    render();
  });
  container.querySelector('#day-check-info-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'day-check-info-modal') {
      state.dayCheckInfoKey = null;
      render();
    }
  });

  // 🏠 Hvad sker der i huset? + Fold/Åbn alle dage
  container.querySelector('#btn-house-pulse')?.addEventListener('click', () => {
    state.showHousePulseModal = true;
    render();
  });
  container.querySelector('#hp-close')?.addEventListener('click', () => {
    state.showHousePulseModal = false;
    render();
  });
  container.querySelector('#house-pulse-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'house-pulse-modal') {
      state.showHousePulseModal = false;
      render();
    }
  });
  container.querySelector('#hp-fold-all')?.addEventListener('click', () => {
    container.querySelectorAll('.hp-collapsible-day').forEach((d) => {
      d.open = false;
    });
  });
  container.querySelector('#hp-open-all')?.addEventListener('click', () => {
    container.querySelectorAll('.hp-collapsible-day').forEach((d) => {
      d.open = true;
    });
  });
  container.querySelectorAll('.btn-hp-jump').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = GROUP_TO_VIEW[btn.dataset.group] || 'idraet';
      state.showHousePulseModal = false;
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
      );
    });
  });

  if (state.editingId) {
    const cancelOrCloseBlockModal = () => {
      if (state.unsavedDraftBlockId && state.editingId === state.unsavedDraftBlockId) {
        state.items = state.items.filter((x) => x.id !== state.unsavedDraftBlockId);
      }
      state.unsavedDraftBlockId = null;
      state.editingId = null;
      clearPendingEditKey();
      render();
    };
    bindVisualScheduleBlockModalEvents({
      container,
      annotatedItems,
      days,
      datesMap,
      semester,
      weekNum,
      GROUP_TO_VIEW,
      getEditingId: () => state.editingId,
      getItems: () => state.items,
      isUnsavedDraft: () =>
        Boolean(state.unsavedDraftBlockId && state.editingId === state.unsavedDraftBlockId),
      clearEditingState: () => {
        state.unsavedDraftBlockId = null;
        state.editingId = null;
        clearPendingEditKey();
      },
      setEditingId: (nextId) => {
        state.unsavedDraftBlockId = null;
        state.editingId = nextId;
      },
      cancelOrCloseBlockModal,
      onEnableSpecialSongs: () => {
        state.showSpecialSongsToggle = true;
      },
      commit,
      onEditInCommonSchedule,
      onCustomizeCommonBlockOnTrack,
      onExcludeCommonBlockOnTrack,
      onRecordScheduleTrash,
      onMoveBlockToIsoDate,
      onSaveLinkedLesson,
      onBlockMoved
    });
  }
}
