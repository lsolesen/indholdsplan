import { registerPendingFlush, flushAllPendingSaves } from '../services/flush-queue.js';
import { archiveService } from '../services/archive-service.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { renderTableIoModalHtml, bindTableIoModal } from './lesson-table-io.js';
import { songbookService, parseSongsList } from '../services/songbook-service.js';
import { renderMultiSongPickerHtml, bindMultiSongPickers } from './song-picker.js';
import { FAGGRUPPER } from '../data/faggrupper.js';
import { getEffectiveUbakPct } from '../services/ubak-engine.js';
import {
  generateLessonsForOffering,
  formatDanishDate,
  getDanishWeekdayShort,
  getIsoWeekNumber,
  analyzeOfferingSchedule,
  isLessonEffectivelyCancelled,
  getAvailableScheduleBlockTitles,
  checklistItemMatchesWeek,
  formatChecklistWeekSpanShort
} from '../services/calendar-engine.js';
import { createRichEditorHtml, bindRichEditors } from './rich-editor.js';
import { getSplitPurposeAndDescription, getNormalizedPracticeStories, serializePracticeStoriesToLegacyHtml } from '../services/course-prose-helpers.js';
import { normalizeLinksArray, deriveLinkLabel, renderLinksChipsHtml } from './links-helper.js';
import { escapeHtml, teacherNames, showToast } from './utils.js';

let activeCourseDrag = null;

let filterState = {
  mineOnly: false,
  period: 'all',
  subBlock: 'all',
  showArchived: false,
  search: '',
  selectedId: null,
  showSpecialInLessons: true,
  sidePanelTab: null,
  archiveSourceId: '',
  allCollapsed: false,
  explicitCollapsedMap: new Map()
};

function isCardCollapsed(lesId, isCancelled = false) {
  if (filterState.explicitCollapsedMap.has(lesId)) {
    return filterState.explicitCollapsedMap.get(lesId);
  }
  if (isCancelled) return true; // Aflyste dage er som standard foldet sammen!
  return filterState.allCollapsed;
}

const normalizeLessonLinks = (rawLinks) => normalizeLinksArray(rawLinks);
const renderLessonLinksChipsHtml = (links) => renderLinksChipsHtml(links, { addMoreTitle: 'Tilføj endnu et link' });

function formatUserDisplay(email, explicitName, explicitInits, tMap) {
  if (explicitName && explicitInits && explicitName !== email) {
    return `${explicitName} (${explicitInits})`;
  }
  const found = email ? tMap.get(email) : null;
  if (found) return `${found.name} (${found.initials})`;
  return explicitName || email || 'Ukendt';
}

function isLessonSlotEmpty(les) {
  return !((les.title || '').trim()) &&
    !((les.content || '').trim()) &&
    parseSongsList(les.songs).length === 0 &&
    normalizeLessonLinks(les.links).length === 0 &&
    !(Array.isArray(les.agendaItems) && les.agendaItems.length > 0);
}

let lastRoleSyncedUser = null;

const STATUS_CYCLE = ['ide', 'forespurgt', 'bekraeftet'];
const STATUS_META = {
  ide: { label: '💡 Idé', cls: 'st-ide' },
  forespurgt: { label: '📩 Forespurgt', cls: 'st-forespurgt' },
  bekraeftet: { label: '✅ Bekræftet', cls: 'st-bekraeftet' }
};


export function selectCourseInView(id) {
  if (filterState.selectedId !== id) {
    filterState.explicitCollapsedMap.clear();
  }
  filterState.selectedId = id;
}

const VIEW_META = {
  idraet: {
    title: '⛳ Idrætsfag — Idræt 1 & Idræt 2',
    sub: 'Både Idræt 1 (Blok 1) og Idræt 2 (Blok 2) kører fast i alle tre perioder: P1 (Uge 2–8), P2 (Uge 10–17) og P3 (Uge 18–25).',
    groups: ['idraet_b1', 'idraet_b2'],
    defaultGroup: 'idraet_b1',
    defaultPeriod: 'P1'
  },
  kompetence: {
    title: '🎓 Kompetencefag',
    sub: 'Skifter mellem Periode 1 / K1 (Uge 2–12) og Periode 2 / K2 (Uge 13–25).',
    groups: ['kompetence'],
    defaultGroup: 'kompetence',
    defaultPeriod: 'K1'
  },
  inspiration: {
    title: '💡 Inspirationsfag',
    sub: 'Skifter mellem Periode 1 / K1 (Uge 2–12) og Periode 2 / K2 (Uge 13–25).',
    groups: ['inspiration'],
    defaultGroup: 'inspiration',
    defaultPeriod: 'K1'
  },
  dgl: {
    title: '🌍 Det Gælder Livet (DGL)',
    sub: 'Gennemgående fællesfag hele semesteret.',
    groups: ['dgl'],
    defaultGroup: 'dgl',
    defaultPeriod: 'HELE'
  },
  faelles: {
    title: '🧤 Fællesfag',
    sub: '1-til-1 match med grundskemaet: Morgensamling, Connected, Fællessang, Fælles Rytme, Højskoleaften, Fællesmøde & Teammøde.',
    groups: ['faelles'],
    defaultGroup: 'faelles',
    defaultPeriod: 'HELE'
  },
  all: {
    title: '📚 Alle fag',
    sub: 'Samlet oversigt over alle fag i semesteret.',
    groups: null,
    defaultGroup: 'idraet_b1',
    defaultPeriod: 'P1'
  }
};

export function renderCourses(container, store, groupFilterKey = 'all') {
  const sem = store.getSemester();
  const userEmail = store.currentUser?.id;
  const isAdmin = store.isAdmin();
  if (lastRoleSyncedUser !== userEmail) {
    lastRoleSyncedUser = userEmail;
    filterState.mineOnly = !isAdmin;
  }
  const meta = VIEW_META[groupFilterKey] || VIEW_META.all;

  if (filterState.selectedId) {
    const offering = sem.offerings.find(o => o.id === filterState.selectedId);
    if (offering) {
      renderCourseDetail(container, store, offering, groupFilterKey);
      return;
    }
    filterState.selectedId = null;
  }

  const relevantPeriods = (sem.periods || []).filter(p =>
    !meta.groups || !(p.groups && p.groups.length) || p.groups.some(g => meta.groups.includes(g))
  );
  if (filterState.period !== 'all' && !relevantPeriods.some(p => p.id === filterState.period)) {
    filterState.period = 'all';
  }
  if (groupFilterKey !== 'idraet') {
    filterState.subBlock = 'all';
  }

  const gMeta = (sem.groupMeta && sem.groupMeta[groupFilterKey]) || {
    title: meta.title,
    minUbakPct: FAGGRUPPER[meta.defaultGroup]?.minUbak || 20,
    description: ''
  };

  const filtered = sem.offerings.filter(o => {
    if (!filterState.showArchived && o.archived) return false;
    if (meta.groups && !meta.groups.includes(o.group)) return false;
    if (groupFilterKey === 'idraet' && filterState.subBlock !== 'all' && o.group !== filterState.subBlock) return false;
    if (filterState.mineOnly && !(o.teachers || []).includes(userEmail)) return false;
    if (filterState.period !== 'all' && o.periodId !== filterState.period) return false;
    if (filterState.search && !o.title.toLowerCase().includes(filterState.search.toLowerCase())) return false;
    return true;
  });

  const sections = [];
  const periodsToRender = filterState.period === 'all'
    ? relevantPeriods
    : relevantPeriods.filter(p => p.id === filterState.period);

  if (groupFilterKey === 'idraet') {
    for (const p of periodsToRender) {
      const blocksToShow = filterState.subBlock === 'all' ? ['idraet_b1', 'idraet_b2'] : [filterState.subBlock];
      for (const bKey of blocksToShow) {
        const items = filtered.filter(o => o.periodId === p.id && o.group === bKey);
        sections.push({
          key: `${p.id}-${bKey}`,
          title: `${p.name} (Uge ${p.startWeek}–${p.endWeek}) · ${FAGGRUPPER[bKey]?.label || bKey}`,
          badgeColor: FAGGRUPPER[bKey]?.color || '#2563eb',
          periodId: p.id,
          group: bKey,
          items
        });
      }
    }
  } else if (relevantPeriods.length > 1 && groupFilterKey !== 'all') {
    for (const p of periodsToRender) {
      const items = filtered.filter(o => o.periodId === p.id);
      sections.push({
        key: p.id,
        title: `${p.name} (Uge ${p.startWeek}–${p.endWeek})`,
        badgeColor: FAGGRUPPER[meta.defaultGroup]?.color || '#2563eb',
        periodId: p.id,
        group: meta.defaultGroup,
        items
      });
    }
  } else {
    sections.push({
      key: 'default',
      title: null,
      periodId: meta.defaultPeriod,
      group: meta.defaultGroup,
      items: filtered
    });
  }

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>${meta.title}</h1>
        <p class="subtitle">${meta.sub}</p>
      </div>
      <div class="head-actions">
        ${isAdmin ? `<button class="btn btn-primary" id="btn-new-course">+ Opret nyt fag</button>` : ''}
      </div>
    </div>

    ${groupFilterKey !== 'all' && isAdmin ? `
      <details class="card collapsible-card" style="margin-bottom:1.1rem;">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Om fagblokken & Overordnet UBAK</span>
            <span class="badge badge-info">Min. UBAK: ${gMeta.minUbakPct}%</span>
            <span class="small muted">${gMeta.description ? 'Beskrivelse udfyldt' : 'Mangler beskrivelse'}</span>
          </div>
          <span class="summary-toggle-label">Vis / Rediger ▾</span>
        </summary>
        <div class="collapsible-body">
          <div style="margin-bottom:.65rem;">
            <label style="flex-direction:row;align-items:center;gap:.45rem;margin:0;display:inline-flex;background:#eff6ff;padding:.25rem .7rem;border-radius:999px;font-size:.84rem;color:#1e40af;">
              Overordnet min. UBAK for fagblokken:
              <input type="number" id="inp-group-min-ubak" min="0" max="100" value="${gMeta.minUbakPct}" style="width:56px;padding:.15rem .3rem;font-weight:700;text-align:center;" /> %
            </label>
          </div>
          ${createRichEditorHtml('rte-group-desc', 'Beskrivelse af fagblokken', 'Beskriv hovedsigtet og UBAK-rammen for hele faggruppen (auto-gemmes)', gMeta.description, 'Klik her for at beskrive fagblokken...')}
        </div>
      </details>
    ` : ''}

    <div class="filter-bar card">
      <div class="filter-group">
        <button class="btn btn-sm ${filterState.mineOnly ? 'btn-primary' : 'btn-outline'}" id="btn-toggle-mine">
          ${filterState.mineOnly ? '★ Viser kun Mine fag' : '☆ Vis kun Mine fag'}
        </button>
        ${groupFilterKey === 'idraet' ? `
          <div class="seg-group">
            <button type="button" class="seg-btn ${filterState.subBlock === 'all' ? 'active' : ''}" data-sb="all">Idræt 1 & 2</button>
            <button type="button" class="seg-btn ${filterState.subBlock === 'idraet_b1' ? 'active' : ''}" data-sb="idraet_b1">Kun Idræt 1 (Blok 1)</button>
            <button type="button" class="seg-btn ${filterState.subBlock === 'idraet_b2' ? 'active' : ''}" data-sb="idraet_b2">Kun Idræt 2 (Blok 2)</button>
          </div>
        ` : ''}
        ${relevantPeriods.length > 1 ? `
          <select id="sel-period">
            <option value="all">Alle perioder (${relevantPeriods.length})</option>
            ${relevantPeriods.map(p => `<option value="${p.id}" ${filterState.period === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})</option>`).join('')}
          </select>
        ` : ''}
        <input type="search" id="inp-search" placeholder="Søg fag..." value="${escapeHtml(filterState.search)}" />
      </div>
      <label class="small muted" style="flex-direction:row;align-items:center;margin:0;">
        <input type="checkbox" id="chk-archived" ${filterState.showArchived ? 'checked' : ''} /> Vis arkiverede
      </label>
    </div>

    ${sections.map(sec => `
      <div class="card table-wrap" style="margin-bottom:1rem;">
        ${sec.title ? `
          <div class="section-head" style="margin-bottom:.55rem;">
            <div style="display:flex;align-items:center;gap:.5rem;">
              <span class="dot" style="background:${sec.badgeColor};width:11px;height:11px;"></span>
              <h2 style="margin:0;font-size:1.02rem;">${escapeHtml(sec.title)}</h2>
              <span class="badge badge-neutral">${sec.items.length} fag</span>
            </div>
            ${isAdmin ? `<button type="button" class="btn btn-sm btn-outline btn-quick-add-sec" data-pid="${escapeHtml(sec.periodId)}" data-grp="${escapeHtml(sec.group)}">+ Nyt fag her</button>` : ''}
          </div>
        ` : ''}
        <table>
          <thead>
            <tr>
              <th>Fag</th>
              ${groupFilterKey === 'all' ? '<th>Blok / Gruppe</th><th>Periode</th>' : ''}
              <th>Undervisere</th>
              <th>Timer</th>
              <th>UBAK</th>
              <th>Planlagte gange</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${sec.items.length === 0 ? `<tr><td colspan="7" class="muted" style="text-align:center;padding:1.1rem;">Ingen fag oprettet i denne blok/periode endnu.</td></tr>` : sec.items.map(o => {
              const grp = FAGGRUPPER[o.group] || { label: o.group, minUbak: 0, color: '#64748b' };
              const effUbak = getEffectiveUbakPct(o);
              const pObj = (sem.periods || []).find(p => p.id === o.periodId);
              const rawSlots = (o.lessons || []).filter(l => !l.archived && !l.benched);
              const { lessonAlerts } = analyzeOfferingSchedule(sem, o, rawSlots, pObj);
              const activeNonCanc = rawSlots.filter(l => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
              const cancCount = rawSlots.length - activeNonCanc.length;
              const filledSlots = activeNonCanc.filter(l => !isLessonSlotEmpty(l));
              const underMin = effUbak < (gMeta.minUbakPct ?? grp.minUbak);
              return `
                <tr class="${o.archived ? 'row-archived' : ''} clickable-row" data-id="${escapeHtml(o.id)}">
                  <td>
                    <strong>${escapeHtml(o.title)}</strong>
                    ${o.archived ? '<span class="badge badge-warn">Arkiveret</span>' : ''}
                    <div class="small muted">${escapeHtml(o.language || 'Sprog mangler!')}</div>
                  </td>
                  ${groupFilterKey === 'all' ? `<td><span class="dot" style="background:${grp.color}"></span>${escapeHtml(grp.label)}</td><td>${escapeHtml(o.periodId)}</td>` : ''}
                  <td>${teacherNames(o.teachers, store.state.teachers)}</td>
                  <td>${o.plannedHours} t.</td>
                  <td><span class="badge ${underMin ? 'badge-bad' : 'badge-ok'}">${effUbak}%</span></td>
                  <td>
                    ${activeNonCanc.length > 0
                      ? `<span class="badge ${filledSlots.length === activeNonCanc.length ? 'badge-ok' : 'badge-info'}">${filledSlots.length}/${activeNonCanc.length} med emne</span>`
                      : '<span class="badge badge-warn">0 datoer</span>'}
                    ${cancCount > 0 ? `<span class="badge badge-bad" style="margin-left:3px;">${cancCount} aflyst</span>` : ''}
                  </td>
                  <td><button class="btn btn-sm btn-outline btn-open-course" data-id="${escapeHtml(o.id)}">Åbn</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `).join('')}
  `;

  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-group-desc') {
      store.saveGroupMeta(groupFilterKey, { description: htmlVal }, true);
    }
  });
  container.querySelector('#inp-group-min-ubak')?.addEventListener('change', (e) => {
    store.saveGroupMeta(groupFilterKey, { minUbakPct: Number(e.target.value || 0) }, false);
    showToast('Fagblokkens overordnede UBAK-% opdateret');
  });

  container.querySelector('#btn-toggle-mine')?.addEventListener('click', () => { filterState.mineOnly = !filterState.mineOnly; renderCourses(container, store, groupFilterKey); });
  container.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      filterState.subBlock = btn.dataset.sb;
      renderCourses(container, store, groupFilterKey);
    });
  });
  container.querySelector('#sel-period')?.addEventListener('change', (e) => { filterState.period = e.target.value; renderCourses(container, store, groupFilterKey); });
  container.querySelector('#inp-search')?.addEventListener('input', (e) => { filterState.search = e.target.value; renderCourses(container, store, groupFilterKey); });
  container.querySelector('#chk-archived')?.addEventListener('change', (e) => { filterState.showArchived = e.target.checked; renderCourses(container, store, groupFilterKey); });

  container.querySelectorAll('.btn-open-course, .clickable-row').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey, sub: el.dataset.id } }));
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
      scheduleBlockTitle: grp === 'faelles' ? title.trim() : '',
      teachers: store.currentUser ? [store.currentUser.id] : [],
      language: 'Dansk / Engelsk',
      website: 'https://www.vih.dk/fag/',
      plannedHours: 22,
      ubakPct: gMeta.minUbakPct ?? FAGGRUPPER[grp]?.minUbak ?? 20,
      useLessonAvgUbak: false,
      enableSongLog: grp === 'faelles',
      purpose: '',
      ubakExamples: '',
      practiceStory: ''
    });
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey, sub: created.id } }));
    showToast(`Oprettede faget "${created.title}"`);
  };

  container.querySelector('#btn-new-course')?.addEventListener('click', () => {
    const grp = filterState.subBlock !== 'all' ? filterState.subBlock : meta.defaultGroup;
    const pid = filterState.period !== 'all' ? filterState.period : meta.defaultPeriod;
    createNewCourseIn(grp, pid);
  });

  container.querySelectorAll('.btn-quick-add-sec').forEach(btn => {
    btn.addEventListener('click', () => createNewCourseIn(btn.dataset.grp, btn.dataset.pid));
  });
}

function renderCourseDetail(container, store, offering, groupFilterKey) {
  const sem = store.getSemester();
  const isAdmin = store.isAdmin();
  const needsSemesterReview = (!offering.updatedAt || offering.updatedAt <= '2026-12-23T08:00:05Z') && !offering.lastReviewedAt;
  const grp = FAGGRUPPER[offering.group] || { label: offering.group, minUbak: 0, color: '#64748b' };
  const periodObj = (sem.periods || []).find(p => p.id === offering.periodId);
  const effUbak = getEffectiveUbakPct(offering);
  const underMin = effUbak < grp.minUbak;

  // Sortér strengt kronologisk på BÅDE dato OG klokkeslæt!
  const refSources = archiveService.getAvailableReferenceSources(offering, sem.id);
  if (filterState.archiveSourceId && !refSources.some(s => s.sourceId === filterState.archiveSourceId)) {
    filterState.archiveSourceId = '';
  }
  const activeRefSource = (filterState.archiveSourceId && refSources.find(s => s.sourceId === filterState.archiveSourceId)) || refSources[0] || null;
  const refLessons = activeRefSource ? activeRefSource.lessons : [];
  const openTargetChk = (sem.checklist || []).filter(
    c => !c.archived && !c.done && Boolean(c.targetOfferingId) && c.targetOfferingId === offering.id
  );
  if (filterState.sidePanelTab === 'archive' && refLessons.length === 0) {
    filterState.sidePanelTab = null;
  }
  const activeSideTab = filterState.sidePanelTab;
  const activeLessons = (offering.lessons || [])
    .filter(l => !l.archived && !l.benched)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
  const benchedLessons = (offering.lessons || []).filter(l => !l.archived && l.benched);
  const archivedLessons = (offering.lessons || []).filter(l => l.archived);

  const { lessonAlerts, unplannedEvents } = analyzeOfferingSchedule(sem, offering, activeLessons, periodObj);

  const nonCancelledLessons = activeLessons.filter(l => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
  const cancelledLessonsCount = activeLessons.length - nonCancelledLessons.length;
  const filledSlotCount = nonCancelledLessons.filter(l => !isLessonSlotEmpty(l)).length;

  const metaIncomplete = !(offering.teachers && offering.teachers.length) || !offering.language;
  const showSongs = Boolean(offering.enableSongLog || offering.group === 'faelles');

  const weekSet = new Set(nonCancelledLessons.map(l => getIsoWeekNumber(l.date)).filter(Boolean));
  const confirmedCount = nonCancelledLessons.filter(l => !isLessonSlotEmpty(l) && l.status === 'bekraeftet').length;

  const collectAllSongs = () => {
    const out = [];
    if (!showSongs) return out;
    activeLessons.forEach(l => {
      if (isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id))) return;
      parseSongsList(l.songs).forEach(song => {
        out.push({ date: l.date, week: getIsoWeekNumber(l.date), song });
      });
    });
    return out;
  };
  const allSongs = collectAllSongs();

  const tMap = new Map(store.state.teachers.map(t => [t.id, t]));

  container.innerHTML = `
    <div class="course-page">
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button class="btn btn-sm btn-outline" id="btn-back-list">← Tilbage til oversigt</button>
          <div style="display:flex;align-items:center;gap:.6rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">${escapeHtml(offering.title)}</h1>
            <span class="chip"><span class="dot" style="background:${grp.color}"></span><strong>${escapeHtml(grp.label)}</strong></span>
            <span class="chip">${escapeHtml(periodObj ? `${periodObj.name} (U${periodObj.startWeek}–${periodObj.endWeek})` : offering.periodId)}</span>
            <span class="badge ${underMin ? 'badge-bad' : 'badge-ok'}">UBAK: ${effUbak}% (min. ${grp.minUbak}%)</span>
            ${offering.archived ? '<span class="badge badge-warn">Arkiveret</span>' : ''}
          </div>
          <p class="subtitle">Auto-gem er aktivt · Faget sidst opdateret ${new Date(offering.updatedAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} af <strong>${escapeHtml(formatUserDisplay(offering.updatedBy, offering.updatedByName, offering.updatedByInitials, tMap))}</strong></p>
        </div>
        <div class="head-actions" style="margin-left:auto;">
          ${needsSemesterReview ? `<button type="button" class="btn btn-sm btn-outline" id="btn-mark-reviewed" style="border-color:#f59e0b;background:#fffbeb;color:#92400e;" title="Bekræft at fagbeskrivelse og plan er gennemgået til ${escapeHtml(sem.id)}">✓ Bekræft gennemgået for ${escapeHtml(sem.id)}</button>` : ''}
          <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" id="btn-print-course">🖨 Udskriv</button>

          <div class="more-menu-wrap" id="course-top-more-wrap">
            <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-course-top-more" title="Versioner, lås version, arkivér eller slet fag">⋯</button>
            <div class="more-menu-dropdown is-right hidden" id="course-top-more-dropdown">
              <button type="button" class="more-menu-item btn-quick-checkpoint-trigger">
                <span>📌 Gem låst version nu...</span>
                <small>Opretter et navngivet gendannelsespunkt</small>
              </button>
              <button type="button" class="more-menu-item btn-open-history">
                <span>🕒 Gemte versioner (${(offering.revisions || []).length})</span>
                <small>Se ændringsspor eller gendan tidligere version</small>
              </button>
              ${isAdmin ? `
                <div class="more-menu-sep"></div>
                <button type="button" class="more-menu-item" id="btn-archive-course">
                  <span>${offering.archived ? '↺ Gendan arkiveret fag' : '📦 Arkivér fag'}</span>
                  <small>${offering.archived ? 'Gør faget aktivt igen' : 'Skjuler faget uden at slette historik'}</small>
                </button>
                <button type="button" class="more-menu-item" id="btn-delete-course-perm" style="color:#b91c1c;">
                  <span>🗑 Slet fag permanent...</span>
                  <small>Fjerner faget helt fra ${escapeHtml(sem.id)}</small>
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      </div>

      <!-- 1. SAMMENFOLDELIG STAMDATA -->
      <details class="card collapsible-card" id="meta-details" ${metaIncomplete ? 'open' : ''}>
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">Stamdata & Lærere</span>
            <div class="summary-pills">
              <span class="chip"><span class="dot" style="background:${grp.color}"></span>${escapeHtml(grp.label)}</span>
              <span class="chip">${escapeHtml(periodObj ? periodObj.name : offering.periodId)}</span>
              <span class="chip">${offering.plannedHours} timer</span>
              <span class="chip">${escapeHtml(offering.language || 'Sprog mangler!')}</span>
              ${teacherNames(offering.teachers, store.state.teachers)}
            </div>
          </div>
          <span class="summary-toggle-label">Rediger stamdata ▾</span>
        </summary>

        <form id="course-meta-form" class="collapsible-body">
          <div class="form-grid-3">
            <label>Fagtitel
              <input type="text" name="title" value="${escapeHtml(offering.title)}" required />
            </label>
            <label>Faggruppe / Blok
              <select name="group">
                ${Object.values(FAGGRUPPER).map(g => `<option value="${g.id}" ${offering.group === g.id ? 'selected' : ''}>${escapeHtml(g.label)} (min ${g.minUbak}%)</option>`).join('')}
              </select>
            </label>
            <label>Periode
              <select name="periodId">
                ${(sem.periods || []).map(p => `<option value="${p.id}" ${offering.periodId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (U${p.startWeek}–${p.endWeek})</option>`).join('')}
              </select>
            </label>
            <label>Undervisningssprog
              <select name="language">
                ${['Dansk', 'Engelsk', 'Dansk / Engelsk'].map(lang => `<option value="${lang}" ${offering.language === lang ? 'selected' : ''}>${lang}</option>`).join('')}
              </select>
            </label>
            <label>Planlagte timer i alt
              <input type="number" step="0.25" name="plannedHours" value="${offering.plannedHours}" />
            </label>
            <label>Fagets standard-UBAK (%)
              <input type="number" min="0" max="100" name="ubakPct" value="${offering.ubakPct}" />
            </label>
          </div>

          ${offering.group === 'faelles' ? (() => {
            const availTitles = getAvailableScheduleBlockTitles(sem);
            const curBlock = (offering.scheduleBlockTitle || offering.title || '').trim();
            if (curBlock && !availTitles.some(t => t.toLowerCase() === curBlock.toLowerCase())) {
              availTitles.unshift(curBlock);
            }
            return `
              <div style="margin-top:.35rem;max-width:380px;">
                <label>Koblet til skemabrik i ugeskemaet (100 % eksakt match)
                  <select name="scheduleBlockTitle">
                    ${availTitles.map(bt => `<option value="${escapeHtml(bt)}" ${curBlock.toLowerCase() === bt.toLowerCase() ? 'selected' : ''}>${escapeHtml(bt)}</option>`).join('')}
                  </select>
                </label>
              </div>
            `;
          })() : ''}

          <div class="form-grid" style="margin-top:.25rem;">
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="useLessonAvgUbak" ${offering.useLessonAvgUbak ? 'checked' : ''} />
              <span>Udregn UBAK-% automatisk som snit af udfyldte (ikke-aflyste) lektioner</span>
            </label>
            <label class="checkbox-line" style="margin:0;">
              <input type="checkbox" name="enableSongLog" ${showSongs ? 'checked' : ''} />
              <span>🎵 Aktivér multi-sanglog (Højskolesangbogen & egne sange)</span>
            </label>
          </div>

          <div class="teacher-picker">
            <span class="field-label">Tildelte undervisere</span>
            <div class="teacher-grid">
              ${store.state.teachers.filter(t => !t.archived).map(t => `
                <label class="teacher-opt">
                  <input type="checkbox" name="teachers" value="${escapeHtml(t.id)}" ${(offering.teachers || []).includes(t.id) ? 'checked' : ''} />
                  <span>${escapeHtml(t.name)} (${escapeHtml(t.initials)})${t.employment === 'timelaerer' ? ' <em>[Timelærer]</em>' : ''}</span>
                </label>
              `).join('')}
            </div>
          </div>
        </form>
      </details>

      <!-- 2. FORMÅL & KORT FAGBESKRIVELSE (OPDELT I 2 TYDELIGE FELTER) -->
      ${(() => {
        const splitProse = getSplitPurposeAndDescription(offering);
        return `
          <section class="card course-section">
            <div class="rte-stack">
              ${createRichEditorHtml('rte-purpose', 'Formål med faget', 'Konkrete mål for undervisningen (gerne som punktopstilling: "At eleverne...")', splitProse.purpose, 'Klik her for at skrive fagets formål...')}
              ${createRichEditorHtml('rte-description', 'Kort fagbeskrivelse', 'Sammenhængende beskrivelse af fagets indhold, rammer og arbejdsform', splitProse.description, 'Klik her for at skrive en kort beskrivelse af faget...')}
            </div>
          </section>
        `;
      })()}

      <!-- 2B. FAGETS LETTE HUSKELISTE (Dato, Aktivitet & Ansvarlig — forurener ikke skolens Kalendertjekliste eller PDF) -->
      ${(() => {
        const todos = Array.isArray(offering.todos) ? offering.todos : [];
        const openTodos = todos.filter(t => !t.done).length;
        const assignableTeachers = [
          ...store.state.teachers.filter(t => !t.archived && (offering.teachers || []).includes(t.id)),
          ...store.state.teachers.filter(t => !t.archived && !(offering.teachers || []).includes(t.id))
        ];
        return `
          <details class="card collapsible-card course-todos-card" ${openTodos > 0 ? 'open' : ''}>
            <summary class="collapsible-summary">
              <div class="summary-left">
                <span class="summary-title">✅ Fagets huskeliste (${todos.length})</span>
                ${todos.length > 0
                  ? `<span class="badge ${openTodos > 0 ? 'badge-warn' : 'badge-ok'}">${openTodos > 0 ? `${openTodos} åbne` : '✓ Alt klaret'}</span>`
                  : `<span class="small muted">Praktiske opgaver på faget med dato, aktivitet og ansvarlig (fx madpakker, bus, udstyr)</span>`}
              </div>
              <span class="summary-toggle-label">Vis / Tilføj ▾</span>
            </summary>
            <div class="collapsible-body">
              ${todos.length > 0 ? `
                <div class="chk-rows" style="margin-bottom:.7rem;">
                  ${todos.map(td => {
                    const ow = tMap.get(td.owner);
                    return `
                      <div class="chk-card-row ${td.done ? 'is-done' : ''}">
                        <div class="chk-row-main">
                          <input type="checkbox" class="ctodo-chk" data-tid="${escapeHtml(td.id)}" ${td.done ? 'checked' : ''} />
                          ${td.date ? `<span class="badge badge-neutral">📅 ${escapeHtml(formatDanishDate(td.date))}</span>` : ''}
                          <input type="text" class="tp-inline-title ctodo-title-inp" data-tid="${escapeHtml(td.id)}" value="${escapeHtml(td.title)}" />
                          <div class="chk-row-right">
                            ${ow ? `<span class="chip" style="margin:0;font-size:.74rem;" title="${escapeHtml(ow.name)}">👤 ${escapeHtml(ow.initials)}</span>` : ''}
                            <button type="button" class="btn-icon-subtle ctodo-del-btn" data-tid="${escapeHtml(td.id)}" title="Fjern punkt">×</button>
                          </div>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}
              <form id="course-todo-add-form" class="inline-form">
                <input type="date" name="date" title="Dato / deadline (valgfri)" style="width:142px;" />
                <input type="text" name="title" placeholder="Ny opgave på faget (fx Bestil madpakker, Book bus, Tjek veste)..." required style="flex:1.6;min-width:210px;" />
                <select name="owner" title="Ansvarlig lærer" style="max-width:210px;">
                  ${assignableTeachers.map(t => `<option value="${escapeHtml(t.id)}" ${t.id === (store.currentUser?.id || offering.teachers?.[0]) ? 'selected' : ''}>👤 ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                </select>
                <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
              </form>
            </div>
          </details>
        `;
      })()}

      <!-- 3. LEKTIONSPLAN: STRØMLINET VÆRKTØJSLINJE + AUDIT-TRAIL + DATO-SLOTS & SIDEORDNET HØJRE KOLONNE -->
      <section class="card course-section">
        ${(() => {
          const lesAt = offering.lessonsUpdatedAt || offering.updatedAt;
          const lesAuthor = formatUserDisplay(
            offering.lessonsUpdatedBy || offering.updatedBy,
            offering.lessonsUpdatedByName || offering.updatedByName,
            offering.lessonsUpdatedByInitials || offering.updatedByInitials,
            tMap
          );
          const latestRev = (offering.revisions || [])[0] || null;
          const revAuthor = latestRev ? formatUserDisplay(latestRev.user, latestRev.userName, latestRev.userInitials, tMap) : '';
          return `
            <div class="les-section-top">
              <div>
                <h2 style="margin:0;">Lektionsplan fra gang til gang (${filledSlotCount}/${nonCancelledLessons.length} aktive datoer med emne · ${weekSet.size} uger · ${confirmedCount} bekræftet${cancelledLessonsCount ? ` · ${cancelledLessonsCount} aflyst` : ''})</h2>
                <div class="les-audit-trail" id="lesson-audit-trail">
                  <span>✍️ Sidst ændret: <strong id="les-audit-who">${escapeHtml(lesAuthor)}</strong> (<span id="les-audit-when">${new Date(lesAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>)</span>
                  ${latestRev ? `
                    <span class="audit-sep">·</span>
                    <button type="button" class="btn-link-inline btn-open-history" title="Klik for at se alle gemte backups og versioner">
                      🕒 Seneste backup: ${new Date(latestRev.timestamp).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} af ${escapeHtml(revAuthor)}
                    </button>
                  ` : ''}
                </div>
              </div>
            </div>

            <div class="lesson-main-toolbar">
              <div class="lmt-left">
                ${activeLessons.length === 0 ? `
                  <button type="button" class="btn btn-primary btn-sm" id="btn-autogen-lessons">⚡ Auto-generér datoer</button>
                ` : ''}
                <button type="button" class="btn btn-sm ${activeSideTab === 'bench' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp bench-drop-zone" data-sp-tab="bench" title="Åbn Bænken sideordnet til højre (eller træk et emne herop)">
                  🪑 Bænken (${benchedLessons.length})
                </button>
                ${refLessons.length > 0 ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'archive' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp" data-sp-tab="archive" title="Åbn sidste års plan sideordnet til højre og træk emner over">
                    📖 Sidste års plan (${refLessons.length})
                  </button>
                ` : ''}
                ${(openTargetChk.length > 0 || activeSideTab === 'checklist') ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'checklist' ? 'btn-primary' : 'btn-outline sp-has-alert'} btn-toggle-sp" data-sp-tab="checklist" title="Åbn tjeklistepunkter målrettet ${escapeHtml(offering.title)}">
                    👌 Tjekliste (${openTargetChk.length})
                  </button>
                ` : ''}
              </div>

              <div class="lmt-right">
                ${activeLessons.length > 0 ? `
                  <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-fold-all" title="Skift mellem kompakt 1-linjes overblik og åbne kort">
                    ${filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
                  </button>
                ` : ''}
                <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" title="Udskriv lektionsplanen (A4)">
                  🖨 Udskriv
                </button>

                <div class="more-menu-wrap" id="les-more-wrap">
                  <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-lesson-more-menu" title="Gemte versioner, Lås version, Tabel/Excel & Dato-opdatering">⋯</button>
                  <div class="more-menu-dropdown is-right hidden" id="lesson-more-dropdown">
                    <button type="button" class="more-menu-item btn-quick-checkpoint-trigger" id="btn-quick-checkpoint">
                      <span>📌 Gem låst version nu...</span>
                      <small>Opretter et navngivet gendannelsespunkt</small>
                    </button>
                    <button type="button" class="more-menu-item btn-open-history">
                      <span>🕒 Gemte versioner (<span id="les-rev-count">${(offering.revisions || []).length}</span>)</span>
                      <small>Se ændringsspor eller gendan en tidligere version</small>
                    </button>
                    <button type="button" class="more-menu-item" id="btn-open-table-io">
                      <span>📋 Tabel — Kopiér / Paste (Excel)</span>
                      <small>Eksportér eller indsæt redigeret tabel</small>
                    </button>
                    <div class="more-menu-sep"></div>
                    ${activeLessons.length > 0 ? `
                      <button type="button" class="more-menu-item" id="btn-autogen-lessons">
                        <span>⚡ Tilføj manglende datoer fra skema</span>
                        <small>Tilføjer nye datoer uden at røre eksisterende</small>
                      </button>
                      <button type="button" class="more-menu-item" id="btn-refresh-empty-dates-top">
                        <span>↻ Ryd & opdatér tomme datoer</span>
                        <small>Genberegner tomme datoer (bevarer alt indhold)</small>
                      </button>
                    ` : ''}
                    <label class="more-menu-check">
                      <input type="checkbox" id="chk-show-special-weeks" ${filterState.showSpecialInLessons ? 'checked' : ''} />
                      <span>Vis specialuger i tidslinjen</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          `;
        })()}

        ${(() => {
          const pStart = periodObj ? Number(periodObj.startWeek) : 1;
          const pEnd = periodObj ? Number(periodObj.endWeek) : 25;

          let runningActiveIdx = 0;
          const timeline = activeLessons.map(les => {
            const al = lessonAlerts.get(les.id);
            const effCanc = isLessonEffectivelyCancelled(les, al);
            const activeNum = effCanc ? null : (++runningActiveIdx);
            return {
              kind: 'lesson',
              idx: activeNum,
              wk: getIsoWeekNumber(les.date) || 99,
              sortKey: `${String(getIsoWeekNumber(les.date) || 99).padStart(2, '0')}-${les.date || '9999'}-${les.time || ''}`,
              les
            };
          });

          unplannedEvents.forEach(ev => {
            timeline.push({
              kind: 'schedule_note',
              wk: ev.wk,
              sortKey: `${String(ev.wk).padStart(2, '0')}-${ev.date}-${ev.time}`,
              ev
            });
          });

          if (filterState.showSpecialInLessons) {
            (sem.weeks || [])
              .filter(w => w.week >= pStart && w.week <= pEnd && (w.kind === 'rejseuge' || w.kind === 'temauge' || w.kind === 'special'))
              .forEach(w => {
                timeline.push({
                  kind: 'special_banner',
                  wk: w.week,
                  sortKey: `${String(w.week).padStart(2, '0')}-0000`,
                  weekObj: w
                });
              });
          }

          timeline.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
          const activeBookName = songbookService.getActiveBook().name || 'HSB';

          let sidePanelHtml = '';
          if (activeSideTab) {
            const emptyFirstSlots = [
              ...nonCancelledLessons.filter(l => isLessonSlotEmpty(l)),
              ...nonCancelledLessons.filter(l => !isLessonSlotEmpty(l))
            ];

            let tabBodyHtml = '';
            if (activeSideTab === 'bench') {
              tabBodyHtml = `
                <div class="sp-subhead">
                  <form id="sp-add-bench-form" class="sp-bench-form">
                    <input type="text" name="title" placeholder="+ Ny idé / emne til bænken..." required autocomplete="off" />
                    <button type="submit" class="btn btn-sm btn-primary">+ Tilføj</button>
                  </form>
                  <div class="small muted">Træk et emne herfra over på en dato til venstre — eller træk <strong>⠿</strong> fra en dato herover for at lægge det på bænken.</div>
                </div>
                <div class="sp-card-list bench-drop-zone" id="sp-bench-drop-body">
                  ${benchedLessons.length === 0 ? `
                    <div class="sp-empty-hint">
                      🪑 Bænken er tom lige nu.<br/>
                      <span class="small muted">Skriv en idé herover, træk et kort fra <em>Sidste års plan</em>, eller klik 🪑 på en dato til venstre.</span>
                    </div>
                  ` : benchedLessons.map(bl => `
                    <div class="sp-drag-card" draggable="true" data-drag-kind="bench" data-bid="${escapeHtml(bl.id)}">
                      <div class="sp-card-top">
                        <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                        <strong class="sp-card-title">${escapeHtml(bl.title || 'Uden titel')}</strong>
                        <span class="badge badge-neutral">${bl.ubakPct ?? offering.ubakPct}%</span>
                        ${normalizeLessonLinks(bl.links).length ? `<span class="badge" style="background:#e0f2fe;color:#0369a1;">🔗 ${normalizeLessonLinks(bl.links).length}</span>` : ''}
                        ${parseSongsList(bl.songs).length ? `<span class="badge" style="background:#fef9c3;color:#854d0e;">🎵 ${parseSongsList(bl.songs).length}</span>` : ''}
                        <button type="button" class="btn-icon-subtle btn-del-bench" data-lid="${escapeHtml(bl.id)}" title="Arkivér fra bænken">×</button>
                      </div>
                      ${bl.content ? `<div class="sp-card-desc">${escapeHtml(bl.content)}</div>` : ''}
                      <div class="sp-card-actions">
                        <button type="button" class="btn btn-sm btn-outline btn-bench-to-next" data-bid="${escapeHtml(bl.id)}">← Næste ledige</button>
                        ${emptyFirstSlots.length > 0 ? `
                          <select class="sp-quick-slot-sel sel-bench-to-slot" data-bid="${escapeHtml(bl.id)}">
                            <option value="">Vælg dato...</option>
                            ${emptyFirstSlots.map(sl => {
                              const emp = isLessonSlotEmpty(sl);
                              const wk = getIsoWeekNumber(sl.date);
                              return `<option value="${escapeHtml(sl.id)}">${emp ? '★ Ledig: ' : 'Byt: '}U${wk} · ${formatDanishDate(sl.date)}</option>`;
                            }).join('')}
                          </select>
                        ` : ''}
                      </div>
                    </div>
                  `).join('')}
                </div>
              `;
            } else if (activeSideTab === 'archive') {
              tabBodyHtml = `
                <div class="sp-subhead">
                  ${refSources.length > 1 ? `
                    <div style="margin-bottom:.45rem;">
                      <label class="small muted" style="display:flex;align-items:center;gap:.4rem;margin:0;flex-direction:row;">
                        <span>Årgang:</span>
                        <select id="sel-archive-source" style="flex:1;font-size:.78rem;padding:.2rem .4rem;">
                          ${refSources.map(s => `<option value="${escapeHtml(s.sourceId)}" ${activeRefSource?.sourceId === s.sourceId ? 'selected' : ''}>${escapeHtml(s.label)} (${s.lessons.length} gange)</option>`).join('')}
                        </select>
                      </label>
                    </div>
                  ` : (activeRefSource ? `<div class="small muted" style="margin-bottom:.3rem;">Kilde: <strong>${escapeHtml(activeRefSource.label)}</strong></div>` : '')}
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:.4rem;flex-wrap:wrap;">
                    <span class="small muted">Træk kort over på en dato til venstre:</span>
                    <button type="button" class="btn btn-sm btn-primary" id="btn-archive-fill-all" title="Sætter emnerne ind i rækkefølge på årets ledige datoer">⚡ Fyld på ledige datoer</button>
                  </div>
                </div>
                <div class="sp-card-list">
                  ${refLessons.map((rl, rIdx) => `
                    <div class="sp-drag-card" draggable="true" data-drag-kind="archive" data-ridx="${rIdx}">
                      <div class="sp-card-top">
                        <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                        <span class="badge badge-neutral">#${rIdx + 1} · ${escapeHtml(rl.label || 'Sidste år')}</span>
                        ${rl.ubakPct !== undefined ? `<span class="badge badge-info">${rl.ubakPct}% UBAK</span>` : ''}
                      </div>
                      <div class="sp-card-title" style="margin-top:.2rem;">${escapeHtml(rl.title)}</div>
                      ${rl.content ? `<div class="sp-card-desc">${escapeHtml(rl.content)}</div>` : ''}
                      <div class="sp-card-actions">
                        <button type="button" class="btn btn-sm btn-outline btn-use-ref-next" data-ridx="${rIdx}">← Næste ledige</button>
                        <button type="button" class="btn btn-sm btn-outline btn-use-ref-bench" data-ridx="${rIdx}">🪑 Til bænken</button>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `;
            } else if (activeSideTab === 'checklist') {
              tabBodyHtml = `
                <div class="sp-subhead">
                  <div class="small muted">Kun punkter fra <strong>👌 Kalendertjekliste</strong> målrettet <strong>${escapeHtml(offering.title)}</strong>. Træk ind på en dato til venstre for at placere og krydse af automatisk.</div>
                </div>
                <div class="sp-card-list">
                  ${openTargetChk.length === 0 ? `
                    <div class="sp-empty-hint">
                      ✓ Alle tjeklistepunkter målrettet <strong>${escapeHtml(offering.title)}</strong> er sat på dato!
                    </div>
                  ` : openTargetChk.map(c => {
                    const inSpan = nonCancelledLessons.filter(l => checklistItemMatchesWeek(c, getIsoWeekNumber(l.date)));
                    const outSpan = nonCancelledLessons.filter(l => !checklistItemMatchesWeek(c, getIsoWeekNumber(l.date)));
                    const ordered = [...inSpan, ...outSpan];
                    return `
                      <div class="sp-drag-card is-chk-card" draggable="true" data-drag-kind="checklist" data-cid="${escapeHtml(c.id)}" data-wstart="${c.week || 1}" data-wend="${c.weekEnd || c.week || 1}">
                        <div class="sp-card-top">
                          <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                          <span class="badge badge-warn">${escapeHtml(formatChecklistWeekSpanShort(c))}</span>
                          <span class="badge badge-info">${escapeHtml(c.category)}</span>
                        </div>
                        <div class="sp-card-title" style="margin-top:.25rem;">${escapeHtml(c.title)}</div>
                        ${ordered.length > 0 ? `
                          <div class="sp-card-actions">
                            <select class="sp-quick-slot-sel sel-place-course-chk" data-cid="${escapeHtml(c.id)}" style="width:100%;max-width:none;">
                              <option value="">📌 Eller vælg dato her (${inSpan.length} i ugespænd)...</option>
                              ${ordered.map(l => {
                                const wk = getIsoWeekNumber(l.date);
                                const match = checklistItemMatchesWeek(c, wk);
                                const emp = isLessonSlotEmpty(l);
                                return `<option value="${escapeHtml(l.id)}">${match ? '★ ' : ''}U${wk} · ${formatDanishDate(l.date)} (${l.time})${emp ? ' — Ledig' : ' — ' + escapeHtml(l.title)}</option>`;
                              }).join('')}
                            </select>
                          </div>
                        ` : `<div class="small muted" style="margin-top:.35rem;">Træk til venstre (opretter automatisk datoer fra skemaet)</div>`}
                      </div>
                    `;
                  }).join('')}
                </div>
              `;
            }

            sidePanelHtml = `
              <aside class="course-side-panel">
                <div class="csp-tabs">
                  <button type="button" class="csp-tab ${activeSideTab === 'bench' ? 'active' : ''} bench-drop-zone" data-sp-tab="bench">
                    🪑 Bænken (${benchedLessons.length})
                  </button>
                  ${refLessons.length > 0 ? `
                    <button type="button" class="csp-tab ${activeSideTab === 'archive' ? 'active' : ''}" data-sp-tab="archive">
                      📖 Sidste år (${refLessons.length})
                    </button>
                  ` : ''}
                  ${(openTargetChk.length > 0 || activeSideTab === 'checklist') ? `
                    <button type="button" class="csp-tab ${activeSideTab === 'checklist' ? 'active' : ''}" data-sp-tab="checklist">
                      👌 Tjekliste (${openTargetChk.length})
                    </button>
                  ` : ''}
                  <button type="button" class="csp-close" id="btn-close-side-panel" title="Luk højre kolonne">✕</button>
                </div>
                ${tabBodyHtml}
              </aside>
            `;
          }

          if (timeline.length === 0 && !activeSideTab) {
            return `<div class="empty-box empty-lesson-dropzone">Ingen undervisningsdatoer i planen endnu. Klik <strong>⚡ Auto-generér datoer</strong> øverst${refLessons.length > 0 ? ` eller åbn <strong>📖 Sidste års plan (${refLessons.length})</strong>` : ''}.</div>`;
          }

          return `<div class="lessons-with-sidepanel ${activeSideTab ? 'has-sidepanel' : ''}">
            <div class="lesson-cards-stack">
              ${timeline.length === 0 ? `
                <div class="empty-box empty-lesson-dropzone">
                  <div style="margin-bottom:.55rem;">Ingen undervisningsdatoer genereret endnu for dette fag.</div>
                  <div class="small muted">Klik <strong>⚡ Auto-generér datoer</strong> øverst — eller <strong>træk et kort direkte herind fra højre kolonne</strong>, så oprettes årets datoer automatisk!</div>
                </div>
              ` : timeline.map(entry => {
                if (entry.kind === 'special_banner') {
                  const w = entry.weekObj;
                  const isRejse = w.kind === 'rejseuge';
                  return `
                    <div class="special-week-banner ${isRejse ? 'is-rejse' : 'is-tema'}">
                      <div class="swb-wk">Uge ${w.week}</div>
                      <div class="swb-body">
                        <strong>${isRejse ? '✈️' : '🎭'} ${escapeHtml(w.title)}</strong>
                        ${w.notes ? `<span class="small muted"> — ${escapeHtml(w.notes)}</span>` : ''}
                      </div>
                    </div>
                  `;
                }

                if (entry.kind === 'schedule_note') {
                  const ev = entry.ev;
                  const isMoved = ev.kind === 'moved_slot';
                  return `
                    <div class="schedule-note-banner ${isMoved ? 'is-moved' : 'is-displaced'}">
                      <div class="swb-wk">U${ev.wk} · ${formatDanishDate(ev.date)}</div>
                      <div class="swb-body">
                        <strong>${isMoved ? '🔀' : '🚫'} ${escapeHtml(ev.title)}</strong>
                        ${ev.detail ? `<span class="small muted"> (${escapeHtml(ev.detail)})</span>` : ''}
                      </div>
                    </div>
                  `;
                }

                const les = entry.les;
                const wkNum = getIsoWeekNumber(les.date);
                const alert = lessonAlerts.get(les.id);
                const isManualCancel = Boolean(les.cancelled);
                const isAutoCancel = alert?.type === 'auto_cancelled' && !les.ignoreAutoCancel;
                const isCancelled = isManualCancel || isAutoCancel;
                const isMoved = !isCancelled && alert?.type === 'moved';
                const isEmpty = isLessonSlotEmpty(les);
                const collapsed = isCardCollapsed(les.id, isCancelled);
                const songItems = parseSongsList(les.songs);
                const lesLinks = normalizeLessonLinks(les.links);
                const agendaList = Array.isArray(les.agendaItems) ? les.agendaItems : [];
                const isMeetingCourse = /fællesmøde|teammøde/i.test(offering.title || '');
                const linkedChk = (sem.checklist || []).find(c => !c.archived && c.done && c.linkedPlacement?.kind === 'lesson' && c.linkedPlacement?.lessonId === les.id);

                const cancelDisplayReason = isAutoCancel
                  ? alert.text
                  : (les.cancelReason ? `Aflyst: ${les.cancelReason}` : 'Aflyst manuelt');

                const stKey = les.status || 'ide';
                const st = STATUS_META[stKey] || STATUS_META.ide;
                const activeList = Array.isArray(les.teachers) ? les.teachers : (les.teacher ? [les.teacher] : []);
                const courseTeachers = (offering.teachers || []).map(e => store.state.teachers.find(t => t.id === e)).filter(Boolean);
                const extraInits = activeList
                  .filter(v => !courseTeachers.some(ct => ct.id === v || ct.initials === v))
                  .map(v => tMap.get(v)?.initials || v)
                  .join(', ');
                const compactInits = activeList.map(v => tMap.get(v)?.initials || v).join('+') || '—';

                return `
                  <div class="lcard3 lesson-row ${collapsed ? 'is-collapsed' : ''} ${isCancelled ? 'is-cancelled-day' : isEmpty ? 'is-empty-slot' : ''} ${isMoved ? 'has-moved' : ''} ${!isCancelled ? 'lesson-drop-target' : ''}"
                       data-lid="${escapeHtml(les.id)}"
                       data-wk="${wkNum || ''}">
                    <!-- KOMPAKT 1-LINJES BAR -->
                    <div class="lcard3-summary-bar" data-toggle-lid="${escapeHtml(les.id)}" title="Klik for at folde dagen ud (eller slip et trukket emne her)">
                      ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                      <span class="lcard3-chevron">▸</span>
                      <span class="lcard2-wk sum-wk">${wkNum ? `U${wkNum}` : '—'}</span>
                      <span class="lcard2-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                      <span class="sum-dt ${isCancelled ? 'is-struck' : ''}">${escapeHtml(formatDanishDate(les.date))} · ${escapeHtml(les.time || '')}</span>
                      <span class="chip sum-inits">${escapeHtml(compactInits)}</span>
                      ${isCancelled ? `
                        <span class="badge badge-bad">🚫 AFLYST</span>
                        <span class="sum-title is-cancelled-txt">
                          ${escapeHtml(cancelDisplayReason)}${!isEmpty && les.title ? ` — (Emne på dagen: ${escapeHtml(les.title)})` : ''}
                        </span>
                      ` : `
                        <span class="sum-title ${isEmpty ? 'is-empty' : ''}">
                          ${isEmpty
                            ? '— Tom undervisningsgang (skriv eller træk emne herind) —'
                            : (les.title
                                ? escapeHtml(les.title)
                                : (agendaList.length > 0
                                    ? `📢 Dagsorden: ${escapeHtml(agendaList.map(a => a.title).join(' · '))}`
                                    : '(Uden overskrift)'))}
                        </span>
                        ${agendaList.length > 0 && les.title ? `<span class="badge badge-info" title="${escapeHtml(agendaList.map(a => a.title).join(' · '))}">📢 +${agendaList.length} pkt.</span>` : ''}
                        ${isMoved ? `<span class="badge badge-info">🔀 Flyttet</span>` : ''}
                        ${les.leadUpSource ? `<span class="badge" style="background:#ede9fe;color:#5b21b6;" title="Leder op til ${escapeHtml(les.leadUpSource.label)}">${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))}</span>` : (linkedChk ? `<span class="badge badge-ok" title="Opfylder punkt på Kalendertjeklisten">👌 Tjekliste ✓</span>` : '')}
                        <span class="badge sum-links-badge ${lesLinks.length > 0 ? '' : 'hidden'}" style="background:#e0f2fe;color:#0369a1;" title="Tilknyttede links til timen">🔗 ${lesLinks.length}</span>
                        ${songItems.length > 0 ? `<span class="badge" style="background:#fef9c3;color:#854d0e;">🎵 ${songItems.length}</span>` : ''}
                        ${!isEmpty ? `
                          <span class="status-pill ${st.cls} sum-status">${st.label}</span>
                        ` : ''}
                        <span class="badge badge-neutral sum-ubak">${les.ubakPct ?? offering.ubakPct}% UBAK</span>
                      `}
                    </div>

                    <!-- ENKEL, ROLIG 1-SPALTET DAGSPLAN (Nul visuel støj — indstillinger åbnes kun ved klik på dato/⚙️) -->
                    <div class="lcard3-expanded daycard-simple">
                      <div class="daycard-head">
                        <div class="daycard-head-left">
                          ${!isCancelled && !isEmpty ? `<span class="les-drag-handle" draggable="true" data-drag-lid="${escapeHtml(les.id)}" title="Træk emnet til en anden dato eller over på Bænken">⠿</span>` : ''}
                          <button type="button" class="lcard3-fold-btn" data-toggle-lid="${escapeHtml(les.id)}" title="Fold sammen til 1 linje">▾</button>
                          <span class="lcard2-wk les-wk-badge">${wkNum ? `U${wkNum}` : '—'}</span>
                          <button type="button" class="daycard-dt-pill btn-toggle-daycard-meta ${isCancelled ? 'is-struck' : ''}" title="Klik for at rette dato, tidspunkt, lærer eller UBAK">
                            <strong class="daycard-dt-txt">${escapeHtml(formatDanishDate(les.date))}</strong>
                            <span class="daycard-time-txt">${escapeHtml(les.time || '')}</span>
                          </button>
                          <span class="daycard-idx">${isCancelled ? '🚫' : `#${entry.idx}`}</span>
                          <button type="button" class="chip daycard-inits-pill btn-toggle-daycard-meta" title="Underviser på timen (klik for at ændre)">${escapeHtml(compactInits)}</button>
                          ${isMoved ? `<span class="badge badge-info" title="${escapeHtml(alert.text)}">🔀 Flyttet</span>` : ''}
                          ${les.leadUpSource ? `
                            <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;font-size:.72rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(les.leadUpSource.kind)}" data-lid="${escapeHtml(les.leadUpSource.id)}" data-lgrp="${escapeHtml(les.leadUpSource.group || '')}" title="Åbn ${escapeHtml(les.leadUpSource.label)}">
                              ${escapeHtml(les.leadUpSource.icon || '🔗')} Optakt: ${escapeHtml(les.leadUpSource.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                            </button>
                          ` : (linkedChk ? `<span class="badge badge-ok" title="Koblet til Kalendertjeklisten">👌 Tjekliste ✓</span>` : '')}
                        </div>

                        <div class="daycard-head-right">
                          ${!isCancelled ? `
                            <div class="daycard-hover-tools">
                              <button type="button" class="daycard-tool-btn btn-toggle-les-links ${lesLinks.length > 0 ? 'has-links' : ''}" data-lid="${escapeHtml(les.id)}" title="Links til timen">🔗${lesLinks.length > 0 ? ` ${lesLinks.length}` : ''}</button>
                              ${!isEmpty ? `
                                <button type="button" class="daycard-tool-btn btn-lesson-to-story" data-lid="${escapeHtml(les.id)}" title="Opret praksisfortælling ud fra denne lektion (med din forfatter-signatur og dato)">📖</button>
                                <button type="button" class="daycard-tool-btn btn-move-lesson" data-lid="${escapeHtml(les.id)}" title="Flyt, byt eller skub emnet til en anden dato">⇄</button>
                                <button type="button" class="daycard-tool-btn btn-bench-lesson" data-lid="${escapeHtml(les.id)}" title="Læg emnet på bænken">🪑</button>
                              ` : ''}
                              <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Dato, tid, UBAK, vikar & aflysning">⚙️</button>
                            </div>
                            ${(!isEmpty || offering.group === 'faelles') ? `
                              <button type="button" class="status-pill ${st.cls} btn-cycle-status" data-lid="${escapeHtml(les.id)}" title="Klik for at skifte status (Idé / Forespurgt / Bekræftet)">${st.label}</button>
                            ` : ''}
                          ` : `
                            <button type="button" class="daycard-tool-btn btn-toggle-daycard-meta" title="Indstillinger for dagen">⚙️</button>
                          `}
                        </div>
                      </div>

                      <!-- SAMMENFOLDET DETALJE-SKUF (Dato, Tid, Lærer, UBAK-%, Aflys & Slet — vises kun ved klik på dato/⚙️) -->
                      <div class="daycard-meta-drawer hidden">
                        <div class="lcard3-dt-inline ${isCancelled ? 'is-struck-inputs' : ''}">
                          <span class="weekday-pill les-weekday-pill">${escapeHtml(getDanishWeekdayShort(les.date))}</span>
                          <input type="date" class="les-date" value="${escapeHtml(les.date)}" />
                          <input type="text" class="les-time" value="${escapeHtml(les.time)}" placeholder="10:20-11:50" />
                        </div>

                        <div class="init-picker" data-lid="${escapeHtml(les.id)}">
                          ${courseTeachers.map(t => {
                            const on = activeList.includes(t.id) || activeList.includes(t.initials);
                            return `<button type="button" class="init-chip ${on ? 'is-on' : ''}" data-val="${escapeHtml(t.id)}" title="${escapeHtml(t.name)}">${escapeHtml(t.initials)}</button>`;
                          }).join('')}
                          <button type="button" class="init-plus-btn ${extraInits ? 'hidden' : ''}" title="Tilføj ekstra initialer / vikar">+</button>
                          <input type="text" class="les-extra-inits ${extraInits ? '' : 'hidden'}" value="${escapeHtml(extraInits)}" placeholder="EL, SB" title="Ekstra initialer" />
                        </div>

                        <label class="lcard3-ubak-inline" title="UBAK-% for denne undervisningsgang">
                          <span>UBAK</span>
                          <input type="number" class="les-ubak" min="0" max="100" value="${les.ubakPct ?? offering.ubakPct}" />
                          <span>%</span>
                        </label>

                        <div style="display:flex;align-items:center;gap:.35rem;margin-left:auto;">
                          ${isAutoCancel ? `
                            <span class="cancel-toggle-btn is-auto-cancelled" title="${escapeHtml(alert.text)}">🚫 Skema-aflyst</span>
                            <button type="button" class="btn-link-tiny btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">
                              ${les.ignoreAutoCancel ? '↺ Følg skema' : '✓ Gennemfør alligevel'}
                            </button>
                          ` : `
                            <button type="button" class="cancel-toggle-btn ${isManualCancel ? 'is-active' : ''} btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">
                              ${isManualCancel ? '🚫 Aflyst ↺' : '🚫 Aflys dag'}
                            </button>
                          `}
                          <button type="button" class="btn-icon-subtle btn-del-lesson" title="Fjern selve datoen fra listen">🗑 Fjern</button>
                        </div>
                      </div>

                      <div class="daycard-body">
                        ${isCancelled ? `
                          <div class="cancelled-day-banner">
                            <div class="cdb-top">
                              <span>🚫 <strong>${isAutoCancel ? escapeHtml(alert.text) : 'Undervisningsdagen er markeret som aflyst'}</strong></span>
                              <div class="cdb-rescue">
                                ${!isAutoCancel ? `<button type="button" class="btn btn-sm btn-outline btn-toggle-cancel-day" data-lid="${escapeHtml(les.id)}">↺ Genaktivér dag</button>` : `<button type="button" class="btn btn-sm btn-outline btn-toggle-ignore-autocancel" data-lid="${escapeHtml(les.id)}">✓ Gennemfør alligevel</button>`}
                                ${!isEmpty ? `
                                  <button type="button" class="btn btn-sm btn-outline btn-bench-lesson" data-lid="${escapeHtml(les.id)}">🪑 Til bænken</button>
                                  <button type="button" class="btn btn-sm btn-outline btn-push-from-cancelled" data-lid="${escapeHtml(les.id)}">⤵ Skub til næste dato</button>
                                ` : ''}
                              </div>
                            </div>
                            ${isManualCancel ? `
                              <input type="text" class="les-cancel-reason full-w" value="${escapeHtml(les.cancelReason || '')}" placeholder="Kort årsag til aflysning (valgfrit)..." />
                            ` : ''}
                          </div>
                        ` : ''}

                        ${!isCancelled ? `
                          <input type="text" class="les-title daycard-title-inp" value="${escapeHtml(les.title)}" placeholder="${isEmpty ? 'Skriv dagens emne her (eller træk ind fra højre)...' : 'Emne / overskrift...'}" />
                        ` : `<input type="hidden" class="les-title" value="${escapeHtml(les.title)}" />`}

                        ${!isCancelled && (agendaList.length > 0 || isMeetingCourse) ? `
                          <div class="les-agenda-box">
                            <div class="les-agenda-head">
                              <span class="small" style="font-weight:700;color:#1e40af;">📢 Dagsordens- & orienteringspunkter (${agendaList.length})</span>
                              <button type="button" class="btn-link-tiny btn-add-agenda-item" data-lid="${escapeHtml(les.id)}">+ Tilføj punkt</button>
                            </div>
                            ${agendaList.length > 0 ? `
                              <div class="les-agenda-items">
                                ${agendaList.map(ag => `
                                  <div class="les-agenda-pill">
                                    <span>• <strong>${escapeHtml(ag.title)}</strong></span>
                                    ${ag.source ? `
                                      <button type="button" class="chip chip-btn btn-jump-leadup" style="margin:0;padding:1px 6px;font-size:.7rem;background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;" data-lkind="${escapeHtml(ag.source.kind)}" data-lid="${escapeHtml(ag.source.id)}" data-lgrp="${escapeHtml(ag.source.group || '')}">
                                        ${escapeHtml(ag.source.icon || '🔗')} ${escapeHtml(ag.source.label.replace(/^Uge\s*\d+\s*[—–-]\s*/i, ''))} ↗
                                      </button>
                                    ` : ''}
                                    <button type="button" class="les-link-remove btn-del-agenda-item" data-lid="${escapeHtml(les.id)}" data-agid="${escapeHtml(ag.id)}" title="Fjern punkt fra dagsorden">×</button>
                                  </div>
                                `).join('')}
                              </div>
                            ` : `<div class="small muted">Ingen orienteringspunkter sat på denne dato endnu.</div>`}
                          </div>
                        ` : ''}

                        ${!isCancelled ? `
                          <textarea class="les-content full-w daycard-desc-inp" rows="${(les.content || '').trim() ? 2 : 1}" placeholder="Kort beskrivelse, noter eller UBAK-vinkel (valgfrit)...">${escapeHtml(les.content || '')}</textarea>
                        ` : `<textarea class="les-content hidden">${escapeHtml(les.content || '')}</textarea>`}

                        ${!isCancelled ? `
                          <div class="les-links-box ${lesLinks.length > 0 ? '' : 'hidden'}" data-links-box="${escapeHtml(les.id)}">
                            <input type="hidden" class="les-links-data" value="${escapeHtml(JSON.stringify(lesLinks))}" />
                            <div class="les-links-chips">${renderLessonLinksChipsHtml(lesLinks)}</div>
                            <div class="les-link-adder hidden">
                              <input type="url" class="les-link-url-inp" placeholder="Indsæt URL (fx https://youtube.com/... eller Google Slides)..." />
                              <input type="text" class="les-link-lbl-inp" placeholder="Kort tekst (valgfrit)" />
                              <button type="button" class="btn btn-sm btn-primary btn-add-les-link">Tilføj</button>
                              <button type="button" class="btn btn-sm btn-outline btn-cancel-les-link">✕</button>
                            </div>
                          </div>
                        ` : ''}

                        ${showSongs && !isCancelled ? renderMultiSongPickerHtml({
                          pickerId: `msong-${les.id}`,
                          songsString: les.songs || '',
                          editionLabel: activeBookName
                        }) : ''}
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
            ${sidePanelHtml}
          </div>`;
        })()}

        <div style="margin-top:.85rem;display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;">
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-lesson">+ Tilføj dato-gang</button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-bench">+ Ny idé på bænken 🪑</button>
            ${activeLessons.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="btn-refresh-empty-dates" title="Genberegner tomme datoer ud fra skemaet (bevarer alle udfyldte emner)">↻ Ryd & opdatér tomme datoer fra skema</button>` : ''}
          </div>
          ${activeSideTab !== 'bench' ? `
            <button type="button" class="btn btn-sm btn-outline btn-toggle-sp bench-drop-zone" data-sp-tab="bench">
              🪑 Åbn Bænken sideordnet (${benchedLessons.length} emner) ↗
            </button>
          ` : ''}
        </div>

        ${showSongs ? `
          <details class="songlog-box" ${allSongs.length > 0 ? 'open' : ''} style="margin-top:1rem;" id="course-songlog-details">
            <summary class="small" style="font-weight:700;cursor:pointer;">🎵 Samlet sanglog for ${escapeHtml(offering.title)} (<span id="course-songlog-count">${allSongs.length}</span> sange noteret)</summary>
            <div class="chip-wrap" style="margin-top:.5rem;" id="course-songlog-chips">
              ${allSongs.length > 0
                ? allSongs.map(s => `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`).join('')
                : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>'}
            </div>
          </details>
        ` : ''}

        ${archivedLessons.length > 0 ? `
          <details style="margin-top:1rem;">
            <summary class="small muted">Arkiverede datoer/emner (${archivedLessons.length}) — klik for at gendanne</summary>
            <ul class="archived-list">
              ${archivedLessons.map(l => `
                <li>
                  <span>${escapeHtml(l.date || 'Bænk-emne')} — ${escapeHtml(l.title || '(Tom dato)')}</span>
                  <button class="btn btn-sm btn-outline btn-restore-lesson" data-lid="${escapeHtml(l.id)}">Gendan</button>
                </li>
              `).join('')}
            </ul>
          </details>
        ` : ''}
      </section>

      <!-- 4. OVERVEJELSER OM FAGET & UBAK -->
      <section class="card course-section">
        ${createRichEditorHtml('rte-ubak', 'Overvejelser om faget & Eksempler på UBAK', 'Livsoplysning, folkelig oplysning og demokratisk dannelse', offering.ubakExamples, 'Klik her for at skrive om UBAK-perspektiverne i faget...')}
      </section>

      <!-- 4B. PRAKSISFORTÆLLINGER (FLERE SELVSTÆNDIGE FORTÆLLINGER MED FORFATTER & DATO) -->
      ${(() => {
        const stories = getNormalizedPracticeStories(offering, store.state.teachers);
        const activeTeachers = [
          ...store.state.teachers.filter(t => !t.archived && (offering.teachers || []).includes(t.id)),
          ...store.state.teachers.filter(t => !t.archived && !(offering.teachers || []).includes(t.id))
        ];
        return `
          <section class="card course-section" id="practice-stories-section">
            <div class="section-head" style="margin-bottom:.75rem;">
              <div>
                <h2 style="margin:0;">📖 Praksisfortællinger (${stories.length})</h2>
                <p class="muted small" style="margin:.18rem 0 0;">Konkrete eksempler fra undervisningen hvor UBAK er i spil — hver fortælling har sit eget kort med forfatter og dato (du kan også klikke <strong>📖</strong> på en lektion i planen ovenfor).</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="btn-add-practice-story">+ Ny praksisfortælling</button>
            </div>

            ${stories.length === 0 ? `
              <div class="empty-box" style="padding:1rem;">
                Ingen praksisfortællinger tilføjet endnu. Klik <strong>+ Ny praksisfortælling</strong> (eller klik <strong>📖</strong> ud for en undervisningsgang i lektionsplanen) for at tilføje et eksempel.
              </div>
            ` : `
              <div class="pstories-stack">
                ${stories.map((st, sIdx) => `
                  <div class="pstory-card" data-psid="${escapeHtml(st.id)}">
                    <div class="pstory-head">
                      <span class="badge badge-info">#${sIdx + 1}</span>
                      <input type="text" class="pstory-title-inp is-clean-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.title)}" placeholder="Overskrift på praksisfortælling (fx 'Kommunikation og udstråling på banen')..." />
                      <div class="pstory-meta-controls">
                        <select class="pstory-author-sel" data-psid="${escapeHtml(st.id)}" title="Skrevet af (underviser)">
                          <option value="">— Vælg forfatter —</option>
                          ${activeTeachers.map(t => `<option value="${escapeHtml(t.id)}" ${st.authorId === t.id ? 'selected' : ''}>✍️ ${escapeHtml(t.name)} (${escapeHtml(t.initials)})</option>`).join('')}
                        </select>
                        <input type="date" class="pstory-date-inp" data-psid="${escapeHtml(st.id)}" value="${escapeHtml(st.date || '')}" title="Dato for praksisfortællingen" />
                        <button type="button" class="btn-icon-subtle btn-del-pstory" data-psid="${escapeHtml(st.id)}" title="Fjern denne praksisfortælling">🗑</button>
                      </div>
                    </div>
                    <div class="pstory-body">
                      ${createRichEditorHtml(`rte-pstory-${st.id}`, '', '', st.content, 'Klik her for at beskrive undervisningsgangen, refleksionen og hvordan UBAK kom i spil...')}
                    </div>
                  </div>
                `).join('')}
              </div>
            `}
          </section>
        `;
      })()}

      <!-- 5. INTERNE ARBEJDSNOTER & IDÉBANK (KOMMER IKKE MED I OFFICIEL PDF) -->
      <details class="card collapsible-card internal-notes-card">
        <summary class="collapsible-summary">
          <div class="summary-left">
            <span class="summary-title">🔒 Interne arbejdsnoter, øvelsesbank & huskeliste</span>
            <span class="badge badge-neutral">Kommer ikke med i officiel PDF</span>
            <span class="small muted">${offering.internalNotes ? 'Indeholder noter fra tidligere plan' : 'Private lærernoter, WOD-bank, udstyr, lokaler m.m.'}</span>
          </div>
          <span class="summary-toggle-label">Vis / Rediger ▾</span>
        </summary>
        <div class="collapsible-body">
          <textarea id="course-internal-notes" rows="6" class="full-w" placeholder="Skriv interne arbejdsnoter, øvelsesbanker, huskesedler eller erfaringer (udelades automatisk fra officiel PDF)...">${escapeHtml(offering.internalNotes || '')}</textarea>
        </div>
      </details>
    </div>

    <!-- Flyt / Byt / Skub emne Modal -->
    <div id="move-lesson-modal" class="modal hidden">
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">⇄ Flyt, byt eller skub emne</h2>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-move" title="Luk">✕</button>
        </div>
        <div id="move-lesson-body"></div>
      </div>
    </div>

    <!-- Tabel-eksport & Paste-import modal -->
    ${renderTableIoModalHtml(offering)}

    <!-- Sikker valgboks når man trækker et nyt emne ind oven i en allerede planlagt dato -->
    <div id="occupied-drop-modal" class="modal hidden">
      <div class="modal-card" style="max-width:520px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">🛡️ Datoen har allerede et planlagt emne</h2>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-occ-drop" title="Luk">✕</button>
        </div>
        <div id="occupied-drop-body"></div>
      </div>
    </div>

    <!-- Versionshistorik, Audit-trail & Låste Gendannelsespunkter modal -->
    <div id="history-modal" class="modal hidden">
      <div class="modal-card" style="max-width:710px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">🕒 Versioner & Ændringsspor — ${escapeHtml(offering.title)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Backups gemmes <strong>kun når der har været reelle ændringer</strong> (1 automatisk dags-backup pr. redigeringsdag + seneste trin). Låste versioner (<strong>📌</strong>) bevares mod udskiftning.
            </p>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-history" title="Luk">✕</button>
        </div>

        <div class="history-trail-box">
          <div>
            <strong>✍️ Sidste ændring i lektionsplanen:</strong>
            ${escapeHtml(formatUserDisplay(offering.lessonsUpdatedBy || offering.updatedBy, offering.lessonsUpdatedByName || offering.updatedByName, offering.lessonsUpdatedByInitials || offering.updatedByInitials, tMap))}
            · ${new Date(offering.lessonsUpdatedAt || offering.updatedAt).toLocaleString('da-DK')}
            ${offering.lessonsLastAction ? `<span class="muted">(${escapeHtml(offering.lessonsLastAction)})</span>` : ''}
          </div>
        </div>

        <form id="create-checkpoint-form" class="inline-form" style="margin-bottom:.85rem;padding:.6rem .75rem;background:#f8fafc;border:1px solid var(--border);border-radius:8px;">
          <input type="text" name="label" placeholder="Navngiv version (fx 'Før omrokering af uge 4–8' eller 'Godkendt kladde')..." style="flex:1;min-width:210px;" />
          <button type="submit" class="btn btn-primary btn-sm">📌 Gem låst version nu</button>
        </form>

        <div class="rev-list" style="max-height:52vh;overflow-y:auto;">
          ${(offering.revisions || []).length === 0 ? '<p class="muted">Ingen gemte backups endnu — første backup oprettes automatisk, så snart du foretager en ændring.</p>' : offering.revisions.map(r => {
            const snapLessons = r.snapshot?.lessons || [];
            const activeSnap = snapLessons.filter(l => !l.archived && !l.benched && !l.cancelled);
            const filledSnap = activeSnap.filter(l => Boolean((l.title || '').trim() || (l.content || '').trim()));
            const benchSnap = snapLessons.filter(l => !l.archived && l.benched);
            const whoDisplay = formatUserDisplay(r.user, r.userName, r.userInitials, tMap);
            const kindBadge = r.pinned
              ? '<span class="badge badge-info">📌 Låst version</span>'
              : r.kind === 'daily'
                ? '<span class="badge badge-ok">📅 Dags-backup</span>'
                : '<span class="badge badge-neutral">🕒 Auto</span>';
            return `
              <div class="rev-row ${r.pinned ? 'is-pinned-rev' : ''}">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
                    ${kindBadge}
                    <strong>${new Date(r.timestamp).toLocaleString('da-DK')}</strong>
                    <span class="chip" style="margin:0;font-size:.73rem;">Af: <strong>${escapeHtml(whoDisplay)}</strong></span>
                    <span class="chip" style="margin:0;font-size:.72rem;">${filledSnap.length}/${activeSnap.length} med emne${benchSnap.length ? ` · ${benchSnap.length} bænk` : ''}</span>
                  </div>
                  <div style="margin-top:3px;font-size:.86rem;">${escapeHtml(r.note)}</div>
                </div>
                <div style="display:flex;gap:.35rem;align-items:center;flex-shrink:0;">
                  <button type="button" class="btn btn-sm btn-outline btn-pin-rev" data-rid="${escapeHtml(r.id)}" title="${r.pinned ? 'Fjern lås' : 'Lås denne version'}">${r.pinned ? '🔓' : '📌'}</button>
                  <button type="button" class="btn btn-sm btn-primary btn-restore-rev" data-rid="${escapeHtml(r.id)}">↺ Gendan</button>
                  <button type="button" class="btn-icon-subtle btn-del-rev" data-rid="${escapeHtml(r.id)}" title="Slet version">×</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;

  const savePracticeStoriesList = async (nextStories, note = 'Opdaterede praksisfortællinger', silent = true) => {
    const legacyHtml = serializePracticeStoriesToLegacyHtml(nextStories);
    await store.autoSaveOffering(offering.id, {
      practiceStories: nextStories,
      practiceStory: legacyHtml
    }, note, silent);
  };

  // Click-to-Edit Auto-gem (Formål, Kort fagbeskrivelse, UBAK & individuelle Praksisfortællinger)
  bindRichEditors(container, (rteId, htmlVal) => {
    if (rteId === 'rte-purpose' || rteId === 'rte-description') {
      const curSplit = getSplitPurposeAndDescription(getFreshOffering());
      const nextPurpose = rteId === 'rte-purpose' ? htmlVal : curSplit.purpose;
      const nextDesc = rteId === 'rte-description' ? htmlVal : curSplit.description;
      store.autoSaveOffering(offering.id, { purpose: nextPurpose, description: nextDesc }, 'Auto-gemt formål/beskrivelse', true);
      return;
    }
    if (rteId === 'rte-ubak') {
      store.autoSaveOffering(offering.id, { ubakExamples: htmlVal }, 'Auto-gemt UBAK-tekst', true);
      return;
    }
    if (rteId.startsWith('rte-pstory-')) {
      const psId = rteId.replace('rte-pstory-', '');
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const nextStories = curStories.map(s => s.id === psId ? { ...s, content: htmlVal, updatedAt: new Date().toISOString() } : s);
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

  container.querySelectorAll('.pstory-title-inp').forEach(inp => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map(s => s.id === psId ? { ...s, title: inp.value.trim() || s.title, updatedAt: new Date().toISOString() } : s);
      savePracticeStoriesList(next, 'Opdaterede titel på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-author-sel').forEach(sel => {
    sel.addEventListener('change', () => {
      const psId = sel.dataset.psid;
      const chosen = tMap.get(sel.value);
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map(s => s.id === psId ? {
        ...s,
        authorId: chosen?.id || '',
        authorName: chosen?.name || '',
        authorInitials: chosen?.initials || '',
        updatedAt: new Date().toISOString()
      } : s);
      savePracticeStoriesList(next, 'Skiftede forfatter på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.pstory-date-inp').forEach(inp => {
    inp.addEventListener('change', () => {
      const psId = inp.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const next = curStories.map(s => s.id === psId ? { ...s, date: inp.value, updatedAt: new Date().toISOString() } : s);
      savePracticeStoriesList(next, 'Skiftede dato på praksisfortælling', true);
    });
  });

  container.querySelectorAll('.btn-del-pstory').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Vil du fjerne denne praksisfortælling?')) return;
      flushAllPendingSaves();
      const psId = btn.dataset.psid;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      await savePracticeStoriesList(curStories.filter(s => s.id !== psId), 'Slettede praksisfortælling', false);
      showToast('Praksisfortælling fjernet');
    });
  });

  // Løft en lektion direkte ned som en ny Praksisfortælling (med lærer & lektionsdato forudfyldt!)
  container.querySelectorAll('.btn-lesson-to-story').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const les = (getFreshOffering().lessons || []).find(l => l.id === lid);
      if (!les) return;
      const curStories = getNormalizedPracticeStories(getFreshOffering(), store.state.teachers);
      const lesAuthorId = (Array.isArray(les.teachers) && les.teachers[0]) || les.teacher || store.currentUser?.id || '';
      const authorObj = tMap.get(lesAuthorId) || store.currentUser;
      const paraHtml = (les.content || '').trim()
        ? les.content.split(/\n+/).map(ln => `<p>${escapeHtml(ln)}</p>`).join('')
        : `<p>Konkret eksempel fra undervisningen (${escapeHtml(formatDanishDate(les.date))}).</p>`;
      const created = {
        id: `pstory-${Date.now()}`,
        title: les.title ? `Praksisfortælling: ${les.title}` : `Praksisfortælling (${formatDanishDate(les.date)})`,
        content: paraHtml,
        authorId: authorObj?.id || '',
        authorName: authorObj?.name || '',
        authorInitials: authorObj?.initials || '',
        date: les.date || new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString()
      };
      await savePracticeStoriesList([...curStories, created], `Oprettede praksisfortælling fra lektionen "${les.title || les.date}"`, false);
      showToast('📖 Lektionen er tilføjet under Praksisfortællinger nederst på siden!');
      setTimeout(() => {
        container.querySelector('#practice-stories-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    });
  });

  // Auto-gem stamdata
  const metaForm = container.querySelector('#course-meta-form');
  metaForm?.addEventListener('change', () => {
    const fd = new FormData(metaForm);
    store.autoSaveOffering(offering.id, {
      title: fd.get('title').trim(),
      group: fd.get('group'),
      periodId: fd.get('periodId'),
      scheduleBlockTitle: fd.get('scheduleBlockTitle') || offering.scheduleBlockTitle || (fd.get('group') === 'faelles' ? fd.get('title').trim() : ''),
      language: fd.get('language'),
      plannedHours: Number(fd.get('plannedHours') || 0),
      ubakPct: Number(fd.get('ubakPct') || 0),
      useLessonAvgUbak: fd.get('useLessonAvgUbak') === 'on',
      enableSongLog: fd.get('enableSongLog') === 'on',
      teachers: fd.getAll('teachers')
    }, 'Opdateret stamdata', false);
  });

  container.querySelector('#btn-toggle-fold-all')?.addEventListener('click', (e) => {
    filterState.allCollapsed = !filterState.allCollapsed;
    filterState.explicitCollapsedMap.clear();
    container.querySelectorAll('.lcard3').forEach(c => {
      if (filterState.allCollapsed) {
        c.classList.add('is-collapsed');
      } else {
        c.classList.toggle('is-collapsed', c.classList.contains('is-cancelled-day'));
      }
    });
    e.currentTarget.textContent = filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle';
  });

  const bindMoreDropdown = (btnSel, dropSel, wrapSel) => {
    const btn = container.querySelector(btnSel);
    const drop = container.querySelector(dropSel);
    const wrap = container.querySelector(wrapSel);
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      drop?.classList.toggle('hidden');
    });
    drop?.querySelectorAll('.more-menu-item').forEach(item => {
      item.addEventListener('click', () => drop.classList.add('hidden'));
    });
    document.addEventListener('click', (e) => {
      if (drop && !drop.classList.contains('hidden') && wrap && !wrap.contains(e.target)) {
        drop.classList.add('hidden');
      }
    });
  };
  bindMoreDropdown('#btn-lesson-more-menu', '#lesson-more-dropdown', '#les-more-wrap');
  bindMoreDropdown('#btn-course-top-more', '#course-top-more-dropdown', '#course-top-more-wrap');

  container.querySelectorAll('.btn-toggle-daycard-meta').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const row = btn.closest('.lesson-row');
      const drawer = row?.querySelector('.daycard-meta-drawer');
      drawer?.classList.toggle('hidden');
    });
  });

  container.querySelectorAll('.daycard-desc-inp').forEach(ta => {
    ta.addEventListener('focus', () => { if (ta.rows < 2) ta.rows = 2; });
    ta.addEventListener('blur', () => { if (!ta.value.trim()) ta.rows = 1; });
  });

  container.querySelectorAll('[data-toggle-lid]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const lid = el.dataset.toggleLid;
      const card = container.querySelector(`.lcard3[data-lid="${lid}"]`);
      if (!card) return;
      const nextCollapsed = !card.classList.contains('is-collapsed');
      filterState.explicitCollapsedMap.set(lid, nextCollapsed);
      card.classList.toggle('is-collapsed', nextCollapsed);
    });
  });

  // Auto-gem lektioner + live opdatering af summary & sanglog
  let lesTimer = null;
  let lesDirty = false;
  const getFreshOffering = () => store.getSemester().offerings.find(o => o.id === offering.id) || offering;

  const refreshBottomSonglogDom = () => {
    const chipsBox = container.querySelector('#course-songlog-chips');
    const countSpan = container.querySelector('#course-songlog-count');
    if (!chipsBox || !countSpan) return;
    const items = [];
    container.querySelectorAll('.lesson-row:not(.is-cancelled-day)').forEach(row => {
      const dVal = row.querySelector('.les-date')?.value || '';
      const wk = getIsoWeekNumber(dVal);
      const sVal = row.querySelector('.les-songs')?.value || '';
      parseSongsList(sVal).forEach(song => items.push({ date: dVal, week: wk, song }));
    });
    countSpan.textContent = String(items.length);
    chipsBox.innerHTML = items.length > 0
      ? items.map(s => `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`).join('')
      : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>';
  };

  const syncCardSummaryDom = (row) => {
    const dVal = row.querySelector('.les-date')?.value || '';
    const tVal = row.querySelector('.les-time')?.value || '';
    const titleVal = row.querySelector('.les-title')?.value?.trim() || '';
    const contentVal = row.querySelector('.les-content')?.value?.trim() || '';
    const songsVal = row.querySelector('.les-songs')?.value || '';
    let linksArr = [];
    try { linksArr = normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]')); } catch { linksArr = []; }
    const ubakVal = row.querySelector('.les-ubak')?.value || offering.ubakPct;
    const wk = getIsoWeekNumber(dVal);

    row.querySelector('.les-wk-badge').textContent = wk ? `U${wk}` : '—';
    row.querySelector('.sum-wk').textContent = wk ? `U${wk}` : '—';
    row.querySelector('.les-weekday-pill').textContent = getDanishWeekdayShort(dVal);
    row.querySelector('.sum-dt').textContent = `${formatDanishDate(dVal)} · ${tVal}`;
    const dtTxtEl = row.querySelector('.daycard-dt-txt');
    const tmTxtEl = row.querySelector('.daycard-time-txt');
    if (dtTxtEl) dtTxtEl.textContent = formatDanishDate(dVal);
    if (tmTxtEl) tmTxtEl.textContent = tVal;

    if (!row.classList.contains('is-cancelled-day')) {
      const sumTitle = row.querySelector('.sum-title');
      const emptyNow = !titleVal && !contentVal && parseSongsList(songsVal).length === 0 && linksArr.length === 0;
      const sumLinksBadge = row.querySelector('.sum-links-badge');
      if (sumLinksBadge) {
        sumLinksBadge.textContent = `🔗 ${linksArr.length}`;
        sumLinksBadge.classList.toggle('hidden', linksArr.length === 0);
      }
      row.classList.toggle('is-empty-slot', emptyNow);
      if (sumTitle) {
        sumTitle.textContent = emptyNow ? '— Tom undervisningsgang (intet emne valgt endnu) —' : (titleVal || '(Uden overskrift)');
        sumTitle.classList.toggle('is-empty', emptyNow);
      }
      const sumUbak = row.querySelector('.sum-ubak');
      if (sumUbak) sumUbak.textContent = `${ubakVal}% UBAK`;
    }
  };

  const persistLessonsSilent = () => {
    clearTimeout(lesTimer);
    lesDirty = false;
    if (!document.body.contains(container)) return;
    const rows = container.querySelectorAll('.lesson-row');
    if (rows.length === 0) return;
    const updatedMap = new Map();
    rows.forEach(row => {
      const songsEl = row.querySelector('.les-songs');
      const linksEl = row.querySelector('.les-links-data');
      let parsedLinks = undefined;
      if (linksEl) {
        try { parsedLinks = normalizeLessonLinks(JSON.parse(linksEl.value || '[]')); } catch { parsedLinks = []; }
      }
      const reasonEl = row.querySelector('.les-cancel-reason');
      const selectedChips = [...row.querySelectorAll('.init-chip.is-on')].map(b => b.dataset.val);
      const extraRaw = (row.querySelector('.les-extra-inits')?.value || '').trim();
      const extraList = extraRaw ? extraRaw.split(/[,/\s+]+/).map(s => s.trim().toUpperCase()).filter(Boolean) : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])];
      updatedMap.set(row.dataset.lid, {
        date: row.querySelector('.les-date').value,
        time: row.querySelector('.les-time').value,
        teacher: mergedTeachers[0] || '',
        teachers: mergedTeachers,
        ubakPct: Number(row.querySelector('.les-ubak').value || 0),
        title: row.querySelector('.les-title').value,
        content: row.querySelector('.les-content').value,
        ...(songsEl ? { songs: songsEl.value } : {}),
        ...(parsedLinks !== undefined ? { links: parsedLinks } : {}),
        ...(reasonEl ? { cancelReason: reasonEl.value } : {})
      });
    });
    const curOff = getFreshOffering();
    const nextLessons = (curOff.lessons || []).map(l =>
      updatedMap.has(l.id) ? { ...l, ...updatedMap.get(l.id) } : l
    );
    store.autoSaveOffering(offering.id, { lessons: nextLessons }, 'Opdateret lektionsplan', true);
    const updatedOff = getFreshOffering();
    const whoEl = container.querySelector('#les-audit-who');
    const whenEl = container.querySelector('#les-audit-when');
    const cntEl = container.querySelector('#les-rev-count');
    if (whoEl && updatedOff.lessonsUpdatedAt) {
      whoEl.textContent = formatUserDisplay(updatedOff.lessonsUpdatedBy, updatedOff.lessonsUpdatedByName, updatedOff.lessonsUpdatedByInitials, tMap);
    }
    if (whenEl && updatedOff.lessonsUpdatedAt) {
      whenEl.textContent = new Date(updatedOff.lessonsUpdatedAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }
    if (cntEl) {
      cntEl.textContent = String((updatedOff.revisions || []).length);
    }
  };

  registerPendingFlush(() => {
    if (lesDirty) persistLessonsSilent();
  });

  // Multi-Sangvælger binding (tilføj så mange sange pr. begivenhed som man ønsker!)
  bindMultiSongPickers(
    container,
    () => store.getSettings().customSongs || [],
    (_newStr, _arr, pickerEl) => {
      const row = pickerEl.closest('.lesson-row');
      if (row) syncCardSummaryDom(row);
      persistLessonsSilent();
      refreshBottomSonglogDom();
    }
  );


  const updateRowLinks = (row, nextLinks) => {
    const clean = normalizeLessonLinks(nextLinks);
    const hiddenInp = row.querySelector('.les-links-data');
    const chipsDiv = row.querySelector('.les-links-chips');
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');

    if (hiddenInp) hiddenInp.value = JSON.stringify(clean);
    if (chipsDiv) chipsDiv.innerHTML = renderLessonLinksChipsHtml(clean);
    if (toggleBtn) {
      toggleBtn.innerHTML = clean.length > 0 ? `🔗 ${clean.length}` : '🔗';
      toggleBtn.classList.toggle('has-links', clean.length > 0);
    }
    if (box) {
      const adderOpen = adder && !adder.classList.contains('hidden');
      box.classList.toggle('hidden', clean.length === 0 && !adderOpen);
    }
    syncCardSummaryDom(row);
    persistLessonsSilent();
  };

  container.querySelectorAll('.lesson-row').forEach(row => {
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const urlInp = row.querySelector('.les-link-url-inp');
    const lblInp = row.querySelector('.les-link-lbl-inp');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');
    if (!box || !adder || !urlInp) return;

    const readLinks = () => {
      try { return normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]')); } catch { return []; }
    };

    const openAdder = () => {
      box.classList.remove('hidden');
      adder.classList.remove('hidden');
      urlInp.focus();
    };

    const closeAdder = () => {
      adder.classList.add('hidden');
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      if (readLinks().length === 0) box.classList.add('hidden');
    };

    const commitNewLink = () => {
      let rawUrl = urlInp.value.trim();
      if (!rawUrl) return;
      if (!/^https?:\/\//i.test(rawUrl) && !/^mailto:/i.test(rawUrl)) {
        rawUrl = `https://${rawUrl}`;
      }
      const label = (lblInp?.value || '').trim() || deriveLinkLabel(rawUrl);
      const next = [...readLinks(), { url: rawUrl, label }];
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      adder.classList.add('hidden');
      updateRowLinks(row, next);
      showToast(`🔗 Link "${label}" tilføjet til timen`);
    };

    toggleBtn?.addEventListener('click', () => {
      if (adder.classList.contains('hidden')) openAdder();
      else closeAdder();
    });

    row.querySelector('.btn-add-les-link')?.addEventListener('click', commitNewLink);
    row.querySelector('.btn-cancel-les-link')?.addEventListener('click', closeAdder);
    [urlInp, lblInp].forEach(inp => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitNewLink(); }
        if (e.key === 'Escape') { e.preventDefault(); closeAdder(); }
      });
    });

    box.querySelector('.les-links-chips')?.addEventListener('click', (e) => {
      const remBtn = e.target.closest('.les-link-remove');
      if (remBtn) {
        const idx = Number(remBtn.dataset.lidx);
        const next = readLinks().filter((_, i) => i !== idx);
        updateRowLinks(row, next);
        return;
      }
      if (e.target.closest('.les-link-add-more')) {
        openAdder();
      }
    });
  });

  container.querySelectorAll('.lesson-row').forEach(row => {
    row.querySelector('.les-date')?.addEventListener('change', () => {
      // Ved dato-skift genberegnes helligdage/skemaaflysninger fuldt
      persistLessonsSilent();
      renderCourseDetail(container, store, store.getSemester().offerings.find(o => o.id === offering.id), groupFilterKey);
    });
    row.querySelectorAll('input:not(.les-date):not(.msong-search-inp):not(.les-songs):not(.les-links-data):not(.les-link-url-inp):not(.les-link-lbl-inp), select, textarea').forEach(el => {
      el.addEventListener('input', () => {
        lesDirty = true;
        syncCardSummaryDom(row);
        clearTimeout(lesTimer);
        lesTimer = setTimeout(persistLessonsSilent, 550);
      });
      el.addEventListener('change', () => {
        syncCardSummaryDom(row);
        persistLessonsSilent();
      });
    });
  });

  container.querySelectorAll('.btn-toggle-cancel-day').forEach(btn => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const curLessons = getFreshOffering().lessons || [];
      const target = curLessons.find(l => l.id === lid);
      if (!target) return;
      const nextCancelled = !target.cancelled;
      filterState.explicitCollapsedMap.delete(lid);
      const nextLessons = curLessons.map(l =>
        l.id === lid ? { ...l, cancelled: nextCancelled } : l
      );
      await store.upsertLessons(
        offering.id,
        nextLessons,
        nextCancelled ? `Markerede ${target.date} som aflyst` : `Genaktiverede ${target.date}`
      );
      showToast(nextCancelled ? `🚫 ${formatDanishDate(target.date)} er markeret som aflyst` : `✓ ${formatDanishDate(target.date)} er aktiv igen`);
    });
  });

  // Overstyr automatisk skema-aflysning ("Gennemfør undervisning alligevel")
  container.querySelectorAll('.btn-toggle-ignore-autocancel').forEach(btn => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const target = (flushAllPendingSaves(), getFreshOffering().lessons || []).find(l => l.id === lid);
      if (!target) return;
      const nextIgnore = !target.ignoreAutoCancel;
      const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l =>
        l.id === lid ? { ...l, ignoreAutoCancel: nextIgnore } : l
      );
      await store.upsertLessons(offering.id, nextLessons, nextIgnore ? 'Valgte at gennemføre trods skema-aflysning' : 'Følger skema-aflysning igen');
      showToast(nextIgnore ? 'Dagen er sat som aktiv trods skemaændring' : 'Følger skemaets aflysning igen');
    });
  });

  // Hjælpefunktion: skub emne fra en dato fremad kun over AKTIVE (ikke-aflyste) datoer!
  const pushTopicForwardAcrossActiveDates = async (fromLid) => {
    const src = activeLessons.find(l => l.id === fromLid);
    if (!src || isLessonSlotEmpty(src)) return;

    // Byg kæden: [src] + alle efterfølgende IKKE-aflyste datoer i tidsrækkefølge
    const srcPos = activeLessons.findIndex(l => l.id === fromLid);
    const subsequentActive = activeLessons
      .slice(srcPos + 1)
      .filter(l => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));

    const chain = [src, ...subsequentActive];
    const topicsBefore = chain.map(l => ({
      title: l.title || '',
      content: l.content || '',
      songs: l.songs || '',
      links: normalizeLessonLinks(l.links),
      ubakPct: l.ubakPct ?? offering.ubakPct,
      status: l.status || 'ide'
    }));

    const shiftedMap = new Map();
    shiftedMap.set(chain[0].id, { title: '', content: '', songs: '', links: [], ubakPct: offering.ubakPct, status: 'ide' });
    for (let i = 1; i < chain.length; i++) {
      shiftedMap.set(chain[i].id, topicsBefore[i - 1]);
    }

    const overflow = topicsBefore[topicsBefore.length - 1];
    const extraBench = (overflow.title.trim() || overflow.content.trim() || parseSongsList(overflow.songs).length > 0)
      ? [{
          id: `bench-${Date.now()}`, date: '', time: '',
          teacher: '', teachers: [],
          ...overflow, benched: true, archived: false
        }]
      : [];

    const nextLessons = [
      ...(flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => shiftedMap.has(l.id) ? { ...l, ...shiftedMap.get(l.id) } : l),
      ...extraBench
    ];
    await store.upsertLessons(offering.id, nextLessons, `Skubbede emner 1 aktiv dato frem fra ${src.date}`);
    showToast(extraBench.length ? 'Emne skubbet til næste aktive dato (sidste emne lagt trygt på bænken 🪑)' : 'Emne skubbet 1 aktiv dato frem!');
  };

  container.querySelectorAll('.btn-push-from-cancelled').forEach(btn => {
    btn.addEventListener('click', () => pushTopicForwardAcrossActiveDates(btn.dataset.lid));
  });

  container.querySelector('#chk-show-special-weeks')?.addEventListener('change', (e) => {
    filterState.showSpecialInLessons = e.target.checked;
    renderCourseDetail(container, store, offering, groupFilterKey);
  });

  container.querySelectorAll('.init-plus-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.init-picker');
      const inp = wrap.querySelector('.les-extra-inits');
      btn.classList.add('hidden');
      inp.classList.remove('hidden');
      inp.focus();
    });
  });

  container.querySelectorAll('.init-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('is-on');
      const row = chip.closest('.lesson-row');
      if (row) {
        const inits = [...row.querySelectorAll('.init-chip.is-on')].map(c => c.textContent).join('+') || '—';
        const sumInits = row.querySelector('.sum-inits');
        if (sumInits) sumInits.textContent = inits;
        const dcInits = row.querySelector('.daycard-inits-pill');
        if (dcInits) dcInits.textContent = inits;
      }
      persistLessonsSilent();
    });
  });

  // Hurtig A4-udskrift af faget / dagens lektionsplan (inkl. aflysninger)
  container.querySelectorAll('.btn-print-course-trigger').forEach(pBtn => pBtn.addEventListener('click', () => {
    const fmtInits = (l) => {
      const arr = Array.isArray(l.teachers) ? l.teachers : (l.teacher ? [l.teacher] : []);
      return arr.map(v => tMap.get(v)?.initials || v).join(' + ') || '—';
    };
    const w = window.open('', '_blank', 'width=980,height=800');
    if (!w) { showToast('Tillad pop-up vinduer for at udskrive.'); return; }
    w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>${escapeHtml(offering.title)} — Lektionsplan</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; }
        .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
        .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .sheet { max-width: 820px; margin: 16px auto; padding: 0 14px; }
        .hdr { border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
        h1 { margin: 0; font-size: 22px; }
        .meta { font-size: 12px; color: #475569; margin-top: 4px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        th, td { border-bottom: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #475569; }
        .canc-row { background: #fef2f2; color: #7f1d1d; opacity: .75; }
        @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
      </style></head><body>
      <div class="bar no-print"><span>Udskriftsvisning: ${escapeHtml(offering.title)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div>
            <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · ${escapeHtml(sem.title)}</div>
            <h1>${escapeHtml(offering.title)}</h1>
            <div class="meta">${escapeHtml(grp.label)} · ${escapeHtml(periodObj ? periodObj.name : offering.periodId)} · ${nonCancelledLessons.length} aktive gange (${offering.plannedHours} t.) · UBAK: ${effUbak}%</div>
          </div>
          <div class="meta" style="text-align:right;">Udskrevet ${new Date().toLocaleDateString('da-DK')}</div>
        </div>
        <table>
          <thead><tr><th style="width:45px;">Uge</th><th style="width:92px;">Dato</th><th style="width:82px;">Tid</th><th style="width:68px;">Lærere</th><th>Tema, Indhold & Sange</th><th style="width:45px;">UBAK</th></tr></thead>
          <tbody>
            ${activeLessons.map(l => {
              const al = lessonAlerts.get(l.id);
              const isCanc = isLessonEffectivelyCancelled(l, al);
              const cancReason = l.cancelled ? (l.cancelReason || 'Aflyst') : (al?.text || 'Aflyst');
              const sList = parseSongsList(l.songs);
              const lList = normalizeLessonLinks(l.links);
              const agList = Array.isArray(l.agendaItems) ? l.agendaItems : [];
              return `
                <tr class="${isCanc ? 'canc-row' : ''}">
                  <td><strong>U${getIsoWeekNumber(l.date) || ''}</strong></td>
                  <td style="${isCanc ? 'text-decoration:line-through;' : ''}">${escapeHtml(formatDanishDate(l.date))}</td>
                  <td style="${isCanc ? 'text-decoration:line-through;' : ''}">${escapeHtml(l.time)}</td>
                  <td><strong>${escapeHtml(fmtInits(l))}</strong></td>
                  <td>
                    ${isCanc
                      ? `<strong>🚫 AFLYST</strong> — ${escapeHtml(cancReason)}`
                      : `<strong>${escapeHtml(l.title || (agList.length ? 'Fællesmøde / Dagsorden' : '(Tom undervisningsgang)'))}</strong>${agList.length ? `<div style="margin-top:2px;font-size:11px;color:#1e40af;">📢 Punkter: ${agList.map(a => escapeHtml(a.title)).join(' · ')}</div>` : ''}${l.content ? `<div style="margin-top:2px;color:#334155;">${escapeHtml(l.content)}</div>` : ''}${sList.length ? `<div style="margin-top:3px;font-size:11px;color:#854d0e;">🎵 ${sList.map(escapeHtml).join(' · ')}</div>` : ''}${lList.length ? `<div style="margin-top:2px;font-size:11px;color:#0369a1;">🔗 ${lList.map(x => escapeHtml(x.label)).join(' · ')}</div>` : ''}`}
                  </td>
                  <td>${isCanc || isLessonSlotEmpty(l) ? '—' : `${l.ubakPct ?? offering.ubakPct}%`}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div></body></html>`);
    w.document.close();
  }));

  // 1-klik Status-skift
  container.querySelectorAll('.btn-cycle-status').forEach(btn => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => {
        if (l.id !== lid) return l;
        const idx = STATUS_CYCLE.indexOf(l.status || 'ide');
        const nextSt = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
        return { ...l, status: nextSt };
      });
      await store.upsertLessons(offering.id, nextLessons, 'Opdaterede bekræftelsesstatus');
    });
  });

  // ⇄ FLYT / BYT / SKUB EMNE MELLEM AKTIVE DATOER
  const moveModal = container.querySelector('#move-lesson-modal');
  const moveBody = container.querySelector('#move-lesson-body');
  container.querySelector('#btn-close-move')?.addEventListener('click', () => moveModal.classList.add('hidden'));

  container.querySelectorAll('.btn-move-lesson').forEach(btn => {
    btn.addEventListener('click', () => {
      const lid = btn.dataset.lid;
      const srcIdx = activeLessons.findIndex(l => l.id === lid);
      const src = activeLessons[srcIdx];
      if (!src) return;
      if (isLessonSlotEmpty(src)) {
        showToast('Denne dato har intet emne endnu — skriv et emne først eller hent fra bænken.');
        return;
      }
      const others = nonCancelledLessons.filter(l => l.id !== lid);

      moveBody.innerHTML = `
        <p class="small" style="margin-top:0;">Emne: <strong>${escapeHtml(src.title || '(Sange/indhold)')}</strong> <span class="muted">(ligger nu på ${formatDanishDate(src.date)} ${escapeHtml(src.time)})</span></p>

        ${others.length ? `
          <div style="border:1px solid var(--border);border-radius:8px;padding:.75rem;margin-bottom:.75rem;">
            <label>1. Flyt eller byt emnet med en aktiv dato i planen
              <select id="sel-swap-target">
                ${others.map(o => {
                  const emp = isLessonSlotEmpty(o);
                  const wk = getIsoWeekNumber(o.date);
                  return `<option value="${escapeHtml(o.id)}">${emp ? '★ Tom dato (flyt hertil): ' : '⇄ Byt emne med: '}U${wk} · ${formatDanishDate(o.date)} (${o.time})${emp ? '' : ' — ' + escapeHtml(o.title)}</option>`;
                }).join('')}
              </select>
            </label>
            <div class="small muted" style="margin:-.35rem 0 .5rem;">Datoerne og deres klokkeslæt bliver stående — kun selve undervisningen flytter/bytter plads.</div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-do-swap-topic">Udfør flyt / byt</button>
          </div>
        ` : ''}

        ${srcIdx < activeLessons.length - 1 ? `
          <div style="border:1px solid var(--border);border-radius:8px;padding:.75rem;">
            <div style="font-weight:700;font-size:.86rem;margin-bottom:.25rem;">2. Udskyd: Skub dette og efterfølgende emner 1 aktiv dato frem</div>
            <div class="small muted" style="margin-bottom:.55rem;">Rykker "${escapeHtml(src.title)}" frem til næste ikke-aflyste undervisningsgang (springer aflyste dage over).</div>
            <button type="button" class="btn btn-outline btn-sm" id="btn-do-push-forward">⤵ Skub emner 1 aktiv dato frem</button>
          </div>
        ` : ''}
      `;
      moveModal.classList.remove('hidden');

      moveBody.querySelector('#btn-do-swap-topic')?.addEventListener('click', async () => {
        const targetId = moveBody.querySelector('#sel-swap-target').value;
        const target = (flushAllPendingSaves(), getFreshOffering().lessons || []).find(l => l.id === targetId);
        if (!target) return;

        const srcTopic = { title: src.title, content: src.content || '', songs: src.songs || '', links: normalizeLessonLinks(src.links), ubakPct: src.ubakPct ?? offering.ubakPct, status: src.status || 'ide' };
        const tgtTopic = { title: target.title || '', content: target.content || '', songs: target.songs || '', links: normalizeLessonLinks(target.links), ubakPct: target.ubakPct ?? offering.ubakPct, status: target.status || 'ide' };

        const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => {
          if (l.id === lid) return { ...l, ...tgtTopic };
          if (l.id === targetId) return { ...l, ...srcTopic };
          return l;
        });
        moveModal.classList.add('hidden');
        await store.upsertLessons(offering.id, nextLessons, `Flyttede/byttede emnet "${src.title}" til ${target.date}`);
        showToast(isLessonSlotEmpty(target) ? `Emne flyttet til ${formatDanishDate(target.date)} (gammel dato står nu tom)` : 'Emner byttet mellem de to datoer!');
      });

      moveBody.querySelector('#btn-do-push-forward')?.addEventListener('click', async () => {
        moveModal.classList.add('hidden');
        await pushTopicForwardAcrossActiveDates(lid);
      });
    });
  });

  container.querySelector('#btn-back-list')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
  });

  container.querySelector('#btn-archive-course')?.addEventListener('click', async () => {
    await store.setOfferingArchived(offering.id, !offering.archived);
    showToast(offering.archived ? 'Faget er gendannet' : 'Faget er arkiveret');
  });

  container.querySelector('#btn-delete-course-perm')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const ok = confirm(`Vil du slette faget "${offering.title}" permanent fra ${sem.id}?

(Tip: Brug "Arkivér fag" hvis du blot vil skjule faget men bevare historikken).`);
    if (!ok) return;
    await store.deleteOffering(offering.id);
    showToast(`🗑 Slettede "${offering.title}"`);
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: groupFilterKey } }));
  });

  container.querySelector('#btn-autogen-lessons')?.addEventListener('click', async () => {
    const newOnes = generateLessonsForOffering(sem, offering);
    if (newOnes.length === 0) {
      showToast('Alle skemaets datoer for dette fag findes allerede i planen.');
      return;
    }
    await store.upsertLessons(offering.id, [...(flushAllPendingSaves(), getFreshOffering().lessons || []), ...newOnes], `Auto-genererede ${newOnes.length} lektionsdatoer`);
    showToast(`Tilføjede ${newOnes.length} datoer fra skemaet!`);
  });

  // Ryd & opdatér tomme datoer fra skemaet (bevarer ALLE udfyldte emner, manuelt aflyste dage og hele bænken!)
  const refreshEmptyDatesFromSchedule = async () => {
    const kept = (flushAllPendingSaves(), getFreshOffering().lessons || []).filter(l => l.archived || l.benched || l.cancelled || !isLessonSlotEmpty(l));
    const tempOffering = { ...offering, lessons: kept };
    const freshSlots = generateLessonsForOffering(sem, tempOffering);
    await store.upsertLessons(offering.id, [...kept, ...freshSlots], '🔒 Før ryd & opdatér tomme datoer fra skema', { pinSnapshot: true });
    showToast(`Opdaterede datoer ud fra skemaet (${freshSlots.length} tomme skemadatoer + ${kept.filter(k => !k.archived && !k.benched).length} udfyldte/låste)`);
  };

  container.querySelector('#btn-refresh-empty-dates')?.addEventListener('click', refreshEmptyDatesFromSchedule);
  container.querySelector('#btn-refresh-empty-dates-top')?.addEventListener('click', refreshEmptyDatesFromSchedule);

  // 🪑 BÆNKEN: Læg KUN emnet (+ sange) på bænken og lad datoen blive stående!
  container.querySelectorAll('.btn-bench-lesson').forEach(btn => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const src = (flushAllPendingSaves(), getFreshOffering().lessons || []).find(l => l.id === lid);
      if (!src) return;
      if (isLessonSlotEmpty(src)) {
        showToast('Datoen er allerede tom — der er intet emne at lægge på bænken.');
        return;
      }

      const benchTopic = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        title: src.title || 'Uden titel',
        content: src.content || '',
        songs: src.songs || '',
        links: normalizeLessonLinks(src.links),
        ubakPct: src.ubakPct ?? offering.ubakPct,
        status: src.status || 'ide',
        benched: true,
        archived: false
      };

      const nextLessons = [
        ...(flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => l.id === lid ? {
          ...l,
          title: '',
          content: '',
          songs: '',
          links: [],
          status: 'ide',
          ubakPct: offering.ubakPct
        } : l),
        benchTopic
      ];
      await store.upsertLessons(offering.id, nextLessons, `Lagde emnet "${benchTopic.title}" på bænken (datoen ${src.date} står tilbage)`);
      showToast(`"${benchTopic.title}" lagt på bænken 🪑`);
    });
  });

  container.querySelector('#btn-add-bench')?.addEventListener('click', async () => {
    const title = prompt('Titel på nyt undervisningsemne til bænken:');
    if (!title || !title.trim()) return;
    filterState.sidePanelTab = 'bench';
    const next = {
      id: `bench-${Date.now()}`, date: '', time: '',
      teacher: '', teachers: [],
      status: 'ide', title: title.trim(), content: '', songs: '',
      ubakPct: offering.ubakPct, benched: true, archived: false
    };
    await store.upsertLessons(offering.id, [...(flushAllPendingSaves(), getFreshOffering().lessons || []), next], `Tilføjede "${title.trim()}" på bænken`);
    showToast('Emne tilføjet på bænken 🪑');
  });

  container.querySelectorAll('.btn-del-bench').forEach(btn => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => l.id === lid ? { ...l, archived: true, benched: false } : l);
      await store.upsertLessons(offering.id, nextLessons, 'Arkiverede emne fra bænken');
      showToast('Emne arkiveret');
    });
  });

  container.querySelector('#btn-add-lesson')?.addEventListener('click', async () => {
    const lastDate = activeLessons.length ? activeLessons[activeLessons.length - 1].date : sem.startDate;
    const next = {
      id: `les-${Date.now()}`, date: lastDate, time: '10:20-11:50',
      teacher: (offering.teachers && offering.teachers[0]) || '',
      teachers: offering.teachers ? [offering.teachers[0]] : [],
      status: 'ide', title: '', content: '', songs: '',
      cancelled: false, cancelReason: '',
      ubakPct: offering.ubakPct, archived: false
    };
    await store.upsertLessons(offering.id, [...(flushAllPendingSaves(), getFreshOffering().lessons || []), next], 'Tilføjede ny dato-gang');
  });

  container.querySelectorAll('.btn-del-lesson').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const lid = e.target.closest('.lesson-row').dataset.lid;
      const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => l.id === lid ? { ...l, archived: true } : l);
      await store.upsertLessons(offering.id, nextLessons, 'Fjernede/arkiverede en dato-gang');
      showToast('Dato-gang fjernet (kan gendannes nederst)');
    });
  });

  container.querySelectorAll('.btn-restore-lesson').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const lid = e.target.dataset.lid;
      const nextLessons = (flushAllPendingSaves(), getFreshOffering().lessons || []).map(l => l.id === lid ? { ...l, archived: false } : l);
      await store.upsertLessons(offering.id, nextLessons, 'Gendannede arkiveret lektion');
      showToast('Gendannet');
    });
  });


  // Bekræft gennemgået for semesteret
  container.querySelector('#btn-mark-reviewed')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    await store.markOfferingReviewed(offering.id);
    showToast(`✓ ${offering.title} er markeret som gennemgået for ${sem.id}`);
  });

  // Bind Fagets Huskeliste (`offering.todos`)
  container.querySelector('#course-todo-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const fd = new FormData(e.target);
    await store.addCourseTodo(offering.id, {
      date: fd.get('date') || '',
      title: fd.get('title') || '',
      owner: fd.get('owner') || ''
    });
    showToast('✅ Punkt føjet til fagets huskeliste');
  });
  container.querySelectorAll('.ctodo-chk').forEach(chk => {
    chk.addEventListener('change', () => {
      flushAllPendingSaves();
      store.toggleCourseTodo(offering.id, chk.dataset.tid);
    });
  });
  container.querySelectorAll('.ctodo-title-inp').forEach(inp => {
    inp.addEventListener('change', () => {
      const val = inp.value.trim();
      if (val) store.updateCourseTodo(offering.id, inp.dataset.tid, { title: val }, true);
    });
  });
  container.querySelectorAll('.ctodo-del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.deleteCourseTodo(offering.id, btn.dataset.tid);
      showToast('Punkt fjernet fra huskelisten');
    });
  });

  // Bind Dagsordens-/Orienteringspunkter på lektioner (`agendaItems`)
  container.querySelectorAll('.btn-add-agenda-item').forEach(btn => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const txt = prompt('Nyt punkt på dagsordenen / orientering (overtager ikke mødets hovedemne):');
      if (!txt || !txt.trim()) return;
      await store.addLessonAgendaItem(offering.id, btn.dataset.lid, txt.trim());
      showToast('📢 Punkt føjet til dagsordenen');
    });
  });
  container.querySelectorAll('.btn-del-agenda-item').forEach(btn => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.removeLessonAgendaItem(offering.id, btn.dataset.lid, btn.dataset.agid);
      showToast('Punkt fjernet fra dagsordenen');
    });
  });

  container.querySelectorAll('.btn-jump-leadup').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.lkind === 'special') {
        selectSpecialWeekInView(btn.dataset.lid);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
      } else {
        const gMap = { idraet_b1: 'idraet', idraet_b2: 'idraet', kompetence: 'kompetence', inspiration: 'inspiration', dgl: 'dgl', faelles: 'faelles' };
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: gMap[btn.dataset.lgrp] || 'faelles', sub: btn.dataset.lid } }));
      }
    });
  });

  const cNotesEl = container.querySelector('#course-internal-notes');
  let cNotesTimer = null, cNotesDirty = false;
  const flushCourseNotes = () => {
    if (!cNotesDirty || !document.body.contains(cNotesEl)) return;
    clearTimeout(cNotesTimer);
    cNotesDirty = false;
    store.autoSaveOffering(offering.id, { internalNotes: cNotesEl.value }, 'Auto-gemt interne arbejdsnoter', true);
  };
  registerPendingFlush(flushCourseNotes);
  cNotesEl?.addEventListener('input', () => {
    cNotesDirty = true;
    clearTimeout(cNotesTimer);
    cNotesTimer = setTimeout(flushCourseNotes, 550);
  });
  cNotesEl?.addEventListener('change', flushCourseNotes);

  // === SIDEORDNET HØJRE KOLONNE (Bænken, Sidste års plan & Fagets Tjekliste) + DRAG & DROP ===
  const rerenderDetail = () => {
    flushAllPendingSaves();
    const freshOff = store.getSemester().offerings.find(o => o.id === offering.id) || offering;
    renderCourseDetail(container, store, freshOff, groupFilterKey);
  };

  // Skift / åbn / luk sidepanel-faner med korrekt groupFilterKey
  container.querySelectorAll('.btn-toggle-sp').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.spTab;
      filterState.sidePanelTab = filterState.sidePanelTab === tab ? null : tab;
      rerenderDetail();
    });
  });

  container.querySelectorAll('.csp-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      filterState.sidePanelTab = btn.dataset.spTab;
      rerenderDetail();
    });
  });

  container.querySelector('#btn-close-side-panel')?.addEventListener('click', () => {
    filterState.sidePanelTab = null;
    rerenderDetail();
  });

  // Hurtig-opret ny idé direkte i Bænkens sidepanel
  container.querySelector('#sp-add-bench-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const inp = e.target.querySelector('input[name="title"]');
    const title = (inp?.value || '').trim();
    if (!title) return;
    const next = {
      id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      date: '', time: '', teacher: '', teachers: [],
      status: 'ide', title, content: '', songs: '',
      ubakPct: offering.ubakPct, benched: true, archived: false
    };
    await store.upsertLessons(offering.id, [...(getFreshOffering().lessons || []), next], `Tilføjede "${title}" på bænken`);
    showToast(`🪑 "${title}" tilføjet på Bænken`);
  });

  // Sørg for at faget har dato-slots (auto-generér fra skemaet hvis listen er helt tom)
  const ensureCourseDateSlots = () => {
    let curList = [...(getFreshOffering().lessons || [])];
    let activeSlots = curList
      .filter(l => !l.archived && !l.benched)
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
    if (activeSlots.length === 0) {
      const gen = generateLessonsForOffering(sem, getFreshOffering());
      curList = [...curList, ...gen];
      activeSlots = gen;
    }
    const { lessonAlerts: curAlerts } = analyzeOfferingSchedule(sem, getFreshOffering(), activeSlots, periodObj);
    const activeNonCanc = activeSlots.filter(l => !isLessonEffectivelyCancelled(l, curAlerts.get(l.id)));
    return { curList, activeNonCanc };
  };

  /**
   * Indsætter et emne på en allerede optaget dato med 1 af 3 sikre strategier:
   * - 'insert_shift': Indsætter emnet her og skubber det eksisterende emne (og sammenhængende emner) 1 aktiv dato frem til næste ledige hul!
   * - 'combine': Beholder dagens emne og kombinerer det nye emne på samme dato
   * - 'replace_to_bench': Sætter det nye emne ind på datoen og lægger dagens gamle emne trygt på Bænken
   */
  const executeTopicPlacementOnOccupiedSlot = async ({ incomingTopic, removeBenchId = null, targetLid, strategy }) => {
    flushAllPendingSaves();
    let { curList, activeNonCanc } = ensureCourseDateSlots();
    if (removeBenchId) {
      curList = curList.filter(l => l.id !== removeBenchId);
    }
    const targetSlot = curList.find(l => l.id === targetLid);
    if (!targetSlot) return;

    if (strategy === 'combine') {
      const combTitle = [targetSlot.title, incomingTopic.title].map(s => (s || '').trim()).filter(Boolean).join(' + ');
      const combContent = [targetSlot.content, incomingTopic.content].map(s => (s || '').trim()).filter(Boolean).join('\n\n');
      const combSongs = [targetSlot.songs, incomingTopic.songs].map(s => (s || '').trim()).filter(Boolean).join('; ');
      const combLinks = [...normalizeLessonLinks(targetSlot.links), ...normalizeLessonLinks(incomingTopic.links)];
      const nextLessons = curList.map(l => l.id === targetLid ? {
        ...l,
        title: combTitle,
        content: combContent,
        songs: combSongs,
        links: combLinks
      } : l);
      await store.upsertLessons(offering.id, nextLessons, `Kombinerede "${incomingTopic.title}" på ${targetSlot.date}`);
      showToast(`➕ Kombinerede "${incomingTopic.title}" med dagens emne på ${formatDanishDate(targetSlot.date)}`);
      return;
    }

    if (strategy === 'replace_to_bench') {
      const rescued = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '', time: '', teacher: '', teachers: [],
        title: targetSlot.title || 'Tidligere emne',
        content: targetSlot.content || '',
        songs: targetSlot.songs || '',
        links: normalizeLessonLinks(targetSlot.links),
        ubakPct: targetSlot.ubakPct ?? offering.ubakPct,
        status: targetSlot.status || 'ide',
        benched: true, archived: false
      };
      const nextLessons = [
        ...curList.map(l => l.id === targetLid ? {
          ...l,
          title: incomingTopic.title || '',
          content: incomingTopic.content || '',
          songs: incomingTopic.songs || '',
          links: normalizeLessonLinks(incomingTopic.links),
          ubakPct: incomingTopic.ubakPct ?? l.ubakPct,
          status: incomingTopic.status || 'ide'
        } : l),
        rescued
      ];
      await store.upsertLessons(offering.id, nextLessons, `Erstattede emne på ${targetSlot.date} (gammelt lagt på bænken)`);
      showToast(`🪑 Satte "${incomingTopic.title}" på ${formatDanishDate(targetSlot.date)} — tidligere emne ligger på Bænken`);
      return;
    }

    // Standard / Anbefalet: 'insert_shift' (Indsæt her & skub eksisterende frem til næste ledige hul!)
    const startIdx = activeNonCanc.findIndex(l => l.id === targetLid);
    if (startIdx === -1) return;

    // Find kæden fra startIdx frem til og med det FØRSTE tomme hul (så senere planlagte uger efter hullet ikke forskydes unødigt!)
    const tail = activeNonCanc.slice(startIdx);
    const firstEmptyIdx = tail.findIndex(l => isLessonSlotEmpty(l));
    const chain = firstEmptyIdx !== -1 ? tail.slice(0, firstEmptyIdx + 1) : tail;

    const prevTopics = chain.map(l => ({
      title: l.title || '',
      content: l.content || '',
      songs: l.songs || '',
      links: normalizeLessonLinks(l.links),
      ubakPct: l.ubakPct ?? offering.ubakPct,
      status: l.status || 'ide',
      checklistItemId: l.checklistItemId || null
    }));

    const updateById = new Map();
    updateById.set(chain[0].id, {
      title: incomingTopic.title || '',
      content: incomingTopic.content || '',
      songs: incomingTopic.songs || '',
      links: normalizeLessonLinks(incomingTopic.links),
      ubakPct: incomingTopic.ubakPct ?? offering.ubakPct,
      status: incomingTopic.status || 'ide',
      checklistItemId: null
    });
    for (let i = 1; i < chain.length; i++) {
      updateById.set(chain[i].id, prevTopics[i - 1]);
    }

    const extraBench = [];
    if (firstEmptyIdx === -1) {
      // Alle efterfølgende datoer var fulde -> det sidste skubbede emne lægges trygt på Bænken
      const overflow = prevTopics[prevTopics.length - 1];
      if ((overflow.title || '').trim() || (overflow.content || '').trim()) {
        extraBench.push({
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '', time: '', teacher: '', teachers: [],
          ...overflow, benched: true, archived: false
        });
      }
    }

    const nextLessons = [
      ...curList.map(l => updateById.has(l.id) ? { ...l, ...updateById.get(l.id) } : l),
      ...extraBench
    ];
    await store.upsertLessons(offering.id, nextLessons, `Indsatte "${incomingTopic.title}" på ${targetSlot.date} og skubbede eksisterende frem`);
    showToast(extraBench.length
      ? `⤵ Indsat på ${formatDanishDate(targetSlot.date)} og skubbet frem (sidste emne gemt på Bænken 🪑)`
      : `⤵ Indsat på ${formatDanishDate(targetSlot.date)} — efterfølgende emner rykket 1 aktiv dato frem!`);
  };

  const openOccupiedSlotChoiceModal = ({ incomingTopic, removeBenchId = null, targetSlot }) => {
    const occModal = container.querySelector('#occupied-drop-modal');
    const occBody = container.querySelector('#occupied-drop-body');
    if (!occModal || !occBody) return;

    occBody.innerHTML = `
      <p class="small" style="margin-top:0;line-height:1.45;">
        På <strong>${escapeHtml(formatDanishDate(targetSlot.date))} (${escapeHtml(targetSlot.time)})</strong> ligger allerede:<br/>
        <span class="badge badge-warn" style="margin-top:4px;">${escapeHtml(targetSlot.title || '(Indhold uden titel)')}</span>
      </p>
      <p class="small" style="margin-bottom:.75rem;">
        Hvad vil du gøre med <strong>“${escapeHtml(incomingTopic.title || 'Nyt emne')}”</strong>, så du ikke ødelægger det planlagte?
      </p>
      <div style="display:flex;flex-direction:column;gap:.5rem;">
        <button type="button" class="btn btn-primary" id="btn-occ-shift" style="justify-content:flex-start;text-align:left;">
          ⤵ Indsæt her & skub “${escapeHtml((targetSlot.title || 'eksisterende').slice(0, 28))}” 1 aktiv dato frem (Anbefalet)
        </button>
        <button type="button" class="btn btn-outline" id="btn-occ-combine" style="justify-content:flex-start;text-align:left;">
          ➕ Kombinér begge emner på ${escapeHtml(formatDanishDate(targetSlot.date))}
        </button>
        <button type="button" class="btn btn-outline" id="btn-occ-bench" style="justify-content:flex-start;text-align:left;">
          🪑 Erstat på datoen & læg “${escapeHtml((targetSlot.title || 'eksisterende').slice(0, 28))}” på Bænken
        </button>
      </div>
    `;
    occModal.classList.remove('hidden');

    const closeOcc = () => occModal.classList.add('hidden');
    container.querySelector('#btn-close-occ-drop')?.addEventListener('click', closeOcc, { once: true });

    occBody.querySelector('#btn-occ-shift')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({ incomingTopic, removeBenchId, targetLid: targetSlot.id, strategy: 'insert_shift' });
    });
    occBody.querySelector('#btn-occ-combine')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({ incomingTopic, removeBenchId, targetLid: targetSlot.id, strategy: 'combine' });
    });
    occBody.querySelector('#btn-occ-bench')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({ incomingTopic, removeBenchId, targetLid: targetSlot.id, strategy: 'replace_to_bench' });
    });
  };

  // Placer et emne fra Sidste års plan på en specifik dato eller næste ledige
  const applyArchiveItemToSlot = async (ridx, explicitTargetLid = null) => {
    flushAllPendingSaves();
    const rl = refLessons[Number(ridx)];
    if (!rl) return;
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const targetSlot = explicitTargetLid
      ? curList.find(l => l.id === explicitTargetLid)
      : activeNonCanc.find(l => isLessonSlotEmpty(l));

    if (!targetSlot) {
      curList.push({
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '', time: '', teacher: '', teachers: [],
        status: 'ide', title: rl.title || '', content: rl.content || '', songs: rl.songs || '',
        ubakPct: rl.ubakPct ?? offering.ubakPct, benched: true, archived: false
      });
      await store.upsertLessons(offering.id, curList, `Lagde "${rl.title}" på bænken`);
      showToast('Ingen ledige datoer tilbage — lagde emnet på Bænken 🪑');
      return;
    }

    const incomingTopic = {
      title: rl.title || '',
      content: rl.content || '',
      songs: rl.songs || '',
      ubakPct: rl.ubakPct ?? offering.ubakPct,
      status: 'ide'
    };

    // Hvis brugeren trak ind på en dato der ALLEREDE har et emne -> spørg i stedet for blindt at overskrive!
    if (!isLessonSlotEmpty(targetSlot)) {
      openOccupiedSlotChoiceModal({ incomingTopic, removeBenchId: null, targetSlot });
      return;
    }

    const updated = curList.map(l => l.id === targetSlot.id ? {
      ...l,
      title: incomingTopic.title,
      content: incomingTopic.content,
      songs: incomingTopic.songs || l.songs || '',
      ubakPct: incomingTopic.ubakPct
    } : l);
    await store.upsertLessons(offering.id, updated, `Satte "${rl.title}" fra sidste års plan ind på ${targetSlot.date}`);
    showToast(`✓ Satte "${rl.title}" ind på ${formatDanishDate(targetSlot.date)}`);
  };

  // Placer et emne fra Bænken på en specifik dato eller næste ledige
  const applyBenchItemToSlot = async (benchId, explicitTargetLid = null) => {
    flushAllPendingSaves();
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const benchItem = curList.find(l => l.id === benchId && l.benched);
    if (!benchItem) return;

    const targetSlot = explicitTargetLid
      ? curList.find(l => l.id === explicitTargetLid)
      : activeNonCanc.find(l => isLessonSlotEmpty(l));

    if (!targetSlot) {
      showToast('Ingen ledige datoer i planen — klik evt. + Tilføj dato-gang eller træk direkte på en dato.');
      return;
    }

    if (!isLessonSlotEmpty(targetSlot)) {
      openOccupiedSlotChoiceModal({
        incomingTopic: {
          title: benchItem.title || '',
          content: benchItem.content || '',
          songs: benchItem.songs || '',
          links: normalizeLessonLinks(benchItem.links),
          ubakPct: benchItem.ubakPct ?? offering.ubakPct,
          status: benchItem.status || 'ide'
        },
        removeBenchId: benchId,
        targetSlot
      });
      return;
    }

    const nextLessons = curList
      .filter(l => l.id !== benchId)
      .map(l => l.id === targetSlot.id ? {
        ...l,
        title: benchItem.title,
        content: benchItem.content || '',
        songs: benchItem.songs || '',
        links: normalizeLessonLinks(benchItem.links),
        ubakPct: benchItem.ubakPct ?? offering.ubakPct,
        status: benchItem.status || 'ide'
      } : l);

    await store.upsertLessons(offering.id, nextLessons, `Satte "${benchItem.title}" fra bænken ind på ${targetSlot.date}`);
    showToast(`✓ "${benchItem.title}" sat ind på ${formatDanishDate(targetSlot.date)}`);
  };

  container.querySelectorAll('.btn-bench-to-next').forEach(btn => {
    btn.addEventListener('click', () => applyBenchItemToSlot(btn.dataset.bid, null));
  });
  container.querySelectorAll('.sel-bench-to-slot').forEach(sel => {
    sel.addEventListener('change', () => {
      if (sel.value) applyBenchItemToSlot(sel.dataset.bid, sel.value);
    });
  });

  container.querySelectorAll('.btn-use-ref-bench').forEach(btn => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const rl = refLessons[Number(btn.dataset.ridx)];
      if (!rl) return;
      const curList = getFreshOffering().lessons || [];
      const benchItem = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '', time: '', teacher: '', teachers: [],
        status: 'ide', title: rl.title || '', content: rl.content || '', songs: rl.songs || '',
        ubakPct: rl.ubakPct ?? offering.ubakPct, benched: true, archived: false
      };
      await store.upsertLessons(offering.id, [...curList, benchItem], `Lagde "${rl.title}" fra sidste års plan på bænken`);
      showToast(`🪑 Lagde "${rl.title}" på Bænken`);
    });
  });

  container.querySelectorAll('.btn-use-ref-next').forEach(btn => {
    btn.addEventListener('click', () => applyArchiveItemToSlot(btn.dataset.ridx, null));
  });

  container.querySelector('#sel-archive-source')?.addEventListener('change', (e) => {
    filterState.archiveSourceId = e.target.value;
    rerenderDetail();
  });

  container.querySelector('#btn-archive-fill-all')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const emptySlots = activeNonCanc.filter(l => isLessonSlotEmpty(l));
    if (emptySlots.length === 0) {
      showToast('Alle aktive datoer har allerede et emne.');
      return;
    }
    const count = Math.min(emptySlots.length, refLessons.length);
    const ok = confirm(`Vil du sætte ${count} emner fra sidste års plan ind i rækkefølge på årets ${emptySlots.length} ledige datoer?\n\n(Eksisterende udfyldte datoer røres ikke).`);
    if (!ok) return;

    const fillMap = new Map();
    for (let i = 0; i < count; i++) fillMap.set(emptySlots[i].id, refLessons[i]);
    const updated = curList.map(l => {
      const rl = fillMap.get(l.id);
      return rl ? { ...l, title: rl.title || '', content: rl.content || '', ubakPct: rl.ubakPct ?? l.ubakPct } : l;
    });
    await store.upsertLessons(offering.id, updated, `🔒 Før fyld af ${count} emner fra sidste års plan`, { pinSnapshot: true });
    showToast(`✓ Fyldte ${count} emner fra sidste års plan ind på årets datoer!`);
  });

  container.querySelectorAll('.sel-place-course-chk').forEach(sel => {
    sel.addEventListener('change', async () => {
      flushAllPendingSaves();
      const cid = sel.dataset.cid;
      const lid = sel.value;
      if (!cid || !lid) return;
      const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
      const res = await store.placeChecklistItemOnLesson(cid, offering.id, lid, defRole);
      if (res) {
        showToast(`👌 Satte "${res.chk.title}" ind på ${formatDanishDate(res.lesson.date)} og krydsede tjeklisten af!`);
      }
    });
  });

  // === HTML5 DRAG & DROP MELLEM HØJRE KOLONNE, DATO-KORT & BÆNKEN ===
  const clearCourseDragHighlights = () => {
    activeCourseDrag = null;
    container.querySelectorAll('.is-drop-over, .is-drop-over-occupied, .is-span-recommended, .is-dragging-card').forEach(el => {
      el.classList.remove('is-drop-over', 'is-drop-over-occupied', 'is-span-recommended', 'is-dragging-card');
    });
  };

  const readDragPayload = (e) => {
    if (activeCourseDrag) return activeCourseDrag;
    try {
      return JSON.parse(e.dataTransfer.getData('text/plain'));
    } catch {
      return null;
    }
  };

  container.querySelectorAll('.sp-drag-card').forEach(card => {
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('button, select, input, textarea')) {
        e.preventDefault();
        return;
      }
      const kind = card.dataset.dragKind;
      const payload = {
        kind,
        ridx: card.dataset.ridx !== undefined ? Number(card.dataset.ridx) : null,
        benchId: card.dataset.bid || null,
        checklistId: card.dataset.cid || null,
        wStart: card.dataset.wstart ? Number(card.dataset.wstart) : null,
        wEnd: card.dataset.wend ? Number(card.dataset.wend) : null
      };
      activeCourseDrag = payload;
      card.classList.add('is-dragging-card');
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));

      if (kind === 'checklist' && payload.wStart) {
        container.querySelectorAll('.lesson-drop-target').forEach(row => {
          const wk = Number(row.dataset.wk || 0);
          if (wk >= payload.wStart && wk <= (payload.wEnd || payload.wStart)) {
            row.classList.add('is-span-recommended');
          }
        });
      }
    });
    card.addEventListener('dragend', clearCourseDragHighlights);
  });

  container.querySelectorAll('.les-drag-handle').forEach(grip => {
    grip.addEventListener('click', (e) => e.stopPropagation());
    grip.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const lid = grip.dataset.dragLid;
      const payload = { kind: 'lesson', srcLid: lid };
      activeCourseDrag = payload;
      grip.closest('.lcard3')?.classList.add('is-dragging-card');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    });
    grip.addEventListener('dragend', clearCourseDragHighlights);
  });

  container.querySelectorAll('.lesson-drop-target').forEach(row => {
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      const occupied = !row.classList.contains('is-empty-slot');
      row.classList.toggle('is-drop-over-occupied', occupied);
      row.classList.toggle('is-drop-over', !occupied);
    });
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget)) {
        row.classList.remove('is-drop-over', 'is-drop-over-occupied');
      }
    });
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;
      const targetLid = row.dataset.lid;

      if (payload.kind === 'archive' && payload.ridx !== null) {
        await applyArchiveItemToSlot(payload.ridx, targetLid);
      } else if (payload.kind === 'bench' && payload.benchId) {
        await applyBenchItemToSlot(payload.benchId, targetLid);
      } else if (payload.kind === 'checklist' && payload.checklistId) {
        flushAllPendingSaves();
        const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
        const res = await store.placeChecklistItemOnLesson(payload.checklistId, offering.id, targetLid, defRole);
        if (res) {
          showToast(`👌 Satte "${res.chk.title}" på ${formatDanishDate(res.lesson.date)} og krydsede tjeklisten af!`);
        }
      } else if (payload.kind === 'lesson' && payload.srcLid && payload.srcLid !== targetLid) {
        flushAllPendingSaves();
        const curList = getFreshOffering().lessons || [];
        const src = curList.find(l => l.id === payload.srcLid);
        const tgt = curList.find(l => l.id === targetLid);
        if (!src || !tgt) return;
        const srcTopic = { title: src.title || '', content: src.content || '', songs: src.songs || '', links: normalizeLessonLinks(src.links), ubakPct: src.ubakPct ?? offering.ubakPct, status: src.status || 'ide', checklistItemId: src.checklistItemId || null };
        const tgtTopic = { title: tgt.title || '', content: tgt.content || '', songs: tgt.songs || '', links: normalizeLessonLinks(tgt.links), ubakPct: tgt.ubakPct ?? offering.ubakPct, status: tgt.status || 'ide', checklistItemId: tgt.checklistItemId || null };
        const nextLessons = curList.map(l => {
          if (l.id === payload.srcLid) return { ...l, ...tgtTopic };
          if (l.id === targetLid) return { ...l, ...srcTopic };
          return l;
        });
        await store.upsertLessons(offering.id, nextLessons, `Flyttede/byttede emne mellem ${src.date} og ${tgt.date}`);
        showToast(isLessonSlotEmpty(tgt) ? `✓ Emne flyttet til ${formatDanishDate(tgt.date)}` : `⇄ Byttede emner mellem ${formatDanishDate(src.date)} og ${formatDanishDate(tgt.date)}`);
      }
    });
  });

  container.querySelectorAll('.empty-lesson-dropzone').forEach(zone => {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('is-drop-over');
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-drop-over');
    });
    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;
      if (payload.kind === 'archive' && payload.ridx !== null) {
        await applyArchiveItemToSlot(payload.ridx, null);
      } else if (payload.kind === 'bench' && payload.benchId) {
        await applyBenchItemToSlot(payload.benchId, null);
      } else if (payload.kind === 'checklist' && payload.checklistId) {
        const { curList, activeNonCanc } = ensureCourseDateSlots();
        if (activeNonCanc.length === 0) {
          showToast('Kunne ikke finde skemadatoer for faget.');
          return;
        }
        await store.upsertLessons(offering.id, curList, 'Auto-genererede skemadatoer');
        const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
        const res = await store.placeChecklistItemOnLesson(payload.checklistId, offering.id, activeNonCanc[0].id, defRole);
        if (res) showToast(`👌 Oprettede datoer og satte "${res.chk.title}" på ${formatDanishDate(res.lesson.date)}!`);
      }
    });
  });

  container.querySelectorAll('.bench-drop-zone').forEach(bZone => {
    bZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      bZone.classList.add('is-drop-over');
    });
    bZone.addEventListener('dragleave', (e) => {
      if (!bZone.contains(e.relatedTarget)) bZone.classList.remove('is-drop-over');
    });
    bZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;

      if (payload.kind === 'lesson' && payload.srcLid) {
        flushAllPendingSaves();
        const curList = getFreshOffering().lessons || [];
        const src = curList.find(l => l.id === payload.srcLid);
        if (!src || isLessonSlotEmpty(src)) return;
        const benchTopic = {
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '', time: '', teacher: '', teachers: [],
          title: src.title || 'Uden titel',
          content: src.content || '',
          songs: src.songs || '',
          ubakPct: src.ubakPct ?? offering.ubakPct,
          status: src.status || 'ide',
          benched: true, archived: false
        };
        const nextLessons = [
          ...curList.map(l => l.id === payload.srcLid ? {
            ...l, title: '', content: '', songs: '', links: [], status: 'ide', ubakPct: offering.ubakPct
          } : l),
          benchTopic
        ];
        await store.upsertLessons(offering.id, nextLessons, `Lagde "${benchTopic.title}" på bænken via træk-og-slip`);
        showToast(`🪑 "${benchTopic.title}" lagt på Bænken (datoen står nu ledig)`);
      } else if (payload.kind === 'archive' && payload.ridx !== null) {
        flushAllPendingSaves();
        const rl = refLessons[Number(payload.ridx)];
        if (!rl) return;
        const curList = getFreshOffering().lessons || [];
        const benchItem = {
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '', time: '', teacher: '', teachers: [],
          status: 'ide', title: rl.title || '', content: rl.content || '', songs: rl.songs || '',
          ubakPct: rl.ubakPct ?? offering.ubakPct, benched: true, archived: false
        };
        await store.upsertLessons(offering.id, [...curList, benchItem], `Kopierede "${rl.title}" fra sidste års plan til bænken`);
        showToast(`🪑 Kopierede "${rl.title}" til Bænken`);
      }
    });
  });

  // Bind Tabel-eksport & Paste-import modal
  bindTableIoModal(container, store, sem, getFreshOffering, showSongs, flushAllPendingSaves);

  const modal = container.querySelector('#history-modal');
  const openHistoryModal = async () => {
    flushAllPendingSaves();
    const beforeLen = (offering.revisions || []).length;
    await store.ensureOfferingRevisionsLoaded(offering.id);
    const freshOff = getFreshOffering();
    if ((freshOff.revisions || []).length !== beforeLen) {
      renderCourseDetail(container, store, freshOff, groupFilterKey);
      container.querySelector('#history-modal')?.classList.remove('hidden');
      return;
    }
    modal?.classList.remove('hidden');
  };
  container.querySelectorAll('.btn-open-history').forEach(btn => {
    btn.addEventListener('click', openHistoryModal);
  });
  container.querySelector('#btn-close-history')?.addEventListener('click', () => modal?.classList.add('hidden'));
  [modal, moveModal, container.querySelector('#occupied-drop-modal')].forEach(m => {
    m?.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
  });

  container.querySelectorAll('.btn-quick-checkpoint-trigger').forEach(cpBtn => cpBtn.addEventListener('click', async () => {
    flushAllPendingSaves();
    const defaultName = `Gemt version (${new Date().toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })})`;
    const note = prompt('Giv evt. denne version et kort navn (gemmes kun hvis der er ændringer siden sidste låste version):', defaultName);
    if (note === null) return;
    const res = await store.createOfferingCheckpoint(offering.id, note);
    if (res?.unchanged) {
      showToast('✓ Ingen ændringer siden seneste låste version — ny backup ikke nødvendig');
    } else {
      showToast('📌 Låst version gemt under 🕒 Versioner!');
    }
  }));

  container.querySelector('#create-checkpoint-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const fd = new FormData(e.target);
    const res = await store.createOfferingCheckpoint(offering.id, fd.get('label'));
    if (res?.unchanged) {
      showToast('✓ Ingen ændringer siden seneste låste version');
    } else {
      showToast('📌 Låst version gemt!');
    }
  });

  container.querySelectorAll('.btn-pin-rev').forEach(btn => {
    btn.addEventListener('click', async () => {
      await store.toggleOfferingRevisionPin(offering.id, btn.dataset.rid);
      showToast('Opdaterede lås på version');
    });
  });

  container.querySelectorAll('.btn-del-rev').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Slet dette versionspunkt fra historikken?')) return;
      await store.deleteOfferingRevision(offering.id, btn.dataset.rid);
      showToast('Version fjernet');
    });
  });

  container.querySelectorAll('.btn-restore-rev').forEach(btn => {
    btn.addEventListener('click', async () => {
      const rid = btn.dataset.rid;
      if (!confirm('Vil du gendanne faget til denne version?\n\n(Din nuværende plan gemmes automatisk som et fortryd-punkt inden gendannelsen).')) return;
      await store.restoreOfferingRevision(offering.id, rid);
      showToast('↺ Tidligere version gendannet!');
    });
  });
}
