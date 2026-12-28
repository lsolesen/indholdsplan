import { getCalendarTrackItems } from '../domain/calendar-day-items.js';
/**
 * 1-sides A4-liggende udskrift af Semester- & Halvårskalenderen (`src/ui/master-calendar-print.js`).
 *
 * - Udskriver 1. faneblad (`🗓️ Halvårskalender`) med 5 månedskolonner (Efterårssemester Aug–Dec)
 *   eller 6 månedskolonner (Forårssemester Jan–Jun) side om side, skaleret så HELE semesteret
 *   altid står knivskarpt på ÉN enkelt A4-side!
 * - Giver samtidig 1-klik skift i selve printvinduets topbar mellem:
 *   • Aktuel Halvårskalender (1 side)
 *   • Efterårssemester Aug–Dec (1 side)
 *   • Forårssemester Jan–Jun (1 side)
 *   • Tabel på tværs (VIH · VIES · Kursus)
 */

import {
  computeVihWeekendQuotaSummary,
  enumerateIsoDates,
  getIsoWeekNumber
} from '../domain/calendar-engine.js';
import { matchesMatrixMultiFilter } from '../domain/calendar-filters.js';
import { CALENDAR_CATEGORIES, CALENDAR_TRACKS } from '../domain/calendar-meta.js';
import { createCalendarPlanBridgeIndex, resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { sanitizeSvgMarkup } from './sanitizer.js';
import { escapeHtml, showToast } from './utils.js';

const MONTH_NAMES = [
  'Januar',
  'Februar',
  'Marts',
  'April',
  'Maj',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'December'
];
const WD_SHORT = ['Sø', 'Ma', 'Ti', 'On', 'To', 'Fr', 'Lø'];

function buildMonthsList(startDate, endDate, maxMonths = 12) {
  const [sY, sM] = String(startDate || '2027-01-01')
    .split('-')
    .map(Number);
  const [eY, eM] = String(endDate || '2027-06-30')
    .split('-')
    .map(Number);
  const out = [];
  let curY = sY;
  let curM = sM;
  while ((curY < eY || (curY === eY && curM <= eM)) && out.length < maxMonths) {
    out.push({ year: curY, month: curM });
    curM += 1;
    if (curM > 12) {
      curM = 1;
      curY += 1;
    }
  }
  return out;
}

function buildMatrixPrintDataset(cal, holMap, semestersMap, uiState, startDate, endDate) {
  /** @type {'vih' | 'vies' | 'kursus'} */
  const track =
    uiState.matrixTrack === 'vies' || uiState.matrixTrack === 'kursus' ? uiState.matrixTrack : 'vih';
  const bridgeIdx = track === 'vih' ? createCalendarPlanBridgeIndex(semestersMap) : semestersMap;
  const months = buildMonthsList(startDate, endDate, 12);
  const quotas = computeVihWeekendQuotaSummary(cal, semestersMap, startDate, endDate);

  const monthPayloads = months.map(({ year, month }) => {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const days = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
      const hol = holMap.get(iso) || '';
      const dObj = cal.days?.[iso] || {};
      const rawItems = getCalendarTrackItems(dObj, track);
      const planConn = track === 'vih' ? resolveIsoPlanConnection(bridgeIdx, iso, rawItems[0] || null) : null;
      const candidates =
        rawItems.length > 0
          ? rawItems
          : planConn?.hasPlanLink
            ? [
                {
                  title: `${planConn.badgeIcon} ${planConn.label}`.trim(),
                  category: planConn.categoryId || 'rejse_tema',
                  status: 'confirmed',
                  audience: 'all'
                }
              ]
            : [];
      const shownItems = candidates.filter((it) =>
        matchesMatrixMultiFilter({
          dObj,
          hol,
          track,
          effectiveItem: it,
          normStatus: normalizeCalendarStatus(it.status, it.title),
          planConn,
          filterState: uiState.filters,
          searchQuery: uiState.searchQuery
        })
      );
      const effItem = shownItems[0] || null;
      const normSt = effItem ? normalizeCalendarStatus(effItem.status, effItem.title) : 'confirmed';
      const cat =
        track === 'vih' && effItem
          ? CALENDAR_CATEGORIES[effItem.category] || CALENDAR_CATEGORIES.faellesskab
          : null;
      const hasVies = track !== 'vies' && getCalendarTrackItems(dObj, 'vies').length > 0;
      const hasKursus = track !== 'kursus' && getCalendarTrackItems(dObj, 'kursus').length > 0;

      days.push({
        d,
        wd: WD_SHORT[dow],
        dow,
        wk: dow === 1 ? getIsoWeekNumber(iso) : 0,
        hol,
        title: shownItems.map((it) => it.title).join(' · '),
        status: normSt,
        bg: cat ? cat.bg : '#eff6ff',
        fg: cat ? cat.fg : '#1e3a8a',
        col: cat ? cat.color : '#2563eb',
        hasVies,
        hasKursus
      });
    }
    return {
      title: `${MONTH_NAMES[month - 1]} ${year}`,
      days
    };
  });

  return { months: monthPayloads, quotas };
}

function buildTablePrintRows(cal, holMap, startDate, endDate, onlyActive) {
  const dates = enumerateIsoDates(startDate, endDate, 400);
  const rows = [];
  for (const iso of dates) {
    const [yr, mo, dy] = iso.split('-').map(Number);
    const dow = new Date(Date.UTC(yr, mo - 1, dy)).getUTCDay();
    const dObj = cal.days?.[iso] || {};
    const vih = getCalendarTrackItems(dObj, 'vih')
      .map((it) => {
        const st = normalizeCalendarStatus(it.status, it.title);
        return st === 'proposal' ? `[Forslag] ${it.title}` : it.title;
      })
      .join(' · ');
    const vies = getCalendarTrackItems(dObj, 'vies')
      .map((it) => it.title)
      .join(' · ');
    const kursus = getCalendarTrackItems(dObj, 'kursus')
      .map((it) => it.title)
      .join(' · ');
    const hol = holMap.get(iso) || '';
    const coord = dObj.coordNote || '';
    if (onlyActive && !vih && !vies && !kursus && !hol && !coord) continue;
    rows.push({
      wk: dow === 1 ? getIsoWeekNumber(iso) : 0,
      isWknd: dow === 0 || dow === 6,
      dateLbl: `${WD_SHORT[dow]} ${String(dy).padStart(2, '0')}/${String(mo).padStart(2, '0')}`,
      vih,
      vies,
      kursus,
      hol,
      coord
    });
  }
  return rows;
}

/**
 * Åbner A4-udskriftsvinduet for Semester- & Årskalenderen.
 */
export function openMasterCalendarPrintWindow(cal, uiState, semestersMap = {}) {
  const holMap = new Map((cal.holidays || []).map((h) => [h.date, h.name]));
  const w = window.open('', '_blank', 'width=1220,height=880');
  if (!w) {
    showToast('Tillad pop-up vinduer i browseren for at udskrive.');
    return;
  }

  const startYr = Number(String(uiState.startDate || '2027-01-01').slice(0, 4)) || 2027;
  const startMo = Number(String(uiState.startDate || '2027-01-01').slice(5, 7)) || 1;
  const autumnYear = startMo <= 6 ? startYr - 1 : startYr;
  const springYear = startMo >= 7 ? startYr + 1 : startYr;

  /** @type {'vih' | 'vies' | 'kursus'} */
  const track =
    uiState.matrixTrack === 'vies' || uiState.matrixTrack === 'kursus' ? uiState.matrixTrack : 'vih';
  const trackMeta = CALENDAR_TRACKS[track] || CALENDAR_TRACKS.vih;

  const presetsData = {
    current: {
      key: 'current',
      btnLabel: `Aktuel periode (${uiState.startDate.slice(5)} → ${uiState.endDate.slice(5)})`,
      heading: `${trackMeta.fullLabel} — Semesterkalender (${uiState.startDate} til ${uiState.endDate})`,
      ...buildMatrixPrintDataset(cal, holMap, semestersMap, uiState, uiState.startDate, uiState.endDate),
      tableRows: buildTablePrintRows(
        cal,
        holMap,
        uiState.startDate,
        uiState.endDate,
        Boolean(uiState.filters?.onlyActiveDays)
      )
    },
    autumn: {
      key: 'autumn',
      btnLabel: `Efterår E${String(autumnYear).slice(-2)} (Aug–Dec · 1 side)`,
      heading: `${trackMeta.fullLabel} — Efterårssemester ${autumnYear} (August – December)`,
      ...buildMatrixPrintDataset(
        cal,
        holMap,
        semestersMap,
        uiState,
        `${autumnYear}-08-01`,
        `${autumnYear}-12-31`
      ),
      tableRows: buildTablePrintRows(cal, holMap, `${autumnYear}-08-01`, `${autumnYear}-12-31`, false)
    },
    spring: {
      key: 'spring',
      btnLabel: `Forår F${String(springYear).slice(-2)} (Jan–Jun · 1 side)`,
      heading: `${trackMeta.fullLabel} — Forårssemester ${springYear} (Januar – Juni)`,
      ...buildMatrixPrintDataset(
        cal,
        holMap,
        semestersMap,
        uiState,
        `${springYear}-01-01`,
        `${springYear}-06-30`
      ),
      tableRows: buildTablePrintRows(cal, holMap, `${springYear}-01-01`, `${springYear}-06-30`, false)
    }
  };

  const initialMode = uiState.subView === 'sheets' ? 'table' : 'matrix';
  const safeLogoSvg = window.__vihSettings?.logoSvg ? sanitizeSvgMarkup(window.__vihSettings.logoSvg) : '';
  const schoolName = window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole';
  const shortCode = window.__vihSettings?.shortCode || 'VIH';
  const logoHtml = safeLogoSvg
    ? `<div class="logo-svg">${safeLogoSvg}</div>`
    : `<div class="logo-box">${escapeHtml(shortCode)}</div>`;

  const serializedJson = JSON.stringify({
    presets: presetsData,
    initialPreset: 'current',
    initialMode,
    trackColor: trackMeta.color,
    trackBg: trackMeta.bg,
    isVih: track === 'vih',
    showDotsDefault: Boolean(uiState.showViesDots || uiState.showKursusDots)
  }).replace(/<\//g, '<\\/');

  w.document.write(`<!doctype html>
<html lang="da">
<head>
<meta charset="UTF-8" />
<title>Semesterkalender — ${escapeHtml(schoolName)}</title>
<style>
  @page { size: A4 landscape; margin: 6mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #fff; }
  .bar { background: #0f172a; color: #fff; padding: 9px 16px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  .bar-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .tbtn { background: #1e293b; color: #cbd5e1; border: 1px solid #334155; padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .tbtn.active { background: #2563eb; color: #fff; border-color: #2563eb; }
  .pbtn { background: #16a34a; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-size: 12.5px; font-weight: 700; cursor: pointer; }
  .chk-lbl { font-size: 12px; color: #e2e8f0; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; margin-left: 6px; }

  /* 1-SIDES MATRIX SHEET (DESIGNET PRÆCIS TIL 1 A4 LANDSCAPE SIDE: 285mm x 196mm) */
  .matrix-sheet {
    width: 100%;
    max-width: 1120px;
    margin: 8px auto;
    padding: 0 8px;
    display: flex;
    flex-direction: column;
  }
  .brand-hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 2.5px solid #1d4ed8;
    padding-bottom: 4px;
    margin-bottom: 5px;
  }
  .brand-left { display: flex; align-items: center; gap: 10px; }
  .logo-svg { width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; }
  .logo-svg svg { max-width: 32px; max-height: 32px; }
  .logo-box { width: 30px; height: 30px; border-radius: 7px; background: #1d4ed8; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 12px; }
  .school-kicker { font-size: 8.5px; font-weight: 800; letter-spacing: 1.4px; color: #1d4ed8; text-transform: uppercase; }
  .hdr-title { margin: 0; font-size: 15.5px; font-weight: 800; line-height: 1.15; }
  .legend-right { display: flex; align-items: center; gap: 8px; font-size: 9.5px; color: #475569; font-weight: 600; }
  .leg-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 3px; }

  .months-grid {
    display: grid;
    gap: 5px;
    width: 100%;
    align-items: stretch;
  }
  .m-col {
    border: 1px solid #cbd5e1;
    border-radius: 5px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: #fff;
  }
  .m-head {
    text-align: center;
    font-weight: 800;
    font-size: 10.5px;
    padding: 3px 4px;
    border-bottom: 1.5px solid #1d4ed8;
    background: #eff6ff;
    color: #0f172a;
  }
  .m-row {
    display: flex;
    align-items: center;
    gap: 2.5px;
    padding: 0 3.5px;
    height: 18.2px;
    font-size: 8.7px;
    border-bottom: 0.5px solid #f1f5f9;
    line-height: 1.05;
  }
  .m-row:last-child { border-bottom: none; }
  .m-row.is-wknd { background: #f8fafc; }
  .m-row.is-mon { border-top: 1px solid #cbd5e1; }
  .m-row.is-hol { background: #fef2f2; }
  .m-wd { width: 13px; font-weight: 700; color: #64748b; flex-shrink: 0; }
  .m-row.is-wknd .m-wd { color: #0284c7; }
  .m-num { width: 12px; text-align: right; color: #475569; font-variant-numeric: tabular-nums; flex-shrink: 0; }
  .m-ev {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 700;
    padding: 1px 3.5px;
    border-radius: 2.5px;
  }
  .m-ev.is-prop {
    border: 1px dashed #b45309;
    background: #fffbeb !important;
    color: #92400e !important;
    font-style: italic;
    font-weight: 600;
  }
  .m-ev.is-plan {
    border-left: 2.5px solid #1d4ed8;
  }
  .m-hol { color: #991b1b; font-style: italic; font-weight: 600; font-size: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .m-spacer { flex: 1; }
  .m-dots { display: inline-flex; gap: 2px; flex-shrink: 0; }
  .c-dot { width: 5.5px; height: 5.5px; border-radius: 50%; display: inline-block; }
  .c-dot.vies { background: #ea580c; }
  .c-dot.kursus { background: #7e22ce; }
  .m-wk {
    font-size: 7.4px;
    font-weight: 800;
    color: #475569;
    background: #e2e8f0;
    padding: 0.5px 3px;
    border-radius: 2.5px;
    flex-shrink: 0;
  }

  .quota-foot {
    margin-top: 5px;
    padding: 3.5px 8px;
    border-radius: 5px;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    font-size: 9px;
    color: #1e3a8a;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* TABEL-VISNING PÅ TVÆRS */
  .table-sheet { max-width: 1100px; margin: 10px auto; padding: 0 12px; }
  table.xtable { width: 100%; border-collapse: collapse; font-size: 10px; margin-top: 6px; }
  table.xtable th, table.xtable td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; }
  table.xtable th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; }
  table.xtable tr.wknd { background: #f8fafc; }

  @media print {
    .no-print { display: none !important; }
    .matrix-sheet {
      max-width: none;
      margin: 0;
      padding: 0;
      height: 194mm;
      max-height: 194mm;
      justify-content: space-between;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .months-grid { flex: 1; min-height: 0; }
    .m-row { height: 5.05mm; font-size: 8.2px; }
    .table-sheet { max-width: none; margin: 0; padding: 0; }
  }
</style>
</head>
<body>
  <div class="bar no-print">
    <div class="bar-group">
      <strong style="font-size:13px;margin-right:4px;">🖨 Udskriv kalender:</strong>
      <button type="button" class="tbtn" data-mode="matrix" data-preset="current" id="btn-p-cur"></button>
      <button type="button" class="tbtn" data-mode="matrix" data-preset="autumn" id="btn-p-aut"></button>
      <button type="button" class="tbtn" data-mode="matrix" data-preset="spring" id="btn-p-spr"></button>
      <button type="button" class="tbtn" data-mode="table" data-preset="current" id="btn-p-tbl">📋 Tabel på tværs (VIH · VIES · Kursus)</button>
    </div>
    <div class="bar-group">
      <label class="chk-lbl" id="lbl-chk-quotas"><input type="checkbox" id="chk-p-quotas" checked /> Weekend-overblik</label>
      <label class="chk-lbl"><input type="checkbox" id="chk-p-dots" /> VIES/Kursus-prikker</label>
      <button type="button" class="pbtn" onclick="window.print()">🖨 Udskriv / Gem PDF (1 side)</button>
    </div>
  </div>

  <div id="print-mount"></div>

  <script>
    const STATE = ${serializedJson};
    let activePresetKey = STATE.initialPreset;
    let activeMode = STATE.initialMode;
    let showQuotas = STATE.isVih;
    let showDots = STATE.showDotsDefault;

    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    document.getElementById('btn-p-cur').textContent = '🗓️ ' + STATE.presets.current.btnLabel;
    document.getElementById('btn-p-aut').textContent = '🍂 ' + STATE.presets.autumn.btnLabel;
    document.getElementById('btn-p-spr').textContent = '🌱 ' + STATE.presets.spring.btnLabel;
    document.getElementById('chk-p-quotas').checked = showQuotas;
    document.getElementById('chk-p-dots').checked = showDots;
    if (!STATE.isVih) document.getElementById('lbl-chk-quotas').style.display = 'none';

    function renderSheet() {
      document.querySelectorAll('.tbtn').forEach(b => {
        const match = b.dataset.mode === activeMode && (activeMode === 'table' || b.dataset.preset === activePresetKey);
        b.classList.toggle('active', match);
      });

      const ds = STATE.presets[activePresetKey] || STATE.presets.current;
      const mount = document.getElementById('print-mount');

      if (activeMode === 'table') {
        const q = ds.quotas;
        mount.innerHTML = '<div class="table-sheet">' +
          '<div class="brand-hdr"><div class="brand-left">${logoHtml.replace(/'/g, "\\'")}<div><div class="school-kicker">${escapeHtml(schoolName)}</div><h1 class="hdr-title">' + esc(ds.heading) + ' — Afdelinger på tværs</h1></div></div></div>' +
          (showQuotas && STATE.isVih ? '<div class="quota-foot"><span><strong>🏡 VIH Weekender:</strong> ' + q.aktivitetsweekend + ' aktivitetswk. · ' + q.restitution + ' restitution · ' + q.aaben_weekend + ' åbne wk. · ' + q.introfest + ' introfest · ' + q.weekendarrangement + ' weekendarrang. · ' + q.rejseweekend + ' rejsewk.</span></div>' : '') +
          '<table class="xtable"><thead><tr><th style="width:36px;">Uge</th><th style="width:80px;">Dato</th><th>🔵 VIH</th><th>🟠 VIES</th><th>🟣 KURSUS</th><th>Aftale / Koordinering</th></tr></thead><tbody>' +
          ds.tableRows.map(r => '<tr class="' + (r.isWknd ? 'wknd' : '') + '"><td>' + (r.wk ? '<strong>U' + r.wk + '</strong>' : '') + '</td><td>' + esc(r.dateLbl) + '</td><td><strong>' + esc(r.vih) + '</strong>' + (r.hol ? ' <em>(🎉 ' + esc(r.hol) + ')</em>' : '') + '</td><td>' + esc(r.vies) + '</td><td>' + esc(r.kursus) + '</td><td>' + esc(r.coord) + '</td></tr>').join('') +
          '</tbody></table></div>';
        return;
      }

      // 1-SIDES HALVÅRSKALENDER MATRIX (5 ELLER 6 KOLONNER SIDE OM SIDE)
      const cols = Math.min(6, Math.max(1, ds.months.length));
      const q = ds.quotas;
      const dotsLegend = showDots
        ? '<span><i class="leg-dot" style="background:#ea580c;"></i>VIES</span><span><i class="leg-dot" style="background:#7e22ce;"></i>Kursus</span>'
        : '';

      mount.innerHTML =
        '<div class="matrix-sheet">' +
          '<div class="brand-hdr">' +
            '<div class="brand-left">${logoHtml.replace(/'/g, "\\'")}' +
              '<div><div class="school-kicker">${escapeHtml(schoolName)}</div><h1 class="hdr-title">' + esc(ds.heading) + '</h1></div>' +
            '</div>' +
            '<div class="legend-right">' +
              dotsLegend +
              '<span>Udskrevet ' + new Date().toLocaleDateString('da-DK') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="months-grid" style="grid-template-columns: repeat(' + cols + ', minmax(0, 1fr));">' +
            ds.months.slice(0, 6).map(m =>
              '<div class="m-col">' +
                '<div class="m-head" style="background:' + STATE.trackBg + ';border-bottom-color:' + STATE.trackColor + ';">' + esc(m.title) + '</div>' +
                m.days.map(d => {
                  const rowCls = 'm-row' + (d.dow === 0 || d.dow === 6 ? ' is-wknd' : '') + (d.dow === 1 ? ' is-mon' : '') + (d.hol ? ' is-hol' : '');
                  let midHtml = '<span class="m-spacer"></span>';
                  if (d.title) {
                    const stCls = d.status === 'proposal' ? ' is-prop' : d.status === 'planned' ? ' is-plan' : '';
                    const prefix = d.status === 'proposal' ? '? ' : '';
                    midHtml = '<span class="m-ev' + stCls + '" style="background:' + d.bg + ';color:' + d.fg + ';">' + esc(prefix + d.title) + '</span>';
                  } else if (d.hol) {
                    midHtml = '<span class="m-hol">🎉 ' + esc(d.hol) + '</span>';
                  }
                  let dotsHtml = '';
                  if (showDots && (d.hasVies || d.hasKursus)) {
                    dotsHtml = '<span class="m-dots">' +
                      (d.hasVies ? '<i class="c-dot vies"></i>' : '') +
                      (d.hasKursus ? '<i class="c-dot kursus"></i>' : '') +
                    '</span>';
                  }
                  const wkHtml = d.wk ? '<span class="m-wk">U' + d.wk + '</span>' : '';
                  return '<div class="' + rowCls + '"><span class="m-wd">' + esc(d.wd) + '</span><span class="m-num">' + d.d + '</span>' + midHtml + dotsHtml + wkHtml + '</div>';
                }).join('') +
              '</div>'
            ).join('') +
          '</div>' +
          (showQuotas && STATE.isVih
            ? '<div class="quota-foot">' +
                '<span><strong>🏡 VIH Weekend-overblik:</strong> <strong>' + q.aktivitetsweekend + '</strong> aktivitetswk. (inkl. intro) · <strong>' + q.restitution + '</strong> restitution · <strong>' + q.aaben_weekend + '</strong> åbne weekender · <strong>' + q.introfest + '</strong> introfest · <strong>' + q.weekendarrangement + '</strong> weekendarrang. · <strong>' + q.rejseweekend + '</strong> rejseweekender</span>' +
                '<span>Vejle Idrætshøjskole</span>' +
              '</div>'
            : '') +
        '</div>';
    }

    document.querySelectorAll('.tbtn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeMode = btn.dataset.mode;
        if (btn.dataset.preset) activePresetKey = btn.dataset.preset;
        renderSheet();
      });
    });
    document.getElementById('chk-p-quotas').addEventListener('change', (e) => { showQuotas = e.target.checked; renderSheet(); });
    document.getElementById('chk-p-dots').addEventListener('change', (e) => { showDots = e.target.checked; renderSheet(); });

    renderSheet();
  </script>
</body>
</html>`);
  w.document.close();
}
