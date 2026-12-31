import {
  analyzeOfferingSchedule,
  buildDateRangeColumns,
  computeVisualScheduleStats,
  extractNormalWeekStandaloneModules,
  formatSpecialDateTimeSpan,
  isLessonEffectivelyCancelled,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import {
  getNormalizedPracticeStories,
  getSplitPurposeAndDescription
} from '../domain/course-prose-helpers.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { evaluateLawChecklistReport } from '../domain/law-checklist.js';
import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
import { getNormalizedSchoolDocs, hasMeaningfulDocHtml } from '../domain/school-docs-helpers.js';
import {
  buildEffectiveSubTrackSchedule,
  normalizeSpecialWeekSubTracks,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import {
  calculateCompliance,
  calculateTeacherHoursBreakdown,
  getEffectiveUbakPct
} from '../domain/ubak-engine.js';
import { normalizeLinksArray } from './links-helper.js';
import { sanitizeHtmlBasic } from './rich-editor.js';
import { renderStaticVisualScheduleHtml } from './schedule-print.js';
import { escapeHtml } from './utils.js';

const printOpts = {
  includeLawChecklist: true,
  includeDocs: true,
  includeBaseSchedule: true,
  includeWeeks: true,
  includeSpecialWeeks: true,
  includeCrossThemes: true,
  includeCourses: true
};

export function renderPrintView(container, store, { hidePageHead = false } = {}) {
  const sem = store.getSemester();
  const c = calculateCompliance(sem, store.state.teachers);
  const tb = calculateTeacherHoursBreakdown(sem, store.state.teachers);
  const lawReport = evaluateLawChecklistReport(sem, c);
  const teacherMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const docs = sem.schoolDocs || {};
  const normDocs = getNormalizedSchoolDocs(docs, sem.valuesSummary || '');
  const fmtTeachers = (emails) =>
    (emails || []).map((e) => teacherMap.get(e)?.name || e).join(', ') || 'Ikke tildelt';

  container.innerHTML = `
    ${
      hidePageHead
        ? ''
        : `<div class="no-print page-head">
      <div>
        <h1>Samlet PDF / Print — Hele Indholdsplanen</h1>
        <p class="subtitle">Starter med <strong>Tilsynsoverblik &amp; Lovpligtig Tjekliste</strong> forrest, efterfulgt af værdigrundlag, skemaer, uger, rejser og alle ${activeOfferings.length} fag i ét samlet dokument klar til "Gem som PDF".</p>
      </div>
      <div class="head-actions">
        <button class="btn btn-primary" id="btn-do-print">🖨 Udskriv / Gem samlet PDF</button>
      </div>
    </div>`
    }

    <div class="no-print card" style="margin-bottom:1.25rem;">
      <div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;">
        <strong class="small">Medtag i PDF:</strong>
        <label class="checkbox-line" style="margin:0;"><input type="checkbox" class="popt" data-k="includeLawChecklist" ${printOpts.includeLawChecklist ? 'checked' : ''} /> ⚖️ Lovpligtig tjekliste (forrest)</label>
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

      ${
        printOpts.includeLawChecklist
          ? `
        <section class="print-section print-tilsyn-section">
          <h2>1. Tilsynsoverblik &amp; Lovpligtig Tjekliste (Højskoleloven / FFD)</h2>
          <p class="small muted" style="margin:.15rem 0 .75rem;">
            Hurtigt svar på de centrale tilsynsspørgsmål for <strong>${escapeHtml(sem.title)}</strong> (${lawReport.okCount}/${lawReport.totalCount} punkter dokumenteret opfyldt i data). Detaljerede beskrivelser, ugeskemaer og samtlige lektionsplaner følger i de efterfølgende afsnit.
          </p>

          <div class="print-tilsyn-kpis">
            <div class="ptk-box">
              <div class="ptk-lbl">Worst-case elev-UBAK (Krav ≥ 50%)</div>
              <div class="ptk-val">${c.worstCaseUbakPct.toFixed(1).replace('.', ',')}%</div>
              <div class="ptk-sub">Gns. hele kurset: ${c.avgUbakPct.toFixed(1).replace('.', ',')}%</div>
            </div>
            <div class="ptk-box">
              <div class="ptk-lbl">Undervisningstimer &amp; Ugekrav</div>
              <div class="ptk-val">${c.avgWeeklyHours} t./uge</div>
              <div class="ptk-sub">${c.weekReports.length} uger · ${c.flyttedageCount}/4 flyttedage</div>
            </div>
            <div class="ptk-box">
              <div class="ptk-lbl">Overnatninger ude (§ 17 stk. 1)</div>
              <div class="ptk-val">${c.totalOvernights} / ${c.maxAllowedOvernights} døgn</div>
              <div class="ptk-sub">Maks. ${c.maxConsecutiveNights}/16 i træk</div>
            </div>
            <div class="ptk-box">
              <div class="ptk-lbl">Fastansatte vs. Timelærere (≤ 25%)</div>
              <div class="ptk-val">${tb.fastTeacherPct}% fast</div>
              <div class="ptk-sub">Timelærere: ${c.hourlyTeacherPct}%</div>
            </div>
          </div>

          <h3>1.1 Udarbejdelse og godkendelse af indholdsplanen</h3>
          <table class="print-law-table">
            <thead>
              <tr>
                <th style="width:72px;">Status</th>
                <th style="width:32%;">Lovkrav / Tilsynspunkt</th>
                <th>Dokumentation i indholdsplanen</th>
                <th style="width:130px;">Uddybning</th>
              </tr>
            </thead>
            <tbody>
              ${lawReport.section1
                .map(
                  (item) => `
                <tr>
                  <td><span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ OK' : '⚠ Tjek'}</span></td>
                  <td><strong>${escapeHtml(item.label)}</strong></td>
                  <td>${escapeHtml(item.evidenceText)}${item.note ? `<div class="small" style="margin-top:2px;"><em>Bemærkning: ${escapeHtml(item.note)}</em></div>` : ''}</td>
                  <td class="small muted">${escapeHtml(item.pdfRef)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>

          <h3 style="margin-top:1rem;">1.2 Indhold i indholdsplanen</h3>
          <table class="print-law-table">
            <thead>
              <tr>
                <th style="width:72px;">Status</th>
                <th style="width:32%;">Lovkrav / Tilsynspunkt</th>
                <th>Dokumentation i indholdsplanen</th>
                <th style="width:130px;">Uddybning</th>
              </tr>
            </thead>
            <tbody>
              ${lawReport.section2
                .map(
                  (item) => `
                <tr>
                  <td><span class="badge ${item.ok ? 'badge-ok' : 'badge-warn'}">${item.ok ? '✓ OK' : '⚠ Tjek'}</span></td>
                  <td><strong>${escapeHtml(item.label)}</strong></td>
                  <td>${escapeHtml(item.evidenceText)}${item.note ? `<div class="small" style="margin-top:2px;"><em>Bemærkning: ${escapeHtml(item.note)}</em></div>` : ''}</td>
                  <td class="small muted">${escapeHtml(item.pdfRef)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </section>
      `
          : ''
      }

      ${
        printOpts.includeDocs
          ? `
        <section class="print-section">
          <h2>2. Indholdsplanens formål, værdigrundlag, hovedsigte, samvær &amp; vejledning</h2>
          ${hasMeaningfulDocHtml(normDocs.planPurpose, 5) ? `<div class="print-rich"><h3>Indholdsplanens formål &amp; kursets profil</h3>${sanitizeHtmlBasic(normDocs.planPurpose)}</div>` : ''}
          <div class="print-rich"><h3>Skolens formål &amp; værdigrundlag</h3>${sanitizeHtmlBasic(normDocs.schoolValues)}</div>
          ${hasMeaningfulDocHtml(normDocs.mainAim, 5) ? `<div class="print-rich"><h3>Hovedsigte: Livsoplysning, folkelig oplysning &amp; demokratisk dannelse</h3>${sanitizeHtmlBasic(normDocs.mainAim)}</div>` : ''}
          <div class="print-rich"><h3>Pædagogisk tilrettelagt samvær</h3>${sanitizeHtmlBasic(normDocs.pedagogicalCommunity)}${hasMeaningfulDocHtml(normDocs.teamFramework, 10) ? sanitizeHtmlBasic(normDocs.teamFramework) : ''}</div>
          ${hasMeaningfulDocHtml(normDocs.freeTimeAndBoarding, 5) ? `<div class="print-rich"><h3>Kostskoleliv &amp; elevernes frie tid</h3>${sanitizeHtmlBasic(normDocs.freeTimeAndBoarding)}</div>` : ''}
          <div class="print-rich"><h3>Uddannelses- og erhvervsvejledning</h3>${sanitizeHtmlBasic(normDocs.guidanceDescription)}</div>
          ${hasMeaningfulDocHtml(normDocs.mentorScheme, 5) ? `<div class="print-rich"><h3>Mentorelever &amp; særlige elevgrupper</h3>${sanitizeHtmlBasic(normDocs.mentorScheme)}</div>` : ''}
          <div class="print-rich"><h3>Undervisningssproget</h3>${sanitizeHtmlBasic(normDocs.teachingLanguage)}</div>
          <div class="print-rich"><h3>Lærerne &amp; brug af timelærere</h3>${sanitizeHtmlBasic(normDocs.teachersStatement)}<p class="small"><em>Aktuel opgørelse for ${escapeHtml(sem.title)}: Fastansatte højskolelærere varetager <strong>${tb.fastTeacherPct}%</strong> (${tb.fastTeacherHours} t. af ${tb.totalCourseHours} t.), mens timelærere udgør <strong>${tb.hourlyTeacherPct}%</strong> (${tb.hourlyTeacherHours} t.).</em></p></div>
        </section>
      `
          : ''
      }

      ${
        printOpts.includeBaseSchedule
          ? `
        <section class="print-section">
          <h2>3. Grundskema (Normaluge)</h2>
          ${renderStaticVisualScheduleHtml(sem.baseSchedule || [], { audience: 'student', dayCount: 5, pxPerHour: 32 })}
        </section>
      `
          : ''
      }

      ${
        printOpts.includeWeeks
          ? `
        <section class="print-section">
          <h2>4. Semesteroversigt: Undervisningstimer, Aktivitetsdage & UBAK pr. uge (${c.weekReports.length} uger)</h2>
          <table>
            <thead><tr><th>Uge</th><th>Datoer</th><th>Overskrift & Lovgrundlag</th><th>Dage</th><th>UV-timer</th><th>UBAK t.</th><th>Gns. UBAK</th><th>Worst-case</th><th>Overnat.</th></tr></thead>
            <tbody>
              ${c.weekReports
                .map(
                  (r) => `
                <tr>
                  <td><strong>U${r.week}</strong></td>
                  <td style="white-space:nowrap;">${escapeHtml(r.dateSpanLabel)}</td>
                  <td><strong>${escapeHtml(r.title)}</strong>${r.flytLabel ? `<br/><span class="small muted">${escapeHtml(r.flytLabel)}</span>` : r.notes ? `<br/><span class="small muted">${escapeHtml(r.notes)}</span>` : ''}</td>
                  <td>${r.teachingDays} (${r.reqDays})</td>
                  <td><strong>${r.teachingHours} t.</strong></td>
                  <td>${r.ubakHours} t.</td>
                  <td><strong>${r.ubakPct}%</strong></td>
                  <td>${r.worstUbakPct}%</td>
                  <td>${r.overnightNights || ''}</td>
                </tr>
              `
                )
                .join('')}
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
          ${(() => {
            const tpls = sem.scheduleTemplates || [];
            const dayLbls = {
              man: 'Man',
              tir: 'Tir',
              ons: 'Ons',
              tor: 'Tor',
              fre: 'Fre',
              lor: 'Lør',
              son: 'Søn'
            };
            const rows = [];
            for (const w of sem.weeks || []) {
              if (
                w.kind !== 'normal' ||
                !Array.isArray(w.overrideSchedule) ||
                w.overrideSchedule.length === 0
              )
                continue;
              const wTpl = tpls.find((t) => t.id === w.scheduleTemplateId) || tpls[0] || null;
              const standalone = extractNormalWeekStandaloneModules(
                sem,
                w.week,
                w.overrideSchedule,
                wTpl?.schedule || sem.baseSchedule || []
              ).filter((m) => (m.content || '').trim() || normalizeLinksArray(m.links).length > 0);
              for (const m of standalone) {
                rows.push({ week: w.week, weekTitle: w.title, m });
              }
            }
            if (rows.length === 0) return '';
            return `
              <h3 style="margin-top:.85rem;">Særlige undervisnings- &amp; samværsindslag på normaluger (${rows.length})</h3>
              <table>
                <thead><tr><th>Uge / Dag</th><th>Indslag / Aktivitet</th><th>Indholdsbeskrivelse &amp; UBAK-perspektiv</th><th>Type / UBAK</th></tr></thead>
                <tbody>
                  ${rows
                    .map(({ week, weekTitle, m }) => {
                      const ml = normalizeLinksArray(m.links);
                      return `<tr>
                        <td style="white-space:nowrap;"><strong>U${week}</strong> · ${escapeHtml(dayLbls[m.day] || m.day)} ${escapeHtml(m.start)}–${escapeHtml(m.end)}<br/><span class="small muted">${escapeHtml(weekTitle || '')}</span></td>
                        <td><strong>${escapeHtml(m.title)}</strong>${m.note ? `<br/><span class="small muted">${escapeHtml(m.note)}</span>` : ''}</td>
                        <td>${escapeHtml(m.content || '')}${ml.length ? `<br/><span class="small muted">🔗 ${ml.map((x) => escapeHtml(x.label)).join(' · ')}</span>` : ''}</td>
                        <td>${escapeHtml(formatScheduleBlockTypeLabel(m.type, { short: true, ubakPct: m.ubakPct ?? 0 }))}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>
            `;
          })()}
        </section>
      `
          : ''
      }

      ${
        printOpts.includeSpecialWeeks
          ? `
        <section class="print-section">
          <h2>5. Rejser, Temauger & Særlige dage (${(sem.specialWeeks || []).length})</h2>
          ${(sem.specialWeeks || [])
            .map((sw) => {
              const cDays = buildDateRangeColumns(sw.startDate, sw.endDate);
              const subTracks = normalizeSpecialWeekSubTracks(sw.subTracks).filter((t) => !t.staffOnly);
              const trkSum = summarizeSubTracksHoursAndUbak(sw.schedule || [], subTracks, (sched) =>
                computeVisualScheduleStats(sched, undefined, null, cDays)
              );
              const wLinks = normalizeLinksArray(sw.links);
              const normCommon = cDays
                ? normalizeScheduleForColumns(sw.schedule || [], cDays)
                : sw.schedule || [];
              const modsWithPlan = normCommon.filter(
                (m) =>
                  m.type !== 'pause' &&
                  m.type !== 'praktisk' &&
                  ((m.content || '').trim() || normalizeLinksArray(m.links).length > 0)
              );
              const dayCnt = cDays ? cDays.length : sw.dayCount || 5;
              const tMeta = {
                startDate: sw.startDate,
                startTime: sw.startTime,
                endDate: sw.endDate,
                endTime: sw.endTime
              };

              return `
              <div class="print-course">
                <h3>${escapeHtml(sw.icon || '')} ${escapeHtml(sw.title)} <span class="muted">(Uge ${sw.week})</span></h3>
                <p class="small"><strong>Tidspunkt:</strong> ${escapeHtml(formatSpecialDateTimeSpan(sw))} · <strong>Ansvarlige:</strong> ${escapeHtml(fmtTeachers(sw.leaders))} · <strong>UV-timer:</strong> ${trkSum.avgHours} t.${subTracks.length > 0 ? ` (gns. på tværs af ${subTracks.length} spor)` : ''} · <strong>UBAK:</strong> ${trkSum.worstUbakPct}%${subTracks.length > 0 ? ' (worst-case spor)' : ''} · <strong>Overnatninger:</strong> ${sw.overnightNights}</p>
                ${wLinks.length ? `<p class="small"><strong>🔗 Dokumenter & links:</strong> ${wLinks.map((l) => escapeHtml(l.label)).join(' · ')}</p>` : ''}
                ${sw.purpose ? `<div class="print-rich">${sanitizeHtmlBasic(sw.purpose)}</div>` : ''}
                ${subTracks.length > 0 ? '<h4 style="margin:.45rem 0 .25rem;font-size:.88rem;">🌐 Fællesskema (nedarves af alle spor)</h4>' : ''}
                ${(sw.schedule || []).length > 0 ? renderStaticVisualScheduleHtml(sw.schedule, { audience: 'student', dayCount: dayCnt, customDays: cDays, travelMeta: tMeta, pxPerHour: 28 }) : subTracks.length === 0 ? '<p class="small muted"><em>Særskilt skema afventer udfyldelse.</em></p>' : '<p class="small muted"><em>Ingen fællesmoduler i Fællesskemaet.</em></p>'}
                ${sw.scheduleNotes && sw.scheduleNotes.replace(/<[^>]*>/g, '').trim() ? `<div class="print-rich" style="margin-top:.35rem;padding:.45rem .65rem;background:#f8fafc;border-left:3px solid #2563eb;border-radius:4px;"><strong>Note til skemaet:</strong>${sanitizeHtmlBasic(sw.scheduleNotes)}</div>` : ''}
                ${
                  modsWithPlan.length > 0
                    ? `
                  <table style="margin-top:.5rem;">
                    <thead><tr><th>Dag / Tid</th><th>Modul</th><th>Indholdsplan</th><th>Type / UBAK</th></tr></thead>
                    <tbody>
                      ${modsWithPlan
                        .map((m) => {
                          const ml = normalizeLinksArray(m.links);
                          return `<tr>
                          <td>${escapeHtml(m.day)} · ${escapeHtml(m.start)}–${escapeHtml(m.end)}</td>
                          <td><strong>${escapeHtml(m.title)}</strong>${m.note ? `<br/><span class="small muted">${escapeHtml(m.note)}</span>` : ''}</td>
                          <td>${escapeHtml(m.content || '')}${ml.length ? `<br/><span class="small muted">🔗 ${ml.map((x) => escapeHtml(x.label)).join(' · ')}</span>` : ''}</td>
                          <td>${escapeHtml(formatScheduleBlockTypeLabel(m.type, { short: true, ubakPct: m.ubakPct ?? 0 }))}</td>
                        </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                `
                    : ''
                }

                ${trkSum.trackSummaries
                  .map(({ track, stats }) => {
                    const normTrk = cDays
                      ? normalizeScheduleForColumns(track.schedule || [], cDays)
                      : track.schedule || [];
                    const effSched = buildEffectiveSubTrackSchedule(normCommon, {
                      ...track,
                      schedule: normTrk
                    });
                    const ownModsWithPlan = normTrk.filter(
                      (m) =>
                        m.type !== 'pause' &&
                        m.type !== 'praktisk' &&
                        ((m.content || '').trim() || (m.title || '').trim())
                    );
                    return `
                    <div style="margin-top:.75rem;padding-top:.55rem;border-top:1px dashed #cbd5e1;">
                      <h4 style="margin:0 0 .2rem;font-size:.88rem;">${escapeHtml(track.icon)} Spor: ${escapeHtml(track.name)} <span class="muted">(inkl. Fællesskema: ${stats.hours} UV-timer · ${stats.ubakPct}% UBAK${track.leaders.length ? ` · Lærere: ${escapeHtml(fmtTeachers(track.leaders))}` : ''})</span></h4>
                      ${effSched.length > 0 ? renderStaticVisualScheduleHtml(effSched, { audience: 'student', dayCount: dayCnt, customDays: cDays, travelMeta: tMeta, pxPerHour: 26 }) : ''}
                      ${
                        ownModsWithPlan.length > 0
                          ? `
                        <table style="margin-top:.4rem;">
                          <thead><tr><th>Dag / Tid</th><th>Spor-modul (${escapeHtml(track.name)})</th><th>Indholdsplan</th><th>Type / UBAK</th></tr></thead>
                          <tbody>
                            ${ownModsWithPlan
                              .map((m) => {
                                const ml = normalizeLinksArray(m.links);
                                return `<tr>
                                <td>${escapeHtml(m.day)} · ${escapeHtml(m.start)}–${escapeHtml(m.end)}</td>
                                <td><strong>${escapeHtml(m.title)}</strong>${m.note ? `<br/><span class="small muted">${escapeHtml(m.note)}</span>` : ''}</td>
                                <td>${escapeHtml(m.content || '')}${ml.length ? `<br/><span class="small muted">🔗 ${ml.map((x) => escapeHtml(x.label)).join(' · ')}</span>` : ''}</td>
                                <td>${escapeHtml(formatScheduleBlockTypeLabel(m.type, { short: true, ubakPct: m.ubakPct ?? 0 }))}</td>
                              </tr>`;
                              })
                              .join('')}
                          </tbody>
                        </table>
                      `
                          : ''
                      }
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            `;
            })
            .join('')}
        </section>
      `
          : ''
      }

      ${
        printOpts.includeCrossThemes
          ? `
        <section class="print-section">
          <h2>6. Teams, Vejledning & DGL — Tværgående rød tråd</h2>
          <table>
            <thead><tr><th>Uge</th><th>Emne</th><th>Arenaer</th><th>Fokus</th></tr></thead>
            <tbody>
              ${(sem.crossThemes || [])
                .map(
                  (ct) => `
                <tr>
                  <td><strong>Uge ${ct.week}</strong></td>
                  <td>${escapeHtml(ct.title)}</td>
                  <td>${(ct.arenas || []).join(', ')}</td>
                  <td>${escapeHtml(ct.notes || '')}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </section>
      `
          : ''
      }

      ${
        printOpts.includeCourses
          ? `
        <section class="print-section">
          <h2>7. Alle fagbeskrivelser &amp; lektionsplaner (${activeOfferings.length} fag)</h2>
          ${
            hasMeaningfulDocHtml(normDocs.subjectGroupsOverview, 5)
              ? `<div class="print-rich" style="margin-bottom:1rem;"><h3>Fag &amp; faggrupper</h3>${sanitizeHtmlBasic(normDocs.subjectGroupsOverview)}</div>`
              : ''
          }
          ${activeOfferings
            .map((o) => {
              const grp = FAGGRUPPER[o.group]?.label || o.group;
              const lessons = (o.lessons || [])
                .filter((l) => !l.archived && !l.benched)
                .sort(
                  (a, b) =>
                    (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
                );
              const pObj = (sem.periods || []).find((p) => p.id === o.periodId);
              const { lessonAlerts } = analyzeOfferingSchedule(sem, o, lessons, pObj);
              const cancIds = new Set(
                lessons
                  .filter((l) => isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)))
                  .map((l) => l.id)
              );
              return `
              <div class="print-course">
                <h3>${escapeHtml(o.title)} <span class="muted">(${escapeHtml(grp)} · ${escapeHtml(o.periodId)})</span></h3>
                <p class="small"><strong>Lærere:</strong> ${escapeHtml(fmtTeachers(o.teachers))} · <strong>Sprog:</strong> ${escapeHtml(o.language)} · <strong>Timer:</strong> ${o.plannedHours} t. · <strong>UBAK:</strong> ${getEffectiveUbakPct(o, cancIds)}%</p>
                ${(() => {
                  const sp = getSplitPurposeAndDescription(o);
                  const stories = getNormalizedPracticeStories(o, store.state.teachers);
                  return `
                    ${sp.purpose ? `<div class="print-rich"><strong>Formål:</strong>${sanitizeHtmlBasic(sp.purpose)}</div>` : ''}
                    ${sp.description ? `<div class="print-rich"><strong>Kort fagbeskrivelse:</strong>${sanitizeHtmlBasic(sp.description)}</div>` : ''}
                    ${o.ubakExamples ? `<div class="print-rich"><strong>Eksempler på UBAK:</strong>${sanitizeHtmlBasic(o.ubakExamples)}</div>` : ''}
                    ${stories
                      .map((st) => {
                        const auth = st.authorName
                          ? st.authorInitials
                            ? `${st.authorName} (${st.authorInitials})`
                            : st.authorName
                          : st.authorInitials;
                        const meta = [auth, st.date].filter(Boolean).join(' · ');
                        return `<div class="print-rich"><strong>${escapeHtml(st.title)}${meta ? ` <span class="muted">(${escapeHtml(meta)})</span>` : ''}:</strong>${sanitizeHtmlBasic(st.content)}</div>`;
                      })
                      .join('')}
                  `;
                })()}
                ${
                  lessons.length
                    ? `
                  <table>
                    <thead><tr><th>Dato</th><th>Tid</th><th>Tema / Indhold</th><th>Lærer</th><th>UBAK</th></tr></thead>
                    <tbody>
                      ${lessons
                        .map(
                          (l) => `
                        <tr>
                          <td>${escapeHtml(l.date)}</td>
                          <td>${escapeHtml(l.time)}</td>
                          <td><strong>${escapeHtml(l.title || (l.agendaItems?.length ? 'Dagsorden / Orientering' : '(Emne ikke fastlagt endnu)'))}</strong>${l.agendaItems?.length ? `<br/><span class="small">📢 ${l.agendaItems.map((a) => escapeHtml(a.title)).join(' · ')}</span>` : ''}${l.content ? `<br/>${escapeHtml(l.content)}` : ''}</td>
                          <td>${escapeHtml(teacherMap.get(l.teacher)?.initials || '')}</td>
                          <td>${l.ubakPct}%</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                `
                    : '<p class="small muted"><em>Lektionskalender afventer udfyldelse.</em></p>'
                }
              </div>
            `;
            })
            .join('')}
        </section>
      `
          : ''
      }
    </article>
  `;

  container.querySelectorAll('.popt').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      printOpts[e.target.dataset.k] = e.target.checked;
      renderPrintView(container, store, { hidePageHead });
    });
  });

  container.querySelector('#btn-do-print')?.addEventListener('click', () => window.print());
}
