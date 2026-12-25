/**
 * Ren domænelogik til dagligt opslag på mobil og desktop (3-lags arkitektur: src/domain/).
 * - Finder dagens eller næste kommende undervisningsdag i en uge.
 * - Grupperer dagens lektioner og temauge-moduler kronologisk pr. dato.
 * - Udpeger den præcise "I dag / Næste gang"-lektion på et fags lektionsplan.
 */

/**
 * Returnerer lokal dagsdato som YYYY-MM-DD (undgår UTC-forskydning omkring midnat i dansk tidszone).
 * @param {Date} [nowDate]
 * @returns {string}
 */
export function getLocalTodayIso(nowDate = new Date()) {
  const dt = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normaliserer klokkeslæt til sorterbar HH:MM streng.
 * @param {string | undefined | null} timeStr
 * @returns {string}
 */
function normalizeSortableTime(timeStr) {
  const raw = String(timeStr || '')
    .trim()
    .replace('.', ':');
  const m = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (!m) return '99:99';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/**
 * Grupperer en uges lektioner og evt. specialuge-moduler efter ISO-dato i kronologisk orden.
 * @param {Array<import('../types.js').DailyAgendaItem>} items
 * @param {string} todayIso
 * @returns {Array<import('../types.js').DailyAgendaGroup>}
 */
export function groupDailyAgendaItems(items, todayIso) {
  const sorted = [...(items || [])]
    .filter((it) => it && it.date)
    .sort((a, b) => {
      const cmpDate = String(a.date).localeCompare(String(b.date));
      if (cmpDate !== 0) return cmpDate;
      return normalizeSortableTime(a.time).localeCompare(normalizeSortableTime(b.time));
    });

  /** @type {Map<string, import('../types.js').DailyAgendaGroup>} */
  const byDate = new Map();
  for (const it of sorted) {
    let grp = byDate.get(it.date);
    if (!grp) {
      grp = {
        date: it.date,
        isToday: it.date === todayIso,
        isPast: Boolean(todayIso && it.date < todayIso),
        isNextUpcoming: false,
        activeCount: 0,
        cancelledCount: 0,
        items: []
      };
      byDate.set(it.date, grp);
    }
    grp.items.push(it);
    if (it.isCancelled) grp.cancelledCount += 1;
    else grp.activeCount += 1;
  }

  const groups = [...byDate.values()];
  const hasToday = groups.some((g) => g.isToday);
  if (!hasToday && todayIso) {
    const nextGrp =
      groups.find((g) => g.date > todayIso && g.activeCount > 0) || groups.find((g) => g.date > todayIso);
    if (nextGrp) nextGrp.isNextUpcoming = true;
  }

  return groups;
}

/**
 * Vælger det bedste standard dag-filter på Hjem:
 * - På desktop vises hele ugen ('all').
 * - På mobil fokuseres direkte på 'today' (hvis der er program i dag),
 *   ellers den næste kommende undervisningsdag i ugen, ellers 'all'.
 *
 * @param {Array<import('../types.js').DailyAgendaGroup>} dayGroups
 * @param {string} todayIso
 * @param {boolean} isCompactViewport
 * @returns {string} 'all' eller en konkret ISO-dato (YYYY-MM-DD)
 */
export function resolveInitialDayFilter(dayGroups, todayIso, isCompactViewport) {
  if (!isCompactViewport || !Array.isArray(dayGroups) || dayGroups.length === 0) {
    return 'all';
  }
  const todayGrp = dayGroups.find((g) => g.date === todayIso);
  if (todayGrp) return todayGrp.date;

  const nextGrp = dayGroups.find((g) => g.isNextUpcoming);
  if (nextGrp) return nextGrp.date;

  return 'all';
}

/**
 * Finder dagens eller næste kommende aktive lektion i et fags lektionsplan.
 * Bruges til fremhævning og 1-tryk "📍 Hop til i dag / næste gang" på mobil og desktop.
 *
 * @param {Array<any>} lessons
 * @param {string} todayIso
 * @param {Set<string> | null} [cancelledIds]
 * @returns {{ lessonId: string, kind: 'today' | 'next' | 'last', date: string } | null}
 */
export function findFocusLessonInCourse(lessons, todayIso, cancelledIds = null) {
  const cancSet = cancelledIds instanceof Set ? cancelledIds : new Set();
  const active = [...(lessons || [])]
    .filter((l) => l && !l.archived && !l.benched && !l.cancelled && !cancSet.has(l.id) && l.date)
    .sort(
      (a, b) =>
        String(a.date).localeCompare(String(b.date)) ||
        normalizeSortableTime(a.time).localeCompare(normalizeSortableTime(b.time))
    );

  if (active.length === 0) return null;

  const todayMatch = active.find((l) => l.date === todayIso);
  if (todayMatch) {
    return { lessonId: todayMatch.id, kind: 'today', date: todayMatch.date };
  }

  const nextMatch = active.find((l) => l.date > todayIso);
  if (nextMatch) {
    return { lessonId: nextMatch.id, kind: 'next', date: nextMatch.date };
  }

  const last = active[active.length - 1];
  return { lessonId: last.id, kind: 'last', date: last.date };
}

/**
 * Filtrerer en lektionsplan til mobilens kompakte visning ('upcoming' | 'all' | 'filled').
 * Hvis alle datoer ligger i fortiden (fx et afsluttet fag), falder 'upcoming' automatisk tilbage til alle
 * så listen aldrig fremstår tom.
 *
 * @param {Array<any>} lessons
 * @param {'upcoming' | 'all' | 'filled'} filterMode
 * @param {string} todayIso
 * @param {Set<string> | null} [cancelledIds]
 * @returns {{ visible: Array<any>, hiddenPastCount: number }}
 */
export function filterCourseLessonsForLookup(lessons, filterMode, todayIso, cancelledIds = null) {
  const list = Array.isArray(lessons) ? lessons : [];
  const cancSet = cancelledIds instanceof Set ? cancelledIds : new Set();

  if (filterMode === 'filled') {
    const filled = list.filter((l) => {
      if (!l || l.cancelled || cancSet.has(l.id)) return false;
      return Boolean(
        String(l.title || '').trim() ||
          String(l.content || '').trim() ||
          String(l.songs || '').trim() ||
          (Array.isArray(l.links) && l.links.length > 0) ||
          (Array.isArray(l.agendaItems) && l.agendaItems.length > 0)
      );
    });
    return { visible: filled, hiddenPastCount: 0 };
  }

  if (filterMode === 'upcoming' && todayIso) {
    const upcoming = list.filter((l) => !l?.date || l.date >= todayIso);
    const pastCount = list.length - upcoming.length;
    if (upcoming.length > 0) {
      return { visible: upcoming, hiddenPastCount: pastCount };
    }
  }

  return { visible: list, hiddenPastCount: 0 };
}
