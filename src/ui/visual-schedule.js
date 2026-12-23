import { renderMultiSongPickerHtml, bindMultiSongPickers } from './song-picker.js';
import { songbookService, parseSongsList } from '../services/songbook-service.js';
import { TIMELINE_CONFIG, DAYS_5, DAYS_7, NORMAL_PALETTE, DISRUPTION_PALETTE, SPECIAL_WEEK_PALETTE, BLOCK_COLOR_SWATCHES } from '../data/schedule-palette.js';
import {
  formatChecklistWeekSpanShort,
  getWeekDatesMap,
  formatShortDayMonth,
  formatDanishDate,
  resolveScheduleBlockLink,
  annotateWeekDisruptions,
  normalizeScheduleForColumns,
  buildEffectiveNormalWeekSchedule,
  describeTimeOfDay,
  evaluateDayViggoStatus
} from '../services/calendar-engine.js';
import { normalizeLinksArray, deriveLinkLabel, renderLinksChipsHtml } from './links-helper.js';
import { bindPaletteEditorLogic } from './palette-editor.js';
import { sanitizeRichHtml } from '../services/sanitizer.js';
import { createCompactNoteEditorHtml, bindRichEditors } from './rich-editor.js';
import { escapeHtml, showToast } from './utils.js';

let activeDragPayload = null;
let lastDragEndTs = 0;

if (typeof window !== 'undefined' && !window.__vihGlobalVschedDragGuard) {
  window.__vihGlobalVschedDragGuard = true;
  const forceResetBodyDrag = () => {
    activeDragPayload = null;
    document.body?.classList.remove('is-dragging-vsched');
    document.querySelectorAll('.vsched-drop-col.drag-over').forEach(c => c.classList.remove('drag-over'));
    document.querySelectorAll('.drop-ghost:not(.hidden)').forEach(g => g.classList.add('hidden'));
  };
  window.addEventListener('dragend', () => {
    lastDragEndTs = Date.now();
    forceResetBodyDrag();
  }, true);
  window.addEventListener('drop', () => {
    lastDragEndTs = Date.now();
    setTimeout(forceResetBodyDrag, 0);
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body?.classList.contains('is-dragging-vsched')) {
      forceResetBodyDrag();
    }
  });
  window.addEventListener('mousedown', () => {
    // Sikkerhedsnet: hvis et tidligere træk blev afbrudt udenfor vinduet, må skemabrikker aldrig være låst ved næste klik!
    if (document.body?.classList.contains('is-dragging-vsched')) {
      forceResetBodyDrag();
    }
  }, true);
}

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

export function timeToMinutes(t) {
  const [h, m] = (t || '08:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(totalMin) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function snap15(min) {
  return Math.round(min / 15) * 15;
}

/**
 * Beregner UV-timer, Pæd. samvær-timer, UBAK og hele aktivitetsdage.
 * Ignorerer overskrevne normal-moduler (`_isOverwritten`) og fratrækker måltidspause-overlap (`_mealOverlapMin`).
 */
export function computeVisualScheduleStats(schedule, dayKeys = ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'], baseSchedule = null, customDays = null, semester = null, weekObj = null) {
  const normSched = customDays ? normalizeScheduleForColumns(schedule, customDays) : (schedule || []);
  const effKeys = customDays ? customDays.map(c => c.key) : dayKeys;
  let annotated = baseSchedule ? annotateWeekDisruptions(normSched, baseSchedule) : normSched;
  let dayStatusMap = {};
  if (!customDays && semester && weekObj && weekObj.kind === 'normal') {
    const eff = buildEffectiveNormalWeekSchedule(semester, weekObj, normSched, baseSchedule);
    annotated = eff.blocks;
    dayStatusMap = eff.dayStatusMap;
  }
  let hours = 0;
  let ubakHours = 0;
  let samvaerHours = 0;
  const dayChecks = {};
  for (const dk of effKeys) {
    dayChecks[dk] = { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
  }

  for (const b of annotated) {
    if (b._isOverwritten) continue;
    const sMin = timeToMinutes(b.start);
    const eMin = timeToMinutes(b.end);
    const netMin = Math.max(0, (eMin - sMin) - (b._mealOverlapMin || 0));
    const dur = netMin / 60;

    if ((b.type === 'undervisning' || b.type === 'samvaer') && netMin > 0) {
      if (!dayChecks[b.day]) dayChecks[b.day] = { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
      if (sMin < 12 * 60) dayChecks[b.day].morning = true;
      if (eMin > 12 * 60 + 30 && sMin < 17 * 60 + 30) dayChecks[b.day].afternoon = true;
      if (eMin > 18 * 60 || sMin >= 18 * 60) dayChecks[b.day].evening = true;
    }

    if (b.type === 'undervisning') {
      hours += dur;
      ubakHours += dur * (Number(b.ubakPct || 0) / 100);
    } else if (b.type === 'samvaer') {
      samvaerHours += dur;
    }
  }

  let fullDaysCount = 0;
  for (const dk of Object.keys(dayChecks)) {
    const dc = dayChecks[dk];
    dc.count = (dc.morning ? 1 : 0) + (dc.afternoon ? 1 : 0) + (dc.evening ? 1 : 0);
    dc.fullDay = dc.count >= 2;
    if (dc.fullDay) fullDaysCount++;
  }

  return {
    hours: Math.round(hours * 10) / 10,
    ubakHours: Math.round(ubakHours * 10) / 10,
    samvaerHours: Math.round(samvaerHours * 10) / 10,
    ubakPct: hours > 0 ? Math.round((ubakHours / hours) * 100) : 0,
    daysCount: fullDaysCount,
    dayChecks,
    annotated,
    dayStatusMap
  };
}

export function renderStaticVisualScheduleHtml(schedule, options = {}) {
  const customDays = options.customDays || null;
  const days = customDays || (options.dayCount === 7 ? DAYS_7 : DAYS_5);
  const rawList = customDays ? normalizeScheduleForColumns(schedule || [], customDays) : (schedule || []);
  const printWeekObj = (!customDays && options.semester && options.weekNum)
    ? (options.semester.weeks || []).find(w => w.week === Number(options.weekNum))
    : null;
  let list = options.baseSchedule ? annotateWeekDisruptions(rawList, options.baseSchedule) : rawList;
  let printDayStatus = {};
  if (printWeekObj && printWeekObj.kind === 'normal') {
    const eff = buildEffectiveNormalWeekSchedule(options.semester, printWeekObj, rawList, options.baseSchedule);
    list = eff.blocks;
    printDayStatus = eff.dayStatusMap;
  }
  const datesMap = customDays
    ? Object.fromEntries(customDays.map(c => [c.key, c.isoDate]))
    : ((options.semester && options.weekNum) ? getWeekDatesMap(options.semester, options.weekNum) : null);

  let startH = options.startHour ?? TIMELINE_CONFIG.startHour;
  let endH = options.endHour ?? TIMELINE_CONFIG.endHour;
  if (options.autoFit && list.length > 0) {
    const mins = list.map(b => timeToMinutes(b.start));
    const maxs = list.map(b => timeToMinutes(b.end));
    startH = Math.max(6, Math.floor(Math.min(...mins) / 60));
    endH = Math.min(23, Math.ceil(Math.max(...maxs) / 60));
    if (endH - startH < 8) endH = Math.min(23, startH + 8);
  }

  const spanHours = Math.max(1, endH - startH);
  const pxPerHour = options.targetHeightPx
    ? Math.floor(options.targetHeightPx / spanHours)
    : (options.pxPerHour || 36);
  const totalHeight = spanHours * pxPerHour;

  const hoursArr = [];
  for (let h = startH; h <= endH; h++) hoursArr.push(h);

  return `
    <div class="vsched-static" style="--pxh:${pxPerHour}px;">
      <div class="vsched-static-head" style="grid-template-columns: 44px repeat(${days.length}, 1fr);">
        <div class="vsched-day-title" style="border-left:none;">Tid</div>
        ${days.map((d, dIdx) => {
          const iso = datesMap?.[d.key] || '';
          const dm = iso ? ` ${formatShortDayMonth(iso)}` : '';
          const tm = options.travelMeta;
          const isStartCol = tm?.startTime && ((tm.startDate && iso === tm.startDate) || (!tm.startDate && dIdx === 0));
          const isEndCol = tm?.endTime && ((tm.endDate && iso === tm.endDate) || (!tm.endDate && dIdx === days.length - 1));
          const tBadges = [
            isStartCol ? `🛫 ${tm.startTime}` : '',
            isEndCol ? `🛬 ${tm.endTime}` : ''
          ].filter(Boolean).join(' · ');
          return `<div class="vsched-day-title">${escapeHtml(d.label + dm)}${tBadges ? `<div style="font-size:9px;font-weight:700;color:#1d4ed8;">${escapeHtml(tBadges)}</div>` : ''}</div>`;
        }).join('')}
      </div>
      <div class="vsched-static-body" style="grid-template-columns: 44px repeat(${days.length}, 1fr); height:${totalHeight}px;">
        <div class="vsched-time-col">
          ${hoursArr.slice(0, -1).map(h => `<div class="vsched-time-slot" style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`).join('')}
        </div>
        ${days.map(d => {
          const dayBlocks = list.filter(b => b.day === d.key && !b._underDisruptionMeal);
          const pSt = printDayStatus[d.key];
          return `
            <div class="vsched-day-col" style="height:${totalHeight}px;">
              ${hoursArr.slice(0, -1).map(() => `<div class="vsched-hour-line" style="height:${pxPerHour}px;"></div>`).join('')}
              ${(pSt && (pSt.kind === 'holiday' || pSt.kind === 'off_day') && dayBlocks.length === 0) ? `
                <div style="position:absolute;inset:8px 4px;border:1px dashed #cbd5e1;border-radius:6px;background:#f8fafc;display:flex;align-items:center;justify-content:center;text-align:center;padding:6px;font-size:11px;color:#475569;font-weight:700;">
                  ${pSt.kind === 'holiday' ? '🎉 ' : '🏖️ '}${escapeHtml(pSt.label)}<br/>(Undervisningsfri)
                </div>
              ` : ''}
              ${dayBlocks.map(b => {
                const durMin = Math.max(15, timeToMinutes(b.end) - timeToMinutes(b.start));
                const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
                const height = Math.max(17, (durMin / 60) * pxPerHour - 2);
                const isShort = height < 28;
                const hasOverwrites = b._isDisruption && b._overwrites && b._overwrites.length > 0;
                const posStyle = b._isOverwritten
                  ? 'left:calc(58% + 1px);right:2px;opacity:.55;text-decoration:line-through;'
                  : hasOverwrites
                    ? 'left:2px;width:calc(58% - 3px);z-index:3;'
                    : 'left:2px;right:2px;';

                const link = (options.semester && options.weekNum && !b._isOverwritten) ? resolveScheduleBlockLink(options.semester, options.weekNum, b) : null;
                const linkedSub = (link?.kind === 'single' && link.lesson?.title) ? link.lesson.title : (b.note || '');
                return `
                  <div class="vsched-block-static ${isShort ? 'is-short' : ''}" style="top:${top}px;min-height:${height}px;height:${height}px;${posStyle}background:${escapeHtml(b._isOverwritten ? '#e2e8f0' : (b.color || '#2563eb'))};color:${escapeHtml(b._isOverwritten ? '#64748b' : (b.textColor || '#fff'))};">
                    ${isShort
                      ? `<div class="vsb-inline"><span class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span> <span class="vsb-title">${escapeHtml(b.title)}${linkedSub ? ' · ' + escapeHtml(linkedSub) : ''}</span></div>`
                      : `<div class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
                         <div class="vsb-title">${escapeHtml(b.title)}</div>
                         ${linkedSub ? `<div class="vsb-note">${escapeHtml(linkedSub)}</div>` : ''}`
                    }
                  </div>
                `;
              }).join('')}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export function openBrandedWeekPrint({ title, subtitle, semesterTitle, schedule, dayCount, customDays = null, travelMeta = null, footerNote, semester, weekNum, baseSchedule }) {
  const wkObj = (semester && weekNum) ? (semester.weeks || []).find(w => w.week === Number(weekNum)) : null;
  const stats = computeVisualScheduleStats(schedule, ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'], baseSchedule, customDays, semester, wkObj);
  const gridHtml = renderStaticVisualScheduleHtml(schedule, { dayCount, customDays, travelMeta, autoFit: true, targetHeightPx: 575, semester, weekNum, baseSchedule });

  const printWin = window.open('', '_blank', 'width=1180,height=840');
  if (!printWin) {
    showToast('Tillad pop-up vinduer i browseren for at åbne uge-udskriften.');
    return;
  }

  printWin.document.write(`<!doctype html>
<html lang="da">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(title)} — Vejle Idrætshøjskole</title>
<style>
  @page { size: A4 landscape; margin: 7mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #fff; }
  .print-toolbar { background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; }
  .print-toolbar button { background: #2563eb; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
  .sheet { width: 100%; max-width: 1120px; margin: 10px auto; padding: 0 12px; display: flex; flex-direction: column; }
  .brand-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1d4ed8; padding-bottom: 7px; margin-bottom: 8px; }
  .brand-left { display: flex; align-items: center; gap: 12px; }
  .logo-svg-wrap { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; } .logo-svg-wrap svg { max-width: 44px; max-height: 44px; }
  .logo-box { width: 42px; height: 42px; border-radius: 9px; background: #1d4ed8; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 16px; letter-spacing: 1px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .school-name { font-size: 10px; font-weight: 800; letter-spacing: 1.8px; color: #1d4ed8; text-transform: uppercase; }
  h1 { margin: 1px 0 0; font-size: 20px; line-height: 1.15; }
  .meta-right { text-align: right; font-size: 11px; color: #475569; line-height: 1.35; }
  .meta-right strong { color: #0f172a; }
  .vsched-static { border: 1px solid #94a3b8; border-radius: 7px; overflow: hidden; width: 100%; }
  .vsched-static-head { display: grid; background: #f1f5f9; border-bottom: 1px solid #94a3b8; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .vsched-day-title { text-align: center; font-weight: 800; font-size: 11px; padding: 5px 4px; border-left: 1px solid #cbd5e1; text-transform: uppercase; letter-spacing: .5px; }
  .vsched-static-body { display: grid; position: relative; }
  .vsched-time-col { background: #f8fafc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .vsched-time-slot { font-size: 9.5px; font-weight: 600; color: #475569; text-align: right; padding: 2px 5px 0 0; border-bottom: 1px solid #e2e8f0; }
  .vsched-day-col { position: relative; border-left: 1px solid #cbd5e1; }
  .vsched-hour-line { border-bottom: 1px dashed #e2e8f0; }
  .vsched-block-static {
    position: absolute; border-radius: 4px;
    padding: 2px 5px; overflow: hidden;
    display: flex; flex-direction: column; justify-content: flex-start;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .vsched-block-static.is-short { padding: 1px 5px; justify-content: center; }
  .vsb-inline { font-size: 9.5px; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .vsb-time { font-size: 8.5px; font-weight: 700; opacity: .92; line-height: 1.1; }
  .vsb-title { font-size: 10.5px; font-weight: 800; line-height: 1.15; white-space: normal; word-break: break-word; }
  .vsb-note { font-size: 8.5px; opacity: .92; margin-top: 1px; line-height: 1.12; white-space: normal; word-break: break-word; }
  .print-sched-notes { margin-top: 6px; padding: 6px 10px; border: 1px solid #cbd5e1; border-left: 3px solid #2563eb; border-radius: 6px; background: #f8fafc; font-size: 10.5px; line-height: 1.35; color: #1e293b; }
  .print-sched-notes p, .print-sched-notes ul, .print-sched-notes ol { margin: 2px 0; }
  .print-sched-notes ul, .print-sched-notes ol { padding-left: 18px; }
  .brand-footer { margin-top: 6px; display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
  @media print {
    .no-print { display: none !important; }
    .sheet { margin: 0; max-width: none; padding: 0; width: 100%; height: 194mm; justify-content: space-between; page-break-after: avoid; }
  }
</style>
</head>
<body>
  <div class="print-toolbar no-print">
    <span>Forhåndsvisning af brandet A4-liggende ugeskema (tilpasset præcis 1 side)</span>
    <button onclick="window.print()">🖨 Udskriv / Gem som PDF</button>
  </div>
  <div class="sheet">
    <div class="brand-header">
      <div class="brand-left">
        ${window.__vihSettings?.logoSvg ? `<div class="logo-svg-wrap">${window.__vihSettings.logoSvg}</div>` : `<div class="logo-box">${escapeHtml(window.__vihSettings?.shortCode || 'VIH')}</div>`}
        <div>
          <div class="school-name">${escapeHtml(window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole')} · ${escapeHtml(semesterTitle || 'Forår 2027')}</div>
          <h1>${escapeHtml(title)}</h1>
        </div>
      </div>
      <div class="meta-right">
        <div><strong>${escapeHtml(subtitle || '')}</strong></div>
        <div>UV: <strong>${stats.hours} t.</strong> · Pæd. samvær: <strong>${stats.samvaerHours} t.</strong> · UBAK: <strong>${stats.ubakPct}%</strong> · <strong>${stats.daysCount} hele dage</strong></div>
      </div>
    </div>
    ${gridHtml}
    ${(scheduleNotesHtml && scheduleNotesHtml.replace(/<[^>]*>/g, '').trim()) ? `<div class="print-sched-notes">${sanitizeRichHtml(scheduleNotesHtml)}</div>` : ''}
    <div class="brand-footer">
      <span>${escapeHtml(footerNote || window.__vihSettings?.footerText || 'Ørnebjergvej 28 · 7100 Vejle · vih.dk')}</span>
      <span>Udskrevet ${new Date().toLocaleDateString('da-DK')}</span>
    </div>
  </div>
</body>
</html>`);
  printWin.document.close();
}

export function mountVisualScheduleEditor(container, {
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
  onChecklistItemPlaced,
  onSaveLinkedLesson,
  onBlockMoved,
  onToggleOffDay,
  onToggleHolidayTeaching,
  onOpenSpecialDay,
  onOpenCentralDayTypes,
  onNavigateWeek,
  onChange,
  scheduleNotesHtml = '',
  scheduleNoteConfig = null,
  onAfterRender = null,
  extraActionsHtml = ''
}) {
  const days = (Array.isArray(customDays) && customDays.length > 0)
    ? customDays
    : (dayCount === 7 ? DAYS_7 : DAYS_5);
  let items = normalizeScheduleForColumns(JSON.parse(JSON.stringify(schedule || [])), customDays);
  let editingId = null;
  let showHousePulseModal = false;
  let showSpecialSongsToggle = false;
  let dayCheckInfoKey = null;
  let showPresentationModal = false;
  let showPaletteEditorModal = false;
  let presentationZoom = 'fit'; // 'fit' | 'large' | 'xlarge'
  const pxPerHour = TIMELINE_CONFIG.pixelPerHour;
  let startH = TIMELINE_CONFIG.startHour;
  let endH = TIMELINE_CONFIG.endHour;

  const datesMap = (Array.isArray(customDays) && customDays.length > 0)
    ? Object.fromEntries(customDays.map(c => [c.key, c.isoDate]))
    : ((semester && weekNum) ? getWeekDatesMap(semester, weekNum) : null);
  const holidayMap = new Map(((semester && semester.holidays) || []).map(h => [h.date, h.name]));
  const teacherMap = new Map((teachersList || []).map(t => [t.id, t]));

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
    const src = (Array.isArray(disruptionPalette) && disruptionPalette.length > 0)
      ? disruptionPalette
      : (Array.isArray(window.__vihSettings?.customDisruptionPalette) && window.__vihSettings.customDisruptionPalette.length > 0
          ? window.__vihSettings.customDisruptionPalette
          : DISRUPTION_PALETTE);
    return src.map(d => ({ defaultStart: '10:00', quickOnOffDay: false, ...d, isDisruption: true }));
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

  function renderPaletteHtml() {
    if (mode === 'special') {
      return `
        <div class="vsched-palette">
          ${checklistChips.length ? `
            <div class="vsched-palette-title">Fra ugens tjekliste</div>
            ${checklistChips.map(p => chipHtml(p)).join('')}
          ` : ''}
          <div class="vsched-palette-title" style="${checklistChips.length ? 'margin-top:.55rem;' : ''}">Rejse-, Intro- & Temabrikker</div>
          ${SPECIAL_WEEK_PALETTE.map(p => chipHtml(p)).join('')}
          <details style="margin-top:.5rem;">
            <summary class="vsched-palette-title" style="cursor:pointer;">+ Normale fagblokke ▾</summary>
            <div style="display:flex;flex-direction:column;gap:.35rem;margin-top:.4rem;">
              ${NORMAL_PALETTE.map(p => chipHtml(p)).join('')}
            </div>
          </details>
        </div>
      `;
    }
    if (mode === 'week_override') {
      return `
        <div class="vsched-palette">
          ${checklistChips.length ? `
            <div class="vsched-palette-title">Fra ugens tjekliste</div>
            ${checklistChips.map(p => chipHtml(p)).join('')}
          ` : ''}
          <div class="vsched-palette-title-row" style="${checklistChips.length ? 'margin-top:.55rem;' : ''}">
            <span class="vsched-palette-title" style="margin:0;">Forstyrrelser & Indslag</span>
            ${onSaveDisruptionPalette ? `<button type="button" class="pal-edit-link-btn btn-open-pal-editor" title="Tilpas dine hurtig-indslag og brikker (fx Teamdyst, Fællesskab m.fl.)">✎ Tilpas</button>` : ''}
          </div>
          ${taggedDisruptions.map(p => chipHtml(p)).join('')}
          <details style="margin-top:.5rem;">
            <summary class="vsched-palette-title" style="cursor:pointer;">+ Normale fagblokke ▾</summary>
            <div style="display:flex;flex-direction:column;gap:.35rem;margin-top:.4rem;">
              ${NORMAL_PALETTE.map(p => chipHtml(p)).join('')}
            </div>
          </details>
        </div>
      `;
    }
    return `
      <div class="vsched-palette">
        <div class="vsched-palette-title">Fagblokke (Normaluge)</div>
        ${NORMAL_PALETTE.map(p => chipHtml(p)).join('')}
      </div>
    `;
  }

  function commit(newItems) {
    // Rens interne _-annoteringer før lagring
    const clean = newItems.filter(x => !x._fromSpecialDayId && !String(x.id || '').startsWith('sdproj::')).map(({ _isDisruption, _isOverwritten, _overwrittenBy, _overwrites, _mealOverlapMin, _underDisruptionMeal, _fromSpecialDayId, _fromSpecialDayTitle, _fromSpecialDayIcon, ...rest }) => rest);
    items = clean;
    render();
    if (onChange) onChange(clean);
  }

  container.innerHTML = `
    <div class="vsched-wrap">
      <div class="vsched-top-slot"></div>
      <div class="vsched-main">
        <div class="vsched-pal-slot"></div>
        <div class="vsched-right-col">
          <div class="vsched-grid-slot"></div>
          ${scheduleNoteConfig ? `
            <div class="sched-note-under-box">
              ${createCompactNoteEditorHtml(
                scheduleNoteConfig.id || 'rte-sched-note',
                scheduleNoteConfig.label || '📝 Kort note til skemaet',
                scheduleNoteConfig.initialHtml || '',
                scheduleNoteConfig.placeholder || 'Skriv en kort formateret note under skemaet...'
              )}
            </div>
          ` : ''}
        </div>
      </div>
    </div>
    <div class="vsched-modals-slot"></div>
  `;

  const topSlot = container.querySelector('.vsched-top-slot');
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
    const effWeekObj = (mode === 'week_override')
      ? (weekObj || ((semester && weekNum) ? (semester.weeks || []).find(w => w.week === Number(weekNum)) : null))
      : null;
    taggedDisruptions = getActiveDisruptionList();
    allPaletteItems = [...NORMAL_PALETTE, ...taggedDisruptions, ...SPECIAL_WEEK_PALETTE, ...checklistChips];
    const quickOffDayItems = taggedDisruptions.filter(p => p.quickOnOffDay);

    const stats = computeVisualScheduleStats(items, ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'], effBase, customDays, semester, effWeekObj);
    const annotatedItems = stats.annotated;
    const dayStatusMap = stats.dayStatusMap || {};

    // Beregn Viggo-status pr. dag (vises KUN på dage der afviger fra standard-grundskemaet!)
    const viggoByDay = {};
    const viggoEntriesForWeek = [];
    let viggoSyncedCount = 0;
    if (semester && (mode === 'week_override' || mode === 'special')) {
      for (const d of days) {
        const iso = datesMap ? (datesMap[d.key] || '') : '';
        const fbKey = viggoFallbackPrefix ? `${viggoFallbackPrefix}::${d.key}` : `wk${weekNum || 0}::${d.key}`;
        const vInfo = evaluateDayViggoStatus({
          mode,
          dayKey: d.key,
          isoDate: iso,
          fallbackViggoKey: fbKey,
          dayStatus: dayStatusMap[d.key] || null,
          annotatedDayBlocks: annotatedItems.filter(b => b.day === d.key),
          baseDayBlocks: (effBase || []).filter(b => b.day === d.key),
          isAlternateTemplate,
          viggoSyncedDates: semester.viggoSyncedDates || {}
        });
        viggoByDay[d.key] = vInfo;
        if (vInfo.showDot) {
          viggoEntriesForWeek.push({ dayKey: d.key, viggoKey: vInfo.viggoKey, sig: vInfo.sig, status: vInfo.status });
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

    topSlot.innerHTML = `
        <div class="vsched-topbar">
          <div class="vsched-stats">
            <span class="vstat ${stats.hours >= 21 ? 'ok' : 'warn'}"><strong>${stats.hours}</strong> UV-timer</span>
            <span class="vstat"><strong>${stats.samvaerHours}</strong> t. pæd. samvær</span>
            <span class="vstat ${stats.ubakPct >= 50 ? 'ok' : ''}"><strong>${stats.ubakPct}%</strong> UBAK (${stats.ubakHours} t.)</span>
            <span class="vstat ${stats.daysCount >= 5 ? 'ok' : 'warn'}" title="Mindst 2 krydser på forskellige sider af et måltid (Morgen / Eftermiddag / Aften)"><strong>${stats.daysCount}</strong> hele dage</span>
            ${viggoEntriesForWeek.length > 0 && onBatchViggoWeek ? `
              <button type="button" class="vstat vstat-viggo-btn ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-all-synced' : ''}" id="btn-viggo-week-batch" title="Klik for at markere alle ${viggoEntriesForWeek.length} tilpassede dage i denne uge som lagt i Viggo (eller nulstille)">
                <span class="viggo-mini-dot ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-synced' : 'is-pending'}"></span>
                Viggo: <strong>${viggoSyncedCount}/${viggoEntriesForWeek.length}</strong>${viggoSyncedCount === viggoEntriesForWeek.length ? ' ✓' : ''}
              </button>
            ` : ''}
          </div>
          <div class="head-actions">
            ${extraActionsHtml}
            ${semester && weekNum && mode === 'week_override' ? `
              <button type="button" class="btn btn-outline btn-sm" id="btn-house-pulse">🏠 Hvad sker der i huset?</button>
            ` : ''}
            <button type="button" class="btn btn-outline btn-sm" id="btn-vsched-print">🖨 Print (A4)</button>
            <button type="button" class="btn btn-outline btn-sm vsched-fullscreen-corner-btn" id="btn-vsched-present" title="Fuldskærm / Lærermøde-visning" aria-label="Åbn i fuldskærm">⛶</button>
          </div>
        </div>
    `;

    palSlot.innerHTML = renderPaletteHtml();

    gridSlot.innerHTML = `
          <div class="vsched-grid-scroll">
            <div class="vsched-grid-head" style="grid-template-columns: 50px repeat(${days.length}, minmax(${days.length > 5 ? 124 : 134}px, 1fr));">
              <div class="vsched-corner">Tid</div>
              ${days.map((d, dIdx) => {
                const dc = stats.dayChecks[d.key] || { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
                const iso = datesMap ? datesMap[d.key] : '';
                const holName = iso ? holidayMap.get(iso) : '';
                const dSt = dayStatusMap[d.key];
                const isOff = dSt?.kind === 'off_day';
                const isAlt = dSt?.kind === 'alt_program';
                const isHolClosed = dSt?.kind === 'holiday';
                const isSpecDay = dSt?.kind === 'special_day';

                const isStartCol = travelMeta?.startTime && ((travelMeta.startDate && iso === travelMeta.startDate) || (!travelMeta.startDate && dIdx === 0));
                const isEndCol = travelMeta?.endTime && ((travelMeta.endDate && iso === travelMeta.endDate) || (!travelMeta.endDate && dIdx === days.length - 1));
                const sTod = isStartCol ? describeTimeOfDay(travelMeta.startTime) : null;
                const eTod = isEndCol ? describeTimeOfDay(travelMeta.endTime) : null;

                // Vis KUN advarsel (!) hvis dagen er en aktiv undervisningsdag der mangler skemabrikker før/efter måltider (ingen grøn ✓ når alt er i orden!)
                const showMealWarn = !dc.fullDay && !isHolClosed && !isOff;
                const warnTitle = `Advarsel: Kun ${dc.count}/2 krævede måltidssider (før/efter måltid) har skemabrikker på ${d.label} — klik for forklaring`;

                const showCog = mode === 'week_override' && onToggleOffDay && !isSpecDay;
                const cogActive = Boolean(isOff || isAlt || (holName && !isHolClosed));
                const vInfo = viggoByDay[d.key];
                const showViggo = Boolean(vInfo && vInfo.showDot);

                return `<div class="vsched-col-head ${(isHolClosed || isOff) ? 'is-holiday-col' : ''} ${(isSpecDay || isAlt) ? 'is-specday-col' : ''}">
                  <div class="vcol-clean-header ${showCog ? 'has-cog' : ''}">
                    ${(showMealWarn || showViggo) ? `
                      <span class="vcol-badges-inline">
                        ${showMealWarn ? `<button type="button" class="day-check-dot is-warn" data-day="${d.key}" title="${escapeHtml(warnTitle)}">!</button>` : ''}
                        ${showViggo ? (() => {
                          const vCls = vInfo.status === 'synced' ? 'is-synced' : vInfo.status === 'changed' ? 'is-changed' : 'is-pending';
                          const vTip = vInfo.status === 'synced'
                            ? `✓ Lagt i Viggo${vInfo.record?.by ? ' (' + vInfo.record.by + ')' : ''} — klik for at fjerne markering`
                            : vInfo.status === 'changed'
                              ? '⚠️ Skemaet på dagen er ændret efter det blev lagt i Viggo — klik for at bekræfte opdateret i Viggo'
                              : 'Mangler i Viggo (særlig tilrettelse på dagen) — klik når dagen er lagt i Viggo';
                          return `<button type="button" class="viggo-day-dot ${vCls}" data-vkey="${escapeHtml(vInfo.viggoKey)}" data-vsig="${escapeHtml(vInfo.sig)}" title="${escapeHtml(vTip)}">V</button>`;
                        })() : ''}
                      </span>
                    ` : ''}
                    <span class="vcol-day-label">${escapeHtml(d.label)}</span>
                    ${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
                    ${showCog ? `
                      <button type="button" class="vcol-cog-btn vcol-cog-float ${cogActive ? 'is-active' : ''}" data-day="${d.key}" title="Indstil dagstype (Normaldag, Alternativt program, Fridag eller Helligdags-override)">⚙️</button>
                    ` : ''}
                  </div>
                  ${isStartCol ? `<div class="vcol-travel-tag is-start" title="Start / Afrejse kl. ${escapeHtml(travelMeta.startTime)}">🛫 Start ${escapeHtml(travelMeta.startTime)}${sTod ? ` · ${sTod.icon} ${sTod.period}` : ''}</div>` : ''}
                  ${isEndCol ? `<div class="vcol-travel-tag is-end" title="Slut / Hjemkomst kl. ${escapeHtml(travelMeta.endTime)}">🛬 Slut ${escapeHtml(travelMeta.endTime)}${eTod ? ` · ${eTod.icon} ${eTod.period}` : ''}</div>` : ''}
                  ${isHolClosed ? `
                    <div class="vcol-holiday-tag" title="${escapeHtml(holName)} (Undervisningsfri — klik ⚙️ i hjørnet for evt. override)">
                      <span>🎉 ${escapeHtml(holName)}</span>
                    </div>
                  ` : holName ? `
                    <div class="vcol-holiday-tag" style="background:#dcfce7;color:#166534;" title="Helligdag med aktivt skema (klik ⚙️ i hjørnet for at lukke dagen igen)">
                      <span>🎉 ${escapeHtml(holName)} (UV aktiv)</span>
                    </div>
                  ` : ''}
                  ${isAlt ? `<div class="vcol-altprog-tag" title="Normalfag udgår — eleverne har alternativt program">🔄 ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isOff ? `<div class="vcol-offday-tag" title="Undervisningsfri / Restitutionsdag">🏖️ ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isSpecDay ? `<button type="button" class="vcol-specday-tag btn-jump-specday" data-swid="${escapeHtml(dSt.specialWeekId)}" title="Klik for at redigere ${escapeHtml(dSt.label)}">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)} ↗</button>` : ''}
                </div>`;
              }).join('')}
            </div>

            <div class="vsched-grid-body" style="grid-template-columns: 50px repeat(${days.length}, minmax(${days.length > 5 ? 124 : 134}px, 1fr)); height:${totalHeight}px;">
              <div class="vsched-hours-col">
                ${hoursArr.slice(0, -1).map(h => `<div class="vsched-hour-label" style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`).join('')}
              </div>

              ${days.map(d => {
                const dayBlocks = annotatedItems.filter(b => b.day === d.key);
                const nonPauseBlocks = dayBlocks.filter(b => b.type !== 'pause');
                const dSt = dayStatusMap[d.key];
                const isClosedDay = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
                const isAltDay = dSt?.kind === 'alt_program';
                return `
                  <div class="vsched-drop-col ${isClosedDay ? 'is-holiday-drop' : ''}" data-day="${d.key}" style="height:${totalHeight}px;">
                    ${hoursArr.slice(0, -1).map(() => `<div class="vsched-grid-line" style="height:${pxPerHour}px;"></div>`).join('')}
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
                    ${dayBlocks.map(b => {
                      const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
                      const height = Math.max(24, ((timeToMinutes(b.end) - timeToMinutes(b.start)) / 60) * pxPerHour - 2);
                      const isPause = b.type === 'pause';

                      // Side-om-side visning når en forstyrrelse overskriver moduler i normalskemaet!
                      const hasOverwrites = b._isDisruption && b._overwrites && b._overwrites.length > 0;
                      const isOverwritten = Boolean(b._isOverwritten);
                      const isUnderMeal = Boolean(b._underDisruptionMeal);

                      let layoutStyle = '';
                      if (isOverwritten || isUnderMeal) {
                        layoutStyle = 'left:calc(58% + 2px);right:3px;z-index:3;';
                      } else if (hasOverwrites) {
                        layoutStyle = 'left:4px;width:calc(58% - 4px);z-index:6;';
                      }

                      if (isOverwritten) {
                        return `
                          <div class="vsched-block is-overwritten-base" data-bid="${escapeHtml(b.id)}"
                               style="top:${top}px;height:${height}px;${layoutStyle}"
                               title="Overskrevet i denne uge af: ${escapeHtml(b._overwrittenBy || 'forstyrrelse')} (tæller 0 timer — gendannes automatisk hvis forstyrrelsen slettes)">
                            <div class="vb-head"><span>${escapeHtml(b.start)}–${escapeHtml(b.end)}</span></div>
                            <div class="vb-title">✗ ${escapeHtml(b.title)}</div>
                          </div>
                        `;
                      }

                      // Kobling til indholdsplanen ligger gemt bag skemabrikken, indtil man klikker på den!
                      const link = (semester && weekNum && !isPause && !b._isDisruption) ? resolveScheduleBlockLink(semester, weekNum, b) : null;
                      let overwritesHtml = '';
                      let hoverHint = `${b.title} (${b.start}–${b.end})`;
                      let songCount = (!link && mode === 'special') ? parseSongsList(b.songs).length : 0;

                      if (hasOverwrites) {
                        const names = [...new Set(b._overwrites.map(o => o.title))].join(', ');
                        overwritesHtml = `<div class="vb-overwrites-tag" title="Overskriver i normalskemaet: ${escapeHtml(names)}">↷ Overskriver: ${escapeHtml(names)}</div>`;
                        hoverHint += ` — Overskriver: ${names}`;
                      } else if (link?.kind === 'single') {
                        const les = link.lesson;
                        if (les?.cancelled) hoverHint += ' — Aflyst';
                        else if (les?.title) hoverHint += ` — ${les.title}`;
                        else hoverHint += ' — Klik for at planlægge dagens indhold';
                      } else if (link?.kind === 'parallel') {
                        const plannedCnt = link.items.filter(it => it.lesson && (it.lesson.title || '').trim() && !it.lesson.cancelled).length;
                        hoverHint += ` — Klik for at se dagens ${link.items.length} hold (${plannedCnt}/${link.items.length} har emne)`;
                      }

                      const isProjSd = Boolean(b._fromSpecialDayId);
                      if (isProjSd) {
                        hoverHint = `${b._fromSpecialDayTitle}: ${b.title} (${b.start}–${b.end}) — Klik for at redigere forløbets detailplan`;
                      }
                      const isCompact30 = height < 36;
                      return `
                        <div class="vsched-block ${isPause ? 'is-pause' : ''} ${isCompact30 ? 'is-compact-30' : ''} ${isProjSd ? 'is-projected-specday' : ''}" ${isProjSd ? '' : 'draggable="true"'} data-bid="${escapeHtml(b.id)}" ${isProjSd ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}
                             title="${escapeHtml(hoverHint)}"
                             style="top:${top}px;height:${height}px;${layoutStyle}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
                          ${isCompact30 ? `
                            <div class="vb-compact-line">
                              <span class="vb-compact-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span class="vb-compact-title">${isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</span>
                              ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
                            </div>
                          ` : `
                            <div class="vb-head">
                              <span>${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span style="display:inline-flex;align-items:center;gap:3px;">
                                ${(!link && !isPause && (b.content || '').trim()) ? `<span title="Har modul-indholdsplan">📝</span>` : ''}
                                ${(!link && !isPause && normalizeLinksArray(b.links).length > 0) ? `<span title="${normalizeLinksArray(b.links).length} link(s) på modulet">🔗${normalizeLinksArray(b.links).length > 1 ? normalizeLinksArray(b.links).length : ''}</span>` : ''}
                                ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
                              </span>
                            </div>
                            <div class="vb-title">${isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</div>
                            ${overwritesHtml}
                            ${isProjSd && height > 44 ? `<div class="vb-note" style="opacity:.9;">Fra ${escapeHtml(b._fromSpecialDayTitle.replace(/\s*\([^)]*\)\s*$/g, ''))} ↗</div>` : ''}
                            ${!isProjSd && !overwritesHtml && b.note && height > 42 ? `<div class="vb-note">${escapeHtml(b.note)}</div>` : ''}
                            ${songCount > 0 && height > 42 ? `<div class="vb-note">🎵 ${songCount} sang(e)</div>` : ''}
                          `}
                          ${!isProjSd ? `<div class="vb-resize" data-bid="${escapeHtml(b.id)}" title="Træk for at ændre sluttid"></div>` : ''}
                        </div>
                      `;
                    }).join('')}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
    `;

    modalsSlot.innerHTML = `
      <div class="modal ${editingId ? '' : 'hidden'}" id="vsched-modal">
        ${editingId ? renderBlockModal(annotatedItems.find(x => x.id === editingId), days) : ''}
      </div>

      <div class="modal ${showHousePulseModal ? '' : 'hidden'}" id="house-pulse-modal">
        ${showHousePulseModal ? renderHousePulseModal(annotatedItems, days, dayStatusMap) : ''}
      </div>

      <div class="modal ${dayCheckInfoKey ? '' : 'hidden'}" id="day-check-info-modal">
        ${dayCheckInfoKey ? renderDayCheckInfoModal(dayCheckInfoKey, days, stats.dayChecks, dayStatusMap) : ''}
      </div>

      <div class="modal ${showPaletteEditorModal ? '' : 'hidden'}" id="palette-editor-modal">
        ${showPaletteEditorModal ? `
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
        ` : ''}
      </div>

      ${showPresentationModal ? renderPresentationOverlayHtml(annotatedItems, days, stats, dayStatusMap, viggoByDay) : ''}
    `;

    bindEvents(annotatedItems);
    if (typeof onAfterRender === 'function') onAfterRender(container);
  }

  function renderDayCheckInfoModal(dKey, daysList, dayChecksMap, dStatusMap) {
    const dayObj = daysList.find(x => x.key === dKey) || { key: dKey, label: dKey };
    const dc = dayChecksMap[dKey] || { morning: false, afternoon: false, evening: false, count: 0, fullDay: false };
    const iso = datesMap ? datesMap[dKey] : '';
    const dSt = dStatusMap?.[dKey];
    const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';

    return `
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">${dc.fullDay ? '✅' : isClosed ? '🏖️' : '⚠️'} ${escapeHtml(dayObj.label)}${iso ? ` ${escapeHtml(formatShortDayMonth(iso))}` : ''} — Dagsstatus</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Højskolelovens krav om 5 hele undervisningsdage pr. kursusuge.</p>
          </div>
          <button type="button" class="modal-close-corner" id="dc-info-close" title="Luk">✕</button>
        </div>

        <div class="dc-explain-box ${dc.fullDay ? 'is-ok' : isClosed ? 'is-neutral' : 'is-warn'}">
          <strong>${dc.fullDay
            ? '✓ Opfyldt: Tæller som 1 hel undervisningsdag'
            : isClosed
              ? `Ingen skemalagt undervisning (${escapeHtml(dSt.label)})`
              : `⚠ Mangler aktivitet (${dc.count} af 2 krævede afsnit opfyldt)`
          }</strong>
          <div class="small" style="margin-top:.3rem;line-height:1.45;">
            For at tælle som <strong>1 hel undervisningsdag</strong> skal der ligge skemalagt undervisning eller pædagogisk tilrettelagt samvær på <strong>mindst 2 forskellige sider af dagens hovedmåltider</strong>:
          </div>
        </div>

        <div class="dc-slots-list">
          <div class="dc-slot-row ${dc.morning ? 'is-met' : ''}">
            <span class="dc-slot-icon">${dc.morning ? '✅' : '⚪'}</span>
            <div>
              <strong>Formiddag / Morgen (før frokost kl. 12:00)</strong>
              <div class="small muted">${dc.morning ? 'Har skemalagt modul før frokost' : 'Ingen moduler før kl. 12:00'}</div>
            </div>
          </div>
          <div class="dc-slot-row ${dc.afternoon ? 'is-met' : ''}">
            <span class="dc-slot-icon">${dc.afternoon ? '✅' : '⚪'}</span>
            <div>
              <strong>Eftermiddag (mellem frokost og aftensmad, 12:30–17:30)</strong>
              <div class="small muted">${dc.afternoon ? 'Har skemalagt modul om eftermiddagen' : 'Ingen moduler mellem kl. 12:30 og 17:30'}</div>
            </div>
          </div>
          <div class="dc-slot-row ${dc.evening ? 'is-met' : ''}">
            <span class="dc-slot-icon">${dc.evening ? '✅' : '⚪'}</span>
            <div>
              <strong>Aften (efter aftensmad, fra kl. 18:00)</strong>
              <div class="small muted">${dc.evening ? 'Har skemalagt aftenmodul / højskoleaften / samvær' : 'Ingen skemalagte moduler efter kl. 18:00'}</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderPresentationOverlayHtml(annotatedItems, daysList, stats, dStatusMap, viggoByDay = {}) {
    const visibleBlocks = annotatedItems.filter(b => !b._isOverwritten && !b._underDisruptionMeal);
    let minM = 7 * 60 + 15;
    let maxM = 21 * 60 + 30;
    if (visibleBlocks.length > 0) {
      minM = Math.min(...visibleBlocks.map(b => timeToMinutes(b.start)));
      maxM = Math.max(...visibleBlocks.map(b => timeToMinutes(b.end)));
    }
    const pStartH = Math.max(0, Math.floor(minM / 60));
    const pEndH = Math.min(24, Math.max(pStartH + 8, Math.ceil(maxM / 60)));
    const spanH = Math.max(6, pEndH - pStartH);

    const viewportH = typeof window !== 'undefined' ? Math.max(620, window.innerHeight - 165) : 760;
    const fitPx = Math.max(68, Math.min(115, Math.floor(viewportH / spanH)));
    const pPx = presentationZoom === 'xlarge' ? 112 : presentationZoom === 'large' ? 90 : fitPx;
    const pTotalH = spanH * pPx;

    const pHours = [];
    for (let h = pStartH; h <= pEndH; h++) pHours.push(h);

    return `
      <div class="vsched-present-overlay" id="vsched-present-overlay">
        <div class="vpresent-topbar">
          <div class="vpresent-title-area">
            ${typeof onNavigateWeek === 'function' ? `
              <button type="button" class="btn btn-sm btn-outline" id="vp-prev-wk" title="Forrige uge">←</button>
            ` : ''}
            <div>
              <h2 class="vpresent-h2">📺 ${escapeHtml(title)}</h2>
              <div class="vpresent-sub">
                <span><strong>${stats.hours}</strong> UV-timer</span> ·
                <span><strong>${stats.samvaerHours}</strong> t. pæd. samvær</span> ·
                <span><strong>${stats.ubakPct}%</strong> UBAK</span> ·
                <span><strong>${stats.daysCount}</strong> hele dage</span>
                ${subtitle ? ` · <span>${escapeHtml(subtitle)}</span>` : ''}
              </div>
            </div>
            ${typeof onNavigateWeek === 'function' ? `
              <button type="button" class="btn btn-sm btn-outline" id="vp-next-wk" title="Næste uge">→</button>
            ` : ''}
          </div>

          <div class="vpresent-actions">
            <div class="seg-group">
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'fit' ? 'active' : ''}" data-zoom="fit">Tilpas skærm</button>
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'large' ? 'active' : ''}" data-zoom="large">Stor</button>
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'xlarge' ? 'active' : ''}" data-zoom="xlarge">Ekstra stor</button>
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="vp-open-hp">🏠 Hvad sker der i huset?</button>
            <button type="button" class="btn btn-sm btn-outline" id="vp-print">🖨 Print A4</button>
            <button type="button" class="modal-close-corner" id="vp-close" title="Luk fuldskærm (Esc)">✕</button>
          </div>
        </div>

        <div class="vpresent-canvas">
          <div class="vpresent-grid-head" style="grid-template-columns: 58px repeat(${daysList.length}, minmax(160px, 1fr));">
            <div class="vsched-corner">Tid</div>
            ${daysList.map((d, dIdx) => {
              const dc = stats.dayChecks[d.key] || { fullDay: false };
              const iso = datesMap ? datesMap[d.key] : '';
              const dSt = dStatusMap?.[d.key];
              const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
              const isSpec = dSt?.kind === 'special_day';
              const isAlt = dSt?.kind === 'alt_program';
              const isStartCol = travelMeta?.startTime && ((travelMeta.startDate && iso === travelMeta.startDate) || (!travelMeta.startDate && dIdx === 0));
              const isEndCol = travelMeta?.endTime && ((travelMeta.endDate && iso === travelMeta.endDate) || (!travelMeta.endDate && dIdx === daysList.length - 1));
              return `
                <div class="vpresent-col-head ${isClosed ? 'is-holiday-col' : ''} ${(isSpec || isAlt) ? 'is-specday-col' : ''}">
                  <div class="vcol-clean-header" style="font-size:1rem;">
                    ${((!dc.fullDay && !isClosed) || (viggoByDay[d.key] && viggoByDay[d.key].showDot)) ? `
                      <span class="vcol-badges-inline">
                        ${(!dc.fullDay && !isClosed) ? `<span class="day-check-dot is-warn" style="pointer-events:none;">!</span>` : ''}
                        ${(() => {
                          const vInfo = viggoByDay[d.key];
                          if (!vInfo || !vInfo.showDot) return '';
                          const vCls = vInfo.status === 'synced' ? 'is-synced' : vInfo.status === 'changed' ? 'is-changed' : 'is-pending';
                          return `<span class="viggo-day-dot ${vCls}" style="pointer-events:none;">V</span>`;
                        })()}
                      </span>
                    ` : ''}
                    <span class="vcol-day-label">${escapeHtml(d.label)}</span>
                    ${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
                  </div>
                  ${isStartCol ? `<div class="vcol-travel-tag is-start">🛫 Start ${escapeHtml(travelMeta.startTime)}</div>` : ''}
                  ${isEndCol ? `<div class="vcol-travel-tag is-end">🛬 Slut ${escapeHtml(travelMeta.endTime)}</div>` : ''}
                  ${dSt?.kind === 'holiday' ? `<div class="vcol-holiday-tag">🎉 ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isOffTag(dSt)}
                  ${isAlt ? `<div class="vcol-altprog-tag">🔄 ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isSpec ? `<div class="vcol-specday-tag" style="cursor:default;">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>

          <div class="vpresent-grid-body" style="grid-template-columns: 58px repeat(${daysList.length}, minmax(160px, 1fr)); height:${pTotalH}px;">
            <div class="vsched-hours-col">
              ${pHours.slice(0, -1).map(h => `<div class="vsched-hour-label" style="height:${pPx}px;font-size:.82rem;font-weight:700;">${String(h).padStart(2, '0')}:00</div>`).join('')}
            </div>

            ${daysList.map(d => {
              const dayBlocks = visibleBlocks.filter(b => b.day === d.key);
              const dSt = dStatusMap?.[d.key];
              const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
              return `
                <div class="vpresent-day-col ${isClosed ? 'is-holiday-drop' : ''}" style="height:${pTotalH}px;">
                  ${pHours.slice(0, -1).map(() => `<div class="vsched-grid-line" style="height:${pPx}px;"></div>`).join('')}
                  ${isClosed && dayBlocks.length === 0 ? `
                    <div class="vsched-closed-day-card">
                      <div class="vcdc-icon">${dSt.kind === 'holiday' ? '🎉' : '🏖️'}</div>
                      <div class="vcdc-title" style="font-size:.98rem;">${escapeHtml(dSt.label)}</div>
                      <div class="vcdc-sub">Undervisningsfri</div>
                    </div>
                  ` : ''}
                  ${dayBlocks.map(b => {
                    const sM = timeToMinutes(b.start);
                    const eM = timeToMinutes(b.end);
                    const durM = Math.max(15, eM - sM);
                    const top = ((sM - pStartH * 60) / 60) * pPx;
                    const height = Math.max(28, (durM / 60) * pPx - 3);
                    const isPause = b.type === 'pause';
                    const isShort = height < 48;

                    const link = (semester && weekNum && !isPause && !b._isDisruption && !b._fromSpecialDayId)
                      ? resolveScheduleBlockLink(semester, weekNum, b)
                      : null;

                    let detailTxt = '';
                    if (link?.kind === 'single' && link.lesson) {
                      const les = link.lesson;
                      const ag = Array.isArray(les.agendaItems) && les.agendaItems.length > 0
                        ? les.agendaItems.map(a => a.title).join(' · ')
                        : '';
                      if (les.cancelled) detailTxt = '🚫 Aflyst';
                      else if (les.title && ag) detailTxt = `${les.title} (+ ${ag})`;
                      else if (les.title) detailTxt = les.title;
                      else if (ag) detailTxt = `📢 ${ag}`;
                    } else if (link?.kind === 'parallel') {
                      const plannedCnt = link.items.filter(it => it.lesson && (it.lesson.title || '').trim() && !it.lesson.cancelled).length;
                      detailTxt = `${link.items.length} hold (${plannedCnt} med emne)`;
                    } else if (b.content) {
                      detailTxt = b.content;
                    } else if (b.note) {
                      detailTxt = b.note;
                    }

                    return `
                      <div class="vpresent-block ${isPause ? 'is-pause' : ''} ${isShort ? 'is-short-pres' : ''}"
                           data-bid="${escapeHtml(b.id)}"
                           ${b._fromSpecialDayId ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}
                           style="top:${top}px;height:${height}px;background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
                        ${isShort ? `
                          <div class="vpb-oneline">
                            <span class="vpb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                            <strong class="vpb-title">${b._fromSpecialDayIcon ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</strong>
                            ${detailTxt ? `<span class="vpb-sub-inline">— ${escapeHtml(detailTxt)}</span>` : ''}
                            ${b.type === 'undervisning' ? `<span class="vb-ubak" style="margin-left:auto;">${b.ubakPct ?? 0}%</span>` : ''}
                          </div>
                        ` : `
                          <div class="vpb-head">
                            <span class="vpb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                            ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
                          </div>
                          <div class="vpb-title">${b._fromSpecialDayIcon ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${escapeHtml(b.title)}</div>
                          ${detailTxt ? `<div class="vpb-detail">${escapeHtml(detailTxt)}</div>` : ''}
                          ${b.note && b.content && height > 78 ? `<div class="vpb-loc">📍 ${escapeHtml(b.note)}</div>` : ''}
                        `}
                      </div>
                    `;
                  }).join('')}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function isOffTag(dSt) {
    return dSt?.kind === 'off_day' ? `<div class="vcol-offday-tag">🏖️ ${escapeHtml(dSt.label)}</div>` : '';
  }

  function renderHousePulseModal(annotatedItems, daysList, dStatusMap = {}) {
    return `
      <div class="modal-card" style="max-width:880px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">🏠 Hvad sker der i huset? — ${escapeHtml(title)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Klik på en dag for at folde den ind eller ud — eller brug knapperne til højre.</p>
          </div>
          <div style="display:flex;align-items:center;gap:.4rem;flex-shrink:0;">
            <button type="button" class="btn btn-sm btn-outline" id="hp-fold-all">▤ Fold alle</button>
            <button type="button" class="btn btn-sm btn-outline" id="hp-open-all">▦ Åbn alle</button>
            <button type="button" class="modal-close-corner" id="hp-close" title="Luk">✕</button>
          </div>
        </div>
        <div class="hp-days-stack">
          ${daysList.map(d => {
            const iso = datesMap ? datesMap[d.key] : '';
            const holName = iso ? holidayMap.get(iso) : '';
            const dSt = dStatusMap?.[d.key];
            const dayMods = annotatedItems
              .filter(b => b.day === d.key && b.type !== 'pause' && !b._isOverwritten)
              .sort((a, b) => a.start.localeCompare(b.start));

            return `
              <details class="hp-day-box hp-collapsible-day" ${dayMods.length > 0 ? 'open' : ''}>
                <summary class="hp-day-summary">
                  <div class="hp-day-sum-left">
                    <span class="hp-chevron">▸</span>
                    <strong>${escapeHtml(d.label)} ${iso ? escapeHtml(formatShortDayMonth(iso)) : ''}</strong>
                    ${holName ? `<span class="badge badge-bad">🎉 ${escapeHtml(holName)}</span>` : ''}
                    ${dSt?.kind === 'off_day' ? `<span class="badge badge-warn">🏖️ ${escapeHtml(dSt.label)}</span>` : ''}
                    ${dSt?.kind === 'alt_program' ? `<span class="badge badge-info">🔄 ${escapeHtml(dSt.label)}</span>` : ''}
                    ${dSt?.kind === 'special_day' ? `<span class="badge badge-warn">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)}</span>` : ''}
                  </div>
                  <span class="badge badge-neutral">${dayMods.length} ${dayMods.length === 1 ? 'modul' : 'moduler'}</span>
                </summary>
                <div class="hp-day-body">
                ${dayMods.length === 0 ? `<div class="small muted">Ingen aktive moduler denne dag.</div>` : `
                  <div class="hp-mods">
                    ${dayMods.map(m => {
                      const link = (semester && weekNum && !m._isDisruption) ? resolveScheduleBlockLink(semester, weekNum, m) : null;
                      if (link?.kind === 'single') {
                        const les = link.lesson;
                        const agList = Array.isArray(les?.agendaItems) ? les.agendaItems : [];
                        return `
                          <div class="hp-mod-row" style="flex-wrap:wrap;">
                            <span class="hp-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                            <span class="dot" style="background:${m.color}"></span>
                            <strong>${escapeHtml(m.title)}:</strong>
                            <span>${les?.cancelled ? '🚫 Aflyst' : escapeHtml(les?.title || (agList.length ? 'Dagsorden / orienteringer:' : '(Intet emne valgt endnu)'))}</span>
                            ${agList.map(a => `<span class="chip" style="margin:0;font-size:.73rem;background:#eff6ff;color:#1e40af;">📢 ${escapeHtml(a.title)}</span>`).join('')}
                          </div>
                        `;
                      }
                      if (link?.kind === 'parallel') {
                        return `
                          <div class="hp-mod-row is-parallel">
                            <div class="hp-parallel-head">
                              <span class="hp-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                              <span class="dot" style="background:${m.color}"></span>
                              <strong>${escapeHtml(m.title)} (${link.items.length} hold):</strong>
                            </div>
                            <div class="hp-hold-lines">
                              ${link.items.map(({ offering: off, lesson: les }) => {
                                const inits = (off.teachers || []).map(e => teacherMap.get(e)?.initials || '').filter(Boolean).join('+');
                                const showInits = inits && !(off.title || '').includes(`(${inits})`);
                                const hasTopic = Boolean(les?.title && les.title.trim());
                                return `
                                  <div class="hp-hold-line">
                                    <div class="hp-hold-name">
                                      <strong>${escapeHtml(off.title)}</strong>${showInits ? ` <span class="muted">(${escapeHtml(inits)})</span>` : ''}
                                    </div>
                                    <div class="hp-hold-topic ${!hasTopic && !les?.cancelled ? 'is-empty' : ''}">
                                      ${les?.cancelled ? '🚫 Aflyst' : hasTopic ? escapeHtml(les.title) : '— Intet emne valgt endnu'}
                                    </div>
                                    <button type="button" class="link-btn btn-hp-jump" data-group="${escapeHtml(off.group)}" data-oid="${escapeHtml(off.id)}">Åbn →</button>
                                  </div>
                                `;
                              }).join('')}
                            </div>
                          </div>
                        `;
                      }
                      return `
                        <div class="hp-mod-row">
                          <span class="hp-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
                          <span class="dot" style="background:${m.color}"></span>
                          <strong>${escapeHtml(m.title)}</strong>
                          ${m._overwrites?.length ? `<span class="small muted">(overskriver ${escapeHtml(m._overwrites.map(o => o.title).join(', '))})</span>` : ''}
                        </div>
                      `;
                    }).join('')}
                  </div>
                `}
                </div>
              </details>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderBlockModal(b, daysList) {
    if (!b) return '';
    const link = (semester && weekNum && b.type !== 'pause' && !b._isDisruption) ? resolveScheduleBlockLink(semester, weekNum, b) : null;
    const activeBookName = songbookService.getActiveBook().name || 'HSB';
    const hasLinkedContent = Boolean(link);

    // Sange vises KUN på koblede fællesfag med enableSongLog (Fællessang, Morgensamling, Connected, Højskoleaften),
    // eller som lille valgfri knap på temauge-/rejse-begivenheder (ALDRIG på almindelige fagblokke/grundskema!)
    const existingStandaloneSongs = parseSongsList(b.songs);
    const canToggleSpecialSongs = (mode === 'special' || b._isDisruption) && b.type !== 'pause' && !link;
    const showStandaloneSongs = canToggleSpecialSongs && (showSpecialSongsToggle || existingStandaloneSongs.length > 0);

    const scheduleMechanicsFields = `
      <div class="stack-form">
        <label>Modultitel i skemaet
          <input type="text" name="title" value="${escapeHtml(b.title)}" required />
        </label>
        <div class="form-grid-3">
          <label>Dag
            <select name="day">
              ${daysList.map(d => {
                const dm = datesMap?.[d.key] ? ` (${formatShortDayMonth(datesMap[d.key])})` : '';
                return `<option value="${d.key}" ${b.day === d.key ? 'selected' : ''}>${escapeHtml(d.label + dm)}</option>`;
              }).join('')}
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
            ${BLOCK_COLOR_SWATCHES.map(sw => {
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
          ${b._isDisruption && b._overwrites && b._overwrites.length > 0 ? `
            <div class="overwrites-info-box">
              <strong>↷ Overskriver i normalskemaet (tæller 0 t. mens forstyrrelsen ligger her):</strong>
              <div class="chip-wrap" style="margin-top:.35rem;">
                ${b._overwrites.map(o => `<span class="chip" style="background:#fee2e2;color:#991b1b;text-decoration:line-through;">${escapeHtml(o.title)} (${escapeHtml(o.start)}–${escapeHtml(o.end)})</span>`).join('')}
              </div>
            </div>
          ` : ''}

          <!-- 1) 1-TIL-1 FÆLLESFAG (HØJSKOLEAFTEN, FÆLLESSANG, CONNECTED, MORGENSAMLING M.FL.) -->
          ${link?.kind === 'single' ? (() => {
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

                ${showCourseSongs ? renderMultiSongPickerHtml({
                  pickerId: `vm-linked-songs-${b.id}`,
                  songsString: les?.songs || '',
                  editionLabel: activeBookName
                }) : ''}
              </div>
            `;
          })() : ''}

          <!-- 2) 1-TIL-MANGE HOLDBLOKKE (DGL, IDRÆT 1, IDRÆT 2, KOMPETENCEFAG, INSPIRATIONSFAG): "HVAD SKER DER I HUSET?" -->
          ${link?.kind === 'parallel' ? `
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
                ${link.items.map(({ offering: off, lesson: les }) => {
                  const inits = (off.teachers || []).map(e => teacherMap.get(e)?.initials || '').filter(Boolean).join('+');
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
                }).join('')}
              </div>
            </div>
          ` : ''}

          <!-- 3) STANDALONE MODUL-INDHOLDSPLAN & LINKS (På alle Rejser, Temauger, Særlige dage & Sær-indslag!) -->
          ${(!hasLinkedContent && b.type !== 'pause' && mode !== 'base') ? (() => {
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
          })() : ''}

          <!-- SKEMABRIK-INDSTILLINGER (Foldet sammen når man klikker på et fag i Uge-for-uge, så indholdet er i centrum!) -->
          ${hasLinkedContent ? `
            <details class="collapsible-card" style="border:1px solid var(--border);border-radius:8px;margin-bottom:.5rem;">
              <summary class="collapsible-summary" style="padding:.55rem .8rem;">
                <span class="small"><strong>⚙️ Tilpas skemabrik i denne uge</strong> (tidspunkt, dag, farve)</span>
                <span class="summary-toggle-label">Vis ▾</span>
              </summary>
              <div class="collapsible-body" style="padding:.75rem .85rem;">
                ${scheduleMechanicsFields}
              </div>
            </details>
          ` : scheduleMechanicsFields}

          ${canToggleSpecialSongs && !showStandaloneSongs ? `
            <button type="button" class="btn-link-tiny" id="btn-enable-special-songs" style="margin-bottom:.5rem;">
              + 🎵 Tilføj fællessange til denne begivenhed
            </button>
          ` : ''}

          ${showStandaloneSongs ? `
            <div style="margin-top:.35rem;">
              ${renderMultiSongPickerHtml({
                pickerId: `vm-songs-${b.id}`,
                songsString: b.songs || '',
                editionLabel: activeBookName
              })}
            </div>
          ` : ''}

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
    container.querySelectorAll('.drop-ghost').forEach(g => g.classList.add('hidden'));
    container.querySelectorAll('.vsched-drop-col').forEach(c => c.classList.remove('drag-over'));
  }

  function bindEvents(annotatedItems) {
    const effBase = mode === 'week_override' ? baseSchedule : null;

    const doPrint = () => {
      const liveNoteEl = container.closest('.card')?.querySelector('.rte-compact-editable');
      const effNotesHtml = liveNoteEl ? liveNoteEl.innerHTML : scheduleNotesHtml;
      openBrandedWeekPrint({ title, subtitle, semesterTitle, schedule: items, dayCount, customDays, travelMeta, scheduleNotesHtml: effNotesHtml, semester, weekNum, baseSchedule: effBase });
    };
    container.querySelector('#btn-vsched-print')?.addEventListener('click', doPrint);
    container.querySelector('#vp-print')?.addEventListener('click', doPrint);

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
    container.querySelectorAll('.vp-zoom-btn').forEach(zb => {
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
    container.querySelectorAll('.vpresent-block').forEach(pBlk => {
      pBlk.addEventListener('click', () => {
        if (pBlk.dataset.sdid && onOpenSpecialDay) {
          showPresentationModal = false;
          onOpenSpecialDay(pBlk.dataset.sdid);
          return;
        }
        editingId = pBlk.dataset.bid;
        render();
      });
    });

    // Viggo dags-prik (Grå / Blå) & Uge-batch
    container.querySelectorAll('.viggo-day-dot').forEach(vBtn => {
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
      const entries = dots.map(d => ({ viggoKey: d.dataset.vkey, sig: d.dataset.vsig || '' }));
      const allAlreadySynced = dots.every(d => d.classList.contains('is-synced'));
      onBatchViggoWeek(entries, !allAlreadySynced);
    });

    

    // 🧩 Tilpas hurtig-indslag & skemabrikker modal
    container.querySelectorAll('.btn-open-pal-editor').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        showPaletteEditorModal = true;
        render();
      });
    });
    if (showPaletteEditorModal) {
      const closePalModal = () => { showPaletteEditorModal = false; render(); };
      container.querySelector('#pal-modal-close')?.addEventListener('click', closePalModal);
      container.querySelector('#pal-modal-cancel')?.addEventListener('click', closePalModal);
      const palModalEl = container.querySelector('#palette-editor-modal');
      palModalEl?.addEventListener('click', (e) => { if (e.target === palModalEl) closePalModal(); });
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
    container.querySelectorAll('.day-check-dot').forEach(dot => {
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
      if (e.target.id === 'day-check-info-modal') { dayCheckInfoKey = null; render(); }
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
      if (e.target.id === 'house-pulse-modal') { showHousePulseModal = false; render(); }
    });
    container.querySelector('#hp-fold-all')?.addEventListener('click', () => {
      container.querySelectorAll('.hp-collapsible-day').forEach(d => { d.open = false; });
    });
    container.querySelector('#hp-open-all')?.addEventListener('click', () => {
      container.querySelectorAll('.hp-collapsible-day').forEach(d => { d.open = true; });
    });
    container.querySelectorAll('.btn-hp-jump').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetView = GROUP_TO_VIEW[btn.dataset.group] || 'idraet';
        showHousePulseModal = false;
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } }));
      });
    });

    let isResizingNow = false;

    const computeDroppedStartMin = (colEl, clientY, payload) => {
      const rect = colEl.getBoundingClientRect();
      const grabOffset = payload?.grabOffsetY || 0;
      const relY = Math.max(0, (clientY - rect.top) - grabOffset);
      const dur = Number(payload?.duration || 90);
      const rawMin = snap15(startH * 60 + (relY / pxPerHour) * 60);
      const maxAllowedStart = Math.max(startH * 60, (endH * 60) - Math.min(dur, 60));
      return Math.max(startH * 60, Math.min(maxAllowedStart, rawMin));
    };

    container.querySelectorAll('.palette-chip').forEach(chip => {
      chip.addEventListener('dragstart', (e) => {
        const p = allPaletteItems.find(x => x.id === chip.dataset.pid);
        activeDragPayload = { kind: 'palette', pid: chip.dataset.pid, duration: p?.duration || 90, grabOffsetY: 10 };
        e.dataTransfer.effectAllowed = 'copyMove';
        try { e.dataTransfer.setData('text/plain', JSON.stringify(activeDragPayload)); } catch {}
        requestAnimationFrame(() => {
          if (activeDragPayload) document.body.classList.add('is-dragging-vsched');
        });
      });
      chip.addEventListener('dragend', clearDragState);
    });

    container.querySelectorAll('.vcol-off-toggle, .vcol-cog-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onToggleOffDay) onToggleOffDay(btn.dataset.day);
      });
    });

    container.querySelectorAll('.vcol-hol-override').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onToggleHolidayTeaching) onToggleHolidayTeaching(btn.dataset.day);
      });
    });

    container.querySelectorAll('.btn-jump-specday, .vsched-block.is-projected-specday').forEach(el => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const sdid = el.dataset.swid || el.dataset.sdid;
        if (sdid && onOpenSpecialDay) onOpenSpecialDay(sdid);
      });
    });

    container.querySelectorAll('.vsched-block:not(.is-overwritten-base):not(.is-projected-specday)').forEach(blk => {
      blk.addEventListener('dragstart', (e) => {
        if (isResizingNow || e.target.closest('.vb-resize')) {
          e.preventDefault();
          return;
        }
        const old = items.find(x => x.id === blk.dataset.bid);
        const dur = old ? Math.max(15, timeToMinutes(old.end) - timeToMinutes(old.start)) : 90;
        const blkRect = blk.getBoundingClientRect();
        const grabOffsetY = Math.max(0, Math.min(blkRect.height - 6, e.clientY - blkRect.top));
        activeDragPayload = { kind: 'move', bid: blk.dataset.bid, duration: dur, grabOffsetY };
        e.dataTransfer.effectAllowed = 'copyMove';
        try { e.dataTransfer.setData('text/plain', JSON.stringify(activeDragPayload)); } catch {}
        requestAnimationFrame(() => {
          if (activeDragPayload) document.body.classList.add('is-dragging-vsched');
        });
      });
      blk.addEventListener('dragend', clearDragState);
      blk.addEventListener('click', (e) => {
        if (isResizingNow || Date.now() - lastDragEndTs < 180) return;
        if (e.target.closest('.vb-resize')) return;
        e.stopPropagation();
        editingId = blk.dataset.bid;
        showSpecialSongsToggle = false;
        render();
      });
    });

    container.querySelectorAll('.vsched-drop-col').forEach(col => {
      const ghost = col.querySelector('.drop-ghost');
      let rafId = null;

      col.addEventListener('dragenter', (e) => {
        e.preventDefault();
        if (activeDragPayload && !document.body.classList.contains('is-dragging-vsched')) {
          document.body.classList.add('is-dragging-vsched');
        }
        container.querySelectorAll('.vsched-drop-col.drag-over').forEach(other => {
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
          if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
          col.classList.remove('drag-over');
          ghost?.classList.add('hidden');
        }
      });

      col.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        lastDragEndTs = Date.now();

        let payload = activeDragPayload;
        if (!payload) {
          try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { payload = null; }
        }
        const startMin = computeDroppedStartMin(col, e.clientY, payload);
        const day = col.dataset.day;
        clearDragState();
        if (!payload) return;

        if (payload.kind === 'palette') {
          const p = allPaletteItems.find(x => x.id === payload.pid);
          if (!p) return;
          const endMin = Math.min(24 * 60, startMin + Number(p.duration || 90));
          commit([...items, {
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
            ...(p.isDisruption ? { isDisruption: true } : {}),
            ...(p.checklistId ? { checklistId: p.checklistId } : {})
          }]);
          if (p.checklistId && typeof onChecklistItemPlaced === 'function') {
            onChecklistItemPlaced(p.checklistId, day, minutesToTime(startMin));
          }
        } else if (payload.kind === 'move') {
          const idx = items.findIndex(x => x.id === payload.bid);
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
        if (isResizingNow || Date.now() - lastDragEndTs < 220) return;
        if (e.target.closest('.vsched-block, button')) return;
        const rect = col.getBoundingClientRect();
        const relY = Math.max(0, e.clientY - rect.top);
        const startMin = Math.max(startH * 60, Math.min((endH * 60) - 30, snap15(startH * 60 + (relY / pxPerHour) * 60)));
        const newBlk = {
          id: `blk-${Date.now()}`,
          day: col.dataset.day,
          title: mode === 'special' ? 'Ny aktivitet' : 'Nyt indslag',
          keepOnOffDay: true,
          start: minutesToTime(startMin),
          end: minutesToTime(Math.min(24 * 60, startMin + 90)),
          color: mode === 'week_override' ? '#ec4899' : '#0284c7',
          textColor: '#ffffff',
          type: 'undervisning', ubakPct: 50, note: '',
          ...(mode === 'week_override' ? { isDisruption: true } : {})
        };
        items = [...items, newBlk];
        editingId = newBlk.id;
        showSpecialSongsToggle = false;
        render();
        if (onChange) onChange(items);
      });
    });

    container.querySelectorAll('.vb-resize').forEach(handle => {
      handle.addEventListener('dragstart', (e) => { e.preventDefault(); e.stopPropagation(); });
      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const bid = handle.dataset.bid;
        const blkEl = handle.closest('.vsched-block');
        const item = items.find(x => x.id === bid);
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
          setTimeout(() => { isResizingNow = false; }, 80);
          const deltaMin = snap15(((ev.clientY - startY) / pxPerHour) * 60);
          const newEnd = Math.max(startMin + 15, Math.min(maxEndMin, origEndMin + deltaMin));
          const newBlk = { ...item, end: minutesToTime(newEnd) };
          if (typeof onBlockMoved === 'function') {
            onBlockMoved(item, newBlk);
          }
          commit(items.map(x => x.id === bid ? newBlk : x));
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    if (editingId) {
      const currentBlock = annotatedItems.find(x => x.id === editingId);
      const currentLink = (semester && weekNum && currentBlock && currentBlock.type !== 'pause' && !currentBlock._isDisruption)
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
          try { return normalizeLinksArray(JSON.parse(vmLinksJson.value || '[]')); } catch { return []; }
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
        [vmUrlInp, vmLblInp].forEach(inp => {
          inp?.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); commitVmLink(); }
            if (ev.key === 'Escape') { ev.preventDefault(); closeVmAdder(); }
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
        container.querySelectorAll('.color-swatch-btn').forEach(btn => {
          const match = btn.dataset.hex.toLowerCase() === hex.toLowerCase();
          btn.classList.toggle('is-active', match);
          btn.textContent = match ? '✓' : '';
        });
      };
      container.querySelectorAll('.color-swatch-btn').forEach(btn => {
        btn.addEventListener('click', () => syncSwatchUi(btn.dataset.hex));
      });
      container.querySelector('#vm-custom-color')?.addEventListener('input', (e) => {
        syncSwatchUi(e.target.value);
      });

      container.querySelectorAll('.btn-jump-offering').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetView = GROUP_TO_VIEW[btn.dataset.group] || 'faelles';
          editingId = null;
          window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } }));
        });
      });

      container.querySelector('#vm-close')?.addEventListener('click', () => { editingId = null; render(); });
      container.querySelector('#vsched-modal')?.addEventListener('click', (ev) => { if (ev.target.id === 'vsched-modal') { editingId = null; render(); } });
      container.querySelector('#vm-delete')?.addEventListener('click', () => {
        const next = items.filter(x => x.id !== editingId);
        editingId = null;
        commit(next);
      });
      container.querySelector('#vm-dup')?.addEventListener('click', () => {
        const orig = items.find(x => x.id === editingId);
        if (!orig) return;
        const copy = { ...orig, id: `blk-${Date.now()}` };
        editingId = copy.id;
        commit([...items, copy]);
      });

      container.querySelector('#vm-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const color = fd.get('color');
        const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
        const textColor = (r * 0.299 + g * 0.587 + b * 0.114) > 165 ? '#0f172a' : '#ffffff';

        const newDay = fd.get('day');
        const newStart = fd.get('start');
        const newEnd = fd.get('end');
        const songsEl = container.querySelector('#vm-form .les-songs');
        const songsFromPicker = songsEl ? songsEl.value : undefined;

        const rawOrig = items.find(x => x.id === editingId) || currentBlock;
        let blockLinks = rawOrig.links || [];
        const linksEl = container.querySelector('#vm-links-json');
        if (linksEl) {
          // Hvis brugeren har skrevet et link i feltet men trykkede direkte på "Gem ændringer" uden "Tilføj", tag det med!
          const pendingUrl = (container.querySelector('#vm-link-url')?.value || '').trim();
          const pendingLbl = (container.querySelector('#vm-link-lbl')?.value || '').trim();
          try { blockLinks = normalizeLinksArray(JSON.parse(linksEl.value || '[]')); } catch { blockLinks = []; }
          if (pendingUrl) {
            const fullU = (/^https?:\/\//i.test(pendingUrl) || /^mailto:/i.test(pendingUrl)) ? pendingUrl : `https://${pendingUrl}`;
            blockLinks = normalizeLinksArray([...blockLinks, { url: fullU, label: pendingLbl || deriveLinkLabel(fullU) }]);
          }
        }
        const contentField = fd.get('content');
        const updatedBlock = {
          ...rawOrig,
          title: fd.get('title').trim(),
          day: newDay,
          start: newStart,
          end: newEnd,
          type: fd.get('type'),
          ubakPct: Number(fd.get('ubakPct') || 0),
          color, textColor,
          note: fd.get('note').trim(),
          ...(contentField !== null ? { content: contentField.trim() } : {}),
          links: blockLinks,
          songs: currentLink ? '' : (songsFromPicker !== undefined ? songsFromPicker : (rawOrig.songs || ''))
        };

        const updatedList = items.map(x => x.id === editingId ? updatedBlock : x);
        editingId = null;

        // 1) Gem 1-til-1 Fællesfag direkte ned i indholdsplanen
        if (currentLink?.kind === 'single' && typeof onSaveLinkedLesson === 'function') {
          const targetIsoDate = (datesMap && datesMap[newDay]) ? datesMap[newDay] : currentLink.isoDate;
          await onSaveLinkedLesson(currentLink.offering.id, {
            lessonId: currentLink.lesson?.id || null,
            isoDate: targetIsoDate,
            timeStr: `${newStart}-${newEnd}`,
            title: (fd.get('linkedTitle') || '').trim(),
            content: (fd.get('linkedContent') || '').trim(),
            status: fd.get('linkedStatus') || 'ide',
            ...(songsFromPicker !== undefined ? { songs: songsFromPicker } : {})
          });
        }
        // 2) Gem eventuelle hurtig-rettede emner på 1-til-Mange parallelle hold (fx DGL eller Idræt 1)!
        else if (currentLink?.kind === 'parallel' && typeof onSaveLinkedLesson === 'function') {
          const targetIsoDate = (datesMap && datesMap[newDay]) ? datesMap[newDay] : currentLink.isoDate;
          const inputs = [...container.querySelectorAll('.parallel-topic-inp')];
          for (const inp of inputs) {
            const newVal = inp.value.trim();
            const origVal = (inp.dataset.orig || '').trim();
            if (newVal !== origVal) {
              await onSaveLinkedLesson(inp.dataset.oid, {
                lessonId: inp.dataset.lid || null,
                isoDate: targetIsoDate,
                timeStr: `${newStart}-${newEnd}`,
                title: newVal
              }, true);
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
      if (e.key === 'Escape') {
        const closePres = document.getElementById('vp-close');
        if (closePres) closePres.click();
      }
    });
  }

  render();
}
