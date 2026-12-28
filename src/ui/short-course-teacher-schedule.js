/**
 * Skoleårets Eksterne Timelærere på korte kurser + Automatisk Tværgående Lærerskema (inkl. Overlap-alarm, Print & Login-fri QR)
 * under ☀️ Korte Højskolekurser (`src/ui/short-course-teacher-schedule.js`).
 */

import { formatDanishDate, formatShortDayMonth } from '../domain/calendar-engine.js';
import { renderQrCodeSvg } from '../domain/qr-code.js';
import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
import {
  buildCombinedShortCourseTeachers,
  buildShortCourseTeacherWeekSchedule,
  collectShortCourseWeekActiveTeachers,
  getNormalizedSeasonExternalTeachers
} from '../domain/short-courses-engine.js';
import { buildStudentShareUrl, normalizeTeacherWeekShareConfig } from '../domain/student-share.js';
import { renderStaticVisualScheduleHtml } from './schedule-print.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

const tSchedUiState = {
  layout: 'grid', // 'grid' | 'list'
  showMeals: false,
  showQrPanel: false
};

function getCurrentBaseUrl() {
  if (typeof window === 'undefined') return 'https://vih.dk/';
  return `${window.location.origin}${window.location.pathname}`;
}

function suggestInitialsFromName(rawName) {
  const parts = String(rawName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function downloadQrSvgAsPng(svgMarkup, filenameBase) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `${filenameBase || 'VIH-Laererskema-QR'}.png`;
      a.click();
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

function openTeacherScheduleA4Print({ yearDoc, weekEntry, report, showMeals, shareUrl = '' }) {
  const w = window.open('', '_blank', 'width=1020,height=860');
  if (!w) {
    showToast('Tillad pop-up vinduer i browseren for at udskrive lærerskemaet.');
    return;
  }
  const schoolName = window.__vihSettings?.schoolName || 'Vejle Idrætshøjskole';
  const blocksToPrint = showMeals
    ? [...report.blocks, ...report.mealBlocks].sort((a, b) => a.start.localeCompare(b.start))
    : report.blocks;
  const qrMini = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 88, margin: 1 }) : '';

  w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8"/>
    <title>Lærerskema Uge ${weekEntry.weekNum} — ${escapeHtml(report.teacher.name)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; }
      .bar { background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; }
      .bar button { background: #2563eb; color: #fff; border: none; padding: 7px 16px; border-radius: 6px; font-weight: 700; cursor: pointer; }
      .sheet { max-width: 1080px; margin: 12px auto; padding: 0 12px; }
      .hdr { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 10px; }
      .kicker { font-size: 9.5px; font-weight: 800; letter-spacing: 1.5px; color: #1d4ed8; text-transform: uppercase; }
      h1 { margin: 2px 0; font-size: 19px; }
      .meta { font-size: 11px; color: #475569; }
      table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 10px; }
      th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; vertical-align: top; }
      th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; color: #334155; }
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
      <span>👤 Lærerskema: ${escapeHtml(report.teacher.name)} (Uge ${weekEntry.weekNum})</span>
      <button onclick="window.print()">🖨 Udskriv / Gem PDF</button>
    </div>
    <div class="sheet">
      <div class="hdr">
        <div>
          <div class="kicker">${escapeHtml(schoolName)} · PERSONLIGT UNDERVISERSKEMA (${escapeHtml(yearDoc.label)})</div>
          <h1>👤 ${escapeHtml(report.teacher.name)} (${escapeHtml(report.teacher.initials)})${report.teacher.isSeasonExternal ? ' — Ekstern underviser' : ''}</h1>
          <div class="meta">
            <strong>Uge ${weekEntry.weekNum}:</strong> ${escapeHtml(formatDanishDate(weekEntry.minStart))} – ${escapeHtml(formatDanishDate(weekEntry.maxEnd))} ·
            <strong>Moduler:</strong> ${report.blocks.length} (${report.totalActiveHours} t. i alt: ${report.uvHours} UV-t. + ${report.samvaerHours} t. samvær)
            ${report.coursesInvolved.length ? ` · <strong>Kurser:</strong> ${escapeHtml(report.coursesInvolved.join(', '))}` : ''}
          </div>
        </div>
        ${qrMini ? `<div style="text-align:center;">${qrMini}<div style="font-size:8px;color:#475569;">Live mobil-skema</div></div>` : ''}
      </div>

      ${
        blocksToPrint.length > 0
          ? renderStaticVisualScheduleHtml(blocksToPrint, {
              dayCount: report.dayColumns.length || 7,
              customDays: report.dayColumns,
              pxPerHour: 24
            })
          : '<p><em>Ingen skemalagte moduler i denne uge.</em></p>'
      }

      <table>
        <thead>
          <tr>
            <th style="width:120px;">Dag &amp; Tid</th>
            <th style="width:200px;">Kursus / Hold</th>
            <th>Modul, Lokale &amp; Indhold</th>
            <th style="width:80px;">Type</th>
          </tr>
        </thead>
        <tbody>
          ${report.blocks
            .map((b) => {
              const col = report.dayColumns.find((c) => c.key === b.day);
              const dayTxt = col
                ? `${col.label} ${col.isoDate ? formatShortDayMonth(col.isoDate) : ''}`
                : b.day;
              return `
              <tr>
                <td><strong>${escapeHtml(dayTxt)}</strong><br/>${escapeHtml(b.start)}–${escapeHtml(b.end)}</td>
                <td><strong>${escapeHtml(b.contextLabel || 'Fælles')}</strong></td>
                <td>
                  <strong>${escapeHtml(b._origTitle || b.title)}</strong>
                  ${b.note ? ` · <span>📍 ${escapeHtml(b.note)}</span>` : ''}
                  ${b.content ? `<div style="color:#334155;margin-top:2px;">${escapeHtml(b.content)}</div>` : ''}
                  ${b.songs ? `<div style="color:#1d4ed8;margin-top:2px;">🎵 ${escapeHtml(b.songs)}</div>` : ''}
                </td>
                <td>${escapeHtml(formatScheduleBlockTypeLabel(b.type))}</td>
              </tr>
            `;
            })
            .join('')}
        </tbody>
      </table>
    </div></body></html>`);
  w.document.close();
}

/**
 * Renderer modal til håndtering af skoleårets Eksterne Timelærere på korte kurser.
 * @param {{ yearDoc: any }} opts
 * @returns {string}
 */
export function renderExternalTeachersModalHtml({ yearDoc }) {
  const allExt = getNormalizedSeasonExternalTeachers(yearDoc);

  return `
    <div class="modal" id="sc-ext-teachers-modal">
      <div class="modal-card" style="max-width:620px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">👤 Eksterne timelærere — ${escapeHtml(yearDoc.label)} (${allExt.length})</h2>
            <p class="muted small" style="margin:.22rem 0 0;">
              Opret eksterne timelærere og gæsteundervisere til skoleårets korte kurser (fx musiklærer, børneinstruktører eller værkstedslærere). De vises sammen med skolens lærere på alle korte kurser i ${escapeHtml(yearDoc.id)} og tæller som timelærere i 25 %-regnskabet — uden at støje på de lange kurser.
            </p>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-ext-teachers-modal" title="Luk">✕</button>
        </div>

        <form id="form-add-sc-ext-teacher" style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:.75rem .85rem;margin-bottom:.9rem;">
          <div class="small" style="font-weight:700;margin-bottom:.45rem;">+ Tilføj ekstern timelærer til korte kurser i ${escapeHtml(yearDoc.id)}</div>
          <div style="display:grid;grid-template-columns:1.35fr 82px 1.15fr auto;gap:.45rem;align-items:center;">
            <input type="text" name="name" id="inp-scext-name" placeholder="Fulde navn (fx Mads Musik)" required style="font-size:.83rem;padding:.36rem .55rem;" />
            <input type="text" name="initials" id="inp-scext-inits" placeholder="Init." required maxlength="5" style="font-size:.83rem;padding:.36rem .45rem;text-transform:uppercase;text-align:center;font-weight:700;" />
            <input type="text" name="note" placeholder="Fag/rolle (fx Musik, Børn)" style="font-size:.83rem;padding:.36rem .55rem;" />
            <button type="submit" class="btn btn-sm btn-primary">+ Tilføj</button>
          </div>
        </form>

        <div style="display:flex;flex-direction:column;gap:.42rem;max-height:360px;overflow-y:auto;">
          ${
            allExt.length === 0
              ? '<div class="empty-box" style="padding:1rem;">Ingen eksterne timelærere oprettet på skoleårets korte kurser endnu.</div>'
              : allExt
                  .map(
                    (ext) => `
                  <div class="sc-ext-teacher-row" data-extid="${escapeHtml(ext.id)}" style="display:grid;grid-template-columns:1.35fr 74px 1.15fr auto auto;gap:.4rem;align-items:center;padding:.38rem .5rem;border:1px solid var(--border);border-radius:8px;background:#fff;">
                    <input type="text" class="scext-edit-name" value="${escapeHtml(ext.name)}" aria-label="Navn" style="font-size:.83rem;padding:.28rem .48rem;font-weight:600;" />
                    <input type="text" class="scext-edit-inits" value="${escapeHtml(ext.initials)}" aria-label="Initialer" maxlength="5" style="font-size:.82rem;padding:.28rem .35rem;text-transform:uppercase;text-align:center;font-weight:700;" />
                    <input type="text" class="scext-edit-note" value="${escapeHtml(ext.note || '')}" placeholder="Fag/rolle..." aria-label="Fag eller rolle" style="font-size:.82rem;padding:.28rem .48rem;" />
                    <button type="button" class="btn btn-sm btn-outline btn-save-scext" data-extid="${escapeHtml(ext.id)}">Gem</button>
                    <button type="button" class="btn btn-sm btn-danger-outline btn-del-scext" data-extid="${escapeHtml(ext.id)}" data-name="${escapeHtml(ext.name)}" title="Fjern ekstern timelærer">🗑</button>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

/**
 * Binder events på modalen til Eksterne Timelærere.
 * @param {HTMLElement} container
 * @param {any} store
 * @param {any} yearDoc
 * @param {{ onClose: () => void, onChanged: () => void }} hooks
 */
export function bindExternalTeachersModalEvents(container, store, yearDoc, { onClose, onChanged }) {
  const modal = container.querySelector('#sc-ext-teachers-modal');
  if (!modal) return;

  modal.querySelector('#btn-close-ext-teachers-modal')?.addEventListener('click', onClose);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) onClose();
  });

  const nameInp = /** @type {HTMLInputElement | null} */ (modal.querySelector('#inp-scext-name'));
  const initsInp = /** @type {HTMLInputElement | null} */ (modal.querySelector('#inp-scext-inits'));
  let manualInits = false;
  initsInp?.addEventListener('input', () => {
    manualInits = Boolean(initsInp.value.trim());
  });
  nameInp?.addEventListener('input', () => {
    if (!manualInits && initsInp) {
      initsInp.value = suggestInitialsFromName(nameInp.value);
    }
  });

  modal.querySelector('#form-add-sc-ext-teacher')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const name = fdStr(fd, 'name').trim();
    const initials = (fdStr(fd, 'initials').trim() || suggestInitialsFromName(name)).toUpperCase();
    const note = fdStr(fd, 'note').trim();
    if (!name || !initials) return;
    await store.addShortCourseExternalTeacher(yearDoc.id, { name, initials, note });
    showToast(`👤 Tilføjede ekstern timelærer "${name} (${initials})"`);
    onChanged();
  });

  modal.querySelectorAll('.btn-save-scext').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const extId = btn.dataset.extid || '';
      const row = btn.closest('.sc-ext-teacher-row');
      if (!extId || !row) return;
      const nEl = /** @type {HTMLInputElement | null} */ (row.querySelector('.scext-edit-name'));
      const iEl = /** @type {HTMLInputElement | null} */ (row.querySelector('.scext-edit-inits'));
      const ntEl = /** @type {HTMLInputElement | null} */ (row.querySelector('.scext-edit-note'));
      await store.updateShortCourseExternalTeacher(yearDoc.id, extId, {
        name: (nEl?.value || '').trim(),
        initials: (iEl?.value || '').trim().toUpperCase(),
        note: (ntEl?.value || '').trim()
      });
      showToast('✓ Opdaterede ekstern timelærer');
      onChanged();
    });
  });

  modal.querySelectorAll('.btn-del-scext').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const extId = btn.dataset.extid || '';
      const nm = btn.dataset.name || 'denne timelærer';
      if (!extId) return;
      if (!confirm(`Vil du fjerne den eksterne timelærer "${nm}" fra ${yearDoc.label}?`)) return;
      await store.deleteShortCourseExternalTeacher(yearDoc.id, extId);
      showToast(`🗑 Fjernede "${nm}"`);
      onChanged();
    });
  });
}

/**
 * Renderer det tværgående `👤 Lærerskemaer`-arbejdsrum for én kursusuge.
 * @param {Record<string, any>} opts
 */
export function renderShortCourseWeekTeacherSchedulesWorkspace({
  container,
  store,
  yearDoc,
  weekEntry,
  selectedTeacherId = '',
  onBack,
  onSelectTeacher,
  onOpenCourse,
  onOpenExternalTeachersModal
}) {
  const activeTeachersInWeek = collectShortCourseWeekActiveTeachers(
    yearDoc,
    weekEntry.weekKey,
    store.state.teachers
  );
  const allCombinedPool = buildCombinedShortCourseTeachers(store.state.teachers, yearDoc).filter(
    (t) => t && !t.archived && !t.mergedInto && !String(t.role || '').startsWith('calendar_')
  );

  const chosenId =
    (selectedTeacherId && allCombinedPool.some((t) => t.id === selectedTeacherId)
      ? selectedTeacherId
      : activeTeachersInWeek[0]?.teacher?.id || allCombinedPool[0]?.id) || '';

  const report = chosenId
    ? buildShortCourseTeacherWeekSchedule(yearDoc, weekEntry.weekKey, chosenId, store.state.teachers)
    : null;

  const shareKey = `${weekEntry.weekKey}::${chosenId}`;
  const shareCfg = normalizeTeacherWeekShareConfig(yearDoc.teacherWeekShares?.[shareKey]);
  const shareUrl =
    shareCfg.enabled && shareCfg.shareId ? buildStudentShareUrl(getCurrentBaseUrl(), shareCfg.shareId) : '';
  const qrSvg = shareUrl ? renderQrCodeSvg(shareUrl, { sizePx: 184, margin: 2 }) : '';

  const gridBlocks = report
    ? tSchedUiState.showMeals
      ? [...report.blocks, ...report.mealBlocks].sort((a, b) => a.start.localeCompare(b.start))
      : report.blocks
    : [];

  const notYetInChips = allCombinedPool.filter(
    (t) => !activeTeachersInWeek.some((at) => at.teacher.id === t.id)
  );

  container.innerHTML = `
    <div class="course-page">
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-tsched-back">← Tilbage til Korte kurser</button>
          <div style="display:flex;align-items:center;gap:.5rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">👤 Tværgående Lærerskemaer — Uge ${weekEntry.weekNum}</h1>
            <span class="badge badge-info">${escapeHtml(formatDanishDate(weekEntry.minStart))} – ${escapeHtml(formatDanishDate(weekEntry.maxEnd))}</span>
          </div>
          <p class="subtitle">
            Samler automatisk alle moduler på tværs af ugens fællesrammer, sideløbende kurser og spor — med overlap-tjek og login-fri QR-deling til mobilen.
          </p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-outline" id="btn-tsched-manage-ext">👤 Eksterne timelærere</button>
          ${
            report
              ? `
            <button type="button" class="btn btn-sm ${shareCfg.enabled ? 'btn-primary' : 'btn-outline'}" id="btn-tsched-toggle-qr-panel">
              📱 ${shareCfg.enabled ? 'QR & Mobil-link ✓' : 'Login-fri QR & Link'}
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-tsched-print">🖨 Print PDF</button>
          `
              : ''
          }
        </div>
      </div>

      <!-- LÆRER-VÆLGER FOR UGEN -->
      <div class="card" style="padding:.85rem 1rem;">
        <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
          <span class="small muted" style="font-weight:700;">Undervisere i Uge ${weekEntry.weekNum}:</span>
          ${
            activeTeachersInWeek.length === 0
              ? '<span class="small muted">Ingen lærere sat på moduler eller kurser i denne uge endnu — sæt lærere direkte på skemabrikkerne eller vælg en lærer herunder:</span>'
              : activeTeachersInWeek
                  .map((entry) => {
                    const t = entry.teacher;
                    const isAct = t.id === chosenId;
                    const eShare = yearDoc.teacherWeekShares?.[`${weekEntry.weekKey}::${t.id}`];
                    return `
                    <button type="button"
                            class="prop-tab btn-tsched-pick-teacher ${isAct ? 'active is-live' : ''}"
                            data-tid="${escapeHtml(t.id)}">
                      <span>${t.isSeasonExternal ? '👤' : '🎓'} ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</span>
                      <span class="prop-init">${entry.totalActiveHours} t.</span>
                      ${entry.conflictsCount > 0 ? '<span title="Dobbeltbooket / tidsoverlap!">⚠️</span>' : ''}
                      ${eShare?.enabled ? '<span title="Aktivt login-frit QR-link">📱</span>' : ''}
                    </button>
                  `;
                  })
                  .join('')
          }

          ${
            notYetInChips.length > 0
              ? `
            <select id="sel-tsched-other-teacher" style="font-size:.8rem;padding:.28rem .5rem;max-width:220px;" aria-label="Vælg anden underviser">
              <option value="">+ Vis anden underviser...</option>
              ${notYetInChips
                .map(
                  (t) =>
                    `<option value="${escapeHtml(t.id)}" ${t.id === chosenId ? 'selected' : ''}>${escapeHtml(t.initials)} — ${escapeHtml(t.name)}${t.isSeasonExternal ? ' (Ekstern)' : ''}</option>`
                )
                .join('')}
            </select>
          `
              : ''
          }
        </div>
      </div>

      ${
        !report
          ? '<div class="card empty-box">Vælg eller opret en underviser for at se ugeskemaet.</div>'
          : `
        ${
          tSchedUiState.showQrPanel || shareCfg.enabled
            ? `
          <div class="card sc-teacher-qr-card" style="padding:.95rem 1.1rem;border-color:${shareCfg.enabled ? '#93c5fd' : 'var(--border)'};background:${shareCfg.enabled ? '#f8fbff' : '#fff'};">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;">
              <div style="flex:1;min-width:260px;">
                <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">
                  <strong>📱 Login-frit mobilskema for ${escapeHtml(report.teacher.name)} (Uge ${weekEntry.weekNum})</strong>
                  <span class="badge ${shareCfg.enabled ? 'badge-ok' : 'badge-neutral'}">${shareCfg.enabled ? '🟢 Aktivt link' : 'Slået fra'}</span>
                </div>
                <p class="small muted" style="margin:.25rem 0 .65rem;">
                  Underviseren kan åbne linket eller scanne QR-koden direkte på sin telefon <strong>helt uden login</strong>. Skemaet viser kun ${escapeHtml(report.teacher.name)}s egne moduler, lokaler og sange — og opdaterer sig selv live, hvis der flyttes rundt i ugens kurser.
                </p>

                ${
                  shareCfg.enabled && shareUrl
                    ? `
                  <div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.6rem;">
                    <input type="text" readonly value="${escapeHtml(shareUrl)}" id="inp-tsched-share-url" style="flex:1;min-width:220px;font-size:.8rem;background:#fff;" />
                    <button type="button" class="btn btn-sm btn-primary" id="btn-tsched-copy-url">📋 Kopiér link</button>
                    <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-outline">↗ Åbn visning</a>
                    <button type="button" class="btn btn-sm btn-outline" id="btn-tsched-dl-qr">⬇ QR (.png)</button>
                  </div>

                  <div style="display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;">
                    <label class="checkbox-line small" style="margin:0;">
                      <input type="checkbox" id="chk-tsched-qr-meals" ${shareCfg.showMeals ? 'checked' : ''} />
                      <span>Medtag fælles måltider på mobilskemaet</span>
                    </label>
                    <input type="text" id="inp-tsched-qr-msg" value="${escapeHtml(shareCfg.message || '')}" placeholder="Valgfri besked øverst (fx 'Velkommen — nøgle i receptionen')..." style="flex:1;min-width:220px;font-size:.8rem;padding:.28rem .5rem;" />
                    <button type="button" class="btn-link-tiny" id="btn-tsched-regen-qr" title="Ugyldiggør gammelt link og opret en ny QR-kode">↻ Nyt link</button>
                  </div>
                `
                    : ''
                }
              </div>

              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:.5rem;">
                <div style="display:flex;gap:.4rem;">
                  <button type="button" class="btn btn-sm ${shareCfg.enabled ? 'btn-danger-outline' : 'btn-primary'}" id="btn-tsched-enable-qr">
                    ${shareCfg.enabled ? 'Slå link fra' : '🟢 Aktivér QR & Mobil-link'}
                  </button>
                  ${
                    !shareCfg.enabled
                      ? `<button type="button" class="btn btn-sm btn-outline" id="btn-tsched-hide-qr-panel">Luk ✕</button>`
                      : ''
                  }
                </div>
                ${
                  shareCfg.enabled && qrSvg
                    ? `<div style="padding:6px;background:#fff;border:1px solid #cbd5e1;border-radius:10px;">${qrSvg}</div>`
                    : ''
                }
              </div>
            </div>
          </div>
        `
            : ''
        }

        ${
          report.conflicts.length > 0
            ? `
          <div class="card" style="background:#fef2f2;border-color:#fca5a5;padding:.8rem 1rem;">
            <strong style="color:#991b1b;font-size:.88rem;">⚠️ Dobbeltbooking fundet (${report.conflicts.length} tidsoverlap i Uge ${weekEntry.weekNum}):</strong>
            <div style="display:flex;flex-direction:column;gap:.3rem;margin-top:.35rem;font-size:.82rem;color:#7f1d1d;">
              ${report.conflicts
                .map(
                  (cf) => `
                <div>
                  • <strong>${escapeHtml(cf.dayLabel)} kl. ${escapeHtml(cf.overlapStart)}–${escapeHtml(cf.overlapEnd)}:</strong>
                  "${escapeHtml(cf.blockA._origTitle)}" (${escapeHtml(cf.blockA.contextLabel)}) overlapper med
                  "${escapeHtml(cf.blockB._origTitle)}" (${escapeHtml(cf.blockB.contextLabel)})
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;margin-bottom:.85rem;">
            <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
              <strong style="font-size:1rem;">${escapeHtml(report.teacher.name)} (${escapeHtml(report.teacher.initials)})</strong>
              <span class="badge ${report.teacher.employment === 'timelaerer' ? 'badge-warn' : 'badge-ok'}">
                ${report.teacher.isSeasonExternal ? `Ekstern timelærer${report.teacher.note ? ` · ${escapeHtml(report.teacher.note)}` : ''}` : report.teacher.employment === 'timelaerer' ? 'Timelærer' : 'Fastansat højskolelærer'}
              </span>
              <span class="chip" style="margin:0;"><strong>${report.blocks.length}</strong> moduler</span>
              <span class="chip" style="margin:0;"><strong>${report.uvHours}</strong> UV-timer</span>
              ${report.samvaerHours > 0 ? `<span class="chip" style="margin:0;"><strong>${report.samvaerHours}</strong> t. samvær</span>` : ''}
              ${
                report.leaderCourseTitles.length > 0
                  ? `<span class="small muted">· Kursus-/sporleder på: <strong>${escapeHtml(report.leaderCourseTitles.join(', '))}</strong></span>`
                  : ''
              }
            </div>

            <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
              ${
                report.mealBlocks.length > 0
                  ? `
                <button type="button" class="chip chip-btn ${tSchedUiState.showMeals ? 'is-active-preset' : ''}" id="btn-tsched-toggle-meals" style="margin:0;">
                  ☕ ${tSchedUiState.showMeals ? 'Skjul måltider' : `Vis fælles måltider (${report.mealBlocks.length})`}
                </button>
              `
                  : ''
              }
              <div class="vsched-view-toggle">
                <button type="button" class="vv-btn ${tSchedUiState.layout === 'grid' ? 'active' : ''}" data-tlay="grid">▦ Skema</button>
                <button type="button" class="vv-btn ${tSchedUiState.layout === 'list' ? 'active' : ''}" data-tlay="list">☰ Liste</button>
              </div>
            </div>
          </div>

          ${
            report.blocks.length === 0
              ? `
            <div class="empty-box" style="padding:1.4rem;">
              <strong>${escapeHtml(report.teacher.name)}</strong> står endnu ikke påsat enkelte skemabrikker i Uge ${weekEntry.weekNum}.<br/>
              <span class="small muted">Åbn et af ugens kurser eller fællesrammer og klik på de skemabrikker, hvor ${escapeHtml(report.teacher.name.split(' ')[0])} skal undervise — så samles hele skemaet automatisk her.</span>
            </div>
          `
              : tSchedUiState.layout === 'grid'
                ? renderStaticVisualScheduleHtml(gridBlocks, {
                    dayCount: report.dayColumns.length || 7,
                    customDays: report.dayColumns,
                    pxPerHour: 38
                  })
                : `
              <div class="sw-modplan-days">
                ${report.dayColumns
                  .map((col) => {
                    const dayMods = gridBlocks
                      .filter((b) => b.day === col.key)
                      .sort((a, b) => a.start.localeCompare(b.start));
                    if (dayMods.length === 0) return '';
                    return `
                    <div class="sw-mod-daygroup">
                      <div class="sw-mod-dayhead">${escapeHtml(col.label)} (${escapeHtml(formatDanishDate(col.isoDate))})</div>
                      <div class="lesson-cards-stack">
                        ${dayMods
                          .map(
                            (m) => `
                          <div class="lcard3" style="border-left:4px solid ${escapeHtml(m._hasConflict ? '#ef4444' : m.color || '#2563eb')};padding:.6rem .85rem;display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;">
                            <div style="min-width:0;flex:1;">
                              <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                                <strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong>
                                <span class="badge badge-info">${escapeHtml(m.contextLabel || 'Fælles')}</span>
                                <strong>${escapeHtml(m._origTitle || m.title)}</strong>
                                ${m._hasConflict ? '<span class="badge badge-bad">⚠️ Overlap</span>' : ''}
                                ${m.note ? `<span class="small muted">📍 ${escapeHtml(m.note)}</span>` : ''}
                              </div>
                              ${m.content ? `<div class="small muted" style="margin-top:3px;">${escapeHtml(m.content)}</div>` : ''}
                              ${m.songs ? `<div class="small" style="margin-top:3px;color:var(--color-brand-700);">🎵 ${escapeHtml(m.songs)}</div>` : ''}
                            </div>
                            <div style="display:flex;align-items:center;gap:.4rem;">
                              <span class="badge badge-neutral">${escapeHtml(formatScheduleBlockTypeLabel(m.type))}</span>
                              ${
                                m.courseId
                                  ? `<button type="button" class="btn btn-sm btn-outline btn-tsched-open-course" data-scid="${escapeHtml(m.courseId)}">Åbn kursus →</button>`
                                  : ''
                              }
                            </div>
                          </div>
                        `
                          )
                          .join('')}
                      </div>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            `
          }
        </div>
      `
      }
    </div>
  `;

  const rerender = () =>
    renderShortCourseWeekTeacherSchedulesWorkspace({
      container,
      store,
      yearDoc: store.getShortCourseYear(yearDoc.id),
      weekEntry,
      selectedTeacherId: chosenId,
      onBack,
      onSelectTeacher,
      onOpenCourse,
      onOpenExternalTeachersModal
    });

  container.querySelector('#btn-tsched-back')?.addEventListener('click', () => onBack());
  container.querySelector('#btn-tsched-manage-ext')?.addEventListener('click', () => {
    if (onOpenExternalTeachersModal) onOpenExternalTeachersModal();
  });

  container.querySelectorAll('.btn-tsched-pick-teacher').forEach((el) => {
    el.addEventListener('click', () => {
      const tid = /** @type {HTMLElement} */ (el).dataset.tid || '';
      if (tid) onSelectTeacher(tid);
    });
  });

  container.querySelector('#sel-tsched-other-teacher')?.addEventListener('change', (e) => {
    const val = /** @type {HTMLSelectElement} */ (e.target).value;
    if (val) onSelectTeacher(val);
  });

  container.querySelectorAll('[data-tlay]').forEach((el) => {
    el.addEventListener('click', () => {
      tSchedUiState.layout = /** @type {HTMLElement} */ (el).dataset.tlay || 'grid';
      rerender();
    });
  });

  container.querySelector('#btn-tsched-toggle-meals')?.addEventListener('click', () => {
    tSchedUiState.showMeals = !tSchedUiState.showMeals;
    rerender();
  });

  container.querySelectorAll('.btn-tsched-open-course').forEach((el) => {
    el.addEventListener('click', () => {
      const scid = /** @type {HTMLElement} */ (el).dataset.scid || '';
      if (scid && onOpenCourse) onOpenCourse(scid);
    });
  });

  container.querySelector('#btn-tsched-print')?.addEventListener('click', () => {
    if (!report) return;
    openTeacherScheduleA4Print({
      yearDoc,
      weekEntry,
      report,
      showMeals: tSchedUiState.showMeals,
      shareUrl
    });
  });

  container.querySelector('#btn-tsched-toggle-qr-panel')?.addEventListener('click', () => {
    tSchedUiState.showQrPanel = !tSchedUiState.showQrPanel;
    rerender();
  });

  container.querySelector('#btn-tsched-hide-qr-panel')?.addEventListener('click', () => {
    tSchedUiState.showQrPanel = false;
    rerender();
  });

  container.querySelector('#btn-tsched-enable-qr')?.addEventListener('click', async () => {
    if (!chosenId) return;
    const nextEnabled = !shareCfg.enabled;
    tSchedUiState.showQrPanel = nextEnabled;
    await store.saveShortCourseTeacherWeekShare(yearDoc.id, weekEntry.weekKey, chosenId, {
      enabled: nextEnabled
    });
    showToast(
      nextEnabled
        ? '🟢 Login-frit QR-link til lærerskemaet er aktiveret!'
        : '🔒 Delingslink til lærerskemaet er slået fra'
    );
    rerender();
  });

  container.querySelector('#btn-tsched-copy-url')?.addEventListener('click', async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('📋 Link kopieret til udklipsholder');
    } catch {
      const inp = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-tsched-share-url'));
      inp?.select();
      showToast('Markér og kopiér linket fra feltet');
    }
  });

  container.querySelector('#btn-tsched-dl-qr')?.addEventListener('click', () => {
    if (qrSvg && report) {
      downloadQrSvgAsPng(qrSvg, `VIH-Laererskema-Uge${weekEntry.weekNum}-${report.teacher.initials}`);
    }
  });

  container.querySelector('#chk-tsched-qr-meals')?.addEventListener('change', async (e) => {
    const chk = /** @type {HTMLInputElement} */ (e.target);
    await store.saveShortCourseTeacherWeekShare(yearDoc.id, weekEntry.weekKey, chosenId, {
      showMeals: chk.checked
    });
    showToast('✓ Opdaterede mobilskema');
    rerender();
  });

  container.querySelector('#inp-tsched-qr-msg')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    await store.saveShortCourseTeacherWeekShare(yearDoc.id, weekEntry.weekKey, chosenId, {
      message: inp.value.trim()
    });
    showToast('✓ Gemte velkomstbesked på mobilskemaet');
  });

  container.querySelector('#btn-tsched-regen-qr')?.addEventListener('click', async () => {
    if (
      !confirm(
        'Vil du oprette en ny QR-kode og et nyt link? (Det hidtidige link til denne uge bliver straks ugyldigt).'
      )
    ) {
      return;
    }
    await store.saveShortCourseTeacherWeekShare(
      yearDoc.id,
      weekEntry.weekKey,
      chosenId,
      { enabled: true },
      { regenerateToken: true }
    );
    showToast('↻ Ny QR-kode og nyt link genereret');
    rerender();
  });
}
