import { createRichEditorHtml, bindRichEditors, getRichEditorValue } from './rich-editor.js';
import { escapeHtml, showToast } from './utils.js';

export function renderSchoolLife(container, store) {
  const sem = store.getSemester();
  const teacherMap = new Map(store.state.teachers.map(t => [t.id, t]));
  const docs = sem.schoolDocs || {};

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Teams, Vejledning & Om skolen</h1>
        <p class="subtitle">Den røde tråd på tværs af Teamsamtaler, Vejledning, DGL og Connected — samt skolens faste rammetekster.</p>
      </div>
    </div>

    <!-- Tværgående rød tråd -->
    <section class="card" style="margin-bottom:1.25rem;">
      <h2>Tværgående emner (Teams ↔ Vejledning ↔ DGL ↔ Connected)</h2>
      <p class="muted small">Her samler I de emner, der går på tværs af flere arenaer i løbet af semesteret, så teamlærere, DGL-undervisere og vejleder spiller sammen.</p>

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
              <th style="width:65px;">Uge</th>
              <th style="width:220px;">Tværgående emne</th>
              <th style="width:210px;">Går på tværs af</th>
              <th>Indhold / fokus</th>
              <th style="width:75px;">Tovholder</th>
              <th style="width:50px;"></th>
            </tr>
          </thead>
          <tbody>
            ${(sem.crossThemes || []).map(ct => `
              <tr>
                <td><strong>Uge ${ct.week}</strong></td>
                <td><strong>${escapeHtml(ct.title)}</strong></td>
                <td>
                  ${(ct.arenas || []).map(a => `<span class="badge badge-arena-${a.toLowerCase()}">${escapeHtml(a)}</span>`).join(' ')}
                </td>
                <td class="small">${escapeHtml(ct.notes || '')}</td>
                <td class="small muted">${escapeHtml(teacherMap.get(ct.owner)?.initials || '')}</td>
                <td><button class="btn btn-sm btn-danger-outline btn-del-ct" data-id="${escapeHtml(ct.id)}">×</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>

    <!-- Faste rammetekster (sammenfoldelige, klones automatisk til næste semester) -->
    <section class="card">
      <div class="section-head">
        <div>
          <h2>Om indholdsplanen, Værdigrundlag & Pædagogisk samvær</h2>
          <p class="muted small">Det "stille" fundament, der automatisk klones med til næste semester og kommer med i PDF-udgaven.</p>
        </div>
        <button class="btn btn-primary btn-sm" id="btn-save-school-docs">Gem rammetekster</button>
      </div>

      <div class="rte-stack">
        ${createRichEditorHtml('rte-doc-values', 'Skolens formål, værdigrundlag & hovedsigte', 'Lovpligtig beskrivelse af skolens grundsyn', docs.purposeAndValues)}
        ${createRichEditorHtml('rte-doc-community', 'Pædagogisk tilrettelagt samvær', 'Teammøder, højskoleaftener, weekendarrangementer, fester, rengøring, familiedag', docs.pedagogicalCommunity)}
        ${createRichEditorHtml('rte-doc-guidance', 'Uddannelses- og erhvervsvejledning & Mentorelever', 'Lovkrav om vejledning og mentorordning', docs.guidanceAndMentors)}
      </div>
    </section>
  `;

  bindRichEditors(container);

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

  container.querySelector('#btn-save-school-docs')?.addEventListener('click', async () => {
    await store.saveSchoolDocs({
      purposeAndValues: getRichEditorValue(container, 'rte-doc-values'),
      pedagogicalCommunity: getRichEditorValue(container, 'rte-doc-community'),
      guidanceAndMentors: getRichEditorValue(container, 'rte-doc-guidance')
    });
    showToast('Skolens rammetekster er gemt!');
  });
}
