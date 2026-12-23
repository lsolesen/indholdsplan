import { FAGGRUPPER } from '../data/faggrupper.js';
import { calculateCompliance, getEffectiveUbakPct, calculateTeacherHoursBreakdown } from '../services/ubak-engine.js';
import { analyzeOfferingSchedule, isLessonEffectivelyCancelled, buildDateRangeColumns, normalizeScheduleForColumns, formatSpecialDateTimeSpan } from '../services/calendar-engine.js';
import { normalizeLinksArray } from './links-helper.js';
import { renderStaticVisualScheduleHtml, computeVisualScheduleStats } from './visual-schedule.js';
import { sanitizeHtmlBasic } from './rich-editor.js';
import { getSplitPurposeAndDescription, getNormalizedPracticeStories } from '../services/course-prose-helpers.js';
import { escapeHtml } from './utils.js';

let printOpts = {
  includeDocs: true,
  includeBaseSchedule: true,
  includeWeeks: true,
  includeSpecialWeeks: true,
  includeCrossThemes: true,
  includeCourses: true
};

export function renderPrintView(container, store) {
  const sem = store.getSemester();
  const c = calculateCompliance(sem, store.state.teachers);
  const tb = calculateTeacherHoursBreakdown(sem, store.state.teachers);
  const teacherMap = new Map(store.state.teachers.map(t => [t.id, t]));
  const activeOfferings = (sem.offerings || []).filter(o => !o.archived);
  const docs = sem.schoolDocs || {};
  const fmtTeachers = (emails) => (emails || []).map(e => teacherMap.get(e)?.name || e).join(', ') || 'Ikke tildelt';

  container.innerHTML = `
    <div class="no-print page-head">
      <div>
        <h1>Samlet PDF / Print — Hele Indholdsplanen</h1>
        <p class="subtitle">Samler <strong>alle faner, ugeskemaer, rejser, teams og samtlige ${activeOfferings.length} fag</strong> i ét samlet, gennemformateret dokument klar til "Gem som PDF".</p>
      </div>
      <div class="head-actions">
        <button class="btn btn-primary" id="btn-do-print">🖨 Udskriv / Gem samlet PDF</button>
      </div>
    </div>

    <div class="no-print card" style="margin-bottom:1.25rem;">
      <div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;">
        <strong class="small">Medtag i PDF:</strong>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeDocs" ${printOpts.includeDocs ? 'checked' : ''} /> Om skolen & værdigrundlag</label>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeBaseSchedule" ${printOpts.includeBaseSchedule ? 'checked' : ''} /> Grafisk Grundskema</label>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeWeeks" ${printOpts.includeWeeks ? 'checked' : ''} /> 25-ugers forløb</label>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeSpecialWeeks" ${printOpts.includeSpecialWeeks ? 'checked' : ''} /> Rejser, Temauger & Særlige dage (${(sem.specialWeeks || []).length})</label>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeCrossThemes" ${printOpts.includeCrossThemes ? 'checked' : ''} /> Teams & Vejledning</label>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeCourses" ${printOpts.includeCourses ? 'checked' : ''} /> Alle fag & lektionsplaner (${activeOfferings.length})</label>
      </div>
    </div>

    <article class="print-sheet">
      <!-- FORSIDE -->
      <header class="print-cover">
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:1rem;">
          <div class="brand-logo" style="width:52px;height:52px;font-size:1.2rem;">VIH</div>
          <div>
            <div class="print-school">VEJLE IDRÆTSHØJSKOLE</div>
            <h1 style="margin:0;">Indholdsplan — ${escapeHtml(sem.title)}</h1>
          </div>
        </div>
        <table class="meta-table">
          <tr><th>Kursusperiode</th><td>${escapeHtml(sem.startDate)} til ${escapeHtml(sem.endDate)} (${sem.totalWeeks} uger)</td></tr>
          <tr><th>Udarbejdet af</th><td>${escapeHtml(sem.authors)}</td></tr>
          <tr><th>Godkendt af</th><td>${escapeHtml(sem.approver)} — ${escapeHtml(sem.approvalDates)}</td></tr>
          <tr><th>UBAK-regnskab</th><td>Gennemsnit: <strong>${c.avgUbakPct}%</strong> · Worst-case elev: <strong>${c.worstCaseUbakPct}%</strong> (Lovkrav ≥ 50%)</td></tr>
          <tr><th>Overnatninger ude</th><td>${c.totalOvernights} døgn (Lovloft: ${c.maxAllowedOvernights} døgn)</td></tr>
          <tr><th>Lærerdækning</th><td>Fastansatte højskolelærere: <strong>${tb.fastTeacherPct}%</strong> · Timelærere: <strong>${c.hourlyTeacherPct}%</strong> (Lovloft: ≤ 25%)</td></tr>
        </table>
        <p class="print-values">${escapeHtml(sem.valuesSummary)}</p>
      </header>

      ${printOpts.includeDocs ? `
        <section class="print-section">
          <h2>1. Skolens formål, værdigrundlag, samvær & vejledning</h2>
          <div class="print-rich"><h3>Formål & værdigrundlag</h3>${sanitizeHtmlBasic(docs.purposeAndValues)}</div>
          <div class="print-rich"><h3>Pædagogisk tilrettelagt samvær</h3>${sanitizeHtmlBasic(docs.pedagogicalCommunity)}</div>
          <div class="print-rich"><h3>Uddannelses- og erhvervsvejledning & Mentorelever</h3>${sanitizeHtmlBasic(docs.guidanceAndMentors)}</div>
          <div class="print-rich"><h3>Undervisningssproget</h3>${sanitizeHtmlBasic(docs.teachingLanguage)}</div>
          <div class="print-rich"><h3>Lærerne & brug af timelærere</h3>${sanitizeHtmlBasic(docs.teachersStatement)}<p class="small"><em>Aktuel opgørelse for ${escapeHtml(sem.title)}: Fastansatte højskolelærere varetager <strong>${tb.fastTeacherPct}%</strong> (${tb.fastTeacherHours} t. af ${tb.totalCourseHours} t.), mens timelærere udgør <strong>${tb.hourlyTeacherPct}%</strong> (${tb.hourlyTeacherHours} t.).</em></p></div>
        </section>
      ` : ''}

      ${printOpts.includeBaseSchedule ? `
        <section class="print-section">
          <h2>2. Grundskema (Normaluge)</h2>
          ${renderStaticVisualScheduleHtml(sem.baseSchedule || [], { dayCount: 5, pxPerHour: 32 })}
        </section>
      ` : ''}

      ${printOpts.includeWeeks ? `
        <section class="print-section">
          <h2>3. Semesteroversigt: Undervisningstimer, Aktivitetsdage & UBAK pr. uge (${c.weekReports.length} uger)</h2>
          <table>
            <thead><tr><th>Uge</th><th>Datoer</th><th>Overskrift & Lovgrundlag</th><th>Dage</th><th>UV-timer</th><th>UBAK t.</th><th>Gns. UBAK</th><th>Worst-case</th><th>Overnat.</th></tr></thead>
            <tbody>
              ${c.weekReports.map(r => `
                <tr>
                  <td><strong>U${r.week}</strong></td>
                  <td style="white-space:nowrap;">${escapeHtml(r.dateSpanLabel)}</td>
                  <td><strong>${escapeHtml(r.title)}</strong>${r.flytLabel ? `<br/><span class="small muted">${escapeHtml(r.flytLabel)}</span>` : (r.notes ? `<br/><span class="small muted">${escapeHtml(r.notes)}</span>` : '')}</td>
                  <td>${r.teachingDays} (${r.reqDays})</td>
                  <td><strong>${r.teachingHours} t.</strong></td>
                  <td>${r.ubakHours} t.</td>
                  <td><strong>${r.ubakPct}%</strong></td>
                  <td>${r.worstUbakPct}%</td>
                  <td>${r.overnightNights || ''}</td>
                </tr>
              `).join('')}
            </tbody>
            <tfoot>
              <tr style="font-weight:700;background:#f8fafc;">
                <td colspan="4">SAMLET / GENNEMSNIT FOR HELE KURSET</td>
                <td>${c.totalStudentHours} t. (${c.avgWeeklyHours} t./u)</td>
                <td>${c.avgStudentUbakHours} t.</td>
                <td>${c.avgUbakPct}%</td>
                <td>${c.worstCaseUbakPct}%</td>
                <td>${c.totalOvernights} døgn</td>
              </tr>
            </tfoot>
          </table>
        </section>
      ` : ''}

      ${printOpts.includeSpecialWeeks ? `
        <section class="print-section">
          <h2>4. Rejser, Temauger & Særlige dage (${(sem.specialWeeks || []).length})</h2>
          ${(sem.specialWeeks || []).map(sw => {
            const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
            const st = computeVisualScheduleStats(sw.schedule || [], undefined, null, cDays);
            const wLinks = normalizeLinksArray(sw.links);
            const normSched = cDays ? normalizeScheduleForColumns(sw.schedule || [], cDays) : (sw.schedule || []);
            const modsWithPlan = normSched.filter(m => m.type !== 'pause' && ((m.content || '').trim() || normalizeLinksArray(m.links).length > 0));
            return `
              <div class="print-course">
                <h3>${escapeHtml(sw.icon || '')} ${escapeHtml(sw.title)} <span class="muted">(Uge ${sw.week})</span></h3>
                <p class="small"><strong>Tidspunkt:</strong> ${escapeHtml(formatSpecialDateTimeSpan(sw))} · <strong>Ansvarlige:</strong> ${escapeHtml(fmtTeachers(sw.leaders))} · <strong>UV-timer:</strong> ${st.hours} t. · <strong>UBAK:</strong> ${st.ubakPct}% · <strong>Overnatninger:</strong> ${sw.overnightNights}</p>
                ${wLinks.length ? `<p class="small"><strong>🔗 Dokumenter & links:</strong> ${wLinks.map(l => escapeHtml(l.label)).join(' · ')}</p>` : ''}
                ${sw.purpose ? `<div class="print-rich">${sanitizeHtmlBasic(sw.purpose)}</div>` : ''}
                ${(sw.schedule || []).length > 0 ? renderStaticVisualScheduleHtml(sw.schedule, { dayCount: cDays ? cDays.length : (sw.dayCount || 5), customDays: cDays, travelMeta: { startDate: sw.startDate, startTime: sw.startTime, endDate: sw.endDate, endTime: sw.endTime }, pxPerHour: 28 }) : '<p class="small muted"><em>Særskilt skema afventer udfyldelse.</em></p>'}
                ${(sw.scheduleNotes && sw.scheduleNotes.replace(/<[^>]*>/g, '').trim()) ? `<div class="print-rich" style="margin-top:.35rem;padding:.45rem .65rem;background:#f8fafc;border-left:3px solid #2563eb;border-radius:4px;"><strong>Note til skemaet:</strong>${sanitizeHtmlBasic(sw.scheduleNotes)}</div>` : ''}
                ${modsWithPlan.length > 0 ? `
                  <table style="margin-top:.5rem;">
                    <thead><tr><th>Dag / Tid</th><th>Modul</th><th>Indholdsplan</th><th>UBAK</th></tr></thead>
                    <tbody>
                      ${modsWithPlan.map(m => {
                        const ml = normalizeLinksArray(m.links);
                        return `<tr>
                          <td>${escapeHtml(m.day)} · ${escapeHtml(m.start)}–${escapeHtml(m.end)}</td>
                          <td><strong>${escapeHtml(m.title)}</strong>${m.note ? `<br/><span class="small muted">${escapeHtml(m.note)}</span>` : ''}</td>
                          <td>${escapeHtml(m.content || '')}${ml.length ? `<br/><span class="small muted">🔗 ${ml.map(x => escapeHtml(x.label)).join(' · ')}</span>` : ''}</td>
                          <td>${m.type === 'undervisning' ? `${m.ubakPct ?? 0}%` : 'Samvær'}</td>
                        </tr>`;
                      }).join('')}
                    </tbody>
                  </table>
                ` : ''}
              </div>
            `;
          }).join('')}
        </section>
      ` : ''}

      ${printOpts.includeCrossThemes ? `
        <section class="print-section">
          <h2>5. Teams, Vejledning & DGL — Tværgående rød tråd</h2>
          <table>
            <thead><tr><th>Uge</th><th>Emne</th><th>Arenaer</th><th>Fokus</th></tr></thead>
            <tbody>
              ${(sem.crossThemes || []).map(ct => `
                <tr>
                  <td><strong>Uge ${ct.week}</strong></td>
                  <td>${escapeHtml(ct.title)}</td>
                  <td>${(ct.arenas || []).join(', ')}</td>
                  <td>${escapeHtml(ct.notes || '')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </section>
      ` : ''}

      ${printOpts.includeCourses ? `
        <section class="print-section">
          <h2>6. Alle fagbeskrivelser & lektionsplaner (${activeOfferings.length} fag)</h2>
          ${activeOfferings.map(o => {
            const grp = FAGGRUPPER[o.group]?.label || o.group;
            const lessons = (o.lessons || []).filter(l => !l.archived && !l.benched).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
            const pObj = (sem.periods || []).find(p => p.id === o.periodId);
            const { lessonAlerts } = analyzeOfferingSchedule(sem, o, lessons, pObj);
            return `
              <div class="print-course">
                <h3>${escapeHtml(o.title)} <span class="muted">(${escapeHtml(grp)} · ${escapeHtml(o.periodId)})</span></h3>
                <p class="small"><strong>Lærere:</strong> ${escapeHtml(fmtTeachers(o.teachers))} · <strong>Sprog:</strong> ${escapeHtml(o.language)} · <strong>Timer:</strong> ${o.plannedHours} t. · <strong>UBAK:</strong> ${getEffectiveUbakPct(o)}%</p>
                ${(() => {
                  const sp = getSplitPurposeAndDescription(o);
                  const stories = getNormalizedPracticeStories(o, store.state.teachers);
                  return `
                    ${sp.purpose ? `<div class="print-rich"><strong>Formål:</strong>${sanitizeHtmlBasic(sp.purpose)}</div>` : ''}
                    ${sp.description ? `<div class="print-rich"><strong>Kort fagbeskrivelse:</strong>${sanitizeHtmlBasic(sp.description)}</div>` : ''}
                    ${o.ubakExamples ? `<div class="print-rich"><strong>Eksempler på UBAK:</strong>${sanitizeHtmlBasic(o.ubakExamples)}</div>` : ''}
                    ${stories.map(st => {
                      const auth = st.authorName ? (st.authorInitials ? `${st.authorName} (${st.authorInitials})` : st.authorName) : st.authorInitials;
                      const meta = [auth, st.date].filter(Boolean).join(' · ');
                      return `<div class="print-rich"><strong>${escapeHtml(st.title)}${meta ? ` <span class="muted">(${escapeHtml(meta)})</span>` : ''}:</strong>${sanitizeHtmlBasic(st.content)}</div>`;
                    }).join('')}
                  `;
                })()}
                ${lessons.length ? `
                  <table>
                    <thead><tr><th>Dato</th><th>Tid</th><th>Tema / Indhold</th><th>Lærer</th><th>UBAK</th></tr></thead>
                    <tbody>
                      ${lessons.map(l => `
                        <tr>
                          <td>${escapeHtml(l.date)}</td>
                          <td>${escapeHtml(l.time)}</td>
                          <td><strong>${escapeHtml(l.title || ((l.agendaItems?.length) ? 'Dagsorden / Orientering' : '(Emne ikke fastlagt endnu)'))}</strong>${(l.agendaItems?.length) ? `<br/><span class="small">📢 ${l.agendaItems.map(a => escapeHtml(a.title)).join(' · ')}</span>` : ''}${l.content ? `<br/>${escapeHtml(l.content)}` : ''}</td>
                          <td>${escapeHtml(teacherMap.get(l.teacher)?.initials || '')}</td>
                          <td>${l.ubakPct}%</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                ` : '<p class="small muted"><em>Lektionskalender afventer udfyldelse.</em></p>'}
              </div>
            `;
          }).join('')}
        </section>
      ` : ''}
    </article>
  `;

  container.querySelectorAll('.popt').forEach(chk => {
    chk.addEventListener('change', (e) => {
      printOpts[e.target.dataset.k] = e.target.checked;
      renderPrintView(container, store);
    });
  });

  container.querySelector('#btn-do-print')?.addEventListener('click', () => window.print());
}
