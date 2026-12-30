/**
 * Formål, kort fagbeskrivelse, UBAK-overvejelser, praksisfortællinger og interne arbejdsnoter udskilt fra src/ui/courses.js.
 */
import { formatDanishDate } from '../domain/calendar-engine.js';
import {
  getNormalizedPracticeStories,
  getSplitPurposeAndDescription,
  serializePracticeStoriesToLegacyHtml
} from '../domain/course-prose-helpers.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { bindRichEditors, createRichEditorHtml } from './rich-editor.js';
import { escapeHtml, showToast, showUndoToast } from './utils.js';

/**
 * @param {{
 *   offering: any,
 *   isCompactMobile: any
 * }} ctx
 */
export function renderCoursePurposeSectionHtml({ offering, isCompactMobile }) {
  const splitProse = getSplitPurposeAndDescription(offering);
  return `
          <details class="card collapsible-card course-prose-section" ${isCompactMobile ? '' : 'open'}>
            <summary class="collapsible-summary course-prose-summary">
              <div class="summary-left">
                <span class="summary-title">📄 Formål & Kort fagbeskrivelse</span>
              </div>
              <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
            </summary>
            <div class="collapsible-body">
              <div class="rte-stack">
                ${createRichEditorHtml('rte-purpose', 'Formål med faget', 'Konkrete mål for undervisningen (gerne som punktopstilling: "At eleverne...")', splitProse.purpose, 'Klik her for at skrive fagets formål...')}
                ${createRichEditorHtml('rte-description', 'Kort fagbeskrivelse', 'Sammenhængende beskrivelse af fagets indhold, rammer og arbejdsform', splitProse.description, 'Klik her for at skrive en kort beskrivelse af faget...')}
              </div>
            </div>
          </details>
        `;
}

/**
 * @param {{
 *   store: any,
 *   offering: any
 * }} ctx
 */
export function renderCourseBottomProseAndStoriesHtml({ store, offering }) {
  return `
      <!-- 4. OVERVEJELSER OM FAGET & UBAK -->
      <section class="card course-section course-extra-section">
        ${createRichEditorHtml('rte-ubak', 'Overvejelser om faget & Eksempler på UBAK', 'Livsoplysning, folkelig oplysning og demokratisk dannelse', offering.ubakExamples, 'Klik her for at skrive om UBAK-perspektiverne i faget...')}
      </section>

      <!-- 4B. PRAKSISFORTÆLLINGER (FLERE SELVSTÆNDIGE FORTÆLLINGER MED FORFATTER & DATO) -->
      ${(() => {
        const stories = getNormalizedPracticeStories(offering, store.state.teachers);
        const activeTeachers = [
          ...store.state.teachers.filter((t) => !t.archived && (offering.teachers || []).includes(t.id)),
          ...store.state.teachers.filter((t) => !t.archived && !(offering.teachers || []).includes(t.id))
        ];
        return `
          <section class="card course-section course-extra-section" id="practice-stories-section">
            <div class="section-head" style="margin-bottom:.75rem;">
              <div>
                <h2 style="margin:0;">📖 Praksisfortællinger (${stories.length})</h2>
                <p class="muted small" style="margin:.18rem 0 0;">Konkrete eksempler fra undervisningen hvor UBAK er i spil — hver fortælling har sit eget kort med forfatter og dato (du kan også klikke <strong>📖</strong> på en lektion i planen ovenfor).</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="btn-add-practice-story">+ Ny praksisfortælling</button>
            </div>

            ${
              stories.length === 0
                ? `
              <div class="empty-box" style="padding:1rem;">
                Ingen praksisfortællinger tilføjet endnu. Klik <strong>+ Ny praksisfortælling</strong> (eller klik <strong>📖</strong> ud for en undervisningsgang i lektionsplanen) for at tilføje et eksempel.
              </div>
            `
                : `
              <div class="pstories-stack">
                ${stories
                  .map(
                    (st, sIdx) => `
                  <div class="pstory-card" data-psid="${escapeHtml(st.id)}">
                    <div class="pstory-head">
                      <span class="badge badge-info">#${sIdx + 1}</span>
                      <input type="text" class="pstory-title-inp is-clean-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.title)}" placeholder="Overskrift på praksisfortælling (fx 'Kommunikation og udstråling på banen')..." />
                      <div class="pstory-meta-controls">
                        <select class="pstory-author-sel" data-psid="${escapeHtml(st.id)}" title="Skrevet af (underviser)">
                          <option value="">— Vælg forfatter —</option>
                          ${activeTeachers.map((t) => `<option value="${escapeHtml(t.id)}" ${st.authorId === t.id ? 'selected' : ''}>✍️ ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                        </select>
                        <input type="date" class="pstory-date-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.date || '')}" title="Dato for praksisfortællingen" />
                        <button type="button" class="btn-icon-subtle btn-del-pstory" data-psid="${escapeHtml(st.id)}" title="Fjern denne praksisfortælling">🗑</button>
                      </div>
                    </div>
                    <div class="pstory-body">
                      ${createRichEditorHtml(`rte-pstory-${st.id}`, '', '', st.content, 'Klik her for at beskrive undervisningsgangen, refleksionen og hvordan UBAK kom i spil...')}
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            }
          </section>
        `;
      })()}

      <!-- 5. INTERNE ARBEJDSNOTER & IDÉBANK (KOMMER IKKE MED I OFFICIEL PDF) -->
      <details class="card collapsible-card internal-notes-card course-extra-section">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter, øvelsesbank & huskeliste</span>
            <span class="badge badge-neutral">Kommer ikke med i officiel PDF</span>
            <span class="small muted">${offering.internalNotes ? 'Indeholder noter fra tidligere plan' : 'Private lærernoter, WOD-bank, udstyr, lokaler m.m.'}</span>
          </div>
          <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </summary>
        <div class="collapsible-body">
          <textarea id="course-internal-notes" rows="6" class="full-w" placeholder="Skriv interne arbejdsnoter, øvelsesbanker, huskesedler eller erfaringer (udelades automatisk fra officiel PDF)...">${escapeHtml(offering.internalNotes || '')}</textarea>
        </div>
      </details>
  `;
}

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   offering: any,
 *   tMap: any,
 *   getFreshOffering: any
 * }} ctx
 */
export function bindCourseProseAndStoriesEvents({ container, store, offering, tMap, getFreshOffering }) {
  const savePracticeStoriesList = async (
    nextStories,
    note = 'Opdaterede praksisfortællinger',
    silent = true
  ) => {
    const legacyHtml = serializePracticeStoriesToLegacyHtml(nextStories);
    await store.autoSaveOffering(
      offering.id,
      {
        practiceStories: nextStories,
        practiceStory: legacyHtml
      },
      note,
      silent
    );
  };

  // Click-to-Edit Auto-gem (Formål, Kort fagbeskrivelse, UBAK & individuelle Praksisfortællinger)
  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-purpose' || rteId === 'rte-description') {
      const curSplit = getSplitPurposeAndDescription(getFreshOffering());
      const nextPurpose = rteId === 'rte-purpose' ? htmlVal : curSplit.purpose;
      const nextDesc = rteId === 'rte-description' ? htmlVal : curSplit.description;
      store.autoSaveOffering(
        offering.id,
        { purpose: nextPurpose, description: nextDesc },
        'Auto-gemt formål/beskrivelse',
        true
      );
      return;
    }
    if (rteId === 'rte-ubak') {
      store.autoSaveOffering(offering.id, { ubakExamples: htmlVal }, 'Auto-gemt UBAK-tekst', true);
      return;
    }
    if (rteId.startsWith('rte-pstory-')) {
      const psId = rteId.replace('rte-pstory-', '');
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const nextStories = curStories.map((s) =>
        s.id === psId ? { ...s, content: htmlVal, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(nextStories, 'Auto-gemt praksisfortælling', true);
    }
  });

  // Praksisfortællinger: Tilføj ny, ret titel/forfatter/dato, slet eller løft fra lektionsplanen!
  container.querySelector('#btn-add-practice-story')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
    const curUser = store.currentUser || tMap.get(offering.teachers?.[0]);
    const todayIso = new Date().toISOString().slice(0, 10);
    const created = {
      id: `pstory-${Date.now()}`,
      title: `Praksisfortælling #${curStories.length + 1}`,
      content: '',
      authorId: curUser?.id || '',
      authorName: curUser?.name || '',
      authorInitials: curUser?.initials || '',
      date: todayIso,
      updatedAt: new Date().toISOString()
    };
    await savePracticeStoriesList([...curStories, created], 'Tilføjede ny praksisfortælling', false);
    showToast('📖 Ny praksisfortælling oprettet');
  });

  container.querySelectorAll('.pstory-title-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId ? { ...s, title: inp.value.trim() || s.title, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(next, 'Opdaterede titel på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-author-sel').forEach((sel) => {
    sel.addEventListener('change', () => {
      const psId = sel.dataset.psid;
      const chosen = tMap.get(sel.value);
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId
          ? {
              ...s,
              authorId: chosen?.id || '',
              authorName: chosen?.name || '',
              authorInitials: chosen?.initials || '',
              updatedAt: new Date().toISOString()
            }
          : s
      );
      savePracticeStoriesList(next, 'Skiftede forfatter på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-date-inp').forEach((inp) => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map((s) =>
        s.id === psId ? { ...s, date: inp.value, updatedAt: new Date().toISOString() } : s
      );
      savePracticeStoriesList(next, 'Skiftede dato på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.btn-del-pstory').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Vil du fjerne denne praksisfortælling?')) return;
      flushAllPendingSaves();
      const psId = btn.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const removedStory = curStories.find((s) => s.id === psId);
      const trash = removedStory
        ? store.recordCustomSemesterTrash(
            'practice_story',
            removedStory.title || 'Praksisfortælling',
            offering.title,
            { offeringId: offering.id, story: removedStory }
          )
        : null;
      await savePracticeStoriesList(
        curStories.filter((s) => s.id !== psId),
        'Fjernede praksisfortælling',
        false
      );
      showUndoToast(
        '🗑 Praksisfortælling flyttet til papirkurven',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  // Løft en lektion direkte ned som en ny Praksisfortælling (med lærer & lektionsdato forudfyldt!)
  container.querySelectorAll('.btn-lesson-to-story').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const les = (getFreshOffering().lessons || []).find((l) => l.id === lid);
      if (!les) return;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const lesAuthorId =
        (Array.isArray(les.teachers) && les.teachers[0]) || les.teacher || store.currentUser?.id || '';
      const authorObj = tMap.get(lesAuthorId) || store.currentUser;
      const paraHtml = (les.content || '').trim()
        ? les.content
            .split(/\n+/)
            .map((ln) => `<p>${escapeHtml(ln)}</p>`)
            .join('')
        : `<p>Konkret eksempel fra undervisningen (${escapeHtml(formatDanishDate(les.date))}).</p>`;
      const created = {
        id: `pstory-${Date.now()}`,
        title: les.title
          ? `Praksisfortælling: ${les.title}`
          : `Praksisfortælling (${formatDanishDate(les.date)})`,
        content: paraHtml,
        authorId: authorObj?.id || '',
        authorName: authorObj?.name || '',
        authorInitials: authorObj?.initials || '',
        date: les.date || new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString()
      };
      await savePracticeStoriesList(
        [...curStories, created],
        `Oprettede praksisfortælling fra lektionen "${les.title || les.date}"`,
        false
      );
      showToast('📖 Lektionen er tilføjet under Praksisfortællinger nederst på siden!');
      setTimeout(() => {
        container
          .querySelector('#practice-stories-section')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    });
  });

  const cNotesEl = container.querySelector('#course-internal-notes');
  let cNotesTimer = null,
    cNotesDirty = false;
  const flushCourseNotes = () => {
    if (!cNotesDirty || !document.body.contains(cNotesEl)) return;
    clearTimeout(cNotesTimer);
    cNotesDirty = false;
    store.autoSaveOffering(
      offering.id,
      { internalNotes: cNotesEl.value },
      'Auto-gemt interne arbejdsnoter',
      true
    );
  };
  registerPendingFlush(flushCourseNotes, 'course::notes');
  cNotesEl?.addEventListener('input', () => {
    cNotesDirty = true;
    clearTimeout(cNotesTimer);
    cNotesTimer = setTimeout(flushCourseNotes, 550);
  });
  cNotesEl?.addEventListener('change', flushCourseNotes);
}
