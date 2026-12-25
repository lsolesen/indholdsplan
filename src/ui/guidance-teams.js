/**
 * Dedikerede sider under Lange kurser for hhv.:
 * - `🧭 Vejledning` (`mode = 'guidance'`): Uddannelses- og erhvervsvejledning, Mentorelever & vejledningsemner.
 * - `🤝 Team` (`mode = 'team'`): Teamsamtaler, Team-årshjul & den røde tråd på tværs af Teams, DGL, Vejledning & Connected.
 */

import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

/**
 * @param {HTMLElement} container
 * @param {any} store
 * @param {'guidance' | 'team'} [mode='guidance']
 */
export function renderGuidanceTeams(container, store, mode = 'guidance') {
  const sem = store.getSemester();
  const teacherMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const docs = sem.schoolDocs || {};
  const isTeamMode = mode === 'team';

  const allThemes = sem.crossThemes || [];
  const shownThemes = isTeamMode
    ? allThemes
    : allThemes.filter(
        (ct) => !Array.isArray(ct.arenas) || ct.arenas.length === 0 || ct.arenas.includes('Vejledning')
      );

  // Find evt. Teammøde / Vejledningsfag unter Fællesfag så man kan hoppe direkte til lektionsplanen
  const teamCourse = (sem.offerings || []).find((o) => !o.archived && /team/i.test(o.title || ''));

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>${isTeamMode ? '🤝 Team &amp; Teamsamtaler' : '🧭 Vejledning &amp; Mentorer'}</h1>
        <p class="subtitle">
          ${
            isTeamMode
              ? 'Team-årshjul, teamsamtaler og den røde tråd på tværs af Teams, Vejledning, DGL og Connected.'
              : 'Lovpligtig beskrivelse af skolens uddannelses- og erhvervsvejledning, mentorelever samt vejledningstemaer.'
          }
        </p>
      </div>
      <div class="head-actions">
        ${
          isTeamMode && teamCourse
            ? `
          <button type="button" class="btn btn-sm btn-outline" id="btn-gt-open-team-course">
            🧤 Åbn lektionsplan: ${escapeHtml(teamCourse.title)} →
          </button>
        `
            : ''
        }
        <button type="button" class="btn btn-sm btn-outline" id="btn-gt-switch-sibling">
          ${isTeamMode ? '🧭 Gå til Vejledning →' : '🤝 Gå til Team-årshjul →'}
        </button>
      </div>
    </div>

    <div class="course-page">
      ${
        !isTeamMode
          ? `
        <section class="card">
          ${createRichEditorHtml(
            'rte-doc-guidance',
            'Uddannelses- og erhvervsvejledning & Mentorelever',
            'Lovpligtig beskrivelse af skolens vejledningsindsats og mentorordning — indgår i Sektion 2 & 6 i Samlet PDF (auto-gemmes)',
            docs.guidanceAndMentors || ''
          )}
        </section>
      `
          : ''
      }

      <section class="card">
        <h2>${isTeamMode ? 'Team-årshjul &amp; Tværgående emner (Teams ↔ Vejledning ↔ DGL ↔ Connected)' : 'Vejledningsemner i semesterets årshjul'}</h2>
        <p class="muted small">
          ${
            isTeamMode
              ? 'Planlæg emner for ugens teammøder og teamsamtaler, så teamlærere, DGL-undervisere og vejleder spiller tæt sammen.'
              : 'Tilføj og koordinér uger med særligt vejledningsfokus, oplæg eller individuelle vejledningssamtaler.'
          }
        </p>

        <form id="add-theme-form" class="inline-form" style="margin:.75rem 0 1rem;">
          <input type="number" name="week" min="1" max="52" placeholder="Uge" required style="width:68px;" />
          <input type="text" name="title" placeholder="${isTeamMode ? 'Team-emne / samtalerunde...' : 'Vejledningsemne...'}" required style="min-width:210px;flex:1;" />
          <input type="text" name="notes" placeholder="Kort beskrivelse / fokusspørgsmål..." style="min-width:220px;flex:1.5;" />
          <div class="arena-checks">
            <label><input type="checkbox" name="arenas" value="Teams" ${isTeamMode ? 'checked' : ''} /> Teams</label>
            <label><input type="checkbox" name="arenas" value="Vejledning" ${!isTeamMode ? 'checked' : ''} /> Vejl.</label>
            <label><input type="checkbox" name="arenas" value="DGL" /> DGL</label>
            <label><input type="checkbox" name="arenas" value="Connected" /> Conn.</label>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">+ Tilføj emne</button>
        </form>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:68px;">Uge</th>
                <th style="width:220px;">Emne</th>
                <th style="width:210px;">Arenaer</th>
                <th>Indhold / fokusspørgsmål</th>
                <th style="width:70px;">Tovholder</th>
                <th style="width:45px;"></th>
              </tr>
            </thead>
            <tbody>
              ${
                shownThemes.length === 0
                  ? `
                <tr><td colspan="6" class="muted" style="text-align:center;padding:1rem;">Ingen emner oprettet her endnu.</td></tr>
              `
                  : shownThemes
                      .map(
                        (ct) => `
                <tr>
                  <td><strong>Uge ${ct.week}</strong></td>
                  <td><strong>${escapeHtml(ct.title)}</strong></td>
                  <td>${(ct.arenas || []).map((a) => `<span class="badge badge-arena-${a.toLowerCase()}">${escapeHtml(a)}</span>`).join(' ')}</td>
                  <td class="small">${escapeHtml(ct.notes || '')}</td>
                  <td class="small muted">${escapeHtml(teacherMap.get(ct.owner)?.initials || '')}</td>
                  <td><button type="button" class="btn btn-sm btn-danger-outline btn-del-ct" data-id="${escapeHtml(ct.id)}">×</button></td>
                </tr>
              `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </section>

      ${
        isTeamMode
          ? `
        <section class="card">
          ${createRichEditorHtml(
            'rte-doc-team',
            'Ramme for Teamordningen, Teamsamtaler & Pædagogisk samvær i teams',
            'Beskrivelse af teamlærerrollen, faste teammøder og teamsamtaler gennem semesteret (auto-gemmes)',
            docs.teamFramework || ''
          )}
        </section>
      `
          : ''
      }
    </div>
  `;

  container.querySelector('#btn-gt-switch-sibling')?.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent('vih:navigate', { detail: { view: isTeamMode ? 'guidance' : 'team' } })
    );
  });

  if (teamCourse) {
    container.querySelector('#btn-gt-open-team-course')?.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'fag', sub: teamCourse.id } }));
    });
  }

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-doc-guidance') {
      store.saveSchoolDocs({ guidanceAndMentors: htmlVal });
      window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
    } else if (rteId === 'rte-doc-team') {
      store.saveSchoolDocs({ teamFramework: htmlVal });
      window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
    }
  });

  container.querySelector('#add-theme-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    await store.addCrossTheme({
      week: Number(fd.get('week')),
      title: fdStr(fd, 'title').trim(),
      notes: fdStr(fd, 'notes').trim() || '',
      arenas: fd.getAll('arenas'),
      owner: store.currentUser?.id || ''
    });
    showToast('Emne tilføjet');
  });

  container.querySelectorAll('.btn-del-ct').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      await store.deleteCrossTheme(/** @type {HTMLElement} */ (e.currentTarget).dataset.id);
      showToast('Emne fjernet');
    });
  });
}
