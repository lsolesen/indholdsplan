/**
 * Tomt-forløb-kort for specialuger (temauge/rejseuge), der mangler et forløb i sem.specialWeeks.
 */
import { formatDanishDate, getWeekDatesMap } from '../domain/calendar-engine.js';
import { ovFlowState } from './overview-state.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * @param {{
 *   host: HTMLElement,
 *   belowHost: HTMLElement | null,
 *   store: any,
 *   sem: any,
 *   activeWeek: any,
 *   rerenderWeekView: () => void
 * }} ctx
 */
export function mountMissingSpecialWeekCard({ host, belowHost, store, sem, activeWeek, rerenderWeekView }) {
  const wkDates = getWeekDatesMap(sem, activeWeek.week);
  const allDayIsos = ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son'].map((k) => wkDates[k]).filter(Boolean);
  const clampedIsos = allDayIsos.filter(
    (iso) => (!sem.startDate || iso >= sem.startDate) && (!sem.endDate || iso <= sem.endDate)
  );
  const defaultStartDate = clampedIsos[0] || allDayIsos[0] || '';
  const defaultEndDate = clampedIsos[clampedIsos.length - 1] || allDayIsos[4] || defaultStartDate;
  const swCat = activeWeek.kind === 'rejseuge' ? 'rejseuge' : 'temauge';
  const swKindLbl = swCat === 'rejseuge' ? 'Rejseuge' : 'Temauge';
  const cleanWkTitle = String(activeWeek.title || swKindLbl).trim() || swKindLbl;
  const spanHint =
    defaultStartDate && defaultEndDate
      ? defaultStartDate === defaultEndDate
        ? formatDanishDate(defaultStartDate)
        : `${formatDanishDate(defaultStartDate)} → ${formatDanishDate(defaultEndDate)}`
      : `Uge ${activeWeek.week}`;

  host.innerHTML = `
    <div class="card" style="padding:1.5rem;text-align:center;max-width:640px;margin:.75rem auto;">
      <div style="font-size:2rem;margin-bottom:.4rem;">${swCat === 'rejseuge' ? '✈️' : '🎭'}</div>
      <h3 style="margin:0 0 .35rem;">Intet forløb oprettet for Uge ${activeWeek.week} (${escapeHtml(cleanWkTitle)})</h3>
      <p class="muted small" style="margin:0 0 1rem;line-height:1.5;">
        Ugen er markeret som <strong>${swKindLbl}</strong>, men mangler et forløb under <strong>Rejser &amp; Temauger</strong>.
        Grundskemaet indlæses ikke automatisk på specialuger.
      </p>
      <div style="display:flex;gap:.55rem;justify-content:center;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" id="btn-create-missing-sw">
          ✨ Opret forløb (${escapeHtml(spanHint)})
        </button>
        <button type="button" class="btn btn-outline" id="btn-switch-missing-sw-normal">
          ↺ Skift Uge ${activeWeek.week} til normaluge
        </button>
      </div>
    </div>
  `;
  if (belowHost) belowHost.innerHTML = '';

  host.querySelector('#btn-create-missing-sw')?.addEventListener('click', async () => {
    const created = await store.addSpecialWeek({
      week: activeWeek.week,
      category: swCat,
      icon: swCat === 'rejseuge' ? '✈️' : '🎭',
      title: `Uge ${activeWeek.week} — ${cleanWkTitle}`,
      subtitle: '',
      startDate: defaultStartDate,
      endDate: defaultEndDate,
      dayCount: clampedIsos.length > 5 ? 7 : 5,
      leaders: store.currentUser ? [store.currentUser.id] : [],
      overnightNights: 0,
      purpose: ''
    });
    if (created?.id) ovFlowState.selectedTrackByWeek[activeWeek.week] = created.id;
    showToast(`✨ Oprettede forløbet "${created?.title || cleanWkTitle}"`);
    rerenderWeekView();
  });

  host.querySelector('#btn-switch-missing-sw-normal')?.addEventListener('click', async () => {
    await store.updateWeek(activeWeek.week, { kind: 'normal' });
    showToast(`↺ Uge ${activeWeek.week} er nu en normaluge`);
    rerenderWeekView();
  });
}
