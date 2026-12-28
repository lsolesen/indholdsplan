import { preserveViewportDuring } from './viewport-anchor.js';
/**
 * Rolig 1-linjes fanebjælke til `🌐 Fællesskema` + Spor med nedarvning på Rejseuger & Temauger (src/ui/).
 * - Lynhurtig opløsning uden tunge `JSON.parse(JSON.stringify(...))`-kloninger på hvert klik.
 * - Sporene vises også når brugeren afprøver et Skemaeksempel på Fællesskemaet (sporene arver live fra det valgte Fællesskema-eksempel!).
 * - Spor-indstillinger (ikon, navn, intelligent lærer-multiselect, gendannelse af undtagne fællesmoduler & slet) åbnes roligt via `⚙️ Sporvalg`.
 */

import { computeVisualScheduleStats, normalizeScheduleForColumns } from '../domain/calendar-engine.js';
import {
  buildCombinedAllTracksSchedule,
  buildEffectiveSubTrackSchedule,
  listExcludedCommonBlocks,
  normalizeSpecialWeekSubTracks,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import { escapeHtml, showToast, showUndoToast } from './utils.js';

/** @type {Map<string, string>} swId -> '__common__' | trackId | '__all__' */
const selectedSubTrackBySwId = new Map();
/** @type {Map<string, string>} swId -> blockId to open immediately after switch/customize */
const pendingOpenBlockBySwId = new Map();
/** @type {Set<string>} trackIds where the compact settings drawer is currently expanded */
const openTrackSettingsIds = new Set();

const TRACK_PALETTE_COLORS = ['#0284c7', '#059669', '#d97706', '#7c3aed', '#db2777', '#2563eb'];

function inferTrackIconFromName(rawName) {
  const n = String(rawName || '').toLowerCase();
  if (/cykl|mtb|landevej|bike/.test(n)) return '🚴';
  if (/bold|fodbold|volley|beach|basket|håndbold|padel|tennis/.test(n)) return '🏐';
  if (/løb|tri|maraton|trail/.test(n)) return '🏃';
  if (/svøm|vand|surf|kajak|sup|dyk/.test(n)) return '🏄';
  if (/ski|snowboard|alpin|langrend/.test(n)) return '⛷️';
  if (/vandr|hike|outdoor|friluft|klatr|adventure/.test(n)) return '🥾';
  if (/dans|rytme|yoga|fitness|styrke|cross/.test(n)) return '💃';
  if (/musik|band|kor|sang|lyd/.test(n)) return '🎵';
  if (/kunst|krea|foto|film|medie|teater|scene/.test(n)) return '🎨';
  if (/hjemme/.test(n)) return '🏡';
  return '🎯';
}

function shallowCloneSchedule(list, customDays) {
  const arr = Array.isArray(list) ? list.map((b) => ({ ...b })) : [];
  return customDays ? normalizeScheduleForColumns(arr, customDays) : arr;
}

export function setSelectedSpecialWeekSubTrack(swId, modeOrTrackId, openBlockId = null) {
  if (!swId) return;
  selectedSubTrackBySwId.set(swId, modeOrTrackId || '__common__');
  if (openBlockId) {
    pendingOpenBlockBySwId.set(swId, openBlockId);
  }
}

/**
 * Opretter et nyt spor under et forløb via dialog og skifter direkte til det.
 */
export async function promptAndCreateSubTrack(
  store,
  sw,
  trackCtx,
  onRerender = null,
  entityKind = 'special'
) {
  flushAllPendingSaves();
  const isFirst = !trackCtx?.hasTracks;
  const promptMsg = isFirst
    ? 'Navn på første spor under forløbet (fx "Boldspil" eller "Cykling").\n\nEksisterende moduler bliver liggende i 🌐 Fællesskemaet og nedarves automatisk af alle spor:'
    : 'Navn på nyt spor (fx "Cykling", "Løb & Tri" eller "Musik"):';
  const rawName = prompt(promptMsg);
  if (!rawName || !rawName.trim()) return null;
  const cleanName = rawName.trim();
  const icon = inferTrackIconFromName(cleanName);
  const existingLen = trackCtx?.subTracks?.length || 0;
  const color = TRACK_PALETTE_COLORS[existingLen % TRACK_PALETTE_COLORS.length];
  const addFn =
    entityKind === 'short_course'
      ? store.addShortCourseSubTrack.bind(store)
      : store.addSpecialWeekSubTrack.bind(store);
  const created = await addFn(sw.id, {
    name: cleanName,
    icon,
    color,
    leaders: store.currentUser && !store.isCalendarOnlyUser() ? [store.currentUser.id] : []
  });
  if (created) {
    selectedSubTrackBySwId.set(sw.id, created.id);
    showToast(`${created.icon} Oprettede sporet "${created.name}" (arver fra 🌐 Fællesskema)`);
    if (onRerender) onRerender();
  }
  return created;
}

/**
 * Opløser aktivt spor-kontekst, nedarvet skema og time-/UBAK-statistik for et forløb.
 * Hvis brugeren har valgt et skemaeksempel (`activeProp`) på Fællesskemaet, gives `activeProp.schedule`
 * ind som `rawCommonSchedule`, så både Fællesskemaet og alle spor viser nedarvningen fra eksemplet live!
 */
export function resolveActiveSpecialWeekTrackContext(sw, rawCommonSchedule, customDays = null) {
  const subTracks = normalizeSpecialWeekSubTracks(sw?.subTracks);
  const normCommon = shallowCloneSchedule(rawCommonSchedule, customDays);

  const normTracks = subTracks.map((tr) => ({
    ...tr,
    schedule: shallowCloneSchedule(tr.schedule, customDays)
  }));

  const evalSummary = summarizeSubTracksHoursAndUbak(normCommon, normTracks, (sched) =>
    computeVisualScheduleStats(sched, undefined, null, customDays)
  );

  let storedSel = selectedSubTrackBySwId.get(sw.id) || '__common__';
  if (subTracks.length === 0) {
    storedSel = '__common__';
  } else if (
    storedSel !== '__common__' &&
    storedSel !== '__all__' &&
    !normTracks.some((t) => t.id === storedSel)
  ) {
    storedSel = '__common__';
  }

  /** @type {'common' | 'track' | 'all'} */
  const mode = storedSel === '__all__' ? 'all' : storedSel === '__common__' ? 'common' : 'track';
  const activeSubTrack = mode === 'track' ? normTracks.find((t) => t.id === storedSel) || null : null;

  const editorSchedule =
    mode === 'track' && activeSubTrack
      ? buildEffectiveSubTrackSchedule(normCommon, activeSubTrack)
      : mode === 'all'
        ? buildCombinedAllTracksSchedule(normCommon, normTracks)
        : normCommon;

  const excludedCommonBlocks =
    mode === 'track' && activeSubTrack ? listExcludedCommonBlocks(normCommon, activeSubTrack) : [];

  const initialEditBlockId = pendingOpenBlockBySwId.get(sw.id) || null;
  pendingOpenBlockBySwId.delete(sw.id);

  return {
    hasTracks: normTracks.length > 0,
    mode,
    selectedKey: storedSel,
    subTracks: normTracks,
    activeSubTrack,
    normCommon,
    editorSchedule,
    excludedCommonBlocks,
    evalSummary,
    initialEditBlockId
  };
}

/**
 * Renderer den kompakte 1-linjes spor-vælger (`🌐 Fællesskema` | Spor 1..N | `👁️ Alle samlet`).
 */
export function renderSpecialWeekSubTracksBarHtml(
  sw,
  trackCtx,
  teachersList = [],
  dayColumns = [],
  activeProposalName = ''
) {
  if (!trackCtx.hasTracks) return '';

  const commonNonPauseCnt = trackCtx.normCommon.filter((b) => b.type !== 'pause').length;
  const tMap = new Map((teachersList || []).map((t) => [t.id, t]));
  const dayLabelMap = new Map((dayColumns || []).map((d) => [d.key, d.label]));
  const activeTr = trackCtx.mode === 'track' ? trackCtx.activeSubTrack : null;
  const isSettingsOpen = Boolean(activeTr && openTrackSettingsIds.has(activeTr.id));
  const trLeaderInits = activeTr
    ? activeTr.leaders
        .map((id) => tMap.get(id)?.initials || id)
        .filter(Boolean)
        .join(', ')
    : '';

  return `
    <div class="sw-subtracks-bar is-compact-tracks" data-swid="${escapeHtml(sw.id)}">
      <div class="sw-st-tabs-row">
        <div class="sw-st-tabs" role="tablist" aria-label="Vælg Fællesskema eller spor">
          <button type="button"
                  class="sw-st-tab ${trackCtx.mode === 'common' ? 'active is-common' : ''}"
                  data-sw-subtrack="__common__"
                  title="Fælles program for alle elever (nedarves automatisk af alle ${trackCtx.subTracks.length} spor)">
            <span>🌐 Fællesskema${activeProposalName ? ` (${escapeHtml(activeProposalName)})` : ''}</span>
            <span class="sw-st-meta">${commonNonPauseCnt}</span>
          </button>

          ${trackCtx.evalSummary.trackSummaries
            .map(({ track, ownModuleCount, stats }) => {
              const isAct = trackCtx.activeSubTrack?.id === track.id;
              return `
              <button type="button"
                      class="sw-st-tab ${isAct ? 'active is-track' : ''}"
                      data-sw-subtrack="${escapeHtml(track.id)}"
                      style="--trk-col:${escapeHtml(track.color)};"
                      title="${escapeHtml(track.name)}: ${ownModuleCount} egne moduler + Fællesskema = ${stats.hours} UV-timer (${stats.ubakPct}% UBAK)">
                <span>${escapeHtml(track.icon)} ${escapeHtml(track.name)}</span>
                <span class="sw-st-meta">${stats.hours}t · ${stats.ubakPct}%</span>
              </button>
            `;
            })
            .join('')}

          <button type="button"
                  class="sw-st-tab ${trackCtx.mode === 'all' ? 'active is-all' : ''}"
                  data-sw-subtrack="__all__"
                  title="Vis Fællesskema og alle spor samlet i ét overblik">
            <span>👁️ Alle samlet</span>
          </button>

          <button type="button" class="prop-add-pill btn-add-sw-subtrack" title="Tilføj endnu et spor der nedarver fra Fællesskemaet">
            + Spor
          </button>
        </div>

        <div class="sw-st-right-meta">
          ${
            trackCtx.mode === 'common'
              ? `
            <span class="small muted">Nedarves på ${trackCtx.subTracks.length} spor</span>
          `
              : ''
          }
          ${
            trackCtx.mode === 'all'
              ? `
            <span class="small muted">Klik på et modul for at redigere sporet</span>
          `
              : ''
          }
          ${
            activeTr
              ? `
            ${trLeaderInits ? `<span class="chip" style="margin:0;font-size:.73rem;" title="Ansvarlige lærere på sporet">👤 ${escapeHtml(trLeaderInits)}</span>` : ''}
            ${trackCtx.excludedCommonBlocks.length > 0 ? `<span class="badge badge-warn" title="Antal fællesmoduler undtaget på dette spor">${trackCtx.excludedCommonBlocks.length} undtaget</span>` : ''}
            <button type="button" class="btn btn-sm ${isSettingsOpen ? 'btn-primary' : 'btn-outline'} btn-toggle-swtrk-settings">
              ⚙️ Sporvalg
            </button>
          `
              : ''
          }
        </div>
      </div>

      ${
        activeTr && isSettingsOpen
          ? `
        <div class="sw-st-context-strip is-track">
          <div class="sw-st-track-editor">
            <label class="swtrk-inline-lbl">Ikon
              <input type="text" class="swtrk-icon-inp" value="${escapeHtml(activeTr.icon)}" maxlength="4" aria-label="Spor-ikon" />
            </label>
            <label class="swtrk-inline-lbl">Navn på spor
              <input type="text" class="swtrk-name-inp" value="${escapeHtml(activeTr.name)}" placeholder="Navn på spor..." aria-label="Spor-navn" />
            </label>
            <div class="swtrk-tms-col">
              ${renderTeacherMultiSelectHtml({
                fieldName: 'trackLeaders',
                selectedIds: activeTr.leaders,
                teachers: teachersList,
                label: 'Ansvarlige lærere på sporet',
                placeholder: 'Tilknyt lærere (søg navn/initialer)...',
                compact: true
              })}
            </div>
            <button type="button" class="btn btn-sm btn-danger-outline btn-del-sw-subtrack" style="margin-left:auto;align-self:flex-end;" title="Slet dette spor (Fællesskemaet bevares)">
              🗑 Slet spor
            </button>
          </div>

          ${
            trackCtx.excludedCommonBlocks.length > 0
              ? `
            <div class="sw-st-excluded-row">
              <span class="small muted"><strong>Undtaget fra Fællesskema på dette spor:</strong></span>
              ${trackCtx.excludedCommonBlocks
                .map((eb) => {
                  const dLbl = dayLabelMap.get(eb.day) || eb.day;
                  return `
                  <button type="button" class="chip chip-btn btn-restore-common-blk" data-restore-cbid="${escapeHtml(eb.id)}" style="margin:0;" title="Klik for at gendanne fællesmodulet på dette spor">
                    ↺ ${escapeHtml(dLbl)} ${escapeHtml(eb.start)} ${escapeHtml(eb.title)}
                  </button>
                `;
                })
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      `
          : ''
      }
    </div>
  `;
}

/**
 * Binder alle klik- og redigerings-events på Fællesskema & Spor-baren.
 */
export function bindSpecialWeekSubTracksEvents(
  hostEl,
  store,
  sw,
  trackCtx,
  { onRerender, entityKind = 'special' }
) {
  const isSc = entityKind === 'short_course';
  const updTrack = (tid, patch) =>
    isSc
      ? store.updateShortCourseSubTrack(sw.id, tid, patch, false)
      : store.updateSpecialWeekSubTrack(sw.id, tid, patch, false);
  const restoreBlk = (tid, cbid) =>
    isSc
      ? store.restoreCommonBlockOnShortCourseTrack(sw.id, tid, cbid)
      : store.restoreCommonBlockOnSubTrack(sw.id, tid, cbid);
  const delTrack = (tid) =>
    isSc ? store.deleteShortCourseSubTrack(sw.id, tid) : store.deleteSpecialWeekSubTrack(sw.id, tid);
  if (!hostEl || !sw) return;

  hostEl.querySelectorAll('.btn-add-sw-subtrack').forEach((btn) => {
    if (/** @type {HTMLElement} */ (btn).dataset.boundAddTrk === '1') return;
    /** @type {HTMLElement} */ (btn).dataset.boundAddTrk = '1';
    btn.addEventListener('click', () => {
      promptAndCreateSubTrack(store, sw, trackCtx, onRerender, entityKind);
    });
  });

  const bar = hostEl.querySelector(`.sw-subtracks-bar[data-swid="${sw.id}"]`);
  if (!bar || /** @type {HTMLElement} */ (bar).dataset.boundTrkBar === '1') return;
  /** @type {HTMLElement} */ (bar).dataset.boundTrkBar = '1';

  bar.querySelectorAll('[data-sw-subtrack]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      flushAllPendingSaves();
      const targetKey = /** @type {HTMLElement} */ (tabBtn).dataset.swSubtrack || '__common__';
      selectedSubTrackBySwId.set(sw.id, targetKey);
      if (onRerender) {
        preserveViewportDuring(
          hostEl,
          () => {
            onRerender();
          },
          {
            resolveFocusEl: () => {
              const candidates = hostEl.querySelectorAll(`[data-sw-subtrack]`);
              for (const el of candidates) {
                const b = /** @type {HTMLElement} */ (el);
                if (b.dataset.swSubtrack === targetKey) return b;
              }
              return null;
            }
          }
        );
      }
    });
  });

  if (trackCtx.mode !== 'track' || !trackCtx.activeSubTrack) return;
  const activeTr = trackCtx.activeSubTrack;

  bar.querySelector('.btn-toggle-swtrk-settings')?.addEventListener('click', () => {
    if (openTrackSettingsIds.has(activeTr.id)) openTrackSettingsIds.delete(activeTr.id);
    else openTrackSettingsIds.add(activeTr.id);
    if (onRerender) {
      preserveViewportDuring(hostEl, () => {
        onRerender();
      });
    }
  });

  const iconInp = /** @type {HTMLInputElement | null} */ (bar.querySelector('.swtrk-icon-inp'));
  const nameInp = /** @type {HTMLInputElement | null} */ (bar.querySelector('.swtrk-name-inp'));

  iconInp?.addEventListener('change', async () => {
    const val = iconInp.value.trim() || '🎯';
    await updTrack(activeTr.id, { icon: val });
  });

  nameInp?.addEventListener('change', async () => {
    const val = nameInp.value.trim();
    if (!val) {
      nameInp.value = activeTr.name;
      return;
    }
    await updTrack(activeTr.id, { name: val });
    showToast('Spor-navn opdateret');
  });

  bindTeacherMultiSelects(bar, {
    onChange: async (_field, nextLeaderIds) => {
      await updTrack(activeTr.id, { leaders: nextLeaderIds });
    }
  });

  bar.querySelectorAll('[data-restore-cbid]').forEach((rBtn) => {
    rBtn.addEventListener('click', async () => {
      const cbid = /** @type {HTMLElement} */ (rBtn).dataset.restoreCbid;
      if (!cbid) return;
      await restoreBlk(activeTr.id, cbid);
      showToast('↺ Gendannede fællesmodulet på dette spor');
    });
  });

  bar.querySelector('.btn-del-sw-subtrack')?.addEventListener('click', async () => {
    const ok = confirm(
      `Vil du slette sporet "${activeTr.icon} ${activeTr.name}"?\n\n(🌐 Fællesskemaet og de øvrige spor bevares urørt).`
    );
    if (!ok) return;
    openTrackSettingsIds.delete(activeTr.id);
    selectedSubTrackBySwId.set(sw.id, '__common__');
    const trash = await delTrack(activeTr.id);
    showUndoToast(
      `🗑 Sporet "${activeTr.name}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  });
}
