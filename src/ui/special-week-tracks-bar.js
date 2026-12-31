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
  buildProjectedStaffOverlayBlocks,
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
/** @type {Map<string, boolean>} swId -> show internal booking/staff tracks as background overlay */
const staffOverlayEnabledBySwId = new Map();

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
  if (/booking|intern|lærer|logistik|transport|bane/.test(n)) return '🔒';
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
  entityKind = 'special',
  { defaultStaffOnly = false } = {}
) {
  flushAllPendingSaves();
  const isFirst = !trackCtx?.hasTracks;
  const promptMsg = defaultStaffOnly
    ? 'Navn på internt booking- / lærerspor (vises KUN for lærere og kan lægges som baggrundslag under elevskemaet):'
    : isFirst
      ? 'Navn på første spor under forløbet (fx "Boldspil", "Cykling" eller "Bookinger").\n\nTip: Navngiver du sporet "Bookinger", bliver det automatisk et 🔒 internt lærerspor:'
      : 'Navn på nyt spor (fx "Cykling", "Løb & Tri" eller "Bookinger"):';
  const rawName = prompt(promptMsg, defaultStaffOnly ? 'Bookinger' : '');
  if (!rawName || !rawName.trim()) return null;
  const cleanName = rawName.trim();
  const inferredStaffOnly =
    Boolean(defaultStaffOnly) || /^🔒|\b(booking|bookinger|lærerspor|internt)\b/i.test(cleanName);
  const icon = inferredStaffOnly ? '🔒' : inferTrackIconFromName(cleanName);
  const existingLen = trackCtx?.subTracks?.length || 0;
  const color = inferredStaffOnly
    ? '#475569'
    : TRACK_PALETTE_COLORS[existingLen % TRACK_PALETTE_COLORS.length];
  const addFn =
    entityKind === 'short_course'
      ? store.addShortCourseSubTrack.bind(store)
      : store.addSpecialWeekSubTrack.bind(store);
  const created = await addFn(sw.id, {
    name: cleanName,
    icon,
    color,
    staffOnly: inferredStaffOnly,
    leaders: store.currentUser && !store.isCalendarOnlyUser() ? [store.currentUser.id] : []
  });
  if (created) {
    selectedSubTrackBySwId.set(sw.id, created.id);
    if (inferredStaffOnly) {
      staffOverlayEnabledBySwId.set(sw.id, true);
      showToast(`🔒 Oprettede internt booking-/lærerspor "${created.name}" (skjult for elever)`);
    } else {
      showToast(`${created.icon} Oprettede sporet "${created.name}" (arver fra 🌐 Fællesskema)`);
    }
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
  const hasAnyStudentTrack = normTracks.some((t) => !t.staffOnly);
  if (subTracks.length === 0) {
    storedSel = '__common__';
  } else if (storedSel === '__all__' && !hasAnyStudentTrack) {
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

  const staffTracks = normTracks.filter((t) => t.staffOnly);
  const studentTracks = normTracks.filter((t) => !t.staffOnly);
  const staffOverlayBlocks =
    staffTracks.length > 0 && !(mode === 'track' && activeSubTrack?.staffOnly)
      ? buildProjectedStaffOverlayBlocks(staffTracks)
      : [];
  const showStaffOverlay = Boolean(staffOverlayEnabledBySwId.get(sw.id));

  const editorSchedule =
    mode === 'track' && activeSubTrack
      ? buildEffectiveSubTrackSchedule(normCommon, activeSubTrack)
      : mode === 'all'
        ? buildCombinedAllTracksSchedule(normCommon, normTracks, { includeStaffTracks: false })
        : normCommon;

  const excludedCommonBlocks =
    mode === 'track' && activeSubTrack && !activeSubTrack.staffOnly
      ? listExcludedCommonBlocks(normCommon, activeSubTrack)
      : [];

  const initialEditBlockId = pendingOpenBlockBySwId.get(sw.id) || null;
  pendingOpenBlockBySwId.delete(sw.id);

  return {
    hasTracks: normTracks.length > 0,
    hasStudentTracks: studentTracks.length > 0,
    hasStaffTracks: staffTracks.length > 0,
    staffTracks,
    staffOverlayBlocks,
    staffOverlayCount: staffOverlayBlocks.length,
    showStaffOverlay,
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
 * Bygger valgmuligheder til sporskifteren i fuldskærms-visningen (`⛶`), når et forløb har flere spor.
 * @param {ReturnType<typeof resolveActiveSpecialWeekTrackContext> | null | undefined} trackCtx
 * @returns {Array<{ id: string, label: string, active: boolean }>}
 */
export function buildPresentationSubTrackOptions(trackCtx) {
  if (!trackCtx || !trackCtx.hasTracks) return [];
  const opts = [
    {
      id: '__common__',
      label: '🌐 Fællesskema',
      active: trackCtx.mode === 'common'
    },
    ...trackCtx.subTracks.map((tr) => ({
      id: tr.id,
      label: `${tr.staffOnly && !String(tr.icon || '').includes('🔒') ? '🔒 ' : ''}${tr.icon} ${tr.name}`,
      active: trackCtx.mode === 'track' && trackCtx.activeSubTrack?.id === tr.id
    }))
  ];
  if (trackCtx.hasStudentTracks) {
    opts.push({
      id: '__all__',
      label: '👁️ Alle samlet',
      active: trackCtx.mode === 'all'
    });
  }
  return opts;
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

  const studentTrackCount = trackCtx.subTracks.filter((t) => !t.staffOnly).length;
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
  const commonTitle =
    studentTrackCount > 0
      ? `Fælles program for alle elever (nedarves automatisk på ${studentTrackCount} elev-spor)`
      : 'Hovedskema / fælles program for eleverne';

  return `
    <div class="sw-subtracks-bar is-compact-tracks" data-swid="${escapeHtml(sw.id)}">
      <div class="sw-st-tabs-row">
        <div class="sw-st-tabs" role="tablist" aria-label="Vælg Fællesskema eller spor">
          <button type="button"
                  class="sw-st-tab ${trackCtx.mode === 'common' ? 'active is-common' : ''}"
                  data-sw-subtrack="__common__"
                  title="${escapeHtml(commonTitle)}">
            <span>🌐 Fællesskema${activeProposalName && trackCtx.mode !== 'common' ? ` (${escapeHtml(activeProposalName)})` : ''}</span>
          </button>

          ${trackCtx.evalSummary.trackSummaries
            .map(({ track, ownModuleCount, stats }) => {
              const isAct = trackCtx.activeSubTrack?.id === track.id;
              const tabTitle = track.staffOnly
                ? `🔒 Internt lærerspor / Bookinger (${track.name}): ${ownModuleCount} punkter — kun synligt for lærere`
                : `${track.name}: ${ownModuleCount} egne moduler + Fællesskema = ${stats.hours} UV-timer (${stats.ubakPct}% UBAK)`;
              return `
              <button type="button"
                      class="sw-st-tab ${isAct ? 'active is-track' : ''} ${track.staffOnly ? 'is-staff-track' : ''}"
                      data-sw-subtrack="${escapeHtml(track.id)}"
                      style="--trk-col:${escapeHtml(track.color)};"
                      title="${escapeHtml(tabTitle)}">
                <span>${track.staffOnly && !String(track.icon || '').includes('🔒') ? '🔒 ' : ''}${escapeHtml(track.icon)} ${escapeHtml(track.name)}</span>
              </button>
            `;
            })
            .join('')}

          ${
            studentTrackCount > 0
              ? `
            <button type="button"
                    class="sw-st-tab ${trackCtx.mode === 'all' ? 'active is-all' : ''}"
                    data-sw-subtrack="__all__"
                    title="Vis Fællesskema og alle elev-spor samlet i ét overblik">
              <span>👁️ Alle samlet</span>
            </button>
          `
              : ''
          }

          <button type="button" class="prop-add-pill btn-add-sw-subtrack" title="Tilføj et spor (fx Boldspil, Cykling eller Bookinger)">
            + Spor
          </button>
        </div>

        <div class="sw-st-right-meta">
          ${
            trackCtx.mode === 'common' && studentTrackCount > 0
              ? `
            <span class="small muted">Nedarves på ${studentTrackCount} elev-spor</span>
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
            ${activeTr.staffOnly ? '<span class="badge badge-neutral" style="background:#334155;color:#fff;" title="Vises aldrig på Elev-QR og tæller ikke med i elevtimetal/UBAK">🔒 Kun lærere</span>' : ''}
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
            <label class="checkbox-line small" style="align-self:flex-end;margin:0 0 .35rem .35rem;white-space:nowrap;" title="Internt booking-/lærerspor: Skjules helt for elever på QR-links, arver ikke måltider/fællesmoduler, tæller ikke i UBAK og kan vises som baggrundslag under elevskemaet.">
              <input type="checkbox" class="swtrk-staffonly-chk" ${activeTr.staffOnly ? 'checked' : ''} />
              <span>🔒 Kun for lærere (internt booking-spor)</span>
            </label>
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
  const staffOnlyChk = /** @type {HTMLInputElement | null} */ (bar.querySelector('.swtrk-staffonly-chk'));

  staffOnlyChk?.addEventListener('change', async () => {
    const isStaff = Boolean(staffOnlyChk.checked);
    const patch = {
      staffOnly: isStaff,
      ...(isStaff && activeTr.icon === '🎯' ? { icon: '🔒', color: '#475569' } : {})
    };
    if (isStaff) staffOverlayEnabledBySwId.set(sw.id, true);
    await updTrack(activeTr.id, patch);
    showToast(
      isStaff
        ? '🔒 Sporet er nu et internt booking-/lærerspor (skjult for elever)'
        : '🌐 Sporet er nu et almindeligt elev-spor med nedarvning'
    );
  });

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
