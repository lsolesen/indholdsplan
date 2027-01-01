/**
 * Sidehoved, sammenfoldelig stamdata/lærerpåsætning og fagets huskeliste (todos) udskilt fra src/ui/courses.js.
 */
import { formatDanishDate, getAvailableScheduleBlockTitles } from '../domain/calendar-engine.js';
import { FAGGRUPPER, getGroupMinUbak } from '../domain/faggrupper.js';
import { formatCourseUserDisplay as formatUserDisplay } from './course-history-modal.js';
import { getCourseSectionOpenPref } from './course-section-prefs.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { renderLivePresenceHostHtml } from './presence-bar.js';
import { openCourseShareModal } from './share-modal.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import {
  escapeHtml,
  fdStr,
  renderShareButtonInnerHtml,
  showToast,
  showUndoToast,
  teacherNames
} from './utils.js';

function sanitizeWebsiteUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(s)) return `https://${s}`;
  return '';
}

/**
 * @param {{
 *   sem: any,
 *   store: any,
 *   offering: any,
 *   groupFilterKey: any,
 *   isAdmin: any,
 *   needsSemesterReview: any,
 *   grp: any,
 *   periodObj: any,
 *   effUbak: any,
 *   underMin: any,
 *   tMap: any,
 *   metaIncomplete: any,
 *   isCompactMobile: any,
 *   showSongs: any
 * }} ctx
 */
export function renderCoursePageHeadAndMetaHtml({
  sem,
  store,
  offering,
  groupFilterKey,
  isAdmin,
  needsSemesterReview,
  grp,
  periodObj,
  effUbak,
  underMin,
  tMap,
  metaIncomplete,
  isCompactMobile,
  showSongs
}) {
  return `
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button class="btn btn-sm btn-outline" id="btn-back-list">← Tilbage til oversigt</button>
          <div style="display:flex;align-items:center;gap:.6rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">${escapeHtml(offering.title)}</h1>
            <span class="chip"><span class="dot" style="background:${grp.color}"></span><strong>${escapeHtml(grp.label)}</strong></span>
            <span class="chip">${escapeHtml(periodObj ? `${periodObj.name} (U${periodObj.startWeek}–${periodObj.endWeek})` : offering.periodId)}</span>
            <span class="badge ${underMin ? 'badge-bad' : 'badge-ok'}">UBAK: ${effUbak}% (min. ${grp.minUbak}%)</span>
            ${offering.archived ? '<span class="badge badge-warn">Arkiveret</span>' : ''}
            ${(() => {
              const safeUrl = sanitizeWebsiteUrl(offering.websiteUrl);
              return safeUrl
                ? `<a class="chip" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(safeUrl)}" style="text-decoration:none;color:var(--color-brand-700);border-color:var(--color-brand-200,#bfdbfe);background:var(--color-brand-50,#eff6ff);font-weight:700;">🌐 Se på vih.dk ↗</a>`
                : '';
            })()}
          </div>
          <p class="subtitle">Auto-gem er aktivt · Faget sidst opdateret ${new Date(offering.updatedAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} af <strong>${escapeHtml(formatUserDisplay(offering.updatedBy, offering.updatedByName, offering.updatedByInitials, tMap))}</strong></p>
        </div>
        <div class="head-actions" style="margin-left:auto;">
          ${renderLivePresenceHostHtml({ semId: sem.id, view: groupFilterKey, entityId: offering.id })}
          ${needsSemesterReview ? `<button type="button" class="btn btn-sm btn-outline" id="btn-mark-reviewed" style="border-color:#f59e0b;background:#fffbeb;color:#92400e;" title="Bekræft at fagbeskrivelse og plan er gennemgået til ${escapeHtml(sem.id)}">✓ Bekræft gennemgået for ${escapeHtml(sem.id)}</button>` : ''}
          <button type="button"
                  class="btn ${offering.studentShare?.enabled ? 'btn-primary' : 'btn-outline'} btn-sm"
                  id="btn-share-course-students"
                  title="Del fagets lektionsplan med eleverne via link og QR-kode (uden login)">
            ${renderShareButtonInnerHtml(Boolean(offering.studentShare?.enabled), 'Del')}
          </button>
          <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" id="btn-print-course">🖨 Udskriv</button>

          <div class="more-menu-wrap" id="course-top-more-wrap">
            <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-course-top-more" title="Versioner, lås version, arkivér eller slet fag">⋯</button>
            <div class="more-menu-dropdown is-right hidden" id="course-top-more-dropdown">
              <button type="button" class="more-menu-item btn-quick-checkpoint-trigger">
                <span>📌 Gem låst version nu...</span>
                <small>Opretter et navngivet gendannelsespunkt</small>
              </button>
              <button type="button" class="more-menu-item btn-open-history">
                <span>🕒 Gemte versioner (${(offering.revisions || []).length})</span>
                <small>Se ændringsspor eller gendan tidligere version</small>
              </button>
              ${
                isAdmin
                  ? `
                <div class="more-menu-sep"></div>
                <button type="button" class="more-menu-item" id="btn-archive-course">
                  <span>${offering.archived ? '↺ Gendan arkiveret fag' : '📦 Arkivér fag'}</span>
                  <small>${offering.archived ? 'Gør faget aktivt igen' : 'Skjuler faget uden at slette historik'}</small>
                </button>
                <button type="button" class="more-menu-item is-danger-item" id="btn-delete-course-perm">
                  <span>🗑 Flyt fag til papirkurv...</span>
                  <small>Skjuler faget (kan gendannes fra Papirkurven)</small>
                </button>
              `
                  : ''
              }
            </div>
          </div>
        </div>
      </div>

      <!-- 1. SAMMENFOLDELIG STAMDATA -->
      <details class="card collapsible-card course-meta-section" id="meta-details" data-course-sec="meta" ${getCourseSectionOpenPref(store.currentUser?.id, offering.id, 'meta', Boolean(metaIncomplete && !isCompactMobile)) ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Stamdata & Lærere</span>
            <div class="summary-pills">
              <span class="chip"><span class="dot" style="background:${grp.color}"></span>${escapeHtml(grp.label)}</span>
              <span class="chip">${escapeHtml(periodObj ? periodObj.name : offering.periodId)}</span>
              <span class="chip">${offering.plannedHours} timer</span>
              <span class="chip">${escapeHtml(offering.language || 'Sprog mangler!')}</span>
              ${teacherNames(offering.teachers, store.state.teachers)}
            </div>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>

        <form id="course-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label>Fagtitel
              <input type="text" name="title" value="${escapeHtml(offering.title)}" required />
            </label>
            <label>Faggruppe / Blok
              <select name="group">
                ${Object.values(FAGGRUPPER)
                  .map(
                    (g) =>
                      `<option value="${g.id}" ${offering.group === g.id ? 'selected' : ''}>${escapeHtml(g.label)} (min ${getGroupMinUbak(sem, g.id)}%)</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label>Periode
              <select name="periodId">
                ${(sem.periods || []).map((p) => `<option value="${p.id}" ${offering.periodId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})</option>`).join('')}
              </select>
            </label>
            <label>Undervisningssprog
              <select name="language">
                ${['Dansk', 'Engelsk', 'Dansk / Engelsk'].map((lang) => `<option value="${lang}" ${offering.language === lang ? 'selected' : ''}>${lang}</option>`).join('')}
              </select>
            </label>
            <label>Planlagte timer i alt
              <input type="number" step="0.25" name="plannedHours" value="${offering.plannedHours}" />
            </label>
            <label>Fagets standard-UBAK (%)
              <input type="number" min="0" max="100" name="ubakPct" value="${offering.ubakPct}" />
            </label>
          </div>

          ${
            offering.group === 'faelles'
              ? (
                  () => {
                    const availTitles = getAvailableScheduleBlockTitles(sem);
                    const curBlock = (offering.scheduleBlockTitle || offering.title || '').trim();
                    if (curBlock && !availTitles.some((t) => t.toLowerCase() === curBlock.toLowerCase())) {
                      availTitles.unshift(curBlock);
                    }
                    return `
              <div style="margin-top:.35rem;max-width:380px;">
                <label>Koblet til skemabrik i ugeskemaet (100 % eksakt match)
                  <select name="scheduleBlockTitle">
                    ${availTitles.map((bt) => `<option value="${escapeHtml(bt)}" ${curBlock.toLowerCase() === bt.toLowerCase() ? 'selected' : ''}>${escapeHtml(bt)}</option>`).join('')}
                  </select>
                </label>
              </div>
            `;
                  }
                )()
              : ''
          }

          <div class="form-grid" style="margin-top:.25rem;">
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="useLessonAvgUbak" ${offering.useLessonAvgUbak ? 'checked' : ''} />
              <span>Udregn UBAK-% automatisk som snit af udfyldte (ikke-aflyste) lektioner</span>
            </label>
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="enableSongLog" ${showSongs ? 'checked' : ''} />
              <span>🎵 Aktivér multi-sanglog (Højskolesangbogen & egne sange)</span>
            </label>
          </div>

          <div class="teacher-picker">
            ${renderTeacherMultiSelectHtml({
              fieldName: 'teachers',
              selectedIds: offering.teachers || [],
              teachers: store.state.teachers,
              label: 'Tildelte undervisere',
              placeholder: 'Søg lærer på navn eller initialer (fx LO, MO)...'
            })}
          </div>
        </form>
      </details>
  `;
}

/**
 * @param {{
 *   store: any,
 *   offering: any,
 *   tMap: any,
 *   isCompactMobile: any
 * }} ctx
 */

/**
 * Sammenklappeligt Hjemmeside-tjek kort (vih.dk) nederst på fagsiden.
 * Åben som standard hvis faget har et link, der endnu ikke er tjekket i dette semester.
 * @param {{ store: any, offering: any }} ctx
 */
export function renderCourseWebsiteSectionHtml({ store, offering }) {
  const safeUrl = sanitizeWebsiteUrl(offering.websiteUrl);
  const st = offering.websiteStatus || '';
  const defaultOpen = Boolean(safeUrl && st !== 'ok');
  const isOpen = getCourseSectionOpenPref(store?.currentUser?.id, offering.id, 'website', defaultOpen);
  const chkWhen = offering.websiteCheckedAt
    ? new Date(offering.websiteCheckedAt).toLocaleDateString('da-DK', { day: '2-digit', month: '2-digit' })
    : '';
  const chkWho = offering.websiteCheckedBy || '';

  const statusBadge = !safeUrl
    ? '<span class="badge badge-neutral">Intet link endnu</span>'
    : st === 'ok'
      ? `<span class="badge badge-ok">✓ Tjekket${chkWho || chkWhen ? ` (${escapeHtml([chkWho, chkWhen].filter(Boolean).join(' · '))})` : ''}</span>`
      : st === 'needs_update'
        ? `<span class="badge badge-warn">⚠ Trænger til rettelse${chkWho ? ` (${escapeHtml(chkWho)})` : ''}</span>`
        : '<span class="badge badge-warn">Ikke tjekket endnu</span>';

  return `
    <details class="card collapsible-card course-prose-section" id="course-website-details" data-course-sec="website" ${isOpen ? 'open' : ''}>
      <summary class="collapsible-summary course-prose-summary">
        <div class="summary-left">
          <span class="summary-title">🌐 Hjemmeside (vih.dk)</span>
          ${statusBadge}
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <div style="display:flex;gap:.55rem;align-items:flex-end;flex-wrap:wrap;">
          <label style="flex:1;min-width:240px;margin:0;">
            <span class="small" style="font-weight:700;">Link til fagbeskrivelse på hjemmesiden (URL)</span>
            <input type="url" id="cw-website-url" value="${escapeHtml(offering.websiteUrl || '')}" placeholder="https://vih.dk/..." />
          </label>
          ${
            safeUrl
              ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="margin-bottom:2px;">🌐 Åbn på vih.dk ↗</a>`
              : ''
          }
        </div>
        ${
          safeUrl
            ? `
          <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin-top:.85rem;padding-top:.75rem;border-top:1px solid var(--border);">
            ${
              st === 'ok'
                ? `<span class="small" style="color:#166534;font-weight:600;">✓ Bekræftet opdateret på vih.dk${chkWho || chkWhen ? ` (${escapeHtml([chkWho, chkWhen].filter(Boolean).join(' · '))})` : ''}</span>
                   <button type="button" class="btn btn-sm btn-outline" id="btn-web-needs-update">⚠ Meld rettelse til redaktør</button>`
                : st === 'needs_update'
                  ? `<span class="small" style="color:#92400e;font-weight:600;">⚠ Meldt til redaktør${offering.websiteNote ? `: ${escapeHtml(offering.websiteNote)}` : ''}</span>
                     <button type="button" class="btn btn-sm btn-primary" id="btn-web-confirm-ok">✓ Markér opdateret</button>
                     <button type="button" class="btn btn-sm btn-outline" id="btn-web-needs-update">✏️ Ret besked</button>`
                  : `<span class="small muted">Har du tjekket, at beskrivelsen på hjemmesiden passer til faget?</span>
                     <button type="button" class="btn btn-sm btn-primary" id="btn-web-confirm-ok">✓ Passer med vih.dk</button>
                     <button type="button" class="btn btn-sm btn-outline" id="btn-web-needs-update">⚠ Trænger til rettelse</button>`
            }
          </div>
        `
            : '<p class="small muted" style="margin:.55rem 0 0;">Når et link til vih.dk er indsat, kan underviseren tjekke og bekræfte beskrivelsen her.</p>'
        }
      </div>
    </details>
  `;
}

export function renderCourseTodosSectionHtml({ store, offering, tMap, isCompactMobile }) {
  const todos = Array.isArray(offering.todos) ? offering.todos : [];
  const openTodos = todos.filter((t) => !t.done).length;
  const assignableTeachers = [
    ...store.state.teachers.filter((t) => !t.archived && (offering.teachers || []).includes(t.id)),
    ...store.state.teachers.filter((t) => !t.archived && !(offering.teachers || []).includes(t.id))
  ];
  return `
          <details class="card collapsible-card course-todos-card course-todos-section" data-course-sec="todos" ${getCourseSectionOpenPref(store.currentUser?.id, offering.id, 'todos', Boolean(openTodos > 0 && !isCompactMobile)) ? 'open' : ''}>
            <summary class="collapsible-summary">
              <div class="summary-left">
                <span class="summary-title">✅ Fagets huskeliste (${todos.length})</span>
                ${
                  todos.length > 0
                    ? `<span class="badge ${openTodos > 0 ? 'badge-warn' : 'badge-ok'}">${openTodos > 0 ? `${openTodos} åbne` : '✓ Alt klaret'}</span>`
                    : `<span class="small muted">Praktiske opgaver på faget med dato, aktivitet og ansvarlig (fx madpakker, bus, udstyr)</span>`
                }
              </div>
              <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
            </summary>
            <div class="collapsible-body">
              ${
                todos.length > 0
                  ? `
                <div class="chk-rows" style="margin-bottom:.7rem;">
                  ${todos
                    .map((td) => {
                      const ow = tMap.get(td.owner);
                      return `
                      <div class="chk-card-row ${td.done ? 'is-done' : ''}">
                        <div class="chk-row-main">
                          <input type="checkbox" class="ctodo-chk" data-tid="${escapeHtml(td.id)}" ${td.done ? 'checked' : ''} />
                          ${td.date ? `<span class="badge badge-neutral">📅 ${escapeHtml(formatDanishDate(td.date))}</span>` : ''}
                          <input type="text" class="tp-inline-title ctodo-title-inp" data-tid="${escapeHtml(td.id)}" value="${escapeHtml(td.title)}" />
                          <div class="chk-row-right">
                            ${ow ? `<span class="chip" style="margin:0;font-size:.74rem;" title="${escapeHtml(ow.name)}">👤 ${escapeHtml(ow.initials)}</span>` : ''}
                            <button type="button" class="btn-icon-subtle ctodo-del-btn" data-tid="${escapeHtml(td.id)}" title="Fjern punkt">×</button>
                          </div>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              `
                  : ''
              }
              <form id="course-todo-add-form" class="inline-form">
                <input type="date" name="date" title="Dato / deadline (valgfri)" style="width:142px;" />
                <input type="text" name="title" placeholder="Ny opgave på faget (fx Bestil madpakker, Book bus, Tjek veste)..." required style="flex:1.6;min-width:210px;" />
                <select name="owner" title="Ansvarlig lærer" style="max-width:210px;">
                  ${assignableTeachers.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === (store.currentUser?.id || offering.teachers?.[0]) ? 'selected' : ''}>👤 ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                </select>
                <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
              </form>
            </div>
          </details>
        `;
}

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   sem: any,
 *   offering: any,
 *   groupFilterKey: any
 * }} ctx
 */
export function bindCourseHeaderMetaAndTodosEvents({ container, store, sem, offering, groupFilterKey }) {
  // Auto-gem stamdata (inkl. intelligent lærer-multiselect)
  const metaForm = container.querySelector('#course-meta-form');
  bindTeacherMultiSelects(metaForm);
  metaForm?.addEventListener('change', () => {
    const fd = new FormData(metaForm);
    store.autoSaveOffering(
      offering.id,
      {
        title: fdStr(fd, 'title').trim(),
        group: fd.get('group'),
        periodId: fd.get('periodId'),
        scheduleBlockTitle:
          fdStr(fd, 'scheduleBlockTitle') ||
          offering.scheduleBlockTitle ||
          (fd.get('group') === 'faelles' ? fdStr(fd, 'title').trim() : ''),
        language: fd.get('language'),
        plannedHours: Number(fd.get('plannedHours') || 0),
        ubakPct: Number(fd.get('ubakPct') || 0),
        useLessonAvgUbak: fd.get('useLessonAvgUbak') === 'on',
        enableSongLog: fd.get('enableSongLog') === 'on',
        teachers: fd.getAll('teachers')
      },
      'Opdateret stamdata',
      false
    );
  });

  const bindMoreDropdown = (btnSel, dropSel, wrapSel) => {
    const btn = container.querySelector(btnSel);
    const drop = container.querySelector(dropSel);
    const wrap = container.querySelector(wrapSel);
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      drop?.classList.toggle('hidden');
    });
    drop?.querySelectorAll('.more-menu-item').forEach((item) => {
      item.addEventListener('click', () => drop.classList.add('hidden'));
    });
    document.addEventListener('click', (e) => {
      if (drop && !drop.classList.contains('hidden') && wrap && !wrap.contains(e.target)) {
        drop.classList.add('hidden');
      }
    });
  };
  bindMoreDropdown('#btn-lesson-more-menu', '#lesson-more-dropdown', '#les-more-wrap');
  bindMoreDropdown('#btn-course-top-more', '#course-top-more-dropdown', '#course-top-more-wrap');

  container.querySelector('#btn-share-course-students')?.addEventListener('click', () => {
    flushAllPendingSaves();
    openCourseShareModal(store, offering.id);
  });

  container.querySelector('#btn-back-list')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
  });

  container.querySelector('#btn-archive-course')?.addEventListener('click', async () => {
    await store.setOfferingArchived(offering.id, !offering.archived);
    showToast(offering.archived ? 'Faget er gendannet' : 'Faget er arkiveret');
  });

  container.querySelector('#btn-delete-course-perm')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const ok = confirm(`Vil du flytte faget "${offering.title}" til Papirkurven / Arkivet?

(Faget skjules fra planen, men kan gendannes med det samme eller senere under Versioner & Backup → Papirkurv).`);
    if (!ok) return;
    const trash = await store.deleteOffering(offering.id);
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
    showUndoToast(
      `🗑 "${offering.title}" flyttet til papirkurven`,
      trash ? () => store.restoreTrashItem(trash.id) : null
    );
  });

  // Hjemmeside-tjek (vih.dk): Gem URL, bekræft opdateret eller meld rettelsesbehov til redaktør
  container.querySelector('#cw-website-url')?.addEventListener('change', async (e) => {
    flushAllPendingSaves();
    const raw = /** @type {HTMLInputElement} */ (e.target).value;
    const clean = sanitizeWebsiteUrl(raw);
    await store.autoSaveOffering(offering.id, { websiteUrl: clean }, 'Opdaterede hjemmeside-link', false);
    showToast(clean ? '🌐 Hjemmeside-link gemt' : 'Hjemmeside-link fjernet');
  });
  container.querySelector('#btn-web-confirm-ok')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const u = store.currentUser;
    const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
    await store.autoSaveOffering(
      offering.id,
      {
        websiteStatus: 'ok',
        websiteNote: '',
        websiteCheckedAt: new Date().toISOString(),
        websiteCheckedBy: inits
      },
      'Bekræftede hjemmesidebeskrivelse på vih.dk',
      false
    );
    showToast('✓ Hjemmesidebeskrivelsen er markeret som opdateret');
  });

  container.querySelector('#btn-web-needs-update')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const note = prompt(
      'Hvad skal redaktøren opdatere på hjemmesiden (vih.dk)? (kort stikord):',
      offering.websiteNote || ''
    );
    if (note === null) return;
    const u = store.currentUser;
    const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
    await store.autoSaveOffering(
      offering.id,
      {
        websiteStatus: 'needs_update',
        websiteNote: note.trim(),
        websiteCheckedAt: new Date().toISOString(),
        websiteCheckedBy: inits
      },
      'Meldte rettelsesbehov på hjemmesiden',
      false
    );
    showToast('⚠ Sendt til redaktørens hjemmeside-liste');
  });

  // Bekræft gennemgået for semesteret
  container.querySelector('#btn-mark-reviewed')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    await store.markOfferingReviewed(offering.id);
    showToast(`✓ ${offering.title} er markeret som gennemgået for ${sem.id}`);
  });

  // Bind Fagets Huskeliste (`offering.todos`)
  container.querySelector('#course-todo-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const fd = new FormData(e.target);
    await store.addCourseTodo(offering.id, {
      date: fd.get('date') || '',
      title: fd.get('title') || '',
      owner: fd.get('owner') || ''
    });
    showToast('✅ Punkt føjet til fagets huskeliste');
  });
  container.querySelectorAll('.ctodo-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      flushAllPendingSaves();
      store.toggleCourseTodo(offering.id, chk.dataset.tid);
    });
  });
  container.querySelectorAll('.ctodo-title-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const val = inp.value.trim();
      if (val) store.updateCourseTodo(offering.id, inp.dataset.tid, { title: val }, true);
    });
  });
  container.querySelectorAll('.ctodo-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const trash = await store.deleteCourseTodo(offering.id, btn.dataset.tid);
      showUndoToast('🗑 Punkt fjernet fra huskelisten', trash ? () => store.restoreTrashItem(trash.id) : null);
    });
  });
}
