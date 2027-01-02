/**
 * Statisk HTML-rendering og A4-udskrivning af visuelle skemaer (`src/ui/schedule-print.js`).
 * Understøtter både Lærerudgave (`audience: 'staff'`, inkl. 🔒 lærer-brikker og interne noter)
 * og Elevudgave (`audience: 'student'`, hvor lærer-brikker og lærernoter er skjult) — med live
 * omskifter direkte i A4-printvinduet.
 */

import {
  annotateWeekDisruptions,
  buildEffectiveNormalWeekSchedule,
  computeVisualScheduleStats,
  formatShortDayMonth,
  getWeekDatesMap,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import { DAYS_5, DAYS_7, TIMELINE_CONFIG } from '../domain/schedule-palette.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { sanitizeRichHtml, sanitizeSvgMarkup } from './sanitizer.js';
import { renderStaticScheduleListHtml } from './schedule-list-view.js';
import { escapeHtml, showToast } from './utils.js';

function renderStaticBlockHtml(
  b,
  bIdx,
  { startH, pxPerHour, staticLayoutMap, options, isStaffView, dayBlocks = null }
) {
  const durMin = Math.max(15, timeToMinutes(b.end) - timeToMinutes(b.start));
  const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
  const height = Math.max(17, (durMin / 60) * pxPerHour - 2);
  const isShort = height < 28;
  const blkKeyBase = String(b.id || `idx_${bIdx}`);
  const blkLayout = staticLayoutMap.get(`${blkKeyBase}__idx_${bIdx}`) || staticLayoutMap.get(blkKeyBase);
  const posStyle = formatBlockHorizontalStyle(blkLayout, 2, 2);

  const baseSub = (b.note || '').trim();
  const tNote = isStaffView && (b.teacherNote || '').trim() ? `🔒 ${b.teacherNote.trim()}` : '';
  const linkedSub = [baseSub, tNote].filter(Boolean).join(' · ');
  const baseTitle = b.tentative ? `💡 ${b.title || ''}` : b.title || '';
  const dispTitle =
    isStaffView && b.staffOnly && !String(baseTitle).startsWith('🔒') ? `🔒 ${baseTitle}` : baseTitle;
  const staffBorder = isStaffView && b.staffOnly ? 'outline:1.5px dashed rgba(255,255,255,0.85);' : '';

  return `
    <div class="vsched-block-static ${isShort ? 'is-short' : ''} ${blkLayout?.isSideBySide ? 'is-side-by-side' : ''}"
         style="top:${top}px;min-height:${height}px;height:${height}px;${posStyle}${staffBorder}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
      ${
        isShort
          ? `<div class="vsb-inline"><span class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span> <span class="vsb-title">${escapeHtml(dispTitle)}${linkedSub ? ' · ' + escapeHtml(linkedSub) : ''}</span></div>`
          : `<div class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
           <div class="vsb-title">${escapeHtml(dispTitle)}</div>
           ${linkedSub ? `<div class="vsb-note">${escapeHtml(linkedSub)}</div>` : ''}`
      }
    </div>
  `;
}

/**
 * Renderer et statisk, print-venligt ugeskema-gitter (bruges både i Samlet PDF og A4-ugeskemaprint).
 * @param {Array<any>} schedule
 * @param {Record<string, any>} [options]
 * @returns {string}
 */
export function renderStaticVisualScheduleHtml(schedule, options = {}) {
  const isStaffView = (options.audience || 'staff') !== 'student';
  const customDays = options.customDays || null;
  const days = customDays || (options.dayCount === 7 ? DAYS_7 : DAYS_5);
  const filteredInput = isStaffView ? schedule || [] : (schedule || []).filter((b) => !b?.staffOnly);
  const rawList = customDays ? normalizeScheduleForColumns(filteredInput, customDays) : filteredInput;
  const printWeekObj =
    !customDays && options.semester && options.weekNum
      ? (options.semester.weeks || []).find((w) => w.week === Number(options.weekNum))
      : null;

  let list = options.baseSchedule ? annotateWeekDisruptions(rawList, options.baseSchedule) : rawList;
  let printDayStatus = {};
  if (printWeekObj && printWeekObj.kind === 'normal') {
    const eff = buildEffectiveNormalWeekSchedule(
      options.semester,
      printWeekObj,
      rawList,
      options.baseSchedule
    );
    list = eff.blocks;
    printDayStatus = eff.dayStatusMap;
  }

  const datesMap = customDays
    ? Object.fromEntries(customDays.map((c) => [c.key, c.isoDate]))
    : options.semester && options.weekNum
      ? getWeekDatesMap(options.semester, options.weekNum)
      : null;

  let startH = options.startHour ?? TIMELINE_CONFIG.startHour;
  let endH = options.endHour ?? TIMELINE_CONFIG.endHour;
  const visibleForFit = list.filter(
    (b) => !b._isOverwritten && !b._underDisruptionMeal && (isStaffView || !b.staffOnly)
  );
  if (options.autoFit && visibleForFit.length > 0) {
    const mins = visibleForFit.map((b) => timeToMinutes(b.start));
    const maxs = visibleForFit.map((b) => timeToMinutes(b.end));
    startH = Math.max(6, Math.floor(Math.min(...mins) / 60));
    endH = Math.min(23, Math.ceil(Math.max(...maxs) / 60));
    if (endH - startH < 8) endH = Math.min(23, startH + 8);
  }

  const spanHours = Math.max(1, endH - startH);
  const pxPerHour = options.targetHeightPx
    ? Math.floor(options.targetHeightPx / spanHours)
    : options.pxPerHour || 36;
  const totalHeight = spanHours * pxPerHour;

  const hoursArr = [];
  for (let h = startH; h <= endH; h++) hoursArr.push(h);

  return `
    <div class="vsched-static" style="--pxh:${pxPerHour}px;">
      <div class="vsched-static-head" style="grid-template-columns: 44px repeat(${days.length}, 1fr);">
        <div class="vsched-day-title" style="border-left:none;">Tid</div>
        ${days
          .map((d) => {
            const iso = datesMap?.[d.key] || '';
            const dm = iso ? ` ${formatShortDayMonth(iso)}` : '';
            return `<div class="vsched-day-title">${escapeHtml(d.label + dm)}</div>`;
          })
          .join('')}
      </div>
      <div class="vsched-static-body" style="grid-template-columns: 44px repeat(${days.length}, 1fr); height:${totalHeight}px;">
        <div class="vsched-time-col">
          ${hoursArr
            .slice(0, -1)
            .map(
              (h) =>
                `<div class="vsched-time-slot" style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`
            )
            .join('')}
        </div>
        ${days
          .map((d) => {
            const dayBlocks = visibleForFit.filter((b) => b.day === d.key);
            const staticLayoutMap = computeDayBlocksSideBySideLayout(dayBlocks);
            const pSt = printDayStatus[d.key];
            const isClosedEmpty =
              pSt && (pSt.kind === 'holiday' || pSt.kind === 'off_day') && dayBlocks.length === 0;
            return `
            <div class="vsched-day-col" style="height:${totalHeight}px;">
              ${hoursArr
                .slice(0, -1)
                .map(() => `<div class="vsched-hour-line" style="height:${pxPerHour}px;"></div>`)
                .join('')}
              ${
                isClosedEmpty
                  ? `
                <div style="position:absolute;inset:8px 4px;border:1px dashed #cbd5e1;border-radius:6px;background:#f8fafc;display:flex;align-items:center;justify-content:center;text-align:center;padding:6px;font-size:11px;color:#475569;font-weight:700;">
                  ${pSt.kind === 'holiday' ? '🎉 ' : '🏖️ '}${escapeHtml(pSt.label)}<br/>(Undervisningsfri)
                </div>
              `
                  : ''
              }
              ${dayBlocks.map((b, bIdx) => renderStaticBlockHtml(b, bIdx, { startH, pxPerHour, staticLayoutMap, options, isStaffView, dayBlocks })).join('')}
            </div>
          `;
          })
          .join('')}
      </div>
    </div>
  `;
}

/**
 * Åbner et brandet 1-sides A4-liggende printvindue for et ugeskema.
 */
export function openBrandedWeekPrint({
  title,
  subtitle = '',
  semesterTitle = '',
  schedule = [],
  dayCount = 5,
  customDays = null,
  travelMeta = null,
  footerNote = '',
  scheduleNotesHtml = '',
  semester = null,
  weekNum = null,
  baseSchedule = null,
  layout = 'grid',
  selectedDayKey = '',
  showListPauses = true,
  listFilters = null,
  audience = 'staff'
}) {
  const wkObj = semester && weekNum ? (semester.weeks || []).find((w) => w.week === Number(weekNum)) : null;
  const stats = computeVisualScheduleStats(
    schedule,
    ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'],
    baseSchedule,
    customDays,
    semester,
    wkObj
  );
  const allDaysForPrint = customDays || (dayCount === 7 ? DAYS_7 : DAYS_5);
  const datesMapForList = customDays
    ? Object.fromEntries(customDays.map((c) => [c.key, c.isoDate]))
    : semester && weekNum
      ? getWeekDatesMap(semester, weekNum)
      : null;
  const chosenSingleDay =
    layout === 'day'
      ? allDaysForPrint.find((d) => d.key === selectedDayKey) || allDaysForPrint[0] || null
      : null;
  const daysForList = chosenSingleDay ? [chosenSingleDay] : allDaysForPrint;
  const singleDayCustomCols = chosenSingleDay
    ? [
        {
          ...chosenSingleDay,
          isoDate: chosenSingleDay.isoDate || datesMapForList?.[chosenSingleDay.key] || ''
        }
      ]
    : customDays;
  const printTitle = chosenSingleDay
    ? `${title} — ${chosenSingleDay.label}${datesMapForList?.[chosenSingleDay.key] ? ` (${formatShortDayMonth(datesMapForList[chosenSingleDay.key])})` : ''}`
    : title;

  const hasStaffItems = (stats.annotated || schedule || []).some(
    (b) => b && !b._isOverwritten && (b.staffOnly || (b.teacherNote || '').trim())
  );

  const buildBodyForAudience = (aud) =>
    layout === 'list'
      ? renderStaticScheduleListHtml(stats.annotated || schedule, {
          days: daysForList,
          datesMap: datesMapForList,
          semester,
          weekNum,
          showPauses: showListPauses,
          listFilters,
          audience: aud
        })
      : renderStaticVisualScheduleHtml(schedule, {
          dayCount: chosenSingleDay ? 1 : dayCount,
          customDays: singleDayCustomCols,
          travelMeta,
          autoFit: true,
          targetHeightPx: chosenSingleDay ? 780 : 575,
          semester,
          weekNum,
          baseSchedule,
          audience: aud
        });

  const staffGridHtml = buildBodyForAudience('staff');
  const studentGridHtml = hasStaffItems ? buildBodyForAudience('student') : staffGridHtml;
  const startOnStudent = audience === 'student';

  const printWin = window.open('', '_blank', 'width=1180,height=840');
  if (!printWin) {
    showToast('Tillad pop-up vinduer i browseren for at åbne uge-udskriften.');
    return;
  }

  const safeLogoSvg = window.__vihSettings?.logoSvg ? sanitizeSvgMarkup(window.__vihSettings.logoSvg) : '';
  const logoHtml = safeLogoSvg
    ? `<div class="logo-svg-wrap">${safeLogoSvg}</div>`
    : `<div class="logo-box">${escapeHtml(window.__vihSettings?.shortCode || 'VIH')}</div>`;
  const hasNotes = Boolean(scheduleNotesHtml && scheduleNotesHtml.replace(/<[^>]*>/g, '').trim());

  printWin.document.write(`<!doctype html>
<html lang="da">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(printTitle)} — Vejle Idrætshøjskole</title>
<style>
  @page { size: A4 ${layout === 'list' || layout === 'day' ? 'portrait' : 'landscape'}; margin: 8mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #fff; }
  .print-toolbar { background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .print-toolbar button.primary-print { background: #2563eb; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
  .print-toolbar button.secondary-print { background: #1e293b; color: #fff; border: 1px solid #475569; padding: 7px 12px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 12.5px; }
  .print-toolbar button.secondary-print:hover { background: #334155; }
  .toolbar-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #e2e8f0; cursor: pointer; user-select: none; padding: 5px 10px; border-radius: 6px; background: #1e293b; }
  .toolbar-toggle input { margin: 0; cursor: pointer; }
  .aud-switch { display: inline-flex; background: #1e293b; border-radius: 7px; padding: 3px; gap: 3px; }
  .aud-btn { background: transparent; color: #cbd5e1; border: none; padding: 5px 11px; border-radius: 5px; font-size: 12px; font-weight: 700; cursor: pointer; }
  .aud-btn.active { background: #ffffff; color: #0f172a; }
  .hidden { display: none !important; }
  .sheet { width: 100%; max-width: 1120px; margin: 10px auto; padding: 0 12px; display: flex; flex-direction: column; }
  .brand-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1d4ed8; padding-bottom: 7px; margin-bottom: 8px; }
  .brand-left { display: flex; align-items: center; gap: 12px; }
  .logo-svg-wrap { height: 58px; min-width: 58px; max-width: 180px; display: flex; align-items: center; justify-content: flex-start; } .logo-svg-wrap svg { height: 58px; width: auto; max-width: 180px; display: block; }
  .logo-box { width: 54px; height: 54px; border-radius: 10px; background: #1d4ed8; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 20px; letter-spacing: 1px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .school-name { font-size: 10px; font-weight: 800; letter-spacing: 1.8px; color: #1d4ed8; text-transform: uppercase; }
  h1 { margin: 1px 0 0; font-size: 20px; line-height: 1.15; }
  .staff-tag { display: inline-block; margin-left: 6px; padding: 2px 7px; border-radius: 999px; background: #e2e8f0; color: #334155; font-size: 10px; font-weight: 800; vertical-align: middle; }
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
  .vsched-block-static.is-side-by-side { padding-left: 3px; padding-right: 3px; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.5); }
  .vsb-inline { font-size: 9.5px; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .vsb-time { font-size: 8.5px; font-weight: 700; opacity: .92; line-height: 1.1; }
  .vsb-title { font-family: "Arial Narrow", "Roboto Condensed", "Helvetica Neue", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-stretch: condensed; font-size: 11px; font-weight: 700; letter-spacing: -0.015em; line-height: 1.15; white-space: normal; word-break: break-word; }
  .vsb-note { font-size: 8.5px; opacity: .92; margin-top: 1px; line-height: 1.12; white-space: normal; word-break: break-word; }
  .vsl-print-day { margin-bottom: 8px; } .vsl-print-dayhead { font-weight: 800; font-size: 11.5px; color: #1e3a8a; padding: 3px 0; border-bottom: 1.5px solid #94a3b8; margin-bottom: 3px; } .vsl-print-table { width: 100%; border-collapse: collapse; font-size: 10.5px; } .vsl-print-table th, .vsl-print-table td { border-bottom: 1px solid #e2e8f0; padding: 3.5px 5px; text-align: left; vertical-align: top; } .vsl-print-table th { background: #f8fafc; font-size: 9px; text-transform: uppercase; color: #475569; } .vsl-print-table tr.is-pause td { color: #64748b; background: #f8fafc; }
  .print-sched-notes { margin-top: 6px; padding: 6px 10px; border: 1px solid #cbd5e1; border-left: 3px solid #2563eb; border-radius: 6px; background: #f8fafc; font-size: 10.5px; line-height: 1.35; color: #1e293b; }
  .print-sched-notes p, .print-sched-notes ul, .print-sched-notes ol { margin: 2px 0; }
  .print-sched-notes ul, .print-sched-notes ol { padding-left: 18px; }
  .brand-footer { margin-top: 6px; display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
  @media print {
    .no-print { display: none !important; }
    .sheet { margin: 0; max-width: none; padding: 0; width: 100%; ${layout === 'list' ? '' : layout === 'day' ? 'height: 276mm; justify-content: space-between; page-break-after: avoid;' : 'height: 194mm; justify-content: space-between; page-break-after: avoid;'} }
  }
</style>
</head>
<body>
  <div class="print-toolbar no-print">
    <span>Forhåndsvisning af A4-ugeskema</span>
    <div style="display:flex;align-items:center;gap:10px;">
      ${
        hasStaffItems
          ? `
        <div class="aud-switch">
          <button type="button" class="aud-btn ${!startOnStudent ? 'active' : ''}" id="btn-aud-staff">🔒 Lærerudgave</button>
          <button type="button" class="aud-btn ${startOnStudent ? 'active' : ''}" id="btn-aud-student">🎓 Elevudgave</button>
        </div>
      `
          : ''
      }
      <label class="toolbar-toggle" title="Slå visning af UV-timer og UBAK-optælling til/fra på udskriften">
        <input type="checkbox" id="chk-show-stats" />
        <span>Vis UBAK / timer</span>
      </label>
      <button type="button" class="secondary-print" id="btn-export-png" title="Download skemaet som PNG-billede i høj opløsning (klar til hjemmesiden)">🖼 Gem som billede (PNG)</button>
      <button type="button" class="primary-print" onclick="window.print()">🖨 Udskriv / Gem som PDF</button>
    </div>
  </div>
  <div class="sheet">
    <div class="brand-header">
      <div class="brand-left">
        ${logoHtml}
        <div>
          <div class="school-name">${escapeHtml(window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole')} · ${escapeHtml(semesterTitle || 'Forår 2027')}</div>
          <h1>${escapeHtml(printTitle)}${hasStaffItems ? `<span class="staff-tag ${startOnStudent ? 'hidden' : ''}" id="hdr-staff-tag">🔒 LÆRERUDGAVE</span>` : ''}</h1>
        </div>
      </div>
      <div class="meta-right">
        <div id="hdr-stats-line" class="hidden">UV: <strong>${stats.hours} t.</strong> · Pæd. samvær: <strong>${stats.samvaerHours} t.</strong> · UBAK: <strong>${stats.ubakPct}%</strong> · <strong>${stats.daysCount} hele dage</strong></div>
      </div>
    </div>
    <div id="grid-staff-wrap" class="${startOnStudent ? 'hidden' : ''}">${staffGridHtml}</div>
    ${hasStaffItems ? `<div id="grid-student-wrap" class="${!startOnStudent ? 'hidden' : ''}">${studentGridHtml}</div>` : ''}
    ${hasNotes ? `<div class="print-sched-notes">${sanitizeRichHtml(scheduleNotesHtml)}</div>` : ''}
    <div class="brand-footer">
      <span>${escapeHtml(footerNote || window.__vihSettings?.footerText || 'Ørnebjergvej 28 · 7100 Vejle · vih.dk')}</span>
      <span>Udskrevet ${new Date().toLocaleDateString('da-DK')}</span>
    </div>
  </div>
  <script>
    (function() {
      var bStaff = document.getElementById('btn-aud-staff');
      var bStud = document.getElementById('btn-aud-student');
      var wStaff = document.getElementById('grid-staff-wrap');
      var wStud = document.getElementById('grid-student-wrap');
      var tag = document.getElementById('hdr-staff-tag');
      var st = document.getElementById('hdr-stats-line');
      var chkStats = document.getElementById('chk-show-stats');
      if (chkStats && st) {
        chkStats.addEventListener('change', function() {
          st.classList.toggle('hidden', !chkStats.checked);
        });
      }
      if (bStaff && bStud && wStaff && wStud) {
        function setAud(isStud) {
          bStaff.classList.toggle('active', !isStud);
          bStud.classList.toggle('active', isStud);
          wStaff.classList.toggle('hidden', isStud);
          wStud.classList.toggle('hidden', !isStud);
          if (tag) tag.classList.toggle('hidden', isStud);
        }
        bStaff.addEventListener('click', function() { setAud(false); });
        bStud.addEventListener('click', function() { setAud(true); });
      }
      var btnPng = document.getElementById('btn-export-png');
      if (btnPng) {
        btnPng.addEventListener('click', function() {
          var sheet = document.querySelector('.sheet');
          if (!sheet) return;
          btnPng.disabled = true;
          var origTxt = btnPng.textContent;
          btnPng.textContent = '⏳ Genererer PNG...';
          try {
            var rect = sheet.getBoundingClientRect();
            var w = Math.ceil(rect.width) + 24;
            var h = Math.ceil(rect.height) + 24;
            var styleEl = document.querySelector('head style');
            var cssText = styleEl ? styleEl.textContent : '';
            var clone = sheet.cloneNode(true);
            clone.style.margin = '12px';
            clone.style.maxWidth = 'none';
            clone.style.width = Math.ceil(rect.width) + 'px';
            var xhtml = new XMLSerializer().serializeToString(clone);
            var svgStr = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
              '<foreignObject width="100%" height="100%">' +
              '<div xmlns="http://www.w3.org/1999/xhtml" style="background:#ffffff;width:' + w + 'px;height:' + h + 'px;overflow:hidden;">' +
              '<style>' + cssText.replace(/<\/style/gi, '') + '</style>' +
              xhtml +
              '</div></foreignObject></svg>';
            var svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
            var url = URL.createObjectURL(svgBlob);
            var img = new Image();
            img.onload = function() {
              var scale = 2;
              var canvas = document.createElement('canvas');
              canvas.width = w * scale;
              canvas.height = h * scale;
              var ctx = canvas.getContext('2d');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.scale(scale, scale);
              ctx.drawImage(img, 0, 0);
              URL.revokeObjectURL(url);
              var a = document.createElement('a');
              var safeName = (document.title || 'skema').replace(/[^a-zA-Z0-9æøåÆØÅ _-]+/g, '').trim().replace(/s+/g, '_') || 'skema';
              a.download = safeName + '.png';
              a.href = canvas.toDataURL('image/png');
              a.click();
              btnPng.disabled = false;
              btnPng.textContent = origTxt;
            };
            img.onerror = function() {
              URL.revokeObjectURL(url);
              btnPng.disabled = false;
              btnPng.textContent = origTxt;
              alert('Kunne ikke danne PNG-billedet i denne browser. Brug evt. Udskriv / Gem som PDF.');
            };
            img.src = url;
          } catch (e) {
            btnPng.disabled = false;
            btnPng.textContent = origTxt;
          }
        });
      }
    })();
  </script>
</body>
</html>`);
  printWin.document.close();
}
