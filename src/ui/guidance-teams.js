/**
 * Dedikerede sider under Lange kurser for hhv.:
 * - `🧭 Vejledning` (`mode = 'guidance'`): Uddannelses- og erhvervsvejledning (`law-8`), Mentorelever (`law-13`) & vejledningsemner.
 * - `🤝 Team` (`mode = 'team'`): Teamsamtaler, Team-årshjul & den røde tråd på tværs af Teams, DGL, Vejledning & Connected.
 */

import {
  buildSchoolDocsSavePatch,
  getNormalizedSchoolDocs,
  hasMeaningfulDocHtml
} from '../domain/school-docs-helpers.js';
import {
  bindRememberedDetails,
  consumePendingDocSectionFocus,
  getLawOrDocOpenPref
} from './doc-focus-bridge.js';
import { bindDocWebsiteLinkBars, renderDocWebsiteLinkBarHtml } from './doc-website-link-bar.js';
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

const CHEVRON_SVG =
  '<span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>';

/**
 * @param {HTMLElement} container
 * @param {any} store
 * @param {'guidance' | 'team'} [mode='guidance']
 */
export function renderGuidanceTeams(container, store, mode = 'guidance') {
  const sem = store.getSemester();
  const userId = store.currentUser?.id || '';
  const teacherMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const rawDocs = sem.schoolDocs || {};
  const normDocs = getNormalizedSchoolDocs(rawDocs, sem.valuesSummary || '');
  const isTeamMode = mode === 'team';

  const allThemes = sem.crossThemes || [];
  const shownThemes = isTeamMode
    ? allThemes
    : allThemes.filter(
        (ct) => !Array.isArray(ct.arenas) || ct.arenas.length === 0 || ct.arenas.includes('Vejledning')
      );

  const teamCourse = (sem.offerings || []).find((o) => !o.archived && /team/i.test(o.title || ''));

  const careerOpen = getLawOrDocOpenPref(userId, `guidance::${sem.id}::career`, true);
  const mentorsOpen = getLawOrDocOpenPref(userId, `guidance::${sem.id}::mentors`, true);
  const wheelOpen = getLawOrDocOpenPref(
    userId,
    `${isTeamMode ? 'team' : 'guidance'}::${sem.id}::wheel`,
    true
  );
  const teamDocOpen = getLawOrDocOpenPref(userId, `team::${sem.id}::framework`, true);

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>${isTeamMode ? '🤝 Team &amp; Teamsamtaler' : '🧭 Vejledning &amp; Mentorer'}</h1>
        <p class="subtitle">
          ${
            isTeamMode
              ? 'Team-årshjul, teamsamtaler og den røde tråd på tværs af Teams, Vejledning, DGL og Connected.'
              : 'Lovpligtig beskrivelse af skolens uddannelses- og erhvervsvejledning, mentorordning samt vejledningsemner.'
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
        <details class="card collapsible-card about-doc-card" id="guidance-sec-career" data-doc-pref="guidance::${escapeHtml(sem.id)}::career" ${careerOpen ? 'open' : ''}>
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">🧭 Uddannelses- og erhvervsvejledning</span>
              <span class="badge ${hasMeaningfulDocHtml(normDocs.guidanceDescription) ? 'badge-ok' : 'badge-warn'}">${hasMeaningfulDocHtml(normDocs.guidanceDescription) ? '✓ Beskrevet' : '⚠ Mangler tekst'}</span>
              <span class="small muted">Lovkrav (kurser ≥ 12 uger) — indgår i Sektion 2 &amp; 6 i Samlet PDF</span>
            </div>
            <div class="summary-right-tools">${CHEVRON_SVG}</div>
          </summary>
          <div class="collapsible-body">
            ${createRichEditorHtml(
              'rte-doc-guidance',
              '',
              '',
              normDocs.guidanceDescription,
              'Beskriv skolens uddannelses- og erhvervsvejledning på kurset (herunder kollektive oplæg, individuelle samtaler og henvisning til skolens offentliggjorte strategi)...'
            )}
            ${renderDocWebsiteLinkBarHtml({
              urlKey: 'guidanceWebsiteUrl',
              checkedAtKey: 'guidanceWebsiteCheckedAt',
              checkedByKey: 'guidanceWebsiteCheckedBy',
              label: 'Link til Vejledningsstrategi & redegørelse på vih.dk',
              url: rawDocs.guidanceWebsiteUrl,
              checkedAt: rawDocs.guidanceWebsiteCheckedAt,
              checkedBy: rawDocs.guidanceWebsiteCheckedBy,
              editable: true
            })}
          </div>
        </details>

        <details class="card collapsible-card about-doc-card" id="guidance-sec-mentors" data-doc-pref="guidance::${escapeHtml(sem.id)}::mentors" ${mentorsOpen ? 'open' : ''}>
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">🌱 Mentorelever &amp; særlige elevgrupper</span>
              <span class="badge ${hasMeaningfulDocHtml(normDocs.mentorScheme, 10) ? 'badge-ok' : 'badge-neutral'}">${hasMeaningfulDocHtml(normDocs.mentorScheme, 10) ? '✓ Beskrevet' : 'Udfyldes ved behov'}</span>
              <span class="small muted">Lovkrav: Rammer for mentorordning, fastholdelse og evt. særlige elevgrupper</span>
            </div>
            <div class="summary-right-tools">${CHEVRON_SVG}</div>
          </summary>
          <div class="collapsible-body">
            ${createRichEditorHtml(
              'rte-doc-mentors',
              '',
              '',
              normDocs.mentorScheme,
              'Beskriv rammerne for mentorelever / fastholdelsesindsats på kurset (eller angiv kort, hvis kurset ikke har elever i særlig mentorordning)...'
            )}
            ${renderDocWebsiteLinkBarHtml({
              urlKey: 'mentorWebsiteUrl',
              checkedAtKey: 'mentorWebsiteCheckedAt',
              checkedByKey: 'mentorWebsiteCheckedBy',
              label: 'Link til Mentorindsats / særlig støtte på vih.dk',
              url: rawDocs.mentorWebsiteUrl,
              checkedAt: rawDocs.mentorWebsiteCheckedAt,
              checkedBy: rawDocs.mentorWebsiteCheckedBy,
              editable: true
            })}
          </div>
        </details>
      `
          : ''
      }

      <details class="card collapsible-card" id="gt-sec-wheel" data-doc-pref="${isTeamMode ? 'team' : 'guidance'}::${escapeHtml(sem.id)}::wheel" ${wheelOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">${isTeamMode ? '🔄 Team-årshjul &amp; Tværgående emner' : '📅 Vejledningsemner i semesterets årshjul'} (${shownThemes.length})</span>
            <span class="small muted">${isTeamMode ? 'Teams ↔ Vejledning ↔ DGL ↔ Connected' : 'Uger med særligt vejledningsfokus og samtaler'}</span>
          </div>
          <div class="summary-right-tools">${CHEVRON_SVG}</div>
        </summary>
        <div class="collapsible-body">
          <form id="add-theme-form" class="inline-form" style="margin:0 0 1rem;">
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
        </div>
      </details>

      ${
        isTeamMode
          ? `
        <details class="card collapsible-card about-doc-card" id="team-sec-framework" data-doc-pref="team::${escapeHtml(sem.id)}::framework" ${teamDocOpen ? 'open' : ''}>
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">🤝 Ramme for Teamordningen, Teamsamtaler &amp; Pædagogisk samvær i teams</span>
              <span class="small muted">Teamlærerrollen, faste teammøder og teamsamtaler gennem semesteret</span>
            </div>
            <div class="summary-right-tools">${CHEVRON_SVG}</div>
          </summary>
          <div class="collapsible-body">
            ${createRichEditorHtml(
              'rte-doc-team',
              '',
              '',
              normDocs.teamFramework,
              'Beskriv teamlærerrollen, faste teammøder og teamsamtaler gennem semesteret...'
            )}
          </div>
        </details>
      `
          : ''
      }
    </div>
  `;

  bindRememberedDetails(container, userId);
  bindDocWebsiteLinkBars(container, store, () => renderGuidanceTeams(container, store, mode));
  consumePendingDocSectionFocus(container, userId);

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
    const latestSem = store.getSemester() || sem;
    if (rteId === 'rte-doc-guidance') {
      const patch = buildSchoolDocsSavePatch(
        latestSem.schoolDocs,
        { guidanceDescription: htmlVal },
        latestSem.valuesSummary || ''
      );
      store.saveSchoolDocs(patch);
      window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
    } else if (rteId === 'rte-doc-mentors') {
      const patch = buildSchoolDocsSavePatch(
        latestSem.schoolDocs,
        { mentorScheme: htmlVal },
        latestSem.valuesSummary || ''
      );
      store.saveSchoolDocs(patch);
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
