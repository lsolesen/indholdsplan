/**
 * Samlet Fagoversigt med Faggrupperne som filtreringsfaner (`src/ui/course-overview.js`).
 * - Én rolig hovedindgang (`📚 Fag & Lektionsplaner`) hvor faggrupperne (`Alle`, `Idrætsfag`, `Kompetencefag`,
 *   `Inspirationsfag`, `Det Gælder Livet`, `Fællesfag`) ligger som hurtige faneblade øverst på siden.
 * - Memoizerer `analyzeOfferingSchedule` pr. fag og debouncer fritekstsøgning (120 ms), så søgning
 *   på tværs af ~88 fag altid føles øjeblikkelig uden tab af tastefokus.
 */

import { analyzeOfferingSchedule, isLessonEffectivelyCancelled } from '../domain/calendar-engine.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import { getNormalizedSchoolDocs, hasMeaningfulDocHtml } from '../domain/school-docs-helpers.js';
import { buildTeacherLookup, getEffectiveUbakPct, teacherTokensMatchUser } from '../domain/ubak-engine.js';
import { bindRememberedDetails, getLawOrDocOpenPref } from './doc-focus-bridge.js';
import { bindRichEditors, createRichEditorHtml, sanitizeHtmlBasic } from './rich-editor.js';
import { escapeHtml, showToast } from './utils.js';

const FAGGRUPPE_TABS = [
  { key: 'all', label: '📚 Alle fag', groups: null },
  { key: 'idraet', label: '⛳ Idrætsfag', groups: ['idraet_b1', 'idraet_b2'] },
  { key: 'kompetence', label: '🎓 Kompetencefag', groups: ['kompetence'] },
  { key: 'inspiration', label: '💡 Inspirationsfag', groups: ['inspiration'] },
  { key: 'dgl', label: '🌍 Det Gælder Livet', groups: ['dgl'] },
  { key: 'faelles', label: '🧤 Fællesfag', groups: ['faelles'] }
];

const COURSE_VIEW_META = {
  idraet: {
    title: '⛳ Idrætsfag — Idræt 1 & Idræt 2',
    sub: 'Idræt 1 og Idræt 2 fordelt på semesterets perioder.',
    groups: ['idraet_b1', 'idraet_b2'],
    defaultGroup: 'idraet_b1',
    defaultPeriod: 'P1'
  },
  kompetence: {
    title: '🎓 Kompetencefag',
    sub: 'Kompetencefag fordelt på semesterets perioder.',
    groups: ['kompetence'],
    defaultGroup: 'kompetence',
    defaultPeriod: 'K1'
  },
  inspiration: {
    title: '💡 Inspirationsfag',
    sub: 'Inspirationsfag fordelt på semesterets perioder.',
    groups: ['inspiration'],
    defaultGroup: 'inspiration',
    defaultPeriod: 'K1'
  },
  dgl: {
    title: '🌍 Det Gælder Livet (DGL)',
    sub: 'Gennemgående livsoplysende fællesfag hele semesteret.',
    groups: ['dgl'],
    defaultGroup: 'dgl',
    defaultPeriod: 'HELE'
  },
  faelles: {
    title: '🧤 Fællesfag',
    sub: 'Morgensamling, Connected, Fællessang, Fælles Rytme, Højskoleaften, Fællesmøde & Teammøde.',
    groups: ['faelles'],
    defaultGroup: 'faelles',
    defaultPeriod: 'HELE'
  },
  all: {
    title: '📚 Fag & Lektionsplaner',
    sub: 'Samlet overblik over semesterets fag — filtrér på faggruppe, periode eller "Kun mine fag".',
    groups: null,
    defaultGroup: 'idraet_b1',
    defaultPeriod: 'P1'
  }
};

/** @type {Map<string, { sig: string, effUbak: number, activeCount: number, filledCount: number, cancCount: number }>} */
const rowMetricsMemo = new Map();
let searchDebounceTimer = null;

const STAR_ICON_SVG =
  '<svg class="mine-star-ico" viewBox="0 0 24 24" width="15" height="15" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>';

const CHEVRON_SVG =
  '<span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>';

function renderCompactTeacherInitials(emails, teacherLookup) {
  if (!Array.isArray(emails) || emails.length === 0) {
    return '<span class="muted">—</span>';
  }
  const seen = new Set();
  const chips = [];
  for (const raw of emails) {
    const key = String(raw || '').trim();
    if (!key) continue;
    const t = teacherLookup.resolve(key);
    const dedupKey = t ? String(t.id) : key.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    if (t) {
      const init = t.initials || t.name.slice(0, 2).toUpperCase();
      chips.push(
        `<span class="chip course-init-chip" title="${escapeHtml(t.name)} (${escapeHtml(init)})">${escapeHtml(init)}</span>`
      );
    } else {
      const shortTok = key.includes('@') ? key.split('@')[0].slice(0, 4).toUpperCase() : key;
      chips.push(
        `<span class="chip course-init-chip" title="${escapeHtml(key)}">${escapeHtml(shortTok)}</span>`
      );
    }
  }
  return chips.join(' ');
}

function renderNonDefaultLanguageBadge(langRaw) {
  const clean = String(langRaw || '').trim();
  if (!clean) return ' <span class="badge badge-warn">Sprog mangler</span>';
  const low = clean.toLowerCase();
  if (low === 'da' || low === 'dansk' || low === 'danish') return '';
  return ` <span class="chip" style="margin:0;font-size:.7rem;padding:1px 6px;">${escapeHtml(clean)}</span>`;
}

function getMemoizedCourseRowMetrics(sem, offering, pObj, isLessonSlotEmpty) {
  const sig = `${sem.id}::${sem.metaUpdatedAt || ''}::${sem.baseScheduleUpdatedAt || ''}::${offering.updatedAt || ''}::${offering.lessonsUpdatedAt || ''}::${(offering.lessons || []).length}`;
  const cached = rowMetricsMemo.get(offering.id);
  if (cached && cached.sig === sig) return cached;

  const rawSlots = (offering.lessons || []).filter((l) => !l.archived && !l.benched);
  const { lessonAlerts } = analyzeOfferingSchedule(sem, offering, rawSlots, pObj);
  const rowCancIds = new Set(
    rawSlots.filter((l) => isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id))).map((l) => l.id)
  );
  const effUbak = getEffectiveUbakPct(offering, rowCancIds);
  const activeNonCanc = rawSlots.filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
  const cancCount = rawSlots.length - activeNonCanc.length;
  const filledSlots = activeNonCanc.filter((l) => !isLessonSlotEmpty(l));

  const computed = {
    sig,
    effUbak,
    activeCount: activeNonCanc.length,
    filledCount: filledSlots.length,
    cancCount
  };
  rowMetricsMemo.set(offering.id, computed);
  return computed;
}

/**
 * Renderer den samlede fagoversigt med faggruppe-filtreringsfaner.
 */
export function renderCourseOverviewList({
  container,
  store,
  sem,
  groupFilterKey,
  filterState,
  isLessonSlotEmpty,
  onRerenderList
}) {
  const userEmail = store.currentUser?.id || '';
  const isAdmin = store.isAdmin();

  // Hvis indgangen kommer fra en legacy faggruppe-rute (fx #/kompetence), synkronisér aktiv faggruppe-fane
  if (
    groupFilterKey &&
    groupFilterKey !== 'fag' &&
    groupFilterKey !== 'mycourses' &&
    COURSE_VIEW_META[groupFilterKey]
  ) {
    filterState.activeGroupTab = groupFilterKey;
  }
  const activeTabKey = COURSE_VIEW_META[filterState.activeGroupTab] ? filterState.activeGroupTab : 'all';
  const meta = COURSE_VIEW_META[activeTabKey] || COURSE_VIEW_META.all;

  const relevantPeriods = (sem.periods || []).filter(
    (p) => !meta.groups || !(p.groups && p.groups.length) || p.groups.some((g) => meta.groups.includes(g))
  );
  if (filterState.period !== 'all' && !relevantPeriods.some((p) => p.id === filterState.period)) {
    filterState.period = 'all';
  }
  if (activeTabKey !== 'idraet') {
    filterState.subBlock = 'all';
  }

  const gMeta = (sem.groupMeta && sem.groupMeta[activeTabKey]) || {
    title: meta.title,
    minUbakPct: FAGGRUPPER[meta.defaultGroup]?.minUbak || 20,
    description: ''
  };
  const normDocs = getNormalizedSchoolDocs(sem.schoolDocs, sem.valuesSummary || '');
  const allGroupsPrefKey = `course_overview::${sem.id}::all_groups`;
  const allGroupsOpen = getLawOrDocOpenPref(userEmail, allGroupsPrefKey, false);
  const grpDescPrefKey = `course_overview::${sem.id}::grp::${activeTabKey}`;
  const grpDescOpen = getLawOrDocOpenPref(userEmail, grpDescPrefKey, false);

  // Tæl fag pr. faggruppe-fane (respekterer "Kun mine fag" & arkiv-flag så tallene på fanerne passer!)
  const teacherLookup = buildTeacherLookup(store.state.teachers);
  const basePoolForCounts = (sem.offerings || []).filter((o) => {
    if (!filterState.showArchived && o.archived) return false;
    if (
      filterState.mineOnly &&
      !teacherTokensMatchUser(o.teachers, store.currentUser || { id: userEmail }, teacherLookup)
    )
      return false;
    return true;
  });

  const searchLow = (filterState.search || '').trim().toLowerCase();
  const filtered = basePoolForCounts.filter((o) => {
    if (meta.groups && !meta.groups.includes(o.group)) return false;
    if (activeTabKey === 'idraet' && filterState.subBlock !== 'all' && o.group !== filterState.subBlock)
      return false;
    if (filterState.period !== 'all' && o.periodId !== filterState.period) return false;
    if (
      searchLow &&
      !String(o.title || '')
        .toLowerCase()
        .includes(searchLow)
    )
      return false;
    return true;
  });

  const sections = [];
  const periodsToRender =
    filterState.period === 'all'
      ? relevantPeriods
      : relevantPeriods.filter((p) => p.id === filterState.period);

  if (activeTabKey === 'idraet') {
    for (const p of periodsToRender) {
      const blocksToShow =
        filterState.subBlock === 'all' ? ['idraet_b1', 'idraet_b2'] : [filterState.subBlock];
      for (const bKey of blocksToShow) {
        sections.push({
          key: `${p.id}-${bKey}`,
          title: `${p.name} (Uge ${p.startWeek}–${p.endWeek}) · ${FAGGRUPPER[bKey]?.label || bKey}`,
          periodLabel: `${p.name} (Uge ${p.startWeek}–${p.endWeek})`,
          badgeColor: FAGGRUPPER[bKey]?.color || '#2563eb',
          periodId: p.id,
          group: bKey,
          items: filtered.filter((o) => o.periodId === p.id && o.group === bKey)
        });
      }
    }
  } else if (relevantPeriods.length > 1 && activeTabKey !== 'all') {
    for (const p of periodsToRender) {
      sections.push({
        key: p.id,
        title: `${p.name} (Uge ${p.startWeek}–${p.endWeek})`,
        periodLabel: `${p.name} (Uge ${p.startWeek}–${p.endWeek})`,
        badgeColor: FAGGRUPPER[meta.defaultGroup]?.color || '#2563eb',
        periodId: p.id,
        group: meta.defaultGroup,
        items: filtered.filter((o) => o.periodId === p.id)
      });
    }
  } else {
    sections.push({
      key: 'default',
      title: null,
      periodLabel: null,
      badgeColor: null,
      periodId: meta.defaultPeriod,
      group: meta.defaultGroup,
      items: filtered
    });
  }

  // Distinct perioder i de viste sektioner (til hop-bjælke + markante periode-skillelinjer)
  const distinctRenderedPeriods = [];
  const seenRenderedPeriodIds = new Set();
  for (const sec of sections) {
    if (sec.periodLabel && !seenRenderedPeriodIds.has(sec.periodId)) {
      seenRenderedPeriodIds.add(sec.periodId);
      distinctRenderedPeriods.push({ id: sec.periodId, label: sec.periodLabel });
    }
  }
  const hasMultipleRenderedPeriods = distinctRenderedPeriods.length > 1;
  let lastRenderedPeriodId = '';

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>📚 Fag &amp; Lektionsplaner — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">${escapeHtml(meta.sub)}</p>
      </div>
      <div class="head-actions">
        ${isAdmin ? '<button class="btn btn-primary" id="btn-new-course">+ Opret nyt fag</button>' : ''}
      </div>
    </div>

    <!-- FAGGRUPPERNE SOM FILTRERINGSFANER ØVERST PÅ FAGSIDEN -->
    <div class="subtabs" role="tablist" aria-label="Filtrér på faggruppe">
      ${FAGGRUPPE_TABS.map((tab) => {
        const cnt = tab.groups
          ? basePoolForCounts.filter((o) => tab.groups.includes(o.group)).length
          : basePoolForCounts.length;
        return `
          <button type="button" class="subtab-btn faggruppe-filter-tab ${activeTabKey === tab.key ? 'active' : ''}" data-fgtab="${tab.key}">
            ${escapeHtml(tab.label)} <span style="opacity:.75;font-weight:500;">(${cnt})</span>
          </button>
        `;
      }).join('')}
    </div>

    ${
      activeTabKey === 'idraet'
        ? `
      <div style="display:flex;gap:.4rem;margin:-.4rem 0 .85rem;flex-wrap:wrap;">
        <button type="button" class="chip chip-btn idraet-tab-btn ${filterState.subBlock === 'all' ? 'is-active-preset' : ''}" data-sb="all">Idræt 1 &amp; 2 samlet</button>
        <button type="button" class="chip chip-btn idraet-tab-btn ${filterState.subBlock === 'idraet_b1' ? 'is-active-preset' : ''}" data-sb="idraet_b1">Kun Idræt 1</button>
        <button type="button" class="chip chip-btn idraet-tab-btn ${filterState.subBlock === 'idraet_b2' ? 'is-active-preset' : ''}" data-sb="idraet_b2">Kun Idræt 2</button>
      </div>
    `
        : ''
    }

    ${
      activeTabKey === 'all'
        ? `
      <details class="card collapsible-card about-doc-card" id="co-all-groups-desc" data-doc-pref="${escapeHtml(allGroupsPrefKey)}" style="margin-bottom:1rem;" ${allGroupsOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">📚 Fag &amp; faggrupper — overordnet beskrivelse</span>
            <span class="badge ${hasMeaningfulDocHtml(normDocs.subjectGroupsOverview, 15) ? 'badge-ok' : 'badge-neutral'}">${hasMeaningfulDocHtml(normDocs.subjectGroupsOverview, 15) ? '✓ Udfyldt' : 'Valgfri indledning til fagene'}</span>
            <span class="small muted">Indgår som indledning til Sektion 7 (Fag &amp; lektionsplaner) i Samlet PDF</span>
          </div>
          <div class="summary-right-tools">${CHEVRON_SVG}</div>
        </summary>
        <div class="collapsible-body">
          ${
            isAdmin
              ? createRichEditorHtml(
                  'rte-doc-subject-groups',
                  '',
                  '',
                  normDocs.subjectGroupsOverview,
                  'Beskriv hvordan undervisningen er struktureret i faggrupper, perioder og UBAK-niveauer...'
                )
              : `<div class="print-rich small" style="line-height:1.55;">${
                  hasMeaningfulDocHtml(normDocs.subjectGroupsOverview, 1)
                    ? sanitizeHtmlBasic(normDocs.subjectGroupsOverview)
                    : '<em class="muted">Ingen overordnet faggruppe-beskrivelse angivet endnu.</em>'
                }</div>`
          }
        </div>
      </details>
    `
        : `
      <details class="card collapsible-card about-doc-card" id="co-group-desc-${escapeHtml(activeTabKey)}" data-doc-pref="${escapeHtml(grpDescPrefKey)}" style="margin-bottom:1rem;" ${grpDescOpen ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">📄 Fagblokkens overordnede formål &amp; ramme (${escapeHtml(meta.title.replace(/^[^\wÆØÅæøå]+/, ''))})</span>
            <span class="badge badge-info">Overordnet UBAK: ${gMeta.minUbakPct}%</span>
            <span class="small muted">${(gMeta.description || '').replace(/<[^>]*>/g, '').trim() ? '✓ Udfyldt' : 'Klik for at skrive indledning til faggruppen'}</span>
          </div>
          <div class="summary-right-tools">${CHEVRON_SVG}</div>
        </summary>
        <div class="collapsible-body">
          ${
            isAdmin
              ? `
            <div style="display:grid;grid-template-columns:1fr 170px;gap:1rem;align-items:start;">
              <div>
                ${createRichEditorHtml('rte-group-desc', '', '', gMeta.description || '', 'Skriv faggruppens overordnede formål, hovedsigte og UBAK-ramme (vises i Samlet PDF)...')}
              </div>
              <label>Overordnet UBAK-%
                <input type="number" id="inp-group-min-ubak" min="0" max="100" value="${gMeta.minUbakPct}" />
                <span class="small muted">Vejledende UBAK-niveau for fagblokken.</span>
              </label>
            </div>
          `
              : `
            <div class="print-rich small" style="line-height:1.55;">${gMeta.description ? sanitizeHtmlBasic(gMeta.description) : '<em class="muted">Ingen fælles beskrivelse angivet endnu.</em>'}</div>
          `
          }
        </div>
      </details>
    `
    }

    <div class="card filter-bar">
      <div class="filter-group">
        <button type="button"
                class="mine-filter-btn ${filterState.mineOnly ? 'is-active' : ''}"
                id="btn-toggle-mine"
                aria-pressed="${filterState.mineOnly ? 'true' : 'false'}"
                title="${filterState.mineOnly ? 'Viser kun dine egne fag — klik for at vise alle skolens fag' : 'Klik for kun at vise dine egne fag'}">
          ${STAR_ICON_SVG}
          <span>Kun mine fag</span>
        </button>

        ${
          relevantPeriods.length > 1
            ? `
          <select id="sel-period">
            <option value="all">Alle perioder (${relevantPeriods.map((p) => p.id).join(' + ')})</option>
            ${relevantPeriods.map((p) => `<option value="${p.id}" ${filterState.period === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–U${p.endWeek})</option>`).join('')}
          </select>
        `
            : ''
        }

        <input type="search" id="inp-search" placeholder="Søg fagtitel..." value="${escapeHtml(filterState.search)}" />
      </div>
      <div class="filter-group">
        <label class="checkbox-line">
          <input type="checkbox" id="chk-archived" ${filterState.showArchived ? 'checked' : ''} />
          <span>Vis arkiverede fag</span>
        </label>
        <span class="muted small">${filtered.length} fag vises</span>
      </div>
    </div>

    ${
      hasMultipleRenderedPeriods
        ? `
      <div class="co-period-jump-bar" role="navigation" aria-label="Hop til periode">
        <span class="small muted" style="font-weight:700;">Hop til periode:</span>
        ${distinctRenderedPeriods
          .map(
            (dp) =>
              `<button type="button" class="co-period-jump-btn" data-jump-period="${escapeHtml(dp.id)}">${escapeHtml(dp.label)}</button>`
          )
          .join('')}
      </div>
    `
        : ''
    }

    ${sections
      .map((sec) => {
        const isNewPeriod = Boolean(hasMultipleRenderedPeriods && sec.periodId !== lastRenderedPeriodId);
        if (isNewPeriod) lastRenderedPeriodId = sec.periodId;
        const periodDividerHtml = isNewPeriod
          ? `
            <div class="co-period-divider" id="co-period-${escapeHtml(sec.periodId)}">
              <span class="co-period-divider-badge">📅 ${escapeHtml(sec.periodLabel)}</span>
            </div>
          `
          : '';
        return `
      ${periodDividerHtml}
      <div class="card table-wrap" style="margin-bottom:1.15rem;${sec.badgeColor ? `border-left:4px solid ${sec.badgeColor};` : ''}">
        ${
          sec.title
            ? `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.65rem;padding-bottom:.45rem;border-bottom:2px solid ${sec.badgeColor};">
            <h2 style="margin:0;font-size:1.05rem;display:flex;align-items:center;gap:.45rem;">
              <span class="dot" style="background:${sec.badgeColor};width:11px;height:11px;"></span>
              ${escapeHtml(sec.title)}
              <span class="badge badge-neutral">${sec.items.length} fag</span>
            </h2>
            ${isAdmin ? `<button class="btn btn-sm btn-outline btn-quick-add-sec" data-group="${sec.group}" data-period="${sec.periodId}">+ Tilføj fag her</button>` : ''}
          </div>
        `
            : ''
        }

        <table class="mobile-cards-table course-oneline-table">
          <thead>
            <tr>
              <th>Fag</th>
              ${activeTabKey === 'all' ? '<th>Faggruppe</th><th>Periode</th>' : ''}
              <th>Undervisere</th>
              <th>Timer</th>
              <th>UBAK</th>
              <th>Planlagte gange</th>
            </tr>
          </thead>
          <tbody>
            ${
              sec.items.length === 0
                ? `<tr><td colspan="${activeTabKey === 'all' ? 7 : 5}" class="muted" style="text-align:center;padding:1.1rem;">Ingen fag matcher det valgte filter.</td></tr>`
                : sec.items
                    .map((o) => {
                      const grp = FAGGRUPPER[o.group] || { label: o.group, minUbak: 0, color: '#64748b' };
                      const pObj = (sem.periods || []).find((p) => p.id === o.periodId);
                      const m = getMemoizedCourseRowMetrics(sem, o, pObj, isLessonSlotEmpty);
                      const underMin =
                        m.effUbak <
                        (activeTabKey !== 'all' ? (gMeta.minUbakPct ?? grp.minUbak) : grp.minUbak);
                      return `
                <tr class="${o.archived ? 'row-archived' : ''} clickable-row" data-id="${escapeHtml(o.id)}" title="Klik for at åbne ${escapeHtml(o.title)}">
                  <td class="co-col-title">
                    <strong>${escapeHtml(o.title)}</strong>
                    ${o.archived ? ' <span class="badge badge-warn">Arkiveret</span>' : ''}
                    ${renderNonDefaultLanguageBadge(o.language)}
                  </td>
                  ${activeTabKey === 'all' ? `<td data-col="group" class="co-nowrap"><span class="dot" style="background:${grp.color}"></span>${escapeHtml(grp.label)}</td><td data-col="period" class="co-nowrap">${escapeHtml(o.periodId)}</td>` : ''}
                  <td data-col="teachers" class="co-nowrap">${renderCompactTeacherInitials(o.teachers, teacherLookup)}</td>
                  <td data-col="hours" class="co-nowrap">${o.plannedHours} t.</td>
                  <td data-col="ubak" class="co-nowrap"><span class="badge ${underMin ? 'badge-bad' : 'badge-ok'}">${m.effUbak}% UBAK</span></td>
                  <td data-col="progress" class="co-nowrap">
                    ${
                      m.activeCount > 0
                        ? `<span class="badge ${m.filledCount === m.activeCount ? 'badge-ok' : 'badge-info'}">${m.filledCount}/${m.activeCount} med emne</span>`
                        : '<span class="badge badge-warn">0 datoer</span>'
                    }
                    ${m.cancCount > 0 ? `<span class="badge badge-bad" style="margin-left:3px;">${m.cancCount} aflyst</span>` : ''}
                  </td>
                </tr>
              `;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    `;
      })
      .join('')}
  `;

  bindRememberedDetails(container, userEmail);

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-doc-subject-groups') {
      store.saveSchoolDocs({ subjectGroupsOverview: htmlVal });
    } else if (rteId === 'rte-group-desc' && activeTabKey !== 'all') {
      store.saveGroupMeta(activeTabKey, { description: htmlVal }, true);
    }
  });

  if (activeTabKey !== 'all') {
    container.querySelector('#inp-group-min-ubak')?.addEventListener('change', (e) => {
      store.saveGroupMeta(
        activeTabKey,
        { minUbakPct: Number(/** @type {HTMLInputElement} */ (e.target).value || 0) },
        false
      );
      showToast('Fagblokkens overordnede UBAK-% opdateret');
    });
  }

  container.querySelectorAll('.co-period-jump-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = /** @type {HTMLElement} */ (btn).dataset.jumpPeriod || '';
      if (!pid) return;
      const target = container.querySelector(`#co-period-${CSS.escape(pid)}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  container.querySelectorAll('.faggruppe-filter-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = /** @type {HTMLElement} */ (btn).dataset.fgtab || 'all';
      filterState.activeGroupTab = nextTab;
      filterState.period = 'all';
      if (groupFilterKey !== 'fag') {
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'fag' } }));
      } else {
        onRerenderList();
      }
    });
  });

  container.querySelector('#btn-toggle-mine')?.addEventListener('click', () => {
    filterState.mineOnly = !filterState.mineOnly;
    onRerenderList();
  });
  container.querySelectorAll('.idraet-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterState.subBlock = /** @type {HTMLElement} */ (btn).dataset.sb || 'all';
      onRerenderList();
    });
  });
  container.querySelector('#sel-period')?.addEventListener('change', (e) => {
    filterState.period = /** @type {HTMLSelectElement} */ (e.target).value;
    onRerenderList();
  });

  const searchInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-search'));
  searchInp?.addEventListener('input', () => {
    const pos = searchInp.selectionStart ?? searchInp.value.length;
    filterState.search = searchInp.value;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      onRerenderList();
      const freshInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-search'));
      if (freshInp) {
        freshInp.focus();
        freshInp.setSelectionRange(pos, pos);
      }
    }, 120);
  });

  container.querySelector('#chk-archived')?.addEventListener('change', (e) => {
    filterState.showArchived = /** @type {HTMLInputElement} */ (e.target).checked;
    onRerenderList();
  });

  container.querySelectorAll('.clickable-row').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: { view: 'fag', sub: /** @type {HTMLElement} */ (el).dataset.id }
        })
      );
    });
  });

  const createNewCourseIn = async (grp, pid) => {
    const grpLabel = FAGGRUPPER[grp]?.label || grp;
    const title = prompt(`Navn på nyt fag i ${grpLabel} (${pid}):`);
    if (!title || !title.trim()) return;
    const created = await store.createOffering({
      title: title.trim(),
      group: grp,
      periodId: pid,
      teachers: store.currentUser ? [store.currentUser.id] : []
    });
    showToast(`Oprettede faget "${created.title}"`);
    window.dispatchEvent(
      new CustomEvent('vih:navigate', {
        detail: { view: 'fag', sub: created.id }
      })
    );
  };

  container.querySelector('#btn-new-course')?.addEventListener('click', () => {
    const defaultGrp =
      activeTabKey === 'idraet' && filterState.subBlock !== 'all' ? filterState.subBlock : meta.defaultGroup;
    const defaultPid = filterState.period !== 'all' ? filterState.period : meta.defaultPeriod;
    createNewCourseIn(defaultGrp, defaultPid);
  });

  container.querySelectorAll('.btn-quick-add-sec').forEach((btn) => {
    btn.addEventListener('click', () =>
      createNewCourseIn(
        /** @type {HTMLElement} */ (btn).dataset.group,
        /** @type {HTMLElement} */ (btn).dataset.period
      )
    );
  });
}
