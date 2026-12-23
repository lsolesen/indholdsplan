import { FAGGRUPPER } from '../data/faggrupper.js';
import {
  getIsoWeekNumber,
  formatDanishDate,
  calculatePeriodBlockCounts,
  checklistItemMatchesWeek,
  formatChecklistWeekSpanShort,
  generateLessonsForOffering,
  analyzeOfferingSchedule,
  isLessonEffectivelyCancelled,
  getMasterCalendarWeekDigest
} from '../services/calendar-engine.js';
import { calculateCompliance } from '../services/ubak-engine.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, showToast } from './utils.js';

// Husker valgt fokus-uge pr. semester (og starter automatisk på aktuel uge hvis vi er midt i kurset!)
const focusWeekBySem = new Map();

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

const STATUS_CYCLE = ['ide', 'forespurgt', 'bekraeftet'];

function hasRichContent(htmlStr, minChars = 25) {
  if (!htmlStr) return false;
  return htmlStr.replace(/<[^>]*>/g, '').trim().length >= minChars;
}

function resolveDefaultFocusWeek(sem, weeks) {
  if (!weeks || weeks.length === 0) return 1;
  const todayIso = new Date().toISOString().slice(0, 10);
  if (sem.startDate && sem.endDate && todayIso >= sem.startDate && todayIso <= sem.endDate) {
    const todayWk = getIsoWeekNumber(todayIso);
    if (weeks.some(w => w.week === todayWk)) return todayWk;
  }
  const firstNormal = weeks.find(w => w.kind === 'normal');
  return firstNormal ? firstNormal.week : weeks[0].week;
}

export function renderPulseView(container, store) {
  const sem = store.getSemester();
  const user = store.currentUser;
  const isAdmin = store.isAdmin();
  const weeks = sem.weeks || [];

  if (!focusWeekBySem.has(sem.id) || !weeks.some(w => w.week === focusWeekBySem.get(sem.id))) {
    focusWeekBySem.set(sem.id, resolveDefaultFocusWeek(sem, weeks));
  }
  let focusWeek = focusWeekBySem.get(sem.id);
  const focusIdx = weeks.findIndex(w => w.week === focusWeek);
  const activeWeekObj = focusIdx >= 0 ? weeks[focusIdx] : weeks[0];
  const prevWkObj = focusIdx > 0 ? weeks[focusIdx - 1] : null;
  const nextWkObj = (focusIdx >= 0 && focusIdx < weeks.length - 1) ? weeks[focusIdx + 1] : null;

  const activeOfferings = (sem.offerings || []).filter(o => !o.archived);
  const myCourses = activeOfferings.filter(o => (o.teachers || []).includes(user?.id));
  const mySpecialWeeks = (sem.specialWeeks || []).filter(sw => (sw.leaders || []).includes(user?.id));
  const blockCounts = calculatePeriodBlockCounts(sem);

  // 1. BYG HANDLINGSORIENTERET NÆSTE-SKRIDT KØ (`actionItems`)
  const actionItems = [];
  const SEED_IMPORT_CUTOFF = '2026-12-23T08:00:05Z';
  const todayIso = new Date().toISOString().slice(0, 10);

  for (const sw of mySpecialWeeks) {
    const mods = (sw.schedule || []).filter(b => b.type !== 'pause');
    const missingSched = mods.length === 0;
    const missingPurpose = !hasRichContent(sw.purpose, 20);
    const missingModContent = !missingSched && !mods.some(m => (m.content || '').trim().length > 5);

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
  const myCourseCards = myCourses.map(o => {
    const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#64748b' };
    const pObj = (sem.periods || []).find(p => p.id === o.periodId);
    const rawLes = (o.lessons || []).filter(l => !l.archived && !l.benched);
    const { lessonAlerts } = analyzeOfferingSchedule(sem, o, rawLes, pObj);
    const activeLes = rawLes.filter(l => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
    const filledLes = activeLes.filter(l => Boolean((l.title || '').trim() || (l.content || '').trim() || (l.agendaItems?.length)));
    const emptyCount = Math.max(0, activeLes.length - filledLes.length);

    const hasPractice = hasRichContent(o.practiceStory) || (Array.isArray(o.practiceStories) && o.practiceStories.some(ps => hasRichContent(ps.content)));
    const missingTexts = [];
    if (!hasRichContent(o.purpose) && !hasRichContent(o.description)) missingTexts.push('Formål');
    if (!hasRichContent(o.ubakExamples)) missingTexts.push('UBAK');
    if (o.group !== 'faelles' && !hasPractice) missingTexts.push('Praksisfortælling');

    const untouchedSinceSeed = (!o.updatedAt || o.updatedAt <= SEED_IMPORT_CUTOFF) && !o.lastReviewedAt;
    const staleAfterStart = sem.startDate && todayIso >= sem.startDate && (o.updatedAt || '') < sem.startDate && (!o.lastReviewedAt || o.lastReviewedAt < sem.startDate);
    const needsSignOff = (untouchedSinceSeed || staleAfterStart) && missingTexts.length === 0 && activeLes.length > 0 && filledLes.length > 0;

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

    const openTodosCount = (o.todos || []).filter(t => !t.done).length;
    const pct = activeLes.length > 0 ? Math.round((filledLes.length / activeLes.length) * 100) : 0;
    const expected = blockCounts.find(b => b.periodId === o.periodId && b.group === o.group);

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

  // 2. LÆRERENS UNDERVISNING I FOCUSWEEK (inkl. effektiv skema-aflysning & hurtig-indtastning på tomme datoer!)
  const myWeekLessons = [];
  for (const o of activeOfferings) {
    const pObj = (sem.periods || []).find(p => p.id === o.periodId);
    const rawLes = (o.lessons || []).filter(l => !l.archived && !l.benched && l.date);
    const wkLes = rawLes.filter(l => getIsoWeekNumber(l.date) === focusWeek);
    if (wkLes.length === 0) continue;
    const { lessonAlerts } = analyzeOfferingSchedule(sem, o, wkLes, pObj);

    for (const les of wkLes) {
      const assigned = Array.isArray(les.teachers) ? les.teachers : (les.teacher ? [les.teacher] : []);
      const isMine = assigned.includes(user?.id) || assigned.includes(user?.initials) || (assigned.length === 0 && (o.teachers || []).includes(user?.id));
      if (!isMine) continue;
      const alert = lessonAlerts.get(les.id);
      const isCanc = isLessonEffectivelyCancelled(les, alert);
      const cancTxt = les.cancelled ? (les.cancelReason || 'Aflyst') : (alert?.text || 'Skema-aflyst');
      myWeekLessons.push({ offering: o, lesson: les, isCanc, cancTxt });
    }
  }
  myWeekLessons.sort((a, b) => `${a.lesson.date}-${a.lesson.time}`.localeCompare(`${b.lesson.date}-${b.lesson.time}`));

  // Hvad sker der ellers på skolen i focusWeek? (Årskalender-digest + Specialuger i ugen)
  const calDigest = getMasterCalendarWeekDigest(store.getMasterCalendar(), sem, focusWeek);
  const weekSpecials = (sem.specialWeeks || []).filter(sw => sw.week === focusWeek);

  // 3. SAMLET OPGAVE- & HUSKELISTE FOR LÆREREN (Fag-todos + Personlige tjeklistepunkter i Uge X..X+1)
  const myOpenCourseTodos = [];
  for (const o of activeOfferings) {
    const isMyCourse = (o.teachers || []).includes(user?.id);
    for (const td of (o.todos || [])) {
      if (td.done) continue;
      if (td.owner === user?.id || (!td.owner && isMyCourse)) {
        myOpenCourseTodos.push({ offering: o, todo: td });
      }
    }
  }
  myOpenCourseTodos.sort((a, b) => (a.todo.date || '9999').localeCompare(b.todo.date || '9999'));

  const nextWkNum = nextWkObj ? nextWkObj.week : focusWeek;
  const myChecklistTasks = (sem.checklist || []).filter(x =>
    !x.archived && !x.done &&
    (checklistItemMatchesWeek(x, focusWeek) || checklistItemMatchesWeek(x, nextWkNum)) &&
    (x.owner === user?.id || (!x.owner && isAdmin))
  );

  const totalOpenTasks = myOpenCourseTodos.length + myChecklistTasks.length;

  // 4. ADMIN SKOLEOVERBLIK DATA (kun hvis Admin)
  const c = isAdmin ? calculateCompliance(sem, store.state.teachers) : null;
  const upcomingUnconfirmed = [];
  if (isAdmin) {
    for (const o of activeOfferings.filter(x => x.group === 'faelles')) {
      for (const les of (o.lessons || [])) {
        if (les.archived || les.benched || !les.date || les.cancelled) continue;
        const wk = getIsoWeekNumber(les.date);
        if ((wk === focusWeek || wk === nextWkNum) && les.status !== 'bekraeftet') {
          upcomingUnconfirmed.push({ wk, offering: o, lesson: les });
        }
      }
    }
  }

  container.innerHTML = `
    <div class="page-head" style="margin-bottom:1rem;">
      <div>
        <h1>🏠 Min Hverdag — ${escapeHtml(user?.name || '')}</h1>
        <p class="subtitle">
          ${escapeHtml(sem.title)} ·
          ${actionItems.length === 0
            ? `<span style="color:#059669;font-weight:700;">✓ Alle dine fag og uger er klar</span>`
            : `<strong>${actionItems.length} ${actionItems.length === 1 ? 'punkt' : 'punkter'}</strong> venter på dig`}
          ${isAdmin ? ` <span class="badge badge-info" style="margin-left:6px;">Redaktør / Admin</span>` : ''}
        </p>
      </div>
      <div class="head-actions">
        <button class="btn btn-sm btn-outline" id="pulse-prev-wk" ${!prevWkObj ? 'disabled' : ''}>← ${prevWkObj ? `Uge ${prevWkObj.week}` : ''}</button>
        <select id="pulse-sel-wk" style="font-weight:700;">
          ${weeks.map(w => `<option value="${w.week}" ${w.week === focusWeek ? 'selected' : ''}>Uge ${w.week} — ${escapeHtml(w.title.slice(0, 34))}</option>`).join('')}
        </select>
        <button class="btn btn-sm btn-outline" id="pulse-next-wk" ${!nextWkObj ? 'disabled' : ''}>${nextWkObj ? `Uge ${nextWkObj.week}` : ''} →</button>
      </div>
    </div>

    <!-- 1. HANDLINGSORIENTERET NÆSTE-SKRIDT BOKS (Kun hvis der er noget konkret at gøre!) -->
    ${actionItems.length > 0 ? `
      <section class="card pulse-actions-card" style="margin-bottom:1.15rem;">
        <div class="pac-head">
          <strong>🎯 Dine næste skridt (${actionItems.length})</strong>
          <span class="small muted">Klik direkte på knappen til højre for at løse punktet med det samme</span>
        </div>
        <div class="pac-list">
          ${actionItems.map(item => `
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
                ${item.primaryAction === 'autogen_dates' ? `
                  <button type="button" class="btn btn-sm btn-primary btn-pulse-autogen" data-oid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                  <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">Åbn</button>
                ` : item.primaryAction === 'confirm_reviewed' ? `
                  <button type="button" class="btn btn-sm btn-primary btn-pulse-confirm-course" data-oid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                  <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">Tjek</button>
                ` : item.primaryAction === 'open_special' ? `
                  <button type="button" class="btn btn-sm btn-primary pulse-open-special" data-swid="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                ` : `
                  <button type="button" class="btn btn-sm btn-primary pulse-open-course" data-group="${escapeHtml(item.group)}" data-id="${escapeHtml(item.id)}">${escapeHtml(item.ctaLabel)}</button>
                `}
              </div>
            </div>
          `).join('')}
        </div>
      </section>
    ` : ''}

    <!-- 2. HOVED-ARBEJDSFLADE: MIN UGE (VENSTRE) + MINE FAG & OPGAVER (HØJRE) -->
    <div class="two-col" style="margin-bottom:1.25rem;">
      <!-- VENSTRE: MIN UGE & HURTIG-PLANLÆGNING -->
      <section class="card">
        <div class="section-head" style="margin-bottom:.55rem;">
          <div>
            <h2 style="margin:0;">🗓️ Min uge — Uge ${focusWeek}</h2>
            <p class="muted small" style="margin:.15rem 0 0;">${escapeHtml(activeWeekObj?.title || '')}</p>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="pulse-open-wk-sched">Se ugeskema →</button>
        </div>

        ${(weekSpecials.length > 0 || calDigest.vihItems.length > 0) ? `
          <div class="pulse-week-context">
            ${weekSpecials.map(sw => `
              <button type="button" class="chip chip-btn pulse-open-special" style="margin:0;background:#fffbeb;border-color:#fde68a;color:#92400e;font-weight:700;" data-swid="${escapeHtml(sw.id)}">
                ${escapeHtml(sw.icon || '⭐')} ${escapeHtml(sw.title.replace(/^Uge\\s*\\d+\\s*[—–-]\\s*/i, ''))} →
              </button>
            `).join('')}
            ${calDigest.vihItems.slice(0, 4).map(it => `
              <span class="chip" style="margin:0;font-size:.75rem;background:#eff6ff;color:#1e40af;">
                🗓️ ${escapeHtml(it.dayLabel)}: <strong>${escapeHtml(it.title)}</strong>
              </span>
            `).join('')}
          </div>
        ` : ''}

        ${myWeekLessons.length === 0 ? `
          <div class="empty-box" style="padding:1.1rem;">
            ${activeWeekObj && activeWeekObj.kind !== 'normal'
              ? `Uge ${focusWeek} er en <strong>${activeWeekObj.kind === 'rejseuge' ? '✈️ Rejseuge' : '🎭 Temauge'}</strong> (${escapeHtml(activeWeekObj.title)}).`
              : `Ingen lektioner for dig i Uge ${focusWeek} endnu.${myCourseCards.some(mc => mc.activeCount === 0) ? ' Klik <strong>⚡ Opret datoer nu</strong> øverst for at hente dine undervisningsdatoer fra skemaet.' : ''}`}
          </div>
        ` : `
          <div class="pulse-lessons-list">
            ${myWeekLessons.map(({ offering, lesson, isCanc, cancTxt }) => {
              const grp = FAGGRUPPER[offering.group] || { color: '#64748b' };
              const ag = Array.isArray(lesson.agendaItems) ? lesson.agendaItems : [];
              const hasTopic = Boolean((lesson.title || '').trim() || ag.length > 0);
              const stIcon = lesson.status === 'bekraeftet' ? '✅' : lesson.status === 'forespurgt' ? '📩' : '💡';

              return `
                <div class="pulse-les-card ${isCanc ? 'is-canc' : !hasTopic ? 'is-empty' : ''}">
                  <div class="plc-top">
                    <div class="plc-when">
                      <span class="dot" style="background:${grp.color};"></span>
                      <strong>${escapeHtml(formatDanishDate(lesson.date))}</strong>
                      <span class="muted">${escapeHtml(lesson.time || '')}</span>
                      <button type="button" class="btn-link-inline pulse-open-course" data-group="${escapeHtml(offering.group)}" data-id="${escapeHtml(offering.id)}">
                        ${escapeHtml(offering.title)}
                      </button>
                    </div>
                    <div>
                      ${isCanc ? `
                        <span class="badge badge-bad">🚫 Aflyst</span>
                      ` : hasTopic ? `
                        <button type="button" class="status-pill btn-pulse-cycle-status" data-oid="${escapeHtml(offering.id)}" data-lid="${escapeHtml(lesson.id)}" title="Klik for at skifte status (Idé / Forespurgt / Bekræftet)">
                          ${stIcon}
                        </button>
                      ` : `<span class="badge badge-warn">Mangler emne</span>`}
                    </div>
                  </div>

                  ${isCanc ? `
                    <div class="small muted" style="text-decoration:line-through;">${escapeHtml(cancTxt)}${lesson.title ? ` — (${escapeHtml(lesson.title)})` : ''}</div>
                  ` : hasTopic ? `
                    <div class="plc-topic clickable-row pulse-open-course" data-group="${escapeHtml(offering.group)}" data-id="${escapeHtml(offering.id)}">
                      ${escapeHtml(lesson.title || `📢 ${ag.map(a => a.title).join(' · ')}`)}
                    </div>
                  ` : `
                    <form class="plc-quick-form" data-oid="${escapeHtml(offering.id)}" data-lid="${escapeHtml(lesson.id)}">
                      <input type="text" class="plc-quick-inp" placeholder="Skriv dagens emne her og tryk Enter..." />
                      <button type="submit" class="btn btn-sm btn-primary">Gem</button>
                    </form>
                  `}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>

      <!-- HØJRE: MINE FAG (MED FREMSKRIDTSBAR) + MINE ÅBNE OPGAVER -->
      <div style="display:flex;flex-direction:column;gap:1.15rem;">
        <section class="card">
          <div class="section-head" style="margin-bottom:.6rem;">
            <div>
              <h2 style="margin:0;">📚 Mine fag (${myCourseCards.length})</h2>
              <p class="muted small" style="margin:.15rem 0 0;">Status på lektionsplaner og fagbeskrivelser.</p>
            </div>
          </div>

          ${myCourseCards.length === 0 && mySpecialWeeks.length === 0 ? `
            <div class="empty-box">Du er ikke koblet på nogen fag på dette semester endnu.</div>
          ` : `
            <div class="pulse-courses-grid">
              ${myCourseCards.map(mc => {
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
                      ${mc.activeCount === 0 ? `
                        <button type="button" class="btn btn-sm btn-primary btn-pulse-autogen" data-oid="${escapeHtml(o.id)}">⚡ Opret datoer</button>
                      ` : `
                        <button type="button" class="btn btn-sm btn-outline pulse-open-course" data-group="${escapeHtml(o.group)}" data-id="${escapeHtml(o.id)}">Åbn →</button>
                      `}
                    </div>
                    <div class="pcc-progress-row">
                      <div class="pcc-bar"><div class="pcc-bar-fill ${mc.pct === 100 ? 'is-full' : ''}" style="width:${mc.pct}%;"></div></div>
                      <span class="pcc-meta">
                        ${mc.activeCount === 0
                          ? '0 datoer oprettet'
                          : `${mc.filledCount}/${mc.activeCount} gange har emne`}
                        ${mc.missingTexts.length > 0 ? ` · <span style="color:#b45309;">Mangler ${escapeHtml(mc.missingTexts.join('/'))}</span>` : ''}
                      </span>
                    </div>
                  </div>
                `;
              }).join('')}

              ${mySpecialWeeks.map(sw => {
                const modCnt = (sw.schedule || []).filter(b => b.type !== 'pause').length;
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
              }).join('')}
            </div>
          `}
        </section>

        <!-- SAMLET HUSKELISTE PÅ TVÆRS AF MINE FAG & UGER -->
        <section class="card">
          <div class="section-head" style="margin-bottom:.5rem;">
            <div>
              <h2 style="margin:0;">✅ Mine opgaver & huskeliste (${totalOpenTasks})</h2>
              <p class="muted small" style="margin:.15rem 0 0;">Praktiske punkter på dine fag samt dine punkter på Kalendertjeklisten i Uge ${focusWeek}–${nextWkNum}.</p>
            </div>
          </div>

          ${totalOpenTasks === 0 ? `
            <div class="small muted" style="padding:.4rem 0 .65rem;">Ingen åbne huskelistepunkter lige nu ✓</div>
          ` : `
            <div class="rev-list" style="margin-bottom:.75rem;">
              ${myOpenCourseTodos.map(({ offering, todo }) => `
                <div class="rev-row" style="padding:.42rem .55rem;">
                  <label style="display:flex;align-items:center;gap:.45rem;margin:0;cursor:pointer;flex:1;font-weight:500;">
                    <input type="checkbox" class="pulse-todo-chk" data-oid="${escapeHtml(offering.id)}" data-tid="${escapeHtml(todo.id)}" />
                    ${todo.date ? `<span class="badge badge-neutral">${escapeHtml(formatDanishDate(todo.date))}</span>` : ''}
                    <span><strong>${escapeHtml(offering.title)}:</strong> ${escapeHtml(todo.title)}</span>
                  </label>
                </div>
              `).join('')}

              ${myChecklistTasks.map(item => `
                <div class="rev-row" style="padding:.42rem .55rem;">
                  <label style="display:flex;align-items:center;gap:.45rem;margin:0;cursor:pointer;flex:1;font-weight:500;">
                    <input type="checkbox" class="pulse-chk" data-id="${escapeHtml(item.id)}" />
                    <span class="badge badge-info">${escapeHtml(formatChecklistWeekSpanShort(item))}</span>
                    <span>${escapeHtml(item.title)}</span>
                  </label>
                </div>
              `).join('')}
            </div>
          `}

          ${myCourses.length > 0 ? `
            <form id="pulse-quick-todo-form" class="inline-form" style="padding-top:.55rem;border-top:1px solid var(--border);">
              <select name="offeringId" style="max-width:165px;font-size:.8rem;padding:.32rem .45rem;">
                ${myCourses.map(o => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.title)} (${escapeHtml(o.periodId)})</option>`).join('')}
              </select>
              <input type="text" name="title" placeholder="Ny hurtig huskeseddel på faget..." required style="flex:1;min-width:160px;font-size:.81rem;padding:.32rem .5rem;" />
              <button type="submit" class="btn btn-sm btn-outline">+ Tilføj</button>
            </form>
          ` : ''}
        </section>
      </div>
    </div>

    <!-- 3. REDAKTØRENS / ADMINS SKOLEOVERBLIK (Samlet og roligt nederst så forsiden forbliver ren!) -->
    ${isAdmin && c ? `
      <details class="card collapsible-card" open>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">⚙️ Redaktørens Skoleoverblik & Styringspuls (${escapeHtml(sem.id)})</span>
            <span class="badge ${c.ubakOk && c.weeklyOk && c.overnightsOk ? 'badge-ok' : 'badge-warn'}">
              Worst-case UBAK: ${c.worstCaseUbakPct}% · Fastansatte: ${c.fastTeacherPct}%
            </span>
            ${c.missingLessons.length > 0 ? `<span class="badge badge-warn">${c.missingLessons.length} fag på skolen mangler datoer</span>` : ''}
          </div>
          <span class="summary-toggle-label">Vis / Skjul ▾</span>
        </summary>

        <div class="collapsible-body">
          <div class="two-col" style="margin-bottom:1rem;">
            <div>
              <h3 style="margin-top:0;">Ubekræftede fællesfag i Uge ${focusWeek}–${nextWkNum} (${upcomingUnconfirmed.length})</h3>
              ${upcomingUnconfirmed.length === 0 ? `<p class="small muted">Alle planlagte fællesfag i uge ${focusWeek}–${nextWkNum} er bekræftet ✓</p>` : `
                <div class="rev-list">
                  ${upcomingUnconfirmed.map(({ wk, offering, lesson }) => `
                    <div class="rev-row clickable-row pulse-open-course" data-group="${escapeHtml(offering.group)}" data-id="${escapeHtml(offering.id)}">
                      <div>
                        <span class="badge badge-warn">U${wk} · ${lesson.status === 'forespurgt' ? '📩 Forespurgt' : '💡 Idé'}</span>
                        <strong>${escapeHtml(offering.title)}:</strong> ${escapeHtml(lesson.title || '(Dagsorden)')}
                      </div>
                      <span class="small muted">${escapeHtml(formatDanishDate(lesson.date))}</span>
                    </div>
                  `).join('')}
                </div>
              `}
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
              ${c.missingLessons.length > 0 ? `
                <div class="chip-wrap" style="max-height:125px;overflow-y:auto;">
                  ${c.missingLessons.map(o => `<button type="button" class="chip chip-btn pulse-open-course" data-group="${escapeHtml(o.group)}" data-id="${escapeHtml(o.id)}">${escapeHtml(o.title)} (${escapeHtml(o.periodId)})</button>`).join('')}
                </div>
              ` : ''}
            </div>
          </div>

          <details style="border-top:1px solid var(--border);padding-top:.75rem;">
            <summary class="small" style="font-weight:700;cursor:pointer;color:#1e40af;">📐 Vis faktisk Blok- & Timeregnskab pr. periode (synkronisering af timetal) ▾</summary>
            <div class="table-wrap" style="margin-top:.6rem;">
              <table>
                <thead>
                  <tr><th>Periode</th><th>Uger</th><th>Fagblok</th><th>Faktiske gange</th><th>Faktiske timer</th><th></th></tr>
                </thead>
                <tbody>
                  ${blockCounts.filter(b => b.group !== 'faelles').map(b => {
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
                  }).join('')}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </details>
    ` : ''}
  `;

  // Uge-navigation
  container.querySelector('#pulse-prev-wk')?.addEventListener('click', () => {
    if (prevWkObj) { focusWeekBySem.set(sem.id, prevWkObj.week); renderPulseView(container, store); }
  });
  container.querySelector('#pulse-next-wk')?.addEventListener('click', () => {
    if (nextWkObj) { focusWeekBySem.set(sem.id, nextWkObj.week); renderPulseView(container, store); }
  });
  container.querySelector('#pulse-sel-wk')?.addEventListener('change', (e) => {
    focusWeekBySem.set(sem.id, Number(e.target.value));
    renderPulseView(container, store);
  });

  container.querySelector('#pulse-open-wk-sched')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
  });

  // Åbn fag / specialuge
  container.querySelectorAll('.pulse-open-course').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetView = GROUP_TO_VIEW[el.dataset.group] || 'idraet';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: targetView, sub: el.dataset.id } }));
    });
  });

  container.querySelectorAll('.pulse-open-special').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectSpecialWeekInView(el.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  // 1-klik: Auto-generér skemadatoer direkte fra forsiden!
  container.querySelectorAll('.btn-pulse-autogen').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const off = activeOfferings.find(o => o.id === btn.dataset.oid);
      if (!off) return;
      const gen = generateLessonsForOffering(sem, off);
      if (gen.length === 0) {
        showToast('Ingen matchende skemablokke fundet for dette fag.');
        return;
      }
      await store.upsertLessons(off.id, [...(off.lessons || []), ...gen], `Oprettede ${gen.length} datoer fra forsiden`);
      showToast(`⚡ Oprettede ${gen.length} undervisningsdatoer på ${off.title}!`);
    });
  });

  // 1-klik: Bekræft gennemgået for semesteret
  container.querySelectorAll('.btn-pulse-confirm-course').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await store.markOfferingReviewed(btn.dataset.oid);
      showToast(`✓ Faget er bekræftet klar til ${sem.id}`);
    });
  });

  // Hurtig-indtastning af emne på tom lektion direkte på forsiden!
  container.querySelectorAll('.plc-quick-form').forEach(form => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = form.querySelector('.plc-quick-inp');
      const val = (inp?.value || '').trim();
      if (!val) return;
      const oid = form.dataset.oid;
      const lid = form.dataset.lid;
      const off = activeOfferings.find(o => o.id === oid);
      if (!off) return;
      const nextLessons = (off.lessons || []).map(l =>
        l.id === lid ? { ...l, title: val, updatedAt: new Date().toISOString() } : l
      );
      await store.autoSaveOffering(oid, { lessons: nextLessons }, `Skrev emne fra forsiden: ${val}`, false);
      showToast(`✓ Gemte "${val}" på ${off.title}`);
    });
  });

  // Skift status (Idé -> Forespurgt -> Bekræftet) direkte på forsiden
  container.querySelectorAll('.btn-pulse-cycle-status').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const off = activeOfferings.find(o => o.id === btn.dataset.oid);
      if (!off) return;
      const nextLessons = (off.lessons || []).map(l => {
        if (l.id !== btn.dataset.lid) return l;
        const idx = STATUS_CYCLE.indexOf(l.status || 'ide');
        return { ...l, status: STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length] };
      });
      await store.upsertLessons(off.id, nextLessons, 'Opdaterede status fra forsiden');
    });
  });

  // Opgaver & Huskeliste
  container.querySelectorAll('.pulse-todo-chk').forEach(chk => {
    chk.addEventListener('change', () => store.toggleCourseTodo(chk.dataset.oid, chk.dataset.tid));
  });

  container.querySelector('#pulse-quick-todo-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const oid = fd.get('offeringId');
    const title = (fd.get('title') || '').trim();
    if (!oid || !title) return;
    await store.addCourseTodo(oid, { title, owner: user?.id || '' });
    showToast('✅ Tilføjet til fagets huskeliste');
  });

  container.querySelectorAll('.pulse-chk').forEach(chk => {
    chk.addEventListener('change', (e) => store.toggleChecklistItem(e.target.dataset.id));
  });

  container.querySelectorAll('.btn-sync-hrs').forEach(btn => {
    btn.addEventListener('click', async () => {
      const { pid, grp, hrs } = btn.dataset;
      await store.syncGroupPlannedHours(pid, grp, Number(hrs));
      showToast(`Opdaterede timetal til ${hrs} t. på alle fag i ${pid}`);
    });
  });
}
