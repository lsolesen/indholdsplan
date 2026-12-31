import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
/**
 * Officiel A4/PDF-udskrift af Indholdsplan for Korte Højskolekurser (`src/ui/short-course-print.js`).
 */

import {
  formatDanishDate,
  formatShortDayMonth,
  formatSpecialDateTimeSpan
} from '../domain/calendar-engine.js';
import {
  buildCombinedShortCourseTeachers,
  evaluateShortCourseCompliance,
  SHORT_COURSE_DOC_SECTIONS
} from '../domain/short-courses-engine.js';
import {
  buildCombinedAllTracksSchedule,
  normalizeSpecialWeekSubTracks
} from '../domain/special-week-tracks.js';
import { sanitizeHtmlBasic } from './rich-editor.js';
import { sanitizeSvgMarkup } from './sanitizer.js';
import { renderStaticVisualScheduleHtml } from './schedule-print.js';
import { escapeHtml, showToast } from './utils.js';

function renderSingleCourseMinistryPrintHtml(course, yearDoc, teachersList, includeYearDocsInline = false) {
  teachersList = buildCombinedShortCourseTeachers(teachersList, yearDoc);
  const comp = evaluateShortCourseCompliance(course, yearDoc, teachersList);
  const tMap = new Map((teachersList || []).map((t) => [t.id, t]));
  const leadersTxt =
    (course.leaders || []).map((id) => tMap.get(id)?.name || id).join(', ') || 'Ikke angivet';
  const subTracks = normalizeSpecialWeekSubTracks(course.subTracks).filter((t) => !t.staffOnly);
  const allBlocks =
    subTracks.length > 0 ? buildCombinedAllTracksSchedule(comp.mergedCommon, subTracks) : comp.mergedCommon;
  const nonPause = allBlocks.filter((b) => b && !b.staffOnly && b.type !== 'pause' && b.type !== 'praktisk');
  const colMap = new Map(comp.customDays.map((c) => [c.key, c]));

  return `
    <article class="sc-print-course">
      <div class="sc-course-hdr">
        <div>
          <div class="kicker">${escapeHtml(yearDoc.label)} · KORT HØJSKOLEKURSUS</div>
          <h2>${escapeHtml(course.icon || '☀️')} ${escapeHtml(course.title)}</h2>
          <div class="meta">
            <strong>Periode:</strong> ${escapeHtml(formatSpecialDateTimeSpan(course))} (${comp.courseDays} kursusdøgn = ${String(comp.subsidyWeeks).replace('.', ',')} tilskudsuge) ·
            <strong>Kursusledere:</strong> ${escapeHtml(leadersTxt)} (${comp.fastTeacherPct}% fastansatte)
          </div>
          <div class="meta">
            <strong>Godkendelse:</strong> ${comp.isApproved ? `Godkendt af ${escapeHtml(course.approvedBy || yearDoc.defaultApprover)} den ${escapeHtml(formatDanishDate(course.approvedDate))}` : 'Afventer endelig godkendelsesdato'}
            ${yearDoc.boardDelegationDate ? ` (Bestyrelsesbemyndigelse ${escapeHtml(formatDanishDate(yearDoc.boardDelegationDate))})` : ''}
          </div>
        </div>
      </div>

      <h3>1. Ministerie-tjekliste for kurset (${comp.ministryChecklist.filter((m) => m.ok).length}/10 opfyldt)</h3>
      <table>
        <thead><tr><th style="width:52px;">Tjek</th><th style="width:230px;">Lovkrav</th><th style="width:140px;">Hjemmel</th><th>Dokumentation</th></tr></thead>
        <tbody>
          ${comp.ministryChecklist
            .map(
              (m) => `
            <tr>
              <td><strong>${m.ok ? '✓ OK' : '⚠ Tjek'}</strong></td>
              <td><strong>${escapeHtml(m.title)}</strong></td>
              <td>${escapeHtml(m.lawRef)}</td>
              <td>${escapeHtml(m.evidence)}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>

      <h3>2. Overordnet beskrivelse af kursets indhold &amp; almene perspektiv</h3>
      <div class="rich-box">${course.overviewHtml ? sanitizeHtmlBasic(course.overviewHtml) : '<em>Mangler overordnet kursusbeskrivelse.</em>'}</div>

      <h3>3. Visuelt kursusskema${subTracks.length > 0 ? ' (Fælles + Spor)' : ''}</h3>
      ${comp.trackReports
        .map(
          (tr) => `
        <div style="margin-bottom:8px;">
          ${comp.trackReports.length > 1 ? `<div style="font-weight:700;font-size:11px;margin:4px 0 3px;">${escapeHtml(tr.trackName)} — ${tr.kryds.uvHours} UV-timer · ${tr.kryds.ubakPct}% UBAK · ${tr.kryds.effectiveTeachingDays} hele dage</div>` : ''}
          ${
            tr.schedule.length > 0
              ? renderStaticVisualScheduleHtml(tr.schedule, {
                  audience: 'student',
                  dayCount: comp.customDays.length || 7,
                  customDays: comp.customDays,
                  travelMeta: {
                    startDate: course.startDate,
                    startTime: course.startTime,
                    endDate: course.endDate,
                    endTime: course.endTime
                  },
                  pxPerHour: 24
                })
              : '<p class="meta"><em>Skema er endnu ikke udfyldt.</em></p>'
          }
        </div>
      `
        )
        .join('')}

      <h3>4. Officielt Krydsskema (Dokumentation af hele &amp; halve undervisningsdage)</h3>
      ${comp.trackReports
        .map(
          (tr) => `
        <div style="margin-bottom:6px;">
          ${comp.trackReports.length > 1 ? `<div style="font-weight:700;font-size:10.5px;margin-bottom:2px;">${escapeHtml(tr.trackName)}</div>` : ''}
          <table>
            <thead>
              <tr>
                <th>Dag &amp; Dato</th>
                <th style="text-align:center;">Formiddag (&lt;12)<br/><small>≥ 90 min</small></th>
                <th style="text-align:center;">Eftermiddag (12–18)<br/><small>≥ 90 min</small></th>
                <th style="text-align:center;">Aften (18–24)<br/><small>≥ 90 min</small></th>
                <th style="text-align:center;">UV-timer</th>
                <th style="text-align:center;">Pæd. samvær</th>
                <th style="text-align:center;">Dags-værdi</th>
              </tr>
            </thead>
            <tbody>
              ${tr.kryds.dayRows
                .map(
                  (dr) => `
                <tr>
                  <td><strong>${escapeHtml(dr.label)}</strong> ${dr.isoDate ? `(${escapeHtml(formatShortDayMonth(dr.isoDate))})` : ''}</td>
                  <td style="text-align:center;">${dr.morningCross ? `<strong>✕</strong> (${dr.morningMin}m)` : dr.morningMin ? `(${dr.morningMin}m)` : '—'}</td>
                  <td style="text-align:center;">${dr.afternoonCross ? `<strong>✕</strong> (${dr.afternoonMin}m)` : dr.afternoonMin ? `(${dr.afternoonMin}m)` : '—'}</td>
                  <td style="text-align:center;">${dr.eveningCross ? `<strong>✕</strong> (${dr.eveningMin}m)` : dr.eveningMin ? `(${dr.eveningMin}m)` : '—'}</td>
                  <td style="text-align:center;">${dr.uvHours} t.</td>
                  <td style="text-align:center;">${dr.samvaerHours} t.</td>
                  <td style="text-align:center;"><strong>${String(dr.dayCredit).replace('.', ',')} dag</strong></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
            <tfoot>
              <tr style="background:#f8fafc;font-weight:700;">
                <td colspan="4">SAMLET FOR KURSET (${escapeHtml(tr.trackName)})</td>
                <td style="text-align:center;">${tr.kryds.uvHours} t. (${tr.kryds.ubakPct}% UBAK)</td>
                <td style="text-align:center;">${tr.kryds.samvaerHours} t.</td>
                <td style="text-align:center;">${tr.kryds.effectiveTeachingDays} hele dage</td>
              </tr>
            </tfoot>
          </table>
        </div>
      `
        )
        .join('')}

      <h3>5. Indholdsplan &amp; UBAK-vurdering for skemaets enkelte moduler (${nonPause.length})</h3>
      ${
        nonPause.length === 0
          ? '<p class="meta"><em>Ingen moduler i skemaet.</em></p>'
          : `
        <table>
          <thead><tr><th style="width:115px;">Dag &amp; Tid</th><th style="width:175px;">Modul &amp; Spor</th><th>Pædagogisk indhold &amp; beskrivelse</th><th style="width:88px;">Type &amp; UBAK</th></tr></thead>
          <tbody>
            ${nonPause
              .map((m) => {
                const col = colMap.get(m.day);
                const dTxt = col
                  ? `${col.label} ${col.isoDate ? formatShortDayMonth(col.isoDate) : ''}`
                  : m.day;
                const dispTitle = m._fromSubTrackId && m._origTitle ? m._origTitle : m.title;
                const scopeTxt = m._fromSubTrackId
                  ? `${m._fromSubTrackIcon || ''} ${m._fromSubTrackName}`
                  : m._isFromSharedWeekFrame
                    ? `${m._sharedFrameIcon || '🏡'} ${m._sharedFrameName || 'Fællesramme'}`
                    : subTracks.length > 0
                      ? 'Fællesskema'
                      : '';
                const inits = (Array.isArray(m.teachers) ? m.teachers : [])
                  .map((id) => tMap.get(id)?.initials || id)
                  .filter(Boolean)
                  .join('+');
                return `
                <tr>
                  <td><strong>${escapeHtml(dTxt)}</strong><br/>${escapeHtml(m.start)}–${escapeHtml(m.end)}</td>
                  <td><strong>${escapeHtml(dispTitle)}</strong>${scopeTxt ? `<br/><span class="meta">${escapeHtml(scopeTxt)}</span>` : ''}${inits ? `<br/><span class="meta">Lærer: ${escapeHtml(inits)}</span>` : ''}</td>
                  <td>${escapeHtml(m.content || '—')}</td>
                  <td>${m.type === 'undervisning' ? `<strong>UV (${m.ubakPct ?? 0}%)</strong>` : escapeHtml(formatScheduleBlockTypeLabel(m.type))}</td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      `
      }

      ${
        includeYearDocsInline
          ? `
          <h3>6. Generelle rammer for korte højskolekurser (${escapeHtml(yearDoc.label)})</h3>
          ${comp.effectiveDocs
            .map(
              (d) => `
            <div class="rich-box" style="margin-bottom:6px;">
              <strong>${escapeHtml(d.title)} (${escapeHtml(d.lawRef)})${d.isOverridden ? ' — Tilpasset dette kursus' : ''}</strong>
              <div>${sanitizeHtmlBasic(d.html)}</div>
            </div>
          `
            )
            .join('')}
        `
          : comp.effectiveDocs.some((d) => d.isOverridden)
            ? `
            <h3>6. Kursusspecifikke afvigelser fra skoleårets generelle rammer</h3>
            ${comp.effectiveDocs
              .filter((d) => d.isOverridden)
              .map(
                (d) => `
              <div class="rich-box" style="margin-bottom:6px;">
                <strong>${escapeHtml(d.title)} (${escapeHtml(d.lawRef)})</strong>
                <div>${sanitizeHtmlBasic(d.html)}</div>
              </div>
            `
              )
              .join('')}
          `
            : ''
      }
    </article>
  `;
}

export function openShortCourseOfficialPrint({ yearDoc, courses, teachersList = [], headingLabel = '' }) {
  if (!yearDoc || !Array.isArray(courses) || courses.length === 0) {
    showToast('Ingen korte kurser valgt til udskrift.');
    return;
  }

  const w = window.open('', '_blank', 'width=1060,height=880');
  if (!w) {
    showToast('Tillad pop-up vinduer i browseren for at udskrive indholdsplanen.');
    return;
  }

  const isSingle = courses.length === 1;
  const schoolName = window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole';
  const shortCode = window.__vihSettings?.shortCode || 'VIH';
  const safeLogo = window.__vihSettings?.logoSvg ? sanitizeSvgMarkup(window.__vihSettings.logoSvg) : '';
  const logoHtml = safeLogo
    ? `<div style="width:42px;height:42px;display:flex;align-items:center;justify-content:center;">${safeLogo}</div>`
    : `<div style="width:40px;height:40px;border-radius:8px;background:#1d4ed8;color:#fff;display:grid;place-items:center;font-weight:900;">${escapeHtml(shortCode)}</div>`;

  const mainTitle = isSingle
    ? `Indholdsplan: ${courses[0].title}`
    : `Samlet Indholdsplan — Korte kurser (${headingLabel || yearDoc.label})`;

  w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8"/>
    <title>${escapeHtml(mainTitle)} — ${escapeHtml(schoolName)}</title>
    <style>
      @page { size: A4 portrait; margin: 12mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; line-height: 1.4; }
      .bar { background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; }
      .bar button { background: #2563eb; color: #fff; border: none; padding: 7px 16px; border-radius: 6px; font-weight: 700; cursor: pointer; }
      .sheet { max-width: 860px; margin: 14px auto; padding: 0 14px; }
      .top-brand { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 12px; }
      .kicker { font-size: 9.5px; font-weight: 800; letter-spacing: 1.5px; color: #1d4ed8; text-transform: uppercase; }
      h1 { margin: 2px 0; font-size: 20px; }
      h2 { margin: 2px 0 4px; font-size: 17px; color: #0f172a; }
      h3 { margin: 12px 0 5px; font-size: 12.5px; color: #1e3a8a; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; }
      .meta { font-size: 10.5px; color: #475569; }
      .rich-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px 10px; font-size: 11px; }
      .rich-box p { margin: 3px 0; }
      table { width: 100%; border-collapse: collapse; font-size: 10.2px; margin-bottom: 8px; }
      th, td { border: 1px solid #cbd5e1; padding: 4px 5px; text-align: left; vertical-align: top; }
      th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; color: #334155; }
      .sc-print-course { page-break-before: always; padding-top: 4px; }
      .sc-print-course:first-of-type { page-break-before: auto; }
      .sc-course-hdr { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 7px; padding: 8px 11px; margin-bottom: 8px; }
      .vsched-static { border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; background: #fff; }
      .vsched-grid-head { display: grid; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; font-size: 9.5px; font-weight: 700; text-align: center; }
      .vsched-grid-head > div { padding: 3px 2px; border-left: 1px solid #e2e8f0; }
      .vsched-grid-body { display: grid; position: relative; }
      .vsched-time-col div { font-size: 8px; color: #64748b; text-align: center; border-bottom: 1px dashed #e2e8f0; }
      .vsched-day-col { position: relative; border-left: 1px solid #e2e8f0; }
      .vsched-hour-line { border-bottom: 1px dashed #f1f5f9; }
      .vsched-block { position: absolute; border-radius: 3px; padding: 1.5px 3px; overflow: hidden; font-size: 8px; line-height: 1.12; }
      .vb-head { display: flex; justify-content: space-between; font-size: 7.2px; opacity: .92; }
      .vb-title { font-weight: 700; }
      @media print { .no-print { display: none !important; } .sheet { max-width: none; margin: 0; padding: 0; } }
    </style></head><body>
    <div class="bar no-print">
      <span>🏛️ ${escapeHtml(mainTitle)}</span>
      <button onclick="window.print()">🖨 Udskriv / Gem officiel PDF</button>
    </div>
    <div class="sheet">
      <div class="top-brand">
        ${logoHtml}
        <div>
          <div class="kicker">${escapeHtml(schoolName)} · SLOTS- OG KULTURSTYRELSEN DOKUMENTATION</div>
          <h1>${escapeHtml(mainTitle)}</h1>
          <div class="meta">${escapeHtml(yearDoc.label)} · Standardgodkender: ${escapeHtml(yearDoc.defaultApprover || 'Forstander')} · Udskrevet ${new Date().toLocaleDateString('da-DK')}</div>
        </div>
      </div>

      ${
        !isSingle
          ? `
        <section style="margin-bottom:14px;">
          <h2>Fælles rammer &amp; Standard-indholdsplan for skoleårets korte kurser (${courses.length} kurser)</h2>
          ${SHORT_COURSE_DOC_SECTIONS.map(
            (sec) => `
            <div class="rich-box" style="margin-bottom:6px;">
              <strong>${escapeHtml(sec.title)} (${escapeHtml(sec.lawRef)})</strong>
              <div>${sanitizeHtmlBasic(yearDoc.yearDocs?.[sec.key] || '')}</div>
            </div>
          `
          ).join('')}
        </section>
      `
          : ''
      }

      ${courses.map((c) => renderSingleCourseMinistryPrintHtml(c, yearDoc, teachersList, isSingle)).join('')}
    </div></body></html>`);
  w.document.close();
}
