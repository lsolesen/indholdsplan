import { registerPendingFlush } from './flush-queue.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { escapeHtml, fdStr } from './utils.js';

export function renderAboutPlan(container, store) {
  const sem = store.getSemester();
  const docs = sem.schoolDocs || {};
  const isAdmin = store.isAdmin();
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);

  const langCounts = { da: 0, daEn: 0, en: 0 };
  for (const o of activeOfferings) {
    const l = (o.language || '').toLowerCase();
    if (l.includes('dansk') && l.includes('engelsk')) langCounts.daEn++;
    else if (l.includes('engelsk')) langCounts.en++;
    else langCounts.da++;
  }

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>❓ Om indholdsplanen — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">
          ${
            isAdmin
              ? 'Alt på denne side kan redigeres direkte og auto-gemmes løbende.'
              : 'Overblik over kursusperiode, skolens formål, hovedsigte, pædagogisk samvær og undervisningssprog.'
          }
        </p>
      </div>
    </div>

    <div class="course-page">
      <section class="card">
        <h2>Kursusperiode & Godkendelse</h2>
        <form id="about-meta-form" class="form-grid-3">
          <label>Kursustitel
            <input type="text" name="title" value="${escapeHtml(sem.title)}" ${!isAdmin ? 'disabled' : ''} />
          </label>
          <label>Startdato
            <input type="date" name="startDate" value="${escapeHtml(sem.startDate)}" ${!isAdmin ? 'disabled' : ''} />
          </label>
          <label>Slutdato
            <input type="date" name="endDate" value="${escapeHtml(sem.endDate)}" ${!isAdmin ? 'disabled' : ''} />
          </label>
          <label>Udarbejdet af
            <input type="text" name="authors" value="${escapeHtml(sem.authors || '')}" ${!isAdmin ? 'disabled' : ''} />
          </label>
          <label>Godkendt af (bestyrelse / forstander)
            <input type="text" name="approver" value="${escapeHtml(sem.approver || '')}" ${!isAdmin ? 'disabled' : ''} />
          </label>
          <label>Godkendelsesdatoer / Protokol
            <input type="text" name="approvalDates" value="${escapeHtml(sem.approvalDates || '')}" ${!isAdmin ? 'disabled' : ''} />
          </label>
        </form>
      </section>

      ${
        isAdmin
          ? `
        <details class="card collapsible-card internal-notes-card">
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">🔒 Interne opstarts- & ledelsesnotater</span>
              <span class="badge badge-neutral">Kun synlig for Redaktør / Admin · Kommer ikke med i PDF</span>
              <span class="small muted">${docs.internalNotes ? 'Indeholder opstartsnoter' : 'Idéer, kommende semestre, markedsføring m.m.'}</span>
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </summary>
          <div class="collapsible-body">
            <textarea id="about-internal-notes" rows="6" class="full-w" placeholder="Interne noter til planlægningsgruppen (kommer aldrig med i officiel PDF)...">${escapeHtml(docs.internalNotes || '')}</textarea>
          </div>
        </details>
      `
          : ''
      }

      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap;margin-bottom:.35rem;">
          <span class="badge badge-info">🌐 Lovkrav: Undervisningssprog</span>
          <div class="chip-wrap">
            <span class="chip" style="margin:0;">🇩🇰 Dansk: <strong>${langCounts.da} fag</strong></span>
            <span class="chip" style="margin:0;">🇩🇰/🇬🇧 Dansk & Engelsk: <strong>${langCounts.daEn} fag</strong></span>
            <span class="chip" style="margin:0;">🇬🇧 Kun Engelsk: <strong>${langCounts.en} fag</strong></span>
          </div>
        </div>
        ${
          isAdmin
            ? createRichEditorHtml(
                'rte-doc-language',
                'Undervisningssproget',
                'Overordnet redegørelse for undervisningssprog på kurset (kommer med i officiel PDF)',
                docs.teachingLanguage
              )
            : `<h2>Undervisningssproget</h2><div class="print-rich">${sanitizeHtmlBasic(docs.teachingLanguage)}</div>`
        }
      </section>

      <section class="card">
        ${
          isAdmin
            ? createRichEditorHtml(
                'rte-doc-values',
                'Skolens formål, værdigrundlag & hovedsigte',
                'Lovpligtig beskrivelse af skolens grundsyn (livsoplysning, folkelig oplysning, demokratisk dannelse)',
                docs.purposeAndValues
              )
            : `<h2>Skolens formål, værdigrundlag & hovedsigte</h2><div class="print-rich">${sanitizeHtmlBasic(docs.purposeAndValues)}</div>`
        }
      </section>

      <section class="card">
        ${
          isAdmin
            ? createRichEditorHtml(
                'rte-doc-community',
                'Pædagogisk tilrettelagt samvær & Elevernes frie tid',
                'Teammøder, højskoleaftener, weekendarrangementer, fester, caféaftener, rengøring og familiedag',
                docs.pedagogicalCommunity
              )
            : `<h2>Pædagogisk tilrettelagt samvær & Elevernes frie tid</h2><div class="print-rich">${sanitizeHtmlBasic(docs.pedagogicalCommunity)}</div>`
        }
      </section>
    </div>
  `;

  if (!isAdmin) return;

  const metaForm = container.querySelector('#about-meta-form');
  let t = null;
  const saveMeta = () => {
    const fd = new FormData(metaForm);
    store.updateSemesterMeta(
      {
        title: fdStr(fd, 'title').trim(),
        startDate: fd.get('startDate'),
        endDate: fd.get('endDate'),
        authors: fdStr(fd, 'authors').trim(),
        approver: fdStr(fd, 'approver').trim(),
        approvalDates: fdStr(fd, 'approvalDates').trim()
      },
      true
    );
  };
  metaForm?.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(saveMeta, 500);
  });
  metaForm?.addEventListener('change', saveMeta);

  const notesEl = container.querySelector('#about-internal-notes');
  let nTimer = null,
    nDirty = false;
  const flushNotes = () => {
    if (!nDirty || !document.body.contains(notesEl)) return;
    clearTimeout(nTimer);
    nDirty = false;
    store.saveSchoolDocs({ internalNotes: notesEl.value });
  };
  registerPendingFlush(flushNotes);
  notesEl?.addEventListener('input', () => {
    nDirty = true;
    clearTimeout(nTimer);
    nTimer = setTimeout(flushNotes, 550);
  });
  notesEl?.addEventListener('change', flushNotes);

  bindRichEditors(container, (rteId, htmlVal) => {
    const map = {
      'rte-doc-language': 'teachingLanguage',
      'rte-doc-values': 'purposeAndValues',
      'rte-doc-community': 'pedagogicalCommunity'
    };
    if (map[rteId]) store.saveSchoolDocs({ [map[rteId]]: htmlVal });
  });
}
