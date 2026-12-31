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
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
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
  /** @type {Map<string, Array<any>>} */
  const byWd = new Map();
  for (const les of lessons) {
    const wd = getDanishWeekdayShort(les.date);
    if (!wd || wd === '—') continue;
    if (!byWd.has(wd)) byWd.set(wd, []);
    byWd.get(wd)?.push(les);
  }

  /** @type {Array<{ key: string, wd: string, defaultTime: string, headerLabel: string, sortOrder: number }>} */
  const cols = [];

  for (const [wd, list] of byWd.entries()) {
    // Tjek om nogen enkelt uge har >1 lektion på SAMME ugedag (fx både formiddag og eftermiddag om onsdagen)
    /** @type {Map<number, number>} */
    const countPerWeek = new Map();
    for (const l of list) {
      const wk = getIsoWeekNumber(l.date) || 0;
      countPerWeek.set(wk, (countPerWeek.get(wk) || 0) + 1);
    }
    const maxSameDayInOneWeek = Math.max(0, ...countPerWeek.values());

    if (maxSameDayInOneWeek <= 1) {
      // Gruppér hele ugedagen i én kolonne og find det mest almindelige klokkeslæt til overskriften
      /** @type {Map<string, number>} */
      const timeFreq = new Map();
      for (const l of list) {
        const tm = String(l.time || '').trim();
        if (tm) timeFreq.set(tm, (timeFreq.get(tm) || 0) + 1);
      }
      let dominantTime = '';
      let bestCnt = 0;
      for (const [tm, cnt] of timeFreq.entries()) {
        if (cnt > bestCnt) {
          bestCnt = cnt;
          dominantTime = tm;
        }
      }
      const fullDay = WD_FULL[wd] || wd;
      cols.push({
        key: wd,
        wd,
        defaultTime: dominantTime,
        headerLabel: dominantTime ? `${fullDay} kl. ${dominantTime.replace('-', '–')}` : fullDay,
        sortOrder: (WD_ORDER[wd] || 9) * 100
      });
    } else {
      // Flere moduler samme ugedag i samme uge -> opdel på (ugedag + starttid)
      /** @type {Map<string, string>} */
      const distinctTimes = new Map();
      for (const l of list) {
        const tm = String(l.time || '').trim();
        const startPart = tm.split('-')[0] || tm;
        if (!distinctTimes.has(startPart)) distinctTimes.set(startPart, tm);
      }
      const sortedStarts = [...distinctTimes.keys()].sort();
      sortedStarts.forEach((stPart, idx) => {
        const fullTm = distinctTimes.get(stPart) || stPart;
        const fullDay = WD_FULL[wd] || wd;
        cols.push({
          key: `${wd}::${stPart}`,
          wd,
          defaultTime: fullTm,
          headerLabel: fullTm ? `${fullDay} kl. ${fullTm.replace('-', '–')}` : fullDay,
          sortOrder: (WD_ORDER[wd] || 9) * 100 + idx
        });
      });
    }
  }

  cols.sort((a, b) => a.sortOrder - b.sortOrder);
  if (cols.length === 0) {
    cols.push({ key: 'default', wd: '', defaultTime: '', headerLabel: 'Undervisningsgange', sortOrder: 100 });
  }
  return cols;
}

/**
 * @param {any} les
 * @param {ReturnType<typeof deriveWeekMatrixColumns>} cols
 */
function matchColumnForLesson(les, cols) {
  const wd = getDanishWeekdayShort(les.date);
  const direct = cols.find((c) => c.key === wd);
  if (direct) return direct.key;
  const startPart =
    String(les.time || '')
      .trim()
      .split('-')[0] || '';
  const compound = cols.find((c) => c.key === `${wd}::${startPart}`);
  if (compound) return compound.key;
  const anyWd = cols.find((c) => c.wd === wd);
  return anyWd ? anyWd.key : cols[0].key;
}

/**
 * @param {{
 *   sem: any,
 *   store: any,
 *   offering: any,
 *   periodObj: any,
 *   activeLessons: Array<any>,
 *   displayedActiveLessons: Array<any>,
 *   lessonAlerts: Map<string, any>,
 *   todayIso: string,
 *   filterState: any,
 *   activeLookupFilter: string,
 *   hiddenPastLessonsCount: number,
 *   tMap: Map<string, any>,
 *   isReadMode: boolean
 * }} ctx
 */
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
  isReadMode
}) {
  const cols = deriveWeekMatrixColumns(activeLessons.length > 0 ? activeLessons : displayedActiveLessons);
  const pStart = periodObj ? Number(periodObj.startWeek) : 1;
  const pEnd = periodObj ? Number(periodObj.endWeek) : 25;
  const todayWk = getIsoWeekNumber(todayIso) || 1;

  /** @type {Map<number, { week: number, specialWeekObj: any, cellsByCol: Map<string, Array<any>> }>} */
  const weekRowsMap = new Map();
  const ensureWeekRow = (wk) => {
    if (!weekRowsMap.has(wk)) {
      weekRowsMap.set(wk, {
        week: wk,
        specialWeekObj: null,
        cellsByCol: new Map(cols.map((c) => [c.key, []]))
      });
    }
    return /** @type {{ week: number, specialWeekObj: any, cellsByCol: Map<string, Array<any>> }} */ (
      weekRowsMap.get(wk)
    );
  };

  for (const les of displayedActiveLessons) {
    const wk = getIsoWeekNumber(les.date) || 99;
    const row = ensureWeekRow(wk);
    const colKey = matchColumnForLesson(les, cols);
    row.cellsByCol.get(colKey)?.push(les);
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
              const hasAnyLessonsInWeek = [...wRow.cellsByCol.values()].some((arr) => arr.length > 0);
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

              return `
                <tr class="lwm-week-row" data-matrix-wk="${wRow.week}">
                  <td class="lwm-td-wk">
                    <span class="lwm-wk-num">${wRow.week === 99 ? '—' : wRow.week}</span>
                  </td>
                  ${cols
                    .map((col) => {
                      const cellLessons = wRow.cellsByCol.get(col.key) || [];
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
  isReadMode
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
  const differsFromColTime =
    Boolean((les.time || '').trim()) &&
    String(les.time || '').trim() !== String(col.defaultTime || '').trim();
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
          <span class="lwm-date-tag">${escapeHtml(shortDate)}${differsFromColTime ? ` · kl. ${escapeHtml(les.time.replace('-', '–'))}` : ''}</span>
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
            <span>${escapeHtml(shortDate)}</span>
            ${differsFromColTime ? `<strong>kl. ${escapeHtml(les.time.replace('-', '–'))}</strong>` : ''}
          </button>
          <button type="button" class="lwm-inits-btn daycard-inits-pill btn-toggle-daycard-meta" title="Klik for at vælge underviser(e) på denne gang">${escapeHtml(compactInits)}</button>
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
                ${!isEmpty ? `<button type="button" class="status-pill ${st.cls} btn-cycle-status" data-lid="${escapeHtml(les.id)}" title="Skift status">${st.label}</button>` : ''}
                ${!isEmpty ? `<button type="button" class="daycard-tool-btn btn-bench-lesson" data-lid="${escapeHtml(les.id)}" title="Læg på Bænken">🪑</button>` : ''}
              `
              : '<span class="badge badge-bad">🚫 Aflyst</span>'
          }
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
            <textarea class="les-content hidden">${escapeHtml(les.content || '')}</textarea>
            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
          `
          : `
            <input type="text" class="les-title lwm-title-inp" value="${escapeHtml(les.title)}" placeholder="Overskrift / tema..." />
            <textarea class="les-content full-w lwm-desc-inp" rows="${contentLines}" placeholder="Indhold, aktiviteter, noter...">${escapeHtml(les.content || '')}</textarea>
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
