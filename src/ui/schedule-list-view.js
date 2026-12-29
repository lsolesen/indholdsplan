import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
/**
 * Dag-for-dag listevisning (`☰ Liste`) til det visuelle skema (src/ui/).
 * Bruges som hurtigt alternativ til det grafiske tidsgitter (`▦ Skema`) både i skemaeditoren,
 * i fuldskærms-/lærermødevisningen og ved A4-udskrivning.
 */

import { parseSongsList } from '../data/songbook-service.js';
import { formatShortDayMonth, resolveScheduleBlockLink } from '../domain/calendar-engine.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { normalizeLinksArray } from './links-helper.js';
import { escapeHtml } from './utils.js';

function resolveRowOriginBadgeHtml(b) {
  if (b._isInheritedCommon || b._isCommonInCombined) {
    return '<span class="vslist-origin-badge is-common" title="Nedarvet fra Fællesskemaet">🌐 Fælles</span>';
  }
  if (b._fromSubTrackId) {
    return `<span class="vslist-origin-badge is-track">${escapeHtml(b._fromSubTrackIcon || '🎯')} ${escapeHtml(b._fromSubTrackName || 'Spor')}</span>`;
  }
  if (b._fromSpecialDayId) {
    return `<span class="vslist-origin-badge is-specday">${escapeHtml(b._fromSpecialDayIcon || '⭐')} ${escapeHtml((b._fromSpecialDayTitle || '').replace(/\s*\([^)]*\)\s*$/g, ''))}</span>`;
  }
  return '';
}

function resolveRowDetailMeta(b, { semester, weekNum, teacherMap, mode }) {
  const isPause = b.type === 'pause';
  const link =
    semester && weekNum && !isPause && !b._isDisruption && !b._fromSpecialDayId
      ? resolveScheduleBlockLink(semester, weekNum, b)
      : null;

  let subtitleTxt = '';
  if (link?.kind === 'single' && link.lesson) {
    const les = link.lesson;
    const ag =
      Array.isArray(les.agendaItems) && les.agendaItems.length > 0
        ? les.agendaItems.map((a) => a.title).join(' · ')
        : '';
    if (les.cancelled) subtitleTxt = '🚫 Aflyst i fagets lektionsplan';
    else if (les.title && ag) subtitleTxt = `${les.title} (+ ${ag})`;
    else if (les.title) subtitleTxt = les.title;
    else if (ag) subtitleTxt = `📢 ${ag}`;
  } else if (link?.kind === 'parallel') {
    const plannedCnt = link.items.filter(
      (it) => it.lesson && (it.lesson.title || '').trim() && !it.lesson.cancelled
    ).length;
    subtitleTxt = `${link.items.length} parallelle hold (${plannedCnt} har emne)`;
  } else if ((b.content || '').trim()) {
    subtitleTxt = b.content.trim();
  }

  const modTeachers = Array.isArray(b.teachers) ? b.teachers : [];
  const inits = modTeachers
    .map((idOrInit) => teacherMap?.get(idOrInit)?.initials || idOrInit)
    .filter(Boolean)
    .join('+');

  const linksCount = !link ? normalizeLinksArray(b.links).length : 0;
  const songsCount = !link && mode === 'special' ? parseSongsList(b.songs).length : 0;
  const overwriteNames =
    b._isDisruption && Array.isArray(b._overwrites) && b._overwrites.length > 0
      ? [...new Set(b._overwrites.map((o) => o.title))].join(', ')
      : '';

  return { subtitleTxt, inits, linksCount, songsCount, overwriteNames };
}

function renderListModuleRowHtml(b, ctx) {
  const isPause = b.type === 'pause';
  const displayTitle = b._fromSubTrackId && b._origTitle ? b._origTitle : b.title || '(Uden titel)';
  const originBadge = resolveRowOriginBadgeHtml(b);
  const { subtitleTxt, inits, linksCount, songsCount, overwriteNames } = resolveRowDetailMeta(b, ctx);

  const pillTone = b.type === 'frivillig' ? 'badge-ok' : 'badge-neutral';
  const typeBadgeHtml = `<span class="badge ${pillTone} vslist-type-pill">${escapeHtml(formatScheduleBlockTypeLabel(b.type, { ubakPct: b.ubakPct ?? 0 }))}</span>`;

  return `
    <div class="vslist-row ${isPause ? 'is-pause-row' : ''} ${b._isInheritedCommon ? 'is-inherited-row' : ''}"
         data-bid="${escapeHtml(b.id)}"
         ${b._fromSpecialDayId ? `data-sdid="${escapeHtml(b._fromSpecialDayId)}"` : ''}>
      <span class="vslist-accent" style="background:${escapeHtml(b.color || '#2563eb')};"></span>
      <span class="vslist-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}</span>
      <div class="vslist-main">
        <div class="vslist-title-line">
          <strong class="vslist-title">${escapeHtml(displayTitle)}</strong>
          ${originBadge}
          ${b.staffOnly ? '<span class="badge badge-neutral" style="background:#334155;color:#fff;">🔒 Kun lærere</span>' : ''}
          ${inits ? `<span class="chip vslist-inits">${escapeHtml(inits)}</span>` : ''}
          ${b.note ? `<span class="vslist-loc">📍 ${escapeHtml(b.note)}</span>` : ''}
          ${linksCount > 0 ? `<span class="vslist-mini-tag">🔗 ${linksCount}</span>` : ''}
          ${songsCount > 0 ? `<span class="vslist-mini-tag">🎵 ${songsCount}</span>` : ''}
        </div>
        ${subtitleTxt ? `<div class="vslist-sub">${escapeHtml(subtitleTxt)}</div>` : ''}
        ${ctx.isStaffAudience !== false && (b.teacherNote || '').trim() ? `<div class="vslist-sub" style="color:#475569;font-weight:600;">🔒 ${escapeHtml(b.teacherNote.trim())}</div>` : ''}
        ${overwriteNames ? `<div class="vslist-overwrites">↷ Aflyser i normalskemaet: ${escapeHtml(overwriteNames)}</div>` : ''}
      </div>
      <div class="vslist-right">
        ${typeBadgeHtml}
      </div>
    </div>
  `;
}

function renderListDayHeaderBadgesHtml({
  d,
  dIdx,
  daysCount,
  iso,
  holName,
  dSt,
  dc,
  vInfo,
  travelMeta,
  isPresentation
}) {
  const isHolClosed = dSt?.kind === 'holiday';
  const isOff = dSt?.kind === 'off_day';
  const isAlt = dSt?.kind === 'alt_program';
  const isSpecDay = dSt?.kind === 'special_day';
  const showMealWarn = !dc.fullDay && !isHolClosed && !isOff;

  const isStartCol =
    travelMeta?.startTime &&
    ((travelMeta.startDate && iso === travelMeta.startDate) || (!travelMeta.startDate && dIdx === 0));
  const isEndCol =
    travelMeta?.endTime &&
    ((travelMeta.endDate && iso === travelMeta.endDate) || (!travelMeta.endDate && dIdx === daysCount - 1));
  const pieces = [];
  if (isStartCol) {
    pieces.push(`<span class="badge badge-info">🛫 Start ${escapeHtml(travelMeta.startTime)}</span>`);
  }
  if (isEndCol) {
    pieces.push(`<span class="badge badge-info">🛬 Slut ${escapeHtml(travelMeta.endTime)}</span>`);
  }
  if (isHolClosed) pieces.push(`<span class="badge badge-bad">🎉 ${escapeHtml(holName || dSt.label)}</span>`);
  else if (holName) pieces.push(`<span class="badge badge-ok">🎉 ${escapeHtml(holName)} (UV aktiv)</span>`);
  if (isOff) pieces.push(`<span class="badge badge-warn">🏖️ ${escapeHtml(dSt.label)}</span>`);
  if (isAlt) pieces.push(`<span class="badge badge-info">🔄 ${escapeHtml(dSt.label)}</span>`);
  if (isSpecDay) {
    pieces.push(
      isPresentation
        ? `<span class="badge badge-warn">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)}</span>`
        : `<button type="button" class="badge badge-warn btn-jump-specday" style="border:none;cursor:pointer;" data-swid="${escapeHtml(dSt.specialWeekId)}">${escapeHtml(dSt.icon)} ${escapeHtml(dSt.shortLabel)} ↗</button>`
    );
  }
  if (showMealWarn) {
    pieces.push(
      isPresentation
        ? '<span class="day-check-dot is-warn" style="pointer-events:none;">!</span>'
        : `<button type="button" class="day-check-dot is-warn" data-day="${escapeHtml(d.key)}" title="Kun ${dc.count}/2 krævede måltidssider opfyldt — klik for forklaring">!</button>`
    );
  }
  if (vInfo?.showDot) {
    const vCls =
      vInfo.status === 'synced' ? 'is-synced' : vInfo.status === 'changed' ? 'is-changed' : 'is-pending';
    pieces.push(
      isPresentation
        ? `<span class="viggo-day-dot ${vCls}" style="pointer-events:none;">V</span>`
        : `<button type="button" class="viggo-day-dot ${vCls}" data-vkey="${escapeHtml(vInfo.viggoKey)}" data-vsig="${escapeHtml(vInfo.sig)}" title="Viggo-status på dagen">V</button>`
    );
  }

  return pieces.join('');
}

/**
 * Renderer skemaet som en overskuelig, kronologisk dag-for-dag liste.
 */
export function renderScheduleListViewHtml({
  days,
  annotatedItems,
  stats,
  dayStatusMap = {},
  viggoByDay = {},
  datesMap = null,
  holidayMap = new Map(),
  teacherMap = new Map(),
  travelMeta = null,
  semester = null,
  weekNum = null,
  mode = 'base',
  showPauses = true,
  readOnly = false,
  isPresentation = false,
  showCog = false,
  audience = 'staff'
}) {
  const isStaffAudience = audience !== 'student';
  const visibleAll = annotatedItems.filter(
    (b) => !b._isOverwritten && !b._underDisruptionMeal && (isStaffAudience || !b.staffOnly)
  );
  const pauseCount = visibleAll.filter((b) => b.type === 'pause').length;
  const shownBlocks = showPauses ? visibleAll : visibleAll.filter((b) => b.type !== 'pause');

  return `
    <div class="vslist-wrap ${isPresentation ? 'is-presentation-list' : ''}">
      <div class="vslist-toolbar">
        <span class="small muted">
          Viser <strong>${shownBlocks.length}</strong> ${shownBlocks.length === 1 ? 'punkt' : 'punkter'} fordelt på <strong>${days.length}</strong> dage
          ${!readOnly ? ' · Klik på en række for at redigere' : ''}
        </span>
        ${
          pauseCount > 0
            ? `
          <button type="button" class="chip chip-btn btn-vslist-toggle-pauses ${showPauses ? 'is-on' : ''}" style="margin:0;">
            ☕ ${showPauses ? `Skjul måltider (${pauseCount})` : `Vis måltider (${pauseCount})`}
          </button>
        `
            : ''
        }
      </div>

      <div class="vslist-days-stack">
        ${days
          .map((d, dIdx) => {
            const iso = datesMap ? datesMap[d.key] : '';
            const holName = iso ? holidayMap.get(iso) : '';
            const dSt = dayStatusMap[d.key];
            const dc = stats?.dayChecks?.[d.key] || { count: 0, fullDay: true };
            const vInfo = viggoByDay[d.key];
            const isClosed = dSt?.kind === 'holiday' || dSt?.kind === 'off_day';
            const cogActive = Boolean(
              dSt?.kind === 'off_day' || dSt?.kind === 'alt_program' || (holName && dSt?.kind !== 'holiday')
            );

            const dayBlocks = shownBlocks
              .filter((b) => b.day === d.key)
              .sort(
                (a, b) =>
                  timeToMinutes(a.start) - timeToMinutes(b.start) ||
                  timeToMinutes(a.end) - timeToMinutes(b.end)
              );

            const badgesHtml = renderListDayHeaderBadgesHtml({
              d,
              dIdx,
              daysCount: days.length,
              iso,
              holName,
              dSt,
              dc,
              vInfo,
              travelMeta,
              isPresentation
            });

            return `
            <section class="vslist-day-card ${isClosed ? 'is-closed-day' : ''}">
              <header class="vslist-day-head">
                <div class="vslist-day-title">
                  <strong>${escapeHtml(d.label)}</strong>
                  ${iso ? `<span class="vslist-day-date">${escapeHtml(formatShortDayMonth(iso))}</span>` : ''}
                  ${badgesHtml}
                </div>
                <div class="vslist-day-actions">
                  ${
                    showCog && dSt?.kind !== 'special_day'
                      ? `
                    <button type="button" class="vcol-cog-btn ${cogActive ? 'is-active' : ''}" data-day="${escapeHtml(d.key)}" title="Indstil dagstype">⚙️</button>
                  `
                      : ''
                  }
                  ${
                    !readOnly && !isPresentation
                      ? `
                    <button type="button" class="btn btn-sm btn-outline btn-vslist-add-day" data-day="${escapeHtml(d.key)}">+ Modul</button>
                  `
                      : ''
                  }
                </div>
              </header>

              ${
                dayBlocks.length === 0
                  ? `
                <div class="vslist-empty-day">
                  ${
                    isClosed
                      ? `${dSt.kind === 'holiday' ? '🎉' : '🏖️'} ${escapeHtml(dSt.label)} — Undervisningsfri`
                      : 'Ingen moduler på denne dag endnu.'
                  }
                </div>
              `
                  : `
                <div class="vslist-rows">
                  ${dayBlocks.map((b) => renderListModuleRowHtml(b, { semester, weekNum, teacherMap, mode })).join('')}
                </div>
              `
              }
            </section>
          `;
          })
          .join('')}
      </div>
    </div>
  `;
}

/**
 * Renderer en print-venlig A4-tabel af skemaet som liste (bruges når man trykker Print mens `☰ Liste` er valgt).
 */
export function renderStaticScheduleListHtml(
  schedule,
  { days, datesMap = null, semester = null, weekNum = null, showPauses = true, audience = 'staff' }
) {
  const isStaffAudience = audience !== 'student';
  const visible = (schedule || []).filter(
    (b) =>
      !b._isOverwritten &&
      !b._underDisruptionMeal &&
      (isStaffAudience || !b.staffOnly) &&
      (showPauses || b.type !== 'pause')
  );

  return `
    <div class="vsched-static-list">
      ${days
        .map((d) => {
          const iso = datesMap?.[d.key] || '';
          const dm = iso ? ` (${formatShortDayMonth(iso)})` : '';
          const dayBlocks = visible
            .filter((b) => b.day === d.key)
            .sort(
              (a, b) =>
                timeToMinutes(a.start) - timeToMinutes(b.start) || timeToMinutes(a.end) - timeToMinutes(b.end)
            );
          if (dayBlocks.length === 0) return '';

          return `
          <div class="vsl-print-day">
            <div class="vsl-print-dayhead">${escapeHtml(d.label + dm)}</div>
            <table class="vsl-print-table">
              <thead>
                <tr>
                  <th style="width:92px;">Tid</th>
                  <th style="width:220px;">Modul / Aktivitet</th>
                  <th>Detaljer / Indhold</th>
                  <th style="width:85px;">Type / UBAK</th>
                </tr>
              </thead>
              <tbody>
                ${dayBlocks
                  .map((b) => {
                    const isPause = b.type === 'pause';
                    const link =
                      semester && weekNum && !isPause && !b._isDisruption
                        ? resolveScheduleBlockLink(semester, weekNum, b, dayBlocks)
                        : null;
                    const baseDetail =
                      link?.kind === 'single' && link.lesson?.title
                        ? link.lesson.title
                        : b.content || b.note || '';
                    const staffDetail =
                      isStaffAudience && (b.teacherNote || '').trim() ? `🔒 ${b.teacherNote.trim()}` : '';
                    const detail = [baseDetail, staffDetail].filter(Boolean).join(' · ');
                    const origin =
                      b._isInheritedCommon || b._isCommonInCombined
                        ? ' (🌐 Fælles)'
                        : b._fromSubTrackName
                          ? ` (${b._fromSubTrackIcon || ''} ${b._fromSubTrackName})`
                          : '';
                    const rawDispTitle = b._fromSubTrackId && b._origTitle ? b._origTitle : b.title;
                    const dispTitle =
                      isStaffAudience && b.staffOnly && !String(rawDispTitle || '').startsWith('🔒')
                        ? `🔒 ${rawDispTitle}`
                        : rawDispTitle;
                    return `
                    <tr class="${isPause ? 'is-pause' : ''}">
                      <td><strong>${escapeHtml(b.start)}–${escapeHtml(b.end)}</strong></td>
                      <td><strong>${escapeHtml(dispTitle)}</strong>${origin ? `<span style="color:#475569;font-size:10px;">${escapeHtml(origin)}</span>` : ''}</td>
                      <td>${escapeHtml(detail)}</td>
                      <td>${escapeHtml(formatScheduleBlockTypeLabel(b.type, { ubakPct: b.ubakPct ?? 0 }))}</td>
                    </tr>
                  `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
        })
        .join('')}
    </div>
  `;
}
