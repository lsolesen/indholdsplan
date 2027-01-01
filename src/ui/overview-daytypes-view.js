/**
 * Fanen Helligdage & Dagstyper under Oversigt over forløb.
 */
import {
  buildDateRangeColumns,
  formatDanishDate,
  getDanishWeekdayShort,
  getIsoWeekNumber,
  getWeekDatesMap,
  normalizeWeekDayModeEntry
} from '../domain/calendar-engine.js';
import { jumpToMasterCalendarRange } from './master-calendar.js';
import { ovFlowState } from './overview-state.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, showToast } from './utils.js';

export function renderCentralDayTypesView(body, store, sem, _rerenderOverview = () => {}) {
  const isAdmin = store.isAdmin();
  const weeksMap = new Map((sem.weeks || []).map((w) => [w.week, w]));
  const dayNames = {
    man: 'Mandag',
    tir: 'Tirsdag',
    ons: 'Onsdag',
    tor: 'Torsdag',
    fre: 'Fredag',
    lor: 'Lørdag',
    son: 'Søndag'
  };
  const rows = [];

  // 1) Helligdage inden for (eller tæt på) kursusperioden
  for (const h of sem.holidays || []) {
    const wk = getIsoWeekNumber(h.date);
    const wObj = weeksMap.get(wk);
    const parts = h.date.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dk = ['son', 'man', 'tir', 'ons', 'tor', 'fre', 'lor'][dt.getUTCDay()];
    const overridden = Boolean(wObj?.activeHolidayDays?.[dk]);
    const inCourse = h.date >= sem.startDate && h.date <= sem.endDate;
    rows.push({
      sortDate: h.date,
      week: wk,
      inCourse,
      dayKey: dk,
      dayLabel: `${dayNames[dk] || ''} ${formatDanishDate(h.date)}`.trim(),
      kind: 'holiday',
      title: h.name,
      overridden,
      isoDate: h.date
    });
  }

  // 2) Fridage & Alternative programdage på de enkelte uger (`w.offDays`)
  for (const w of sem.weeks || []) {
    const dMap = getWeekDatesMap(sem, w.week);
    for (const [dk, raw] of Object.entries(w.offDays || {})) {
      const entry = normalizeWeekDayModeEntry(raw);
      if (!entry) continue;
      const iso = dMap[dk] || '';
      rows.push({
        sortDate: iso || `2027-99-${w.week}`,
        week: w.week,
        inCourse: true,
        dayKey: dk,
        dayLabel: `${dayNames[dk] || dk} ${iso ? formatDanishDate(iso) : ''}`.trim(),
        kind: entry.mode, // 'alt_program' | 'off_day'
        title: entry.label,
        isoDate: iso
      });
    }
  }

  // 3) Særlige dage / Forløb (`category === 'saerlig_dag'`)
  for (const sd of (sem.specialWeeks || []).filter((s) => s.category === 'saerlig_dag')) {
    const span = sd.startDate
      ? sd.startDate === sd.endDate
        ? `${getDanishWeekdayShort(sd.startDate)} ${formatDanishDate(sd.startDate)}`
        : `${formatDanishDate(sd.startDate)} – ${formatDanishDate(sd.endDate)}`
      : `Uge ${sd.week}`;
    rows.push({
      sortDate: sd.startDate || `2027-99-${sd.week}`,
      week: sd.week,
      inCourse: true,
      dayKey: '',
      dayLabel: span,
      kind: 'special_day',
      title: sd.title,
      icon: sd.icon || '⭐',
      integration: sd.weekIntegration || 'replace_daytime',
      swId: sd.id
    });
  }

  rows.sort((a, b) => (a.sortDate || '').localeCompare(b.sortDate || ''));

  body.innerHTML = `
    <div class="card" style="margin-bottom:1rem;">
      <div class="section-head">
        <div>
          <h2 style="margin:0;">⚙️ Central oversigt: Helligdage, Fridage, Alternative dage & Særlige forløb</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Samlet liste over alle afvigende enkeltdage på tværs af semesteret — ændringer her slår direkte igennem i både <em>Uge-for-uge skemaerne</em>, <em>UBAK-timeregnskabet</em> og <em>fagenes lektionsplaner</em>.
          </p>
        </div>
      </div>

      ${
        isAdmin
          ? `
        <div class="two-col" style="margin-bottom:1rem;gap:.85rem;">
          <form id="central-add-daymode-form" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.7rem .85rem;">
            <div class="small" style="font-weight:700;margin-bottom:.4rem;">+ Tilføj Fridag eller Alternativ programdag på dato</div>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <input type="date" name="isoDate" value="${escapeHtml(sem.startDate)}" required style="width:142px;" />
              <select name="mode" style="width:175px;">
                <option value="alt_program">🔄 Alternativt program</option>
                <option value="off_day">🏖️ Undervisningsfri</option>
              </select>
              <input type="text" name="label" placeholder="Årsag / titel (fx Afrejsedag, Restitution)..." required style="flex:1;min-width:160px;" />
              <button type="submit" class="btn btn-primary btn-sm">Tilføj</button>
            </div>
          </form>

          <form id="central-add-holiday-form" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.7rem .85rem;">
            <div class="small" style="font-weight:700;margin-bottom:.4rem;">+ Tilføj Helligdag til kalenderen</div>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <input type="date" name="isoDate" value="${escapeHtml(sem.startDate)}" required style="width:142px;" />
              <input type="text" name="name" placeholder="Navn på helligdag (fx Grundlovsdag)..." required style="flex:1;min-width:180px;" />
              <button type="submit" class="btn btn-outline btn-sm">+ Helligdag</button>
            </div>
          </form>
        </div>
      `
          : ''
      }

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="width:70px;">Uge</th>
              <th style="width:185px;">Dato / Dag</th>
              <th style="width:200px;">Dagstype</th>
              <th>Titel / Begivenhed</th>
              <th style="width:95px;text-align:center;">Viggo</th>
              <th style="width:265px;">Skema-handling / Indstilling</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr style="${!r.inCourse ? 'opacity:.55;' : ''}">
                <td>
                  ${
                    r.inCourse && weeksMap.has(r.week)
                      ? `<button type="button" class="btn-link-inline btn-jump-wk-from-central" data-wk="${r.week}">Uge ${r.week} →</button>`
                      : `<span class="muted">U${r.week || '—'}</span>`
                  }
                </td>
                <td><strong>${escapeHtml(r.dayLabel)}</strong>${!r.inCourse ? ' <span class="small muted">(uden for kursus)</span>' : ''}</td>
                <td>
                  ${
                    r.kind === 'holiday'
                      ? r.overridden
                        ? '<span class="badge badge-ok">🎉 Helligdag (UV aktiv)</span>'
                        : '<span class="badge badge-bad">🎉 Helligdag (Fri)</span>'
                      : r.kind === 'alt_program'
                        ? '<span class="badge badge-info">🔄 Alternativt program</span>'
                        : r.kind === 'off_day'
                          ? '<span class="badge badge-warn">🏖️ Undervisningsfri</span>'
                          : '<span class="badge badge-warn">⭐ Særligt forløb</span>'
                  }
                </td>
                <td><strong>${r.icon ? `${escapeHtml(r.icon)} ` : ''}${escapeHtml(r.title)}</strong></td>
                <td style="text-align:center;">
                  ${(() => {
                    if (!r.inCourse) return '<span class="muted">—</span>';
                    if (r.kind === 'special_day') {
                      const sdObj = (sem.specialWeeks || []).find((s) => s.id === r.swId);
                      const cols = sdObj ? buildDateRangeColumns(sdObj.startDate, sdObj.endDate) || [] : [];
                      if (cols.length === 0) return '<span class="muted">—</span>';
                      return (
                        `<div style="display:inline-flex;gap:4px;align-items:center;justify-content:center;">` +
                        cols
                          .map((c) => {
                            const rec = sem.viggoSyncedDates?.[c.isoDate];
                            const isSyn = Boolean(rec && rec.synced);
                            return `<button type="button" class="viggo-day-dot ${isSyn ? 'is-synced' : 'is-pending'} btn-central-viggo" data-vkey="${escapeHtml(c.isoDate)}" title="${escapeHtml(c.label)} (${escapeHtml(c.shortDate)}): ${isSyn ? '✓ Lagt i Viggo' : 'Mangler i Viggo — klik for at markere'}">V</button>`;
                          })
                          .join('') +
                        `</div>`
                      );
                    }
                    if (!r.isoDate) return '<span class="muted">—</span>';
                    const rec = sem.viggoSyncedDates?.[r.isoDate];
                    const isSyn = Boolean(rec && rec.synced);
                    return `<button type="button" class="viggo-day-dot ${isSyn ? 'is-synced' : 'is-pending'} btn-central-viggo" data-vkey="${escapeHtml(r.isoDate)}" title="${isSyn ? '✓ Lagt i Viggo — klik for at fjerne' : 'Mangler i Viggo — klik for at markere'}">V</button>`;
                  })()}
                </td>
                <td>
                  ${
                    r.kind === 'holiday'
                      ? `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        r.inCourse && weeksMap.has(r.week) && isAdmin
                          ? `
                        <button type="button" class="btn btn-sm btn-outline btn-central-hol-override" data-wk="${r.week}" data-dk="${escapeHtml(r.dayKey)}">
                          ${r.overridden ? '🏖️ Sæt som fri (standard)' : '⚙️ Override: Vis UV'}
                        </button>
                      `
                          : '<span class="small muted">Automatisk fri</span>'
                      }
                      ${isAdmin ? `<button type="button" class="btn-icon-subtle btn-central-del-hol" data-iso="${escapeHtml(r.isoDate)}" title="Fjern helligdag fra kalenderen">×</button>` : ''}
                    </div>
                  `
                      : (r.kind === 'alt_program' || r.kind === 'off_day')
                        ? `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        isAdmin
                          ? `
                        <select class="central-daymode-sel" data-wk="${r.week}" data-dk="${escapeHtml(r.dayKey)}" data-lbl="${escapeHtml(r.title)}" style="font-size:.78rem;padding:.2rem .4rem;width:auto;">
                          <option value="alt_program" ${r.kind === 'alt_program' ? 'selected' : ''}>🔄 Alternativt program</option>
                          <option value="off_day" ${r.kind === 'off_day' ? 'selected' : ''}>🏖️ Undervisningsfri</option>
                          <option value="normal">↺ Gendan normaldag</option>
                        </select>
                      `
                          : ''
                      }
                      <button type="button" class="btn btn-sm btn-outline btn-jump-wk-from-central" data-wk="${r.week}">Åbn uge →</button>
                    </div>
                  `
                        : `
                    <div style="display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;">
                      ${
                        isAdmin
                          ? `
                        <select class="central-sd-int-sel" data-swid="${escapeHtml(r.swId)}" style="font-size:.78rem;padding:.2rem .4rem;width:auto;">
                          <option value="replace_daytime" ${r.integration === 'replace_daytime' ? 'selected' : ''}>Erstatter dagskema</option>
                          <option value="replace_all" ${r.integration === 'replace_all' ? 'selected' : ''}>Erstatter hele dagen</option>
                          <option value="separate" ${r.integration === 'separate' ? 'selected' : ''}>Kun separat plan</option>
                        </select>
                      `
                          : ''
                      }
                      <button type="button" class="btn btn-sm btn-outline btn-open-special-day" data-swid="${escapeHtml(r.swId)}">Redigér →</button>
                    </div>
                  `
                  }
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  body.querySelectorAll('.btn-jump-wk-from-central').forEach((btn) => {
    btn.addEventListener('click', () => {
      ovFlowState.selectedWeekNum = Number(btn.dataset.wk);
      ovFlowState.flowSubTab = 'weeks';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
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

  if (!isAdmin) return;

  body.querySelector('#central-add-daymode-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const iso = fd.get('isoDate');
    const ok = await store.setDayModeByIsoDate(iso, fd.get('mode'), fd.get('label'));
    if (!ok) showToast('Vælg en hverdag (Man–Fre) inden for semesteret.');
    else showToast('✓ Dagstype tilføjet til ugeskemaet og den centrale liste');
  });

  body.querySelector('#central-add-holiday-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addSemesterHoliday(fd.get('isoDate'), fd.get('name'));
    showToast('🎉 Helligdag tilføjet');
  });

  body.querySelectorAll('.btn-central-hol-override').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.toggleWeekHolidayTeaching(Number(btn.dataset.wk), btn.dataset.dk);
      showToast('Opdaterede helligdags-override');
    });
  });

  body.querySelectorAll('.btn-central-del-hol').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Fjern denne helligdag fra semestrets kalender?')) return;
      await store.deleteSemesterHoliday(btn.dataset.iso);
      showToast('Helligdag fjernet');
    });
  });

  body.querySelectorAll('.central-daymode-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const wk = Number(sel.dataset.wk);
      const dk = sel.dataset.dk;
      const val = sel.value;
      if (val === 'normal') {
        await store.setWeekOffDay(wk, dk, '');
        showToast('✓ Gendannet til normal skemadag');
      } else {
        await store.setWeekOffDay(wk, dk, { mode: val, label: sel.dataset.lbl || 'Alternativt program' });
        showToast('✓ Opdaterede dagstype');
      }
    });
  });

  body.querySelectorAll('.central-sd-int-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await store.updateSpecialWeek(sel.dataset.swid, { weekIntegration: sel.value }, false);
      showToast('✓ Opdaterede samspil med ugeskemaet');
    });
  });
}
