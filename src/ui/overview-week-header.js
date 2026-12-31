/**
 * Uge-strip, samlet ugekort, Avanceret-popover og Årskalender-stribe for Oversigt over forløb.
 */
import {
  formatDanishDate,
  formatSpecialDateTimeSpan,
  getMasterCalendarWeekDigest,
  getWeekDatesMap,
  normalizeWeekDayModeEntry
} from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES } from '../domain/calendar-meta.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { formatFlyttedagLabel } from '../domain/flyttedage-engine.js';
import { normalizeLinksArray } from './links-helper.js';
import { jumpToMasterCalendarRange } from './master-calendar.js';
import { ovFlowState, WK_MCAL_PREF_KEY } from './overview-state.js';
import { openSpecialWeekShareModal } from './share-modal.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, renderShareButtonInnerHtml, showToast } from './utils.js';

/**
 * @param {{
 *   body: any,
 *   store: any,
 *   sem: any,
 *   templates: any,
 *   weeks: any,
 *   activeWeek: any,
 *   prevWeek: any,
 *   activeWkDates: any,
 *   overlappingSwInWeek: any,
 *   matchingSpecials: any,
 *   specialDaysInWeek: any,
 *   weekChecklist: any,
 *   tpl: any,
 *   prevTpl: any,
 *   isScheduleSwitch: any,
 *   activePeriods: any,
 *   isSpecialWeek: any,
 *   activeSwIdForHero: any,
 *   activeHeroSw: any,
 *   displayedOvernightNights: any,
 *   overnightTitleAttr: any,
 *   rerenderWeekView: any,
 *   rerenderOverview: any
 * }} ctx
 */
export function renderOverviewWeekHeaderAndModal({
  body,
  store,
  sem,
  templates,
  weeks,
  activeWeek,
  matchingSpecials,
  specialDaysInWeek,
  tpl,
  isScheduleSwitch,
  activePeriods,
  isSpecialWeek,
  activeHeroSw,
  displayedOvernightNights,
  overnightTitleAttr,
  rerenderWeekView
}) {
  body.innerHTML = `
    <!-- Kompakt 1-linjes uge-strip med pile i siderne -->
    <div class="card wk-strip-compact-card">
      <button type="button" class="wk-strip-arrow" id="btn-prev-wk" title="Forrige uge" ${activeWeek.week <= weeks[0]?.week ? 'disabled' : ''}>‹</button>
      <div class="week-strip" style="flex:1;min-width:0;">
        ${weeks
          .map((w, idx) => {
            const isSel = w.week === activeWeek.week;
            const isRejse = w.kind === 'rejseuge';
            const isTema = w.kind === 'temauge' || w.kind === 'special';
            const wkSpecials = (sem.specialWeeks || []).filter(
              (sw) => sw.week === w.week && sw.category !== 'saerlig_dag'
            );
            const swCount = wkSpecials.length;
            const sdCount = (sem.specialWeeks || []).filter(
              (sw) => sw.week === w.week && sw.category === 'saerlig_dag'
            ).length;
            const propCount =
              (w.proposals?.length || 0) + wkSpecials.reduce((acc, s) => acc + (s.proposals?.length || 0), 0);
            const hasOverride = Array.isArray(w.overrideSchedule) && w.overrideSchedule.length > 0;
            const bad = w.teachingHours < 17 || w.teachingDays < 4;
            const wTpl = store.getTemplateForWeek(sem, w);
            const pW = idx > 0 ? weeks[idx - 1] : null;
            const pWTpl = pW ? store.getTemplateForWeek(sem, pW) : wTpl;
            const switched = w.kind === 'normal' && pW && pW.kind === 'normal' && wTpl.id !== pWTpl.id;

            const subIcon = isRejse
              ? swCount > 1
                ? `✈️×${swCount}`
                : '✈️'
              : isTema
                ? swCount > 1
                  ? `🎭×${swCount}`
                  : '🎭'
                : propCount > 0
                  ? `💡${propCount}`
                  : sdCount > 0
                    ? '⭐'
                    : hasOverride
                      ? '⚡'
                      : switched
                        ? '🔀'
                        : '·';

            return `
            <button class="wk-pill ${isSel ? 'active' : ''} ${isRejse ? 'is-rejse' : isTema ? 'is-tema' : ''} ${hasOverride ? 'has-override' : ''} ${bad ? 'is-bad' : ''}"
                    data-wk="${w.week}"
                    title="Uge ${w.week}: ${escapeHtml(w.title)}${swCount > 1 ? ` (${swCount} parallelle skemaer/spor)` : ''}">
              <div class="wk-pill-num">U${w.week}</div>
              <div class="wk-pill-sub">${subIcon}</div>
            </button>
          `;
          })
          .join('')}
      </div>
      <button type="button" class="wk-strip-arrow" id="btn-next-wk" title="Næste uge" ${activeWeek.week >= weeks[weeks.length - 1]?.week ? 'disabled' : ''}>›</button>
    </div>

    ${(() => {
      const compactPeriods = activePeriods.filter((p) => p.id !== 'HELE');
      const wkDates = getWeekDatesMap(sem, activeWeek.week);
      const holMap = new Map((sem.holidays || []).map((h) => [h.date, h.name]));
      const dayNamesShort = { man: 'Man', tir: 'Tir', ons: 'Ons', tor: 'Tor', fre: 'Fre' };
      const allDayNames = {
        man: 'Man',
        tir: 'Tir',
        ons: 'Ons',
        tor: 'Tor',
        fre: 'Fre',
        lor: 'Lør',
        son: 'Søn'
      };
      const weekHolidays = Object.entries(wkDates)
        .filter(([dk, iso]) => dayNamesShort[dk] && holMap.has(iso))
        .map(([dk, iso]) => ({
          dk,
          dayLabel: dayNamesShort[dk],
          name: holMap.get(iso),
          active: Boolean(activeWeek.activeHolidayDays?.[dk])
        }));
      const weekDayModes = Object.entries(activeWeek.offDays || {})
        .map(([dk, raw]) => ({ dk, dayLabel: dayNamesShort[dk], entry: normalizeWeekDayModeEntry(raw) }))
        .filter((x) => x.dayLabel && x.entry);
      const isoToDayLbl = Object.fromEntries(
        Object.entries(wkDates).map(([dk, iso]) => [iso, allDayNames[dk] || dk])
      );
      const earlyDepartures = (sem.specialWeeks || []).filter(
        (sw) =>
          sw.week !== activeWeek.week &&
          sw.category !== 'saerlig_dag' &&
          sw.startDate &&
          isoToDayLbl[sw.startDate]
      );

      const helpTip =
        activeWeek.kind === 'normal'
          ? `Bygger på ${tpl.name}. Helligdage og lukkede fridage (🏖️ Fri) tømmes automatisk for normalundervisning. Træk forstyrrelser ind fra venstre, eller klik på et fag for at redigere dagens indhold.`
          : `Knyttet til ${matchingSpecials.length} forløb under Rejser, Temauger & Dage.`;

      const digest = getMasterCalendarWeekDigest(store.getMasterCalendar(), sem, activeWeek.week);
      const digestCount = digest.vihItems.length + digest.campusItems.length + digest.coordNotes.length;
      const isAlternateTpl = Boolean(
        activeWeek.kind === 'normal' && templates.length > 0 && tpl.id !== templates[0].id
      );
      const weekFlyttedage = (sem.flyttedage || []).filter(
        (fd) =>
          Number(fd.fromWeek) === Number(activeWeek.week) || Number(fd.toWeek) === Number(activeWeek.week)
      );
      const hasActiveAdvanced = Boolean(
        displayedOvernightNights > 0 ||
          (activeWeek.kind === 'normal' && (activeWeek.overrideSchedule || isAlternateTpl))
      );
      const isAdvOpen = ovFlowState.wkAdvancedOpenWeek === activeWeek.week;

      return `
        <div class="card wk-hero-card wk-unified-card">
          <div class="wk-hero-top">
            <div class="wk-hero-left-col">
              <div class="wk-hero-title-group">
                <span class="wk-hero-num">Uge ${activeWeek.week}</span>
                <input type="text" id="wk-edit-title" class="wk-hero-title-inp" value="${escapeHtml(activeWeek.title)}" placeholder="Ugeoverskrift..." title="Klik for at omdøbe ugens overskrift" />
                <div class="wk-hero-badges">
                  ${isSpecialWeek ? `<span class="badge badge-info">${activeWeek.kind === 'rejseuge' ? '✈️ Rejseuge' : '🎭 Temauge'}</span>` : ''}
                  ${!isSpecialWeek ? compactPeriods.map((p) => `<span class="wk-period-tag">${escapeHtml(p.id)}: U${p.startWeek}–${p.endWeek}</span>`).join('') : ''}
                  ${!isSpecialWeek ? `<span class="wk-period-tag wk-tpl-tag ${isScheduleSwitch ? 'is-switch' : ''}" title="Aktivt grundskema for Uge ${activeWeek.week} (kan ændres under Avanceret)">${isScheduleSwitch ? '🔀 ' : '🗓️ '}${escapeHtml(tpl.name)}</span>` : ''}
                  ${activeWeek.overrideSchedule ? '<span class="badge badge-warn">⚡ Tilpasset</span>' : ''}
                  ${weekFlyttedage
                    .map((fd) => {
                      const peerWk =
                        Number(fd.fromWeek) === Number(activeWeek.week) ? fd.toWeek : fd.fromWeek;
                      return `<button type="button" class="wk-event-chip is-travel btn-jump-flyt-week" data-wk="${peerWk}" title="Flyttedag (§ 12 stk. 4) — klik for at hoppe til Uge ${peerWk}">⇄ ${escapeHtml(formatFlyttedagLabel(fd))} ↗</button>`;
                    })
                    .join('')}
                  ${displayedOvernightNights > 0 ? `<span class="badge badge-neutral" title="${escapeHtml(overnightTitleAttr)}">🌙 ${displayedOvernightNights} overnat.</span>` : ''}
                  ${weekHolidays.map((h) => `<span class="wk-event-chip is-hol" title="Helligdag (${h.active ? 'undervisning slået til' : 'automatisk undervisningsfri'})">🎉 ${h.dayLabel}: ${escapeHtml(h.name)}</span>`).join('')}
                  ${weekDayModes
                    .map((dm) =>
                      dm.entry.mode === 'alt_program'
                        ? `<button type="button" class="wk-event-chip is-alt btn-quick-reopen-offday" data-day="${dm.dk}" title="Normalfag udgår — eleverne har alternativt program (klik for at nulstille til normaldag)">🔄 ${dm.dayLabel} (Alt. program): ${escapeHtml(dm.entry.label)} ×</button>`
                        : `<button type="button" class="wk-event-chip is-off btn-quick-reopen-offday" data-day="${dm.dk}" title="Undervisningsfri dag (klik for at genåbne normalundervisning)">🏖️ ${dm.dayLabel} (Fri): ${escapeHtml(dm.entry.label)} ×</button>`
                    )
                    .join('')}
                  ${earlyDepartures
                    .map(
                      (ed) => `
                    <button type="button" class="wk-event-chip is-travel btn-open-special-day" data-swid="${escapeHtml(ed.id)}" title="Afrejse / opstart i denne uge — klik for at åbne forløbet">
                      🛫 Afrejse ${isoToDayLbl[ed.startDate]}: ${escapeHtml(ed.title.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}${ed.startTime ? ` ${escapeHtml(`kl. ${ed.startTime}`)}` : ''} ↗
                    </button>
                  `
                    )
                    .join('')}
                </div>
              </div>

              <div class="wk-hero-subnote">
                <span class="muted" style="font-size:.76rem;">📝</span>
                <input type="text" id="wk-edit-notes" class="wk-hero-note-inp" value="${escapeHtml(activeWeek.notes || '')}" placeholder="Tilføj kort bemærkning under ugeoverskriften..." />
              </div>
            </div>

            <div class="wk-hero-controls">
              ${
                digestCount > 0
                  ? `
                <button type="button"
                        class="btn btn-sm btn-outline wk-mcal-toggle-btn ${ovFlowState.showWeekMcalStrip ? 'is-open' : ''}"
                        id="btn-toggle-wk-mcal"
                        aria-expanded="${ovFlowState.showWeekMcalStrip ? 'true' : 'false'}"
                        title="${ovFlowState.showWeekMcalStrip ? 'Skjul Årskalender-rækken' : 'Vis ugens punkter fra Årskalenderen'}">
                  🗓️ Årskalender (${digestCount}) <span class="wk-mcal-chev">${ovFlowState.showWeekMcalStrip ? '▴' : '▾'}</span>
                </button>
              `
                  : ''
              }

              ${
                isSpecialWeek && matchingSpecials.length === 1
                  ? (
                      () => {
                        const singleSw = matchingSpecials[0];
                        const shareActive = Boolean(
                          singleSw.studentShare?.enabled || singleSw.staffShare?.enabled
                        );
                        return `
                        <button type="button"
                                class="btn btn-sm ${shareActive ? 'btn-primary' : 'btn-outline'}"
                                id="btn-hero-single-sw-share"
                                data-swid="${escapeHtml(singleSw.id)}"
                                title="Del skemaet med elever eller lærere via link og QR-kode">
                          ${renderShareButtonInnerHtml(shareActive, 'Del')}
                        </button>
                        <button type="button"
                                class="btn btn-sm btn-outline btn-open-special-day"
                                data-swid="${escapeHtml(singleSw.id)}"
                                title="Åbn forløbssiden med stamdata, datoer, links og formål">
                          Forløbsside →
                        </button>
                      `;
                      }
                    )()
                  : ''
              }
              ${
                !isSpecialWeek
                  ? `
                <button type="button"
                        class="btn btn-sm btn-outline wk-adv-trigger ${hasActiveAdvanced ? 'has-active-meta' : ''} ${isAdvOpen ? 'is-open' : ''}"
                        id="btn-wk-adv-trigger"
                        aria-expanded="${isAdvOpen ? 'true' : 'false'}"
                        title="Fold ugeindstillinger ud (grundskema, flyttedag, overnatninger og nulstilling)">
                  ⚙️ Ugeindstillinger${hasActiveAdvanced ? '<span class="wk-adv-dot" aria-hidden="true"></span>' : ''} <span class="wk-mcal-chev">${isAdvOpen ? '▴' : '▾'}</span>
                </button>
              `
                  : ''
              }
            </div>
          </div>

          ${
            !isSpecialWeek
              ? `
            <div class="wk-settings-drawer wk-adv-popover ${isAdvOpen ? '' : 'hidden'}" id="wk-adv-popover">
              <div class="wk-settings-grid">
                <label class="wk-settings-item">
                  <span class="wk-settings-lbl">Grundskema for Uge ${activeWeek.week}</span>
                  <select id="sel-wk-tpl" title="Vælg grundskema for Uge ${activeWeek.week}">
                    ${templates.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === tpl.id ? 'selected' : ''}>🗓️ ${escapeHtml(t.name)}</option>`).join('')}
                  </select>
                </label>

                <label class="wk-settings-item" title="${escapeHtml(overnightTitleAttr)}">
                  <span class="wk-settings-lbl">🌙 Overnatninger ude</span>
                  <input type="number" id="wk-edit-nights" value="${displayedOvernightNights}" min="0" max="16" style="max-width:110px;" />
                </label>

                <div class="small muted" style="font-size:.76rem;">⇄ Flyttedage registreres direkte på den enkelte dag via <strong>⚙️</strong> i skemaet.</div>

                <div class="wk-settings-actions" style="display:flex;gap:.45rem;flex-wrap:wrap;">
                  <button type="button" class="btn btn-sm btn-outline" id="btn-convert-wk-to-special" title="Opret en Temauge ud fra denne uges nuværende skemabrikker (inkl. evt. weekend og særindslag), så den får sin egen forløbsside, Del-link og spor">
                    🎭 Omdan til Temauge...
                  </button>
                  ${
                    activeWeek.overrideSchedule
                      ? `<button type="button" class="btn btn-sm btn-danger-outline" id="btn-reset-override" title="Fjern manuelle skematilpasninger på ugen">↺ Nulstil til ${escapeHtml(tpl.name)}</button>`
                      : ''
                  }
                </div>
              </div>
              <div class="small muted" style="margin-top:.4rem;">${escapeHtml(helpTip)}</div>
            </div>
          `
              : ''
          }

          ${(() => {
            if (digestCount === 0) return '';
            const mondayIso = wkDates.man || sem.startDate;
            return `
              <div class="wk-mcal-digest-strip ${ovFlowState.showWeekMcalStrip ? '' : 'hidden'}" id="wk-mcal-digest-strip">
                <div class="wmds-items">
                  <span class="wmds-lbl">🗓️ Årskalender i Uge ${activeWeek.week}:</span>
                  ${digest.vihItems
                    .map((it) => {
                      const cat = CALENDAR_CATEGORIES[it.category] || CALENDAR_CATEGORIES.faellesskab;
                      const normSt = normalizeCalendarStatus(it.status, it.title);
                      const stIco = normSt === 'proposal' ? '💡 ' : normSt === 'planned' ? '📅 ' : '';
                      return `<span class="wmds-chip" style="background:${cat.bg};color:${cat.fg};" title="🔵 VIH (${it.dayLabel} ${formatDanishDate(it.isoDate)})">${escapeHtml(it.dayLabel)}: ${stIco}<strong>${escapeHtml(it.title)}</strong></span>`;
                    })
                    .join('')}
                  ${digest.campusItems
                    .map(
                      (ci) => `
                    <span class="wmds-chip ${ci.track === 'vies' ? 'is-vies' : 'is-kursus'}" title="${ci.track === 'vies' ? '🟠 VIES' : '🟣 Kursus'} (${ci.dayLabel} ${formatDanishDate(ci.isoDate)})">
                      ${ci.track === 'vies' ? '🟠' : '🟣'} ${escapeHtml(ci.dayLabel)}: ${escapeHtml(ci.title)}
                    </span>
                  `
                    )
                    .join('')}
                  ${digest.coordNotes
                    .map(
                      (cn) => `
                    <span class="wmds-chip is-coord" title="Koordineringsnote (${cn.dayLabel})">⚠️ ${escapeHtml(cn.dayLabel)}: ${escapeHtml(cn.note)}</span>
                  `
                    )
                    .join('')}
                </div>
                <button type="button" class="btn-link-inline" id="btn-jump-mcal-from-wk" data-iso="${escapeHtml(mondayIso)}" style="white-space:nowrap;">
                  Åbn i Årskalender →
                </button>
              </div>
            `;
          })()}

          ${
            specialDaysInWeek.length > 0
              ? `
            <div class="wk-specdays-strip">
              ${specialDaysInWeek
                .map((sd) => {
                  const mode = sd.weekIntegration || 'replace_daytime';
                  return `
                  <div class="wk-sd-item">
                    <div class="wk-sd-left">
                      <span class="badge badge-warn">⭐ Særligt forløb</span>
                      <strong>${escapeHtml(sd.icon || '⭐')} ${escapeHtml(sd.title)}</strong>
                      <span class="small muted">(${escapeHtml(formatSpecialDateTimeSpan(sd))})</span>
                      ${normalizeLinksArray(sd.links)
                        .map(
                          (lnk) =>
                            `<a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="chip" style="margin:0;font-size:.72rem;text-decoration:none;background:#f0f9ff;color:#0369a1;border:1px solid #bae6fd;">🔗 ${escapeHtml(lnk.label)} ↗</a>`
                        )
                        .join('')}
                    </div>
                    <div class="wk-sd-right">
                      <select class="wk-sd-mode-sel" data-swid="${escapeHtml(sd.id)}" title="Vælg hvordan forløbet vises i ugeskemaet herunder">
                        <option value="replace_daytime" ${mode === 'replace_daytime' ? 'selected' : ''}>🔄 Erstatter dagskema (beholder aften)</option>
                        <option value="replace_all" ${mode === 'replace_all' ? 'selected' : ''}>🔄 Erstatter hele dagen</option>
                        <option value="separate" ${mode === 'separate' ? 'selected' : ''}>📋 Kun separat plan (vis normalfag)</option>
                      </select>
                      <button type="button" class="btn btn-sm btn-outline btn-open-special-day" data-swid="${escapeHtml(sd.id)}">
                        Redigér forløb (${(sd.schedule || []).length} moduler) →
                      </button>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          `
              : ''
          }

          <div id="wk-visual-host" class="wk-inline-sched-slot"></div>
        </div>
      `;
    })()}

    <div id="wk-extra-below-host"></div>

    <div id="day-mode-modal" class="modal hidden">
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;" id="dmm-heading">⚙️ Dagstype i ugeskemaet</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Vælg om eleverne har alternativt program (normalfag udgår) eller egentlig undervisningsfri.</p>
          </div>
          <button type="button" class="modal-close-corner" id="dmm-close" title="Luk">✕</button>
        </div>
        <div id="dmm-body"></div>
      </div>
    </div>
  `;

  body.querySelectorAll('.wk-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      ovFlowState.selectedWeekNum = Number(btn.dataset.wk);
      rerenderWeekView();
    });
  });
  body.querySelector('#btn-prev-wk')?.addEventListener('click', () => {
    const idx = weeks.findIndex((w) => w.week === ovFlowState.selectedWeekNum);
    if (idx > 0) {
      ovFlowState.selectedWeekNum = weeks[idx - 1].week;
      rerenderWeekView();
    }
  });
  body.querySelector('#btn-next-wk')?.addEventListener('click', () => {
    const idx = weeks.findIndex((w) => w.week === ovFlowState.selectedWeekNum);
    if (idx >= 0 && idx < weeks.length - 1) {
      ovFlowState.selectedWeekNum = weeks[idx + 1].week;
      rerenderWeekView();
    }
  });

  body.querySelector('#btn-toggle-wk-mcal')?.addEventListener('click', (e) => {
    ovFlowState.showWeekMcalStrip = !ovFlowState.showWeekMcalStrip;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(WK_MCAL_PREF_KEY, ovFlowState.showWeekMcalStrip ? '1' : '0');
      } catch {}
    }
    const stripEl = body.querySelector('#wk-mcal-digest-strip');
    stripEl?.classList.toggle('hidden', !ovFlowState.showWeekMcalStrip);
    const btnEl = /** @type {HTMLElement} */ (e.currentTarget);
    btnEl.classList.toggle('is-open', ovFlowState.showWeekMcalStrip);
    btnEl.setAttribute('aria-expanded', ovFlowState.showWeekMcalStrip ? 'true' : 'false');
    btnEl.title = ovFlowState.showWeekMcalStrip
      ? 'Skjul Årskalender-rækken'
      : 'Vis ugens punkter fra Årskalenderen';
    const chev = btnEl.querySelector('.wk-mcal-chev');
    if (chev) chev.textContent = ovFlowState.showWeekMcalStrip ? '▴' : '▾';
  });

  body.querySelector('#btn-hero-single-sw-share')?.addEventListener('click', (e) => {
    const swId = /** @type {HTMLElement} */ (e.currentTarget).dataset.swid;
    if (swId) openSpecialWeekShareModal(store, swId);
  });

  const advTrigger = body.querySelector('#btn-wk-adv-trigger');
  const advPopover = body.querySelector('#wk-adv-popover');
  advTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const nextOpen = ovFlowState.wkAdvancedOpenWeek !== activeWeek.week;
    ovFlowState.wkAdvancedOpenWeek = nextOpen ? activeWeek.week : null;
    advPopover?.classList.toggle('hidden', !nextOpen);
    advTrigger.classList.toggle('is-open', nextOpen);
    advTrigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    const chev = advTrigger.querySelector('.wk-mcal-chev');
    if (chev) chev.textContent = nextOpen ? '▴' : '▾';
  });

  body
    .querySelector('#wk-edit-title')
    ?.addEventListener('change', (e) => store.updateWeek(activeWeek.week, { title: e.target.value }));
  body
    .querySelector('#wk-edit-notes')
    ?.addEventListener('change', (e) => store.updateWeek(activeWeek.week, { notes: e.target.value }));
  body.querySelectorAll('.btn-jump-flyt-week').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetWk = Number(/** @type {HTMLElement} */ (btn).dataset.wk || 0);
      if (targetWk) {
        ovFlowState.selectedWeekNum = targetWk;
        rerenderWeekView();
      }
    });
  });
  body.querySelector('#wk-edit-nights')?.addEventListener('change', (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const nextNights = Math.max(0, Math.min(16, Number(inp.value) || 0));
    if (activeHeroSw) {
      store.updateSpecialWeek(activeHeroSw.id, { overnightNights: nextNights });
    } else {
      store.updateWeek(activeWeek.week, { overnightNights: nextNights });
    }
  });

  // Bekræftelse ved skift af grundskema hvis ugen har tilpasninger!
  body.querySelector('#sel-wk-tpl')?.addEventListener('change', (e) => {
    if (activeWeek.overrideSchedule && activeWeek.overrideSchedule.length > 0) {
      const ok = confirm(
        `Skift af grundskema på Uge ${activeWeek.week} nulstiller ugens indlagte forstyrrelser/tilpasninger. Vil du fortsætte?`
      );
      if (!ok) {
        e.target.value = tpl.id;
        return;
      }
    }
    store.updateWeek(activeWeek.week, { scheduleTemplateId: e.target.value, overrideSchedule: null });
  });

  body.querySelector('#btn-convert-wk-to-special')?.addEventListener('click', async () => {
    const ok = confirm(
      `Vil du omdanne Uge ${activeWeek.week} ("${activeWeek.title}") til en Temauge?\n\nAlle ugens nuværende skemabrikker, noter og forslag flyttes med over på det nye forløb, så du får fuld forløbsside, Del-link/QR og mulighed for spor.`
    );
    if (!ok) return;
    ovFlowState.wkAdvancedOpenWeek = null;
    const created = await store.convertNormalWeekToSpecialWeek(activeWeek.week, { category: 'temauge' });
    if (created) {
      ovFlowState.selectedTrackByWeek[activeWeek.week] = created.id;
      showToast(`🎭 Uge ${activeWeek.week} er nu omdannet til "${created.title}"`);
    }
  });

  // Bekræftelse ("Accepter") på "Nulstil til grundskema" så man aldrig mister arbejde ved fejlklik!
  body.querySelector('#btn-reset-override')?.addEventListener('click', () => {
    const ok = confirm(
      `Vil du nulstille Uge ${activeWeek.week} til "${tpl.name}"?\n\nAlle forstyrrelser og ændringer, du har lagt ind på denne uges skema, fjernes.`
    );
    if (!ok) return;
    store.resetWeekOverride(activeWeek.week);
    showToast(`Uge ${activeWeek.week} er nulstillet til ${tpl.name}`);
  });

  body.querySelectorAll('.btn-central-viggo').forEach((vBtn) => {
    vBtn.addEventListener('click', async () => {
      const synced = await store.toggleViggoDaySync(vBtn.dataset.vkey, '');
      showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
    });
  });

  body.querySelector('#btn-jump-mcal-from-wk')?.addEventListener('click', (e) => {
    const focusIso = e.currentTarget.dataset.iso;
    const yr = (sem.startDate || '2027-01-01').slice(0, 4);
    const isSpring = Number((sem.startDate || '2027-01-01').slice(5, 7)) <= 6;
    jumpToMasterCalendarRange({
      startDate: isSpring ? `${yr}-01-01` : `${yr}-08-01`,
      endDate: isSpring ? `${yr}-06-30` : `${yr}-12-31`,
      focusIso
    });
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar' } }));
  });

  body.querySelectorAll('.btn-open-special-day').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectSpecialWeekInView(btn.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  body.querySelectorAll('.wk-sd-mode-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await store.updateSpecialWeek(sel.dataset.swid, { weekIntegration: sel.value }, false);
      showToast('✓ Opdaterede visning af særligt forløb i ugeskemaet');
    });
  });

  body.querySelectorAll('.btn-quick-reopen-offday').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.setWeekOffDay(activeWeek.week, btn.dataset.day, '');
      showToast('✓ Genåbnede normalundervisning på dagen');
    });
  });
}
