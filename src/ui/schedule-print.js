/**
 * Statisk HTML-rendering og A4-tværformat udskrivning af visuelle skemaer (src/ui/).
 * Udskilt fra visual-schedule.js for lavere kobling mod print-view.js og renere arkitektur.
 */

import {
  annotateWeekDisruptions,
  buildEffectiveNormalWeekSchedule,
  computeVisualScheduleStats,
  formatShortDayMonth,
  getWeekDatesMap,
  normalizeScheduleForColumns,
  resolveScheduleBlockLink
} from '../domain/calendar-engine.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import { DAYS_5, DAYS_7, TIMELINE_CONFIG } from '../domain/schedule-palette.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { sanitizeRichHtml, sanitizeSvgMarkup } from './sanitizer.js';
import { renderStaticScheduleListHtml } from './schedule-list-view.js';
import { escapeHtml, showToast } from './utils.js';

function renderStaticBlockHtml(b, bIdx, { startH, pxPerHour, staticLayoutMap, options }) {
  const durMin = Math.max(15, timeToMinutes(b.end) - timeToMinutes(b.start));
  const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
  const height = Math.max(17, (durMin / 60) * pxPerHour - 2);
  const isShort = height < 28;
  const blkLayout = staticLayoutMap.get(String(b.id || `idx_${bIdx}`));
  const posStyle = formatBlockHorizontalStyle(blkLayout, 2, 2);

  const link =
    options.semester && options.weekNum
      ? resolveScheduleBlockLink(options.semester, options.weekNum, b)
      : null;
  const linkedSub = link?.kind === 'single' && link.lesson?.title ? link.lesson.title : b.note || '';

  return `
    <div class="vsched-block-static ${isShort ? 'is-short' : ''} ${blkLayout?.isSideBySide ? 'is-side-by-side' : ''}"
         style="top:${top}px;min-height:${height}px;height:${height}px;${posStyle}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
      ${
        isShort
          ? `<div class="vsb-inline"><span class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span> <span class="vsb-title">${escapeHtml(b.title)}${linkedSub ? ' · ' + escapeHtml(linkedSub) : ''}</span></div>`
          : `<div class="vsb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
           <div class="vsb-title">${escapeHtml(b.title)}</div>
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
  const customDays = options.customDays || null;
  const days = customDays || (options.dayCount === 7 ? DAYS_7 : DAYS_5);
  const rawList = customDays ? normalizeScheduleForColumns(schedule || [], customDays) : schedule || [];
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
  const visibleForFit = list.filter((b) => !b._isOverwritten && !b._underDisruptionMeal);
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
          .map((d, dIdx) => {
            const iso = datesMap?.[d.key] || '';
            const dm = iso ? ` ${formatShortDayMonth(iso)}` : '';
            const tm = options.travelMeta;
            const isStartCol =
              tm?.startTime && ((tm.startDate && iso === tm.startDate) || (!tm.startDate && dIdx === 0));
            const isEndCol =
              tm?.endTime &&
              ((tm.endDate && iso === tm.endDate) || (!tm.endDate && dIdx === days.length - 1));
            const tBadges = [isStartCol ? `🛫 ${tm.startTime}` : '', isEndCol ? `🛬 ${tm.endTime}` : '']
              .filter(Boolean)
              .join(' · ');
            return `<div class="vsched-day-title">${escapeHtml(d.label + dm)}${tBadges ? `<div style="font-size:9px;font-weight:700;color:#1d4ed8;">${escapeHtml(tBadges)}</div>` : ''}</div>`;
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
              ${dayBlocks.map((b, bIdx) => renderStaticBlockHtml(b, bIdx, { startH, pxPerHour, staticLayoutMap, options })).join('')}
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
  showListPauses = true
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
  const daysForList = customDays || (dayCount === 7 ? DAYS_7 : DAYS_5);
  const datesMapForList = customDays
    ? Object.fromEntries(customDays.map((c) => [c.key, c.isoDate]))
    : semester && weekNum
      ? getWeekDatesMap(semester, weekNum)
      : null;
  const gridHtml =
    layout === 'list'
      ? renderStaticScheduleListHtml(stats.annotated || schedule, {
          days: daysForList,
          datesMap: datesMapForList,
          semester,
          weekNum,
          showPauses: showListPauses
        })
      : renderStaticVisualScheduleHtml(schedule, {
          dayCount,
          customDays,
          travelMeta,
          autoFit: true,
          targetHeightPx: 575,
          semester,
          weekNum,
          baseSchedule
        });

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
<title>${escapeHtml(title)} — Vejle Idrætshøjskole</title>
<style>
  @page { size: A4 ${layout === 'list' ? 'portrait' : 'landscape'}; margin: 8mm; }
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
  .vsched-block-static.is-side-by-side { padding-left: 3px; padding-right: 3px; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.5); }
  .vsb-inline { font-size: 9.5px; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .vsb-time { font-size: 8.5px; font-weight: 700; opacity: .92; line-height: 1.1; }
  .vsb-title { font-size: 10.5px; font-weight: 800; line-height: 1.15; white-space: normal; word-break: break-word; }
  .vsb-note { font-size: 8.5px; opacity: .92; margin-top: 1px; line-height: 1.12; white-space: normal; word-break: break-word; }
  .vsl-print-day { margin-bottom: 8px; } .vsl-print-dayhead { font-weight: 800; font-size: 11.5px; color: #1e3a8a; padding: 3px 0; border-bottom: 1.5px solid #94a3b8; margin-bottom: 3px; } .vsl-print-table { width: 100%; border-collapse: collapse; font-size: 10.5px; } .vsl-print-table th, .vsl-print-table td { border-bottom: 1px solid #e2e8f0; padding: 3.5px 5px; text-align: left; vertical-align: top; } .vsl-print-table th { background: #f8fafc; font-size: 9px; text-transform: uppercase; color: #475569; } .vsl-print-table tr.is-pause td { color: #64748b; background: #f8fafc; }
  .print-sched-notes { margin-top: 6px; padding: 6px 10px; border: 1px solid #cbd5e1; border-left: 3px solid #2563eb; border-radius: 6px; background: #f8fafc; font-size: 10.5px; line-height: 1.35; color: #1e293b; }
  .print-sched-notes p, .print-sched-notes ul, .print-sched-notes ol { margin: 2px 0; }
  .print-sched-notes ul, .print-sched-notes ol { padding-left: 18px; }
  .brand-footer { margin-top: 6px; display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
  @media print {
    .no-print { display: none !important; }
    .sheet { margin: 0; max-width: none; padding: 0; width: 100%; ${layout === 'list' ? '' : 'height: 194mm; justify-content: space-between; page-break-after: avoid;'} }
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
        ${logoHtml}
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
    ${hasNotes ? `<div class="print-sched-notes">${sanitizeRichHtml(scheduleNotesHtml)}</div>` : ''}
    <div class="brand-footer">
      <span>${escapeHtml(footerNote || window.__vihSettings?.footerText || 'Ørnebjergvej 28 · 7100 Vejle · vih.dk')}</span>
      <span>Udskrevet ${new Date().toLocaleDateString('da-DK')}</span>
    </div>
  </div>
</body>
</html>`);
  printWin.document.close();
}
