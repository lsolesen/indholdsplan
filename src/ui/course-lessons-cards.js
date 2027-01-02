/**
 * Tidslinje- og kortrendering (læsetilstand, 1-linjes overblik, detaljeskuffe og højre sidepanel) udskilt fra src/ui/courses.js.
 */
import { parseSongsList, songbookService } from '../data/songbook-service.js';
import {
  formatDanishDate,
  getDanishWeekdayShort,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import {
  isLessonSlotEmpty,
  normalizeLessonLinks,
  renderLessonLinksChipsHtml,
  STATUS_META
} from './course-lessons-toolbar.js';
import { renderCourseWeekMatrixHtml } from './course-lessons-week-matrix.js';
import { renderCourseSidePanelHtml } from './course-sidepanel-dnd.js';
import { renderMultiSongPickerHtml } from './song-picker.js';
import { escapeHtml } from './utils.js';

/**
 * @param {{
 *   sem: any,
 *   store: any,
 *   offering: any,
 *   periodObj: any,
 *   activeLessons: any,
 *   displayedActiveLessons: any,
 *   unplannedEvents: any,
 *   lessonAlerts: any,
 *   todayIso: any,
 *   filterState: any,
 *   activeLookupFilter: any,
 *   hiddenPastLessonsCount: any,
 *   activeSideTab: any,
 *   benchedLessons: any,
 *   nonCancelledLessons: any,
 *   refSources: any,
 *   activeRefSource: any,
 *   refLessons: any,
 *   openTargetChk: any,
 *   isCardCollapsed: any,
 *   tMap: any,
 *   focusLessonInfo: any,
 *   isReadMode: any,
 *   lessonLayout?: 'list' | 'week_matrix',
 *   showSongs: any
 * }} ctx
 */
export function renderCourseLessonsTimelineHtml({
  sem,
  store,
  offering,
  periodObj,
  activeLessons,
  displayedActiveLessons,
  unplannedEvents,
  lessonAlerts,
  todayIso,
  filterState,
  activeLookupFilter,
  hiddenPastLessonsCount,
  activeSideTab,
  benchedLessons,
  nonCancelledLessons,
  refSources,
  activeRefSource,
  refLessons,
  openTargetChk,
  isCardCollapsed,
  tMap,
  focusLessonInfo,
  isReadMode,
  lessonLayout = 'list',
  showSongs
}) {
  const pStart = periodObj ? Number(periodObj.startWeek) : 1;
  const pEnd = periodObj ? Number(periodObj.endWeek) : 25;

  let runningActiveIdx = 0;
  const activeNumById = new Map();
  for (const les of activeLessons) {
    const al = lessonAlerts.get(les.id);
    if (!isLessonEffectivelyCancelled(les, al)) {
      activeNumById.set(les.id, ++runningActiveIdx);
    }
  }
  /** @type {Array<any>} */
  const timeline = displayedActiveLessons.map((les) => ({
    kind: 'lesson',
    idx: activeNumById.get(les.id) || null,
    wk: getIsoWeekNumber(les.date) || 99,
    sortKey: `${String(getIsoWeekNumber(les.date) || 99).padStart(2, '0')}-${les.date || '9999'}-${les.time || ''}`,
    les
  }));

  unplannedEvents.forEach((ev) => {
    timeline.push({
      kind: 'schedule_note',
      wk: ev.wk,
      sortKey: `${String(ev.wk).padStart(2, '0')}-${ev.date}-${ev.time}`,
      ev
    });
  });

  const todayWkForBanner = getIsoWeekNumber(todayIso) || 1;
  if (filterState.showSpecialInLessons && activeLookupFilter !== 'filled') {
    (sem.weeks || [])
      .filter((w) => {
        if (w.week < pStart || w.week > pEnd) return false;
        if (activeLookupFilter === 'upcoming' && hiddenPastLessonsCount > 0 && w.week < todayWkForBanner)
          return false;
        return w.kind === 'rejseuge' || w.kind === 'temauge' || w.kind === 'special';
      })
      .forEach((w) => {
        timeline.push({
          kind: 'special_banner',
          wk: w.week,
          sortKey: `${String(w.week).padStart(2, '0')}-0000`,
          weekObj: w
        });
      });
  }

  timeline.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const activeBookName = songbookService.getActiveBook().name || 'HSB';

  const sidePanelHtml = renderCourseSidePanelHtml({
    activeSideTab,
    offering,
    benchedLessons,
    nonCancelledLessons,
    refSources,
    activeRefSource,
    refLessons,
    openTargetChk,
    isLessonSlotEmpty
  });
  if (timeline.length === 0 && !activeSideTab) {
    return `<div class="empty-box empty-lesson-dropzone">Ingen undervisningsdatoer i planen endnu. Klik <strong>⚡ Auto-generér datoer</strong> øverst${refLessons.length > 0 ? ` eller åbn <strong>📖 Sidste års plan (${refLessons.length})</strong>` : ''}.</div>`;
  }

  if (lessonLayout === 'week_matrix' && timeline.length > 0) {
    return `<div class="lessons-with-sidepanel ${activeSideTab ? 'has-sidepanel' : ''}">
              <div style="min-width:0;flex:1;">
                ${
                  hiddenPastLessonsCount > 0
                    ? `<button type="button" class="les-show-past-btn" id="btn-show-past-lessons">↑ Vis ${hiddenPastLessonsCount} tidligere ${hiddenPastLessonsCount === 1 ? 'gang' : 'gange'}</button>`
                    : ''
                }
                ${renderCourseWeekMatrixHtml({
                  sem,
                  store,
                  offering,
                  periodObj,
                  activeLessons,
                  displayedActiveLessons,
                  lessonAlerts,
                  todayIso,
                  filterState,
                  activeLookupFilter,
                  hiddenPastLessonsCount,
                  tMap,
                  isReadMode
                })}
              </div>
              ${sidePanelHtml}
            </div>`;
  }

  return `<div class="lessons-with-sidepanel ${activeSideTab ? 'has-sidepanel' : ''}">
            <div class="lesson-cards-stack">
              ${
                hiddenPastLessonsCount > 0
                  ? `
                <button type="button" class="les-show-past-btn" id="btn-show-past-lessons">
                  ↑ Vis ${hiddenPastLessonsCount} tidligere ${hiddenPastLessonsCount === 1 ? 'gang' : 'gange'}
                </button>
              `
                  : ''
              }
              ${
                timeline.length === 0
                  ? `
                <div class="empty-box empty-lesson-dropzone">
                  <div style="margin-bottom:.55rem;">Ingen undervisningsdatoer genereret endnu for dette fag.</div>
                  <div class="small muted">Klik <strong>⚡ Auto-generér datoer</strong> øverst — eller <strong>træk et kort direkte herind fra højre kolonne</strong>, så oprettes årets datoer automatisk!</div>
                </div>
              `
                  : timeline
                      .map((entry) => {
                        if (entry.kind === 'special_banner') {
                          const w = entry.weekObj;
                          const isRejse = w.kind === 'rejseuge';
                          return `
                    <div class="special-week-banner ${isRejse ? 'is-rejse' : 'is-tema'}">
                      <div class="swb-wk">Uge ${w.week}</div>
                      <div class="swb-body">
                        <strong>${isRejse ? '✈️' : '🎭'} ${escapeHtml(w.title)}</strong>
                        ${w.notes ? `<span class="small muted"> — ${escapeHtml(w.notes)}</span>` : ''}
                      </div>
                    </div>
                  `;
                        }

                        if (entry.kind === 'schedule_note') {
                          const ev = entry.ev;
                          const isMoved = ev.kind === 'moved_slot';
                          return `
                    <div class="schedule-note-banner ${isMoved ? 'is-moved' : 'is-displaced'}">
                      <div class="swb-wk">U${ev.wk} · ${formatDanishDate(ev.date)}</div>
                      <div class="swb-body">
                        <strong>${isMoved ? '🔀' : '🚫'} ${escapeHtml(ev.title)}</strong>
                        ${ev.detail ? `<span class="small muted"> (${escapeHtml(ev.detail)})</span>` : ''}
                      </div>
                    </div>
                  `;
                        }

                        const les = entry.les;
                        const wkNum = getIsoWeekNumber(les.date);
                        const alert = lessonAlerts.get(les.id);
                        const isManualCancel = Boolean(les.cancelled);
                        const isAutoCancel = alert?.type === 'auto_cancelled' && !les.ignoreAutoCancel;
                        const isCancelled = isManualCancel || isAutoCancel;
                        const isMoved = !isCancelled && alert?.type === 'moved';
                        const isEmpty = isLessonSlotEmpty(les);
                        const collapsed = isCardCollapsed(les.id, isCancelled);
                        const songItems = parseSongsList(les.songs);
                        const lesLinks = normalizeLessonLinks(les.links);
                        const agendaList = Array.isArray(les.agendaItems) ? les.agendaItems : [];
                        const isMeetingCourse = /fællesmøde|teammøde/i.test(offering.title || '');
                        const linkedChk = (sem.checklist || []).find(
                          (c) =>
                            !c.archived &&
                            c.done &&
                            c.linkedPlacement?.kind === 'lesson' &&
                            c.linkedPlacement?.lessonId === les.id
                        );

                        const cancelDisplayReason = isAutoCancel
                          ? alert.text
                          : les.cancelReason
                            ? `Aflyst: ${les.cancelReason}`
                            : 'Aflyst manuelt';

                        const stKey = les.status || 'ide';
                        const st = STATUS_META[stKey] || STATUS_META.ide;
                        const activeList = Array.isArray(les.teachers)
                          ? les.teachers
                          : les.teacher
                            ? [les.teacher]
                            : [];
                        const courseTeachers = (offering.teachers || [])
                          .map((e) => store.state.teachers.find((t) => t.id === e))
                          .filter(Boolean);
                        const extraInits = activeList
                          .filter((v) => !courseTeachers.some((ct) => ct.id === v || ct.initials === v))
                          .map((v) => tMap.get(v)?.initials || v)
                          .join(', ');
                        const compactInits =
                          activeList.map((v) => tMap.get(v)?.initials || v).join('+') || '—';

                        const isTodayLesson = Boolean(les.date && les.date === todayIso && !isCancelled);
                        const isNextLesson = Boolean(
                          !isTodayLesson &&
                            focusLessonInfo &&
                            focusLessonInfo.kind === 'next' &&
                            focusLessonInfo.lessonId === les.id
                        );

                        if (isReadMode) {
                          return `
                    <article class="lcard-read-card ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isTodayLesson ? 'is-today-lesson' : isNextLesson ? 'is-next-lesson' : ''}"
                             data-lid="${escapeHtml(les.id)}"
                             data-wk="${wkNum || ''}">
                      <div class="lrc-head">
                        <div class="lrc-when">
                          <span class="lrc-wk">U${wkNum || '—'}</span>
                          <strong class="lrc-date ${isCancelled ? 'is-struck' : ''}">${escapeHtml(formatDanishDate(les.date))}</strong>
                          ${les.time ? `<span class="lrc-time ${isCancelled ? 'is-struck' : ''}">${escapeHtml(les.time)}</span>` : ''}
                          ${isTodayLesson ? '<span class="badge badge-info">I DAG</span>' : isNextLesson ? '<span class="badge badge-ok">NÆSTE</span>' : ''}
                          ${isMoved ? '<span class="badge badge-info">🔀 Flyttet</span>' : ''}
                        </div>
                        <div class="lrc-meta">
                          ${compactInits !== '—' ? `<span class="chip" style="margin:0;font-size:.73rem;">${escapeHtml(compactInits)}</span>` : ''}
                          ${!isCancelled ? `<span class="badge badge-neutral">${les.ubakPct ?? offering.ubakPct}% UBAK</span>` : '<span class="badge badge-bad">🚫 Aflyst</span>'}
                        </div>
                      </div>

                      ${
                        isCancelled
                          ? `
                        <div class="lrc-cancel-txt">${escapeHtml(cancelDisplayReason)}${!isEmpty && les.title ? ` · (${escapeHtml(les.title)})` : ''}</div>
                      `
                          : `
                        <div class="lrc-title ${isEmpty ? 'is-empty' : ''}">
                          ${
                            isEmpty
                              ? 'Intet emne planlagt endnu'
                              : escapeHtml(
                                  les.title ||
                                    (agendaList.length > 0
                                      ? 'Dagsorden / orienteringer'
                                      : '(Uden overskrift)')
                                )
                          }
                        </div>

                        ${
                          (les.content || '').trim()
                            ? `
                          <div class="lrc-content">${escapeHtml(les.content)}</div>
                        `
                            : ''
                        }

                        ${
                          agendaList.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="plc-sub-label">📢 Dagsorden & orienteringer</div>
                            <ul class="plc-agenda-list">
                              ${agendaList.map((ag) => `<li>${escapeHtml(ag.title)}</li>`).join('')}
                            </ul>
                          </div>
                        `
                            : ''
                        }

                        ${
                          lesLinks.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="les-links-chips">
                              ${lesLinks
                                .map(
                                  (lnk) => `
                                <span class="les-link-chip">
                                  <a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="les-link-a">🔗 ${escapeHtml(lnk.label)} ↗</a>
                                </span>
                              `
                                )
                                .join('')}
                            </div>
                          </div>
                        `
                            : ''
                        }

                        ${
                          songItems.length > 0
                            ? `
                          <div class="lrc-sub-block">
                            <div class="msong-chips">
                              ${songItems.map((s) => `<span class="msong-chip">🎵 ${escapeHtml(s)}</span>`).join('')}
                            </div>
                          </div>
                        `
                            : ''
                        }

                        <div class="lrc-foot">
                          ${les.leadUpSource ? `<span class="small muted">${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</span>` : `<span class="small muted">#${entry.idx}</span>`}
                          <button type="button" class="btn-link-inline btn-read-quick-edit" data-edit-lid="${escapeHtml(les.id)}">✏️ Ret denne gang</button>
                        </div>
                      `
                      }
                    </article>
                  `;
                        }

                        return `
                  <div class="lcard3 lesson-row ${collapsed ? 'is-collapsed' : ''} ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isMoved ? 'has-moved' : ''} ${isTodayLesson ? 'is-today-lesson' : isNextLesson ? 'is-next-lesson' : ''} ${!isCancelled ? 'lesson-drop-target' : ''}"
                       data-lid="${escapeHtml(les.id)}"
                       data-wk="${wkNum || ''}">
                    <!-- KOMPAKT 1-LINJES BAR -->
                    <div class="lcard3-summary-bar" data-toggle-lid="${escapeHtml(les.id)}" title="Klik for at folde dagen ud (eller slip et trukket emne her)">
                      ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                      <span class="lcard3-chevron">▸</span>
                      <span class="lcard2-wk sum-wk">${wkNum ? `U${wkNum}` : '—'}</span>
                      <span class="lcard2-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                      <span class="sum-dt ${isCancelled ? 'is-struck' : ''}">${escapeHtml(formatDanishDate(les.date))} · ${escapeHtml(les.time || '')}</span>
                      <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                      ${
                        isCancelled
                          ? `
                        <span class="badge badge-bad">🚫 AFLYST</span>
                        <span class="sum-title is-cancelled-txt">
                          ${escapeHtml(cancelDisplayReason)}${!isEmpty && les.title ? ` — (Emne på dagen: ${escapeHtml(les.title)})` : ''}
                        </span>
                      `
                          : `
                        <span class="sum-title ${isEmpty ? 'is-empty' : ''}">
                          ${
                            isEmpty
                              ? '— Tom undervisningsgang (skriv eller træk emne herind) —'
                              : les.title
                                ? escapeHtml(les.title)
                                : agendaList.length > 0
                                  ? `📢 Dagsorden: ${escapeHtml(agendaList.map((a) => a.title).join(' · '))}`
                                  : '(Uden overskrift)'
                          }
                        </span>
                        ${agendaList.length > 0 && les.title ? `<span class="badge badge-info" title="${escapeHtml(agendaList.map((a) => a.title).join(' · '))}">📢 +${agendaList.length} pkt.</span>` : ''}
                        ${isMoved ? `<span class="badge badge-info">🔀 Flyttet</span>` : ''}
                        ${les.leadUpSource ? `<span class="badge" style="background:#ede9fe;color:#5b21b6;" title="Leder op til ${escapeHtml(les.leadUpSource.label)}">${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</span>` : linkedChk ? `<span class="badge badge-ok" title="Opfylder punkt på Kalendertjeklisten">👌 Tjekliste ✓</span>` : ''}
                        <span class="badge sum-links-badge ${lesLinks.length > 0 ? '' : 'hidden'}" style="background:#e0f2fe;color:#0369a1;" title="Tilknyttede links til timen">🔗 ${lesLinks.length}</span>
                        ${songItems.length > 0 ? `<span class="badge" style="background:#fef9c3;color:#854d0e;">🎵 ${songItems.length}</span>` : ''}
                        ${
                          !isEmpty
                            ? `
                          <span class="status-pill ${st.cls} sum-status">${st.label}</span>
                        `
                            : ''
                        }
                        <span class="badge badge-neutral sum-ubak">${les.ubakPct ?? offering.ubakPct}% UBAK</span>
                      `
                      }
                    </div>

                    <!-- ENKEL, ROLIG 1-SPALTET DAGSPLAN (Nul visuel støj — indstillinger åbnes kun ved klik på dato/⚙️) -->
                    <div class="lcard3-expanded daycard-simple">
                      <div class="daycard-head">
                        <div class="daycard-head-left">
                          ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                          <button type="button" class="lcard3-fold-btn" data-toggle-lid="${escapeHtml(les.id)}" title="Fold sammen til 1 linje">▾</button>
                          <span class="lcard2-wk les-wk-badge">${wkNum ? `U${wkNum}` : '—'}</span>
                          <button type="button" class="daycard-dt-pill btn-toggle-daycard-meta ${isCancelled ? 'is-struck' : ''}" title="Klik for at rette dato, tidspunkt, lærer eller UBAK">
                            <strong class="daycard-dt-txt">${escapeHtml(formatDanishDate(les.date))}</strong>
                            <span class="daycard-time-txt">${escapeHtml(les.time || '')}</span>
                          </button>
                          <span class="daycard-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                          <button type="button" class="chip daycard-inits-pill btn-toggle-daycard-meta" title="Underviser på timen (klik for at ændre)">${escapeHtml(compactInits)}</button>
                          <span class="daycard-ubak-wrap ${isCancelled ? 'hidden' : ''}">
                            <button type="button" class="badge badge-neutral daycard-ubak-pill" title="Klik for at rette UBAK-% for denne lektion">${les.ubakPct ?? offering.ubakPct}% UBAK</button>
                            <label class="lcard3-ubak-inline daycard-ubak-editor hidden" title="UBAK-% for denne undervisningsgang (tryk Enter for at gemme)">
                              <span>UBAK</span>
                              <input type="number" class="les-ubak" min="0" max="100" value="${les.ubakPct ?? offering.ubakPct}" />
                              <span>%</span>
                            </label>
                          </span>
                          ${isMoved ? `<span class="badge badge-info" title="${escapeHtml(alert.text)}">🔀 Flyttet</span>` : ''}
                          ${
                            les.leadUpSource
                              ? `
                            <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;font-size:.72rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(les.leadUpSource.kind)}" data-lid="${escapeHtml(les.leadUpSource.id)}" data-lgrp="${escapeHtml(les.leadUpSource.group || '')}" title="Åbn ${escapeHtml(les.leadUpSource.label)}">
                              ${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                            </button>
                          `
                              : linkedChk
                                ? `<span class="badge badge-ok" title="Koblet til Kalendertjeklisten">👌 Tjekliste ✓</span>`
                                : ''
                          }
                        </div>

                        <div class="daycard-head-right">
                          ${
                            !isCancelled
                              ? `
                            <div class="daycard-hover-tools">
                              <button type="button" class="daycard-tool-btn btn-toggle-les-links ${lesLinks.length > 0 ? 'has-links' : ''}" data-lid="${escapeHtml(les.id)}" title="Links til timen">🔗${lesLinks.length > 0 ? ` ${lesLinks.length}` : ''}</button>
                              <button type="button" class="daycard-tool-btn btn-toggle-les-tnote ${(les.teacherNote || '').trim() ? 'has-links' : ''}" data-lid="${escapeHtml(les.id)}" title="Privat lærernote (kun for lærere — kommer ikke i PDF)">🔒</button>
                              ${
                                !isEmpty
                                  ? `
                                <button type="button" class="daycard-tool-btn btn-lesson-to-story" data-lid="${escapeHtml(les.id)}" title="Opret praksisfortælling ud fra denne lektion (med din forfatter-signatur og dato)">📖</button>
                                <button type="button" class="daycard-tool-btn btn-move-lesson" data-lid="${escapeHtml(les.id)}" title="Flyt, byt eller skub emnet til en anden dato">⇄</button>
                                <button type="button" class="daycard-tool-btn btn-bench-lesson" data-lid="${escapeHtml(les.id)}" title="Læg emnet på bænken">🪑</button>
                              `
                                  : ''
                              }
                              <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Dato, tid, UBAK, vikar & aflysning">⚙️</button>
                            </div>
                            ${
                              !isEmpty || offering.group === 'faelles'
                                ? `
                              <button type="button" class="status-pill ${st.cls} btn-cycle-status" data-lid="${escapeHtml(les.id)}" title="Klik for at skifte status (Idé / Forespurgt / Bekræftet)">${st.label}</button>
                            `
                                : ''
                            }
                          `
                              : `
                            <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Indstillinger for dagen">⚙️</button>
                          `
                          }
                        </div>
                      </div>

                      <!-- SAMMENFOLDET DETALJE-SKUF (Dato, Tid, Lærer, UBAK-%, Aflys & Slet — vises kun ved klik på dato/⚙️) -->
                      <div class="daycard-meta-drawer hidden">
                        <div class="lcard3-dt-inline ${isCancelled ? 'is-struck-inputs' : ''}">
                          <span class="weekday-pill les-weekday-pill">${escapeHtml(getDanishWeekdayShort(les.date))}</span>
                          <input type="date" class="les-date" value="${escapeHtml(les.date)}" />
                          <input type="text" class="les-time" value="${escapeHtml(les.time)}" placeholder="10:20-11:50" />
                        </div>

                        <div class="init-picker" data-lid="${escapeHtml(les.id)}">
                          ${courseTeachers
                            .map((t) => {
                              const on = activeList.includes(t.id) || activeList.includes(t.initials);
                              return `<button type="button" class="init-chip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                            })
                            .join('')}
                          <button type="button" class="init-plus-btn ${extraInits ? 'hidden' : ''}" title="Tilføj ekstra initialer / vikar">+</button>
                          <input type="text" class="les-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="EL, SB" title="Ekstra initialer" />
                        </div>



                        <div style="display:flex;align-items:center;gap:.35rem;margin-left:auto;">
                          ${
                            isAutoCancel
                              ? `
                            <span class="cancel-toggle-btn is-auto-cancelled" title="${escapeHtml(alert.text)}">🚫 Skema-aflyst</span>
                            <button type="button" class="btn-link-tiny btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">
                              ${les.ignoreAutoCancel ? '↺ Følg skema' : '✓ Gennemfør alligevel'}
                            </button>
                          `
                              : `
                            <button type="button" class="cancel-toggle-btn ${isManualCancel ? 'is-active' : ''} btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">
                              ${isManualCancel ? '🚫 Aflyst ↺' : '🚫 Aflys dag'}
                            </button>
                          `
                          }
                          <button type="button" class="btn-icon-subtle btn-del-lesson" title="Fjern selve datoen fra listen">🗑 Fjern</button>
                        </div>
                      </div>

                      <div class="daycard-body">
                        ${
                          isCancelled
                            ? `
                          <div class="cancelled-day-banner">
                            <div class="cdb-top">
                              <span>🚫 <strong>${isAutoCancel ? escapeHtml(alert.text) : 'Undervisningsdagen er markeret som aflyst'}</strong></span>
                              <div class="cdb-rescue">
                                ${!isAutoCancel ? `<button type="button" class="btn btn-sm btn-outline btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">↺ Genaktivér dag</button>` : `<button type="button" class="btn btn-sm btn-outline btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">✓ Gennemfør alligevel</button>`}
                                ${
                                  !isEmpty
                                    ? `
                                  <button type="button" class="btn btn-sm btn-outline btn-bench-lesson" data-lid="${escapeHtml(les.id)}">🪑 Til bænken</button>
                                  <button type="button" class="btn btn-sm btn-outline btn-push-from-cancelled" data-lid="${escapeHtml(les.id)}">⤵ Skub til næste dato</button>
                                `
                                    : ''
                                }
                              </div>
                            </div>
                            ${
                              isManualCancel
                                ? `
                              <input type="text" class="les-cancel-reason full-w" value="${escapeHtml(les.cancelReason || '')}" placeholder="Kort årsag til aflysning (valgfrit)..." />
                            `
                                : ''
                            }
                          </div>
                        `
                            : ''
                        }

                        ${
                          !isCancelled
                            ? `
                          <input type="text" class="les-title daycard-title-inp" value="${escapeHtml(les.title)}" placeholder="${isEmpty ? 'Skriv dagens emne her (eller træk ind fra højre)...' : 'Emne / overskrift...'}" />
                        `
                            : `<input type="hidden" class="les-title" value="${escapeHtml(les.title)}" />`
                        }

                        ${
                          !isCancelled && (agendaList.length > 0 || isMeetingCourse)
                            ? `
                          <div class="les-agenda-box">
                            <div class="les-agenda-head">
                              <span class="small" style="font-weight:700;color:#1e40af;">📢 Dagsordens- & orienteringspunkter (${agendaList.length})</span>
                              <button type="button" class="btn-link-tiny btn-add-agenda-item" data-lid="${escapeHtml(les.id)}">+ Tilføj punkt</button>
                            </div>
                            ${
                              agendaList.length > 0
                                ? `
                              <div class="les-agenda-items">
                                ${agendaList
                                  .map(
                                    (ag) => `
                                  <div class="les-agenda-pill">
                                    <span>• <strong>${escapeHtml(ag.title)}</strong></span>
                                    ${
                                      ag.source
                                        ? `
                                      <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;padding:1px 6px;font-size:.7rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(ag.source.kind)}" data-lid="${escapeHtml(ag.source.id)}" data-lgrp="${escapeHtml(ag.source.group || '')}">
                                        ${escapeHtml(ag.source.icon || '🔗')} ${escapeHtml(ag.source.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                                      </button>
                                    `
                                        : ''
                                    }
                                    <button type="button" class="les-link-remove btn-del-agenda-item" data-lid="${escapeHtml(les.id)}" data-agid="${escapeHtml(ag.id)}" title="Fjern punkt fra dagsorden">×</button>
                                  </div>
                                `
                                  )
                                  .join('')}
                              </div>
                            `
                                : `<div class="small muted">Ingen orienteringspunkter sat på denne dato endnu.</div>`
                            }
                          </div>
                        `
                            : ''
                        }

                        ${
                          !isCancelled
                            ? `
                          <textarea class="les-content full-w daycard-desc-inp" rows="${(les.content || '').trim() ? 2 : 1}" placeholder="Kort beskrivelse eller UBAK-vinkel (valgfrit)...">${escapeHtml(les.content || '')}</textarea>
                          <div class="les-tnote-box ${(les.teacherNote || '').trim() ? '' : 'hidden'}" data-tnote-box="${escapeHtml(les.id)}" style="margin-top:.4rem;padding:.45rem .6rem;background:#fffbeb;border:1px dashed #f59e0b;border-radius:8px;">
                            <div class="small" style="color:#92400e;font-weight:600;margin-bottom:.2rem;">🔒 Lærernote <span style="font-weight:400;opacity:.85;">(kun for lærere — kommer ikke i PDF)</span></div>
                            <textarea class="les-teacher-note full-w" rows="${(les.teacherNote || '').trim() ? 2 : 1}" placeholder="Egne noter, udstyr, øvelser, husk til næste gang..." style="background:transparent;border:none;padding:0;resize:vertical;font-size:.84rem;color:#78350f;outline:none;">${escapeHtml(les.teacherNote || '')}</textarea>
                          </div>
                        `
                            : `<textarea class="les-content hidden">${escapeHtml(les.content || '')}</textarea><textarea class="les-teacher-note hidden">${escapeHtml(les.teacherNote || '')}</textarea>`
                        }

                        ${
                          !isCancelled
                            ? `
                          <div class="les-links-box ${lesLinks.length > 0 ? '' : 'hidden'}" data-links-box="${escapeHtml(les.id)}">
                            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
                            <div class="les-links-chips">${renderLessonLinksChipsHtml(lesLinks)}</div>
                            <div class="les-link-adder hidden">
                              <input type="url" class="les-link-url-inp" placeholder="Indsæt URL (fx https://youtube.com/... eller Google Slides)..." />
                              <input type="text" class="les-link-lbl-inp" placeholder="Kort tekst (valgfrit)" />
                              <button type="button" class="btn btn-sm btn-primary btn-add-les-link">Tilføj</button>
                              <button type="button" class="btn btn-sm btn-outline btn-cancel-les-link">✕</button>
                            </div>
                          </div>
                        `
                            : ''
                        }

                        ${
                          showSongs && !isCancelled
                            ? renderMultiSongPickerHtml({
                                pickerId: `msong-${les.id}`,
                                songsString: les.songs || '',
                                editionLabel: activeBookName
                              })
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
                      })
                      .join('')
              }
            </div>
            ${sidePanelHtml}
          </div>`;
}
