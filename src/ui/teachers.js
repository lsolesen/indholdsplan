import { escapeHtml, fdStr, showToast } from './utils.js';
import { preserveViewportDuring } from './viewport-anchor.js';

let teacherSearchQuery = '';
let showArchivedTeachers = false;
/** @type {string | null} */
let editingTeacherId = null;

/**
 * Sorterer undervisere alfabetisk efter navn (dansk A–Å).
 * @param {any} a
 * @param {any} b
 * @returns {number}
 */
function compareTeachersByName(a, b) {
  return (
    String(a?.name || a?.id || '').localeCompare(String(b?.name || b?.id || ''), 'da', {
      sensitivity: 'base'
    }) || String(a?.id || '').localeCompare(String(b?.id || ''), 'da')
  );
}

/**
 * @param {any} t
 * @param {string} rawQuery
 * @returns {boolean}
 */
function teacherMatchesSearch(t, rawQuery) {
  const q = String(rawQuery || '')
    .trim()
    .toLowerCase();
  if (!q) return true;
  const hay = [t.name || '', t.initials || '', t.id || '', ...(Array.isArray(t.aliases) ? t.aliases : [])]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/**
 * @param {Array<any>} rows
 * @param {boolean} isAdmin
 * @returns {string}
 */
function renderMainTeacherRowsHtml(rows, isAdmin) {
  if (rows.length === 0) {
    return `
      <tr>
        <td colspan="${isAdmin ? 6 : 4}" class="muted" style="text-align:center;padding:1.1rem;">
          Ingen undervisere matcher søgningen.
        </td>
      </tr>
    `;
  }

  return rows
    .map((t) => {
      const hasRealEmail = String(t.id || '').includes('@') && !String(t.id || '').startsWith('hist:');
      return `
        <tr class="${t.archived ? 'teacher-row-archived' : ''}">
          <td>
            <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
              <strong>${escapeHtml(t.name)}</strong>
              ${!isAdmin && t.role === 'admin' ? '<span class="badge badge-info">Redaktør</span>' : ''}
              ${t.archived ? '<span class="badge badge-neutral">Tidligere</span>' : ''}
            </div>
          </td>
          <td><span class="chip" style="margin:0;font-weight:700;">${escapeHtml(t.initials || '—')}</span></td>
          <td>
            ${
              hasRealEmail
                ? `<span class="small">${escapeHtml(t.id)}</span>`
                : '<em class="small" style="color:var(--color-warn-text);">Ingen e-mail sat endnu</em>'
            }
          </td>
          <td>
            ${
              isAdmin
                ? `
              <select class="emp-select" data-email="${escapeHtml(t.id)}">
                <option value="fast" ${t.employment === 'fast' ? 'selected' : ''}>Fastansat</option>
                <option value="timelaerer" ${t.employment === 'timelaerer' ? 'selected' : ''}>Timelærer</option>
              </select>
            `
                : `
              <span class="badge ${t.employment === 'timelaerer' ? 'badge-warn' : 'badge-ok'}">
                ${t.employment === 'timelaerer' ? 'Timelærer' : 'Fastansat'}
              </span>
            `
            }
          </td>
          ${
            isAdmin
              ? `
            <td>
              <select class="role-select" data-email="${escapeHtml(t.id)}">
                <option value="teacher" ${t.role === 'teacher' || !t.role ? 'selected' : ''}>Lærer</option>
                <option value="admin" ${t.role === 'admin' ? 'selected' : ''}>Redaktør / Admin</option>
                <option value="calendar_vies" ${t.role === 'calendar_vies' ? 'selected' : ''}>Kun Kalender (VIES)</option>
                <option value="calendar_kursus" ${t.role === 'calendar_kursus' ? 'selected' : ''}>Kun Kalender (Kursus)</option>
              </select>
            </td>
            <td style="text-align:right;white-space:nowrap;">
              <button type="button" class="btn btn-sm btn-outline btn-open-teacher-modal" data-tid="${escapeHtml(t.id)}" title="Redigér navn, initialer og e-mail">
                ✏️ Redigér
              </button>
              <button type="button" class="btn btn-sm btn-outline btn-toggle-teacher-archived" data-tid="${escapeHtml(t.id)}" data-arch="${t.archived ? '1' : '0'}" title="${t.archived ? 'Genaktivér underviser' : 'Markér som tidligere underviser'}">
                ${t.archived ? '↺ Genaktivér' : 'Arkivér'}
              </button>
            </td>
          `
              : ''
          }
        </tr>
      `;
    })
    .join('');
}

export function renderTeachers(container, store) {
  const isAdmin = store.isAdmin();

  const allNonCalendar = (store.state.teachers || [])
    .filter((t) => t && !t.mergedInto && !String(t.role || '').startsWith('calendar_'))
    .sort(compareTeachersByName);

  const activeNonCalCount = allNonCalendar.filter((t) => !t.archived).length;
  const archivedNonCalCount = allNonCalendar.filter((t) => Boolean(t.archived)).length;
  const fastCount = allNonCalendar.filter((t) => !t.archived && t.employment !== 'timelaerer').length;
  const hourlyCount = allNonCalendar.filter((t) => !t.archived && t.employment === 'timelaerer').length;

  const getFilteredMainTeachers = () =>
    allNonCalendar.filter((t) => {
      if (!showArchivedTeachers && t.archived) return false;
      return teacherMatchesSearch(t, teacherSearchQuery);
    });

  const calendarTeachers = (store.state.teachers || [])
    .filter((t) => t && !t.archived && !t.mergedInto && String(t.role || '').startsWith('calendar_'))
    .sort(compareTeachersByName);

  const initialRows = getFilteredMainTeachers();
  const editingTeacher = editingTeacherId
    ? (store.state.teachers || []).find(
        (t) => String(t.id).toLowerCase() === String(editingTeacherId).toLowerCase()
      ) || null
    : null;
  if (editingTeacherId && !editingTeacher) {
    editingTeacherId = null;
  }
  const editHasRealEmail =
    editingTeacher &&
    String(editingTeacher.id || '').includes('@') &&
    !String(editingTeacher.id || '').startsWith('hist:');

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>👥 Lærere — Skolens underviserbesætning</h1>
        <p class="subtitle">
          Fælles underviserkartotek på tværs af både lange og korte kurser (${fastCount} fastansatte · ${hourlyCount} timelærere). Fagtilknytning og timetal ses under det enkelte kursus.
        </p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm btn-outline" id="btn-goto-course-teachers">
          📚 Se lærere &amp; fag på aktivt langt kursus →
        </button>
      </div>
    </div>

    <div class="course-page">
      ${
        isAdmin
          ? `
        <section class="card">
          <h2 style="margin-top:0;">Tilføj ny underviser (Kun Redaktør / Admin)</h2>
          <form id="add-teacher-form" class="inline-form">
            <input type="text" name="name" placeholder="Fulde navn" required />
            <input type="text" name="initials" placeholder="Initialer (fx LO)" required style="width:120px;" />
            <input type="email" name="email" placeholder="navn@vih.dk" required />
            <select name="employment">
              <option value="fast">Fastansat højskolelærer</option>
              <option value="timelaerer">Timelærer / Ekstern</option>
            </select>
            <select name="role">
              <option value="teacher">Rolle: Lærer (VIH)</option>
              <option value="admin">Rolle: Redaktør / Admin (VIH)</option>
              <option value="calendar_vies">Rolle: Kun Årskalender (🟠 VIES)</option>
              <option value="calendar_kursus">Rolle: Kun Årskalender (🟣 Kursus)</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">+ Tilføj underviser</button>
          </form>
        </section>
      `
          : ''
      }

      <section class="card table-wrap">
        <div class="section-head" style="align-items:flex-end;gap:.75rem;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0;">
              Samlet underviserbesætning (<span id="teachers-shown-count">${initialRows.length}</span> af ${activeNonCalCount} aktive)
            </h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Sorteret alfabetisk efter navn · Rettes navn, initialer eller e-mail her, slår det automatisk igennem på alle lange og korte kurser.
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
            <input
              type="search"
              id="teachers-search-inp"
              value="${escapeHtml(teacherSearchQuery)}"
              placeholder="🔍 Søg navn, initialer eller e-mail..."
              aria-label="Filtrér undervisere"
              style="min-width:250px;font-size:.83rem;padding:.36rem .65rem;"
            />
            ${
              archivedNonCalCount > 0
                ? `
              <label class="checkbox-line small" style="margin:0;white-space:nowrap;cursor:pointer;">
                <input type="checkbox" id="chk-show-archived-teachers" ${showArchivedTeachers ? 'checked' : ''} />
                <span>Vis også tidligere (${archivedNonCalCount})</span>
              </label>
            `
                : ''
            }
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Navn (A–Å)</th>
              <th>Init.</th>
              <th>E-mail</th>
              <th>Standard-ansættelse</th>
              ${isAdmin ? '<th>App-rolle</th><th style="text-align:right;">Handling</th>' : ''}
            </tr>
          </thead>
          <tbody id="teachers-main-tbody">
            ${renderMainTeacherRowsHtml(initialRows, isAdmin)}
          </tbody>
        </table>
      </section>

      ${
        isAdmin
          ? `
        <section class="card table-wrap">
          <div class="section-head">
            <div>
              <h2 style="margin:0;">🗓️ Tværgående Kalender-adgang (VIES &amp; Kursuscenter)</h2>
              <p class="muted small" style="margin:.2rem 0 0;">
                Brugere med kalender-rolle ser <strong>kun den fælles Årskalender</strong> i fuld bredde (uden adgang til højskolens fagplaner) og indgår ikke i timelærer-regnskabet.
              </p>
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Navn (A–Å)</th>
                <th>Init.</th>
                <th>E-mail</th>
                <th>Kalender-rolle</th>
                <th style="text-align:right;">Handling</th>
              </tr>
            </thead>
            <tbody>
              ${calendarTeachers
                .map(
                  (t) => `
                <tr>
                  <td><strong>${escapeHtml(t.name)}</strong></td>
                  <td><span class="chip" style="margin:0;font-weight:700;">${escapeHtml(t.initials || '—')}</span></td>
                  <td class="muted small">${escapeHtml(t.id)}</td>
                  <td>
                    <select class="role-select" data-email="${escapeHtml(t.id)}">
                      <option value="calendar_vies" ${t.role === 'calendar_vies' ? 'selected' : ''}>🟠 Kun Årskalender (VIES)</option>
                      <option value="calendar_kursus" ${t.role === 'calendar_kursus' ? 'selected' : ''}>🟣 Kun Årskalender (Kursus)</option>
                      <option value="teacher">📚 Fuld Lærer-adgang (VIH)</option>
                      <option value="admin">⚙️ Redaktør / Admin (VIH)</option>
                    </select>
                  </td>
                  <td style="text-align:right;">
                    <button type="button" class="btn btn-sm btn-outline btn-open-teacher-modal" data-tid="${escapeHtml(t.id)}" title="Redigér navn, initialer og e-mail">
                      ✏️ Redigér
                    </button>
                  </td>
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
    </div>

    <div id="teacher-edit-modal" class="modal ${editingTeacher ? '' : 'hidden'}" role="dialog" aria-modal="true" aria-labelledby="tem-heading">
      <div class="modal-card teacher-edit-modal-card">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;" id="tem-heading">✏️ Redigér underviser</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Ret navn, initialer, e-mail, standard-ansættelse og adgangsrolle.</p>
          </div>
          <button type="button" class="modal-close-corner" id="tem-close" title="Luk">✕</button>
        </div>

        <form id="teacher-edit-form" class="stack-form" novalidate>
          <input type="hidden" name="origId" value="${escapeHtml(editingTeacher?.id || '')}" />

          <div class="form-grid-2" style="gap:.65rem;">
            <label>Fulde navn
              <input type="text" name="name" id="tem-name-inp" value="${escapeHtml(editingTeacher?.name || '')}" required placeholder="Fx Mette Bjerre" />
            </label>
            <label>Initialer
              <input type="text" name="initials" id="tem-inits-inp" value="${escapeHtml(editingTeacher?.initials || '')}" required placeholder="Fx MB" style="text-transform:uppercase;" />
            </label>
          </div>

          <label>E-mailadresse
            <input type="email" name="email" id="tem-email-inp" value="${editHasRealEmail ? escapeHtml(editingTeacher.id) : ''}" placeholder="navn@vih.dk" />
            <span class="muted small">Rettes e-mailen, opdateres alle fag, lektioner, temauger og korte kurser automatisk.</span>
          </label>

          <div class="form-grid-2" style="gap:.65rem;">
            <label>Standard-ansættelse
              <select name="employment" id="tem-emp-sel">
                <option value="fast" ${editingTeacher?.employment !== 'timelaerer' ? 'selected' : ''}>Fastansat højskolelærer</option>
                <option value="timelaerer" ${editingTeacher?.employment === 'timelaerer' ? 'selected' : ''}>Timelærer / Ekstern</option>
              </select>
            </label>
            <label>App-rolle
              <select name="role" id="tem-role-sel">
                <option value="teacher" ${!editingTeacher?.role || editingTeacher?.role === 'teacher' ? 'selected' : ''}>Lærer (VIH)</option>
                <option value="admin" ${editingTeacher?.role === 'admin' ? 'selected' : ''}>Redaktør / Admin (VIH)</option>
                <option value="calendar_vies" ${editingTeacher?.role === 'calendar_vies' ? 'selected' : ''}>Kun Årskalender (🟠 VIES)</option>
                <option value="calendar_kursus" ${editingTeacher?.role === 'calendar_kursus' ? 'selected' : ''}>Kun Årskalender (🟣 Kursus)</option>
              </select>
            </label>
          </div>

          <div id="tem-err-box" class="sw-create-err hidden" role="alert"></div>

          <div id="tem-merge-box" class="tem-merge-box hidden" role="alert">
            <div id="tem-merge-msg"></div>
            <div style="margin-top:.5rem;display:flex;justify-content:flex-end;gap:.45rem;">
              <button type="button" class="btn btn-sm btn-primary" id="tem-confirm-merge-btn">
                Flet profiler sammen
              </button>
            </div>
          </div>

          <div class="tem-modal-actions">
            <button type="button" class="btn btn-outline" id="tem-cancel">Annullér</button>
            <button type="submit" class="btn btn-primary">Gem ændringer</button>
          </div>
        </form>
      </div>
    </div>
  `;

  container.querySelector('#btn-goto-course-teachers')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'courseteachers' } }));
  });

  const openEditModalFor = (tid) => {
    if (!isAdmin || !tid) return;
    editingTeacherId = tid;
    preserveViewportDuring(container, () => {
      renderTeachers(container, store);
    });
    const nameInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#tem-name-inp'));
    nameInp?.focus({ preventScroll: true });
  };

  const closeEditModal = () => {
    if (!editingTeacherId) return;
    editingTeacherId = null;
    preserveViewportDuring(container, () => {
      renderTeachers(container, store);
    });
  };

  const bindDynamicTableActions = (scopeEl) => {
    if (!isAdmin) return;

    scopeEl.querySelectorAll('.emp-select').forEach((el) => {
      el.addEventListener('change', async (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        await preserveViewportDuring(container, async () => {
          await store.updateTeacherEmployment(sel.dataset.email || '', sel.value);
        });
        showToast('✓ Standard-ansættelse opdateret');
      });
    });

    scopeEl.querySelectorAll('.role-select').forEach((el) => {
      el.addEventListener('change', async (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        await preserveViewportDuring(container, async () => {
          await store.updateTeacherRole(sel.dataset.email || '', sel.value);
        });
        showToast('✓ Brugerrolle opdateret');
      });
    });

    scopeEl.querySelectorAll('.btn-open-teacher-modal').forEach((el) => {
      el.addEventListener('click', () => {
        const btn = /** @type {HTMLElement} */ (el);
        openEditModalFor(btn.dataset.tid || '');
      });
    });

    scopeEl.querySelectorAll('.btn-toggle-teacher-archived').forEach((el) => {
      el.addEventListener('click', async () => {
        const btn = /** @type {HTMLElement} */ (el);
        const tid = btn.dataset.tid || '';
        const nextArch = btn.dataset.arch !== '1';
        await preserveViewportDuring(container, async () => {
          await store.setTeacherArchived(tid, nextArch);
        });
        showToast(nextArch ? 'Underviser markeret som Tidligere' : '✓ Underviser genaktiveret');
      });
    });
  };

  bindDynamicTableActions(container);

  const searchInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#teachers-search-inp'));
  const tbodyEl = container.querySelector('#teachers-main-tbody');
  const countEl = container.querySelector('#teachers-shown-count');

  const refreshFilteredRowsDom = () => {
    if (!tbodyEl) return;
    const rows = getFilteredMainTeachers();
    tbodyEl.innerHTML = renderMainTeacherRowsHtml(rows, isAdmin);
    if (countEl) countEl.textContent = String(rows.length);
    bindDynamicTableActions(tbodyEl);
  };

  searchInp?.addEventListener('input', () => {
    teacherSearchQuery = searchInp.value;
    refreshFilteredRowsDom();
  });

  const archChk = /** @type {HTMLInputElement | null} */ (
    container.querySelector('#chk-show-archived-teachers')
  );
  archChk?.addEventListener('change', () => {
    showArchivedTeachers = archChk.checked;
    refreshFilteredRowsDom();
  });

  if (!isAdmin) return;

  const editModal = container.querySelector('#teacher-edit-modal');
  const editForm = /** @type {HTMLFormElement | null} */ (container.querySelector('#teacher-edit-form'));
  const errBox = container.querySelector('#tem-err-box');
  const mergeBox = container.querySelector('#tem-merge-box');
  const mergeMsg = container.querySelector('#tem-merge-msg');
  const confirmMergeBtn = container.querySelector('#tem-confirm-merge-btn');

  container.querySelector('#tem-close')?.addEventListener('click', closeEditModal);
  container.querySelector('#tem-cancel')?.addEventListener('click', closeEditModal);
  editModal?.addEventListener('click', (ev) => {
    if (ev.target === editModal) closeEditModal();
  });

  const submitTeacherEdit = async (allowMerge = false) => {
    if (!editForm) return;
    const fd = new FormData(editForm);
    const origId = fdStr(fd, 'origId').trim();
    const payload = {
      name: fdStr(fd, 'name').trim(),
      initials: fdStr(fd, 'initials').trim().toUpperCase(),
      email: fdStr(fd, 'email').trim().toLowerCase(),
      employment: fdStr(fd, 'employment'),
      role: fdStr(fd, 'role')
    };

    errBox?.classList.add('hidden');
    mergeBox?.classList.add('hidden');

    try {
      editingTeacherId = null;
      const res = await preserveViewportDuring(container, () =>
        store.saveTeacherMasterProfile(origId, payload, { allowMerge })
      );
      showToast(
        res?.merged
          ? `✓ Flettede profiler og flyttede alle tilknytninger til ${res.id}`
          : '✓ Opdaterede underviserens stamdata'
      );
    } catch (err) {
      editingTeacherId = origId;
      const anyErr = /** @type {any} */ (err);
      if (anyErr?.code === 'EMAIL_EXISTS' && mergeBox && mergeMsg) {
        mergeMsg.textContent = `E-mailen "${payload.email}" tilhører allerede "${anyErr.existingName}". Vil du flette profilerne sammen og flytte alle tilknyttede fag, lektioner og forløb over på ${payload.email}?`;
        mergeBox.classList.remove('hidden');
        return;
      }
      if (errBox) {
        errBox.textContent = anyErr?.message || 'Kunne ikke gemme ændringer.';
        errBox.classList.remove('hidden');
      }
    }
  };

  editForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await submitTeacherEdit(false);
  });

  confirmMergeBtn?.addEventListener('click', async () => {
    await submitTeacherEdit(true);
  });

  container.querySelector('#add-teacher-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = /** @type {HTMLFormElement} */ (e.target);
    const fd = new FormData(form);
    try {
      await preserveViewportDuring(container, async () => {
        await store.addTeacher({
          id: fdStr(fd, 'email').trim().toLowerCase(),
          name: fdStr(fd, 'name').trim(),
          initials: fdStr(fd, 'initials').trim().toUpperCase(),
          employment: fd.get('employment'),
          role: fd.get('role') || 'teacher'
        });
      });
      form.reset();
      showToast('✓ Underviser tilføjet til lærerbesætningen');
    } catch (err) {
      const anyErr = /** @type {any} */ (err);
      showToast('⚠️ ' + (anyErr?.message || 'Kunne ikke tilføje underviser'));
    }
  });
}
