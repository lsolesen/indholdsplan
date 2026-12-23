import { createRichEditorHtml, bindRichEditors } from './rich-editor.js';
import { escapeHtml, showToast } from './utils.js';

export function renderGuidanceTeams(container, store) {
  const sem = store.getSemester();
  const teacherMap = new Map(store.state.teachers.map(t => [t.id, t]));
  const docs = sem.schoolDocs || {};

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>🪬 Vejledning & Teamsamtaler</h1>
        <p class="subtitle">Den røde tråd på tværs af Teams, Vejledning, DGL og Connected — samt skolens vejlednings- og mentorbeskrivelse.</p>
      </div>
    </div>

    <div class="course-page">
      <section class="card">
        <h2>Tværgående emner (Teams ↔ Vejledning ↔ DGL ↔ Connected)</h2>
        <p class="muted small">Saml de emner, der går på tværs af flere arenaer, så teamlærere, DGL-undervisere og vejleder nemt spiller sammen.</p>

        <form id="add-theme-form" class="inline-form" style="margin:.75rem 0 1rem;">
          <input type="number" name="week" min="1" max="52" placeholder="Uge" required style="width:68px;" />
          <input type="text" name="title" placeholder="Emne / tema..." required style="min-width:210px;flex:1;" />
          <input type="text" name="notes" placeholder="Kort beskrivelse / spørgsmål..." style="min-width:220px;flex:1.5;" />
          <div class="arena-checks">
            <label><input type="checkbox" name="arenas" value="Teams" checked /> Teams</label>
            <label><input type="checkbox" name="arenas" value="Vejledning" /> Vejl.</label>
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
                <th style="width:220px;">Tværgående emne</th>
                <th style="width:210px;">Arenaer</th>
                <th>Indhold / fokus</th>
                <th style="width:70px;">Tovholder</th>
                <th style="width:45px;"></th>
              </tr>
            </thead>
            <tbody>
              ${(sem.crossThemes || []).map(ct => `
                <tr>
                  <td><strong>Uge ${ct.week}</strong></td>
                  <td><strong>${escapeHtml(ct.title)}</strong></td>
                  <td>${(ct.arenas || []).map(a => `<span class="badge badge-arena-${a.toLowerCase()}">${escapeHtml(a)}</span>`).join(' ')}</td>
                  <td class="small">${escapeHtml(ct.notes || '')}</td>
                  <td class="small muted">${escapeHtml(teacherMap.get(ct.owner)?.initials || '')}</td>
                  <td><button class="btn btn-sm btn-danger-outline btn-del-ct" data-id="${escapeHtml(ct.id)}">×</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        ${createRichEditorHtml('rte-doc-guidance', 'Uddannelses- og erhvervsvejledning & Mentorelever', 'Lovpligtig beskrivelse af skolens vejledningsindsats og mentorordning (auto-gemmes)', docs.guidanceAndMentors)}
      </section>
    </div>
  `;

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-doc-guidance') {
      store.saveSchoolDocs({ guidanceAndMentors: htmlVal });
      window.dispatchEvent(new CustomEvent('vih:saved', { detail: { at: new Date() } }));
    }
  });

  container.querySelector('#add-theme-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await store.addCrossTheme({
      week: Number(fd.get('week')),
      title: fd.get('title').trim(),
      notes: fd.get('notes')?.trim() || '',
      arenas: fd.getAll('arenas'),
      owner: store.currentUser?.id || ''
    });
    showToast('Tværgående emne tilføjet');
  });

  container.querySelectorAll('.btn-del-ct').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      await store.deleteCrossTheme(e.target.dataset.id);
      showToast('Emne fjernet');
    });
  });
}
