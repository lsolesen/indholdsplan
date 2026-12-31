/**
 * Global drag-guard, live drop-ghost, træk-og-slip af brikker, klik-oprettelse og sluttids-resize udskilt fra src/ui/visual-schedule.js.
 */
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import { minutesToTime, snap5, timeToMinutes } from '../domain/schedule-time.js';
import { escapeHtml } from './utils.js';

let activeDragPayload = null;
let lastDragEndTs = 0;

/**
 * @param {Element | null | undefined} ghostEl
 */
function resetDropGhostEl(ghostEl) {
  if (!(ghostEl instanceof HTMLElement)) return;
  ghostEl.classList.add('hidden');
  ghostEl.classList.remove('is-compact-30');
  ghostEl.innerHTML = '';
  ghostEl.removeAttribute('style');
}

if (typeof window !== 'undefined' && !window.__vihGlobalVschedDragGuard) {
  window.__vihGlobalVschedDragGuard = true;
  const forceResetBodyDrag = () => {
    activeDragPayload = null;
    document.body?.classList.remove('is-dragging-vsched');
    document
      .querySelectorAll('.vsched-block.is-being-moved')
      .forEach((el) => el.classList.remove('is-being-moved'));
    document.querySelectorAll('.vsched-drop-col.drag-over').forEach((c) => c.classList.remove('drag-over'));
    document.querySelectorAll('.drop-ghost').forEach((g) => resetDropGhostEl(g));
  };
  window.addEventListener(
    'dragend',
    () => {
      lastDragEndTs = Date.now();
      forceResetBodyDrag();
    },
    true
  );
  window.addEventListener(
    'drop',
    () => {
      lastDragEndTs = Date.now();
      setTimeout(forceResetBodyDrag, 0);
    },
    true
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body?.classList.contains('is-dragging-vsched')) {
      forceResetBodyDrag();
    }
  });
  window.addEventListener(
    'mousedown',
    () => {
      // Sikkerhedsnet: hvis et tidligere træk blev afbrudt udenfor vinduet, må skemabrikker aldrig være låst ved næste klik!
      if (document.body?.classList.contains('is-dragging-vsched')) {
        forceResetBodyDrag();
      }
    },
    true
  );
}

/** @type {HTMLCanvasElement | null} */
let emptyDragCanvas = null;

function getTransparentDragCanvas() {
  if (typeof document === 'undefined') return null;
  if (emptyDragCanvas && document.body.contains(emptyDragCanvas)) return emptyDragCanvas;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  c.id = 'vsched-empty-drag-canvas';
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(c);
  emptyDragCanvas = c;
  return c;
}

/**
 * @param {{
 *   container: any,
 *   state: any,
 *   pxPerHour: any,
 *   mode: any,
 *   readOnly: any,
 *   annotatedItems: any,
 *   onToggleOffDay: any,
 *   onToggleHolidayTeaching: any,
 *   onOpenSpecialDay: any,
 *   onSelectCombinedBlock: any,
 *   onChecklistItemPlaced: any,
 *   onBlockMoved: any,
 *   commit: any,
 *   render: any,
 *   focusModalTitleInput: any
 * }} ctx
 */
export function bindVisualScheduleDragAndResizeEvents({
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
}) {
  const clearLocalDragState = () => {
    activeDragPayload = null;
    document.body.classList.remove('is-dragging-vsched');
    container.querySelectorAll('.vsched-block.is-being-moved').forEach((el) => {
      el.classList.remove('is-being-moved');
    });
    container.querySelectorAll('.drop-ghost').forEach((g) => {
      resetDropGhostEl(g);
    });
    container.querySelectorAll('.vsched-drop-col').forEach((c) => c.classList.remove('drag-over'));
  };

  let isResizingNow = false;

  const computeDroppedStartMin = (colEl, clientY, payload) => {
    const rect = colEl.getBoundingClientRect();
    const grabOffset = payload?.grabOffsetY || 0;
    const relY = Math.max(0, clientY - rect.top - grabOffset);
    const dur = Number(payload?.duration || 90);
    const rawMin = snap5(state.startH * 60 + (relY / pxPerHour) * 60);
    const maxAllowedStart = Math.max(state.startH * 60, state.endH * 60 - Math.min(dur, 60));
    return Math.max(state.startH * 60, Math.min(maxAllowedStart, rawMin));
  };

  const renderLiveDropGhost = (colEl, ghostEl, clientY) => {
    if (!(colEl instanceof HTMLElement) || !(ghostEl instanceof HTMLElement) || !activeDragPayload) return;
    container.querySelectorAll('.vsched-drop-col').forEach((other) => {
      if (other !== colEl) {
        other.classList.remove('drag-over');
        resetDropGhostEl(other.querySelector('.drop-ghost'));
      }
    });
    const dur = Number(activeDragPayload.duration || 90);
    const startMin = computeDroppedStartMin(colEl, clientY, activeDragPayload);
    const endMin = Math.min(24 * 60, startMin + dur);
    const top = ((startMin - state.startH * 60) / 60) * pxPerHour;
    const height = Math.max(22, ((endMin - startMin) / 60) * pxPerHour - 2);
    const timeTxt = `${minutesToTime(startMin)}–${minutesToTime(endMin)}`;
    const titleTxt = String(activeDragPayload.title || '').trim();
    const bg = activeDragPayload.color || '#2563eb';
    const fg = activeDragPayload.textColor || '#ffffff';
    ghostEl.style.top = `${top}px`;
    ghostEl.style.height = `${height}px`;
    ghostEl.style.background = bg;
    ghostEl.style.color = fg;
    ghostEl.classList.toggle('is-compact-30', height < 36);
    if (height < 36) {
      ghostEl.innerHTML = `<div class="vb-compact-line"><span class="vb-compact-time">${escapeHtml(timeTxt)}</span>${titleTxt ? `<span class="vb-compact-title">${escapeHtml(titleTxt)}</span>` : ''}</div>`;
    } else {
      ghostEl.innerHTML = `<div class="vb-head"><span>${escapeHtml(timeTxt)}</span></div>${titleTxt ? `<div class="vb-title">${escapeHtml(titleTxt)}</div>` : ''}`;
    }
    ghostEl.classList.remove('hidden');
  };

  const beginVschedDrag = (e, payload, sourceEl = null) => {
    activeDragPayload = payload;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copyMove';
      try {
        e.dataTransfer.setData('text/plain', JSON.stringify(activeDragPayload));
      } catch {}
      if (typeof e.dataTransfer.setDragImage === 'function') {
        if (payload.kind === 'move') {
          const emptyCanvas = getTransparentDragCanvas();
          if (emptyCanvas) e.dataTransfer.setDragImage(emptyCanvas, 0, 0);
        } else if (sourceEl instanceof HTMLElement) {
          e.dataTransfer.setDragImage(sourceEl, -10, -22);
        }
      }
    }
    const startClientY = e.clientY;
    requestAnimationFrame(() => {
      if (!activeDragPayload) return;
      document.body.classList.add('is-dragging-vsched');
      if (payload.kind === 'move' && sourceEl instanceof HTMLElement) {
        sourceEl.classList.add('is-being-moved');
        const startCol = sourceEl.closest('.vsched-drop-col');
        const startGhost = startCol?.querySelector('.drop-ghost');
        if (startCol instanceof HTMLElement && startGhost instanceof HTMLElement) {
          startCol.classList.add('drag-over');
          renderLiveDropGhost(startCol, startGhost, startClientY);
        }
      }
    });
  };

  container.querySelectorAll('.palette-chip').forEach((chip) => {
    chip.addEventListener('dragstart', (e) => {
      const p = state.allPaletteItems.find((x) => x.id === chip.dataset.pid);
      beginVschedDrag(
        e,
        {
          kind: 'palette',
          pid: chip.dataset.pid,
          title: p?.title || '',
          color: p?.color || '#2563eb',
          textColor: p?.textColor || '#ffffff',
          duration: p?.duration || 90,
          grabOffsetY: 10
        },
        chip
      );
    });
    chip.addEventListener('dragend', clearLocalDragState);
  });

  container.querySelectorAll('.vcol-off-toggle, .vcol-cog-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (onToggleOffDay) onToggleOffDay(btn.dataset.day);
    });
  });

  container.querySelectorAll('.vcol-hol-override').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (onToggleHolidayTeaching) onToggleHolidayTeaching(btn.dataset.day);
    });
  });

  container.querySelectorAll('.btn-jump-specday, .vsched-block.is-projected-specday').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const sdid = el.dataset.swid || el.dataset.sdid;
      if (sdid && onOpenSpecialDay) onOpenSpecialDay(sdid);
    });
  });

  container
    .querySelectorAll('.vsched-block:not(.is-overwritten-base):not(.is-projected-specday)')
    .forEach((blk) => {
      const isInheritedEl =
        blk.classList.contains('is-inherited-common') || blk.classList.contains('is-staff-overlay');
      if (!readOnly && !isInheritedEl) {
        blk.addEventListener('dragstart', (e) => {
          if (isResizingNow || e.target.closest('.vb-resize')) {
            e.preventDefault();
            return;
          }
          const old = state.items.find((x) => x.id === blk.dataset.bid);
          const dur = old ? Math.max(5, timeToMinutes(old.end) - timeToMinutes(old.start)) : 90;
          const blkRect = blk.getBoundingClientRect();
          const grabOffsetY = Math.max(0, Math.min(blkRect.height - 6, e.clientY - blkRect.top));
          beginVschedDrag(
            e,
            {
              kind: 'move',
              bid: blk.dataset.bid,
              title: old?.title || '',
              color: old?.color || '#2563eb',
              textColor: old?.textColor || '#ffffff',
              duration: dur,
              grabOffsetY
            },
            blk
          );
        });
        blk.addEventListener('dragend', clearLocalDragState);
      }
      blk.addEventListener('click', (e) => {
        if (isResizingNow || Date.now() - lastDragEndTs < 120) return;
        if (e.target.closest('.vb-resize')) return;
        e.stopPropagation();
        if (readOnly || blk.classList.contains('is-staff-overlay')) {
          const found = annotatedItems.find((x) => x.id === blk.dataset.bid);
          if (found && typeof onSelectCombinedBlock === 'function') {
            onSelectCombinedBlock(found);
          }
          return;
        }
        if (state.unsavedDraftBlockId && state.unsavedDraftBlockId !== blk.dataset.bid) {
          state.items = state.items.filter((x) => x.id !== state.unsavedDraftBlockId);
          state.unsavedDraftBlockId = null;
        }
        state.editingId = blk.dataset.bid;
        state.showSpecialSongsToggle = false;
        render();
      });
    });

  container.querySelectorAll('.vsched-drop-col').forEach((col) => {
    const ghost = col.querySelector('.drop-ghost');
    let rafId = null;

    col.addEventListener('dragenter', (e) => {
      e.preventDefault();
      if (activeDragPayload && !document.body.classList.contains('is-dragging-vsched')) {
        document.body.classList.add('is-dragging-vsched');
      }
      container.querySelectorAll('.vsched-drop-col.drag-over').forEach((other) => {
        if (other !== col) {
          other.classList.remove('drag-over');
          resetDropGhostEl(other.querySelector('.drop-ghost'));
        }
      });
      col.classList.add('drag-over');
      if (ghost instanceof HTMLElement) {
        renderLiveDropGhost(col, ghost, e.clientY);
      }
    });

    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = activeDragPayload?.kind === 'move' ? 'move' : 'copy';
      }
      if (!col.classList.contains('drag-over')) col.classList.add('drag-over');
      const clientX = e.clientX;
      const clientY = e.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!col.classList.contains('drag-over')) return;
        if (ghost instanceof HTMLElement) {
          renderLiveDropGhost(col, ghost, clientY);
        }
        let scroller = col.parentElement;
        while (scroller && scroller !== container.parentElement) {
          if (scroller.scrollWidth > scroller.clientWidth + 4) {
            const sRect = scroller.getBoundingClientRect();
            if (clientX > sRect.right - 44) scroller.scrollLeft += 16;
            else if (clientX < sRect.left + 44) scroller.scrollLeft -= 16;
            break;
          }
          scroller = scroller.parentElement;
        }
      });
    });

    col.addEventListener('dragleave', (e) => {
      const rel = e.relatedTarget;
      if (!rel || !col.contains(rel)) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        col.classList.remove('drag-over');
        resetDropGhostEl(ghost);
      }
    });

    col.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastDragEndTs = Date.now();

      let payload = activeDragPayload;
      if (!payload) {
        try {
          payload = JSON.parse(e.dataTransfer.getData('text/plain'));
        } catch {
          payload = null;
        }
      }
      const startMin = computeDroppedStartMin(col, e.clientY, payload);
      const day = col.dataset.day;
      clearLocalDragState();
      if (!payload) return;

      if (payload.kind === 'palette') {
        const p = state.allPaletteItems.find((x) => x.id === payload.pid);
        if (!p) return;
        const endMin = Math.min(24 * 60, startMin + Number(p.duration || 90));
        commit([
          ...state.items,
          {
            id: createUniqueScheduleBlockId('blk'),
            day,
            title: p.title,
            keepOnOffDay: true,
            start: minutesToTime(startMin),
            end: minutesToTime(Math.max(startMin + 5, endMin)),
            color: p.color,
            textColor: p.textColor,
            type: p.type,
            ubakPct: p.ubakPct,
            note: '',
            ...(p.staffOnly ? { staffOnly: true } : {}),
            ...(p.isDisruption && !p.staffOnly
              ? { isDisruption: true, parallelWithNormal: false }
              : mode === 'week_override'
                ? { isDisruption: false, parallelWithNormal: true }
                : {}),
            ...(p.checklistId ? { checklistId: p.checklistId } : {})
          }
        ]);
        if (p.checklistId && typeof onChecklistItemPlaced === 'function') {
          onChecklistItemPlaced(p.checklistId, day, minutesToTime(startMin));
        }
      } else if (payload.kind === 'move') {
        const idx = state.items.findIndex((x) => x.id === payload.bid);
        if (idx === -1) return;
        const old = state.items[idx];
        const dur = Math.max(5, timeToMinutes(old.end) - timeToMinutes(old.start));
        const endMin = Math.min(24 * 60, startMin + dur);
        const movedBlock = {
          ...old,
          day,
          ...(old.keepOnOffDay ? { keepOnOffDay: true } : {}),
          start: minutesToTime(startMin),
          end: minutesToTime(Math.max(startMin + 5, endMin))
        };
        const updated = [...state.items];
        updated[idx] = movedBlock;
        if (typeof onBlockMoved === 'function') {
          onBlockMoved(old, movedBlock);
        }
        commit(updated);
      }
    });

    col.addEventListener('click', (e) => {
      if (readOnly || isResizingNow || Date.now() - lastDragEndTs < 120) return;
      if (e.target.closest('.vsched-block, button')) return;
      const rect = col.getBoundingClientRect();
      const relY = Math.max(0, e.clientY - rect.top);
      const startMin = Math.max(
        state.startH * 60,
        Math.min(state.endH * 60 - 30, snap5(state.startH * 60 + (relY / pxPerHour) * 60))
      );
      const newBlk = {
        id: createUniqueScheduleBlockId('blk'),
        day: col.dataset.day,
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

  container.querySelectorAll('.vb-resize').forEach((handle) => {
    handle.addEventListener('dragstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    handle.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const bid = handle.dataset.bid;
      const blkEl = handle.closest('.vsched-block');
      const item = state.items.find((x) => x.id === bid);
      if (!item || !blkEl) return;

      isResizingNow = true;
      const startY = e.clientY;
      const origEndMin = timeToMinutes(item.end);
      const startMin = timeToMinutes(item.start);
      const maxEndMin = Math.max(state.endH * 60, origEndMin);
      let resizeRaf = null;

      const onMove = (ev) => {
        const clientY = ev.clientY;
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = null;
          const deltaMin = snap5(((clientY - startY) / pxPerHour) * 60);
          const newEnd = Math.max(startMin + 5, Math.min(maxEndMin, origEndMin + deltaMin));
          blkEl.style.height = `${Math.max(24, ((newEnd - startMin) / 60) * pxPerHour - 2)}px`;
          const timeLabelEl = blkEl.querySelector('.vb-head span, .vb-compact-time');
          if (timeLabelEl) timeLabelEl.textContent = `${item.start}–${minutesToTime(newEnd)}`;
        });
      };

      const onUp = (ev) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        lastDragEndTs = Date.now();
        setTimeout(() => {
          isResizingNow = false;
        }, 80);
        const deltaMin = snap5(((ev.clientY - startY) / pxPerHour) * 60);
        const newEnd = Math.max(startMin + 5, Math.min(maxEndMin, origEndMin + deltaMin));
        const newBlk = { ...item, end: minutesToTime(newEnd) };
        if (typeof onBlockMoved === 'function') {
          onBlockMoved(item, newBlk);
        }
        commit(state.items.map((x) => (x.id === bid ? newBlk : x)));
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}
