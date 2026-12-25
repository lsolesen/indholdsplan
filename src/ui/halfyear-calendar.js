import { formatIsoDate, getIsoWeekNumber } from '../domain/calendar-engine.js';
import { getSpecialWeekCoverageForDate } from '../domain/special-week-coverage.js';
import { jumpToMasterCalendarRange } from './master-calendar.js';
import { escapeHtml } from './utils.js';

const MONTH_NAMES = [
  'Januar',
  'Februar',
  'Marts',
  'April',
  'Maj',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'December'
];

function buildFagskiftMap(periods) {
  const map = {};
  for (const p of periods || []) {
    if (!p.startWeek) continue;
    const wk = Number(p.startWeek);
    if (!map[wk]) map[wk] = [];
    map[wk].push(p.name);
  }
  const out = {};
  for (const [wk, names] of Object.entries(map)) {
    out[wk] = `Start: ${names.join(' + ')}`;
  }
  return out;
}

export function renderHalfYearCalendar(container, store, onSelectWeek) {
  const sem = store.getSemester();
  const startYear = Number((sem.startDate || '2027-01-06').slice(0, 4));
  const startMonth = Number((sem.startDate || '2027-01-06').slice(5, 7)) - 1; // 0-indexed
  const weeksMap = new Map((sem.weeks || []).map((w) => [w.week, w]));
  const holidayMap = new Map((sem.holidays || []).map((h) => [h.date, h.name]));

  // Vis 6 måneder fra kursusstart (fx Jan–Jun for forår, Aug–Dec for efterår)
  const months = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(Date.UTC(startYear, startMonth + i, 1));
    months.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() });
  }

  container.innerHTML = `
    <div class="card" style="margin-bottom:1rem;">
      <div class="section-head" style="margin-bottom:.5rem;">
        <div>
          <h2>📅 Halvårskalender — ${escapeHtml(sem.title)}</h2>
          <p class="muted small">Visuelt overblik over hele semesteret med specialuger, fagskift, helligdage og forstyrrelser. <strong>Klik på en uge</strong> for at åbne ugeskemaet.</p>
        </div>
        <div class="head-actions" style="align-items:center;">
          <button type="button" class="btn btn-sm btn-primary" id="btn-hy-goto-mastercal">🗓️ Åbn fuld Årskalender (VIH · VIES · Kursus) →</button>
        </div>
      </div>
      <div class="hy-legend" style="margin-bottom:.75rem;">
          <span class="hy-leg"><i class="hy-swatch sw-rejse"></i>Rejsedage (datoer)</span>
          <span class="hy-leg"><i class="hy-swatch sw-tema"></i>Temadage (datoer)</span>
          <span class="hy-leg"><i class="hy-swatch sw-saerlig"></i>Særlig dag</span>
          <span class="hy-leg"><i class="hy-swatch sw-shift"></i>Fagskift</span>
          <span class="hy-leg"><i class="hy-swatch sw-override"></i>Forstyrrelse</span>
          <span class="hy-leg"><i class="hy-swatch sw-holiday"></i>Helligdag</span>
        </div>
      </div>

      <div class="hy-grid">
        ${months.map((m) => renderMonthCard(m.year, m.month, sem, weeksMap, holidayMap)).join('')}
      </div>
    </div>
  `;

  container.querySelector('#btn-hy-goto-mastercal')?.addEventListener('click', () => {
    const yr = (sem.startDate || '2027-01-01').slice(0, 4);
    const isSpring = Number((sem.startDate || '2027-01-01').slice(5, 7)) <= 6;
    jumpToMasterCalendarRange({
      startDate: isSpring ? `${yr}-01-01` : `${yr}-08-01`,
      endDate: isSpring ? `${yr}-06-30` : `${yr}-12-31`
    });
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar' } }));
  });

  container.querySelectorAll('.hy-week-row[data-wk]').forEach((row) => {
    row.addEventListener('click', () => {
      const wk = Number(row.dataset.wk);
      if (wk && onSelectWeek) onSelectWeek(wk);
    });
  });
}

function renderMonthCard(year, month, sem, weeksMap, holidayMap) {
  const firstDay = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(year, month + 1, 0));

  // Find mandag i den første uge af måneden
  const startDow = firstDay.getUTCDay() || 7; // 1=Man..7=Søn
  const cursor = new Date(firstDay);
  cursor.setUTCDate(firstDay.getUTCDate() - (startDow - 1));

  const rows = [];
  while (cursor <= lastDay || cursor.getUTCDay() !== 1) {
    const rowDays = [];
    const wkNum = getIsoWeekNumber(formatIsoDate(cursor));
    const rowWeekObj = weeksMap.get(wkNum) || null;
    for (let i = 0; i < 7; i++) {
      const iso = formatIsoDate(cursor);
      const cov = getSpecialWeekCoverageForDate(sem.specialWeeks || [], iso, null, rowWeekObj);
      rowDays.push({
        iso,
        day: cursor.getUTCDate(),
        inMonth: cursor.getUTCMonth() === month,
        inCourse: iso >= sem.startDate && iso <= sem.endDate,
        holiday: holidayMap.get(iso) || null,
        specialCov: cov
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    rows.push({ wkNum, days: rowDays });
    if (cursor > lastDay && cursor.getUTCDay() === 1) break;
  }

  return `
    <div class="hy-month">
      <div class="hy-month-title">${MONTH_NAMES[month]} ${year}</div>
      <div class="hy-weekdays">
        <div>Uge</div><div>Ma</div><div>Ti</div><div>On</div><div>To</div><div>Fr</div><div>Lø</div><div>Sø</div>
      </div>
      ${rows
        .map((r) => {
          const wObj = weeksMap.get(r.wkNum);
          const hasOverride =
            wObj && Array.isArray(wObj.overrideSchedule) && wObj.overrideSchedule.length > 0;
          const shiftLabel = buildFagskiftMap(sem.periods)[r.wkNum] || '';
          const weekdayDays = r.days.slice(0, 5);
          const allWeekdaysRejse = weekdayDays.every((d) => d.specialCov?.kind === 'rejseuge');
          const allWeekdaysTema = weekdayDays.every((d) => d.specialCov?.kind === 'temauge');
          const anyDayRejse = r.days.some((d) => d.inMonth && d.specialCov?.kind === 'rejseuge');
          const anyDayTema = r.days.some((d) => d.inMonth && d.specialCov?.kind === 'temauge');
          const rowClass = allWeekdaysRejse
            ? 'is-rejse'
            : allWeekdaysTema
              ? 'is-tema'
              : shiftLabel
                ? 'is-shift'
                : hasOverride
                  ? 'is-override'
                  : '';
          const tooltip = wObj
            ? `Uge ${r.wkNum}: ${wObj.title}${shiftLabel ? ' · ' + shiftLabel : ''}`
            : `Uge ${r.wkNum}`;
          const tagCov =
            r.days.find(
              (d) =>
                d.inMonth &&
                d.specialCov &&
                (d.specialCov.kind === 'rejseuge' || d.specialCov.kind === 'temauge')
            )?.specialCov || null;
          const tagTitle = tagCov?.sw?.title || wObj?.title || '';

          return `
          <div class="hy-week-row ${rowClass} ${wObj ? 'clickable' : ''}" ${wObj ? `data-wk="${r.wkNum}"` : ''} title="${escapeHtml(tooltip)}">
            <div class="hy-wk-num">${r.wkNum}</div>
            ${r.days
              .map((d) => {
                const daySpecCls = d.holiday
                  ? 'is-holiday'
                  : d.specialCov?.kind === 'rejseuge'
                    ? 'is-day-rejse'
                    : d.specialCov?.kind === 'temauge'
                      ? 'is-day-tema'
                      : d.specialCov?.kind === 'saerlig_dag'
                        ? 'is-day-saerlig'
                        : '';
                const dayTip = [d.iso, d.holiday, d.specialCov?.text].filter(Boolean).join(' · ');
                return `
                <div class="hy-day ${d.inMonth ? '' : 'out-month'} ${d.inCourse ? 'in-course' : ''} ${daySpecCls}" title="${escapeHtml(dayTip)}">
                  ${d.day}
                </div>
              `;
              })
              .join('')}
          </div>
          ${
            (anyDayRejse || anyDayTema || shiftLabel) && r.days.some((d) => d.inMonth && d.inCourse)
              ? `
            <div class="hy-week-tag ${anyDayRejse ? 'tag-rejse' : anyDayTema ? 'tag-tema' : 'tag-shift'}">
              ${anyDayRejse ? `✈️ ${escapeHtml(tagTitle)}` : anyDayTema ? `🎭 ${escapeHtml(tagTitle)}` : `🔀 ${escapeHtml(shiftLabel)}`}
            </div>
          `
              : ''
          }
        `;
        })
        .join('')}
    </div>
  `;
}
