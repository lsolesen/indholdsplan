/**
 * Modal til oprettelse af nyt fag med valgfri skabelon fra tidligere semestre eller legacy fag-JSON.
 */
import {
  buildNewOfferingPayloadFromTemplate,
  parseLegacyCourseTemplateJson
} from '../domain/course-template-import.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { escapeHtml, showToast } from './utils.js';

const COURSE_JSON_AI_PROMPT = `Konvertér det vedhæftede/indsatte materiale til gyldig JSON til import i VIH Indholdsplan.
Returnér KUN selve JSON-blokken (uden forklaring før eller efter). Hvis der er flere fag i materialet, returnér et JSON-array [ { ... }, { ... } ].

Brug præcis denne struktur (udelad eller lad felter være tomme, hvis de ikke findes i kilden):
{
  "semester": "Fx E2024 eller F2025",
  "title": "Fagets titel",
  "language": "Dansk" | "Engelsk" | "Dansk / Engelsk",
  "plannedHours": 22,
  "ubakPct": 50,
  "purpose": "<p>Fagets formål (må gerne bruge <p>, <strong>, <em>, <ul><li>)</p>",
  "description": "<p>Kort fagbeskrivelse i HTML</p>",
  "ubakExamples": "<p>UBAK-overvejelser / eksempler i HTML</p>",
  "cafe": {
    "titleEn": "Valgfri engelsk titel",
    "pitchDa": "<p>Kort uformel elev-pitch på dansk</p>",
    "pitchEn": "<p>Short student pitch in English (kun hvis faget også er på engelsk)</p>"
  },
  "lessons": [
    {
      "date": "YYYY-MM-DD (valgfri)",
      "title": "Undervisningsgangens overskrift",
      "content": "Kort indholdsbeskrivelse",
      "ubakPct": 50,
      "songs": "Valgfri sang(e), fx #142"
    }
  ]
}`;

const GROUP_OPTIONS = [
  { key: 'idraet_b1', label: '⛳ Idræt 1 (Blok 1)' },
  { key: 'idraet_b2', label: '⛳ Idræt 2 (Blok 2)' },
  { key: 'kompetence', label: '🎓 Kompetencefag' },
  { key: 'inspiration', label: '💡 Inspirationsfag' },
  { key: 'dgl', label: '🧭 DGL / Vejledning' },
  { key: 'faelles', label: '🏛️ Fællesfag' }
];

/**
 * Samler alle fag fra alle indlæste semestre (ekskl. nuværende eller inkl. nuværende, så man også kan kopiere et fag til ny periode).
 * @param {any} store
 */
function collectAllLoadedSemesterCourses(store) {
  const sems = store.getAllSemesters().filter((s) => s && !s._isStub);
  sems.sort((a, b) => String(b.startDate || b.id).localeCompare(String(a.startDate || a.id)));
  /** @type {Array<any>} */
  const out = [];
  for (const s of sems) {
    for (const o of s.offerings || []) {
      if (!o || o.archived) continue;
      const lessons = (o.lessons || [])
        .filter(
          (l) =>
            !l.archived && !l.benched && !l.cancelled && ((l.title || '').trim() || (l.content || '').trim())
        )
        .map((l, idx) => ({
          id: l.id || `${s.id}-prev-${idx + 1}`,
          label: l.date ? `${s.id} · ${l.date}` : `${s.id} · Gang ${idx + 1}`,
          title: l.title || '',
          content: l.content || '',
          ubakPct: l.ubakPct ?? o.ubakPct,
          songs: l.songs || ''
        }));
      out.push({
        key: `${s.id}::${o.id}`,
        semId: s.id,
        semTitle: s.title || s.id,
        sourceLabel: `${s.id} (${o.periodId || ''})`,
        title: o.title || '',
        group: o.group || '',
        language: o.language || 'Dansk',
        websiteUrl: o.websiteUrl || '',
        plannedHours: o.plannedHours,
        ubakPct: o.ubakPct,
        purpose: o.purpose || '',
        description: o.description || '',
        ubakExamples: o.ubakExamples || '',
        cafe: o.cafe || null,
        previousLessons: lessons
      });
    }
  }
  return out;
}

/**
 * Åbner modalen "+ Opret nyt fag".
 * @param {any} store
 * @param {{ defaultGroup?: string, defaultPeriodId?: string }} [opts]
 */
export function openCreateCourseModal(store, { defaultGroup = 'inspiration', defaultPeriodId = 'P1' } = {}) {
  const sem = store.getSemester();
  if (!sem) return;

  const periods = (sem.periods || []).filter((p) => p && p.id);
  const initPeriod = periods.some((p) => p.id === defaultPeriodId)
    ? defaultPeriodId
    : periods[0]?.id || 'HELE';

  const st = {
    title: '',
    group: GROUP_OPTIONS.some((g) => g.key === defaultGroup) ? defaultGroup : 'inspiration',
    periodId: initPeriod,
    language: 'Dansk',
    /** @type {'none' | 'semester' | 'json'} */
    sourceTab: 'semester',
    searchQuery: '',
    jsonText: '',
    jsonError: '',
    /** @type {Array<any>} */
    jsonCandidates: [],
    /** @type {any} */
    selectedTemplate: null,
    includeProse: true,
    includeUbak: true,
    includeCafe: true,
    includeLessons: true
  };

  let modal = document.getElementById('create-course-modal-overlay');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'create-course-modal-overlay';
    modal.className = 'modal';
    document.body.appendChild(modal);
  }
  modal.classList.remove('hidden');

  const close = () => modal?.remove();

  const render = () => {
    if (!modal) return;
    const allCourses = collectAllLoadedSemesterCourses(store);
    const stubSems = store.getAllSemesters().filter((s) => s && s._isStub);
    const q = st.searchQuery.trim().toLowerCase();
    const filteredCourses = q
      ? allCourses
          .filter(
            (c) =>
              c.title.toLowerCase().includes(q) ||
              c.semId.toLowerCase().includes(q) ||
              (FAGGRUPPER[c.group]?.label || c.group).toLowerCase().includes(q)
          )
          .slice(0, 18)
      : allCourses.slice(0, 12);

    const tpl = st.selectedTemplate;

    modal.innerHTML = `
      <div class="modal-card" style="max-width:740px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">+ Opret nyt fag i ${escapeHtml(sem.title)}</h2>
            <p class="small muted" style="margin:.15rem 0 0;">Opret fra bunden — eller hent beskrivelser &amp; idébank fra et tidligere fag eller JSON.</p>
          </div>
          <button type="button" class="modal-close-corner" id="ccm-close" title="Luk">✕</button>
        </div>

        <div class="form-grid" style="margin-bottom:.9rem;">
          <label style="grid-column:1 / -1;">Fagets titel *
            <input type="text" id="ccm-title" value="${escapeHtml(st.title)}" placeholder="Fx Friluftsliv, Design, Fodbold..." autocomplete="off" />
          </label>
          <label>Faggruppe
            <select id="ccm-group">
              ${GROUP_OPTIONS.map((g) => `<option value="${g.key}" ${st.group === g.key ? 'selected' : ''}>${g.label}</option>`).join('')}
            </select>
          </label>
          <label>Periode
            <select id="ccm-period">
              ${periods.map((p) => `<option value="${escapeHtml(p.id)}" ${st.periodId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})</option>`).join('')}
            </select>
          </label>
          <label>Undervisningssprog
            <select id="ccm-lang">
              ${['Dansk', 'Engelsk', 'Dansk / Engelsk'].map((l) => `<option value="${l}" ${st.language === l ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </label>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:.85rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.65rem;">
            <strong class="small">Udgangspunkt / skabelon (valgfrit)</strong>
            <div style="display:flex;gap:.35rem;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm ${st.sourceTab === 'semester' ? 'btn-primary' : 'btn-outline'} ccm-tab" data-tab="semester">📚 Tidligere semestre</button>
              <button type="button" class="btn btn-sm ${st.sourceTab === 'json' ? 'btn-primary' : 'btn-outline'} ccm-tab" data-tab="json">📋 Indsæt JSON</button>
            </div>
          </div>

          ${
            st.sourceTab === 'semester'
              ? `
            <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:.55rem;">
              <input type="search" id="ccm-search" value="${escapeHtml(st.searchQuery)}" placeholder="Søg på titel, semester (fx F2026) eller faggruppe..." style="flex:1;min-width:220px;" />
              ${
                stubSems.length > 0
                  ? `<button type="button" class="btn btn-sm btn-outline" id="ccm-load-stubs">☁️ Indlæs ${stubSems.length} ældre semestre</button>`
                  : ''
              }
            </div>
            <div style="max-height:190px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;background:var(--color-surface-50);">
              ${
                filteredCourses.length === 0
                  ? '<div class="small muted" style="padding:.85rem;text-align:center;">Ingen matchende fag fundet.</div>'
                  : filteredCourses
                      .map((c) => {
                        const isSel = tpl && tpl.key === c.key;
                        const grpLbl = FAGGRUPPER[c.group]?.label || c.group;
                        return `
                          <button type="button" class="ccm-pick-row ${isSel ? 'is-selected' : ''}" data-key="${escapeHtml(c.key)}" style="width:100%;text-align:left;border:none;border-bottom:1px solid var(--color-border-subtle);background:${isSel ? '#eff6ff' : 'transparent'};padding:.48rem .7rem;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:.5rem;">
                            <span>
                              <strong>${escapeHtml(c.title)}</strong>
                              <span class="small muted"> · ${escapeHtml(grpLbl)} · ${escapeHtml(c.sourceLabel)}</span>
                            </span>
                            <span class="small muted" style="white-space:nowrap;">${c.previousLessons.length} lektioner ${isSel ? '✓' : ''}</span>
                          </button>
                        `;
                      })
                      .join('')
              }
            </div>
          `
              : `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.4rem;flex-wrap:wrap;">
              <span class="small muted">Indsæt JSON-blokken (ét fag eller liste af fag) — eller vælg en <code>.json</code>-fil:</span>
              <div style="display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;">
                <button type="button" class="btn btn-sm btn-outline" id="ccm-copy-ai-prompt" title="Kopiér færdig prompt + JSON-skabelon til brug i en ny AI-chat">📋 Kopiér AI-prompt</button>
                <label class="btn btn-sm btn-outline" style="margin:0;cursor:pointer;">
                📂 Vælg .json-fil
                <input type="file" id="ccm-json-file" accept=".json,application/json" style="display:none;" />
              </label>
              </div>
            </div>
            <textarea id="ccm-json-input" class="full-w" rows="5" placeholder='{"title":"Kajak","language":"Dansk","ubakPct":25,"purpose":"<p>...</p>","lessons":[{"title":"Sikkerhed","content":"..."}]}'>${escapeHtml(st.jsonText)}</textarea>
            ${st.jsonError ? `<div class="small" style="color:#b91c1c;margin-top:.3rem;">⚠ ${escapeHtml(st.jsonError)}</div>` : ''}
            ${
              st.jsonCandidates.length > 1
                ? `
              <div style="margin-top:.5rem;max-height:130px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;">
                ${st.jsonCandidates
                  .map((c, idx) => {
                    const isSel = tpl === c;
                    return `
                      <button type="button" class="ccm-pick-json" data-jidx="${idx}" style="width:100%;text-align:left;border:none;border-bottom:1px solid var(--color-border-subtle);background:${isSel ? '#eff6ff' : 'transparent'};padding:.4rem .65rem;cursor:pointer;display:flex;justify-content:space-between;">
                        <strong>${escapeHtml(c.title)}</strong>
                        <span class="small muted">${c.previousLessons.length} lektioner ${isSel ? '✓' : ''}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            `
                : ''
            }
          `
          }

          ${
            tpl
              ? `
            <div class="card" style="margin-top:.75rem;padding:.75rem .9rem;background:#f8fafc;border-color:#bfdbfe;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.45rem;">
                <strong class="small" style="color:#1e40af;">✓ Valgt skabelon: ${escapeHtml(tpl.title)} (${escapeHtml(tpl.sourceLabel || 'JSON')})</strong>
                <button type="button" class="btn-link-inline small" id="ccm-clear-tpl">Ryd valg</button>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.35rem .85rem;">
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" id="ccm-inc-prose" ${st.includeProse ? 'checked' : ''} />
                  <span>Formål &amp; kort beskrivelse</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" id="ccm-inc-ubak" ${st.includeUbak ? 'checked' : ''} />
                  <span>UBAK-% (${tpl.ubakPct ?? '—'}%) &amp; overvejelser</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" id="ccm-inc-cafe" ${st.includeCafe ? 'checked' : ''} />
                  <span>Fagcafe-pitch &amp; billeder</span>
                </label>
                <label class="checkbox-line small" style="margin:0;">
                  <input type="checkbox" id="ccm-inc-lessons" ${st.includeLessons ? 'checked' : ''} />
                  <span>Læg ${tpl.previousLessons.length} lektioner i 📖 Sidste års plan</span>
                </label>
              </div>
            </div>
          `
              : ''
          }
        </div>

        <div style="display:flex;justify-content:flex-end;gap:.5rem;margin-top:1rem;padding-top:.75rem;border-top:1px solid var(--border);">
          <button type="button" class="btn btn-outline" id="ccm-cancel">Annuller</button>
          <button type="button" class="btn btn-primary" id="ccm-submit">✓ Opret fag</button>
        </div>
      </div>
    `;

    modal.querySelector('#ccm-close')?.addEventListener('click', close);
    modal.querySelector('#ccm-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    modal.querySelector('#ccm-title')?.addEventListener('input', (e) => {
      st.title = /** @type {HTMLInputElement} */ (e.target).value;
    });
    modal.querySelector('#ccm-group')?.addEventListener('change', (e) => {
      st.group = /** @type {HTMLSelectElement} */ (e.target).value;
    });
    modal.querySelector('#ccm-period')?.addEventListener('change', (e) => {
      st.periodId = /** @type {HTMLSelectElement} */ (e.target).value;
    });
    modal.querySelector('#ccm-lang')?.addEventListener('change', (e) => {
      st.language = /** @type {HTMLSelectElement} */ (e.target).value;
    });

    modal.querySelectorAll('.ccm-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.sourceTab = /** @type {'semester' | 'json'} */ (
          /** @type {HTMLElement} */ (btn).dataset.tab || 'semester'
        );
        render();
      });
    });

    modal.querySelector('#ccm-search')?.addEventListener('input', (e) => {
      st.searchQuery = /** @type {HTMLInputElement} */ (e.target).value;
      render();
      const inp = /** @type {HTMLInputElement | null} */ (modal?.querySelector('#ccm-search'));
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    modal.querySelector('#ccm-load-stubs')?.addEventListener('click', async () => {
      for (const s of stubSems) {
        await store.ensureSemesterLoaded(s.id);
      }
      showToast(`✓ Indlæste ${stubSems.length} ældre semestre`);
      render();
    });

    const applyTemplateSelection = (picked) => {
      st.selectedTemplate = picked;
      if (!st.title.trim() && picked?.title) st.title = picked.title;
      if (picked?.language && ['Dansk', 'Engelsk', 'Dansk / Engelsk'].includes(picked.language)) {
        st.language = picked.language;
      }
      render();
    };

    modal.querySelectorAll('.ccm-pick-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = /** @type {HTMLElement} */ (btn).dataset.key || '';
        const found = allCourses.find((c) => c.key === k);
        if (found) applyTemplateSelection(found);
      });
    });

    const handleJsonText = (raw) => {
      st.jsonText = raw;
      const res = parseLegacyCourseTemplateJson(raw);
      st.jsonError = res.error;
      st.jsonCandidates = res.items;
      if (res.items.length === 1) {
        applyTemplateSelection(res.items[0]);
      } else {
        if (res.items.length === 0) st.selectedTemplate = null;
        render();
      }
    };

    modal.querySelector('#ccm-copy-ai-prompt')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(COURSE_JSON_AI_PROMPT);
        showToast(
          '📋 AI-prompt & JSON-skabelon kopieret — sæt den ind i en ny chat sammen med din gamle plan'
        );
      } catch {
        showToast('Kunne ikke kopiere automatisk — prøv igen i et aktivt vindue');
      }
    });

    modal.querySelector('#ccm-json-input')?.addEventListener('change', (e) => {
      handleJsonText(/** @type {HTMLTextAreaElement} */ (e.target).value);
    });

    modal.querySelector('#ccm-json-file')?.addEventListener('change', async (e) => {
      const inp = /** @type {HTMLInputElement | null} */ (e.target);
      const file = inp?.files?.[0];
      if (!file) return;
      handleJsonText(await file.text());
    });

    modal.querySelectorAll('.ccm-pick-json').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(/** @type {HTMLElement} */ (btn).dataset.jidx || 0);
        if (st.jsonCandidates[idx]) applyTemplateSelection(st.jsonCandidates[idx]);
      });
    });

    modal.querySelector('#ccm-clear-tpl')?.addEventListener('click', () => {
      st.selectedTemplate = null;
      render();
    });

    modal.querySelector('#ccm-inc-prose')?.addEventListener('change', (e) => {
      st.includeProse = /** @type {HTMLInputElement} */ (e.target).checked;
    });
    modal.querySelector('#ccm-inc-ubak')?.addEventListener('change', (e) => {
      st.includeUbak = /** @type {HTMLInputElement} */ (e.target).checked;
    });
    modal.querySelector('#ccm-inc-cafe')?.addEventListener('change', (e) => {
      st.includeCafe = /** @type {HTMLInputElement} */ (e.target).checked;
    });
    modal.querySelector('#ccm-inc-lessons')?.addEventListener('change', (e) => {
      st.includeLessons = /** @type {HTMLInputElement} */ (e.target).checked;
    });

    modal.querySelector('#ccm-submit')?.addEventListener('click', async () => {
      if (!st.title.trim()) {
        showToast('Skriv venligst en titel på faget.');
        /** @type {HTMLInputElement | null} */ (modal?.querySelector('#ccm-title'))?.focus();
        return;
      }
      const payload = buildNewOfferingPayloadFromTemplate({
        title: st.title,
        group: st.group,
        periodId: st.periodId,
        language: st.language,
        teachers: store.currentUser ? [store.currentUser.id] : [],
        template: st.selectedTemplate,
        includeProse: st.includeProse,
        includeUbak: st.includeUbak,
        includeCafe: st.includeCafe,
        includeLessons: st.includeLessons
      });
      const created = await store.createOffering(payload);
      close();
      showToast(`✓ Oprettede faget "${created.title}"`);
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: { view: 'fag', sub: created.id }
        })
      );
    });
  };

  render();
  /** @type {HTMLInputElement | null} */ (modal.querySelector('#ccm-title'))?.focus();
}
