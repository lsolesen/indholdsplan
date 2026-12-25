/**
 * Præsentationsvisning (fuldskærm til lærermøder), 5-dags lovtjek-modal og
 * "Hvad sker der i huset?"-oversigt udskilt fra visual-schedule.js (src/ui/).
 */

import { formatShortDayMonth, resolveScheduleBlockLink } from '../domain/calendar-engine.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { renderScheduleListViewHtml } from './schedule-list-view.js';
import { escapeHtml } from './utils.js';

function resolvePresentationDetailText(b, link) {
  if (link?.kind === 'single' && link.lesson) {
    const les = link.lesson;
    const ag =
      Array.isArray(les.agendaItems) && les.agendaItems.length > 0
        ? les.agendaItems.map((a) => a.title).join(' · ')
        : '';
    if (les.cancelled) return '🚫 Aflyst';
    if (les.title && ag) return `${les.title} (+ ${ag})`;
    if (les.title) return les.title;
    return ag ? `📢 ${ag}` : '';
  }
  if (link?.kind === 'parallel') {
    const plannedCnt = link.items.filter(
      (it) => it.lesson && (it.lesson.title || '').trim() && !it.lesson.cancelled
    ).length;
    return `${link.items.length} hold (${plannedCnt} med emne)`;
  }
  return b.content || b.note || '';
}

function isOffTag(dSt) {
  return dSt?.kind === 'off_day' ? `<div class="vcol-offday-tag">🏖️ ${escapeHtml(dSt.label)}</div>` : '';
}

function renderViggoDotHtml(vInfo) {
  if (!vInfo || !vInfo.showDot) return '';
  const vCls =
    vInfo.status === 'synced' ? 'is-synced' : vInfo.status === 'changed' ? 'is-changed' : 'is-pending';
  return `<span class="viggo-day-dot ${vCls}" style="pointer-events:none;">V</span>`;
}

/**
 * Forklaringsmodal for Højskolelovens 5-dags krav på en enkelt dag.
 */
export function renderDayCheckInfoModal({ dKey, daysList, dayChecksMap, dStatusMap, datesMap }) {
  const dayObj = daysList.find((x) => x.key === dKey) || { key: dKey, label: dKey };
  const dc = dayChecksMap[dKey] || {
    morning: false,
    afternoon: false,
    evening: false,
    count: 0,
    fullDay: false
  };
  const iso = datesMap ? datesMap[dKey] : '';
  const dSt = dStatusMap?.[dKey];
  const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
  const boxCls = dc.fullDay ? 'is-ok' : isClosed ? 'is-neutral' : 'is-warn';
  const statusHeadline = dc.fullDay
    ? '✓ Opfyldt: Tæller som 1 hel undervisningsdag'
    : isClosed
      ? `Ingen skemalagt undervisning (${escapeHtml(dSt.label)})`
      : `⚠ Mangler aktivitet (${dc.count} af 2 krævede afsnit opfyldt)`;

  return `
    <div class="modal-card" style="max-width:500px;">
      <div class="modal-head">
        <div class="modal-head-text">
          <h2 style="margin:0;">${dc.fullDay ? '✅' : isClosed ? '🏖️' : '⚠️'} ${escapeHtml(dayObj.label)}${iso ? ` ${escapeHtml(formatShortDayMonth(iso))}` : ''} — Dagsstatus</h2>
          <p class="muted small" style="margin:.2rem 0 0;">Højskolelovens krav om 5 hele undervisningsdage pr. kursusuge.</p>
        </div>
        <button type="button" class="modal-close-corner" id="dc-info-close" title="Luk">✕</button>
      </div>

      <div class="dc-explain-box ${boxCls}">
        <strong>${statusHeadline}</strong>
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

function renderPresentationColHeadHtml(
  d,
  dIdx,
  { stats, datesMap, dStatusMap, viggoByDay, travelMeta, totalDays }
) {
  const dc = stats.dayChecks[d.key] || { fullDay: false };
  const iso = datesMap ? datesMap[d.key] : '';
  const dSt = dStatusMap?.[d.key];
  const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
  const isSpec = dSt?.kind === 'special_day';
  const isAlt = dSt?.kind === 'alt_program';
  const isStartCol =
    travelMeta?.startTime &&
    ((travelMeta.startDate && iso === travelMeta.startDate) || (!travelMeta.startDate && dIdx === 0));
  const isEndCol =
    travelMeta?.endTime &&
    ((travelMeta.endDate && iso === travelMeta.endDate) || (!travelMeta.endDate && dIdx === totalDays - 1));
  const viggoHtml = renderViggoDotHtml(viggoByDay[d.key]);
  const showWarn = !dc.fullDay && !isClosed;

  return `
    <div class="vpresent-col-head ${isClosed ? 'is-holiday-col' : ''} ${isSpec || isAlt ? 'is-specday-col' : ''}">
      <div class="vcol-clean-header" style="font-size:1rem;">
        ${
          showWarn || viggoHtml
            ? `
          <span class="vcol-badges-inline">
            ${showWarn ? '<span class="day-check-dot is-warn" style="pointer-events:none;">!</span>' : ''}
            ${viggoHtml}
          </span>
        `
            : ''
        }
        <span class="vcol-day-label">${escapeHtml(d.label)}</span>
        ${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
      </div>
      ${dSt?.kind === 'holiday' ? `<div class="vcol-hol-tag">🎉 ${escapeHtml(dSt.label)}</div>` : ''}
      ${isOffTag(dSt)}
      ${isAlt ? `<div class="vcol-alt-tag">🔄 ${escapeHtml(dSt.label)}</div>` : ''}
      ${isSpec ? `<div class="vcol-specday-tag">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)}</div>` : ''}
      ${isStartCol ? `<div class="vcol-travel-tag is-dep">🛫 Afrejse ${escapeHtml(travelMeta.startTime)}</div>` : ''}
      ${isEndCol ? `<div class="vcol-travel-tag is-arr">🛬 Hjemkomst ${escapeHtml(travelMeta.endTime)}</div>` : ''}
    </div>
  `;
}

function renderPresentationBlockHtml(b, bIdx, { presLayoutMap, pStartH, pPx, semester, weekNum }) {
  const sM = timeToMinutes(b.start);
  const eM = timeToMinutes(b.end);
  const durM = Math.max(15, eM - sM);
  const top = ((sM - pStartH * 60) / 60) * pPx;
  const height = Math.max(28, (durM / 60) * pPx - 3);
  const isPause = b.type === 'pause';
  const isShort = height < 48;
  const pLayout = presLayoutMap.get(String(b.id || `idx_${bIdx}`));
  const pHorizStyle = formatBlockHorizontalStyle(pLayout, 4, 4);

  const link =
    semester && weekNum && !isPause && !b._isDisruption && !b._fromSpecialDayId
      ? resolveScheduleBlockLink(semester, weekNum, b)
      : null;
  const detailTxt = resolvePresentationDetailText(b, link);
  const prefixIcon =
    b._isInheritedCommon || b._isCommonInCombined
      ? '🌐 '
      : b._fromSpecialDayIcon
        ? `${escapeHtml(b._fromSpecialDayIcon)} `
        : '';

  return `
    <div class="vpresent-block ${isPause ? 'is-pause' : ''} ${isShort ? 'is-short-pres' : ''} ${pLayout?.isSideBySide ? 'is-side-by-side' : ''}"
         data-bid="${escapeHtml(b.id)}"
         ${b._fromSpecialDayId ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}
         style="top:${top}px;height:${height}px;${pHorizStyle}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
      ${
        isShort
          ? `
        <div class="vpb-oneline">
          <span class="vpb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
          <strong class="vpb-title">${prefixIcon}${escapeHtml(b.title)}</strong>
          ${detailTxt ? `<span class="vpb-sub-inline">— ${escapeHtml(detailTxt)}</span>` : ''}
          ${b.type === 'undervisning' ? `<span class="vb-ubak" style="margin-left:auto;">${b.ubakPct ?? 0}%</span>` : ''}
        </div>
      `
          : `
        <div class="vpb-head">
          <span class="vpb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
          ${b.type === 'undervisning' ? `<span class="vb-ubak" style="font-size:.65rem;font-weight:500;line-height:1.2;padding:0 4px;">${b.ubakPct ?? 0}%</span>` : ''}
        </div>
        <div class="vpb-title">${prefixIcon}${escapeHtml(b.title)}</div>
        ${detailTxt ? `<div class="vpb-detail">${escapeHtml(detailTxt)}</div>` : ''}
        ${b.note && b.content && height > 78 ? `<div class="vpb-loc">📍 ${escapeHtml(b.note)}</div>` : ''}
      `
      }
    </div>
  `;
}

/**
 * Fuldskærms-præsentationsvisning af ugens skema (til lærermøder & storskærm).
 */
export function renderPresentationOverlayHtml({
  annotatedItems,
  daysList,
  stats,
  dStatusMap,
  viggoByDay = {},
  presentationZoom = 'fit',
  title = '',
  subtitle = '',
  datesMap = null,
  travelMeta = null,
  semester = null,
  weekNum = null,
  teacherMap = new Map(),
  mode = 'base',
  hasWeekNav = false,
  presentationLayout = 'grid',
  showListPauses = true
}) {
  const visibleBlocks = annotatedItems.filter((b) => !b._isOverwritten && !b._underDisruptionMeal);
  let minM = 7 * 60 + 15;
  let maxM = 21 * 60 + 30;
  if (visibleBlocks.length > 0) {
    minM = Math.min(...visibleBlocks.map((b) => timeToMinutes(b.start)));
    maxM = Math.max(...visibleBlocks.map((b) => timeToMinutes(b.end)));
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
          ${hasWeekNav ? '<button type="button" class="btn btn-sm btn-outline" id="vp-prev-wk" title="Forrige uge">←</button>' : ''}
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
          ${hasWeekNav ? '<button type="button" class="btn btn-sm btn-outline" id="vp-next-wk" title="Næste uge">→</button>' : ''}
        </div>

        <div class="vpresent-actions">
          <div class="seg-group">
            <button type="button" class="seg-btn vp-layout-btn ${presentationLayout === 'grid' ? 'active' : ''}" data-vplayout="grid">▦ Skema</button>
            <button type="button" class="seg-btn vp-layout-btn ${presentationLayout === 'list' ? 'active' : ''}" data-vplayout="list">☰ Liste</button>
          </div>
          ${
            presentationLayout === 'grid'
              ? `
            <div class="seg-group">
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'fit' ? 'active' : ''}" data-zoom="fit">Tilpas skærm</button>
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'large' ? 'active' : ''}" data-zoom="large">Stor</button>
              <button type="button" class="seg-btn vp-zoom-btn ${presentationZoom === 'xlarge' ? 'active' : ''}" data-zoom="xlarge">Ekstra stor</button>
            </div>
          `
              : ''
          }
          <button type="button" class="btn btn-sm btn-outline" id="vp-open-hp">🏠 Hvad sker der i huset?</button>
          <button type="button" class="btn btn-sm btn-outline" id="vp-print">🖨 Print A4</button>
          <button type="button" class="modal-close-corner" id="vp-close" title="Luk fuldskærm (Esc)">✕</button>
        </div>
      </div>

      <div class="vpresent-canvas">
        ${
          presentationLayout === 'list'
            ? renderScheduleListViewHtml({
                days: daysList,
                annotatedItems,
                stats,
                dayStatusMap: dStatusMap || {},
                viggoByDay,
                datesMap,
                teacherMap,
                travelMeta,
                semester,
                weekNum,
                mode,
                showPauses: showListPauses,
                readOnly: true,
                isPresentation: true
              })
            : `<div class="vpresent-grid-head" style="grid-template-columns: 58px repeat(${daysList.length}, minmax(160px, 1fr));">
          <div class="vsched-corner">Tid</div>
          ${daysList
            .map((d, dIdx) =>
              renderPresentationColHeadHtml(d, dIdx, {
                stats,
                datesMap,
                dStatusMap,
                viggoByDay,
                travelMeta,
                totalDays: daysList.length
              })
            )
            .join('')}
        </div>

        <div class="vpresent-grid-body" style="grid-template-columns: 58px repeat(${daysList.length}, minmax(160px, 1fr)); height:${pTotalH}px;">
          <div class="vsched-time-axis">
            ${pHours
              .slice(0, -1)
              .map(
                (h) =>
                  `<div class="vsched-time-label" style="height:${pPx}px;font-size:.82rem;">${String(h).padStart(2, '0')}:00</div>`
              )
              .join('')}
          </div>
          ${daysList
            .map((d) => {
              const dayBlocks = visibleBlocks.filter((b) => b.day === d.key);
              const presLayoutMap = computeDayBlocksSideBySideLayout(dayBlocks);
              const dSt = dStatusMap?.[d.key];
              const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
              return `
              <div class="vpresent-day-col ${isClosed ? 'is-holiday-drop' : ''}" style="height:${pTotalH}px;">
                ${pHours
                  .slice(0, -1)
                  .map(() => `<div class="vsched-grid-line" style="height:${pPx}px;"></div>`)
                  .join('')}
                ${
                  isClosed && dayBlocks.length === 0
                    ? `
                  <div class="vsched-closed-day-card">
                    <div class="vcdc-icon">${dSt.kind === 'holiday' ? '🎉' : '🏖️'}</div>
                    <div class="vcdc-title" style="font-size:.98rem;">${escapeHtml(dSt.label)}</div>
                    <div class="vcdc-sub">Undervisningsfri</div>
                  </div>
                `
                    : ''
                }
                ${dayBlocks
                  .map((b, bIdx) =>
                    renderPresentationBlockHtml(b, bIdx, { presLayoutMap, pStartH, pPx, semester, weekNum })
                  )
                  .join('')}
              </div>
            `;
            })
            .join('')}
        </div>`
        }
      </div>
    </div>
  `;
}

function renderHousePulseModuleRowHtml(m, { semester, weekNum, teacherMap }) {
  const link =
    semester && weekNum && !m._isDisruption ? resolveScheduleBlockLink(semester, weekNum, m) : null;
  if (link?.kind === 'single') {
    const les = link.lesson;
    const agList = Array.isArray(les?.agendaItems) ? les.agendaItems : [];
    const topicLabel = les?.cancelled
      ? '🚫 Aflyst'
      : escapeHtml(les?.title || (agList.length ? 'Dagsorden / orienteringer:' : '(Intet emne valgt endnu)'));
    return `
      <div class="hp-mod-row" style="flex-wrap:wrap;">
        <span class="hp-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
        <span class="dot" style="background:${m.color}"></span>
        <strong>${escapeHtml(m.title)}:</strong>
        <span>${topicLabel}</span>
        ${agList.map((a) => `<span class="chip" style="margin:0;font-size:.73rem;background:#eff6ff;color:#1e40af;">📢 ${escapeHtml(a.title)}</span>`).join('')}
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
          ${link.items
            .map(({ offering: off, lesson: les }) => {
              const inits = (off.teachers || [])
                .map((e) => teacherMap.get(e)?.initials || '')
                .filter(Boolean)
                .join('+');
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
            })
            .join('')}
        </div>
      </div>
    `;
  }
  return `
    <div class="hp-mod-row">
      <span class="hp-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</span>
      <span class="dot" style="background:${m.color}"></span>
      <strong>${escapeHtml(m.title)}</strong>
      ${m._overwrites?.length ? `<span class="small muted">(aflyser ${escapeHtml(m._overwrites.map((o) => o.title).join(', '))})</span>` : ''}
    </div>
  `;
}

/**
 * Samlet ugeoversigt "Hvad sker der i huset?" i fold-ud kort pr. dag.
 */
export function renderHousePulseModal({
  annotatedItems,
  daysList,
  dStatusMap = {},
  title = '',
  datesMap = null,
  holidayMap = new Map(),
  semester = null,
  weekNum = null,
  teacherMap = new Map()
}) {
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
        ${daysList
          .map((d) => {
            const iso = datesMap ? datesMap[d.key] : '';
            const holName = iso ? holidayMap.get(iso) : '';
            const dSt = dStatusMap?.[d.key];
            const dayMods = annotatedItems
              .filter((b) => b.day === d.key && b.type !== 'pause' && !b._isOverwritten)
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
              ${
                dayMods.length === 0
                  ? '<div class="small muted">Ingen aktive moduler denne dag.</div>'
                  : `
                <div class="hp-mods">
                  ${dayMods.map((m) => renderHousePulseModuleRowHtml(m, { semester, weekNum, teacherMap })).join('')}
                </div>
              `
              }
              </div>
            </details>
          `;
          })
          .join('')}
      </div>
    </div>
  `;
}
