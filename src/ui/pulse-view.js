import { parseSongsList } from '../data/songbook-service.js';
import {
  analyzeOfferingSchedule,
  buildDateRangeColumns,
  calculatePeriodBlockCounts,
  checklistItemMatchesWeek,
  formatChecklistWeekSpanShort,
  formatDanishDate,
  formatShortDayMonth,
  generateLessonsForOffering,
  getIsoWeekNumber,
  getMasterCalendarWeekDigest,
  getWeekDatesMap,
  isLessonEffectivelyCancelled,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { getLocalTodayIso, groupDailyAgendaItems, resolveInitialDayFilter } from '../domain/daily-lookup.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { getSpecialWeeksCoveringIsoRange } from '../domain/special-week-coverage.js';
import { normalizeSpecialWeekSubTracks } from '../domain/special-week-tracks.js';
import { calculateCompliance } from '../domain/ubak-engine.js';
import { normalizeLinksArray } from './links-helper.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

// Husker valgt fokus-uge & dag-filter pr. semester (starter automatisk på aktuel uge hvis vi er midt i kurset!)
const focusWeekBySem = new Map();
/** @type {Map<string, string>} */
const dayFilterBySemWeek = new Map();
/** @type {Set<string>} */
const manuallyExpandedIds = new Set();
/** @type {Set<string>} */
const manuallyCollapsedIds = new Set();

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

const STATUS_CYCLE = ['ide', 'forespurgt', 'bekraeftet'];

function isCompactMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 768;
}

function hasRichContent(htmlStr, minChars = 25) {
  if (!htmlStr) return false;
  return htmlStr.replace(/<[^>]*>/g, '').trim().length >= minChars;
}

function resolveDefaultFocusWeek(sem, weeks, todayIso) {
  if (!weeks || weeks.length === 0) return 1;
  if (sem.startDate && sem.endDate && todayIso >= sem.startDate && todayIso <= sem.endDate) {
    const todayWk = getIsoWeekNumber(todayIso);
    if (weeks.some((w) => w.week === todayWk)) return todayWk;
  }
  const firstNormal = weeks.find((w) => w.kind === 'normal');
  return firstNormal ? firstNormal.week : weeks[0].week;
}

function isAgendaItemExpanded(itemId, defaultExpanded) {
  if (manuallyExpandedIds.has(itemId)) return true;
  if (manuallyCollapsedIds.has(itemId)) return false;
  return defaultExpanded;
}

export function renderPulseView(container, store) {
  const sem = store.getSemester();
  const user = store.currentUser;
  const isAdmin = store.isAdmin();
  const isCompact = isCompactMobileViewport();
  const weeks = sem.weeks || [];
  const todayIso = getLocalTodayIso();

  if (!focusWeekBySem.has(sem.id) || !weeks.some((w) => w.week === focusWeekBySem.get(sem.id))) {
    focusWeekBySem.set(sem.id, resolveDefaultFocusWeek(sem, weeks, todayIso));
  }
  const focusWeek = focusWeekBySem.get(sem.id);
  const focusIdx = weeks.findIndex((w) => w.week === focusWeek);
  const activeWeekObj = focusIdx >= 0 ? weeks[focusIdx] : weeks[0];
  const prevWkObj = focusIdx > 0 ? weeks[focusIdx - 1] : null;
  const nextWkObj = focusIdx >= 0 && focusIdx < weeks.length - 1 ? weeks[focusIdx + 1] : null;
  const todayWeekNum = getIsoWeekNumber(todayIso);
  const canJumpTodayWeek = Boolean(
    todayWeekNum && weeks.some((w) => w.week === todayWeekNum) && focusWeek !== todayWeekNum
  );

  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const myCourses = activeOfferings.filter((o) => (o.teachers || []).includes(user?.id));
  const mySpecialWeeks = (sem.specialWeeks || []).filter((sw) => (sw.leaders || []).includes(user?.id));
  const blockCounts = calculatePeriodBlockCounts(sem);

  // 1. BYG HANDLINGSORIENTERET NÆSTE-SKRIDT KØ (`actionItems`)
  /** @type {Array<Record<string, any>>} */
  const actionItems = [];
  const SEED_IMPORT_CUTOFF = '2026-12-23T08:00:05Z';

  for (const sw of mySpecialWeeks) {
    const mods = (sw.schedule || []).filter((b) => b.type !== 'pause');
    const missingSched = mods.length === 0;
    const missingPurpose = !hasRichContent(sw.purpose, 20);
    const missingModContent = !missingSched && !mods.some((m) => (m.content || '').trim().length > 5);

    if (missingSched || missingPurpose || missingModContent) {
      const reason = missingSched
        ? 'Mangler ugeskema / moduler'
        : missingPurpose
          ? 'Mangler kort formåls- og UBAK-beskrivelse'
          : 'Modulerne mangler kort indholdsbeskrivelse';
      actionItems.push({
        kind: 'special',
        id: sw.id,
        icon: sw.icon || '✈️',
        title: sw.title,
        badge: `Uge ${sw.week}`,
        reason,
        primaryAction: 'open_special',
        ctaLabel: missingSched ? '🗓️ Byg skema →' : '📝 Udfyld indhold →'
      });
    }
  }

  // Beregn samtidig nøgletal pr. fag til "Mine fag"-kortene
  const myCourseCards = myCourses.map((o) => {
    const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#64748b' };
    const pObj = (sem.periods || []).find((p) => p.id === o.periodId);
    const rawLes = (o.lessons || []).filter((l) => !l.archived && !l.benched);
    const { lessonAlerts } = analyzeOfferingSchedule(sem, o, rawLes, pObj);
    const activeLes = rawLes.filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
    const filledLes = activeLes.filter((l) =>
      Boolean((l.title || '').trim() || (l.content || '').trim() || l.agendaItems?.length)
    );
    const emptyCount = Math.max(0, activeLes.length - filledLes.length);

    const hasPractice =
      hasRichContent(o.practiceStory) ||
      (Array.isArray(o.practiceStories) && o.practiceStories.some((ps) => hasRichContent(ps.content)));
    const missingTexts = [];
    if (!hasRichContent(o.purpose) && !hasRichContent(o.description)) missingTexts.push('Formål');
    if (!hasRichContent(o.ubakExamples)) missingTexts.push('UBAK');
    if (o.group !== 'faelles' && !hasPractice) missingTexts.push('Praksisfortælling');

    const untouchedSinceSeed = (!o.updatedAt || o.updatedAt <= SEED_IMPORT_CUTOFF) && !o.lastReviewedAt;
    const staleAfterStart =
      sem.startDate &&
      todayIso >= sem.startDate &&
      (o.updatedAt || '') < sem.startDate &&
      (!o.lastReviewedAt || o.lastReviewedAt < sem.startDate);
    const needsSignOff =
      (untouchedSinceSeed || staleAfterStart) &&
      missingTexts.length === 0 &&
      activeLes.length > 0 &&
      filledLes.length > 0;

    if (activeLes.length === 0) {
      actionItems.push({
        kind: 'course',
        id: o.id,
        group: o.group,
        icon: '📅',
        title: o.title,
        badge: o.periodId,
        reason: 'Ingen undervisningsdatoer i planen endnu',
        primaryAction: 'autogen_dates',
        ctaLabel: '⚡ Opret datoer nu'
      });
    } else if (filledLes.length === 0) {
      actionItems.push({
        kind: 'course',
        id: o.id,
        group: o.group,
        icon: '✍️',
        title: o.title,
        badge: o.periodId,
        reason: `0 af ${activeLes.length} undervisningsgange har fået emne endnu`,
        primaryAction: 'open_course',
        ctaLabel: '✍️ Skriv første emner →'
      });
    } else if (missingTexts.length > 0) {
      actionItems.push({
        kind: 'course',
        id: o.id,
        group: o.group,
        icon: '📝',
        title: o.title,
        badge: o.periodId,
        reason: `Mangler fagbeskrivelse: ${missingTexts.join(', ')}`,
        primaryAction: 'open_course',
        ctaLabel: '📝 Udfyld tekst →'
      });
    } else if (needsSignOff) {
      actionItems.push({
        kind: 'course',
        id: o.id,
        group: o.group,
        icon: '👌',
        title: o.title,
        badge: o.periodId,
        reason: `Plan og beskrivelser er udfyldt — mangler blot din bekræftelse for ${sem.id}`,
        primaryAction: 'confirm_reviewed',
        ctaLabel: `✓ Bekræft klar til ${sem.id}`
      });
    }

    const openTodosCount = (o.todos || []).filter((t) => !t.done).length;
    const pct = activeLes.length > 0 ? Math.round((filledLes.length / activeLes.length) * 100) : 0;
    const expected = blockCounts.find((b) => b.periodId === o.periodId && b.group === o.group);

    return {
      offering: o,
      grp,
      activeCount: activeLes.length,
      filledCount: filledLes.length,
      emptyCount,
      pct,
      openTodosCount,
      missingTexts,
      expected
    };
  });

  // 2. LÆRERENS DAGLIGE PROGRAM I FOCUSWEEK (både faglektioner OG temauge-/rejsemoduler!)
  /** @type {Array<import('../types.js').DailyAgendaItem>} */
  const agendaItems = [];

  for (const o of activeOfferings) {
    const pObj = (sem.periods || []).find((p) => p.id === o.periodId);
    const rawLes = (o.lessons || []).filter((l) => !l.archived && !l.benched && l.date);
    const wkLes = rawLes.filter((l) => getIsoWeekNumber(l.date) === focusWeek);
    if (wkLes.length === 0) continue;
    const { lessonAlerts } = analyzeOfferingSchedule(sem, o, wkLes, pObj);
    const grp = FAGGRUPPER[o.group] || { color: '#64748b' };

    for (const les of wkLes) {
      const assigned = Array.isArray(les.teachers) ? les.teachers : les.teacher ? [les.teacher] : [];
      const isMine =
        assigned.includes(user?.id) ||
        assigned.includes(user?.initials) ||
        (assigned.length === 0 && (o.teachers || []).includes(user?.id));
      if (!isMine) continue;
      const alert = lessonAlerts.get(les.id);
      const isCanc = isLessonEffectivelyCancelled(les, alert);
      const cancTxt = les.cancelled ? les.cancelReason || 'Aflyst' : alert?.text || 'Skema-aflyst';
      agendaItems.push({
        id: `les::${o.id}::${les.id}`,
        kind: 'lesson',
        date: les.date,
        time: les.time || '',
        courseTitle: o.title,
        color: grp.color,
        title: les.title || '',
        content: les.content || '',
        isCancelled: isCanc,
        cancelReason: cancTxt,
        offeringId: o.id,
        group: o.group,
        lessonId: les.id,
        status: les.status || 'ide',
        ubakPct: les.ubakPct ?? o.ubakPct,
        songs: les.songs || '',
        links: normalizeLinksArray(les.links),
        agendaItems: Array.isArray(les.agendaItems) ? les.agendaItems : []
      });
    }
  }

  // Inkludér også temauge-/rejse-/særdags-moduler i fokusugen hvor læreren er tilknyttet
  const weekDatesMap = getWeekDatesMap(sem, focusWeek);
  const weekSpecials = getSpecialWeeksCoveringIsoRange(
    sem.specialWeeks || [],
    weekDatesMap.man || '',
    weekDatesMap.son || '',
    focusWeek
  );
  for (const sw of weekSpecials) {
    const isSwLeader = (sw.leaders || []).includes(user?.id);
    const subTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
    const myLedTracks = subTracks.filter((tr) => tr.leaders.includes(user?.id));
    const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
    const normCommon = cDays ? normalizeScheduleForColumns(sw.schedule || [], cDays) : sw.schedule || [];
    const colIsoMap = new Map((cDays || []).map((cd) => [cd.key, cd.isoDate]));
    const cleanSwName = sw.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, '').trim() || sw.title;

    const pushSpecialAgendaMod = (mod, labelTitle, idPrefix) => {
      if (!mod || mod.type === 'pause') return;
      const modIso = colIsoMap.get(mod.day) || weekDatesMap[mod.day] || '';
      if (!modIso) return;
      if (weekDatesMap.man && weekDatesMap.son && (modIso < weekDatesMap.man || modIso > weekDatesMap.son))
        return;
      agendaItems.push({
        id: `${idPrefix}::${sw.id}::${mod.id}`,
        kind: 'special_module',
        date: modIso,
        time: mod.start && mod.end ? `${mod.start}-${mod.end}` : mod.start || '',
        courseTitle: labelTitle,
        color: mod.color || '#2563eb',
        title: mod.title || '',
        content: mod.content || mod.note || '',
        isCancelled: false,
        specialWeekId: sw.id,
        ubakPct: mod.type === 'undervisning' ? (mod.ubakPct ?? 50) : undefined,
        songs: mod.songs || '',
        links: normalizeLinksArray(mod.links)
      });
    };

    for (const mod of normCommon) {
      if (!mod || mod.type === 'pause') continue;
      const modTeachers = Array.isArray(mod.teachers) ? mod.teachers : [];
      const inheritedOnMyTrack = myLedTracks.some((tr) => !tr.excludedCommonIds.includes(String(mod.id)));
      const isModMine =
        modTeachers.includes(user?.id) ||
        modTeachers.includes(user?.initials) ||
        (modTeachers.length === 0 && (isSwLeader || inheritedOnMyTrack));
      if (!isModMine) continue;
      const commonLabel =
        subTracks.length > 0
          ? `${sw.icon || '⭐'} ${cleanSwName} · 🌐 Fælles`
          : `${sw.icon || '⭐'} ${cleanSwName}`;
      pushSpecialAgendaMod(mod, commonLabel, 'swmod');
    }

    for (const tr of subTracks) {
      const isTrLeader = tr.leaders.includes(user?.id);
      const normTrSched = cDays ? normalizeScheduleForColumns(tr.schedule || [], cDays) : tr.schedule || [];
      for (const mod of normTrSched) {
        if (!mod || mod.type === 'pause') continue;
        const modTeachers = Array.isArray(mod.teachers) ? mod.teachers : [];
        const isModMine =
          modTeachers.includes(user?.id) ||
          modTeachers.includes(user?.initials) ||
          (modTeachers.length === 0 && (isTrLeader || (isSwLeader && tr.leaders.length === 0)));
        if (!isModMine) continue;
        pushSpecialAgendaMod(
          mod,
          `${sw.icon || '⭐'} ${cleanSwName} · ${tr.icon} ${tr.name}`,
          `swtrk::${tr.id}`
        );
      }
    }
  }

  const dayGroups = groupDailyAgendaItems(agendaItems, todayIso);
  const filterKey = `${sem.id}::${focusWeek}`;
  if (!dayFilterBySemWeek.has(filterKey)) {
    dayFilterBySemWeek.set(filterKey, resolveInitialDayFilter(dayGroups, todayIso, isCompact));
  }
  let activeDayFilter = dayFilterBySemWeek.get(filterKey) || 'all';
  if (activeDayFilter !== 'all' && !dayGroups.some((g) => g.date === activeDayFilter)) {
    activeDayFilter = 'all';
    dayFilterBySemWeek.set(filterKey, 'all');
  }

  const visibleDayGroups =
    activeDayFilter === 'all' ? dayGroups : dayGroups.filter((g) => g.date === activeDayFilter);

  // Hvad sker der ellers på skolen i focusWeek? (Årskalender-digest)
  const calDigest = getMasterCalendarWeekDigest(store.getMasterCalendar(), sem, focusWeek);

  // 3. SAMLET OPGAVE- & HUSKELISTE FOR LÆREREN (Fag-todos + Personlige tjeklistepunkter i Uge X..X+1)
  const myOpenCourseTodos = [];
  for (const o of activeOfferings) {
    const isMyCourse = (o.teachers || []).includes(user?.id);
    for (const td of o.todos || []) {
      if (td.done) continue;
      if (td.owner === user?.id || (!td.owner && isMyCourse)) {
        myOpenCourseTodos.push({ offering: o, todo: td });
      }
    }
  }
  myOpenCourseTodos.sort((a, b) => (a.todo.date || '9999').localeCompare(b.todo.date || '9999'));

  const nextWkNum = nextWkObj ? nextWkObj.week : focusWeek;
  const myChecklistTasks = (sem.checklist || []).filter(
    (x) =>
      !x.archived &&
      !x.done &&
      (checklistItemMatchesWeek(x, focusWeek) || checklistItemMatchesWeek(x, nextWkNum)) &&
      (x.owner === user?.id || (!x.owner && isAdmin))
  );

  const totalOpenTasks = myOpenCourseTodos.length + myChecklistTasks.length;

  // 4. ADMIN SKOLEOVERBLIK DATA (kun hvis Admin)
  const c = isAdmin ? calculateCompliance(sem, store.state.teachers) : null;
  const upcomingUnconfirmed = [];
  if (isAdmin) {
    for (const o of activeOfferings.filter((x) => x.group === 'faelles')) {
      for (const les of o.lessons || []) {
        if (les.archived || les.benched || !les.date || les.cancelled) continue;
        const wk = getIsoWeekNumber(les.date);
        if ((wk === focusWeek || wk === nextWkNum) && les.status !== 'bekraeftet') {
          upcomingUnconfirmed.push({ wk, offering: o, lesson: les });
        }
      }
    }
  }

  const todayGroupInWeek = dayGroups.find((g) => g.isToday) || null;

  container.innerHTML = `
    <div class="page-head pulse-page-head" style="margin-bottom:.85rem;">
      <div>
        <h1>🏠 Min Hverdag — ${escapeHtml(user?.name || '')}</h1>
        <p class="subtitle">
          ${escapeHtml(sem.title)} ·
          ${
            actionItems.length === 0
              ? `<span style="color:var(--color-ok-text);font-weight:700;">✓ Alle dine fag og uger er klar</span>`
              : `<strong>${actionItems.length} ${actionItems.length === 1 ? 'punkt' : 'punkter'}</strong> til planlægning`
          }
          ${isAdmin ? ` <span class="badge badge-info" style="margin-left:6px;">Redaktør / Admin</span>` : ''}
        </p>
      </div>
      <div class="head-actions pulse-week-nav">
        ${canJumpTodayWeek ? `<button type="button" class="btn btn-sm btn-primary" id="pulse-jump-today">📍 I dag (U${todayWeekNum})</button>` : ''}
        <button type="button" class="btn btn-sm btn-outline" id="pulse-prev-wk" ${!prevWkObj ? 'disabled' : ''}>← ${prevWkObj ? `U${prevWkObj.week}` : ''}</button>
        <select id="pulse-sel-wk" style="font-weight:700;">
          ${weeks.map((w) => `<option value="${w.week}" ${w.week === focusWeek ? 'selected' : ''}>Uge ${w.week} — ${escapeHtml(w.title.slice(0, 32))}</option>`).join('')}
        </select>
        <button type="button" class="btn btn-sm btn-outline" id="pulse-next-wk" ${!nextWkObj ? 'disabled' : ''}>${nextWkObj ? `U${nextWkObj.week}` : ''} →</button>
      </div>
    </div>

    <div class="pulse-layout">
      <!-- 1. HANDLINGSORIENTERET NÆSTE-SKRIDT BOKS (Sammenfoldet på mobil så dagens undervisning står øverst uden støj!) -->
      ${
        actionItems.length > 0
          ? `
        <details class="card collapsible-card pulse-actions-card pulse-slot-actions" ${isCompact ? '' : 'open'}>
          <summary class="collapsible-summary pulse-actions-summary">
            <div class="summary-left">
              <span class="summary-title">🎯 Planlægning: Dine næste skridt (${actionItems.length})</span>
              <span class="small muted pulse-desktop-only">Klik på knappen til højre for at løse punktet med det samme</span>
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </summary>
          <div class="collapsible-body">
            <div class="pac-list">
              ${actionItems
                .map(
                  (item) => `
                <div class="pac-row">
                  <div class="pac-info">
                    <span class="pac-icon">${escapeHtml(item.icon)}</span>
                    <div>
                      <div class="pac-title-line">
                        <strong>${escapeHtml(item.title)}</strong>
                        <span class="badge badge-neutral">${escapeHtml(item.badge)}</span>
                      </div>
                      <div class="pac-reason">${escapeHtml(item.reason)}</div>
                    </div>
                  </div>
                  <div class="pac-cta">
                    ${
                      item.primaryAction === 'autogen_dates'
                        ? `
                      <button type="button" class="btn btn-sm btn-primary btn-pulse-autogen" data-oid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                      <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">Åbn</button>
                    `
                        : item.primaryAction === 'confirm_reviewed'
                          ? `
                      <button type="button" class="btn btn-sm btn-primary btn-pulse-confirm-course" data-oid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                      <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">Tjek</button>
                    `
                          : item.primaryAction === 'open_special'
                            ? `
                      <button type="button" class="btn btn-sm btn-primary pulse-open-special" data-swid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                    `
                            : `
                      <button type="button" class="btn btn-sm btn-primary pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                    `
                    }
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        </details>
      `
          : ''
      }

      <!-- 2. HOVED-ARBEJDSFLADE: DAGENS / UGENS PROGRAM (ØVERST PÅ MOBIL!) + MINE FAG & OPGAVER -->
      <div class="two-col pulse-slot-main">
        <!-- VENSTRE: MIN UGE / DAGENS OPSLAG MED FULD LÆSBAR INDHOLDSPLAN -->
        <section class="card pulse-agenda-card">
          <div class="section-head" style="margin-bottom:.5rem;">
            <div>
              <h2 style="margin:0;">
                ${
                  activeDayFilter !== 'all'
                    ? `📍 ${escapeHtml(formatDanishDate(activeDayFilter))}${activeDayFilter === todayIso ? ' (I dag)' : ''} · Uge ${focusWeek}`
                    : `🗓️ Min uge — Uge ${focusWeek}`
                }
              </h2>
              <p class="muted small" style="margin:.15rem 0 0;">${escapeHtml(activeWeekObj?.title || '')}</p>
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="pulse-open-wk-sched">Ugeskema →</button>
          </div>

          <!-- HURTIG DAG-FILTER (I dag / Hele ugen / Enkelte dage) -->
          ${
            dayGroups.length > 0
              ? `
            <div class="pulse-day-pills" role="tablist" aria-label="Filtrér efter dag">
              <button type="button" class="pulse-day-pill ${activeDayFilter === 'all' ? 'active' : ''}" data-day-filter="all">
                Hele ugen (${agendaItems.filter((x) => !x.isCancelled).length})
              </button>
              ${dayGroups
                .map((dg) => {
                  const isAct = activeDayFilter === dg.date;
                  const tag = dg.isToday ? 'I dag' : formatDanishDate(dg.date);
                  return `
                  <button type="button" class="pulse-day-pill ${isAct ? 'active' : ''} ${dg.isToday ? 'is-today-pill' : ''}" data-day-filter="${escapeHtml(dg.date)}">
                    ${escapeHtml(tag)}${dg.isToday ? ` · ${escapeHtml(formatShortDayMonth(dg.date))}` : ''} (${dg.activeCount})
                  </button>
                `;
                })
                .join('')}
            </div>
          `
              : ''
          }

          ${
            weekSpecials.length > 0 || calDigest.vihItems.length > 0
              ? `
            <div class="pulse-week-context">
              ${weekSpecials
                .map(
                  (sw) => `
                <button type="button" class="chip chip-btn pulse-open-special pulse-ctx-special" data-swid="${escapeHtml(sw.id)}">
                  ${escapeHtml(sw.icon || '⭐')} ${escapeHtml(sw.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} →
                </button>
              `
                )
                .join('')}
              ${calDigest.vihItems
                .slice(0, 4)
                .map(
                  (it) => `
                <span class="chip pulse-ctx-cal">
                  🗓️ ${escapeHtml(it.dayLabel)}: <strong>${escapeHtml(it.title)}</strong>
                </span>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          ${
            agendaItems.length === 0
              ? `
            <div class="empty-box" style="padding:1.1rem;">
              ${
                activeWeekObj && activeWeekObj.kind !== 'normal'
                  ? `Uge ${focusWeek} er en <strong>${activeWeekObj.kind === 'rejseuge' ? '✈️ Rejseuge' : '🎭 Temauge'}</strong> (${escapeHtml(activeWeekObj.title)}).`
                  : `Ingen lektioner for dig i Uge ${focusWeek} endnu.${myCourseCards.some((mc) => mc.activeCount === 0) ? ' Åbn <strong>🎯 Dine næste skridt</strong> for at oprette dine undervisningsdatoer fra skemaet.' : ''}`
              }
            </div>
          `
              : `
            <div class="pulse-day-groups">
              ${visibleDayGroups
                .map((dg) => {
                  const autoExpandDay =
                    dg.isToday || activeDayFilter !== 'all' || (!todayGroupInWeek && dg.isNextUpcoming);
                  return `
                  <div class="pulse-day-group ${dg.isToday ? 'is-today-group' : ''}">
                    ${
                      activeDayFilter === 'all'
                        ? `
                      <div class="pulse-day-head">
                        <span class="pulse-day-title">${escapeHtml(formatDanishDate(dg.date))}</span>
                        ${dg.isToday ? '<span class="badge badge-info">I DAG</span>' : dg.isNextUpcoming ? '<span class="badge badge-ok">NÆSTE</span>' : ''}
                        <span class="small muted" style="margin-left:auto;">${dg.activeCount} ${dg.activeCount === 1 ? 'modul' : 'moduler'}</span>
                      </div>
                    `
                        : ''
                    }

                    <div class="pulse-lessons-list">
                      ${dg.items
                        .map((item) => {
                          const ag = Array.isArray(item.agendaItems) ? item.agendaItems : [];
                          const links = Array.isArray(item.links) ? item.links : [];
                          const songs = parseSongsList(item.songs);
                          const hasDetails = Boolean(
                            (item.content || '').trim() ||
                              links.length > 0 ||
                              songs.length > 0 ||
                              ag.length > 0
                          );
                          const hasTopic = Boolean(
                            (item.title || '').trim() || ag.length > 0 || (item.content || '').trim()
                          );
                          const expanded =
                            !item.isCancelled && hasTopic && isAgendaItemExpanded(item.id, autoExpandDay);
                          const stIcon =
                            item.status === 'bekraeftet' ? '✅' : item.status === 'forespurgt' ? '📩' : '💡';

                          return `
                          <article class="pulse-les-card ${item.isCancelled ? 'is-canc' : !hasTopic ? 'is-empty' : ''} ${expanded ? 'is-expanded' : ''}" data-agenda-id="${escapeHtml(item.id)}">
                            <div class="plc-top plc-toggle-head" ${!item.isCancelled && hasTopic ? `data-toggle-agenda="${escapeHtml(item.id)}"` : ''}>
                              <div class="plc-when">
                                <span class="dot" style="background:${escapeHtml(item.color)};"></span>
                                <strong class="plc-time">${escapeHtml(item.time || 'Tid ikke angivet')}</strong>
                                <span class="plc-course-name">${escapeHtml(item.courseTitle)}</span>
                              </div>
                              <div class="plc-top-right">
                                ${
                                  item.isCancelled
                                    ? `
                                  <span class="badge badge-bad">🚫 Aflyst</span>
                                `
                                    : hasTopic
                                      ? `
                                  ${
                                    item.kind === 'lesson'
                                      ? `
                                    <button type="button" class="status-pill btn-pulse-cycle-status" data-oid="${escapeHtml(item.offeringId)}" data-lid="${escapeHtml(item.lessonId)}" title="Skift status (Idé / Forespurgt / Bekræftet)">
                                      ${stIcon}
                                    </button>
                                  `
                                      : ''
                                  }
                                  <span class="plc-chevron" aria-hidden="true">${expanded ? '▾' : '▸'}</span>
                                `
                                      : '<span class="badge badge-warn">Mangler emne</span>'
                                }
                              </div>
                            </div>

                            ${
                              item.isCancelled
                                ? `
                              <div class="small muted" style="text-decoration:line-through;">${escapeHtml(item.cancelReason || 'Aflyst')}${item.title ? ` — (${escapeHtml(item.title)})` : ''}</div>
                            `
                                : hasTopic
                                  ? `
                              <div class="plc-topic-row ${hasDetails || item.kind === 'lesson' ? 'plc-toggle-head' : ''}" data-toggle-agenda="${escapeHtml(item.id)}">
                                <div class="plc-topic">
                                  ${escapeHtml(item.title || `📢 ${ag.map((a) => a.title).join(' · ')}`)}
                                </div>
                                ${
                                  !expanded &&
                                  (links.length > 0 || songs.length > 0 || (item.content || '').trim())
                                    ? `
                                  <div class="plc-mini-indicators">
                                    ${(item.content || '').trim() ? '<span class="plc-mini-ind" title="Indeholder lektionsnoter">📝</span>' : ''}
                                    ${links.length > 0 ? `<span class="plc-mini-ind">🔗 ${links.length}</span>` : ''}
                                    ${songs.length > 0 ? `<span class="plc-mini-ind">🎵 ${songs.length}</span>` : ''}
                                  </div>
                                `
                                    : ''
                                }
                              </div>

                              ${
                                expanded
                                  ? `
                                <div class="plc-detail-body">
                                  ${
                                    (item.content || '').trim()
                                      ? `
                                    <div class="plc-content-text">${escapeHtml(item.content)}</div>
                                  `
                                      : '<div class="small muted">Ingen uddybende beskrivelse noteret for denne gang.</div>'
                                  }

                                  ${
                                    ag.length > 0
                                      ? `
                                    <div class="plc-sub-block">
                                      <div class="plc-sub-label">📢 Dagsorden / orienteringer</div>
                                      <ul class="plc-agenda-list">
                                        ${ag.map((a) => `<li>${escapeHtml(a.title)}</li>`).join('')}
                                      </ul>
                                    </div>
                                  `
                                      : ''
                                  }

                                  ${
                                    links.length > 0
                                      ? `
                                    <div class="plc-sub-block">
                                      <div class="les-links-chips">
                                        ${links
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
                                    songs.length > 0
                                      ? `
                                    <div class="plc-sub-block">
                                      <div class="msong-chips">
                                        ${songs.map((s) => `<span class="msong-chip">🎵 ${escapeHtml(s)}</span>`).join('')}
                                      </div>
                                    </div>
                                  `
                                      : ''
                                  }

                                  <div class="plc-detail-foot">
                                    ${item.ubakPct !== undefined ? `<span class="badge badge-neutral">${item.ubakPct}% UBAK</span>` : '<span></span>'}
                                    ${
                                      item.kind === 'lesson'
                                        ? `
                                      <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.offeringId)}" data-lid="${escapeHtml(item.lessonId)}">
                                        Åbn i lektionsplan →
                                      </button>
                                    `
                                        : `
                                      <button type="button" class="btn btn-sm btn-outline pulse-open-special" data-swid="${escapeHtml(item.specialWeekId)}">
                                        Åbn forløb →
                                      </button>
                                    `
                                    }
                                  </div>
                                </div>
                              `
                                  : ''
                              }
                            `
                                  : `
                              <form class="plc-quick-form" data-oid="${escapeHtml(item.offeringId)}" data-lid="${escapeHtml(item.lessonId)}">
                                <input type="text" class="plc-quick-inp" placeholder="Skriv dagens emne her og tryk Enter..." />
                                <button type="submit" class="btn btn-sm btn-primary">Gem</button>
                              </form>
                            `
                            }
                          </article>
                        `;
                        })
                        .join('')}
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          `
          }
        </section>

        <!-- HØJRE: MINE FAG + MINE ÅBNE OPGAVER -->
        <div class="pulse-right-col">
          <section class="card">
            <div class="section-head" style="margin-bottom:.6rem;">
              <div>
                <h2 style="margin:0;">📚 Mine fag (${myCourseCards.length})</h2>
                <p class="muted small" style="margin:.15rem 0 0;">Tryk på et fag for at åbne lektionsplanen.</p>
              </div>
            </div>

            ${
              myCourseCards.length === 0 && mySpecialWeeks.length === 0
                ? `
              <div class="empty-box">Du er ikke koblet på nogen fag på dette semester endnu.</div>
            `
                : `
              <div class="pulse-courses-grid">
                ${myCourseCards
                  .map((mc) => {
                    const o = mc.offering;
                    return `
                    <div class="pulse-course-card">
                      <div class="pcc-top">
                        <div class="pcc-title-wrap clickable-row pulse-open-course" data-group="${escapeHtml(o.group)}" data-id="${escapeHtml(o.id)}">
                          <span class="dot" style="background:${mc.grp.color};"></span>
                          <strong>${escapeHtml(o.title)}</strong>
                          <span class="badge badge-neutral">${escapeHtml(o.periodId)}</span>
                          ${mc.openTodosCount > 0 ? `<span class="badge badge-warn" title="Åbne punkter på fagets huskeliste">✅ ${mc.openTodosCount}</span>` : ''}
                        </div>
                        ${
                          mc.activeCount === 0
                            ? `
                          <button type="button" class="btn btn-sm btn-primary btn-pulse-autogen" data-oid="${escapeHtml(o.id)}">⚡ Opret datoer</button>
                        `
                            : `
                          <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(o.group)}" data-id="${escapeHtml(o.id)}">Åbn →</button>
                        `
                        }
                      </div>
                      <div class="pcc-progress-row">
                        <div class="pcc-bar"><div class="pcc-bar-fill ${mc.pct === 100 ? 'is-full' : ''}" style="width:${mc.pct}%;"></div></div>
                        <span class="pcc-meta">
                          ${
                            mc.activeCount === 0
                              ? '0 datoer oprettet'
                              : `${mc.filledCount}/${mc.activeCount} gange har emne`
                          }
                          ${mc.missingTexts.length > 0 ? ` · <span style="color:var(--color-warn-text);">Mangler ${escapeHtml(mc.missingTexts.join('/'))}</span>` : ''}
                        </span>
                      </div>
                    </div>
                  `;
                  })
                  .join('')}

                ${mySpecialWeeks
                  .map((sw) => {
                    const modCnt = (sw.schedule || []).filter((b) => b.type !== 'pause').length;
                    return `
                    <div class="pulse-course-card is-sw-card clickable-row pulse-open-special" data-swid="${escapeHtml(sw.id)}">
                      <div class="pcc-top">
                        <div class="pcc-title-wrap">
                          <span>${escapeHtml(sw.icon || '✈️')}</span>
                          <strong>${escapeHtml(sw.title)}</strong>
                          <span class="badge badge-info">Uge ${sw.week}</span>
                        </div>
                        <span class="btn btn-sm btn-outline">${modCnt > 0 ? `${modCnt} moduler →` : 'Planlæg →'}</span>
                      </div>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            `
            }
          </section>

          <!-- SAMLET HUSKELISTE PÅ TVÆRS AF MINE FAG & UGER -->
          <section class="card">
            <div class="section-head" style="margin-bottom:.5rem;">
              <div>
                <h2 style="margin:0;">✅ Mine opgaver & huskeliste (${totalOpenTasks})</h2>
                <p class="muted small" style="margin:.15rem 0 0;">Praktiske punkter på dine fag samt dine punkter på Kalendertjeklisten i Uge ${focusWeek}–${nextWkNum}.</p>
              </div>
            </div>

            ${
              totalOpenTasks === 0
                ? `
              <div class="small muted" style="padding:.4rem 0 .65rem;">Ingen åbne huskelistepunkter lige nu ✓</div>
            `
                : `
              <div class="rev-list" style="margin-bottom:.75rem;">
                ${myOpenCourseTodos
                  .map(
                    ({ offering, todo }) => `
                  <div class="rev-row" style="padding:.42rem .55rem;">
                    <label style="display:flex;align-items:center;gap:.45rem;margin:0;cursor:pointer;flex:1;font-weight:500;">
                      <input type="checkbox" class="pulse-todo-chk" data-oid="${escapeHtml(offering.id)}" data-tid="${escapeHtml(todo.id)}" />
                      ${todo.date ? `<span class="badge badge-neutral">${escapeHtml(formatDanishDate(todo.date))}</span>` : ''}
                      <span><strong>${escapeHtml(offering.title)}:</strong> ${escapeHtml(todo.title)}</span>
                    </label>
                  </div>
                `
                  )
                  .join('')}

                ${myChecklistTasks
                  .map(
                    (item) => `
                  <div class="rev-row" style="padding:.42rem .55rem;">
                    <label style="display:flex;align-items:center;gap:.45rem;margin:0;cursor:pointer;flex:1;font-weight:500;">
                      <input type="checkbox" class="pulse-chk" data-id="${escapeHtml(item.id)}" />
                      <span class="badge badge-info">${escapeHtml(formatChecklistWeekSpanShort(item))}</span>
                      <span>${escapeHtml(item.title)}</span>
                    </label>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            }

            ${
              myCourses.length > 0
                ? `
              <form id="pulse-quick-todo-form" class="inline-form" style="padding-top:.55rem;border-top:1px solid var(--border);">
                <select name="offeringId" style="max-width:165px;font-size:.8rem;padding:.32rem .45rem;">
                  ${myCourses.map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.title)} (${escapeHtml(o.periodId)})</option>`).join('')}
                </select>
                <input type="text" name="title" placeholder="Ny hurtig huskeseddel på faget..." required style="flex:1;min-width:160px;font-size:.81rem;padding:.32rem .5rem;" />
                <button type="submit" class="btn btn-sm btn-outline">+ Tilføj</button>
              </form>
            `
                : ''
            }
          </section>
        </div>
      </div>

      <!-- 3. REDAKTØRENS / ADMINS SKOLEOVERBLIK (Sammenfoldet på mobil så der er nul støj!) -->
      ${
        isAdmin && c
          ? `
        <details class="card collapsible-card pulse-slot-admin" ${isCompact ? '' : 'open'}>
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">⚙️ Redaktørens Skoleoverblik & Styringspuls (${escapeHtml(sem.id)})</span>
              <span class="badge ${c.ubakOk && c.weeklyOk && c.overnightsOk ? 'badge-ok' : 'badge-warn'}">
                Worst-case UBAK: ${c.worstCaseUbakPct}% · Fastansatte: ${c.fastTeacherPct}%
              </span>
              ${c.missingLessons.length > 0 ? `<span class="badge badge-warn">${c.missingLessons.length} fag mangler datoer</span>` : ''}
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </summary>

          <div class="collapsible-body">
            <div class="two-col" style="margin-bottom:1rem;">
              <div>
                <h3 style="margin-top:0;">Ubekræftede fællesfag i Uge ${focusWeek}–${nextWkNum} (${upcomingUnconfirmed.length})</h3>
                ${
                  upcomingUnconfirmed.length === 0
                    ? `<p class="small muted">Alle planlagte fællesfag i uge ${focusWeek}–${nextWkNum} er bekræftet ✓</p>`
                    : `
                  <div class="rev-list">
                    ${upcomingUnconfirmed
                      .map(
                        ({ wk, offering, lesson }) => `
                      <div class="rev-row clickable-row pulse-open-course" data-group="${escapeHtml(offering.group)}" data-id="${escapeHtml(offering.id)}" data-lid="${escapeHtml(lesson.id)}">
                        <div>
                          <span class="badge badge-warn">U${wk} · ${lesson.status === 'forespurgt' ? '📩 Forespurgt' : '💡 Idé'}</span>
                          <strong>${escapeHtml(offering.title)}:</strong> ${escapeHtml(lesson.title || '(Dagsorden)')}
                        </div>
                        <span class="small muted">${escapeHtml(formatDanishDate(lesson.date))}</span>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                `
                }
              </div>

              <div>
                <h3 style="margin-top:0;">Skolens samlede status (${c.activeCourseCount} aktive fag)</h3>
                <div class="alert-list" style="margin-bottom:.65rem;">
                  <div class="alert-row ${c.ubakOk && c.weeklyOk && c.overnightsOk ? 'ok' : 'warn'}">
                    Lov- & UBAK: <strong>Worst-case ${c.worstCaseUbakPct}%</strong> · Snit ${c.avgUbakPct}% · ${c.failingWeeks.length === 0 ? 'Alle uger OK' : `${c.failingWeeks.length} uger kræver tjek`}
                  </div>
                  <div class="alert-row ${c.missingLessons.length === 0 ? 'ok' : 'warn'}">
                    Fag på skolen uden oprettede datoer: <strong>${c.missingLessons.length}</strong> af ${c.activeCourseCount}
                  </div>
                </div>
                ${
                  c.missingLessons.length > 0
                    ? `
                  <div class="chip-wrap" style="max-height:125px;overflow-y:auto;">
                    ${c.missingLessons.map((o) => `<button type="button" class="chip chip-btn pulse-open-course" data-group="${escapeHtml(o.group)}" data-id="${escapeHtml(o.id)}">${escapeHtml(o.title)} (${escapeHtml(o.periodId)})</button>`).join('')}
                  </div>
                `
                    : ''
                }
              </div>
            </div>

            <details style="border-top:1px solid var(--border);padding-top:.75rem;">
              <summary class="small" style="font-weight:700;cursor:pointer;color:var(--color-brand-700);">📐 Vis faktisk Blok- & Timeregnskab pr. periode (synkronisering af timetal) ▾</summary>
              <div class="table-wrap" style="margin-top:.6rem;">
                <table>
                  <thead>
                    <tr><th>Periode</th><th>Uger</th><th>Fagblok</th><th>Faktiske gange</th><th>Faktiske timer</th><th></th></tr>
                  </thead>
                  <tbody>
                    ${blockCounts
                      .filter((b) => b.group !== 'faelles')
                      .map((b) => {
                        const g = FAGGRUPPER[b.group] || { label: b.group, color: '#64748b' };
                        return `
                        <tr>
                          <td><strong>${escapeHtml(b.periodName)}</strong> (${escapeHtml(b.periodId)})</td>
                          <td>Uge ${b.startWeek}–${b.endWeek}</td>
                          <td><span class="dot" style="background:${g.color}"></span>${escapeHtml(g.label)}</td>
                          <td><strong>${b.sessions} gange</strong></td>
                          <td><strong>${b.hours} timer</strong></td>
                          <td>
                            <button type="button" class="btn btn-sm btn-outline btn-sync-hrs" data-pid="${escapeHtml(b.periodId)}" data-grp="${escapeHtml(b.group)}" data-hrs="${b.hours}">
                              Synkronisér ${b.hours} t. til fag
                            </button>
                          </td>
                        </tr>
                      `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </details>
      `
          : ''
      }
    </div>
  `;

  // Uge-navigation
  container.querySelector('#pulse-jump-today')?.addEventListener('click', () => {
    if (todayWeekNum) {
      focusWeekBySem.set(sem.id, todayWeekNum);
      dayFilterBySemWeek.delete(`${sem.id}::${todayWeekNum}`);
      renderPulseView(container, store);
    }
  });
  container.querySelector('#pulse-prev-wk')?.addEventListener('click', () => {
    if (prevWkObj) {
      focusWeekBySem.set(sem.id, prevWkObj.week);
      renderPulseView(container, store);
    }
  });
  container.querySelector('#pulse-next-wk')?.addEventListener('click', () => {
    if (nextWkObj) {
      focusWeekBySem.set(sem.id, nextWkObj.week);
      renderPulseView(container, store);
    }
  });
  container.querySelector('#pulse-sel-wk')?.addEventListener('change', (e) => {
    focusWeekBySem.set(sem.id, Number(/** @type {HTMLSelectElement} */ (e.target).value));
    renderPulseView(container, store);
  });

  // Dag-filter pills
  container.querySelectorAll('[data-day-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = /** @type {HTMLElement} */ (btn).dataset.dayFilter || 'all';
      dayFilterBySemWeek.set(filterKey, val);
      renderPulseView(container, store);
    });
  });

  // Fold enkelt lektion ud/ind for at læse fuld indholdsplan direkte på Hjem
  container.querySelectorAll('[data-toggle-agenda]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, form')) return;
      const agId = /** @type {HTMLElement} */ (el).dataset.toggleAgenda;
      if (!agId) return;
      const card = container.querySelector(`.pulse-les-card[data-agenda-id="${CSS.escape(agId)}"]`);
      const wasExpanded = card?.classList.contains('is-expanded');
      if (wasExpanded) {
        manuallyExpandedIds.delete(agId);
        manuallyCollapsedIds.add(agId);
      } else {
        manuallyCollapsedIds.delete(agId);
        manuallyExpandedIds.add(agId);
      }
      renderPulseView(container, store);
    });
  });

  container.querySelector('#pulse-open-wk-sched')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
  });

  // Åbn fag / direkte til specifik lektion!
  container.querySelectorAll('.pulse-open-course').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetEl = /** @type {HTMLElement} */ (el);
      const targetView = GROUP_TO_VIEW[targetEl.dataset.group || ''] || 'idraet';
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: {
            view: targetView,
            sub: targetEl.dataset.id || null,
            focusLessonId: targetEl.dataset.lid || null
          }
        })
      );
    });
  });

  container.querySelectorAll('.pulse-open-special').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetEl = /** @type {HTMLElement} */ (el);
      selectSpecialWeekInView(targetEl.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  // 1-klik: Auto-generér skemadatoer direkte fra forsiden!
  container.querySelectorAll('.btn-pulse-autogen').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const oid = /** @type {HTMLElement} */ (btn).dataset.oid;
      const off = activeOfferings.find((o) => o.id === oid);
      if (!off) return;
      const gen = generateLessonsForOffering(sem, off);
      if (gen.length === 0) {
        showToast('Ingen matchende skemablokke fundet for dette fag.');
        return;
      }
      await store.upsertLessons(
        off.id,
        [...(off.lessons || []), ...gen],
        `Oprettede ${gen.length} datoer fra forsiden`
      );
      showToast(`⚡ Oprettede ${gen.length} undervisningsdatoer på ${off.title}!`);
    });
  });

  // 1-klik: Bekræft gennemgået for semesteret
  container.querySelectorAll('.btn-pulse-confirm-course').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await store.markOfferingReviewed(/** @type {HTMLElement} */ (btn).dataset.oid);
      showToast(`✓ Faget er bekræftet klar til ${sem.id}`);
    });
  });

  // Hurtig-indtastning af emne på tom lektion direkte på forsiden!
  container.querySelectorAll('.plc-quick-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = form.querySelector('.plc-quick-inp');
      const val = (inp instanceof HTMLInputElement ? inp.value : '').trim();
      if (!val) return;
      const fEl = /** @type {HTMLElement} */ (form);
      const oid = fEl.dataset.oid;
      const lid = fEl.dataset.lid;
      const off = activeOfferings.find((o) => o.id === oid);
      if (!off) return;
      const nextLessons = (off.lessons || []).map((l) =>
        l.id === lid ? { ...l, title: val, updatedAt: new Date().toISOString() } : l
      );
      await store.autoSaveOffering(oid, { lessons: nextLessons }, `Skrev emne fra forsiden: ${val}`, false);
      showToast(`✓ Gemte "${val}" på ${off.title}`);
    });
  });

  // Skift status (Idé -> Forespurgt -> Bekræftet) direkte på forsiden
  container.querySelectorAll('.btn-pulse-cycle-status').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bEl = /** @type {HTMLElement} */ (btn);
      const off = activeOfferings.find((o) => o.id === bEl.dataset.oid);
      if (!off) return;
      const nextLessons = (off.lessons || []).map((l) => {
        if (l.id !== bEl.dataset.lid) return l;
        const idx = STATUS_CYCLE.indexOf(l.status || 'ide');
        return { ...l, status: STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length] };
      });
      await store.upsertLessons(off.id, nextLessons, 'Opdaterede status fra forsiden');
    });
  });

  // Opgaver & Huskeliste
  container.querySelectorAll('.pulse-todo-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      const cEl = /** @type {HTMLElement} */ (chk);
      store.toggleCourseTodo(cEl.dataset.oid, cEl.dataset.tid);
    });
  });

  container.querySelector('#pulse-quick-todo-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const oid = fdStr(fd, 'offeringId');
    const title = (fdStr(fd, 'title') || '').trim();
    if (!oid || !title) return;
    await store.addCourseTodo(oid, { title, owner: user?.id || '' });
    showToast('✅ Tilføjet til fagets huskeliste');
  });

  container.querySelectorAll('.pulse-chk').forEach((chk) => {
    chk.addEventListener('change', (e) =>
      store.toggleChecklistItem(/** @type {HTMLElement} */ (e.target).dataset.id)
    );
  });

  container.querySelectorAll('.btn-sync-hrs').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { pid, grp, hrs } = /** @type {HTMLElement} */ (btn).dataset;
      await store.syncGroupPlannedHours(pid, grp, Number(hrs));
      showToast(`Opdaterede timetal til ${hrs} t. på alle fag i ${pid}`);
    });
  });
}
