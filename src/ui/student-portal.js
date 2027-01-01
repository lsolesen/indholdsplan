import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
/**
 * Isoleret, mobil-skarp Elev-portal (`#/elev/<shareId>`, `src/ui/student-portal.js`).
 * - Virker helt uden login og uden adgang til lærernes menuer eller andre data.
 * - Temauger & Rejser (fx La Santa): Eleverne kan vælge deres spor (huskes på telefonen!),
 *   filtrere på dag ("I dag" / "Alle dage" / enkeltdage) og skifte mellem mobil-dagsprogram og visuelt skema.
 * - Lektionsplaner: Viser næste/dagens lektion fremhævet øverst, søgning, links, sange og materialer.
 */

import { formatDanishDate, formatShortDayMonth } from '../domain/calendar-engine.js';
import { getLocalTodayIso } from '../domain/daily-lookup.js';
import { computeDayBlocksSideBySideLayout, formatBlockHorizontalStyle } from '../domain/schedule-layout.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import {
  buildCombinedAllTracksSchedule,
  buildEffectiveSubTrackSchedule
} from '../domain/special-week-tracks.js';
import { sanitizeRichHtml } from './sanitizer.js';
import { escapeHtml } from './utils.js';

/** @type {(() => void) | null} */
let activeShareUnsub = null;

function loadStudentPref(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function saveStudentPref(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

function renderSpecialWeekStudentGridHtml(dayColumns, blocks) {
  let startH = 7;
  let endH = 22;
  for (const b of blocks) {
    const sm = timeToMinutes(b.start);
    const em = timeToMinutes(b.end);
    if (sm < startH * 60) startH = Math.max(0, Math.floor(sm / 60));
    if (em > endH * 60) endH = Math.min(24, Math.ceil(em / 60));
  }
  const pxPerHour = 40;
  const totalHeight = (endH - startH) * pxPerHour;
  const hours = [];
  for (let h = startH; h <= endH; h++) hours.push(h);
  const todayIso = getLocalTodayIso();

  return `
    <div class="sp-grid-scroll">
      <div class="sp-grid-head" style="grid-template-columns: 42px repeat(${dayColumns.length}, minmax(132px, 1fr));">
        <div class="sp-g-corner">Tid</div>
        ${dayColumns
          .map((col) => {
            const isToday = col.isoDate && col.isoDate === todayIso;
            return `
            <div class="sp-g-colhead ${isToday ? 'is-today' : ''}">
              <strong>${escapeHtml(col.label)}</strong>
              ${col.isoDate ? `<span>${escapeHtml(formatShortDayMonth(col.isoDate))}</span>` : ''}
            </div>
          `;
          })
          .join('')}
      </div>

      <div class="sp-grid-body" style="grid-template-columns: 42px repeat(${dayColumns.length}, minmax(132px, 1fr)); height:${totalHeight}px;">
        <div class="sp-g-times">
          ${hours
            .slice(0, -1)
            .map((h) => `<div style="height:${pxPerHour}px;">${String(h).padStart(2, '0')}:00</div>`)
            .join('')}
        </div>
        ${dayColumns
          .map((col) => {
            const dayBlocks = blocks.filter((b) => b.day === col.key);
            const layoutMap = computeDayBlocksSideBySideLayout(dayBlocks);
            return `
            <div class="sp-g-col">
              ${hours
                .slice(0, -1)
                .map(() => `<div class="sp-g-hourline" style="height:${pxPerHour}px;"></div>`)
                .join('')}
              ${dayBlocks
                .map((b, idx) => {
                  const top = ((timeToMinutes(b.start) - startH * 60) / 60) * pxPerHour;
                  const height = Math.max(
                    22,
                    ((timeToMinutes(b.end) - timeToMinutes(b.start)) / 60) * pxPerHour - 2
                  );
                  const lay = layoutMap.get(String(b.id || `idx_${idx}`));
                  const horiz = formatBlockHorizontalStyle(lay, 1, 2);
                  const isPause = b.type === 'pause';
                  const rawDisp =
                    b._fromSubTrackId && b._origTitle
                      ? `${b._fromSubTrackIcon || ''} ${b._fromSubTrackName}: ${b._origTitle}`
                      : b.title;
                  const dispTitle =
                    b.staffOnly && !String(rawDisp || '').startsWith('🔒') ? `🔒 ${rawDisp}` : rawDisp;
                  return `
                  <div class="sp-g-blk ${isPause ? 'is-pause' : ''}"
                       style="top:${top}px;height:${height}px;${horiz}background:${escapeHtml(b.color || '#2563eb')};color:${escapeHtml(b.textColor || '#fff')};"
                       title="${escapeHtml(`${b.start}–${b.end} ${dispTitle}${b.note ? ` (${b.note})` : ''}`)}">
                    <div class="sp-gb-time">${escapeHtml(b.start)}–${escapeHtml(b.end)}${b._isInheritedCommon ? ' · 🌐' : ''}</div>
                    <div class="sp-gb-title">${b.tentative ? '💡 ' : ''}${escapeHtml(dispTitle)}</div>
                    ${height > 44 && b.note ? `<div class="sp-gb-note">📍 ${escapeHtml(b.note)}</div>` : ''}
                    ${height > 54 && b.teacherNote ? `<div class="sp-gb-note">🔒 ${escapeHtml(b.teacherNote)}</div>` : ''}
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

function renderSpecialWeekPortal(root, shareDoc) {
  const cfg = shareDoc.config || {};
  const d = shareDoc.data || {};
  const subTracks = Array.isArray(d.subTracks) ? d.subTracks : [];
  const dayColumns = Array.isArray(d.dayColumns) ? d.dayColumns : [];
  const todayIso = getLocalTodayIso();
  const todayCol = dayColumns.find((c) => c.isoDate && c.isoDate === todayIso) || null;

  const trackPrefKey = `vih_student_track_${shareDoc.shareId}`;
  let selectedTrack = d.lockedSingleTrack
    ? d.lockedSingleTrack
    : subTracks.length > 0
      ? loadStudentPref(trackPrefKey, subTracks[0].id)
      : '__common__';
  if (
    selectedTrack !== '__common__' &&
    selectedTrack !== '__all__' &&
    !subTracks.some((t) => t.id === selectedTrack)
  ) {
    selectedTrack = subTracks.length > 0 ? subTracks[0].id : '__common__';
  }

  let layout =
    cfg.allowLayoutSwitch === false
      ? cfg.defaultLayout === 'grid'
        ? 'grid'
        : 'list'
      : loadStudentPref(
          `vih_student_layout_${shareDoc.shareId}`,
          cfg.defaultLayout === 'grid' ? 'grid' : 'list'
        );
  let activeDayKey = 'all';
  let showPauses = true;

  const render = () => {
    const activeTrObj = subTracks.find((t) => t.id === selectedTrack) || null;
    const rawEffective =
      selectedTrack === '__all__' && subTracks.length > 0
        ? buildCombinedAllTracksSchedule(d.commonSchedule || [], subTracks, {
            includeStaffTracks: Boolean(d.isStaffEdition)
          })
        : activeTrObj
          ? buildEffectiveSubTrackSchedule(d.commonSchedule || [], activeTrObj)
          : d.commonSchedule || [];

    const effectiveBlocks = showPauses ? rawEffective : rawEffective.filter((b) => b.type !== 'pause');
    const hasAnyPauses = rawEffective.some((b) => b.type === 'pause');
    const visibleDays =
      activeDayKey === 'all' ? dayColumns : dayColumns.filter((c) => c.key === activeDayKey);

    const activeTeachers =
      activeTrObj && activeTrObj.leaderLabels?.length > 0 ? activeTrObj.leaderLabels : d.leaderLabels || [];

    root.innerHTML = `
      <div class="sp-shell">
        <header class="sp-hero">
          <div class="sp-hero-top">
            <span class="sp-brand-pill">${escapeHtml(shareDoc.shortCode || 'VIH')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}</span>
            ${d.isStaffEdition ? '<span class="badge" style="background:#0f172a;color:#fff;font-weight:800;">🔒 LÆRERUDGAVE</span>' : ''}
            <span class="sp-sem-lbl">${escapeHtml(shareDoc.semesterTitle || '')}</span>
          </div>
          <h1 class="sp-title">${escapeHtml(shareDoc.icon || '✈️')} ${escapeHtml(shareDoc.title)}</h1>
          ${shareDoc.subtitle ? `<div class="sp-subtitle">🕒 ${escapeHtml(shareDoc.subtitle)}</div>` : ''}
          ${activeTeachers.length > 0 ? `<div class="sp-teachers">👤 ${escapeHtml(activeTeachers.join(' · '))}</div>` : ''}

          ${
            cfg.studentMessage
              ? `
            <div class="sp-message-box">
              <strong>📌 Info:</strong> ${escapeHtml(cfg.studentMessage)}
            </div>
          `
              : ''
          }

          ${
            (d.weekLinks || []).length > 0
              ? `
            <div class="sp-links-strip">
              ${d.weekLinks
                .map(
                  (lnk) => `
                <a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="sp-doc-chip">
                  🔗 ${escapeHtml(lnk.label)} ↗
                </a>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          ${
            d.purposeHtml
              ? `
            <details class="sp-about-details">
              <summary>📄 Om forløbet &amp; formål</summary>
              <div class="sp-rich-body">${sanitizeRichHtml(d.purposeHtml)}</div>
            </details>
          `
              : ''
          }
        </header>

        ${
          subTracks.length > 0 && !d.lockedSingleTrack
            ? `
          <section class="sp-track-bar" aria-label="Vælg dit spor">
            <div class="sp-track-lbl">Vælg dit spor:</div>
            <div class="sp-pills-scroll">
              ${subTracks
                .map(
                  (tr) => `
                <button type="button"
                        class="sp-track-pill ${selectedTrack === tr.id ? 'active' : ''}"
                        style="--sp-trk:${escapeHtml(tr.color || '#0284c7')};"
                        data-sp-track="${escapeHtml(tr.id)}">
                  ${escapeHtml(tr.icon)} ${escapeHtml(tr.name)}
                </button>
              `
                )
                .join('')}
              <button type="button" class="sp-track-pill ${selectedTrack === '__common__' ? 'active' : ''}" data-sp-track="__common__">
                🌐 Kun fælles
              </button>
              <button type="button" class="sp-track-pill ${selectedTrack === '__all__' ? 'active' : ''}" data-sp-track="__all__">
                👁️ Alle spor
              </button>
            </div>
          </section>
        `
            : ''
        }

        <div class="sp-controls-bar">
          <div class="sp-pills-scroll">
            <button type="button" class="sp-day-pill ${activeDayKey === 'all' ? 'active' : ''}" data-sp-day="all">Alle dage</button>
            ${todayCol ? `<button type="button" class="sp-day-pill is-today-pill ${activeDayKey === todayCol.key ? 'active' : ''}" data-sp-day="${escapeHtml(todayCol.key)}">📍 I dag</button>` : ''}
            ${dayColumns
              .map(
                (col) => `
              <button type="button" class="sp-day-pill ${activeDayKey === col.key ? 'active' : ''}" data-sp-day="${escapeHtml(col.key)}">
                ${escapeHtml(col.label.slice(0, 3))}${col.isoDate ? ` ${escapeHtml(formatShortDayMonth(col.isoDate))}` : ''}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="sp-view-tools">
            ${
              hasAnyPauses && layout === 'list'
                ? `
              <button type="button" class="sp-mini-btn ${showPauses ? 'is-on' : ''}" id="btn-sp-pauses">☕ Måltider</button>
            `
                : ''
            }
            ${
              cfg.allowLayoutSwitch !== false
                ? `
              <div class="seg-group">
                <button type="button" class="seg-btn btn-sp-layout ${layout === 'list' ? 'active' : ''}" data-splayout="list">☰ Program</button>
                <button type="button" class="seg-btn btn-sp-layout ${layout === 'grid' ? 'active' : ''}" data-splayout="grid">▦ Skema</button>
              </div>
            `
                : ''
            }
          </div>
        </div>

        ${
          layout === 'grid'
            ? renderSpecialWeekStudentGridHtml(visibleDays, effectiveBlocks)
            : `
            <div class="sp-days-stack">
              ${visibleDays
                .map((col) => {
                  const isToday = col.isoDate && col.isoDate === todayIso;
                  const dayMods = effectiveBlocks
                    .filter((b) => b.day === col.key)
                    .sort(
                      (a, b) =>
                        timeToMinutes(a.start) - timeToMinutes(b.start) ||
                        timeToMinutes(a.end) - timeToMinutes(b.end)
                    );

                  const isStartDay =
                    d.travelMeta?.startTime &&
                    (d.travelMeta.startDate === col.isoDate ||
                      (!d.travelMeta.startDate && col === dayColumns[0]));
                  const isEndDay =
                    d.travelMeta?.endTime &&
                    (d.travelMeta.endDate === col.isoDate ||
                      (!d.travelMeta.endDate && col === dayColumns[dayColumns.length - 1]));

                  return `
                  <section class="sp-day-card ${isToday ? 'is-today-card' : ''}">
                    <header class="sp-day-head">
                      <div>
                        <strong>${escapeHtml(col.label)}</strong>
                        ${col.isoDate ? `<span class="sp-day-date">${escapeHtml(formatShortDayMonth(col.isoDate))}</span>` : ''}
                        ${isToday ? '<span class="sp-today-tag">I dag</span>' : ''}
                      </div>
                      <div class="sp-day-travel">
                        ${isStartDay ? `<span class="sp-travel-badge">🛫 Start ${escapeHtml(d.travelMeta.startTime)}</span>` : ''}
                        ${isEndDay ? `<span class="sp-travel-badge">🛬 Slut ${escapeHtml(d.travelMeta.endTime)}</span>` : ''}
                      </div>
                    </header>

                    ${
                      dayMods.length === 0
                        ? `<div class="sp-empty-day">Ingen planlagte punkter på denne dag.</div>`
                        : `
                      <div class="sp-mod-list">
                        ${dayMods
                          .map((m) => {
                            const isPause = m.type === 'pause';
                            const dispTitle = `${m.tentative ? '💡 ' : ''}${m._fromSubTrackId && m._origTitle ? m._origTitle : m.title}`;
                            const originTag =
                              m._isInheritedCommon || m._isCommonInCombined
                                ? '<span class="sp-origin-tag is-common">🌐 Fælles</span>'
                                : m._fromSubTrackId
                                  ? `<span class="sp-origin-tag is-track">${escapeHtml(m._fromSubTrackIcon || '')} ${escapeHtml(m._fromSubTrackName)}</span>`
                                  : '';
                            const songList = (m.songs || '')
                              .split(/[;\n]+/)
                              .map((s) => s.trim())
                              .filter(Boolean);

                            return `
                            <article class="sp-mod-row ${isPause ? 'is-pause' : ''}">
                              <span class="sp-mod-bar" style="background:${escapeHtml(m.color || '#2563eb')};"></span>
                              <div class="sp-mod-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</div>
                              <div class="sp-mod-body">
                                <div class="sp-mod-titleline">
                                  <strong>${escapeHtml(dispTitle)}</strong>
                                  ${originTag}
                                  ${m.staffOnly ? '<span class="sp-origin-tag" style="background:#334155;color:#fff;">🔒 Kun lærere</span>' : ''}
                                  ${m.type === 'frivillig' ? '<span class="sp-origin-tag" style="background:#dcfce7;color:#166534;">Frivilligt</span>' : ''}
                                  ${m.note ? `<span class="sp-mod-meta">📍 ${escapeHtml(m.note)}</span>` : ''}
                                  ${(m.teacherLabels || []).length > 0 ? `<span class="sp-mod-meta">👤 ${escapeHtml(m.teacherLabels.join(', '))}</span>` : ''}
                                </div>
                                ${m.content ? `<div class="sp-mod-desc">${escapeHtml(m.content)}</div>` : ''}
                                ${m.teacherNote ? `<div class="sp-teacher-note">🔒 ${escapeHtml(m.teacherNote)}</div>` : ''}
                                ${
                                  songList.length > 0
                                    ? `
                                  <div class="sp-mod-chips">
                                    ${songList.map((sg) => `<span class="sp-song-pill">🎵 ${escapeHtml(sg)}</span>`).join('')}
                                  </div>
                                `
                                    : ''
                                }
                                ${
                                  (m.links || []).length > 0
                                    ? `
                                  <div class="sp-mod-chips">
                                    ${m.links.map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="sp-inline-link">🔗 ${escapeHtml(l.label)} ↗</a>`).join('')}
                                  </div>
                                `
                                    : ''
                                }
                              </div>
                            </article>
                          `;
                          })
                          .join('')}
                      </div>
                    `
                    }
                  </section>
                `;
                })
                .join('')}
            </div>
          `
        }

        ${
          d.scheduleNotesHtml
            ? `
          <section class="sp-note-card">
            <div class="small" style="font-weight:800;margin-bottom:.3rem;">📝 Praktisk info</div>
            <div class="sp-rich-body">${sanitizeRichHtml(d.scheduleNotesHtml)}</div>
          </section>
        `
            : ''
        }

        <footer class="sp-foot">
          Delingsvisning for elever · Opdateret ${new Date(shareDoc.updatedAt).toLocaleDateString('da-DK')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}
        </footer>
      </div>
    `;

    root.querySelectorAll('[data-sp-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedTrack = /** @type {HTMLElement} */ (btn).dataset.spTrack || '__common__';
        saveStudentPref(trackPrefKey, selectedTrack);
        render();
      });
    });

    root.querySelectorAll('[data-sp-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeDayKey = /** @type {HTMLElement} */ (btn).dataset.spDay || 'all';
        render();
      });
    });

    root.querySelectorAll('.btn-sp-layout').forEach((btn) => {
      btn.addEventListener('click', () => {
        layout = /** @type {HTMLElement} */ (btn).dataset.splayout === 'grid' ? 'grid' : 'list';
        saveStudentPref(`vih_student_layout_${shareDoc.shareId}`, layout);
        render();
      });
    });

    root.querySelector('#btn-sp-pauses')?.addEventListener('click', () => {
      showPauses = !showPauses;
      render();
    });
  };

  render();
}

function renderCoursePlanPortal(root, shareDoc) {
  const cfg = shareDoc.config || {};
  const d = shareDoc.data || {};
  const allLessons = Array.isArray(d.lessons) ? d.lessons : [];
  const specialBanners = Array.isArray(d.specialBanners) ? d.specialBanners : [];
  const todayIso = getLocalTodayIso();

  const hasUpcoming = allLessons.some((l) => !l.isCancelled && (!l.date || l.date >= todayIso));
  let filterMode = cfg.defaultFilter === 'all' || !hasUpcoming ? 'all' : 'upcoming';
  let searchQuery = '';

  const render = () => {
    const q = searchQuery.trim().toLowerCase();
    const nextLesson = allLessons.find((l) => !l.isCancelled && l.date && l.date >= todayIso) || null;

    const timeline = [];
    for (const les of allLessons) {
      if (filterMode === 'upcoming' && les.date && les.date < todayIso) continue;
      if (q) {
        const hay =
          `${les.date} ${les.title} ${les.content} ${les.songs || ''} ${(les.agendaTitles || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      timeline.push({
        kind: 'lesson',
        sortKey: `${String(les.week || 99).padStart(2, '0')}-${les.date || '9999'}-${les.time || ''}`,
        les
      });
    }

    if (!q) {
      const todayWk = nextLesson?.week || 0;
      for (const sb of specialBanners) {
        if (filterMode === 'upcoming' && todayWk && sb.week < todayWk) continue;
        timeline.push({
          kind: 'banner',
          sortKey: `${String(sb.week).padStart(2, '0')}-0000`,
          sb
        });
      }
    }
    timeline.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    root.innerHTML = `
      <div class="sp-shell">
        <header class="sp-hero">
          <div class="sp-hero-top">
            <span class="sp-brand-pill">${escapeHtml(shareDoc.shortCode || 'VIH')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}</span>
            <span class="sp-sem-lbl">${escapeHtml(shareDoc.semesterTitle || '')}</span>
          </div>
          <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;margin-top:.2rem;">
            <span class="sp-grp-pill"><i class="dot" style="background:${escapeHtml(d.groupColor || '#2563eb')};"></i>${escapeHtml(d.groupLabel || '')}</span>
            ${d.periodLabel ? `<span class="sp-grp-pill">${escapeHtml(d.periodLabel)}</span>` : ''}
            ${d.language ? `<span class="sp-grp-pill">${escapeHtml(d.language)}</span>` : ''}
          </div>
          <h1 class="sp-title" style="margin-top:.35rem;">${escapeHtml(shareDoc.title)}</h1>
          ${(d.teacherLabels || []).length > 0 ? `<div class="sp-teachers">👤 ${escapeHtml(d.teacherLabels.join(' · '))}</div>` : ''}

          ${
            cfg.studentMessage
              ? `
            <div class="sp-message-box">
              <strong>📌 Info til holdet:</strong> ${escapeHtml(cfg.studentMessage)}
            </div>
          `
              : ''
          }

          ${
            d.purposeHtml || d.descriptionHtml
              ? `
            <details class="sp-about-details">
              <summary>📄 Om faget &amp; formål</summary>
              <div class="sp-rich-body">
                ${d.purposeHtml ? sanitizeRichHtml(d.purposeHtml) : ''}
                ${d.descriptionHtml ? sanitizeRichHtml(d.descriptionHtml) : ''}
              </div>
            </details>
          `
              : ''
          }
        </header>

        <div class="sp-controls-bar">
          <div class="seg-group">
            <button type="button" class="seg-btn btn-sp-cfilter ${filterMode === 'upcoming' ? 'active' : ''}" data-cf="upcoming">Kommende</button>
            <button type="button" class="seg-btn btn-sp-cfilter ${filterMode === 'all' ? 'active' : ''}" data-cf="all">Alle gange (${allLessons.filter((l) => !l.isCancelled).length})</button>
          </div>
          <input type="search" id="inp-sp-csearch" class="sp-search-inp" value="${escapeHtml(searchQuery)}" placeholder="Søg emne, dato, sang..." />
        </div>

        ${
          timeline.length === 0
            ? `
          <div class="card empty-box">Ingen undervisningsgange matcher visningen lige nu.</div>
        `
            : `
          <div class="sp-lessons-stack">
            ${timeline
              .map((item) => {
                if (item.kind === 'banner') {
                  const isRejse = item.sb.kind === 'rejseuge';
                  return `
                  <div class="sp-sw-banner">
                    <span class="sp-sw-wk">Uge ${item.sb.week}</span>
                    <strong>${isRejse ? '✈️' : '🎭'} ${escapeHtml(item.sb.title)}</strong>
                  </div>
                `;
                }

                const les = item.les;
                const isNext = Boolean(nextLesson && nextLesson.id === les.id);
                const isToday = Boolean(les.date && les.date === todayIso);
                const songList = (les.songs || '')
                  .split(/[;\n]+/)
                  .map((s) => s.trim())
                  .filter(Boolean);

                return `
                <article class="sp-les-card ${les.isCancelled ? 'is-cancelled' : ''} ${isNext ? 'is-next' : ''}">
                  <div class="sp-les-top">
                    <div class="sp-les-dt">
                      ${les.num ? `<span class="sp-les-num">#${les.num}</span>` : ''}
                      <strong>${escapeHtml(les.date ? formatDanishDate(les.date) : 'Dato følger')}</strong>
                      ${les.time ? `<span class="sp-les-time">${escapeHtml(les.time)}</span>` : ''}
                      ${les.week ? `<span class="sp-les-wk">U${les.week}</span>` : ''}
                    </div>
                    <div class="sp-les-badges">
                      ${isToday && !les.isCancelled ? '<span class="sp-today-tag">📍 I dag</span>' : isNext ? '<span class="sp-next-tag">Næste gang</span>' : ''}
                      ${(les.teacherLabels || []).length > 0 ? `<span class="sp-les-init">${escapeHtml(les.teacherLabels.join('+'))}</span>` : ''}
                    </div>
                  </div>

                  ${
                    les.isCancelled
                      ? `
                    <div class="sp-les-canc">🚫 ${escapeHtml(les.cancelReason || 'Undervisningsfri / Aflyst')}</div>
                  `
                      : `
                    <div class="sp-les-title">${escapeHtml(les.title || 'Emne opdateres')}</div>
                    ${
                      (les.agendaTitles || []).length > 0
                        ? `
                      <ul class="sp-agenda-list">
                        ${les.agendaTitles.map((ag) => `<li>${escapeHtml(ag)}</li>`).join('')}
                      </ul>
                    `
                        : ''
                    }
                    ${les.content ? `<div class="sp-les-desc">${escapeHtml(les.content)}</div>` : ''}
                    ${
                      songList.length > 0
                        ? `
                      <div class="sp-mod-chips">
                        ${songList.map((sg) => `<span class="sp-song-pill">🎵 ${escapeHtml(sg)}</span>`).join('')}
                      </div>
                    `
                        : ''
                    }
                    ${
                      (les.links || []).length > 0
                        ? `
                      <div class="sp-mod-chips">
                        ${les.links.map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="sp-inline-link">🔗 ${escapeHtml(l.label)} ↗</a>`).join('')}
                      </div>
                    `
                        : ''
                    }
                  `
                  }
                </article>
              `;
              })
              .join('')}
          </div>
        `
        }

        <footer class="sp-foot">
          Lektionsplan for elever · Opdateret ${new Date(shareDoc.updatedAt).toLocaleDateString('da-DK')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}
        </footer>
      </div>
    `;

    root.querySelectorAll('.btn-sp-cfilter').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterMode = /** @type {HTMLElement} */ (btn).dataset.cf === 'all' ? 'all' : 'upcoming';
        render();
      });
    });

    const sInp = /** @type {HTMLInputElement | null} */ (root.querySelector('#inp-sp-csearch'));
    sInp?.addEventListener('input', () => {
      const pos = sInp.selectionStart ?? sInp.value.length;
      searchQuery = sInp.value;
      render();
      const fresh = /** @type {HTMLInputElement | null} */ (root.querySelector('#inp-sp-csearch'));
      if (fresh) {
        fresh.focus();
        fresh.setSelectionRange(pos, pos);
      }
    });
  };

  render();
}

function renderShortCourseLessonsPortal(root, shareDoc) {
  const cfg = shareDoc.config || {};
  const d = shareDoc.data || {};
  const modules = Array.isArray(d.modules) ? d.modules : [];

  root.innerHTML = `
    <div class="sp-shell">
      <header class="sp-hero">
        <div class="sp-hero-top">
          <span class="sp-brand-pill">${escapeHtml(shareDoc.shortCode || 'VIH')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}</span>
          <span class="sp-sem-lbl">${escapeHtml(shareDoc.semesterTitle || '')}</span>
        </div>
        <h1 class="sp-title">${escapeHtml(shareDoc.icon || '☀️')} ${escapeHtml(shareDoc.title)}</h1>
        ${shareDoc.subtitle ? `<div class="sp-subtitle">🕒 ${escapeHtml(shareDoc.subtitle)}</div>` : ''}
        ${(d.leaderLabels || []).length > 0 ? `<div class="sp-teachers">👤 ${escapeHtml(d.leaderLabels.join(' · '))}</div>` : ''}
        ${cfg.studentMessage ? `<div class="sp-message-box"><strong>📌 Info:</strong> ${escapeHtml(cfg.studentMessage)}</div>` : ''}
        ${
          (d.weekLinks || []).length > 0
            ? `
          <div class="sp-links-strip">
            ${d.weekLinks.map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="sp-doc-chip">🔗 ${escapeHtml(l.label)} ↗</a>`).join('')}
          </div>
        `
            : ''
        }
        ${d.overviewHtml ? `<div class="sp-rich-body" style="margin-top:.6rem;">${sanitizeRichHtml(d.overviewHtml)}</div>` : ''}
      </header>

      <div class="sp-lessons-stack">
        ${
          modules.length === 0
            ? '<div class="card empty-box">Ingen moduler publiceret endnu.</div>'
            : modules
                .map(
                  (m) => `
          <article class="sp-les-card">
            <div class="sp-les-top">
              <div class="sp-les-dt">
                <span class="sp-les-num">#${m.num}</span>
                <strong>${escapeHtml(m.dayLabel)}${m.date ? ` (${escapeHtml(formatShortDayMonth(m.date))})` : ''}</strong>
                <span class="sp-les-time">${escapeHtml(m.time)}</span>
                ${m.trackLabel ? `<span class="sp-origin-tag is-common">${escapeHtml(m.trackLabel)}</span>` : ''}
              </div>
              ${(m.teacherLabels || []).length > 0 ? `<span class="sp-les-init">${escapeHtml(m.teacherLabels.join(' · '))}</span>` : ''}
            </div>
            <div class="sp-les-title">${escapeHtml(m.title)}</div>
            ${m.note ? `<div class="sp-mod-meta">📍 ${escapeHtml(m.note)}</div>` : ''}
            ${m.content ? `<div class="sp-les-desc">${escapeHtml(m.content)}</div>` : ''}
            ${
              (m.links || []).length > 0
                ? `
              <div class="sp-mod-chips">
                ${m.links.map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="sp-inline-link">🔗 ${escapeHtml(l.label)} ↗</a>`).join('')}
              </div>
            `
                : ''
            }
          </article>
        `
                )
                .join('')
        }
      </div>

      <footer class="sp-foot">
        Modul- &amp; lektionsoversigt · Opdateret ${new Date(shareDoc.updatedAt).toLocaleDateString('da-DK')} · ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')}
      </footer>
    </div>
  `;
}

function renderShortCourseMinistryPortal(root, shareDoc) {
  const cfg = shareDoc.config || {};
  const d = shareDoc.data || {};
  const checklist = Array.isArray(d.ministryChecklist) ? d.ministryChecklist : [];
  const krydsList = Array.isArray(d.trackKrydsReports) ? d.trackKrydsReports : [];
  const docs = Array.isArray(d.effectiveDocs) ? d.effectiveDocs : [];
  const modules = Array.isArray(d.modules) ? d.modules : [];

  root.innerHTML = `
    <div class="sp-shell" style="max-width:920px;margin:0 auto;">
      <header class="sp-hero">
        <div class="sp-hero-top">
          <span class="sp-brand-pill">🏛️ OFFICIEL INDHOLDSPLAN — KORT HØJSKOLEKURSUS</span>
          <button type="button" class="btn btn-sm btn-outline no-print" onclick="window.print()">🖨 Udskriv / Gem PDF</button>
        </div>
        <h1 class="sp-title">${escapeHtml(shareDoc.icon || '☀️')} ${escapeHtml(shareDoc.title)}</h1>
        <div class="sp-subtitle">${escapeHtml(shareDoc.schoolName)} · ${escapeHtml(shareDoc.semesterTitle)} · ${escapeHtml(shareDoc.subtitle || '')}</div>
        <div class="sp-teachers" style="margin-top:.35rem;">
          <strong>Omfang:</strong> ${d.courseDays} kursusdøgn (${String(d.subsidyWeeks).replace('.', ',')} tilskudsuge · krav: min. ${d.reqHours} UV-timer / ${d.reqDays} hele dage)
          ${d.approvedDate ? ` · <strong>Godkendt:</strong> ${escapeHtml(formatDanishDate(d.approvedDate))} af ${escapeHtml(d.approvedBy)}` : ''}
          ${(d.leaderLabels || []).length > 0 ? ` · <strong>Kursusledelse:</strong> ${escapeHtml(d.leaderLabels.join(', '))} (${d.fastTeacherPct}% fastansatte)` : ''}
        </div>
      </header>

      ${
        checklist.length > 0
          ? `
        <section class="card" style="padding:.95rem 1.05rem;">
          <h2 style="margin:0 0 .5rem;font-size:1.05rem;">⚖️ Ministerie-tjekliste for kort højskolekursus (${checklist.filter((c) => c.ok).length}/${checklist.length} opfyldt)</h2>
          <div class="table-wrap">
            <table style="font-size:.82rem;">
              <thead><tr><th style="width:48px;">Status</th><th>Lovkrav</th><th>Hjemmel</th><th>Dokumentation på kurset</th></tr></thead>
              <tbody>
                ${checklist
                  .map(
                    (item) => `
                  <tr>
                    <td><span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ OK' : '⚠'}</span></td>
                    <td><strong>${escapeHtml(item.title)}</strong></td>
                    <td class="small muted">${escapeHtml(item.lawRef)}</td>
                    <td>${escapeHtml(item.evidence)}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
          : ''
      }

      ${
        d.overviewHtml
          ? `
        <section class="card" style="padding:.95rem 1.05rem;">
          <h2 style="margin:0 0 .45rem;font-size:1.05rem;">📋 Overordnet beskrivelse af kursets indhold &amp; sigte</h2>
          <div class="sp-rich-body">${sanitizeRichHtml(d.overviewHtml)}</div>
        </section>
      `
          : ''
      }

      ${
        cfg.includeKrydsskema !== false && krydsList.length > 0
          ? krydsList
              .map(
                (kr) => `
        <section class="card" style="padding:.95rem 1.05rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.5rem;">
            <h2 style="margin:0;font-size:1.02rem;">✕ Krydsskema &amp; Timeregnskab — ${escapeHtml(kr.trackName)}</h2>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <span class="badge badge-ok"><strong>${kr.uvHours}</strong> UV-timer</span>
              <span class="badge badge-neutral"><strong>${kr.samvaerHours}</strong> t. pæd. samvær</span>
              <span class="badge badge-ok"><strong>${kr.ubakPct}%</strong> UBAK (${kr.ubakHours} t.)</span>
              <span class="badge badge-info"><strong>${kr.effectiveTeachingDays}</strong> hele dage</span>
            </div>
          </div>
          <div class="table-wrap">
            <table style="font-size:.81rem;">
              <thead>
                <tr>
                  <th>Kursusdag</th>
                  <th style="text-align:center;">Formiddag (&lt;12)<br/><small>Krav ≥ 90 min</small></th>
                  <th style="text-align:center;">Eftermiddag (12–18)<br/><small>Krav ≥ 90 min</small></th>
                  <th style="text-align:center;">Aften (18–24)<br/><small>Krav ≥ 90 min</small></th>
                  <th style="text-align:center;">UV-timer</th>
                  <th style="text-align:center;">Dags-værdi</th>
                </tr>
              </thead>
              <tbody>
                ${kr.dayRows
                  .map(
                    (dr) => `
                  <tr>
                    <td><strong>${escapeHtml(dr.label)}</strong> ${dr.isoDate ? `<span class="muted">(${escapeHtml(formatShortDayMonth(dr.isoDate))})</span>` : ''}</td>
                    <td style="text-align:center;">${dr.morningCross ? `<strong>✕</strong> <span class="small muted">(${dr.morningMin}m)</span>` : dr.morningMin > 0 ? `<span class="small muted">(${dr.morningMin}m)</span>` : '—'}</td>
                    <td style="text-align:center;">${dr.afternoonCross ? `<strong>✕</strong> <span class="small muted">(${dr.afternoonMin}m)</span>` : dr.afternoonMin > 0 ? `<span class="small muted">(${dr.afternoonMin}m)</span>` : '—'}</td>
                    <td style="text-align:center;">${dr.eveningCross ? `<strong>✕</strong> <span class="small muted">(${dr.eveningMin}m)</span>` : dr.eveningMin > 0 ? `<span class="small muted">(${dr.eveningMin}m)</span>` : '—'}</td>
                    <td style="text-align:center;">${dr.uvHours} t.</td>
                    <td style="text-align:center;"><strong>${String(dr.dayCredit).replace('.', ',')} dag</strong></td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
              )
              .join('')
          : ''
      }

      <section class="card" style="padding:.95rem 1.05rem;">
        <h2 style="margin:0 0 .5rem;font-size:1.05rem;">📖 Beskrivelse &amp; UBAK-vurdering af skemaets moduler (${modules.length})</h2>
        <div class="table-wrap">
          <table style="font-size:.81rem;">
            <thead><tr><th style="width:130px;">Dag &amp; Tid</th><th style="width:190px;">Modul &amp; Spor</th><th>Indholdsbeskrivelse</th><th style="width:95px;">Kategori / UBAK</th></tr></thead>
            <tbody>
              ${modules
                .map(
                  (m) => `
                <tr>
                  <td><strong>${escapeHtml(m.dayLabel)}</strong><br/><span class="small muted">${escapeHtml(m.time)}</span></td>
                  <td><strong>${escapeHtml(m.title)}</strong><br/><span class="small muted">${escapeHtml(m.scopeLabel)}${m.teacherLabels?.length ? ` · ${escapeHtml(m.teacherLabels.join(', '))}` : ''}</span></td>
                  <td>${escapeHtml(m.content || '—')}</td>
                  <td>${m.type === 'undervisning' ? `<strong>UV · ${m.ubakPct}% UBAK</strong>` : escapeHtml(formatScheduleBlockTypeLabel(m.type))}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${
        docs.length > 0
          ? `
        <section class="card" style="padding:.95rem 1.05rem;">
          <h2 style="margin:0 0 .55rem;font-size:1.05rem;">🏛️ Generelle rammer for højskolens korte kurser</h2>
          ${docs
            .map(
              (sec) => `
            <div style="margin-bottom:.75rem;padding-bottom:.65rem;border-bottom:1px solid var(--color-border-subtle);">
              <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                <strong>${escapeHtml(sec.title)}</strong>
                <span class="small muted">(${escapeHtml(sec.lawRef)})</span>
                ${sec.isOverridden ? '<span class="badge badge-info">Tilpasset dette kursus</span>' : ''}
              </div>
              <div class="sp-rich-body">${sanitizeRichHtml(sec.html)}</div>
            </div>
          `
            )
            .join('')}
        </section>
      `
          : ''
      }

      <footer class="sp-foot">
        Officiel Indholdsplan · ${escapeHtml(shareDoc.schoolName)} · Udskrevet/opdateret ${new Date(shareDoc.updatedAt).toLocaleDateString('da-DK')}
      </footer>
    </div>
  `;
}

function renderShortCourseTeacherWeekPortal(root, shareDoc) {
  const cfg = shareDoc.config || {};
  const d = shareDoc.data || {};
  const dayColumns = Array.isArray(d.dayColumns) ? d.dayColumns : [];
  const todayIso = getLocalTodayIso();
  const todayCol = dayColumns.find((c) => c.isoDate && c.isoDate === todayIso) || null;

  let layout = loadStudentPref(`vih_teacher_layout_${shareDoc.shareId}`, 'list');
  let activeDayKey = 'all';
  let showMeals = Boolean(cfg.showMeals);

  const render = () => {
    const baseBlocks = Array.isArray(d.blocks) ? d.blocks : [];
    const mealBlocks = Array.isArray(d.mealBlocks) ? d.mealBlocks : [];
    const combined = showMeals
      ? [...baseBlocks, ...mealBlocks].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start))
      : baseBlocks;
    const gridReady = combined.map((b) => ({ ...b, title: b.gridTitle || b.title }));
    const visibleDays =
      activeDayKey === 'all' ? dayColumns : dayColumns.filter((c) => c.key === activeDayKey);

    root.innerHTML = `
      <div class="sp-shell">
        <header class="sp-hero">
          <div class="sp-hero-top">
            <span class="sp-brand-pill">${escapeHtml(shareDoc.shortCode || 'VIH')} · PERSONLIGT UNDERVISERSKEMA</span>
            <button type="button" class="sp-print-btn" id="sp-tw-print">🖨 Print</button>
          </div>
          <h1 class="sp-title">👤 ${escapeHtml(d.teacherLabel || shareDoc.title)}</h1>
          <div class="sp-sub">Uge ${escapeHtml(String(d.weekNum || ''))} · ${escapeHtml(formatDanishDate(d.minStart || ''))} – ${escapeHtml(formatDanishDate(d.maxEnd || ''))} · <strong>${escapeHtml(String(d.totalActiveHours ?? 0))} timer</strong> (${baseBlocks.length} moduler)</div>
          ${cfg.message ? `<div class="sp-message-box">💬 ${escapeHtml(cfg.message)}</div>` : ''}
        </header>

        <div class="sp-controls-bar">
          <div class="sp-day-pills">
            <button type="button" class="sp-day-pill ${activeDayKey === 'all' ? 'active' : ''}" data-twday="all">Alle dage</button>
            ${todayCol ? `<button type="button" class="sp-day-pill ${activeDayKey === todayCol.key ? 'active' : ''}" data-twday="${escapeHtml(todayCol.key)}">📍 I dag</button>` : ''}
            ${dayColumns.map((c) => `<button type="button" class="sp-day-pill ${activeDayKey === c.key ? 'active' : ''}" data-twday="${escapeHtml(c.key)}">${escapeHtml(c.label.slice(0, 3))}${c.isoDate ? ` ${escapeHtml(formatShortDayMonth(c.isoDate))}` : ''}</button>`).join('')}
          </div>
          <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
            ${mealBlocks.length > 0 ? `<button type="button" class="sp-day-pill ${showMeals ? 'active' : ''}" id="sp-tw-meals">☕ Måltider</button>` : ''}
            <div class="sp-layout-switch">
              <button type="button" class="sp-lay-btn ${layout === 'list' ? 'active' : ''}" data-twlay="list">☰ Liste</button>
              <button type="button" class="sp-lay-btn ${layout === 'grid' ? 'active' : ''}" data-twlay="grid">▦ Skema</button>
            </div>
          </div>
        </div>

        ${
          combined.length === 0
            ? `<div class="card empty-box" style="padding:1.6rem;text-align:center;">Ingen skemalagte moduler i denne uge endnu.</div>`
            : layout === 'grid'
              ? `<div class="card" style="padding:.6rem;overflow:hidden;">${renderSpecialWeekStudentGridHtml(visibleDays, gridReady)}</div>`
              : visibleDays
                  .map((col) => {
                    const dayMods = combined.filter((m) => m.day === col.key);
                    if (dayMods.length === 0) return '';
                    const isToday = col.isoDate && col.isoDate === todayIso;
                    return `
                    <section class="sp-day-card ${isToday ? 'is-today' : ''}">
                      <div class="sp-day-head">
                        <strong>${escapeHtml(col.label)}${col.isoDate ? ` · ${escapeHtml(formatDanishDate(col.isoDate))}` : ''}</strong>
                        ${isToday ? '<span class="badge badge-info">I dag</span>' : ''}
                      </div>
                      <div class="sp-mod-list">
                        ${dayMods
                          .map((m) => {
                            const isPause = m.type === 'pause';
                            const songList = String(m.songs || '')
                              .split(/[;\n]+/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            return `
                            <article class="sp-mod-row ${isPause ? 'is-pause' : ''}">
                              <span class="sp-mod-bar" style="background:${escapeHtml(m.hasConflict ? '#ef4444' : m.color || '#2563eb')};"></span>
                              <div class="sp-mod-time">${escapeHtml(m.start)}–${escapeHtml(m.end)}</div>
                              <div class="sp-mod-body">
                                <div class="sp-mod-titleline">
                                  ${m.contextLabel ? `<span class="sp-origin-tag is-track">${escapeHtml(m.contextLabel)}</span>` : ''}
                                  <strong>${escapeHtml(m.title)}</strong>
                                  ${m.hasConflict ? '<span class="badge badge-bad">⚠️ Overlap</span>' : ''}
                                  ${m.note ? `<span class="sp-mod-meta">📍 ${escapeHtml(m.note)}</span>` : ''}
                                </div>
                                ${m.content ? `<div class="sp-mod-desc">${escapeHtml(m.content)}</div>` : ''}
                                ${songList.length > 0 ? `<div class="sp-mod-chips">${songList.map((sg) => `<span class="sp-song-pill">🎵 ${escapeHtml(sg)}</span>`).join('')}</div>` : ''}
                                ${(m.links || []).length > 0 ? `<div class="sp-mod-chips">${m.links.map((l) => `<a class="sp-link-pill" href="${escapeHtml(l.url)}" target="_blank" rel="noopener">🔗 ${escapeHtml(l.label)}</a>`).join('')}</div>` : ''}
                              </div>
                            </article>
                          `;
                          })
                          .join('')}
                      </div>
                    </section>
                  `;
                  })
                  .join('')
        }
      </div>
    `;

    root.querySelector('#sp-tw-print')?.addEventListener('click', () => window.print());
    root.querySelector('#sp-tw-meals')?.addEventListener('click', () => {
      showMeals = !showMeals;
      render();
    });
    root.querySelectorAll('[data-twday]').forEach((el) => {
      el.addEventListener('click', () => {
        activeDayKey = /** @type {HTMLElement} */ (el).dataset.twday || 'all';
        render();
      });
    });
    root.querySelectorAll('[data-twlay]').forEach((el) => {
      el.addEventListener('click', () => {
        layout = /** @type {HTMLElement} */ (el).dataset.twlay || 'list';
        saveStudentPref(`vih_teacher_layout_${shareDoc.shareId}`, layout);
        render();
      });
    });
  };

  render();
}

function renderFagcafePortal(root, shareDoc) {
  const items = Array.isArray(shareDoc?.data?.items) ? shareDoc.data.items : [];
  const periods = Array.isArray(shareDoc?.data?.periods) ? shareDoc.data.periods : [];
  const hasAnyEnglish = items.some(
    (it) => it.langMode === 'en' || it.langMode === 'bilingual' || Boolean(it.pitchEnHtml)
  );
  let lang = loadStudentPref(`vih_fagcafe_lang_${shareDoc.shareId}`, 'da');
  if (!hasAnyEnglish) lang = 'da';
  let activeGroup = 'all';
  let activePeriod = 'all';

  const distinctGroups = [];
  const seenG = new Set();
  for (const it of items) {
    if (it.group && !seenG.has(it.group)) {
      seenG.add(it.group);
      distinctGroups.push({ key: it.group, label: it.groupLabel, color: it.groupColor });
    }
  }

  const logoHtml = shareDoc?.data?.logoSvg
    ? `<div class="fc-portal-logo">${shareDoc.data.logoSvg}</div>`
    : shareDoc?.data?.logoImageUrl
      ? `<div class="fc-portal-logo"><img src="${escapeHtml(shareDoc.data.logoImageUrl)}" alt="" /></div>`
      : '';

  const render = () => {
    const shown = items.filter((it) => {
      if (activeGroup !== 'all' && it.group !== activeGroup) return false;
      if (activePeriod !== 'all' && it.periodId !== activePeriod) return false;
      return true;
    });

    const defaultPeriodHeadline =
      periods.length > 0
        ? periods.map((p) => `${p.name} (Uge ${p.startWeek}–${p.endWeek})`).join(' · ')
        : shareDoc.title;
    const headline =
      activePeriod !== 'all'
        ? (() => {
            const p = periods.find((x) => x.id === activePeriod);
            return p ? `${p.name} (Uge ${p.startWeek}–${p.endWeek})` : defaultPeriodHeadline;
          })()
        : defaultPeriodHeadline;

    root.innerHTML = `
      <div class="fc-portal-shell">
        <header class="card fc-portal-header">
          <div class="fc-portal-head-top">
            <div style="display:flex;align-items:center;gap:.85rem;min-width:0;">
              ${logoHtml}
              <div style="min-width:0;">
                <div class="small muted" style="font-weight:800;letter-spacing:.06em;text-transform:uppercase;">
                  ${escapeHtml(shareDoc.schoolName || 'Vejle Idrætshøjskole')} · ${escapeHtml(shareDoc.semesterTitle || 'FAGCAFE')} · <strong>${shown.length}</strong> ${lang === 'en' ? 'subjects' : 'fag'}
                </div>
                <h1 class="fc-portal-h1">${escapeHtml(headline)}</h1>
              </div>
            </div>
            ${
              hasAnyEnglish
                ? `
              <div style="display:flex;gap:.35rem;flex-shrink:0;">
                <button type="button" class="btn btn-sm ${lang === 'da' ? 'btn-primary' : 'btn-outline'} sp-fc-lang" data-l="da">🇩🇰 Dansk</button>
                <button type="button" class="btn btn-sm ${lang === 'en' ? 'btn-primary' : 'btn-outline'} sp-fc-lang" data-l="en">🇬🇧 English</button>
              </div>
            `
                : ''
            }
          </div>

          ${
            distinctGroups.length > 1 || periods.length > 1
              ? `
            <div class="fc-portal-filters">
              ${
                periods.length > 1
                  ? `
                <button type="button" class="chip chip-btn sp-fc-per ${activePeriod === 'all' ? 'is-active-preset' : ''}" data-p="all">${lang === 'en' ? 'All periods' : 'Alle perioder'}</button>
                ${periods.map((p) => `<button type="button" class="chip chip-btn sp-fc-per ${activePeriod === p.id ? 'is-active-preset' : ''}" data-p="${escapeHtml(p.id)}">${escapeHtml(p.name)} (U${p.startWeek}–U${p.endWeek})</button>`).join('')}
              `
                  : ''
              }
              ${
                distinctGroups.length > 1
                  ? `
                <button type="button" class="chip chip-btn sp-fc-grp ${activeGroup === 'all' ? 'is-active-preset' : ''}" data-g="all">${lang === 'en' ? 'All groups' : 'Alle faggrupper'}</button>
                ${distinctGroups.map((g) => `<button type="button" class="chip chip-btn sp-fc-grp ${activeGroup === g.key ? 'is-active-preset' : ''}" data-g="${escapeHtml(g.key)}">${escapeHtml(g.label)}</button>`).join('')}
              `
                  : ''
              }
            </div>
          `
              : ''
          }
        </header>

        <div class="fc-student-grid">
          ${shown
            .map((it) => {
              const rawDa = it.pitchDaHtml || it.pitchDa || '';
              const rawEn = it.pitchEnHtml || it.pitchEn || '';
              const hasEn = Boolean(rawEn);
              const isDanishOnly = (it.langMode || 'da') === 'da' && !hasEn;
              const isEnglishOnly = it.langMode === 'en';
              const useEn = lang === 'en' ? hasEn || isEnglishOnly : isEnglishOnly && !rawDa;
              const bodyHtml = useEn ? rawEn : rawDa;
              const hero = Array.isArray(it.images) && it.images.length > 0 ? it.images[0] : null;
              const langPill = isEnglishOnly
                ? '<span class="badge badge-info">🇬🇧 English</span>'
                : isDanishOnly
                  ? lang === 'en'
                    ? '<span class="badge badge-warn">🇩🇰 Taught in Danish</span>'
                    : '<span class="badge badge-neutral">🇩🇰 Dansk</span>'
                  : '<span class="badge badge-neutral">🇩🇰 / 🇬🇧</span>';
              return `
                <article class="fc-student-card" style="border-top:3px solid ${escapeHtml(it.groupColor)};">
                  ${
                    hero
                      ? `<div class="fc-sc-hero"><img ${hero.url ? `src="${escapeHtml(hero.url)}"` : ''} ${hero.localBlobId ? `data-sp-local-blob="${escapeHtml(hero.localBlobId)}"` : ''} alt="${escapeHtml(it.title)}" style="object-position:center ${escapeHtml(hero.focus || 'center')};" />${langPill ? `<div class="fc-sc-lang-overlay">${langPill}</div>` : ''}</div>`
                      : `<div class="fc-sc-hero fc-sc-hero-empty" style="background:${escapeHtml(it.groupColor)}16;color:${escapeHtml(it.groupColor)};">${escapeHtml(it.groupLabel)}${langPill ? `<div class="fc-sc-lang-overlay">${langPill}</div>` : ''}</div>`
                  }
                  <div class="fc-sc-body">
                    <div class="fc-sc-meta-row">
                      <span class="fc-grp-tag" style="color:${escapeHtml(it.groupColor)};">${escapeHtml(it.groupLabel)} · ${escapeHtml(it.periodId)}</span>
                      <div class="fc-init-pills">
                          ${(it.initials || []).map((ini) => `<span class="fc-init-pill">${escapeHtml(ini)}</span>`).join('')}
                        </div>
                    </div>
                    <h3>${escapeHtml(useEn && it.titleEn ? it.titleEn : it.title)}</h3>
                    <div class="small fc-sc-prose">${sanitizeRichHtml(bodyHtml || '') || `<em class="muted">${lang === 'en' ? 'Description coming soon.' : 'Beskrivelse kommer snart.'}</em>`}</div>
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    // Hydrér eventuelle lokale IndexedDB-billeder når elevlinket testes lokalt på samme maskine
    const localImgs = root.querySelectorAll('img[data-sp-local-blob]');
    if (localImgs.length > 0) {
      import('../data/cafe-media-service.js')
        .then(({ resolveCafeImageDisplayUrl }) => {
          localImgs.forEach((el) => {
            const blobId = /** @type {HTMLElement} */ (el).dataset.spLocalBlob || '';
            if (!blobId) return;
            resolveCafeImageDisplayUrl({ id: blobId, url: '', localBlobId: blobId, focus: 'center' }).then(
              (u) => {
                if (u && document.body.contains(el)) /** @type {HTMLImageElement} */ (el).src = u;
              }
            );
          });
        })
        .catch(() => {});
    }

    root.querySelectorAll('.sp-fc-lang').forEach((b) => {
      b.addEventListener('click', () => {
        lang = /** @type {HTMLElement} */ (b).dataset.l === 'en' ? 'en' : 'da';
        saveStudentPref(`vih_fagcafe_lang_${shareDoc.shareId}`, lang);
        render();
      });
    });
    root.querySelectorAll('.sp-fc-grp').forEach((b) => {
      b.addEventListener('click', () => {
        activeGroup = /** @type {HTMLElement} */ (b).dataset.g || 'all';
        render();
      });
    });
    root.querySelectorAll('.sp-fc-per').forEach((b) => {
      b.addEventListener('click', () => {
        activePeriod = /** @type {HTMLElement} */ (b).dataset.p || 'all';
        render();
      });
    });
  };

  render();
}

export function unmountStudentPortalRoute() {
  if (activeShareUnsub) {
    try {
      activeShareUnsub();
    } catch {}
    activeShareUnsub = null;
  }
  document.body.classList.remove('is-student-portal-mode');
  document.documentElement?.classList?.remove('is-student-portal-boot');
}

/**
 * Monterer den isolerede, login-fri elev-rute `#/elev/<shareId>`.
 */
export async function mountStudentPortalRoute(root, store, shareId) {
  unmountStudentPortalRoute();
  document.body.classList.add('is-student-portal-mode');
  if (!root) return;

  root.innerHTML = `
    <div class="sp-shell">
      <div class="card" style="text-align:center;padding:2.2rem 1.2rem;margin-top:1.5rem;">
        <div style="font-weight:700;font-size:1rem;">🔄 Henter programmet...</div>
      </div>
    </div>
  `;

  activeShareUnsub = await store.subscribeToPublicShareDoc(shareId, (docData, status) => {
    if (status === 'ready' && docData) {
      document.title = `${docData.title} — ${docData.shortCode || 'VIH'}`;
      if (docData.kind === 'fagcafe') {
        renderFagcafePortal(root, docData);
      } else if (docData.kind === 'special_week') {
        renderSpecialWeekPortal(root, docData);
      } else if (docData.kind === 'short_course') {
        if (docData.subKind === 'ministry') renderShortCourseMinistryPortal(root, docData);
        else if (docData.subKind === 'teacher_week') renderShortCourseTeacherWeekPortal(root, docData);
        else renderShortCourseLessonsPortal(root, docData);
      } else {
        renderCoursePlanPortal(root, docData);
      }
      return;
    }

    if (status === 'not_found' || status === 'error') {
      root.innerHTML = `
        <div class="sp-shell">
          <div class="card" style="text-align:center;padding:2.4rem 1.4rem;margin-top:2rem;">
            <div style="font-size:2rem;margin-bottom:.4rem;">🔒</div>
            <h1 style="font-size:1.25rem;margin:0 0 .4rem;">Linket er ikke aktivt længere</h1>
            <p class="muted small" style="margin:0 auto;max-width:420px;line-height:1.5;">
              Denne deling er enten slået fra af underviseren eller erstattet af en ny QR-kode. Bed din underviser om det aktuelle link.
            </p>
          </div>
        </div>
      `;
    }
  });
}
