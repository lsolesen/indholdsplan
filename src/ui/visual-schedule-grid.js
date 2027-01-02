/**
 * Tidslinje-gitter, kolonneheaders, lukkede dagskort og skemabrik-rendering udskilt fra src/ui/visual-schedule.js.
 */
import { parseSongsList } from '../data/songbook-service.js';
import { formatShortDayMonth, resolveScheduleBlockLink } from '../domain/calendar-engine.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { normalizeLinksArray } from './links-helper.js';
import { escapeHtml } from './utils.js';

function buildEditorBlockHoverHint(b, link, hasOverwrites) {
  if (b._isStaffOverlay) {
    return `🔒 Baggrunds-booking (${b._fromSubTrackName || 'Lærerspor'}): ${b._origTitle || b.title} (${b.start}–${b.end})${b.note ? ` · 📍 ${b.note}` : ''} — Klik for at åbne booking-sporet`;
  }
  if (b._isInheritedCommon) {
    return `🌐 Fællesskema: ${b.title} (${b.start}–${b.end}) — Klik for at tilpasse eller undtage på dette spor`;
  }
  if (b._fromSubTrackId) {
    return `${b._fromSubTrackIcon || '🎯'} ${b._fromSubTrackName}: ${b._origTitle || b.title} (${b.start}–${b.end}) — Klik for at åbne sporet`;
  }
  if (b._fromSpecialDayId) {
    return `${b._fromSpecialDayTitle}: ${b.title} (${b.start}–${b.end}) — Klik for at redigere forløbets detailplan`;
  }
  const base = `${b.tentative ? '💡 [Forslag / afventer] ' : ''}${b.staffOnly ? '🔒 [Kun lærere] ' : ''}${b.title} (${b.start}–${b.end})${(b.teacherNote || '').trim() ? ` — 🔒 Lærernote: ${b.teacherNote.trim()}` : ''}`;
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

/**
 * @param {{
 *   days: any,
 *   stats: any,
 *   datesMap: any,
 *   holidayMap: any,
 *   teacherMap?: any,
 *   dayStatusMap: any,
 *   travelMeta: any,
 *   mode: any,
 *   onToggleOffDay: any,
 *   viggoByDay: any,
 *   totalHeight: any,
 *   hoursArr: any,
 *   pxPerHour: any,
 *   annotatedItems: any,
 *   previewAudience: any,
 *   showStaffItems?: boolean,
 *   showBookingOverlay?: boolean,
 *   isStaffOnlyTrack?: boolean,
 *   startH: any,
 *   semester: any,
 *   weekNum: any,
 *   readOnly: any,
 *   singleDayMode?: boolean,
 *   selectedDayKey?: string,
 *   baseSchedule?: any,
 *   rawItems?: any
 * }} ctx
 */
export function renderVisualScheduleGridHtml({
  days,
  stats,
  datesMap,
  holidayMap,
  teacherMap = null,
  dayStatusMap,
  travelMeta,
  mode,
  onToggleOffDay,
  viggoByDay,
  totalHeight,
  hoursArr,
  pxPerHour,
  annotatedItems,
  previewAudience,
  showStaffItems = undefined,
  showBookingOverlay = true,
  isStaffOnlyTrack = false,
  startH,
  semester,
  weekNum,
  readOnly,
  singleDayMode = false,
  selectedDayKey = '',
  baseSchedule = null,
  rawItems = null
}) {
  /** @type {Record<string, boolean>} */
  const customizedDays = {};
  if (mode === 'week_override' && Array.isArray(baseSchedule) && Array.isArray(rawItems)) {
    const daySig = (arr, dk) =>
      arr
        .filter((b) => b && b.day === dk && !b._fromSpecialDayId && !b._isStaffOverlay)
        .map(
          (b) =>
            `${b.start}|${b.end}|${String(b.title || '').trim()}|${b.type || ''}|${b.ubakPct ?? ''}|${b.staffOnly ? 1 : 0}`
        )
        .sort()
        .join(';;');
    for (const d of days) customizedDays[d.key] = daySig(rawItems, d.key) !== daySig(baseSchedule, d.key);
  }
  const effShowStaff = typeof showStaffItems === 'boolean' ? showStaffItems : previewAudience !== 'student';
  const activeDayIdx = singleDayMode
    ? Math.max(
        0,
        days.findIndex((d) => d.key === selectedDayKey)
      )
    : -1;
  const visibleDays = singleDayMode && days.length > 0 ? [days[activeDayIdx] || days[0]] : days;
  const colMinPx = singleDayMode ? 280 : days.length > 5 ? 120 : 130;

  const dayPickerBarHtml =
    singleDayMode && days.length > 0
      ? `
          <div class="vsched-dayview-bar" role="toolbar" aria-label="Vælg dag i skemaet">
            <button type="button"
                    class="btn btn-sm btn-outline btn-vsched-day-prev"
                    ${activeDayIdx <= 0 ? 'disabled' : ''}
                    title="Forrige dag">←</button>
            <div class="vsched-dayview-pills" role="tablist">
              ${days
                .map((d, idx) => {
                  const iso = datesMap ? datesMap[d.key] : '';
                  const shortLbl = String(d.label || '').slice(0, 3);
                  const isSel = idx === activeDayIdx;
                  return `
                    <button type="button"
                            role="tab"
                            aria-selected="${isSel ? 'true' : 'false'}"
                            class="vsched-day-pill ${isSel ? 'active' : ''}"
                            data-vday="${escapeHtml(d.key)}"
                            title="${escapeHtml(d.label)}${iso ? ` (${formatShortDayMonth(iso)})` : ''}">
                      <span class="vdp-name">${escapeHtml(days.length > 6 ? shortLbl : d.label)}</span>
                      ${iso ? `<span class="vdp-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
                    </button>
                  `;
                })
                .join('')}
            </div>
            <button type="button"
                    class="btn btn-sm btn-outline btn-vsched-day-next"
                    ${activeDayIdx >= days.length - 1 ? 'disabled' : ''}
                    title="Næste dag">→</button>
          </div>
        `
      : '';

  return `
          ${dayPickerBarHtml}
          <div class="vsched-grid-scroll ${singleDayMode ? 'is-single-day-grid' : ''}">
            <div class="vsched-grid-head" style="grid-template-columns: 42px repeat(${visibleDays.length}, minmax(${colMinPx}px, 1fr));">
              <div class="vsched-corner">Tid</div>
              ${visibleDays
                .map((d) => {
                  const dIdx = days.indexOf(d);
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
                  const isOutsideSem = dSt?.kind === 'outside_semester';
                  const isAlt = dSt?.kind === 'alt_program';
                  const isHolClosed = dSt?.kind === 'holiday';
                  const isSpecDay = dSt?.kind === 'special_day';
                  const isCrossTravel = dSt?.kind === 'cross_week_travel';

                  const isStartCol =
                    travelMeta?.startTime &&
                    ((travelMeta.startDate && iso === travelMeta.startDate) ||
                      (!travelMeta.startDate && dIdx === 0));
                  const isEndCol =
                    travelMeta?.endTime &&
                    ((travelMeta.endDate && iso === travelMeta.endDate) ||
                      (!travelMeta.endDate && dIdx === days.length - 1));

                  // Vis KUN advarsel (!) hvis dagen er en aktiv undervisningsdag der mangler skemabrikker før/efter måltider (ingen grøn ✓ når alt er i orden!)
                  const isOptionalWeekend =
                    (mode === 'week_override' || mode === 'base') && (d.key === 'lor' || d.key === 'son');
                  const isPartialTravelEdge =
                    Boolean(isStartCol && timeToMinutes(travelMeta.startTime) >= 12 * 60) ||
                    Boolean(isEndCol && !isStartCol && timeToMinutes(travelMeta.endTime) <= 13 * 60);
                  const showMealWarn =
                    !isStaffOnlyTrack &&
                    !isOptionalWeekend &&
                    !isPartialTravelEdge &&
                    !dc.fullDay &&
                    !isHolClosed &&
                    !isOff &&
                    !isOutsideSem &&
                    !isCrossTravel;
                  const warnTitle = `Advarsel: Kun ${dc.count}/2 krævede måltidssider (før/efter måltid) har skemabrikker på ${d.label} — klik for forklaring`;

                  const showCog = mode === 'week_override' && onToggleOffDay && !isSpecDay && !isOutsideSem;
                  const cogActive = Boolean(isOff || isAlt || (holName && !isHolClosed));
                  const vInfo = viggoByDay[d.key];
                  const showViggo = Boolean(vInfo && vInfo.showDot);
                  const isCustomDay = Boolean(customizedDays?.[d.key]);
                  const customHeadBg =
                    isCustomDay &&
                    !isHolClosed &&
                    !isOff &&
                    !isOutsideSem &&
                    !isSpecDay &&
                    !isAlt &&
                    !isCrossTravel
                      ? ' style="background:#fffbeb;"'
                      : '';
                  const customBoltHtml = isCustomDay
                    ? '<span title="Dagen er tilpasset i forhold til grundskemaet" style="margin-left:2px;font-size:.78rem;">⚡</span>'
                    : '';

                  return `<div class="vsched-col-head ${isHolClosed || isOff || isOutsideSem ? 'is-holiday-col' : ''} ${isSpecDay || isAlt || isCrossTravel ? 'is-specday-col' : ''}"${customHeadBg}>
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
                    ${
                      singleDayMode
                        ? `<span class="vcol-day-label">${escapeHtml(d.label)}</span>${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}${customBoltHtml}`
                        : `<button type="button" class="vcol-day-jump-btn btn-vcol-zoom-day" data-vday="${escapeHtml(d.key)}" title="Klik for at åbne ${escapeHtml(d.label)} i 1-dags visning"><span class="vcol-day-label">${escapeHtml(d.label)}</span>${iso ? `<span class="vcol-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}${customBoltHtml}</button>`
                    }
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
                  ${isOutsideSem ? `<div class="vcol-offday-tag" title="Uden for kursusperioden">📅 ${escapeHtml(dSt.label)}</div>` : ''}
                  ${isSpecDay ? `<button type="button" class="vcol-specday-tag btn-jump-specday" data-swid="${escapeHtml(dSt.specialWeekId)}" title="Klik for at redigere ${escapeHtml(dSt.label)}">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)} ↗</button>` : ''}
                  ${isCrossTravel ? `<button type="button" class="vcol-travel-tag is-start btn-jump-specday" style="width:100%;border:none;cursor:pointer;" data-swid="${escapeHtml(dSt.specialWeekId)}" title="${escapeHtml(dSt.label)} — klik for at åbne forløbet">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)} ↗</button>` : ''}
                </div>`;
                })
                .join('')}
            </div>

            <div class="vsched-grid-body" style="grid-template-columns: 42px repeat(${visibleDays.length}, minmax(${colMinPx}px, 1fr)); height:${totalHeight}px;">
              <div class="vsched-hours-col">
                ${hoursArr
                  .slice(0, -1)
                  .map(
                    (h) =>
                      `<div class="vsched-hour-label" style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`
                  )
                  .join('')}
              </div>

              ${visibleDays
                .map((d) => {
                  const dayBlocks = annotatedItems.filter((b) => {
                    if (b.day !== d.key || b._isOverwritten || b._underDisruptionMeal) return false;
                    if (b._isStaffOverlay) return Boolean(showBookingOverlay);
                    if (b.staffOnly) return effShowStaff;
                    return true;
                  });
                  const dayLayoutMap = computeDayBlocksSideBySideLayout(dayBlocks);
                  const primaryDayBlocks = dayBlocks.filter((b) => !b._isStaffOverlay);
                  const nonPauseBlocks = primaryDayBlocks.filter((b) => b.type !== 'pause');
                  const dSt = dayStatusMap[d.key];
                  const isClosedDay =
                    dSt?.kind === 'holiday' || dSt?.kind === 'off_day' || dSt?.kind === 'outside_semester';
                  const isAltDay = dSt?.kind === 'alt_program';
                  const isCrossTravelDay = dSt?.kind === 'cross_week_travel';
                  const isCustomDayCol = Boolean(customizedDays?.[d.key]) && !isClosedDay;
                  return `
                  <div class="vsched-drop-col ${isClosedDay ? 'is-holiday-drop' : ''}" data-day="${d.key}" style="height:${totalHeight}px;${isCustomDayCol ? 'background:rgba(254,243,199,0.28);' : ''}">
                    ${hoursArr
                      .slice(0, -1)
                      .map(() => `<div class="vsched-grid-line" style="height:${pxPerHour}px;"></div>`)
                      .join('')}
                    ${(() => {
                      if (isClosedDay && dayBlocks.length === 0) {
                        return `
                          <div class="vsched-closed-day-card">
                            <div class="vcdc-icon">${dSt.kind === 'holiday' ? '🎉' : dSt.kind === 'outside_semester' ? '📅' : '🏖️'}</div>
                            <div class="vcdc-title">${escapeHtml(dSt.label)}</div>
                            <div class="vcdc-sub">${dSt.kind === 'outside_semester' ? 'Uden for kursusperioden' : 'Undervisningsfri'}</div>
                            ${dSt.kind === 'off_day' && onToggleOffDay ? `<button type="button" class="btn btn-sm btn-outline vcol-off-toggle" data-day="${d.key}" style="margin-top:.45rem;font-size:.71rem;pointer-events:auto;">↺ Genåbn normaldag</button>` : ''}
                          </div>
                        `;
                      }
                      if (isCrossTravelDay) {
                        const gridStartMin = startH * 60;
                        const gridEndMin = (startH + Math.max(1, hoursArr.length - 1)) * 60;
                        const effStartM = Math.max(gridStartMin, Number(dSt.winStart || 0));
                        const rawWinEnd = Number(dSt.winEnd || 24 * 60);
                        const reachesEndOfDay = rawWinEnd >= gridEndMin - 15;
                        const effEndM = Math.max(effStartM + 60, Math.min(gridEndMin, rawWinEnd));
                        const cardTopPx = Math.max(
                          8,
                          Math.round(((effStartM - gridStartMin) / 60) * pxPerHour) + 6
                        );
                        const cardPosStyle = reachesEndOfDay
                          ? `top:${cardTopPx}px;bottom:8px;`
                          : `top:${cardTopPx}px;height:${Math.max(96, Math.round(((effEndM - effStartM) / 60) * pxPerHour) - 12)}px;`;
                        const headingTxt =
                          dSt.travelKind === 'return'
                            ? `Afslutning · Uge ${dSt.targetWeekNum}`
                            : dSt.travelKind === 'departure'
                              ? `Opstart · Uge ${dSt.targetWeekNum}`
                              : `Særprogram · Uge ${dSt.targetWeekNum}`;
                        return `
                          <div class="vsched-closed-day-card is-travel-day-card" style="${cardPosStyle}">
                            <div class="vcdc-icon">${escapeHtml(dSt.icon || '✈️')}</div>
                            <div class="vcdc-title">${escapeHtml(headingTxt)}</div>
                            <div class="vcdc-sub" style="margin-bottom:.45rem;">Normalskema udgår</div>
                            <div class="vcdc-travel-links">
                              ${(dSt.items || [])
                                .map(
                                  (it) => `
                                <button type="button" class="vcdc-travel-btn btn-jump-specday" data-swid="${escapeHtml(it.sw.id)}" title="Klik for at åbne ${escapeHtml(it.cleanTitle)}">
                                  <span>${escapeHtml(it.sw.icon || '✈️')} <strong>${escapeHtml(it.cleanTitle)}</strong>${it.timeLabel ? ` · ${escapeHtml(it.timeLabel)}` : ''}</span>
                                  <span aria-hidden="true">→</span>
                                </button>
                              `
                                )
                                .join('')}
                            </div>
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
                        const isStaffOverlay = Boolean(b._isStaffOverlay);
                        const blkKeyBase = String(b.id || `idx_${bIdx}`);
                        const blkLayout =
                          dayLayoutMap.get(`${blkKeyBase}__idx_${bIdx}`) || dayLayoutMap.get(blkKeyBase);
                        const layoutStyle = formatBlockHorizontalStyle(
                          blkLayout,
                          singleDayMode ? 3 : 1,
                          singleDayMode ? 5 : 2
                        );

                        // Kobling til indholdsplanen ligger gemt bag skemabrikken, indtil man klikker på den!
                        const link =
                          semester && weekNum && !isPause && !b._isDisruption
                            ? resolveScheduleBlockLink(semester, weekNum, b, dayBlocks)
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
                        const isLockedBlk = Boolean(isProjSd || isInhCommon || isStaffOverlay || readOnly);
                        const isCompact30 = height < 36;
                        return `
                        <div class="vsched-block ${isPause ? 'is-pause' : ''} ${b.tentative ? 'is-tentative-block' : ''} ${b.staffOnly ? 'is-staff-only' : ''} ${isStaffOverlay ? 'is-staff-overlay' : ''} ${isCompact30 ? 'is-compact-30' : ''} ${isProjSd ? 'is-projected-specday' : ''} ${isInhCommon ? 'is-inherited-common' : ''} ${blkLayout?.isSideBySide ? 'is-side-by-side' : ''}" ${isLockedBlk ? '' : 'draggable="true"'} data-bid="${escapeHtml(b.id)}" ${isProjSd ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}
                             title="${escapeHtml(hoverHint)}"
                             style="top:${top}px;height:${height}px;${layoutStyle}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};">
                          ${
                            isCompact30
                              ? `
                            <div class="vb-compact-line">
                              <span class="vb-compact-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span class="vb-compact-title">${isInhCommon ? '🌐 ' : isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${b.tentative ? '💡 ' : ''}${b.staffOnly && !String(b.title || '').startsWith('🔒') ? '🔒 ' : ''}${escapeHtml(b.title)}</span>
                              ${b.type === 'undervisning' ? `<span class="vb-ubak">${b.ubakPct ?? 0}%</span>` : ''}
                            </div>
                          `
                              : `
                            <div class="vb-head">
                              <span>${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
                              <span style="display:inline-flex;align-items:center;gap:3px;">
                                ${isInhCommon || b._isCommonInCombined ? '<span class="vb-ubak" title="Fra Fællesskemaet">🌐 Fælles</span>' : ''}
                                ${effShowStaff && !b.staffOnly && (b.teacherNote || '').trim() ? `<span title="Intern lærernote: ${escapeHtml(b.teacherNote.trim())}" style="font-size:.66rem;">🔒</span>` : ''}
                                ${!link && !isPause && normalizeLinksArray(b.links).length > 0 ? `<span title="${normalizeLinksArray(b.links).length} link(s) på modulet">🔗${normalizeLinksArray(b.links).length > 1 ? normalizeLinksArray(b.links).length : ''}</span>` : ''}
                                ${b.type === 'undervisning' ? `<span class="vb-ubak">${b.ubakPct ?? 0}%</span>` : ''}
                              </span>
                            </div>
                            <div class="vb-title">${isProjSd ? `${escapeHtml(b._fromSpecialDayIcon)} ` : ''}${b.tentative ? '💡 ' : ''}${b.staffOnly && !String(b.title || '').startsWith('🔒') ? '🔒 ' : ''}${escapeHtml(b.title)}</div>
                            ${overwritesHtml}
                            ${isProjSd && height > 44 ? `<div class="vb-note" style="opacity:.9;">Fra ${escapeHtml(b._fromSpecialDayTitle.replace(/\s*\([^)]*\)\s*$/g, ''))} ↗</div>` : ''}
                            ${!isProjSd && !overwritesHtml && b.note && height > 42 ? `<div class="vb-note">${singleDayMode ? '📍 ' : ''}${escapeHtml(b.note)}</div>` : ''}
                            ${
                              singleDayMode && height > 50
                                ? (
                                    () => {
                                      const tInits = Array.isArray(b.teachers)
                                        ? b.teachers
                                            .map((id) => teacherMap?.get(id)?.initials || id)
                                            .filter(Boolean)
                                            .join(', ')
                                        : '';
                                      const desc = String(b.content || '').trim();
                                      return `${tInits ? `<div class="vb-note">👤 ${escapeHtml(tInits)}</div>` : ''}${desc && height > 60 ? `<div class="vb-note vb-day-desc">${escapeHtml(desc)}</div>` : ''}`;
                                    }
                                  )()
                                : ''
                            }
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
