import { parseSongsList, songbookService } from '../data/songbook-service.js';
import {
  computeVisualScheduleStats,
  evaluateDayViggoStatus,
  formatChecklistWeekSpanShort,
  formatDanishDate,
  formatShortDayMonth,
  getWeekDatesMap,
  normalizeScheduleForColumns,
  resolveScheduleBlockLink
} from '../domain/calendar-engine.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import {
  BLOCK_COLOR_SWATCHES,
  DAYS_5,
  DAYS_7,
  DISRUPTION_PALETTE,
  NORMAL_PALETTE,
  SPECIAL_WEEK_PALETTE,
  TIMELINE_CONFIG
} from '../domain/schedule-palette.js';
import { minutesToTime, snap15, timeToMinutes } from '../domain/schedule-time.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { bindPaletteEditorLogic } from './palette-editor.js';
import { bindRichEditors, createCompactNoteEditorHtml } from './rich-editor.js';
import { bindScheduleImportModalLogic, renderScheduleImportModalHtml } from './schedule-import-modal.js';
import { renderScheduleListViewHtml } from './schedule-list-view.js';
import {
  renderDayCheckInfoModal,
  renderHousePulseModal,
  renderPresentationOverlayHtml
} from './schedule-overlays.js';
import { openBrandedWeekPrint } from './schedule-print.js';
import { bindMultiSongPickers, renderMultiSongPickerHtml } from './song-picker.js';
import { escapeHtml, fdStr, showToast, showUndoToast } from './utils.js';

let activeDragPayload = null;
let lastDragEndTs = 0;
/** @type {Record<string, boolean>} */
const paletteSectionOpenState = {
  checklist: true,
  disruptions: true,
  special: true,
  normal_extra: false,
  normal_base: true
};

if (typeof window !== 'undefined' && !window.__vihGlobalVschedDragGuard) {
  window.__vihGlobalVschedDragGuard = true;
  const forceResetBodyDrag = () => {
    activeDragPayload = null;
    document.body?.classList.remove('is-dragging-vsched');
    document.querySelectorAll('.vsched-drop-col.drag-over').forEach((c) => c.classList.remove('drag-over'));
    document.querySelectorAll('.drop-ghost:not(.hidden)').forEach((g) => g.classList.add('hidden'));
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

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

function buildEditorBlockHoverHint(b, link, hasOverwrites) {
  if (b._isInheritedCommon) {
    return `🌐 Fællesskema: ${b.title} (${b.start}–${b.end}) — Klik for at tilpasse eller undtage på dette spor`;
  }
  if (b._fromSubTrackId) {
    return `${b._fromSubTrackIcon || '🎯'} ${b._fromSubTrackName}: ${b._origTitle || b.title} (${b.start}–${b.end}) — Klik for at åbne sporet`;
  }
  if (b._fromSpecialDayId) {
    return `${b._fromSpecialDayTitle}: ${b.title} (${b.start}–${b.end}) — Klik for at redigere forløbets detailplan`;
  }
  const base = `${b.title} (${b.start}–${b.end})`;
  if (hasOverwrites) {
    const names = [...new Set(b._overwrites.map((o) => o.title))].join(', ');
    return `${base} — Aflyser: ${names}`;
  }
  if (link?.kind === 'single') {
    const les = link.lesson;
    if (les?.cancelled) return `${base} — Aflyst`;
    return `${base} — ${les?.title || 'Klik for at planlægge dagens indhold'}`;
  }
  if (link?.kind === 'parallel') {
    const plannedCnt = link.items.filter(
      (it) => it.lesson && (it.lesson.title || '').trim() && !it.lesson.cancelled
    ).length;
    return `${base} — Klik for at se dagens ${link.items.length} hold (${plannedCnt}/${link.items.length} har emne)`;
  }
  return base;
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
    onToggleOffDay = null,
    onToggleHolidayTeaching = null,
    onOpenSpecialDay = null,
    onOpenCentralDayTypes = null,
    onNavigateWeek = null,
    onChange = null,
    scheduleNotesHtml = '',
    scheduleNoteConfig = null,
    onAfterRender = null,
    extraActionsHtml = '',
    contextBadge = '',
    contextTone = 'live',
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
  let items = normalizeScheduleForColumns(
    (schedule || []).map((b) => ({ ...b })),
    customDays
  );
  let editingId = initialEditBlockId || null;
  let viewLayout = 'grid'; // 'grid' (standard som nu) | 'list' (dag-for-dag listevisning)
  let showListPauses = true;
  let showHousePulseModal = false;
  let showSpecialSongsToggle = false;
  let dayCheckInfoKey = null;
  let showPresentationModal = false;
  let showPaletteEditorModal = false;
  let showScheduleImportModal = false;
  let presentationZoom = 'fit'; // 'fit' | 'large' | 'xlarge'
  const pxPerHour = TIMELINE_CONFIG.pixelPerHour;
  let startH = TIMELINE_CONFIG.startHour;
  let endH = TIMELINE_CONFIG.endHour;

  const datesMap =
    Array.isArray(customDays) && customDays.length > 0
      ? Object.fromEntries(customDays.map((c) => [c.key, c.isoDate]))
      : semester && weekNum
        ? getWeekDatesMap(semester, weekNum)
        : null;
  const holidayMap = new Map(((semester && semester.holidays) || []).map((h) => [h.date, h.name]));
  const teacherMap = new Map((teachersList || []).map((t) => [t.id, t]));

  const checklistChips = (weekChecklistItems || []).map((c, i) => {
    const spanTxt = formatChecklistWeekSpanShort(c);
    return {
      id: `chk_chip_${i}`,
      checklistId: c.id,
      isDisruption: true,
      spanBadge: spanTxt,
      title: `📌 ${c.title}`,
      cleanTitle: c.title,
      color: '#ec4899',
      textColor: '#ffffff',
      duration: 60,
      type: 'samvaer',
      ubakPct: 80
    };
  });

  const getActiveDisruptionList = () => {
    const src =
      Array.isArray(disruptionPalette) && disruptionPalette.length > 0
        ? disruptionPalette
        : Array.isArray(window.__vihSettings?.customDisruptionPalette) &&
            window.__vihSettings.customDisruptionPalette.length > 0
          ? window.__vihSettings.customDisruptionPalette
          : DISRUPTION_PALETTE;
    return src.map((d) => ({ defaultStart: '10:00', quickOnOffDay: false, ...d, isDisruption: true }));
  };
  let taggedDisruptions = getActiveDisruptionList();
  let allPaletteItems = [...NORMAL_PALETTE, ...taggedDisruptions, ...SPECIAL_WEEK_PALETTE, ...checklistChips];

  function chipHtml(p) {
    return `
      <div class="palette-chip" draggable="true" data-pid="${escapeHtml(p.id)}" style="background:${p.color};color:${p.textColor};" title="${escapeHtml(p.title)}${p.spanBadge ? ' (' + p.spanBadge + ')' : ''}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.title)}</span>
        <span class="palette-dur">${p.spanBadge ? escapeHtml(p.spanBadge) : `${p.duration}m`}</span>
      </div>
    `;
  }

  function renderPaletteSectionHtml(secKey, secTitle, chipsArr, extraActionHtml = '') {
    if (!chipsArr.length) return '';
    const isOpen = paletteSectionOpenState[secKey] !== false;
    return `
      <details class="pal-sec" data-pal-sec="${escapeHtml(secKey)}" ${isOpen ? 'open' : ''}>
        <summary class="pal-sec-summary">
          <span class="vsched-palette-title" style="margin:0;">${escapeHtml(secTitle)} (${chipsArr.length})</span>
          <span class="pal-sec-right">
            ${extraActionHtml}
            <span class="summary-chevron is-sm" aria-hidden="true"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </span>
        </summary>
        <div class="pal-sec-body">
          ${chipsArr.map(chipHtml).join('')}
        </div>
      </details>
    `;
  }

  function renderPaletteHtml() {
    if (mode === 'special') {
      return `
        <div class="vsched-palette">
          ${renderPaletteSectionHtml('checklist', 'Ugens tjekliste', checklistChips)}
          ${renderPaletteSectionHtml('special', 'Rejse- & Temabrikker', SPECIAL_WEEK_PALETTE)}
          ${renderPaletteSectionHtml('normal_extra', 'Normale fagblokke', NORMAL_PALETTE)}
        </div>
      `;
    }
    if (mode === 'week_override') {
      const editBtn = onSaveDisruptionPalette
        ? '<button type="button" class="pal-edit-link-btn btn-open-pal-editor" title="Tilpas dine hurtig-indslag og brikker">✎ Tilpas</button>'
        : '';
      return `
        <div class="vsched-palette">
          ${renderPaletteSectionHtml('checklist', 'Ugens tjekliste', checklistChips)}
          ${renderPaletteSectionHtml('disruptions', 'Forstyrrelser & Indslag', taggedDisruptions, editBtn)}
          ${renderPaletteSectionHtml('normal_extra', 'Normale fagblokke', NORMAL_PALETTE)}
        </div>
      `;
    }
    return `
      <div class="vsched-palette">
        ${renderPaletteSectionHtml('normal_base', 'Fagblokke (Normaluge)', NORMAL_PALETTE)}
      </div>
    `;
  }

  const inheritedSeedBlocks = items.filter((x) => x._isInheritedCommon);

  function commit(newItems) {
    const cleanOwn = stripInheritedBlocksForTrackSave(newItems);
    items = [...inheritedSeedBlocks, ...cleanOwn];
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
    const effBase = mode === 'week_override' ? baseSchedule : null;
    const effWeekObj =
      mode === 'week_override'
        ? weekObj ||
          (semester && weekNum ? (semester.weeks || []).find((w) => w.week === Number(weekNum)) : null)
        : null;
    taggedDisruptions = getActiveDisruptionList();
    allPaletteItems = [...NORMAL_PALETTE, ...taggedDisruptions, ...SPECIAL_WEEK_PALETTE, ...checklistChips];
    const quickOffDayItems = taggedDisruptions.filter((p) => p.quickOnOffDay);

    const stats = computeVisualScheduleStats(
      items,
      ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'],
      effBase,
      customDays,
      semester,
      effWeekObj
    );
    const annotatedItems = stats.annotated;
    const dayStatusMap = stats.dayStatusMap || {};

    // Beregn Viggo-status pr. dag (vises KUN på dage der afviger fra standard-grundskemaet!)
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

    // Udvid automatisk tidslinjen hvis en rejse/temauge har nat- eller sen-aften moduler (fx kl. 04:00 afrejse til La Santa)
    startH = TIMELINE_CONFIG.startHour;
    endH = TIMELINE_CONFIG.endHour;
    for (const b of annotatedItems) {
      if (b._isOverwritten) continue;
      const sm = timeToMinutes(b.start);
      const em = timeToMinutes(b.end);
      if (sm < startH * 60) startH = Math.max(0, Math.floor(sm / 60));
      if (em > endH * 60) endH = Math.min(24, Math.ceil(em / 60));
    }
    const totalHeight = (endH - startH) * pxPerHour;
    const hoursArr = [];
    for (let h = startH; h <= endH; h++) hoursArr.push(h);

    const ownEditableBlocks = stripInheritedBlocksForTrackSave(items);
    const canClearNow = Boolean(!readOnly && allowClearSchedule && ownEditableBlocks.length > 0);
    const effContextBadge =
      contextBadge ||
      (mode === 'base'
        ? '🗓️ Grundskema'
        : mode === 'week_override'
          ? '✓ Gældende ugeskema'
          : '✓ Gældende skema');

    const activeMenuItems = [
      ...(Array.isArray(moreMenuItems) ? moreMenuItems.filter(Boolean) : []),
      ...(!readOnly
        ? [
            {
              id: '__open_text_import__',
              dividerBefore: (Array.isArray(moreMenuItems) ? moreMenuItems.filter(Boolean).length : 0) > 0,
              label: '📋 Importér / Eksportér tekst (AI)...',
              sub: 'Indsæt skema fra billede/AI eller redigér som tekst'
            }
          ]
        : []),
      ...(canClearNow
        ? [
            {
              id: '__clear_schedule__',
              label: '🧹 Tøm skemaet helt',
              sub: `Fjerner alle ${ownEditableBlocks.length} egne moduler i dette skema`,
              danger: true
            }
          ]
        : [])
    ];

    topSlot.innerHTML = `
      <div class="vsched-header-box">
        <div class="vsched-header-top">
          <div class="vsched-context-id">
            <span class="vsched-ctx-badge is-${escapeHtml(contextTone)}">${escapeHtml(effContextBadge)}</span>
            <strong class="vsched-ctx-title">${escapeHtml(title)}</strong>
          </div>

          <div class="vsched-utility-corner">
            ${extraActionsHtml}
            ${
              semester && weekNum && mode === 'week_override'
                ? `
              <button type="button" class="btn btn-outline btn-sm" id="btn-house-pulse" title="Se dagens og ugens aktiviteter på tværs af huset">🏠 I huset</button>
            `
                : ''
            }
            <div class="seg-group vsched-view-toggle" role="group" aria-label="Skift mellem skema- og listevisning">
              <button type="button" class="seg-btn btn-vsched-layout ${viewLayout === 'grid' ? 'active' : ''}" data-vlayout="grid" title="Vis som klassisk tidsskema">▦ Skema</button>
              <button type="button" class="seg-btn btn-vsched-layout ${viewLayout === 'list' ? 'active' : ''}" data-vlayout="list" title="Vis som overskuelig dag-for-dag liste">☰ Liste</button>
            </div>
            <button type="button" class="btn btn-outline btn-sm" id="btn-vsched-print" title="Udskriv skema (A4)">🖨 Print</button>
            <button type="button" class="btn btn-outline btn-sm vsched-fullscreen-corner-btn" id="btn-vsched-present" title="Fuldskærm / Lærermøde-visning" aria-label="Åbn i fuldskærm">⛶</button>
            ${
              activeMenuItems.length > 0
                ? `
              <div class="more-menu-wrap" id="vsched-more-menu-wrap">
                <button type="button" class="btn btn-outline btn-sm" id="btn-vsched-more-trigger" title="Skabeloner, skemaeksempler, spor og rydning" aria-label="Flere skemavalg">⋯</button>
                <div class="more-menu-dropdown is-right hidden" id="vsched-more-dropdown">
                  ${activeMenuItems
                    .map(
                      (mi, idx) => `
                    ${mi.dividerBefore ? '<div class="more-menu-sep"></div>' : ''}
                    <button type="button" class="more-menu-item btn-vsched-more-item ${mi.danger ? 'is-danger-item' : ''}" data-midx="${idx}">
                      <span>${escapeHtml(mi.label)}</span>
                      ${mi.sub ? `<small>${escapeHtml(mi.sub)}</small>` : ''}
                    </button>
                  `
                    )
                    .join('')}
                </div>
              </div>
            `
                : ''
            }
          </div>
        </div>

        <div class="vsched-stats-strip">
          <div class="vsched-stats">
            <span class="vstat ${stats.hours >= 21 ? 'ok' : 'warn'}"><strong>${stats.hours}</strong> UV-timer</span>
            <span class="vstat"><strong>${stats.samvaerHours}</strong> t. pæd. samvær</span>
            <span class="vstat ${stats.ubakPct >= 50 ? 'ok' : ''}"><strong>${stats.ubakPct}%</strong> UBAK (${stats.ubakHours} t.)</span>
            <span class="vstat ${stats.daysCount >= 5 ? 'ok' : 'warn'}" title="Mindst 2 afsnit på forskellige sider af et hovedmåltid"><strong>${stats.daysCount}</strong> hele dage</span>
            ${
              viggoEntriesForWeek.length > 0 && onBatchViggoWeek
                ? `
              <button type="button" class="vstat vstat-viggo-btn ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-all-synced' : ''}" id="btn-viggo-week-batch" title="Klik for at markere alle ${viggoEntriesForWeek.length} tilpassede dage som lagt i Viggo (eller nulstille)">
                <span class="viggo-mini-dot ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-synced' : 'is-pending'}"></span>
                Viggo: <strong>${viggoSyncedCount}/${viggoEntriesForWeek.length}</strong>${viggoSyncedCount === viggoEntriesForWeek.length ? ' ✓' : ''}
              </button>
            `
                : ''
            }
          </div>
        </div>

        ${
          !readOnly &&
          ownEditableBlocks.length === 0 &&
          Array.isArray(emptyStarterActions) &&
          emptyStarterActions.length > 0
            ? `
          <div class="vsched-empty-starter">
            <span class="small"><strong>Kom hurtigt i gang med dette skema:</strong> Træk brikker ind fra venstre, klik i en kolonne — eller start med:</span>
            <div class="vsched-es-btns">
              ${emptyStarterActions
                .map(
                  (sa, idx) => `
                <button type="button" class="btn btn-sm ${sa.primary ? 'btn-primary' : 'btn-outline'} btn-vsched-starter-act" data-sidx="${idx}" title="${escapeHtml(sa.hint || '')}">
                  ${escapeHtml(sa.label)}
                </button>
              `
                )
                .join('')}
              <button type="button" class="btn btn-sm btn-outline" id="btn-vsched-open-import-empty" title="Indsæt skema som tekst eller kopiér AI-prompt til at aflæse et billede/PDF af skemaet">
                📋 Indsæt fra tekst / AI
              </button>
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;

    const hidePalette = viewLayout === 'list' || readOnly;
    palSlot.innerHTML = hidePalette ? '' : renderPaletteHtml();
    palSlot.classList.toggle('hidden', hidePalette);
    mainEl?.classList.toggle('is-no-palette', hidePalette);

    if (viewLayout === 'list') {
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
        showPauses: showListPauses,
        readOnly,
        isPresentation: false,
        showCog: Boolean(mode === 'week_override' && onToggleOffDay)
      });
    } else {
      gridSlot.innerHTML = `
          <div class="vsched-grid-scroll">
            <div class="vsched-grid-head" style="grid-template-columns: 42px repeat(${days.length}, minmax(${days.length > 5 ? 120 : 130}px, 1fr));">
              <div class="vsched-corner">Tid</div>
              ${days
                .map((d, dIdx) => {
                  const dc = stats.dayChecks[d.key] || {
                    morning: false,
                    afternoon: false,
                    evening: false,
                    count: 0,
                    fullDay: false
                  };
                  const iso = datesMap ? datesMap[d.key] : '';
                  const holName = iso ? holidayMap.get(iso) : '';
                  const dSt = dayStatusMap[d.key];
                  const isOff = dSt?.kind === 'off_day';
                  const isAlt = dSt?.kind === 'alt_program';
                  const isHolClosed = dSt?.kind === 'holiday';
                  const isSpecDay = dSt?.kind === 'special_day';

                  const isStartCol =
                    travelMeta?.startTime &&
                    ((travelMeta.startDate && iso === travelMeta.startDate) ||
                      (!travelMeta.startDate && dIdx === 0));
                  const isEndCol =
                    travelMeta?.endTime &&
                    ((travelMeta.endDate && iso === travelMeta.endDate) ||
                      (!travelMeta.endDate && dIdx === days.length - 1));

                  // Vis KUN advarsel (!) hvis dagen er en aktiv undervisningsdag der mangler skemabrikker før/efter måltider (ingen grøn ✓ når alt er i orden!)
                  const showMealWarn = !dc.fullDay && !isHolClosed && !isOff;
                  const warnTitle = `Advarsel: Kun ${dc.count}/2 krævede måltidssider (før/efter måltid) har skemabrikker på ${d.label} — klik for forklaring`;

                  const showCog = mode === 'week_override' && onToggleOffDay && !isSpecDay;
                  const cogActive = Boolean(isOff || isAlt || (holName && !isHolClosed));
                  const vInfo = viggoByDay[d.key];
                  const showViggo = Boolean(vInfo && vInfo.showDot);

                  return `<div class="vsched-col-head ${isHolClosed || isOff ? 'is-holiday-col' : ''} ${isSpecDay || isAlt ? 'is-specday-col' : ''}">
                  <div class="vcol-clean-header ${showCog ? 'has-cog' : ''}">
                    ${
                      showMealWarn || showViggo
                        ? `
                      <span class="vcol-badges-inline">
                        ${showMealWarn ? `<button type="button" class="day-check-dot is-warn" data-day="${d.key}" title="${escapeHtml(warnTitle)}">!</button>` : ''}
                        ${
                          showViggo
                            ? (
                                () => {
                                  const vCls =
                                    vInfo.status === 'synced'
                                      ? 'is-synced'
                                      : vInfo.status === 'changed'
                                        ? 'is-changed'
                                        : 'is-pending';
                                  const vTip =
                                    vInfo.status === 'synced'
                                      ? `✓ Lagt i Viggo${vInfo.record?.by ? ' (' + vInfo.record.by + ')' : ''} — klik for at fjerne markering`
                                      : vInfo.status === 'changed'
                                        ? '⚠️ Skemaet på dagen er ændret efter det blev lagt i Viggo — klik for at bekræfte opdateret i Viggo'
                                        : 'Mangler i Viggo (særlig tilrettelse på dagen) — klik når dagen er lagt i Viggo';
                                  return `<button type="button" class="viggo-day-dot ${vCls}" data-vkey="${escapeHtml(vInfo.viggoKey)}" data-vsig="${escapeHtml(vInfo.sig)}" title="${escapeHtml(vTip)}">V</button>`;
                                }
                              )()
                            : ''
                        }
                      </span>
                    `
                        : ''
                    }
                    <span class="vcol-day-label">${escapeHtml(d.label)}</span>
                    ${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
                    ${
                      showCog
                        ? `
                      <button type="button" class="vcol-cog-btn vcol-cog-float ${cogActive ? 'is-active' : ''}" data-day="${d.key}" title="Indstil dagstype (Normaldag, Alternativt program, Fridag eller Helligdags-override)">⚙️</button>
                    `
                        : ''
                    }
                  </div>
                  ${isStartCol ? `<div class="vcol-travel-tag is-start" title="Start / Afrejse kl. ${escapeHtml(travelMeta.startTime)}">🛫 Start ${escapeHtml(travelMeta.startTime)}</div>` : ''}
                  ${isEndCol ? `<div class="vcol-travel-tag is-end" title="Slut / Hjemkomst kl. ${escapeHtml(travelMeta.endTime)}">🛬 Slut ${escapeHtml(travelMeta.endTime)}</div>` : ''}
                  ${
                    isHolClosed
                      ? `
                    <div class="vcol-holiday-tag" title="${escapeHtml(holName)} (Undervisningsfri — klik ⚙️ i hjørnet for evt. override)">
                      <span>🎉 ${escapeHtml(holName)}</span>
                    </div>
                  `
                      : holName
                        ? `
                    <div class="vcol-holiday-tag" style="background:#dcfce7;color:#166534;" title="Helligdag med aktivt skema (klik ⚙️ i hjørnet for at lukke dagen igen)">
                      <span>🎉 ${escapeHtml(holName)} (UV aktiv)</span>
                    </div>
                  `
                        : ''
                  }
                  ${isAlt ? `<div class="vcol-altprog-tag" title="Normalfag udgår — eleverne har alternativt program">🔄 ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isOff ? `<div class="vcol-offday-tag" title="Undervisningsfri / Restitutionsdag">🏖️ ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isSpecDay ? `<button type="button" class="vcol-specday-tag btn-jump-specday" data-swid="${escapeHtml(dSt.specialWeekId)}" title="Klik for at redigere ${escapeHtml(dSt.label)}">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)} ↗</button>` : ''}
                </div>`;
                })
                .join('')}
            </div>

            <div class="vsched-grid-body" style="grid-template-columns: 42px repeat(${days.length}, minmax(${days.length > 5 ? 120 : 130}px, 1fr)); height:${totalHeight}px;">
              <div class="vsched-hours-col">
                ${hoursArr
                  .slice(0, -1)
                  .map(
                    (h) =>
                      `<div class="vsched-hour-label" style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`
                  )
                  .join('')}
              </div>

              ${days
                .map((d) => {
                  const dayBlocks = annotatedItems.filter(
                    (b) => b.day === d.key && !b._isOverwritten && !b._underDisruptionMeal
                  );
                  const dayLayoutMap = computeDayBlocksSideBySideLayout(dayBlocks);
                  const nonPauseBlocks = dayBlocks.filter((b) => b.type !== 'pause');
                  const dSt = dayStatusMap[d.key];
                  const isClosedDay = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
                  const isAltDay = dSt?.kind === 'alt_program';
                  return `
                  <div class="vsched-drop-col ${isClosedDay ? 'is-holiday-drop' : ''}" data-day="${d.key}" style="height:${totalHeight}px;">
                    ${hoursArr
                      .slice(0, -1)
                      .map(() => `<div class="vsched-grid-line" style="height:${pxPerHour}px;"></div>`)
                      .join('')}
                    ${(() => {
                      if (isClosedDay && dayBlocks.length === 0) {
                        return `
                          <div class="vsched-closed-day-card">
                            <div class="vcdc-icon">${dSt.kind === 'holiday' ? '🎉' : '🏖️'}</div>
                            <div class="vcdc-title">${escapeHtml(dSt.label)}</div>
                            <div class="vcdc-sub">Undervisningsfri</div>
                            ${dSt.kind === 'off_day' && onToggleOffDay ? `<button type="button" class="btn btn-sm btn-outline vcol-off-toggle" data-day="${d.key}" style="margin-top:.45rem;font-size:.71rem;pointer-events:auto;">↺ Genåbn normaldag</button>` : ''}
                          </div>
                        `;
                      }
                      if (isAltDay && nonPauseBlocks.length === 0) {
                        return `
                          <div class="vsched-closed-day-card is-alt-card">
                            <div class="vcdc-icon">🔄</div>
                            <div class="vcdc-title">${escapeHtml(dSt.label)}</div>
                            <div class="vcdc-sub">Alternativt program (træk brikker ind fra venstre)</div>
                          </div>
                        `;
                      }
                      return '';
                    })()}
                    <div class="drop-ghost hidden"></div>
                    ${dayBlocks
                      .map((b, bIdx) => {
                        const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
                        const height = Math.max(
                          24,
                          ((timeToMinutes(b.end) - timeToMinutes(b.start)) / 60) * pxPerHour - 2
                        );
                        const isPause = b.type === 'pause';

                        const hasOverwrites = b._isDisruption && b._overwrites && b._overwrites.length > 0;
                        const blkLayout = dayLayoutMap.get(String(b.id || `idx_${bIdx}`));
                        const layoutStyle = formatBlockHorizontalStyle(blkLayout, 1, 2);

                        // Kobling til indholdsplanen ligger gemt bag skemabrikken, indtil man klikker på den!
                        const link =
                          semester && weekNum && !isPause && !b._isDisruption
                            ? resolveScheduleBlockLink(semester, weekNum, b)
                            : null;
                        const isProjSd = Boolean(b._fromSpecialDayId);
                        const songCount = !link && mode === 'special' ? parseSongsList(b.songs).length : 0;
                        const overwriteNames = hasOverwrites
                          ? [...new Set(b._overwrites.map((o) => o.title))].join(', ')
                          : '';
                        const overwritesHtml = overwriteNames
                          ? `<div class="vb-overwrites-tag" title="Aflyser i normalskemaet: ${escapeHtml(overwriteNames)}">↷ Aflyser: ${escapeHtml(overwriteNames)}</div>`
                          : '';
                        const hoverHint = buildEditorBlockHoverHint(b, link, hasOverwrites);
                        const isInhCommon = Boolean(b._isInheritedCommon);
                        const isLockedBlk = Boolean(isProjSd || isInhCommon || readOnly);
                        const isCompact30 = height < 36;
                        return `
                        <div class="vsched-block ${isPause ? 'is-pause' : ''} ${isCompact30 ? 'is-compact-30' : ''} ${isProjSd ? 'is-projected-specday' : ''} ${isInhCommon ? 'is-inherited-common' : ''} ${blkLayout?.isSideBySide ? 'is-side-by-side' : ''}" ${isLockedBlk ? '' : 'draggable="true"'} data-bid="${escapeHtml(b.id)}" ${isProjSd ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}
                             title="${escapeHtml(hoverHint)}"
                             style="top:${top}px;height:${height}px;${layoutStyle}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
                          ${
                            isCompact30
                              ? `
                            <div class="vb-compact-line">
                              <span class="vb-compact-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span class="vb-compact-title">${isInhCommon ? '🌐 ' : isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</span>
                              ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
                            </div>
                          `
                              : `
                            <div class="vb-head">
                              <span>${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span style="display:inline-flex;align-items:center;gap:3px;">
                                ${isInhCommon || b._isCommonInCombined ? '<span class="vb-ubak" title="Fra Fællesskemaet">🌐 Fælles</span>' : ''}
                                ${!link && !isPause && (b.content || '').trim() ? '<span title="Har modul-indholdsplan">📝</span>' : ''}
                                ${!link && !isPause && normalizeLinksArray(b.links).length > 0 ? `<span title="${normalizeLinksArray(b.links).length} link(s) på modulet">🔗${normalizeLinksArray(b.links).length > 1 ? normalizeLinksArray(b.links).length : ''}</span>` : ''}
                                ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
                              </span>
                            </div>
                            <div class="vb-title">${isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</div>
                            ${overwritesHtml}
                            ${isProjSd && height > 44 ? `<div class="vb-note" style="opacity:.9;">Fra ${escapeHtml(b._fromSpecialDayTitle.replace(/\s*\([^)]*\)\s*$/g, ''))} ↗</div>` : ''}
                            ${!isProjSd && !overwritesHtml && b.note && height > 42 ? `<div class="vb-note">${escapeHtml(b.note)}</div>` : ''}
                            ${songCount > 0 && height > 42 ? `<div class="vb-note">🎵 ${songCount} sang(e)</div>` : ''}
                          `
                          }
                          ${!isLockedBlk ? `<div class="vb-resize" data-bid="${escapeHtml(b.id)}" title="Træk for at ændre sluttid"></div>` : ''}
                        </div>
                      `;
                      })
                      .join('')}
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>
      `;
    }

    modalsSlot.innerHTML = `
      <div class="modal ${editingId ? '' : 'hidden'}" id="vsched-modal">
        ${
          editingId
            ? renderBlockModal(
                annotatedItems.find((x) => x.id === editingId),
                days
              )
            : ''
        }
      </div>

      <div class="modal ${showHousePulseModal ? '' : 'hidden'}" id="house-pulse-modal">
        ${showHousePulseModal ? renderHousePulseModal({ annotatedItems, daysList: days, dStatusMap: dayStatusMap, title, datesMap, holidayMap, semester, weekNum, teacherMap }) : ''}
      </div>

      <div class="modal ${dayCheckInfoKey ? '' : 'hidden'}" id="day-check-info-modal">
        ${dayCheckInfoKey ? renderDayCheckInfoModal({ dKey: dayCheckInfoKey, daysList: days, dayChecksMap: stats.dayChecks, dStatusMap: dayStatusMap, datesMap }) : ''}
      </div>

      <div class="modal ${showPaletteEditorModal ? '' : 'hidden'}" id="palette-editor-modal">
        ${
          showPaletteEditorModal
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

      <div class="modal ${showScheduleImportModal ? '' : 'hidden'}" id="schedule-import-modal">
        ${
          showScheduleImportModal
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

      ${showPresentationModal ? renderPresentationOverlayHtml({ annotatedItems, daysList: days, stats, dStatusMap: dayStatusMap, viggoByDay, presentationZoom, title, subtitle, datesMap, travelMeta, semester, weekNum, teacherMap, mode, hasWeekNav: typeof onNavigateWeek === 'function', presentationLayout: viewLayout, showListPauses }) : ''}
    `;

    bindEvents(annotatedItems);
    if (typeof onAfterRender === 'function') onAfterRender(container);
  }

  function renderInheritedCommonBlockModal(b) {
    const dayObj = days.find((d) => d.key === b.day);
    const iso = datesMap?.[b.day] || '';
    const trLabel = inheritedTrackLabel || 'dette spor';
    return `
      <div class="modal-card" style="max-width:520px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <span class="badge badge-info" style="margin-bottom:.25rem;">🌐 Nedarvet fra Fællesskemaet</span>
            <h2 style="margin:0;">${escapeHtml(b.title)}</h2>
            <div class="small muted">${escapeHtml(dayObj?.label || b.day)}${iso ? ` ${escapeHtml(formatDanishDate(iso))}` : ''} · ${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
          </div>
          <button type="button" class="modal-close-corner" id="vm-close" title="Luk">✕</button>
        </div>

        ${
          (b.content || '').trim() || (b.note || '').trim()
            ? `
          <div class="card" style="background:var(--color-surface-50);padding:.6rem .75rem;margin-bottom:.75rem;font-size:.84rem;">
            ${(b.note || '').trim() ? `<div><strong>Lokale / note:</strong> ${escapeHtml(b.note)}</div>` : ''}
            ${(b.content || '').trim() ? `<div style="margin-top:2px;">${escapeHtml(b.content)}</div>` : ''}
          </div>
        `
            : ''
        }

        <p class="small muted" style="margin:0 0 .75rem;line-height:1.45;">
          Dette modul ligger i <strong>🌐 Fællesskemaet</strong> og nedarves automatisk på tværs af sporene. Vælg om du vil rette det for alle, lave en særskilt udgave kun for <strong>${escapeHtml(trLabel)}</strong>, eller undtage det på dette spor:
        </p>

        <div class="stack-form" style="gap:.45rem;">
          ${
            typeof onEditInCommonSchedule === 'function'
              ? `
            <button type="button" class="btn btn-primary btn-sm" id="btn-inh-edit-common" data-cbid="${escapeHtml(b._commonBlockId)}">
              🌐 Redigér i Fællesskemaet (gælder alle spor) →
            </button>
          `
              : ''
          }
          ${
            typeof onCustomizeCommonBlockOnTrack === 'function'
              ? `
            <button type="button" class="btn btn-outline btn-sm" id="btn-inh-customize-track" data-cbid="${escapeHtml(b._commonBlockId)}">
              ✂️ Tilpas kun på ${escapeHtml(trLabel)} (lav lokal kopi på sporet)
            </button>
          `
              : ''
          }
          ${
            typeof onExcludeCommonBlockOnTrack === 'function'
              ? `
            <button type="button" class="btn btn-danger-outline btn-sm" id="btn-inh-exclude-track" data-cbid="${escapeHtml(b._commonBlockId)}">
              🚫 Undtag fra ${escapeHtml(trLabel)} (skjul fællesmodulet her)
            </button>
          `
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderBlockModal(b, daysList) {
    if (!b) return '';
    if (b._isInheritedCommon) return renderInheritedCommonBlockModal(b);
    const link =
      semester && weekNum && b.type !== 'pause' && !b._isDisruption
        ? resolveScheduleBlockLink(semester, weekNum, b)
        : null;
    const activeBookName = songbookService.getActiveBook().name || 'HSB';
    const hasLinkedContent = Boolean(link);

    // Sange vises KUN på koblede fællesfag med enableSongLog (Fællessang, Morgensamling, Connected, Højskoleaften),
    // eller som lille valgfri knap på temauge-/rejse-begivenheder (ALDRIG på almindelige fagblokke/grundskema!)
    const existingStandaloneSongs = parseSongsList(b.songs);
    const canToggleSpecialSongs = (mode === 'special' || b._isDisruption) && b.type !== 'pause' && !link;
    const showStandaloneSongs =
      canToggleSpecialSongs && (showSpecialSongsToggle || existingStandaloneSongs.length > 0);

    const scheduleMechanicsFields = `
      <div class="stack-form">
        <label>Modultitel i skemaet
          <input type="text" name="title" value="${escapeHtml(b.title)}" required />
        </label>
        <div class="form-grid-3">
          <label>Dag
            <select name="day">
              ${daysList
                .map((d) => {
                  const dm = datesMap?.[d.key] ? ` (${formatShortDayMonth(datesMap[d.key])})` : '';
                  return `<option value="${d.key}" ${b.day === d.key ? 'selected' : ''}>${escapeHtml(d.label + dm)}</option>`;
                })
                .join('')}
            </select>
          </label>
          <label>Start
            <input type="time" name="start" value="${escapeHtml(b.start)}" required />
          </label>
          <label>Slut
            <input type="time" name="end" value="${escapeHtml(b.end)}" required />
          </label>
        </div>
        <div class="form-grid">
          <label>Type
            <select name="type">
              <option value="undervisning" ${b.type === 'undervisning' ? 'selected' : ''}>Undervisning</option>
              <option value="samvaer" ${b.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
              <option value="pause" ${b.type === 'pause' ? 'selected' : ''}>Måltid / Pause</option>
            </select>
          </label>
          <label>UBAK %
            <input type="number" name="ubakPct" min="0" max="100" value="${b.ubakPct ?? 20}" />
          </label>
        </div>

        <div class="color-palette-field">
          <span class="field-label">Farvepalette (klik for ens farver)</span>
          <input type="hidden" name="color" id="vm-color-val" value="${escapeHtml((b.color || '#2563eb').toLowerCase())}" />
          <div class="swatch-grid">
            ${BLOCK_COLOR_SWATCHES.map((sw) => {
              const isAct = (b.color || '').toLowerCase() === sw.color.toLowerCase();
              return `
                <button type="button" class="color-swatch-btn ${isAct ? 'is-active' : ''}" data-hex="${sw.color}" style="background:${sw.color};color:${sw.textColor};" title="${escapeHtml(sw.label)}">
                  ${isAct ? '✓' : ''}
                </button>
              `;
            }).join('')}
            <label class="custom-swatch-lbl" title="Vælg evt. helt egen farve">
              <span>+</span>
              <input type="color" id="vm-custom-color" value="${escapeHtml(b.color || '#2563eb')}" />
            </label>
          </div>
        </div>

        <label>Skema-note / lokale (valgfri)
          <input type="text" name="note" value="${escapeHtml(b.note || '')}" placeholder="Fx Foredragssalen, Hal 1..." />
        </label>
        ${
          mode === 'week_override' && b.type !== 'pause' && !hasLinkedContent
            ? `
          <label class="checkbox-line" style="margin:.15rem 0 .25rem;" title="Slået til: aflyser og skjuler overlappende normalfag i denne uge. Slået fra: lægger sig side om side med normalfagene.">
            <input type="checkbox" name="cancelsNormal" ${b._isDisruption ? 'checked' : ''} />
            <span>Aflyser overlappende normalfag i denne uge (slå fra for side-om-side)</span>
          </label>
        `
            : ''
        }
      </div>
    `;

    return `
      <div class="modal-card" style="max-width:580px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">${escapeHtml(b.title)}${datesMap?.[b.day] ? ` — ${escapeHtml(formatDanishDate(datesMap[b.day]))}` : ''}</h2>
            <div class="small muted">${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
          </div>
          <button type="button" class="modal-close-corner" id="vm-close" title="Luk">✕</button>
        </div>

        <form id="vm-form">
          <!-- HVIS DET ER EN FORSTYRRELSE DER OVERSKRIVER NORMALSKEMAET: VIS TYDELIGT HVAD DEN OVERSKRIVER -->
          ${
            b._isDisruption && b._overwrites && b._overwrites.length > 0
              ? `
            <div class="overwrites-info-box">
              <strong>↷ Aflyser i normalskemaet (skjult &amp; tæller 0 t. mens denne brik ligger her):</strong>
              <div class="chip-wrap" style="margin-top:.35rem;">
                ${b._overwrites.map((o) => `<span class="chip" style="background:#fee2e2;color:#991b1b;text-decoration:line-through;">${escapeHtml(o.title)} (${escapeHtml(o.start)}–${escapeHtml(o.end)})</span>`).join('')}
              </div>
            </div>
          `
              : ''
          }

          <!-- 1) 1-TIL-1 FÆLLESFAG (HØJSKOLEAFTEN, FÆLLESSANG, CONNECTED, MORGENSAMLING M.FL.) -->
          ${
            link?.kind === 'single'
              ? (
                  () => {
                    const off = link.offering;
                    const les = link.lesson;
                    const curStatus = les?.status || 'ide';
                    const showCourseSongs = Boolean(off.enableSongLog);
                    return `
              <div class="linked-lesson-panel" style="margin-top:0;margin-bottom:.85rem;">
                <div class="llp-head">
                  <div>
                    <span class="badge badge-info">🔗 Indholdsplan · 1-til-1 Fællesfag</span>
                  </div>
                  <button type="button" class="btn btn-sm btn-outline btn-jump-offering" data-group="${escapeHtml(off.group)}" data-oid="${escapeHtml(off.id)}">
                    Åbn hele ${escapeHtml(off.title)} →
                  </button>
                </div>

                <div class="form-grid" style="grid-template-columns: 1fr 145px;">
                  <label style="margin-bottom:.45rem;">Planlagt emne på dagen (${escapeHtml(formatDanishDate(link.isoDate))})
                    <input type="text" name="linkedTitle" value="${escapeHtml(les?.title || '')}" placeholder="Fx Fortælleaften, gæst eller tema..." />
                  </label>
                  <label style="margin-bottom:.45rem;">Status
                    <select name="linkedStatus">
                      <option value="ide" ${curStatus === 'ide' ? 'selected' : ''}>💡 Idé</option>
                      <option value="forespurgt" ${curStatus === 'forespurgt' ? 'selected' : ''}>📩 Forespurgt</option>
                      <option value="bekraeftet" ${curStatus === 'bekraeftet' ? 'selected' : ''}>✅ Bekræftet</option>
                    </select>
                  </label>
                </div>

                <label style="margin-bottom:.5rem;">Beskrivelse / indhold
                  <textarea name="linkedContent" rows="2" placeholder="Kort beskrivelse af indholdet denne gang...">${escapeHtml(les?.content || '')}</textarea>
                </label>

                ${
                  showCourseSongs
                    ? renderMultiSongPickerHtml({
                        pickerId: `vm-linked-songs-${b.id}`,
                        songsString: les?.songs || '',
                        editionLabel: activeBookName
                      })
                    : ''
                }
              </div>
            `;
                  }
                )()
              : ''
          }

          <!-- 2) 1-TIL-MANGE HOLDBLOKKE (DGL, IDRÆT 1, IDRÆT 2, KOMPETENCEFAG, INSPIRATIONSFAG): "HVAD SKER DER I HUSET?" -->
          ${
            link?.kind === 'parallel'
              ? `
            <div class="linked-lesson-panel" style="margin-top:0;margin-bottom:.85rem;">
              <div class="llp-head">
                <div>
                  <span class="badge badge-info">🏠 Hvad sker der i huset? (${link.items.length} parallelle hold)</span>
                </div>
              </div>
              <div class="small muted" style="margin-bottom:.45rem;">
                Her er alle aktive hold i <strong>${escapeHtml(b.title)}</strong> på ${escapeHtml(formatDanishDate(link.isoDate))}. Du kan skrive eller rette dagens emne direkte ud for hvert hold:
              </div>
              <div class="llp-parallel-list" style="max-height:250px;">
                ${link.items
                  .map(({ offering: off, lesson: les }) => {
                    const inits = (off.teachers || [])
                      .map((e) => teacherMap.get(e)?.initials || '')
                      .filter(Boolean)
                      .join('+');
                    return `
                    <div class="llp-parallel-edit-row">
                      <div class="llp-pe-meta">
                        <strong>${escapeHtml(off.title)}</strong>
                        ${inits && !(off.title || '').includes(`(${inits})`) ? `<span class="chip" style="margin:0;font-size:.7rem;">${escapeHtml(inits)}</span>` : ''}
                      </div>
                      <input type="text" class="parallel-topic-inp"
                             data-oid="${escapeHtml(off.id)}"
                             data-lid="${escapeHtml(les?.id || '')}"
                             data-orig="${escapeHtml(les?.title || '')}"
                             value="${escapeHtml(les?.title || '')}"
                             placeholder="Skriv dagens emne for holdet..." />
                      <button type="button" class="link-btn btn-jump-offering" data-group="${escapeHtml(off.group)}" data-oid="${escapeHtml(off.id)}">Åbn →</button>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <!-- 3) STANDALONE MODUL-INDHOLDSPLAN & LINKS (På alle Rejser, Temauger, Særlige dage & Sær-indslag!) -->
          ${
            !hasLinkedContent && b.type !== 'pause' && mode !== 'base'
              ? (
                  () => {
                    const bLinks = normalizeLinksArray(b.links);
                    return `
              <div class="linked-lesson-panel" style="margin-top:0;margin-bottom:.85rem;">
                <div class="llp-head">
                  <span class="badge badge-info">📋 Indholdsplan & Links for modulet</span>
                  <button type="button" class="btn btn-sm btn-outline" id="vm-toggle-link-adder">🔗 Tilføj link</button>
                </div>
                <label style="margin-bottom:.45rem;">Indhold, formål & UBAK-perspektiv i modulet
                  <textarea name="content" rows="3" placeholder="Skriv kort indholdsplan for dette modul (fx aktiviteter, oplæg, refleksion)...">${escapeHtml(b.content || '')}</textarea>
                </label>
                <div id="vm-links-wrap" class="les-links-box ${bLinks.length > 0 ? '' : 'hidden'}">
                  <input type="hidden" id="vm-links-json" value="${escapeHtml(JSON.stringify(bLinks))}" />
                  <div class="les-links-chips" id="vm-links-chips">${renderLinksChipsHtml(bLinks)}</div>
                  <div class="les-link-adder hidden" id="vm-link-adder">
                    <input type="url" id="vm-link-url" class="les-link-url-inp" placeholder="Indsæt URL (fx Google Docs, Slides, rute, PDF)..." />
                    <input type="text" id="vm-link-lbl" class="les-link-lbl-inp" placeholder="Kort titel (valgfrit)" />
                    <button type="button" class="btn btn-sm btn-primary" id="vm-link-commit">Tilføj</button>
                    <button type="button" class="btn btn-sm btn-outline" id="vm-link-cancel">✕</button>
                  </div>
                </div>
              </div>
            `;
                  }
                )()
              : ''
          }

          <!-- SKEMABRIK-INDSTILLINGER (Foldet sammen når man klikker på et fag i Uge-for-uge, så indholdet er i centrum!) -->
          ${
            hasLinkedContent
              ? `
            <details class="collapsible-card" style="border:1px solid var(--border);border-radius:8px;margin-bottom:.5rem;">
              <summary class="collapsible-summary" style="padding:.55rem .8rem;">
                <span class="small"><strong>⚙️ Tilpas skemabrik i denne uge</strong> (tidspunkt, dag, farve)</span>
                <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
              </summary>
              <div class="collapsible-body" style="padding:.75rem .85rem;">
                ${scheduleMechanicsFields}
              </div>
            </details>
          `
              : scheduleMechanicsFields
          }

          ${
            canToggleSpecialSongs && !showStandaloneSongs
              ? `
            <button type="button" class="btn-link-tiny" id="btn-enable-special-songs" style="margin-bottom:.5rem;">
              + 🎵 Tilføj fællessange til denne begivenhed
            </button>
          `
              : ''
          }

          ${
            showStandaloneSongs
              ? `
            <div style="margin-top:.35rem;">
              ${renderMultiSongPickerHtml({
                pickerId: `vm-songs-${b.id}`,
                songsString: b.songs || '',
                editionLabel: activeBookName
              })}
            </div>
          `
              : ''
          }

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:1rem;gap:.5rem;">
            <div style="display:flex;gap:.4rem;">
              <button type="button" class="btn btn-sm btn-danger-outline" id="vm-delete">Slet fra skema</button>
              <button type="button" class="btn btn-sm btn-outline" id="vm-dup">Duplikér</button>
            </div>
            <button type="submit" class="btn btn-primary">Gem ændringer</button>
          </div>
        </form>
      </div>
    `;
  }

  function clearDragState() {
    activeDragPayload = null;
    document.body.classList.remove('is-dragging-vsched');
    container.querySelectorAll('.drop-ghost').forEach((g) => g.classList.add('hidden'));
    container.querySelectorAll('.vsched-drop-col').forEach((c) => c.classList.remove('drag-over'));
  }

  function bindEvents(annotatedItems) {
    const effBase = mode === 'week_override' ? baseSchedule : null;

    const doPrint = () => {
      const liveNoteEl = container.closest('.card')?.querySelector('.rte-compact-editable');
      const effNotesHtml = liveNoteEl ? liveNoteEl.innerHTML : scheduleNotesHtml;
      openBrandedWeekPrint({
        title,
        subtitle,
        semesterTitle,
        schedule: items,
        dayCount,
        customDays,
        travelMeta,
        scheduleNotesHtml: effNotesHtml,
        semester,
        weekNum,
        baseSchedule: effBase,
        layout: viewLayout,
        showListPauses
      });
    };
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

    const ownNow = stripInheritedBlocksForTrackSave(items);
    const runtimeMenuItems = [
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
        if (chosen.id === '__open_text_import__') {
          showScheduleImportModal = true;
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
      showScheduleImportModal = true;
      render();
    });

    if (showScheduleImportModal) {
      const simModalEl = container.querySelector('#schedule-import-modal');
      if (simModalEl) {
        bindScheduleImportModalLogic(simModalEl, {
          title,
          subtitle,
          daysList: days,
          datesMap,
          customDays,
          teachersList,
          paletteItems: allPaletteItems,
          mode,
          currentSchedule: ownNow,
          currentSubTracks: subTracksForExport,
          supportsMultiTrack: typeof onImportMultiTrack === 'function',
          onClose: () => {
            showScheduleImportModal = false;
            render();
          },
          onCommitSingleSchedule: async (importedBlocks, importMode) => {
            showScheduleImportModal = false;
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
                  showScheduleImportModal = false;
                  await onCreateProposalFromImport(importedBlocks, propLabel);
                }
              : null,
          onCommitMultiTrack:
            typeof onImportMultiTrack === 'function'
              ? async (payload) => {
                  showScheduleImportModal = false;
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
      showPresentationModal = true;
      render();
    });
    container.querySelector('#vp-close')?.addEventListener('click', () => {
      showPresentationModal = false;
      render();
    });
    container.querySelector('#vp-open-hp')?.addEventListener('click', () => {
      showHousePulseModal = true;
      render();
    });
    container.querySelectorAll('.btn-vsched-layout').forEach((lb) => {
      lb.addEventListener('click', () => {
        viewLayout = /** @type {HTMLElement} */ (lb).dataset.vlayout === 'list' ? 'list' : 'grid';
        render();
      });
    });
    container.querySelectorAll('.vp-layout-btn').forEach((lb) => {
      lb.addEventListener('click', () => {
        viewLayout = /** @type {HTMLElement} */ (lb).dataset.vplayout === 'list' ? 'list' : 'grid';
        render();
      });
    });
    container.querySelectorAll('.btn-vslist-toggle-pauses').forEach((pb) => {
      pb.addEventListener('click', () => {
        showListPauses = !showListPauses;
        render();
      });
    });
    container.querySelectorAll('.btn-vslist-add-day').forEach((ab) => {
      ab.addEventListener('click', () => {
        if (readOnly) return;
        const dayKey = /** @type {HTMLElement} */ (ab).dataset.day || days[0]?.key || 'man';
        const dayExisting = items.filter((x) => x.day === dayKey && !x._isOverwritten);
        const lastEnd =
          dayExisting.length > 0 ? Math.max(...dayExisting.map((x) => timeToMinutes(x.end))) : 9 * 60;
        const startMin = Math.min(22 * 60, Math.max(8 * 60, snap15(lastEnd)));
        const newBlk = {
          id: `blk-${Date.now()}`,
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
          ...(mode === 'week_override' ? { isDisruption: true } : {})
        };
        items = [...items, newBlk];
        editingId = newBlk.id;
        showSpecialSongsToggle = false;
        render();
        if (onChange) onChange(stripInheritedBlocksForTrackSave(items));
      });
    });
    container.querySelectorAll('.vslist-row').forEach((rowEl) => {
      rowEl.addEventListener('click', (e) => {
        if (/** @type {HTMLElement} */ (e.target).closest('button, a')) return;
        const r = /** @type {HTMLElement} */ (rowEl);
        if (r.dataset.sdid && onOpenSpecialDay) {
          showPresentationModal = false;
          onOpenSpecialDay(r.dataset.sdid);
          return;
        }
        const blkObj = annotatedItems.find((x) => x.id === r.dataset.bid);
        if (readOnly) {
          if (blkObj && typeof onSelectCombinedBlock === 'function') {
            showPresentationModal = false;
            onSelectCombinedBlock(blkObj);
          }
          return;
        }
        editingId = r.dataset.bid || null;
        showSpecialSongsToggle = false;
        render();
      });
    });
    container.querySelectorAll('.vp-zoom-btn').forEach((zb) => {
      zb.addEventListener('click', () => {
        presentationZoom = zb.dataset.zoom || 'fit';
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
          showPresentationModal = false;
          onOpenSpecialDay(pBlk.dataset.sdid);
          return;
        }
        if (readOnly) {
          const found = annotatedItems.find((x) => x.id === pBlk.dataset.bid);
          if (found && typeof onSelectCombinedBlock === 'function') {
            showPresentationModal = false;
            onSelectCombinedBlock(found);
          }
          return;
        }
        editingId = pBlk.dataset.bid;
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
        showPaletteEditorModal = true;
        render();
      });
    });
    if (showPaletteEditorModal) {
      const closePalModal = () => {
        showPaletteEditorModal = false;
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
          initialItems: taggedDisruptions,
          onSave: async (newList) => {
            showPaletteEditorModal = false;
            if (onSaveDisruptionPalette) await onSaveDisruptionPalette(newList);
            else render();
          },
          onReset: async () => {
            showPaletteEditorModal = false;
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
        dayCheckInfoKey = dot.dataset.day;
        render();
      });
    });
    container.querySelector('#dc-info-close')?.addEventListener('click', () => {
      dayCheckInfoKey = null;
      render();
    });
    container.querySelector('#day-check-info-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'day-check-info-modal') {
        dayCheckInfoKey = null;
        render();
      }
    });

    // 🏠 Hvad sker der i huset? + Fold/Åbn alle dage
    container.querySelector('#btn-house-pulse')?.addEventListener('click', () => {
      showHousePulseModal = true;
      render();
    });
    container.querySelector('#hp-close')?.addEventListener('click', () => {
      showHousePulseModal = false;
      render();
    });
    container.querySelector('#house-pulse-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'house-pulse-modal') {
        showHousePulseModal = false;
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
        showHousePulseModal = false;
        window.dispatchEvent(
          new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
        );
      });
    });

    let isResizingNow = false;

    const computeDroppedStartMin = (colEl, clientY, payload) => {
      const rect = colEl.getBoundingClientRect();
      const grabOffset = payload?.grabOffsetY || 0;
      const relY = Math.max(0, clientY - rect.top - grabOffset);
      const dur = Number(payload?.duration || 90);
      const rawMin = snap15(startH * 60 + (relY / pxPerHour) * 60);
      const maxAllowedStart = Math.max(startH * 60, endH * 60 - Math.min(dur, 60));
      return Math.max(startH * 60, Math.min(maxAllowedStart, rawMin));
    };

    const beginVschedDrag = (e, payload) => {
      activeDragPayload = payload;
      e.dataTransfer.effectAllowed = 'copyMove';
      try {
        e.dataTransfer.setData('text/plain', JSON.stringify(activeDragPayload));
      } catch {}
      requestAnimationFrame(() => {
        if (activeDragPayload) document.body.classList.add('is-dragging-vsched');
      });
    };

    container.querySelectorAll('.palette-chip').forEach((chip) => {
      chip.addEventListener('dragstart', (e) => {
        const p = allPaletteItems.find((x) => x.id === chip.dataset.pid);
        beginVschedDrag(e, {
          kind: 'palette',
          pid: chip.dataset.pid,
          duration: p?.duration || 90,
          grabOffsetY: 10
        });
      });
      chip.addEventListener('dragend', clearDragState);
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
        const isInheritedEl = blk.classList.contains('is-inherited-common');
        if (!readOnly && !isInheritedEl) {
          blk.addEventListener('dragstart', (e) => {
            if (isResizingNow || e.target.closest('.vb-resize')) {
              e.preventDefault();
              return;
            }
            const old = items.find((x) => x.id === blk.dataset.bid);
            const dur = old ? Math.max(15, timeToMinutes(old.end) - timeToMinutes(old.start)) : 90;
            const blkRect = blk.getBoundingClientRect();
            const grabOffsetY = Math.max(0, Math.min(blkRect.height - 6, e.clientY - blkRect.top));
            beginVschedDrag(e, { kind: 'move', bid: blk.dataset.bid, duration: dur, grabOffsetY });
          });
          blk.addEventListener('dragend', clearDragState);
        }
        blk.addEventListener('click', (e) => {
          if (isResizingNow || Date.now() - lastDragEndTs < 180) return;
          if (e.target.closest('.vb-resize')) return;
          e.stopPropagation();
          if (readOnly) {
            const found = annotatedItems.find((x) => x.id === blk.dataset.bid);
            if (found && typeof onSelectCombinedBlock === 'function') {
              onSelectCombinedBlock(found);
            }
            return;
          }
          editingId = blk.dataset.bid;
          showSpecialSongsToggle = false;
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
            other.querySelector('.drop-ghost')?.classList.add('hidden');
          }
        });
        col.classList.add('drag-over');
      });

      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = activeDragPayload?.kind === 'move' ? 'move' : 'copy';
        }
        if (!col.classList.contains('drag-over')) col.classList.add('drag-over');
        const clientY = e.clientY;
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (!col.classList.contains('drag-over')) return;
          const dur = Number(activeDragPayload?.duration || 90);
          const startMin = computeDroppedStartMin(col, clientY, activeDragPayload);
          const endMin = Math.min(24 * 60, startMin + dur);
          const top = ((startMin - startH * 60) / 60) * pxPerHour;
          const height = Math.max(20, ((endMin - startMin) / 60) * pxPerHour - 2);
          if (ghost) {
            ghost.style.top = `${top}px`;
            ghost.style.height = `${height}px`;
            ghost.textContent = `${minutesToTime(startMin)}–${minutesToTime(endMin)}`;
            ghost.classList.remove('hidden');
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
          ghost?.classList.add('hidden');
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
        clearDragState();
        if (!payload) return;

        if (payload.kind === 'palette') {
          const p = allPaletteItems.find((x) => x.id === payload.pid);
          if (!p) return;
          const endMin = Math.min(24 * 60, startMin + Number(p.duration || 90));
          commit([
            ...items,
            {
              id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              day,
              title: p.title,
              keepOnOffDay: true,
              start: minutesToTime(startMin),
              end: minutesToTime(Math.max(startMin + 15, endMin)),
              color: p.color,
              textColor: p.textColor,
              type: p.type,
              ubakPct: p.ubakPct,
              note: '',
              ...(p.isDisruption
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
          const idx = items.findIndex((x) => x.id === payload.bid);
          if (idx === -1) return;
          const old = items[idx];
          const dur = Math.max(15, timeToMinutes(old.end) - timeToMinutes(old.start));
          const endMin = Math.min(24 * 60, startMin + dur);
          const movedBlock = {
            ...old,
            day,
            keepOnOffDay: true,
            start: minutesToTime(startMin),
            end: minutesToTime(Math.max(startMin + 15, endMin))
          };
          const updated = [...items];
          updated[idx] = movedBlock;
          if (typeof onBlockMoved === 'function') {
            onBlockMoved(old, movedBlock);
          }
          commit(updated);
        }
      });

      col.addEventListener('click', (e) => {
        if (readOnly || isResizingNow || Date.now() - lastDragEndTs < 220) return;
        if (e.target.closest('.vsched-block, button')) return;
        const rect = col.getBoundingClientRect();
        const relY = Math.max(0, e.clientY - rect.top);
        const startMin = Math.max(
          startH * 60,
          Math.min(endH * 60 - 30, snap15(startH * 60 + (relY / pxPerHour) * 60))
        );
        const newBlk = {
          id: `blk-${Date.now()}`,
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
          ...(mode === 'week_override' ? { isDisruption: true } : {})
        };
        items = [...items, newBlk];
        editingId = newBlk.id;
        showSpecialSongsToggle = false;
        render();
        if (onChange) onChange(stripInheritedBlocksForTrackSave(items));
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
        const item = items.find((x) => x.id === bid);
        if (!item || !blkEl) return;

        isResizingNow = true;
        const startY = e.clientY;
        const origEndMin = timeToMinutes(item.end);
        const startMin = timeToMinutes(item.start);
        const maxEndMin = Math.max(endH * 60, origEndMin);
        let resizeRaf = null;

        const onMove = (ev) => {
          const clientY = ev.clientY;
          if (resizeRaf) return;
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = null;
            const deltaMin = snap15(((clientY - startY) / pxPerHour) * 60);
            const newEnd = Math.max(startMin + 15, Math.min(maxEndMin, origEndMin + deltaMin));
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
          const deltaMin = snap15(((ev.clientY - startY) / pxPerHour) * 60);
          const newEnd = Math.max(startMin + 15, Math.min(maxEndMin, origEndMin + deltaMin));
          const newBlk = { ...item, end: minutesToTime(newEnd) };
          if (typeof onBlockMoved === 'function') {
            onBlockMoved(item, newBlk);
          }
          commit(items.map((x) => (x.id === bid ? newBlk : x)));
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    if (editingId) {
      const currentBlock = annotatedItems.find((x) => x.id === editingId);
      const currentLink =
        semester && weekNum && currentBlock && currentBlock.type !== 'pause' && !currentBlock._isDisruption
          ? resolveScheduleBlockLink(semester, weekNum, currentBlock)
          : null;

      bindMultiSongPickers(container, () => window.__vihSettings?.customSongs || []);

      container.querySelector('#btn-enable-special-songs')?.addEventListener('click', () => {
        showSpecialSongsToggle = true;
        render();
      });

      // 🔗 Modul-links i skemabrik-modalen
      const vmLinksWrap = container.querySelector('#vm-links-wrap');
      const vmLinksJson = container.querySelector('#vm-links-json');
      const vmLinksChips = container.querySelector('#vm-links-chips');
      const vmLinkAdder = container.querySelector('#vm-link-adder');
      const vmUrlInp = container.querySelector('#vm-link-url');
      const vmLblInp = container.querySelector('#vm-link-lbl');

      if (vmLinksWrap && vmLinksJson) {
        const readVmLinks = () => {
          try {
            return normalizeLinksArray(JSON.parse(vmLinksJson.value || '[]'));
          } catch {
            return [];
          }
        };
        const writeVmLinks = (arr) => {
          const clean = normalizeLinksArray(arr);
          vmLinksJson.value = JSON.stringify(clean);
          if (vmLinksChips) vmLinksChips.innerHTML = renderLinksChipsHtml(clean);
          const adderOpen = vmLinkAdder && !vmLinkAdder.classList.contains('hidden');
          vmLinksWrap.classList.toggle('hidden', clean.length === 0 && !adderOpen);
        };
        const openVmAdder = () => {
          vmLinksWrap.classList.remove('hidden');
          vmLinkAdder?.classList.remove('hidden');
          vmUrlInp?.focus();
        };
        const closeVmAdder = () => {
          vmLinkAdder?.classList.add('hidden');
          if (vmUrlInp) vmUrlInp.value = '';
          if (vmLblInp) vmLblInp.value = '';
          if (readVmLinks().length === 0) vmLinksWrap.classList.add('hidden');
        };
        const commitVmLink = () => {
          let u = (vmUrlInp?.value || '').trim();
          if (!u) return;
          if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
          const lbl = (vmLblInp?.value || '').trim() || deriveLinkLabel(u);
          writeVmLinks([...readVmLinks(), { url: u, label: lbl }]);
          if (vmUrlInp) vmUrlInp.value = '';
          if (vmLblInp) vmLblInp.value = '';
          vmLinkAdder?.classList.add('hidden');
        };

        container.querySelector('#vm-toggle-link-adder')?.addEventListener('click', () => {
          if (vmLinkAdder?.classList.contains('hidden')) openVmAdder();
          else closeVmAdder();
        });
        container.querySelector('#vm-link-commit')?.addEventListener('click', commitVmLink);
        container.querySelector('#vm-link-cancel')?.addEventListener('click', closeVmAdder);
        [vmUrlInp, vmLblInp].forEach((inp) => {
          inp?.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              commitVmLink();
            }
            if (ev.key === 'Escape') {
              ev.preventDefault();
              closeVmAdder();
            }
          });
        });
        vmLinksChips?.addEventListener('click', (ev) => {
          const rem = ev.target.closest('.les-link-remove');
          if (rem) {
            const idx = Number(rem.dataset.lidx);
            writeVmLinks(readVmLinks().filter((_, i) => i !== idx));
            return;
          }
          if (ev.target.closest('.les-link-add-more')) openVmAdder();
        });
      }

      const hiddenColor = container.querySelector('#vm-color-val');
      const syncSwatchUi = (hex) => {
        if (!hiddenColor) return;
        hiddenColor.value = hex;
        container.querySelectorAll('.color-swatch-btn').forEach((btn) => {
          const match = btn.dataset.hex.toLowerCase() === hex.toLowerCase();
          btn.classList.toggle('is-active', match);
          btn.textContent = match ? '✓' : '';
        });
      };
      container.querySelectorAll('.color-swatch-btn').forEach((btn) => {
        btn.addEventListener('click', () => syncSwatchUi(btn.dataset.hex));
      });
      container.querySelector('#vm-custom-color')?.addEventListener('input', (e) => {
        syncSwatchUi(e.target.value);
      });

      container.querySelectorAll('.btn-jump-offering').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetView = GROUP_TO_VIEW[btn.dataset.group] || 'faelles';
          editingId = null;
          window.dispatchEvent(
            new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
          );
        });
      });

      container.querySelector('#vm-close')?.addEventListener('click', () => {
        editingId = null;
        render();
      });
      container.querySelector('#btn-inh-edit-common')?.addEventListener('click', (ev) => {
        const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
        editingId = null;
        if (typeof onEditInCommonSchedule === 'function') onEditInCommonSchedule(cbid);
      });
      container.querySelector('#btn-inh-customize-track')?.addEventListener('click', (ev) => {
        const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
        editingId = null;
        if (typeof onCustomizeCommonBlockOnTrack === 'function') onCustomizeCommonBlockOnTrack(cbid);
      });
      container.querySelector('#btn-inh-exclude-track')?.addEventListener('click', (ev) => {
        const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
        editingId = null;
        if (typeof onExcludeCommonBlockOnTrack === 'function') onExcludeCommonBlockOnTrack(cbid);
      });
      container.querySelector('#vsched-modal')?.addEventListener('click', (ev) => {
        if (ev.target.id === 'vsched-modal') {
          editingId = null;
          render();
        }
      });
      container.querySelector('#vm-delete')?.addEventListener('click', () => {
        const prevBackup = stripInheritedBlocksForTrackSave(items).map((x) => ({ ...x }));
        const removedBlk = items.find((x) => x.id === editingId);
        const next = items.filter((x) => x.id !== editingId);
        editingId = null;
        if (removedBlk && typeof onRecordScheduleTrash === 'function') {
          onRecordScheduleTrash(prevBackup, `Fjernet skemabrik: ${removedBlk.title}`);
        }
        commit(next);
        if (removedBlk) {
          showUndoToast(`🗑 Fjernede "${removedBlk.title}" fra skemaet`, () => commit(prevBackup));
        }
      });
      container.querySelector('#vm-dup')?.addEventListener('click', () => {
        const orig = items.find((x) => x.id === editingId);
        if (!orig) return;
        const copy = { ...orig, id: `blk-${Date.now()}` };
        editingId = copy.id;
        commit([...items, copy]);
      });

      container.querySelector('#vm-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const color = fdStr(fd, 'color');
        const r = parseInt(color.slice(1, 3), 16),
          g = parseInt(color.slice(3, 5), 16),
          b = parseInt(color.slice(5, 7), 16);
        const textColor = r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#0f172a' : '#ffffff';

        const newDay = fdStr(fd, 'day');
        const newStart = fdStr(fd, 'start');
        const newEnd = fdStr(fd, 'end');
        const songsEl = container.querySelector('#vm-form .les-songs');
        const songsFromPicker = songsEl ? songsEl.value : undefined;

        const rawOrig = items.find((x) => x.id === editingId) || currentBlock;
        let blockLinks = rawOrig.links || [];
        const linksEl = container.querySelector('#vm-links-json');
        if (linksEl) {
          // Hvis brugeren har skrevet et link i feltet men trykkede direkte på "Gem ændringer" uden "Tilføj", tag det med!
          const pendingUrl = (container.querySelector('#vm-link-url')?.value || '').trim();
          const pendingLbl = (container.querySelector('#vm-link-lbl')?.value || '').trim();
          try {
            blockLinks = normalizeLinksArray(JSON.parse(linksEl.value || '[]'));
          } catch {
            blockLinks = [];
          }
          if (pendingUrl) {
            const fullU =
              /^https?:\/\//i.test(pendingUrl) || /^mailto:/i.test(pendingUrl)
                ? pendingUrl
                : `https://${pendingUrl}`;
            blockLinks = normalizeLinksArray([
              ...blockLinks,
              { url: fullU, label: pendingLbl || deriveLinkLabel(fullU) }
            ]);
          }
        }
        const contentField = fd.has('content') ? fdStr(fd, 'content') : null;
        const hasCancelsToggle = Boolean(container.querySelector('#vm-form input[name="cancelsNormal"]'));
        const cancelsNormal = fd.get('cancelsNormal') === 'on';
        const updatedBlock = {
          ...rawOrig,
          title: fdStr(fd, 'title').trim(),
          day: newDay,
          start: newStart,
          end: newEnd,
          type: fdStr(fd, 'type'),
          ubakPct: Number(fd.get('ubakPct') || 0),
          color,
          textColor,
          note: fdStr(fd, 'note').trim(),
          ...(hasCancelsToggle ? { isDisruption: cancelsNormal, parallelWithNormal: !cancelsNormal } : {}),
          ...(contentField !== null ? { content: contentField.trim() } : {}),
          links: blockLinks,
          songs: currentLink ? '' : songsFromPicker !== undefined ? songsFromPicker : rawOrig.songs || ''
        };

        const updatedList = items.map((x) => (x.id === editingId ? updatedBlock : x));
        editingId = null;

        // 1) Gem 1-til-1 Fællesfag direkte ned i indholdsplanen
        if (currentLink?.kind === 'single' && typeof onSaveLinkedLesson === 'function') {
          const targetIsoDate = datesMap && datesMap[newDay] ? datesMap[newDay] : currentLink.isoDate;
          await onSaveLinkedLesson(currentLink.offering.id, {
            lessonId: currentLink.lesson?.id || null,
            isoDate: targetIsoDate,
            timeStr: `${newStart}-${newEnd}`,
            title: fdStr(fd, 'linkedTitle').trim(),
            content: fdStr(fd, 'linkedContent').trim(),
            status: fdStr(fd, 'linkedStatus') || 'ide',
            ...(songsFromPicker !== undefined ? { songs: songsFromPicker } : {})
          });
        }
        // 2) Gem eventuelle hurtig-rettede emner på 1-til-Mange parallelle hold (fx DGL eller Idræt 1)!
        else if (currentLink?.kind === 'parallel' && typeof onSaveLinkedLesson === 'function') {
          const targetIsoDate = datesMap && datesMap[newDay] ? datesMap[newDay] : currentLink.isoDate;
          const inputs = [...container.querySelectorAll('.parallel-topic-inp')];
          for (const inp of inputs) {
            const newVal = inp.value.trim();
            const origVal = (inp.dataset.orig || '').trim();
            if (newVal !== origVal) {
              await onSaveLinkedLesson(
                inp.dataset.oid,
                {
                  lessonId: inp.dataset.lid || null,
                  isoDate: targetIsoDate,
                  timeStr: `${newStart}-${newEnd}`,
                  title: newVal
                },
                true
              );
            }
          }
        } else if (typeof onBlockMoved === 'function') {
          onBlockMoved(rawOrig, updatedBlock);
        }

        commit(updatedList);
      });
    }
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
