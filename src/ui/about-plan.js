import {
  buildSchoolDocsSavePatch,
  getNormalizedSchoolDocs,
  hasMeaningfulDocHtml
} from '../domain/school-docs-helpers.js';
import {
  bindRememberedDetails,
  consumePendingDocSectionFocus,
  getLawOrDocOpenPref,
  setLawOrDocOpenPref
} from './doc-focus-bridge.js';
import { bindDocWebsiteLinkBars, renderDocWebsiteLinkBarHtml } from './doc-website-link-bar.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { escapeHtml, fdStr } from './utils.js';

const CHEVRON_SVG =
  '<span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>';

/**
 * @param {boolean} filled
 */
function renderDocStatusBadgeHtml(filled) {
  return filled
    ? '<span class="badge badge-ok">✓ Beskrevet</span>'
    : '<span class="badge badge-warn">⚠ Mangler tekst</span>';
}

/**
 * @param {{
 *   sectionId: string,
 *   prefKey: string,
 *   userId: string,
 *   defaultOpen: boolean,
 *   title: string,
 *   subtitle?: string,
 *   statusHtml?: string,
 *   extraSummaryRightHtml?: string,
 *   rteId: string,
 *   htmlValue: string,
 *   placeholder: string,
 *   isAdmin: boolean,
 *   extraCardClass?: string,
 *   footerHtml?: string
 * }} opts
 */
function renderCollapsibleDocCardHtml({
  sectionId,
  prefKey,
  userId,
  defaultOpen,
  title,
  subtitle = '',
  statusHtml = '',
  extraSummaryRightHtml = '',
  rteId,
  htmlValue,
  placeholder,
  isAdmin,
  extraCardClass = '',
  footerHtml = ''
}) {
  const isOpen = getLawOrDocOpenPref(userId, prefKey, defaultOpen);
  return `
    <details class="card collapsible-card about-doc-card ${extraCardClass}" id="${escapeHtml(sectionId)}" data-doc-pref="${escapeHtml(prefKey)}" ${isOpen ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">${title}</span>
          ${statusHtml}
          ${subtitle ? `<span class="small muted">${escapeHtml(subtitle)}</span>` : ''}
        </div>
        <div class="summary-right-tools">
          ${extraSummaryRightHtml}
          ${CHEVRON_SVG}
        </div>
      </summary>
      <div class="collapsible-body">
        ${
          isAdmin
            ? createRichEditorHtml(rteId, '', '', htmlValue, placeholder)
            : `<div class="print-rich">${
                hasMeaningfulDocHtml(htmlValue, 1)
                  ? sanitizeHtmlBasic(htmlValue)
                  : '<p class="muted small"><em>Endnu ikke udfyldt.</em></p>'
              }</div>`
        }
        ${footerHtml}
      </div>
    </details>
  `;
}

export function renderAboutPlan(container, store) {
  const sem = store.getSemester();
  const rawDocs = sem.schoolDocs || {};
  const normDocs = getNormalizedSchoolDocs(rawDocs, sem.valuesSummary || '');
  const isAdmin = store.isAdmin();
  const userId = store.currentUser?.id || '';
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);

  const langCounts = { da: 0, daEn: 0, en: 0 };
  for (const o of activeOfferings) {
    const l = (o.language || '').toLowerCase();
    if (l.includes('dansk') && l.includes('engelsk')) langCounts.daEn++;
    else if (l.includes('engelsk')) langCounts.en++;
    else langCounts.da++;
  }

  const metaPrefKey = `about::${sem.id}::meta`;
  const metaOk = Boolean(sem.startDate && sem.endDate && sem.approver);
  const metaOpen = getLawOrDocOpenPref(userId, metaPrefKey, true);

  const docSectionKeys = [
    `about::${sem.id}::meta`,
    `about::${sem.id}::planPurpose`,
    `about::${sem.id}::schoolValues`,
    `about::${sem.id}::mainAim`,
    `about::${sem.id}::community`,
    `about::${sem.id}::freeTime`,
    `about::${sem.id}::language`,
    ...(isAdmin ? [`about::${sem.id}::notes`] : [])
  ];

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>❓ Om indholdsplanen — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">
          ${
            isAdmin
              ? 'Kursets lovpligtige rammebeskrivelser opdelt i selvstændige afsnit (auto-gemmes løbende og medtages i Sektion 2 i Samlet PDF).'
              : 'Overblik over kursusperiode, indholdsplanens formål, værdigrundlag, hovedsigte, pædagogisk samvær og undervisningssprog.'
          }
        </p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm btn-outline" id="btn-about-fold-all">▤ Fold alle</button>
        <button type="button" class="btn btn-sm btn-outline" id="btn-about-open-all">▦ Åbn alle</button>
        <button type="button" class="btn btn-sm btn-outline" id="btn-about-goto-compliance">⚖️ Se Lovkrav &amp; Tjekliste →</button>
      </div>
    </div>

    <div class="course-page">
      <!-- 1. KURSUSPERIODE & GODKENDELSE -->
      <details class="card collapsible-card about-doc-card" id="about-sec-meta" data-doc-pref="${escapeHtml(metaPrefKey)}" ${metaOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">📅 Kursusperiode &amp; Godkendelse</span>
            <span class="badge ${metaOk ? 'badge-ok' : 'badge-warn'}">${metaOk ? '✓ Udfyldt' : '⚠ Tjek dato/godkender'}</span>
            <span class="small muted">${escapeHtml(sem.startDate || '—')} til ${escapeHtml(sem.endDate || '—')}${sem.approver ? ` · ${escapeHtml(sem.approver)}` : ''}</span>
          </div>
          <div class="summary-right-tools">
            ${CHEVRON_SVG}
          </div>
        </summary>
        <div class="collapsible-body">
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
        </div>
      </details>

      <!-- 2. INDHOLDSPLANENS FORMÅL & KURSETS PROFIL -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-plan-purpose',
        prefKey: `about::${sem.id}::planPurpose`,
        userId,
        defaultOpen: true,
        title: '🎯 Indholdsplanens formål &amp; kursets profil',
        subtitle:
          'Kort indledning om dette kursus og indholdsplanens funktion i hverdagen og over for tilsyn',
        statusHtml: renderDocStatusBadgeHtml(hasMeaningfulDocHtml(normDocs.planPurpose, 15)),
        rteId: 'rte-doc-plan-purpose',
        htmlValue: normDocs.planPurpose,
        placeholder:
          'Beskriv kort indholdsplanens formål for dette semester/kursus (fx samspillet mellem idræt, almen dannelse og kostskoleliv på kurset)...',
        isAdmin
      })}

      <!-- 3. SKOLENS FORMÅL & VÆRDIGRUNDLAG -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-values',
        prefKey: `about::${sem.id}::schoolValues`,
        userId,
        defaultOpen: true,
        title: '🏛️ Skolens formål &amp; værdigrundlag',
        subtitle: 'Lovkrav: Vejle Idrætshøjskoles værdigrundlag og menneskesyn',
        statusHtml: renderDocStatusBadgeHtml(hasMeaningfulDocHtml(normDocs.schoolValues)),
        rteId: 'rte-doc-values',
        htmlValue: normDocs.schoolValues,
        placeholder: 'Beskriv skolens formål og værdigrundlag...',
        isAdmin,
        footerHtml: renderDocWebsiteLinkBarHtml({
          urlKey: 'schoolValuesWebsiteUrl',
          checkedAtKey: 'schoolValuesWebsiteCheckedAt',
          checkedByKey: 'schoolValuesWebsiteCheckedBy',
          label: 'Link til Værdigrundlag på vih.dk',
          url: rawDocs.schoolValuesWebsiteUrl,
          checkedAt: rawDocs.schoolValuesWebsiteCheckedAt,
          checkedBy: rawDocs.schoolValuesWebsiteCheckedBy,
          editable: isAdmin
        })
      })}

      <!-- 4. HOVEDSIGTE (LIVSOPLYSNING, FOLKELIG OPLYSNING & DEMOKRATISK DANNELSE) -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-main-aim',
        prefKey: `about::${sem.id}::mainAim`,
        userId,
        defaultOpen: Boolean(
          hasMeaningfulDocHtml(normDocs.mainAim, 10) || !hasMeaningfulDocHtml(normDocs.schoolValues)
        ),
        title: '🌟 Hovedsigte: Livsoplysning, folkelig oplysning &amp; demokratisk dannelse',
        subtitle: 'Lovkrav (§ 1): Hvordan undervisning (UBAK) og samvær opfylder højskolelovens hovedsigte',
        statusHtml: renderDocStatusBadgeHtml(
          hasMeaningfulDocHtml(normDocs.mainAim) || hasMeaningfulDocHtml(normDocs.schoolValues)
        ),
        rteId: 'rte-doc-main-aim',
        htmlValue: normDocs.mainAim,
        placeholder:
          'Redegør for hvordan kurset gennem undervisning (UBAK) og samvær arbejder med livsoplysning, folkelig oplysning og demokratisk dannelse...',
        isAdmin
      })}

      <!-- 5. PÆDAGOGISK TILRETTELAGT SAMVÆR -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-community',
        prefKey: `about::${sem.id}::community`,
        userId,
        defaultOpen: true,
        title: '🤝 Pædagogisk tilrettelagt samvær',
        subtitle:
          'Lovkrav: Fællesmøder, teammøder, morgensamlinger, højskoleaftener, weekend- og fællesarrangementer',
        statusHtml: renderDocStatusBadgeHtml(hasMeaningfulDocHtml(normDocs.pedagogicalCommunity)),
        extraSummaryRightHtml:
          '<button type="button" class="btn btn-sm btn-outline" id="btn-about-goto-team" title="Åbn Team-årshjul og rammen for teamsamtaler">🤝 Team-årshjul →</button>',
        rteId: 'rte-doc-community',
        htmlValue: normDocs.pedagogicalCommunity,
        placeholder:
          'Beskriv indhold, form og placering af det pædagogisk tilrettelagte samvær (fx fællesmøder, teammøder, højskoleaftener, morgensamlinger og fællesarrangementer)...',
        isAdmin
      })}

      <!-- 6. KOSTSKOLELIV & ELEVERNES FRIE TID -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-freetime',
        prefKey: `about::${sem.id}::freeTime`,
        userId,
        defaultOpen: hasMeaningfulDocHtml(normDocs.freeTimeAndBoarding, 10),
        title: '🏡 Kostskoleliv, praktiske opgaver &amp; elevernes frie tid',
        subtitle: 'Hverdagsrammer på skolen, måltider, rengøring, frivillige aktiviteter og fri tid',
        statusHtml: hasMeaningfulDocHtml(normDocs.freeTimeAndBoarding, 10)
          ? '<span class="badge badge-neutral">✓ Udfyldt</span>'
          : '<span class="badge badge-neutral">Valgfrit supplement</span>',
        rteId: 'rte-doc-freetime',
        htmlValue: normDocs.freeTimeAndBoarding,
        placeholder:
          'Beskriv evt. kostskolelivet, praktiske fællesopgaver, åbne faciliteter og elevernes frie tid...',
        isAdmin
      })}

      <!-- 7. UNDERVISNINGSSPROG -->
      ${renderCollapsibleDocCardHtml({
        sectionId: 'about-sec-language',
        prefKey: `about::${sem.id}::language`,
        userId,
        defaultOpen: true,
        title: '🌐 Undervisningssprog',
        subtitle: 'Lovkrav: Pædagogisk begrundelse hvis der undervises på andre sprog end dansk',
        statusHtml: renderDocStatusBadgeHtml(hasMeaningfulDocHtml(normDocs.teachingLanguage, 15)),
        extraSummaryRightHtml: `
          <span class="chip" style="margin:0;font-size:.73rem;">🇩🇰 Dansk: <strong>${langCounts.da}</strong></span>
          <span class="chip" style="margin:0;font-size:.73rem;">🇩🇰/🇬🇧 Da/En: <strong>${langCounts.daEn}</strong></span>
          <span class="chip" style="margin:0;font-size:.73rem;">🇬🇧 Engelsk: <strong>${langCounts.en}</strong></span>
        `,
        rteId: 'rte-doc-language',
        htmlValue: normDocs.teachingLanguage,
        placeholder:
          'Redegør for undervisningssproget på kurset (herunder pædagogisk begrundelse for eventuelle engelsksprogede fag)...',
        isAdmin
      })}

      <!-- 8. INTERNE OPSTARTS- & LEDELSESNOTATER (KUN ADMIN) -->
      ${
        isAdmin
          ? renderCollapsibleDocCardHtml({
              sectionId: 'about-sec-notes',
              prefKey: `about::${sem.id}::notes`,
              userId,
              defaultOpen: Boolean(hasMeaningfulDocHtml(normDocs.internalNotes, 5)),
              title: '🔒 Interne opstarts- &amp; ledelsesnotater',
              subtitle: 'Idéer, kommende semestre og interne bemærkninger',
              statusHtml: '<span class="badge badge-neutral">Kun Redaktør/Admin · udelades fra PDF</span>',
              rteId: 'about-internal-notes',
              htmlValue: normDocs.internalNotes,
              placeholder: 'Interne noter til planlægningsgruppen (kommer ikke med i officiel PDF)...',
              isAdmin: true,
              extraCardClass: 'internal-notes-card'
            })
          : ''
      }
    </div>
  `;

  bindRememberedDetails(container, userId);

  const setAllCardsOpen = (openState) => {
    container.querySelectorAll('details.about-doc-card').forEach((el) => {
      if (el instanceof HTMLDetailsElement) el.open = openState;
    });
    for (const pk of docSectionKeys) {
      setLawOrDocOpenPref(userId, pk, openState);
    }
  };

  container.querySelector('#btn-about-fold-all')?.addEventListener('click', () => setAllCardsOpen(false));
  container.querySelector('#btn-about-open-all')?.addEventListener('click', () => setAllCardsOpen(true));
  container.querySelector('#btn-about-goto-compliance')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'compliance' } }));
  });
  container.querySelector('#btn-about-goto-team')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'team' } }));
  });

  consumePendingDocSectionFocus(container, userId);

  if (!isAdmin) return;

  bindDocWebsiteLinkBars(container, store, () => renderAboutPlan(container, store));

  const metaForm = /** @type {HTMLFormElement | null} */ (container.querySelector('#about-meta-form'));
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let t;
  const saveMeta = () => {
    if (!metaForm) return;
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

  bindRichEditors(container, (rteId, htmlVal) => {
    /** @type {Record<string, string>} */
    const keyMap = {
      'rte-doc-plan-purpose': 'planPurpose',
      'rte-doc-values': 'schoolValues',
      'rte-doc-main-aim': 'mainAim',
      'rte-doc-community': 'pedagogicalCommunity',
      'rte-doc-freetime': 'freeTimeAndBoarding',
      'rte-doc-language': 'teachingLanguage',
      'about-internal-notes': 'internalNotes'
    };
    const docKey = keyMap[rteId];
    if (!docKey) return;
    const latestSem = store.getSemester() || sem;
    const savePatch = buildSchoolDocsSavePatch(
      latestSem.schoolDocs,
      { [docKey]: htmlVal },
      latestSem.valuesSummary || ''
    );
    store.saveSchoolDocs(savePatch);
  });
}
