/**
 * Ugerække-visning ("▦ Ugerækker") til Fag & Lektionsplaner (`src/ui/course-lessons-week-matrix.js`).
 * Viser lektionsplanen som en overskuelig uge-for-uge matrix med `Uge` til venstre og en kolonne
 * pr. fast ugedag/tidspunkt (fx "Onsdag kl. 08:45–11:50" | "Fredag kl. 10:00–11:50").
 * Bruger samme `.lesson-row[data-lid]`-kontrakt som listevisningen, så både auto-gem, Bænken,
 * Sidste års plan (drag & drop) og UBAK-beregning virker 1-til-1 uden duplikeret gemmelogik!
 */
import { parseSongsList } from '../data/songbook-service.js';
import {
  formatDanishDate,
  getDanishWeekdayShort,
  getDayKeyFromIso,
  getIsoWeekNumber
} from '../domain/calendar-engine.js';
import { isLessonSlotEmpty, normalizeLessonLinks, STATUS_META } from './course-lessons-toolbar.js';
import { escapeHtml } from './utils.js';

const WD_ORDER = { Man: 1, Tir: 2, Ons: 3, Tor: 4, Fre: 5, Lør: 6, Søn: 7 };
const WD_FULL = {
  Man: 'Mandag',
  Tir: 'Tirsdag',
  Ons: 'Onsdag',
  Tor: 'Torsdag',
  Fre: 'Fredag',
  Lør: 'Lørdag',
  Søn: 'Søndag'
};

/**
 * Udleder kolonner (ugedag + typisk tidspunkt) på tværs af fagets lektioner.
 * Hvis faget kun har 1 lektion pr. ugedag på tværs af uger, grupperes skiftende tider på samme ugedag
 * i samme ugedagskolonne (med afvigende klokkeslæt vist øverst i cellen — præcis som "kl. 10:15–12:00").
 *
 * @param {Array<any>} lessons
 */
function deriveWeekMatrixColumns(lessons) {
  const dayNames = {
    man: 'Mandag',
    tir: 'Tirsdag',
    ons: 'Onsdag',
    tor: 'Torsdag',
    fre: 'Fredag',
    lor: 'Lørdag',
    son: 'Søndag'
  };
  const dayOrder = ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'];

  /** @type {Map<string, Set<number>>} */
  const weeksByDay = new Map();
  /** @type {Map<string, number>} */
  const countByDay = new Map();
  for (const les of lessons || []) {
    const wd = getDayKeyFromIso(les.date) || '';
    if (!wd) continue;
    if (!weeksByDay.has(wd)) weeksByDay.set(wd, new Set());
    weeksByDay.get(wd)?.add(getIsoWeekNumber(les.date) || 99);
    countByDay.set(wd, (countByDay.get(wd) || 0) + 1);
  }

  const allDays = [...weeksByDay.keys()].sort((a, b) => dayOrder.indexOf(a) - dayOrder.indexOf(b));
  const recurringDays = allDays.filter(
    (wd) => (weeksByDay.get(wd)?.size || 0) >= 2 || (countByDay.get(wd) || 0) >= 2
  );
  const chosenDays = recurringDays.length > 0 ? recurringDays : allDays;

  /** @type {Array<{ key: string, wd: string, defaultTime: string, headerLabel: string, sortOrder: number }>} */
  const cols = chosenDays.map((wd) => ({
    key: wd,
    wd,
    defaultTime: '',
    headerLabel: dayNames[wd] || wd,
    sortOrder: dayOrder.indexOf(wd)
  }));

  if (cols.length === 0) {
    cols.push({ key: 'default', wd: '', defaultTime: '', headerLabel: 'Undervisningsgange', sortOrder: 100 });
  }
  return cols;
}

/**
 * @param {any} les
 * @param {ReturnType<typeof deriveWeekMatrixColumns>} cols
 * @returns {string | null}
 */
function matchColumnForLesson(les, cols) {
  if (cols.length === 1 && cols[0].key === 'default') return 'default';
  const wd = getDayKeyFromIso(les.date) || '';
  const hit = cols.find((c) => c.wd === wd);
  return hit ? hit.key : null;
}

export function renderCourseWeekMatrixHtml({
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
  isReadMode,
  showWeekdayInDate = false
}) {
  const cols = deriveWeekMatrixColumns(activeLessons.length > 0 ? activeLessons : displayedActiveLessons);
  const pStart = periodObj ? Number(periodObj.startWeek) : 1;
  const pEnd = periodObj ? Number(periodObj.endWeek) : 25;
  const todayWk = getIsoWeekNumber(todayIso) || 1;

  /** @type {Map<number, { week: number, specialWeekObj: any, cellsByCol: Map<string, Array<any>>, extraLessons: Array<any> }>} */
  const weekRowsMap = new Map();
  const ensureWeekRow = (wk) => {
    if (!weekRowsMap.has(wk)) {
      weekRowsMap.set(wk, {
        week: wk,
        specialWeekObj: null,
        cellsByCol: new Map(cols.map((c) => [c.key, []])),
        extraLessons: []
      });
    }
    return /** @type {{ week: number, specialWeekObj: any, cellsByCol: Map<string, Array<any>>, extraLessons: Array<any> }} */ (
      weekRowsMap.get(wk)
    );
  };

  for (const les of displayedActiveLessons) {
    const wk = getIsoWeekNumber(les.date) || 99;
    const row = ensureWeekRow(wk);
    const colKey = matchColumnForLesson(les, cols);
    if (colKey) row.cellsByCol.get(colKey)?.push(les);
    else row.extraLessons.push(les);
  }

  if (filterState.showSpecialInLessons && activeLookupFilter !== 'filled') {
    for (const w of sem.weeks || []) {
      if (w.week < pStart || w.week > pEnd) continue;
      if (activeLookupFilter === 'upcoming' && hiddenPastLessonsCount > 0 && w.week < todayWk) continue;
      if (w.kind === 'rejseuge' || w.kind === 'temauge' || w.kind === 'special') {
        const row = ensureWeekRow(w.week);
        row.specialWeekObj = w;
      }
    }
  }

  const orderedWeeks = [...weekRowsMap.values()].sort((a, b) => a.week - b.week);
  const courseTeachers = (offering.teachers || [])
    .map((e) => store.state.teachers.find((t) => t.id === e))
    .filter(Boolean);

  return `
    <div class="les-wmatrix-wrap">
      <table class="les-wmatrix-table">
        <thead>
          <tr>
            <th class="lwm-th-wk">Uge</th>
            ${cols.map((c) => `<th>${escapeHtml(c.headerLabel)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${orderedWeeks
            .map((wRow) => {
              const hasStdLessons = [...wRow.cellsByCol.values()].some((arr) => arr.length > 0);
              const hasExtraLessons = wRow.extraLessons.length > 0;
              const hasAnyLessonsInWeek = hasStdLessons || hasExtraLessons;
              if (wRow.specialWeekObj && !hasAnyLessonsInWeek) {
                const sw = wRow.specialWeekObj;
                const isRejse = sw.kind === 'rejseuge';
                return `
                  <tr class="lwm-special-row ${isRejse ? 'is-rejse' : 'is-tema'}">
                    <td class="lwm-td-wk"><strong>${wRow.week}</strong></td>
                    <td colspan="${cols.length}" class="lwm-td-special">
                      <strong>${isRejse ? '✈️' : '🎭'} ${escapeHtml(sw.title)}</strong>
                      ${sw.notes ? `<span class="small muted"> — ${escapeHtml(sw.notes)}</span>` : ''}
                    </td>
                  </tr>
                `;
              }

              const renderIrregularRow = (lessonsList) => `
                <tr class="lwm-week-row lwm-irregular-row" data-matrix-wk="${wRow.week}" style="background:#fffbeb;">
                  <td class="lwm-td-wk" style="background:#fef3c7;border-left:3px solid #f59e0b;">
                    <span class="lwm-wk-num">${wRow.week === 99 ? '—' : wRow.week}</span>
                  </td>
                  <td colspan="${cols.length}" class="lwm-td-cell" style="background:#fffbeb;">
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:.55rem;">
                      ${lessonsList
                        .map((les) =>
                          renderMatrixLessonCellHtml({
                            les,
                            col: { key: 'extra', wd: '', defaultTime: '', headerLabel: '', sortOrder: 99 },
                            offering,
                            courseTeachers,
                            lessonAlerts,
                            todayIso,
                            tMap,
                            isReadMode,
                            showWeekdayInDate: true
                          })
                        )
                        .join('')}
                    </div>
                  </td>
                </tr>
              `;

              if (!hasStdLessons && hasExtraLessons) {
                return renderIrregularRow(wRow.extraLessons);
              }

              // Hvis ugen har tomme stam-kolonner, lægges afvigende dage ind i dem fremfor en ny række
              const remainingExtra = [...wRow.extraLessons];
              /** @type {Map<string, any>} */
              const placedExtraByCol = new Map();
              if (remainingExtra.length > 0) {
                for (const col of cols) {
                  if (remainingExtra.length === 0) break;
                  if ((wRow.cellsByCol.get(col.key) || []).length === 0) {
                    placedExtraByCol.set(col.key, remainingExtra.shift());
                  }
                }
              }

              return `
                <tr class="lwm-week-row" data-matrix-wk="${wRow.week}">
                  <td class="lwm-td-wk">
                    <span class="lwm-wk-num">${wRow.week === 99 ? '—' : wRow.week}</span>
                  </td>
                  ${cols
                    .map((col) => {
                      const cellLessons = wRow.cellsByCol.get(col.key) || [];
                      if (cellLessons.length === 0 && placedExtraByCol.has(col.key)) {
                        const extraLes = placedExtraByCol.get(col.key);
                        return `
                          <td class="lwm-td-cell" style="background:#fffbeb;border-left:3px solid #f59e0b;">
                            ${renderMatrixLessonCellHtml({
                              les: extraLes,
                              col,
                              offering,
                              courseTeachers,
                              lessonAlerts,
                              todayIso,
                              tMap,
                              isReadMode,
                              showWeekdayInDate: true
                            })}
                          </td>
                        `;
                      }
                      if (cellLessons.length === 0) {
                        return '<td class="lwm-td-cell is-empty-day-cell"><span class="small muted">—</span></td>';
                      }
                      return `
                        <td class="lwm-td-cell">
                          ${cellLessons
                            .map((les) =>
                              renderMatrixLessonCellHtml({
                                les,
                                col,
                                offering,
                                courseTeachers,
                                lessonAlerts,
                                todayIso,
                                tMap,
                                isReadMode
                              })
                            )
                            .join('<div class="lwm-multi-sep"></div>')}
                        </td>
                      `;
                    })
                    .join('')}
                </tr>
                ${remainingExtra.length > 0 ? renderIrregularRow(remainingExtra) : ''}
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderMatrixLessonCellHtml({
  les,
  col,
  offering,
  courseTeachers,
  lessonAlerts,
  todayIso,
  tMap,
  isReadMode,
  showWeekdayInDate = false
}) {
  const alert = lessonAlerts.get(les.id);
  const isManualCancel = Boolean(les.cancelled);
  const isAutoCancel = alert?.type === 'auto_cancelled' && !les.ignoreAutoCancel;
  const isCancelled = isManualCancel || isAutoCancel;
  const isEmpty = isLessonSlotEmpty(les);
  const lesLinks = normalizeLessonLinks(les.links);
  const songItems = parseSongsList(les.songs);
  const agendaList = Array.isArray(les.agendaItems) ? les.agendaItems : [];
  const activeList = Array.isArray(les.teachers) ? les.teachers : les.teacher ? [les.teacher] : [];
  const extraInits = activeList
    .filter((v) => !courseTeachers.some((ct) => ct.id === v || ct.initials === v))
    .map((v) => tMap.get(v)?.initials || v)
    .join(', ');
  const compactInits = activeList.map((v) => tMap.get(v)?.initials || v).join('/') || '—';
  const differsFromColTime = Boolean((les.time || '').trim());
  const wdShortMap = { man: 'Man', tir: 'Tir', ons: 'Ons', tor: 'Tor', fre: 'Fre', lor: 'Lør', son: 'Søn' };
  const wdPrefix =
    showWeekdayInDate && les.date ? `✨ ${wdShortMap[getDayKeyFromIso(les.date) || ''] || ''} ` : '';
  const shortDate =
    (les.date || '').split('-').length === 3
      ? `${les.date.slice(8, 10)}/${les.date.slice(5, 7)}`
      : formatDanishDate(les.date);
  const cancelReason = isAutoCancel
    ? alert.text
    : les.cancelReason
      ? `Aflyst: ${les.cancelReason}`
      : 'Aflyst';
  const stKey = les.status || 'ide';
  const st = STATUS_META[stKey] || STATUS_META.ide;
  const isToday = Boolean(les.date && les.date === todayIso && !isCancelled);

  if (isReadMode) {
    return `
      <div class="lwm-cell-box is-read ${isCancelled ? 'is-cancelled-day' : ''} ${isToday ? 'is-today-lesson' : ''}" data-lid="${escapeHtml(les.id)}">
        <div class="lwm-cell-top">
          <span class="lwm-date-tag">${escapeHtml(`${wdPrefix}${shortDate}`.trim())}${differsFromColTime ? ` · kl. ${escapeHtml(les.time.replace('-', '–'))}` : ''}</span>
          ${compactInits !== '—' ? `<strong class="lwm-inits-txt">${escapeHtml(compactInits)}</strong>` : ''}
        </div>
        ${
          isCancelled
            ? `<div class="lwm-canc-note">🚫 ${escapeHtml(cancelReason)}</div>`
            : `
              ${les.title ? `<div class="lwm-read-title">${escapeHtml(les.title)}</div>` : ''}
              ${(les.content || '').trim() ? `<div class="lwm-read-body">${escapeHtml(les.content)}</div>` : ''}
              ${isEmpty ? '<div class="small muted">—</div>' : ''}
            `
        }
      </div>
    `;
  }

  const contentLines = Math.max(2, Math.min(12, String(les.content || '').split('\n').length + 1));

  return `
    <div class="lwm-cell-box lesson-row ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isToday ? 'is-today-lesson' : ''} ${!isCancelled ? 'lesson-drop-target' : ''}"
         data-lid="${escapeHtml(les.id)}">
      <!-- Skjulte synkroniserings-ankre så eksisterende syncCardSummaryDom virker gnidningsfrit -->
      <span class="les-wk-badge hidden"></span>
      <span class="sum-wk hidden"></span>
      <span class="les-weekday-pill hidden"></span>
      <span class="sum-dt hidden"></span>

      <div class="lwm-cell-top">
        <div class="lwm-cell-top-left">
          ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
          <button type="button" class="lwm-meta-pill btn-toggle-daycard-meta ${isCancelled ? 'is-struck' : ''}" title="Klik for at rette dato, klokkeslæt, undervisere eller aflysning">
            <span>${escapeHtml(`${wdPrefix}${shortDate}`.trim())}</span>
            ${differsFromColTime ? `<strong>kl. ${escapeHtml(les.time.replace('-', '–'))}</strong>` : ''}
          </button>
          ${!isCancelled ? `<button type="button" class="lwm-inits-btn daycard-inits-pill btn-toggle-daycard-meta" title="Klik for at vælge underviser(e) på denne gang">${escapeHtml(compactInits)}</button>` : ''}
        </div>

        <div class="lwm-cell-top-right">
          ${
            !isCancelled
              ? `
                <span class="daycard-ubak-wrap">
                  <button type="button" class="badge badge-neutral daycard-ubak-pill" title="Klik for at rette UBAK-%">${les.ubakPct ?? offering.ubakPct}%</button>
                  <label class="lcard3-ubak-inline daycard-ubak-editor hidden">
                    <input type="number" class="les-ubak" min="0" max="100" value="${les.ubakPct ?? offering.ubakPct}" />
                    <span>%</span>
                  </label>
                </span>
                ${!isEmpty ? `<button type="button" class="status-pill ${st.cls} btn-cycle-status" data-lid="${escapeHtml(les.id)}" title="${escapeHtml(st.label)} — klik for at skifte status">${String(st.label || '').includes('Bekræftet') ? '✓' : st.label}</button>` : ''}
                ${!isEmpty ? `<button type="button" class="daycard-tool-btn btn-bench-lesson" data-lid="${escapeHtml(les.id)}" title="Læg på Bænken">🪑</button>` : ''}
              `
              : '<span class="badge badge-bad">🚫 Aflyst</span>'
          }
          <button type="button" class="daycard-tool-btn btn-toggle-les-tnote ${(les.teacherNote || '').trim() ? 'has-links' : ''}" data-lid="${escapeHtml(les.id)}" title="Privat lærernote (kun for lærere — kommer ikke i PDF)">🔒</button>
          <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Indstillinger for gangen">⚙️</button>
        </div>
      </div>

      <div class="daycard-meta-drawer hidden">
        <div class="lcard3-dt-inline">
          <input type="date" class="les-date" value="${escapeHtml(les.date)}" />
          <input type="text" class="les-time" value="${escapeHtml(les.time)}" placeholder="08:45-11:50" />
        </div>
        <div class="init-picker" data-lid="${escapeHtml(les.id)}">
          ${courseTeachers
            .map((t) => {
              const on = activeList.includes(t.id) || activeList.includes(t.initials);
              return `<button type="button" class="init-chip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
            })
            .join('')}
          <button type="button" class="init-plus-btn ${extraInits ? 'hidden' : ''}" title="Tilføj ekstra initialer">+</button>
          <input type="text" class="les-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="MM, MJ" />
        </div>
        <div style="display:flex;gap:.35rem;margin-left:auto;">
          ${
            isAutoCancel
              ? `<button type="button" class="btn-link-tiny btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">${les.ignoreAutoCancel ? '↺ Følg skema' : '✓ Gennemfør alligevel'}</button>`
              : `<button type="button" class="cancel-toggle-btn ${isManualCancel ? 'is-active' : ''} btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">${isManualCancel ? '↺ Genaktivér' : '🚫 Aflys'}</button>`
          }
        </div>
      </div>

      ${
        isCancelled
          ? `
            <div class="lwm-canc-note">🚫 ${escapeHtml(cancelReason)}${les.title ? ` (${escapeHtml(les.title)})` : ''}</div>
            <input type="hidden" class="les-title" value="${escapeHtml(les.title)}" />
            <textarea class="les-content hidden">${escapeHtml(les.content || '')}</textarea><textarea class="les-teacher-note hidden">${escapeHtml(les.teacherNote || '')}</textarea>
            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
          `
          : `
            <input type="text" class="les-title lwm-title-inp" value="${escapeHtml(les.title)}" placeholder="Overskrift / tema..." />
            <textarea class="les-content full-w lwm-desc-inp" rows="${contentLines}" placeholder="Indhold, aktiviteter, noter...">${escapeHtml(les.content || '')}</textarea>
            <div class="les-tnote-box ${(les.teacherNote || '').trim() ? '' : 'hidden'}" data-tnote-box="${escapeHtml(les.id)}" title="Privat lærernote (kun for lærere — kommer ikke i PDF)" style="position:relative;margin-top:.35rem;padding:.35rem 1.65rem .35rem .5rem;background:#fffbeb;border:1px dashed #f59e0b;border-radius:6px;">
              <span aria-hidden="true" style="position:absolute;top:5px;right:7px;font-size:.78rem;opacity:.7;pointer-events:none;">🔒</span>
              <textarea class="les-teacher-note full-w" rows="1" placeholder="Privat lærernote..." style="background:transparent;border:none;padding:0;resize:none;overflow:hidden;field-sizing:content;line-height:1.4;min-height:1.4em;width:100%;font-size:.82rem;color:#78350f;outline:none;display:block;">${escapeHtml(les.teacherNote || '')}</textarea>
            </div>
            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
            ${
              agendaList.length > 0 || lesLinks.length > 0 || songItems.length > 0
                ? `
                  <div class="lwm-extras-row">
                    ${agendaList.map((ag) => `<span class="badge badge-info">📢 ${escapeHtml(ag.title)}</span>`).join('')}
                    ${lesLinks.map((lnk) => `<a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="chip" style="margin:0;font-size:.7rem;text-decoration:none;">🔗 ${escapeHtml(lnk.label)} ↗</a>`).join('')}
                    ${songItems.map((s) => `<span class="chip" style="margin:0;font-size:.7rem;background:#fef9c3;color:#854d0e;">🎵 ${escapeHtml(s)}</span>`).join('')}
                  </div>
                `
                : ''
            }
          `
      }
    </div>
  `;
}
