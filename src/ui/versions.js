import { cloneSemesterData } from '../domain/calendar-engine.js';
import { getLocalTodayIso } from '../domain/daily-lookup.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { isPlanClosed } from '../domain/pulse-status-engine.js';
import { summarizeShortCourseYearOverview } from '../domain/short-courses-engine.js';
import { calculateCompliance } from '../domain/ubak-engine.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

let pendingImportSession = null;
let showPasteJsonModal = false;
let selectedSnapshotPlanKey = ''; // 'long::<semId>' | 'short::<yearId>'

export function renderVersions(container, store) {
  if (!store.isAdmin()) {
    container.innerHTML = `
      <div class="card empty-box" style="margin-top:1.25rem;">
        🔒 <strong>Kun for Redaktør / Admin:</strong> Lærere kan ikke låse, afslutte, klone eller importere indholdsplaner.
      </div>
    `;
    return;
  }

  const sem = store.getSemester();
  const diag = store.getStorageDiagnostics();
  const allSemesters = store
    .getAllSemesters()
    .sort((a, b) => (a.startDate || a.id).localeCompare(b.startDate || b.id));
  const allShortYears = store
    .getShortCourseYearIdsSorted()
    .map((yId) => store.getShortCourseYear(yId))
    .filter(Boolean);
  const trashItems = store.getAllTrashItems();

  let previewData = null;
  let previewError = '';
  if (pendingImportSession) {
    try {
      const cand =
        pendingImportSession.candidates[pendingImportSession.selectedIdx] ||
        pendingImportSession.candidates[0];
      previewData = store.previewSingleSemesterImport(cand.rawSem, {
        rawTeachers: pendingImportSession.rawTeachers,
        overrideId: pendingImportSession.overrideId,
        overrideTitle: pendingImportSession.overrideTitle,
        archiveUnknownTeachers: pendingImportSession.archiveUnknownTeachers,
        createUnknownTeachers: Boolean(pendingImportSession.createUnknownTeachers)
      });
    } catch (err) {
      previewError = err.message || 'Kunne ikke analysere indholdsplanen.';
    }
  }

  const validSnapTargets = [
    ...allSemesters.map((s) => ({
      key: `long::${s.id}`,
      kind: 'long',
      id: s.id,
      label: `📚 ${s.id} — ${s.title || s.id}`,
      doc: s
    })),
    ...allShortYears.map((yr) => ({
      key: `short::${yr.id}`,
      kind: 'short',
      id: yr.id,
      label: `☀️ ${yr.id} — ${yr.label || `Korte kurser ${yr.id}`}`,
      doc: yr
    }))
  ];
  if (!selectedSnapshotPlanKey || !validSnapTargets.some((t) => t.key === selectedSnapshotPlanKey)) {
    selectedSnapshotPlanKey = `long::${sem.id}`;
  }
  const activeSnapTarget =
    validSnapTargets.find((t) => t.key === selectedSnapshotPlanKey) || validSnapTargets[0];
  if (activeSnapTarget?.doc?._isStub) {
    if (activeSnapTarget.kind === 'short') {
      store.ensureShortCourseYearLoaded(activeSnapTarget.id).then(() => renderVersions(container, store));
    } else {
      store.ensureSemesterLoaded(activeSnapTarget.id).then(() => renderVersions(container, store));
    }
  }
  const targetSnapshots = Array.isArray(activeSnapTarget?.doc?.snapshots)
    ? activeSnapTarget.doc.snapshots
    : [];

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Godkendelse, Import af Indholdsplaner, Kloning &amp; Backup</h1>
        <p class="subtitle">Importér tidligere indholdsplaner enkeltvis uden at røre øvrige data, lås godkendelses-snapshots eller klon til nye semestre.</p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-outline" id="btn-ver-goto-aarsplan">📜 Åbn Skolens Årsplan (SLKS / Bestyrelse) →</button>
      </div>
    </div>

    <!-- SYSTEM- & SKALERINGSSUNDHED -->
    <div class="card" style="margin-bottom:1.1rem;padding:.8rem 1.05rem;background:#f8fafc;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
          <span class="badge badge-ok">🛡️ Produktions-arkitektur aktiv</span>
          <strong style="font-size:.86rem;">Lagring: ${escapeHtml(diag.engine)}</strong>
          <span class="chip" style="margin:0;">Indholdsplaner i systemet: <strong>${diag.totalSemesters}</strong> (${diag.loadedSemestersInRam} aktivt i RAM · ${diag.lazyStubSemesters} i hvile/lazy-load)</span>
        </div>
        <span class="small muted">${diag.pendingOfflineOps > 0 ? `🟠 ${diag.pendingOfflineOps} offline-ændringer i kø` : '🟢 Synkroniseret'}</span>
      </div>
    </div>

    <!-- ♻️ PAPIRKURV & GENDANNELSE (INTET GÅR TABT VED SLETNING) -->
    <details class="card collapsible-card" style="margin-bottom:1.15rem;" ${trashItems.length > 0 ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">♻️ Papirkurv &amp; Gendan slettede elementer (${trashItems.length})</span>
          <span class="badge ${trashItems.length > 0 ? 'badge-info' : 'badge-ok'}">${trashItems.length > 0 ? `${trashItems.length} kan gendannes` : 'Tom'}</span>
          <span class="small muted">Fag, lektioner, praksisfortællinger, temauger, spor, skemabrikker og kalenderpunkter kan gendannes her</span>
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>
      <div class="collapsible-body">
        <div id="deleted-sem-backups-host"></div>
        ${
          trashItems.length === 0
            ? `
          <div class="small muted">Papirkurven er tom lige nu. Hvis nogen sletter et fag, en lektion, et spor, et skema eller en kalenderbegivenhed, lander det automatisk her klar til 1-klik gendannelse.</div>
        `
            : `
          <div class="rev-list" style="max-height:310px;overflow-y:auto;">
            ${trashItems
              .map(
                (tr) => `
              <div class="rev-row">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
                    <span class="badge badge-neutral">${escapeHtml(tr.kindLabel)}</span>
                    <strong>${escapeHtml(tr.title)}</strong>
                    ${tr.subtitle ? `<span class="small muted">· ${escapeHtml(tr.subtitle)}</span>` : ''}
                  </div>
                  <div class="small muted" style="margin-top:2px;">
                    Slettet ${new Date(tr.deletedAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    af <strong>${escapeHtml(tr.deletedByName || tr.deletedByInitials || 'Ukendt')}</strong>
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-primary btn-restore-trash-item" data-trashid="${escapeHtml(tr.id)}">
                  ↺ Gendan
                </button>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </div>
    </details>

    <!-- SAMLET OVERSIGT & IMPORT AF LANGE OG KORTE KURSER -->
    <section class="card single-sem-import-card" style="margin-bottom:1.15rem;">
      <div class="section-head" style="margin-bottom:.6rem;">
        <div>
          <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">
            <h2 style="margin:0;">📚 Administrér &amp; Importér Indholdsplaner (Lange &amp; Korte kurser)</h2>
            <span class="badge badge-info">Kun Redaktør / Admin</span>
          </div>
          <p class="muted small" style="margin:.22rem 0 0;">
            Åbn, eksportér, afslut eller fjern enkelte indholdsplaner. Afsluttede planer skjules fra mangel- og rykkerlister på <em>Min hverdag</em>, men kan altid åbnes og læses.
          </p>
        </div>
        <div class="head-actions">
          <label class="btn btn-primary" style="margin:0;cursor:pointer;flex-direction:row;">
            📥 Importér enkelt indholdsplan (.json)
            <input type="file" id="inp-import-single-sem" accept=".json,application/json" style="display:none;" />
          </label>
          <button type="button" class="btn btn-outline" id="btn-open-paste-sem">📋 Indsæt JSON direkte</button>
        </div>
      </div>

      <div class="table-wrap" style="margin-top:.65rem;">
        <table style="font-size:.83rem;">
          <thead>
            <tr>
              <th style="width:120px;">Kode / År</th>
              <th style="width:135px;">Type</th>
              <th>Indholdsplan</th>
              <th style="width:195px;">Periode</th>
              <th style="width:165px;">Status i RAM</th>
              <th style="width:270px;text-align:right;">Handlinger</th>
            </tr>
          </thead>
          <tbody>
            ${allSemesters
              .map((s) => {
                const isCur = s.id === store.currentSemesterId;
                const closed = isPlanClosed(s, getLocalTodayIso());
                return `
                <tr style="${isCur ? 'background:#eff6ff;' : ''}">
                  <td><strong>${escapeHtml(s.id)}</strong> ${isCur ? '<span class="badge badge-info">Aktiv</span>' : ''}</td>
                  <td><span class="chip" style="margin:0;">📚 Langt kursus</span></td>
                  <td><strong>${escapeHtml(s.title || s.id)}</strong></td>
                  <td class="muted">${escapeHtml(s.startDate || '—')} → ${escapeHtml(s.endDate || '—')}</td>
                  <td>
                    ${
                      s._isStub
                        ? '<span class="badge badge-neutral">☁️ I hvile (0 KB RAM)</span>'
                        : `<span class="badge badge-ok">✓ Indlæst (${(s.offerings || []).filter((o) => !o.archived).length} fag)</span>`
                    }
                  </td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex;gap:.32rem;align-items:center;">
                      ${!isCur ? `<button type="button" class="btn btn-sm btn-outline btn-switch-sem-row" data-sid="${escapeHtml(s.id)}">Åbn</button>` : ''}
                      <button type="button" class="btn btn-sm btn-outline btn-toggle-close-sem-row" data-sid="${escapeHtml(s.id)}" data-closed="${closed ? '1' : '0'}" title="${closed ? 'Genåbn på Min hverdag' : 'Markér som afsluttet på Min hverdag'}">${closed ? '🔓 Genåbn' : '🔒 Afslut'}</button>
                      <button type="button" class="btn btn-sm btn-outline btn-export-sem-row" data-sid="${escapeHtml(s.id)}" title="Download kun ${escapeHtml(s.id)} som JSON">⬇ .json</button>
                      ${allSemesters.length > 1 ? `<button type="button" class="btn btn-sm btn-danger-outline btn-del-sem-row" data-sid="${escapeHtml(s.id)}" title="Fjern kun semesteret ${escapeHtml(s.id)}">🗑</button>` : ''}
                    </div>
                  </td>
                </tr>
              `;
              })
              .join('')}

            ${allShortYears
              .map((yr) => {
                const isCurShort = yr.id === store.currentShortYearId;
                const closed = isPlanClosed(yr, getLocalTodayIso());
                const cnt = Array.isArray(yr.courses) ? yr.courses.length : Number(yr._coursesCount || 0);
                return `
                <tr style="${isCurShort ? 'background:#fffbeb;' : ''}">
                  <td><strong>${escapeHtml(yr.id)}</strong> ${isCurShort ? '<span class="badge badge-info">Valgt</span>' : ''}</td>
                  <td><span class="chip" style="margin:0;">☀️ Korte kurser</span></td>
                  <td><strong>${escapeHtml(yr.label || `Skoleåret ${yr.id}`)}</strong></td>
                  <td class="muted">Skoleåret ${escapeHtml(yr.id)}</td>
                  <td>
                    ${
                      yr._isStub
                        ? `<span class="badge badge-neutral">☁️ I hvile (${cnt} kurser)</span>`
                        : `<span class="badge badge-ok">✓ Indlæst (${cnt} ${cnt === 1 ? 'kursus' : 'kurser'})</span>`
                    }
                  </td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex;gap:.32rem;align-items:center;">
                      <button type="button" class="btn btn-sm btn-outline btn-switch-shortyr-row" data-yid="${escapeHtml(yr.id)}">Åbn</button>
                      <button type="button" class="btn btn-sm btn-outline btn-toggle-close-shortyr-row" data-yid="${escapeHtml(yr.id)}" data-closed="${closed ? '1' : '0'}" title="${closed ? 'Genåbn på Min hverdag' : 'Markér som afsluttet på Min hverdag'}">${closed ? '🔓 Genåbn' : '🔒 Afslut'}</button>
                      <button type="button" class="btn btn-sm btn-outline btn-export-shortyr-row" data-yid="${escapeHtml(yr.id)}" title="Download kun Korte kurser ${escapeHtml(yr.id)} som JSON">⬇ .json</button>
                      <button type="button" class="btn btn-sm btn-danger-outline btn-del-shortyr-row" data-yid="${escapeHtml(yr.id)}" title="Fjern kortkursus-skoleåret ${escapeHtml(yr.id)} (sikkerhedskopieres automatisk i Papirkurv)">🗑</button>
                    </div>
                  </td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    <div class="two-col">
      <section class="card">
        <h2>Lås godkendt version (Snapshot — ${escapeHtml(activeSnapTarget?.id || sem.id)})</h2>
        <p class="muted small">
          Når forstanderen godkender en indholdsplan (både lange kurser og korte kurser), fryses en uforanderlig kopi med dato og nøgletal i sit eget snapshot-arkiv.
        </p>
        <form id="snap-form" class="stack-form">
          <label>Vælg indholdsplan (Langt kursus eller Korte kurser)
            <select id="snap-target-select" name="snapTarget" style="font-weight:700;">
              ${validSnapTargets
                .map(
                  (t) =>
                    `<option value="${escapeHtml(t.key)}" ${t.key === activeSnapTarget?.key ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                )
                .join('')}
            </select>
          </label>
          <label>Versionsnavn
            <input type="text" name="version" value="v1.0 — Opstartsgodkendelse" required />
          </label>
          <label>Godkendelsesnote
            <textarea name="note" rows="2" placeholder="Fx Godkendt af forstander efter bemyndigelse fra bestyrelsen..."></textarea>
          </label>
          <button type="submit" class="btn btn-primary">🔒 Godkend &amp; lås snapshot for ${escapeHtml(activeSnapTarget?.id || sem.id)}</button>
        </form>

        <h3 style="margin-top:1.25rem;">Gemte snapshots for ${escapeHtml(activeSnapTarget?.id || sem.id)} (${targetSnapshots.length})</h3>
        <div class="rev-list">
          ${
            targetSnapshots.length === 0
              ? '<p class="muted">Ingen låste snapshots på denne plan endnu.</p>'
              : targetSnapshots
                  .map((s) => {
                    const metaLine =
                      activeSnapTarget?.kind === 'short'
                        ? `Kurser klar til tilsyn: ${s.stats?.readyCount ?? '—'}/${s.stats?.totalCourses ?? s.courseCount ?? '—'} · Fastansatte: ${s.stats?.fastTeacherPct ?? '—'}%`
                        : `Worst-case UBAK: ${s.stats?.worstCaseUbakPct ?? '—'}% · Snit: ${s.stats?.avgUbakPct ?? '—'}% · Overnatninger: ${s.stats?.totalOvernights ?? '—'}`;
                    return `
            <div class="rev-row">
              <div>
                <strong>${escapeHtml(s.version)}</strong> · <span class="muted">${new Date(s.createdAt).toLocaleString('da-DK')}</span>
                <div class="small">Godkendt af: ${escapeHtml(s.approvedBy)} ${s.note ? `— ${escapeHtml(s.note)}` : ''}</div>
                <div class="small muted">${escapeHtml(metaLine)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:.4rem;flex-shrink:0;">
                <button type="button" class="btn btn-sm btn-outline btn-download-snap" data-snapid="${escapeHtml(s.id)}" data-pkind="${escapeHtml(activeSnapTarget?.kind || 'long')}" data-pid="${escapeHtml(activeSnapTarget?.id || sem.id)}" title="Hent og download den komplette frosne indholdsplan for dette snapshot">⬇ JSON</button>
                <span class="badge badge-ok">Låst</span>
              </div>
            </div>
          `;
                  })
                  .join('')
          }
        </div>
      </section>

      <section class="card">
        <h2>Klon ${escapeHtml(sem.id)} til fremtidigt semester</h2>
        <p class="muted small">
          Kopierer værdigrundlag, fagbank, lærere og tjekliste til et nyt fremtidigt semester — og gemmer dette semesters lektioner som reference.
        </p>
        <form id="clone-form" class="stack-form">
          <label>Nyt semester-ID (fx F2028 eller E2027)
            <input type="text" name="newId" value="F2028" required />
          </label>
          <label>Kursustitel
            <input type="text" name="newTitle" value="Forårskursus 2028" required />
          </label>
          <div class="form-grid">
            <label>Startdato
              <input type="date" name="startDate" value="2028-01-05" required />
            </label>
            <label>Slutdato
              <input type="date" name="endDate" value="2028-06-25" required />
            </label>
          </div>
          <button type="submit" class="btn btn-primary">📄 Opret klonet semester</button>
        </form>

        <hr style="margin:1.5rem 0;border:none;border-top:1px solid var(--border);" />

        <h2>Total System-Backup &amp; Gendannelse (Alle semestre + Årskalender)</h2>
        <p class="muted small">
          <em>Bemærk:</em> Brug kun <strong>Indlæs total-backup</strong> herunder, hvis du vil gendanne <u>hele</u> databasen på én gang. Til enkelte gamle indholdsplaner skal du bruge den blå <strong>📥 Importér enkelt indholdsplan</strong> øverst på siden.
        </p>
        <div class="head-actions" style="margin-top:.75rem;flex-wrap:wrap;">
          <button class="btn btn-outline" id="btn-export-json">⬇ Download total JSON-backup (alt)</button>
          <label class="btn btn-outline" style="margin:0;cursor:pointer;flex-direction:row;">
            ⬆ Gendan fra total JSON-backup
            <input type="file" id="inp-import-backup" accept=".json" style="display:none;" />
          </label>
          <button class="btn btn-outline" id="btn-sync-catalog" title="Fletter fag, rammetekster, særlige dage og touchpoints ind i F2027 uden at ændre dit grundskema">🔄 Flet F2027-katalog ind</button>
          <button class="btn btn-danger-outline" id="btn-reset-demo">↺ Nulstil alt til F2027-startdata</button>
        </div>
      </section>
    </div>

    <!-- MODAL 1: INDSÆT ENKELT-SEMESTER JSON DIREKTE -->
    <div id="paste-sem-modal" class="modal ${showPasteJsonModal ? '' : 'hidden'}">
      <div class="modal-card" style="max-width:660px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">📋 Indsæt JSON for enkelt indholdsplan</h2>
            <p class="muted small" style="margin:.2rem 0 0;">Indsæt JSON-koden for den konverterede indholdsplan herunder — du får en fuld forhåndsvisning, før noget gemmes.</p>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-paste-sem" title="Luk">✕</button>
        </div>
        <textarea id="inp-paste-sem-json" rows="11" class="full-w" style="font-family:monospace;font-size:.79rem;" placeholder='{ "kind": "vih-single-semester", "semester": { "id": "F2026", "title": "Forårskursus 2026", ... } }'></textarea>
        <div style="display:flex;justify-content:flex-end;gap:.5rem;margin-top:.75rem;">
          <button type="button" class="btn btn-outline" id="btn-cancel-paste-sem">Annullér</button>
          <button type="button" class="btn btn-primary" id="btn-analyze-paste-sem">Analysér &amp; Vis forhåndsvisning →</button>
        </div>
      </div>
    </div>

    <!-- MODAL 2: FORHÅNDSVISNING & SIKKERHEDSTJEK FØR ISOLERET IMPORT -->
    <div id="preview-sem-import-modal" class="modal ${pendingImportSession ? '' : 'hidden'}">
      ${pendingImportSession ? renderSingleImportPreviewModalHtml(pendingImportSession, previewData, previewError) : ''}
    </div>
  `;

  bindVersionsEvents(container, store, sem, previewData);
}

function renderSingleImportPreviewModalHtml(session, previewData, previewError) {
  const sum = previewData?.summary;
  const exists = Boolean(previewData?.alreadyExists);

  return `
    <div class="modal-card" style="max-width:720px;">
      <div class="modal-head">
        <div class="modal-head-text">
          <h2 style="margin:0;">📥 Forhåndsvisning: Isoleret import af indholdsplan</h2>
          <p class="muted small" style="margin:.2rem 0 0;">Kontrollér semesterkode og indhold herunder før indholdsplanen føjes til systemet.</p>
        </div>
        <button type="button" class="modal-close-corner" id="btn-close-sem-preview" title="Luk">✕</button>
      </div>

      <div style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:.55rem .8rem;border-radius:8px;font-size:.82rem;margin-bottom:.85rem;">
        🛡️ <strong>Sikkerhedsgaranti:</strong> Importen gemmer <u>kun</u> dette semester. Dine øvrige semestre, den tværgående Årskalender og SLKS-Årsplanerne ændres ikke.
      </div>

      ${
        session.candidates.length > 1
          ? `
        <div style="margin-bottom:.75rem;">
          <label>Filen indeholder ${session.candidates.length} semestre — vælg hvilket semester du vil importere nu:
            <select id="sel-imp-candidate">
              ${session.candidates.map((cand, idx) => `<option value="${idx}" ${idx === session.selectedIdx ? 'selected' : ''}>${escapeHtml(cand.id)} — ${escapeHtml(cand.title)} (${escapeHtml(cand.startDate)} – ${escapeHtml(cand.endDate)})</option>`).join('')}
            </select>
          </label>
        </div>
      `
          : ''
      }

      ${
        previewError
          ? `
        <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:.7rem .85rem;border-radius:8px;margin-bottom:.85rem;">
          ⚠️ ${escapeHtml(previewError)}
        </div>
      `
          : sum
            ? `
        <div class="form-grid" style="grid-template-columns: 165px 1fr; margin-bottom:.75rem;">
          <label>Semesterkode (ID)
            <input type="text" id="imp-override-id" value="${escapeHtml(sum.semId)}" style="font-weight:800;text-transform:uppercase;" />
          </label>
          <label>Titel på indholdsplanen
            <input type="text" id="imp-override-title" value="${escapeHtml(sum.title)}" />
          </label>
        </div>

        ${
          exists
            ? `
          <div style="background:#fffbeb;border:1px solid #f59e0b;color:#92400e;padding:.65rem .85rem;border-radius:8px;font-size:.82rem;margin-bottom:.8rem;">
            ⚠️ <strong>Semesterkoden "${escapeHtml(sum.semId)}" findes allerede i systemet!</strong>
            <div style="margin-top:.3rem;">Skriv enten en ny kode i feltet ovenfor (fx <code>${escapeHtml(sum.semId)}-ARKIV</code>), eller sæt flueben herunder for at opdatere netop <code>${escapeHtml(sum.semId)}</code>:</div>
            <label class="checkbox-line" style="margin:.45rem 0 0;color:#78350f;">
              <input type="checkbox" id="chk-imp-allow-overwrite" ${session.confirmOverwrite ? 'checked' : ''} />
              <span>Ja, erstat kun det eksisterende semester <strong>${escapeHtml(sum.semId)}</strong> (andre semestre røres ikke)</span>
            </label>
          </div>
        `
            : ''
        }

        <div class="imp-summary-grid">
          <div class="imp-stat-box">
            <span class="small muted">Kursusperiode &amp; Uger</span>
            <strong>${escapeHtml(sum.startDate)} → ${escapeHtml(sum.endDate)}</strong>
            <span class="small">${sum.weeksCount} kursusuger · ${sum.periodsCount} fagperioder</span>
          </div>
          <div class="imp-stat-box">
            <span class="small muted">Fag &amp; Lektioner</span>
            <strong>${sum.offeringsCount} fag · ${sum.totalLessonsCount} lektioner</strong>
            <span class="small">${sum.filledLessonsCount} udfyldte undervisningsgange</span>
          </div>
          <div class="imp-stat-box">
            <span class="small muted">Rejser, Temauger &amp; Rammer</span>
            <strong>${sum.specialWeeksCount} specialuger/dage</strong>
            <span class="small">${sum.docsFilledCount}/5 overordnede rammetekster</span>
          </div>
          <div class="imp-stat-box">
            <span class="small muted">Undervisere i planen</span>
            <strong>${previewData.matchedTeachersCount} genkendt i systemet</strong>
            <span class="small">${previewData.addedTeachers.length > 0 ? `+ ${previewData.addedTeachers.length} arkiverede lærere` : 'Ingen nye lærere oprettes'}</span>
          </div>
        </div>

        <div class="chip-wrap" style="margin:.65rem 0;">
          ${Object.entries(sum.groupCounts)
            .filter(([, cnt]) => cnt > 0)
            .map(
              ([gk, cnt]) => `
            <span class="chip" style="margin:0;">
              <span class="dot" style="background:${FAGGRUPPER[gk]?.color || '#64748b'};"></span>
              ${escapeHtml(FAGGRUPPER[gk]?.label || gk)}: <strong>${cnt}</strong>
            </span>
          `
            )
            .join('')}
        </div>

        <div style="background:#f8fafc;border:1px solid var(--border);border-radius:8px;padding:.55rem .75rem;margin-bottom:.7rem;font-size:.8rem;">
          <div>
            <strong>🛡️ E-mail-beskyttelse aktiv:</strong> Kun dine oprettede lærere under <em>👥 Lærere</em> knyttes på med e-mail (${previewData.matchedTeachersCount} genkendt). Der genereres <u>ingen</u> nye e-mails.
          </div>
          <label class="checkbox-line" style="margin:.45rem 0 0;font-size:.8rem;">
            <input type="checkbox" id="chk-imp-create-unknown" ${session.createUnknownTeachers ? 'checked' : ''} />
            <span>Opret også ukendte historiske navne fra filen som arkiverede <em>Tidligere</em> undervisere (uden e-mail)</span>
          </label>
        </div>

        <label class="checkbox-line" style="margin:.4rem 0 .85rem;font-size:.84rem;">
          <input type="checkbox" id="chk-imp-switch-after" ${session.switchToImported ? 'checked' : ''} />
          <span>Åbn det importerede semester (<strong>${escapeHtml(sum.semId)}</strong>) med det samme efter import</span>
        </label>
      `
            : ''
      }

      <div style="display:flex;justify-content:space-between;align-items:center;padding-top:.65rem;border-top:1px solid var(--border);">
        <button type="button" class="btn btn-outline" id="btn-cancel-sem-preview">Annullér</button>
        ${
          sum && !previewError
            ? `
          <button type="button" class="btn btn-primary" id="btn-commit-sem-import" ${exists && !session.confirmOverwrite ? 'disabled' : ''}>
            📥 Importér ${escapeHtml(sum.semId)} sikkert nu
          </button>
        `
            : ''
        }
      </div>
    </div>
  `;
}

function bindVersionsEvents(container, store, sem, previewData) {
  const rerender = () => renderVersions(container, store);

  container.querySelectorAll('.btn-restore-trash-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tid = /** @type {HTMLElement} */ (btn).dataset.trashid || '';
      const ok = await store.restoreTrashItem(tid);
      if (ok) showToast('↺ Elementet er gendannet!');
    });
  });

  // Asynkron indlæsning af evt. sikkerhedskopierede slettede semestre & korte kurser fra IndexedDB
  const semBackupsHost = container.querySelector('#deleted-sem-backups-host');
  if (semBackupsHost) {
    store.listDeletedSemesterBackups().then((backups) => {
      if (!backups || backups.length === 0 || !document.body.contains(semBackupsHost)) return;
      semBackupsHost.innerHTML = `
        <div class="trash-sem-backups-box">
          <div class="small" style="font-weight:700;margin-bottom:.35rem;">🛡️ Automatiske sikkerhedskopier af fjernede indholdsplaner (${backups.length}):</div>
          <div class="rev-list" style="margin-bottom:.65rem;">
            ${backups
              .map(
                (b) => `
              <div class="rev-row">
                <div>
                  <strong>${escapeHtml(b.semId)} — ${escapeHtml(b.title)}</strong>
                  <span class="small muted"> · Sikkerhedskopieret ${new Date(b.deletedAt).toLocaleString('da-DK')}</span>
                </div>
                <button type="button" class="btn btn-sm btn-outline btn-restore-sem-backup" data-bckid="${escapeHtml(b.id)}">
                  ↺ Gendan hele ${escapeHtml(b.semId)}
                </button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
      semBackupsHost.querySelectorAll('.btn-restore-sem-backup').forEach((bBtn) => {
        bBtn.addEventListener('click', async () => {
          const bckId = /** @type {HTMLElement} */ (bBtn).dataset.bckid || '';
          const ok = await store.restoreDeletedSemesterBackup(bckId);
          if (ok) showToast('↺ Hele indholdsplanen er gendannet!');
        });
      });
    });
  }

  container.querySelector('#btn-ver-goto-aarsplan')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'calendar', sub: 'aarsplan' } }));
  });

  // === ISOLERET ENKELT-INDHOLDSPLAN IMPORT & EKSPORT ===
  const startImportSessionFromText = async (rawText) => {
    try {
      const maybeParsed = JSON.parse(rawText);
      if (maybeParsed?.kind === 'vih-single-short-course-year' && maybeParsed.shortCourseYear?.id) {
        const yId = maybeParsed.shortCourseYear.id;
        const already = Boolean(store.getShortCourseYearsMap()?.[yId]);
        if (
          already &&
          !confirm(
            `Korte kurser for "${yId}" findes allerede. Vil du erstatte dette kortkursus-år med filens indhold?`
          )
        ) {
          return;
        }
        await store.importSingleShortCourseYearJson(maybeParsed, { switchToImported: true });
        showPasteJsonModal = false;
        showToast(`✓ Importerede Korte kurser "${yId}"!`);
        return;
      }
    } catch {
      // Fortsæt til almindelig semester-parser for præcis fejlbesked
    }
    try {
      const { candidates, rawTeachers } = store.parseSingleSemesterCandidates(rawText);
      const first = candidates[0];
      pendingImportSession = {
        candidates,
        selectedIdx: 0,
        rawTeachers,
        overrideId: first.id,
        overrideTitle: first.title,
        archiveUnknownTeachers: true,
        createUnknownTeachers: false,
        switchToImported: true,
        confirmOverwrite: false
      };
      showPasteJsonModal = false;
      rerender();
    } catch (err) {
      showToast('⚠️ ' + (err.message || 'Kunne ikke læse JSON-filen.'));
    }
  };

  container.querySelector('#inp-import-single-sem')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const txt = await file.text();
    await startImportSessionFromText(txt);
  });

  container.querySelector('#btn-open-paste-sem')?.addEventListener('click', () => {
    showPasteJsonModal = true;
    rerender();
    setTimeout(() => container.querySelector('#inp-paste-sem-json')?.focus(), 40);
  });

  const closePaste = () => {
    showPasteJsonModal = false;
    rerender();
  };
  container.querySelector('#btn-close-paste-sem')?.addEventListener('click', closePaste);
  container.querySelector('#btn-cancel-paste-sem')?.addEventListener('click', closePaste);
  container.querySelector('#paste-sem-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'paste-sem-modal') closePaste();
  });
  container.querySelector('#btn-analyze-paste-sem')?.addEventListener('click', () => {
    const raw = container.querySelector('#inp-paste-sem-json')?.value || '';
    if (!raw.trim()) {
      showToast('Indsæt JSON-indholdet først.');
      return;
    }
    startImportSessionFromText(raw);
  });

  // Eksportér enkelt semester
  const triggerSingleExport = async (targetSemId) => {
    try {
      const jsonStr = await store.exportSingleSemesterJson(targetSemId);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vih-indholdsplan-${targetSemId.toLowerCase()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`⬇ Eksporterede ${targetSemId} som selvstændig JSON-fil`);
    } catch (err) {
      showToast('Kunne ikke eksportere: ' + (err.message || 'fejl'));
    }
  };

  container.querySelectorAll('.btn-export-sem-row').forEach((btn) => {
    btn.addEventListener('click', () => triggerSingleExport(btn.dataset.sid));
  });
  container.querySelectorAll('.btn-switch-sem-row').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.setCurrentSemester(btn.dataset.sid);
      showToast(`Skiftede til ${btn.dataset.sid}`);
    });
  });
  container.querySelectorAll('.btn-toggle-close-sem-row').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const sid = btn.dataset.sid || '';
      const nextClosed = btn.dataset.closed !== '1';
      await store.setSemesterClosed(sid, nextClosed);
      showToast(
        nextClosed
          ? `🔒 ${sid} er markeret som afsluttet på Min hverdag`
          : `🔓 ${sid} er genåbnet på Min hverdag`
      );
    });
  });
  container.querySelectorAll('.btn-del-sem-row').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.sid;
      const ok = confirm(
        `Vil du fjerne indholdsplanen "${sid}" fra systemet?\n\n(Dine øvrige indholdsplaner og Årskalenderen berøres ikke).`
      );
      if (!ok) return;
      try {
        await store.deleteSingleSemester(sid);
        showToast(`🗑 Fjernede semesteret ${sid}`);
      } catch (err) {
        showToast(err.message || 'Kunne ikke fjerne semesteret.');
      }
    });
  });

  // Handlinger på Korte kurser-rækker
  container.querySelectorAll('.btn-switch-shortyr-row').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const yid = btn.dataset.yid || '';
      if (!yid) return;
      await store.setCurrentShortYear(yid);
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: 'shortcourses', sub: 'courses' } })
      );
    });
  });
  container.querySelectorAll('.btn-toggle-close-shortyr-row').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const yid = btn.dataset.yid || '';
      const nextClosed = btn.dataset.closed !== '1';
      await store.setShortCourseYearClosed(yid, nextClosed);
      showToast(
        nextClosed
          ? `🔒 Korte kurser ${yid} er markeret som afsluttet på Min hverdag`
          : `🔓 Korte kurser ${yid} er genåbnet på Min hverdag`
      );
    });
  });
  container.querySelectorAll('.btn-export-shortyr-row').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const yid = btn.dataset.yid || '';
      if (!yid) return;
      try {
        const jsonStr = await store.exportSingleShortCourseYearJson(yid);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `vih-kortekurser-${yid.replace(/\//g, '-')}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast(`⬇ Eksporterede Korte kurser ${yid} (.json)`);
      } catch (err) {
        showToast('Kunne ikke eksportere: ' + (err.message || 'fejl'));
      }
    });
  });
  container.querySelectorAll('.btn-del-shortyr-row').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const yid = btn.dataset.yid || '';
      if (!yid) return;
      const ok = confirm(
        `Vil du fjerne Korte kurser for "${yid}" fra oversigten?\n\n(En automatisk sikkerhedskopi gemmes under ♻️ Papirkurv, så du altid kan gendanne skoleåret med ét klik).`
      );
      if (!ok) return;
      const deleted = await store.deleteShortCourseYear(yid);
      if (deleted) showToast(`🗑 Fjernede Korte kurser ${yid} (kan gendannes fra Papirkurv)`);
    });
  });

  // Preview Modal interaktioner
  if (pendingImportSession) {
    const closePreview = () => {
      pendingImportSession = null;
      rerender();
    };
    container.querySelector('#btn-close-sem-preview')?.addEventListener('click', closePreview);
    container.querySelector('#btn-cancel-sem-preview')?.addEventListener('click', closePreview);
    container.querySelector('#preview-sem-import-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'preview-sem-import-modal') closePreview();
    });

    container.querySelector('#sel-imp-candidate')?.addEventListener('change', (e) => {
      const idx = Number(e.target.value) || 0;
      const cand = pendingImportSession.candidates[idx];
      pendingImportSession.selectedIdx = idx;
      pendingImportSession.overrideId = cand?.id || '';
      pendingImportSession.overrideTitle = cand?.title || '';
      pendingImportSession.confirmOverwrite = false;
      rerender();
    });

    container.querySelector('#imp-override-id')?.addEventListener('input', (e) => {
      pendingImportSession.overrideId = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      pendingImportSession.confirmOverwrite = false;
      rerender();
      const inp = container.querySelector('#imp-override-id');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    container.querySelector('#imp-override-title')?.addEventListener('change', (e) => {
      pendingImportSession.overrideTitle = e.target.value.trim();
      rerender();
    });

    container.querySelector('#chk-imp-allow-overwrite')?.addEventListener('change', (e) => {
      pendingImportSession.confirmOverwrite = e.target.checked;
      rerender();
    });

    container.querySelector('#chk-imp-create-unknown')?.addEventListener('change', (e) => {
      const chk = /** @type {HTMLInputElement} */ (e.target);
      pendingImportSession.createUnknownTeachers = chk.checked;
      rerender();
    });

    container.querySelector('#chk-imp-switch-after')?.addEventListener('change', (e) => {
      pendingImportSession.switchToImported = e.target.checked;
    });

    container.querySelector('#btn-commit-sem-import')?.addEventListener('click', async () => {
      if (!previewData) return;
      try {
        const sessionCopy = { ...pendingImportSession };
        pendingImportSession = null;
        const res = await store.commitSingleSemesterImport(previewData, {
          switchToImported: sessionCopy.switchToImported,
          allowOverwrite: sessionCopy.confirmOverwrite
        });
        showToast(`✓ Importerede indholdsplanen "${res.semId}" uden at røre øvrige data!`);
      } catch (err) {
        showToast('⚠️ ' + (err.message || 'Fejl under import'));
      }
    });
  }

  // === SNAPSHOTS (LANGE & KORTE KURSER), KLONING & TOTAL-BACKUP ===
  container.querySelector('#snap-target-select')?.addEventListener('change', (e) => {
    const sel = /** @type {HTMLSelectElement} */ (e.target);
    selectedSnapshotPlanKey = sel.value;
    rerender();
  });

  container.querySelector('#snap-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = /** @type {HTMLFormElement} */ (e.target);
    const fd = new FormData(formEl);
    const targetKey = fdStr(fd, 'snapTarget') || selectedSnapshotPlanKey || `long::${sem.id}`;
    const [pKind, pId] = targetKey.split('::');
    const verLbl = fdStr(fd, 'version').trim();
    const noteTxt = fdStr(fd, 'note').trim();

    if (pKind === 'short' && pId) {
      const yrDoc = await store.ensureShortCourseYearLoaded(pId);
      const ov = summarizeShortCourseYearOverview(
        yrDoc,
        store.state.teachers,
        store.state.semesters,
        store.getAnnualPlansMap()[pId] || null
      );
      await store.createApprovedShortCourseSnapshot(pId, verLbl, noteTxt, {
        readyCount: ov.readyCount,
        totalCourses: ov.totalCourses,
        fastTeacherPct: ov.teacherBreakdown?.fastTeacherPct ?? 100,
        hourlyTeacherPct: ov.teacherBreakdown?.hourlyTeacherPct ?? 0
      });
      showToast(`🔒 Låste godkendt snapshot for Korte kurser ${pId}!`);
    } else {
      const targetSemId = pId || sem.id;
      if (targetSemId !== store.currentSemesterId) {
        await store.setCurrentSemester(targetSemId);
      }
      const targetSem = store.getSemester();
      const targetComp = calculateCompliance(targetSem, store.state.teachers);
      await store.createApprovedSnapshot(verLbl, noteTxt, targetComp);
      showToast(`🔒 Låste godkendt snapshot for ${targetSem.id}!`);
    }
  });

  container.querySelectorAll('.btn-download-snap').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const snapId = btn.dataset.snapid || '';
      const pKind = btn.dataset.pkind || 'long';
      const pId = btn.dataset.pid || sem.id;
      const rec =
        pKind === 'short'
          ? await store.getApprovedShortCourseSnapshotBlob(pId, snapId)
          : await store.getApprovedSnapshotBlob(pId, snapId);
      if (!rec) {
        showToast('Kunne ikke finde frosne snapshot-data for denne version.');
        return;
      }
      const blob = new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `snapshot-${pId.replace(/\//g, '-')}-${snapId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('⬇ Låst snapshot downloadet');
    });
  });

  container.querySelector('#clone-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const newId = fdStr(fd, 'newId').trim().toUpperCase();
    if (store.state.semesters[newId]) {
      showToast(`Semesteret ${newId} findes allerede.`);
      return;
    }
    const cloned = cloneSemesterData(
      sem,
      newId,
      fdStr(fd, 'newTitle').trim(),
      fdStr(fd, 'startDate'),
      fdStr(fd, 'endDate')
    );
    await store.addClonedSemester(cloned);
    showToast(`Oprettede ${newId} som klon af ${sem.id}!`);
  });

  container.querySelector('#btn-export-json')?.addEventListener('click', async () => {
    showToast('⏳ Samler alle semestre til total-backup...');
    const jsonStr = await store.exportBackupJson();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vih-total-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('✓ Komplet total-backup downloadet');
  });

  container.querySelector('#inp-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !confirm(
        'Advarsel: En total-backup erstatter ALLE nuværende semestre og kalenderdata med indholdet af backupfilen.\n\n(Brug "📥 Importér enkelt indholdsplan" øverst på siden, hvis du kun vil tilføje en gammel indholdsplan).\n\nVil du fortsætte med fuld gendannelse?'
      )
    ) {
      e.target.value = '';
      return;
    }
    try {
      await store.importBackupJson(await file.text());
      showToast('✓ Total JSON-backup indlæst og gendannet!');
    } catch (err) {
      showToast('Kunne ikke indlæse backup-filen: ' + (err.message || 'ugyldig JSON'));
    }
  });

  container.querySelector('#btn-sync-catalog')?.addEventListener('click', async () => {
    await store.syncCatalogFromSeedPreservingSchedule();
    showToast('✓ Flettede katalogdata ind — dit grundskema er bevaret!');
  });

  container.querySelector('#btn-reset-demo')?.addEventListener('click', async () => {
    if (confirm('Nulstil alle lokale test-ændringer og indlæs F2027-startdata på ny?')) {
      await store.resetDemoData();
      showToast('Startdata nulstillet');
    }
  });
}
