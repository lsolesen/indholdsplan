import {
  analyzeOfferingSchedule,
  checklistItemMatchesWeek,
  formatDanishDate,
  formatTouchpointTimingLabel,
  generateLessonsForOffering,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

let chkFilter = 'all';
let sourceFilter = 'all'; // 'all' | 'general' | 'special::<id>' | 'course::<id>'
let targetFilter = 'all'; // 'all' | 'none' | '<offeringId>'
let placingItemId = null;
let placingOfferingId = '';
let placingRole = 'topic';
let editingItemId = null;

// Som standard vises KUN de kilder og mål, der rent faktisk leverer/modtager touchpoints!
// Brugeren kan åbne øvrige via "+ Vis øvrige..." nederst i dropdown, hvis et helt nyt forløb skal tilknyttes første gang.
let expandAllSourcesInForms = false;
let expandAllTargetsInForms = false;
let draftAddFormState = {
  week: '',
  weekEnd: '',
  category: 'Touchpoint',
  title: '',
  sourceRef: '',
  targetOfferingId: ''
};

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

function encodeSourceVal(sourceType, sourceId) {
  if (!sourceType || sourceType === 'general' || !sourceId) return '';
  return `${sourceType}::${sourceId}`;
}

function decodeSourceVal(val) {
  if (!val || !val.includes('::')) return { sourceType: 'general', sourceId: '' };
  const [sourceType, sourceId] = val.split('::');
  return { sourceType, sourceId };
}

function shortCleanSwTitle(title) {
  return (
    String(title || '')
      .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
      .trim() || title
  );
}

export function renderChecklistView(container, store) {
  const sem = store.getSemester();
  const teacherMap = new Map(store.state.teachers.map((t) => [t.id, t]));
  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const offeringMap = new Map(activeOfferings.map((o) => [o.id, o]));
  const specialWeeks = sem.specialWeeks || [];
  const swMap = new Map(specialWeeks.map((s) => [s.id, s]));

  const allItems = (sem.checklist || []).filter((c) => !c.archived);
  const doneCount = allItems.filter((c) => c.done).length;
  const openCount = allItems.length - doneCount;

  // 1) Optæl præcis hvilke KILDER der rent faktisk leverer touchpoints / punkter!
  const sourceCounts = new Map(); // key ('special::id' | 'course::id' | 'general') -> count
  let generalSourceCount = 0;
  for (const c of allItems) {
    if (c.sourceType === 'special' && c.sourceId && swMap.has(c.sourceId)) {
      const k = `special::${c.sourceId}`;
      sourceCounts.set(k, (sourceCounts.get(k) || 0) + 1);
    } else if (c.sourceType === 'course' && c.sourceId && offeringMap.has(c.sourceId)) {
      const k = `course::${c.sourceId}`;
      sourceCounts.set(k, (sourceCounts.get(k) || 0) + 1);
    } else {
      generalSourceCount++;
    }
  }

  // 2) Optæl præcis hvilke MÅL der rent faktisk modtager touchpoints / punkter!
  const targetCounts = new Map(); // offeringId -> count
  let noTargetCount = 0;
  for (const c of allItems) {
    const effTargetId =
      c.targetOfferingId || (c.linkedPlacement?.kind === 'lesson' ? c.linkedPlacement.offeringId : '');
    if (effTargetId && offeringMap.has(effTargetId)) {
      targetCounts.set(effTargetId, (targetCounts.get(effTargetId) || 0) + 1);
    } else {
      noTargetCount++;
    }
  }

  // Nulstil filter hvis et valgt filter ikke længere har nogen punkter
  if (sourceFilter !== 'all' && sourceFilter !== 'general' && !sourceCounts.has(sourceFilter)) {
    sourceFilter = 'all';
  }
  if (targetFilter !== 'all' && targetFilter !== 'none' && !targetCounts.has(targetFilter)) {
    targetFilter = 'all';
  }

  // Aktive kilder (kun dem der faktisk leverer touchpoints!)
  const activeSpecialSources = specialWeeks.filter((sw) => sourceCounts.has(`special::${sw.id}`));
  const inactiveSpecialSources = specialWeeks.filter((sw) => !sourceCounts.has(`special::${sw.id}`));
  const activeCourseSources = activeOfferings.filter((o) => sourceCounts.has(`course::${o.id}`));

  // Aktive mål-arenaer (kun dem der faktisk har touchpoints!) + øvrige Fællesfag/DGL ved udvidelse
  const allArenaPool = [
    ...activeOfferings
      .filter((o) => o.group === 'faelles')
      .sort((a, b) => a.title.localeCompare(b.title, 'da')),
    ...activeOfferings.filter((o) => o.group === 'dgl').sort((a, b) => a.title.localeCompare(b.title, 'da'))
  ];
  const activeTargetOfferings = activeOfferings
    .filter((o) => targetCounts.has(o.id))
    .sort(
      (a, b) =>
        (targetCounts.get(b.id) || 0) - (targetCounts.get(a.id) || 0) || a.title.localeCompare(b.title, 'da')
    );
  const activeTargetIds = new Set(activeTargetOfferings.map((o) => o.id));
  const inactiveArenaOfferings = allArenaPool.filter((o) => !activeTargetIds.has(o.id));

  // Filtrér synlige rækker
  const visibleItems = allItems.filter((c) => {
    if (chkFilter === 'open' && c.done) return false;
    if (chkFilter === 'done' && !c.done) return false;

    if (sourceFilter !== 'all') {
      const cSrcKey =
        c.sourceType && c.sourceType !== 'general' && c.sourceId
          ? `${c.sourceType}::${c.sourceId}`
          : 'general';
      if (sourceFilter !== cSrcKey) return false;
    }

    if (targetFilter !== 'all') {
      const effTgt =
        c.targetOfferingId || (c.linkedPlacement?.kind === 'lesson' ? c.linkedPlacement.offeringId : '');
      if (targetFilter === 'none') {
        if (effTgt) return false;
      } else if (effTgt !== targetFilter) {
        return false;
      }
    }
    return true;
  });

  // Bygger den slanke Kilde-selectbox til +Tilføj og ✎Redigér (viser KUN aktive kilder, medmindre udvidet!)
  const renderSourceSelectOptions = (selectedVal = '') => {
    const shownSpecials = expandAllSourcesInForms
      ? specialWeeks
      : specialWeeks.filter(
          (sw) => sourceCounts.has(`special::${sw.id}`) || `special::${sw.id}` === selectedVal
        );

    return `
      <option value="">📌 Uden kilde (Generelt punkt)</option>
      ${
        shownSpecials.length > 0
          ? `
        <optgroup label="✈️ Forløb med touchpoints (${shownSpecials.length})">
          ${shownSpecials
            .map((sw) => {
              const val = `special::${sw.id}`;
              const cnt = sourceCounts.get(val) || 0;
              return `<option value="${escapeHtml(val)}" ${selectedVal === val ? 'selected' : ''}>${escapeHtml(sw.icon || '✈️')} ${escapeHtml(shortCleanSwTitle(sw.title))} (U${sw.week}${cnt ? ` · ${cnt}` : ''})</option>`;
            })
            .join('')}
        </optgroup>
      `
          : ''
      }
      ${
        activeCourseSources.length > 0
          ? `
        <optgroup label="📚 Fag med touchpoints">
          ${activeCourseSources
            .map((o) => {
              const val = `course::${o.id}`;
              return `<option value="${escapeHtml(val)}" ${selectedVal === val ? 'selected' : ''}>📚 ${escapeHtml(o.title)} (${sourceCounts.get(val) || 0})</option>`;
            })
            .join('')}
        </optgroup>
      `
          : ''
      }
      ${
        !expandAllSourcesInForms && inactiveSpecialSources.length > 0
          ? `
        <option value="__EXPAND_SOURCES__">➕ Vis ${inactiveSpecialSources.length} øvrige forløb...</option>
      `
          : ''
      }
    `;
  };

  // Bygger den slanke Mål-selectbox til +Tilføj, ✎Redigér og 📌Placer (viser KUN aktive mål, medmindre udvidet!)
  const renderTargetArenaOpts = (selId = '', includeGeneralOption = true) => {
    const mustInclude =
      selId && offeringMap.has(selId) && !activeTargetIds.has(selId) ? [offeringMap.get(selId)] : [];
    const primaryList = [...activeTargetOfferings, ...mustInclude];
    return `
      ${includeGeneralOption ? `<option value="">🗓️ Mål: Ugeskema / Generelt</option>` : ''}
      ${
        primaryList.length > 0
          ? `
        <optgroup label="🎯 Aktive mål-arenaer (${primaryList.length})">
          ${primaryList
            .map((o) => {
              const cnt = targetCounts.get(o.id) || 0;
              return `<option value="${escapeHtml(o.id)}" ${selId === o.id ? 'selected' : ''}>→ ${escapeHtml(o.title)}${cnt ? ` (${cnt})` : ''}</option>`;
            })
            .join('')}
        </optgroup>
      `
          : ''
      }
      ${
        expandAllTargetsInForms && inactiveArenaOfferings.length > 0
          ? `
        <optgroup label="Øvrige fællesfag & DGL">
          ${inactiveArenaOfferings.map((o) => `<option value="${escapeHtml(o.id)}" ${selId === o.id ? 'selected' : ''}>→ ${escapeHtml(o.title)}</option>`).join('')}
        </optgroup>
      `
          : !expandAllTargetsInForms && inactiveArenaOfferings.length > 0
            ? `
        <option value="__EXPAND_TARGETS__">➕ Vis ${inactiveArenaOfferings.length} øvrige fællesfag / DGL...</option>
      `
            : ''
      }
    `;
  };

  container.innerHTML = `
    <div class="page-head">
      <div>
        <h1>👌 Kalendertjekliste &amp; Touchpoints — ${escapeHtml(sem.title)}</h1>
        <p class="subtitle">
          Samler generelle kalenderpunkter og <strong>2-vejs touchpoints fra rejser, temauger og særlige forløb</strong> — listerne herunder viser kun de kilder og mål, der faktisk har punkter.
        </p>
      </div>
    </div>

    <div class="subtabs" role="tablist" aria-label="Status på tjeklistepunkter">
      <button type="button" class="subtab-btn chk-tab-btn ${chkFilter === 'all' ? 'active' : ''}" data-cf="all">Alle (${allItems.length})</button>
      <button type="button" class="subtab-btn chk-tab-btn ${chkFilter === 'open' ? 'active' : ''}" data-cf="open">Åbne (${openCount})</button>
      <button type="button" class="subtab-btn chk-tab-btn ${chkFilter === 'done' ? 'active' : ''}" data-cf="done">Klarede (${doneCount})</button>
    </div>

    <div class="filter-bar card">
      <div class="filter-group">
        <select id="sel-chk-source-filter" title="Filtrér på de kilder der faktisk leverer touchpoints">
          <option value="all" ${sourceFilter === 'all' ? 'selected' : ''}>Alle kilder (${allItems.length})</option>
          ${activeSpecialSources
            .map((sw) => {
              const key = `special::${sw.id}`;
              return `<option value="${escapeHtml(key)}" ${sourceFilter === key ? 'selected' : ''}>${escapeHtml(sw.icon || '✈️')} ${escapeHtml(shortCleanSwTitle(sw.title))} (${sourceCounts.get(key)})</option>`;
            })
            .join('')}
          ${activeCourseSources
            .map((o) => {
              const key = `course::${o.id}`;
              return `<option value="${escapeHtml(key)}" ${sourceFilter === key ? 'selected' : ''}>📚 ${escapeHtml(o.title)} (${sourceCounts.get(key)})</option>`;
            })
            .join('')}
          ${
            generalSourceCount > 0
              ? `
            <option value="general" ${sourceFilter === 'general' ? 'selected' : ''}>👌 Uden kilde / Generelle (${generalSourceCount})</option>
          `
              : ''
          }
        </select>

        <select id="sel-chk-target-filter" title="Filtrér på de mål-fag der faktisk modtager touchpoints">
          <option value="all" ${targetFilter === 'all' ? 'selected' : ''}>Alle mål (${allItems.length})</option>
          ${activeTargetOfferings
            .map(
              (o) => `
            <option value="${escapeHtml(o.id)}" ${targetFilter === o.id ? 'selected' : ''}>→ ${escapeHtml(o.title)} (${targetCounts.get(o.id)})</option>
          `
            )
            .join('')}
          ${
            noTargetCount > 0
              ? `
            <option value="none" ${targetFilter === 'none' ? 'selected' : ''}>🗓️ Ugeskema / Uden mål-fag (${noTargetCount})</option>
          `
              : ''
          }
        </select>
      </div>
    </div>

    <div class="card">
      <form id="add-chk-form" class="chk-add-grid" style="grid-template-columns: 74px 86px 115px 1fr 205px 205px auto; margin-bottom:1.15rem;">
        <input type="number" name="week" min="1" max="53" value="${escapeHtml(draftAddFormState.week)}" placeholder="Fra uge" required title="Start-uge" />
        <input type="number" name="weekEnd" min="1" max="53" value="${escapeHtml(draftAddFormState.weekEnd)}" placeholder="Til uge" title="Valgfri slut-uge (fx uge 2–5)" />
        <input type="text" name="category" placeholder="Kategori" value="${escapeHtml(draftAddFormState.category || 'Touchpoint')}" required />
        <input type="text" name="title" value="${escapeHtml(draftAddFormState.title)}" placeholder="Hvad skal huskes / orienteres om?" required />
        <select name="sourceRef" class="chk-dynamic-source-sel" title="Knyt til forløb">
          ${renderSourceSelectOptions(draftAddFormState.sourceRef)}
        </select>
        <select name="targetOfferingId" class="chk-dynamic-target-sel" title="Mål-fag eller ugeskema">
          ${renderTargetArenaOpts(draftAddFormState.targetOfferingId, true)}
        </select>
        <button type="submit" class="btn btn-primary btn-sm">+ Tilføj</button>
      </form>

      <div class="chk-rows">
        ${
          visibleItems.length === 0
            ? `<div class="empty-box">Ingen punkter matcher det valgte filter.</div>`
            : visibleItems
                .map((item) => {
                  const owner = teacherMap.get(item.owner);
                  const targetOff = item.targetOfferingId ? offeringMap.get(item.targetOfferingId) : null;
                  const srcCourse =
                    item.sourceType === 'course' && item.sourceId ? offeringMap.get(item.sourceId) : null;
                  const srcSpecial =
                    item.sourceType === 'special' && item.sourceId ? swMap.get(item.sourceId) : null;
                  const lp = item.linkedPlacement;
                  const isPlacing = placingItemId === item.id;
                  const isEditing = editingItemId === item.id;

                  return `
            <div class="chk-card-row ${item.done ? 'is-done' : ''}" data-cid="${escapeHtml(item.id)}">
              <div class="chk-row-main">
                <input type="checkbox" class="sem-chk" data-id="${escapeHtml(item.id)}" ${item.done ? 'checked' : ''} />
                <span class="badge ${item.weekEnd && item.weekEnd > item.week ? 'badge-warn' : 'badge-neutral'} chk-span-badge">
                  ${escapeHtml(formatTouchpointTimingLabel(item))}
                </span>
                <span class="badge badge-info">${escapeHtml(item.category)}</span>

                ${
                  srcSpecial
                    ? `
                  <button type="button" class="chip chip-btn chk-jump-special" style="margin:0;font-size:.75rem;background:#ede9fe;color:#4c1d95;border-color:#c4b5fd;" data-swid="${escapeHtml(srcSpecial.id)}" title="Åbn ${escapeHtml(srcSpecial.title)}">
                    ${escapeHtml(srcSpecial.icon || '✈️')} ${escapeHtml(shortCleanSwTitle(srcSpecial.title))} ↗
                  </button>
                `
                    : srcCourse
                      ? `
                  <button type="button" class="chip chip-btn chk-jump-lesson" style="margin:0;font-size:.75rem;background:#eff6ff;color:#1e40af;border-color:#bfdbfe;" data-group="${escapeHtml(srcCourse.group)}" data-oid="${escapeHtml(srcCourse.id)}" title="Åbn faget ${escapeHtml(srcCourse.title)}">
                    📚 ${escapeHtml(srcCourse.title)} ↗
                  </button>
                `
                      : ''
                }

                <span class="chk-title-txt">${escapeHtml(item.title)}</span>
                ${owner ? `<span class="small muted">(${escapeHtml(owner.initials)})</span>` : ''}

                <div class="chk-row-right">
                  ${
                    lp && lp.kind === 'lesson'
                      ? `
                    <button type="button" class="badge badge-ok chk-jump-lesson" data-group="${escapeHtml(lp.group || 'faelles')}" data-oid="${escapeHtml(lp.offeringId)}" title="Klik for at åbne faget">
                      ✓ ${lp.role === 'orientation' ? '📢 Orientering på ' : 'Sat på '}${escapeHtml(lp.offeringTitle)} · U${lp.week} (${escapeHtml(formatDanishDate(lp.date))}) →
                    </button>
                    <button type="button" class="btn-icon-subtle btn-unlink-chk" data-id="${escapeHtml(item.id)}" title="Fjern kobling / genåbn punkt">↺</button>
                  `
                      : lp && lp.kind === 'schedule'
                        ? `
                    <button type="button" class="badge badge-ok chk-jump-week" data-wk="${lp.week}" title="Klik for at åbne ugeskemaet">
                      ✓ Lagt på ugeskema · Uge ${lp.week} →
                    </button>
                    <button type="button" class="btn-icon-subtle btn-unlink-chk" data-id="${escapeHtml(item.id)}" title="Fjern kobling / genåbn punkt">↺</button>
                  `
                        : `
                    ${targetOff ? `<span class="chip" style="margin:0;font-size:.75rem;">Mål: <strong>${escapeHtml(targetOff.title)}</strong></span>` : ''}
                    ${
                      !item.done
                        ? `
                      <button type="button" class="btn btn-sm btn-outline btn-open-place" data-id="${escapeHtml(item.id)}" data-toid="${escapeHtml(item.targetOfferingId || '')}">
                        📌 Sæt på fag/dato ▾
                      </button>
                    `
                        : ''
                    }
                  `
                  }
                  <button type="button" class="btn-icon-subtle btn-edit-chk" data-id="${escapeHtml(item.id)}" title="Redigér ugespænd, kilde, mål-fag eller tekst">✎</button>
                  <button type="button" class="btn-icon-subtle btn-del-chk" data-id="${escapeHtml(item.id)}" title="Arkivér punkt">×</button>
                </div>
              </div>

              ${
                isEditing
                  ? `
                <form class="chk-inline-panel chk-edit-form" data-id="${escapeHtml(item.id)}">
                  <label>Fra uge
                    <input type="number" name="week" min="1" max="53" value="${item.week}" style="width:68px;" required />
                  </label>
                  <label>Til uge
                    <input type="number" name="weekEnd" min="1" max="53" value="${item.weekEnd || item.week}" style="width:68px;" required />
                  </label>
                  <label>Kategori
                    <input type="text" name="category" value="${escapeHtml(item.category)}" style="width:115px;" required />
                  </label>
                  <label style="flex:1;min-width:180px;">Titel
                    <input type="text" name="title" value="${escapeHtml(item.title)}" required />
                  </label>
                  <label>Knyttet til (Touchpoint-kilde)
                    <select name="sourceRef" class="chk-dynamic-source-sel" style="max-width:215px;">
                      ${renderSourceSelectOptions(encodeSourceVal(item.sourceType, item.sourceId))}
                    </select>
                  </label>
                  <label>Mål-arena (valgfri)
                    <select name="targetOfferingId" class="chk-dynamic-target-sel" style="max-width:195px;">
                      ${renderTargetArenaOpts(item.targetOfferingId, true)}
                    </select>
                  </label>
                  <div style="display:flex;gap:.35rem;align-self:end;padding-bottom:.7rem;">
                    <button type="submit" class="btn btn-primary btn-sm">Gem</button>
                    <button type="button" class="btn btn-outline btn-sm btn-cancel-edit">Annullér</button>
                  </div>
                </form>
              `
                  : ''
              }

              ${isPlacing ? renderPlacementPanelHtml(item, sem, activeTargetOfferings, allArenaPool, renderTargetArenaOpts) : ''}
            </div>
          `;
                })
                .join('')
        }
      </div>
    </div>
  `;

  // Gem udkast i +Tilføj-formularen hvis en dropdown udvides
  const captureAddDraft = () => {
    const af = container.querySelector('#add-chk-form');
    if (!af) return;
    const fd = new FormData(af);
    draftAddFormState = {
      week: fdStr(fd, 'week') || '',
      weekEnd: fdStr(fd, 'weekEnd') || '',
      category: fdStr(fd, 'category') || 'Touchpoint',
      title: fdStr(fd, 'title') || '',
      sourceRef: fdStr(fd, 'sourceRef') === '__EXPAND_SOURCES__' ? '' : fdStr(fd, 'sourceRef') || '',
      targetOfferingId:
        fdStr(fd, 'targetOfferingId') === '__EXPAND_TARGETS__' ? '' : fdStr(fd, 'targetOfferingId') || ''
    };
  };

  container.querySelectorAll('.chk-dynamic-source-sel').forEach((sel) => {
    sel.addEventListener('change', () => {
      if (sel.value === '__EXPAND_SOURCES__') {
        captureAddDraft();
        expandAllSourcesInForms = true;
        renderChecklistView(container, store);
      }
    });
  });

  container.querySelectorAll('.chk-dynamic-target-sel').forEach((sel) => {
    sel.addEventListener('change', () => {
      if (sel.value === '__EXPAND_TARGETS__') {
        captureAddDraft();
        expandAllTargetsInForms = true;
        renderChecklistView(container, store);
      }
    });
  });

  container.querySelector('#sel-chk-source-filter')?.addEventListener('change', (e) => {
    sourceFilter = e.target.value;
    renderChecklistView(container, store);
  });

  container.querySelector('#sel-chk-target-filter')?.addEventListener('change', (e) => {
    targetFilter = e.target.value;
    renderChecklistView(container, store);
  });

  container.querySelectorAll('.chk-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      chkFilter = btn.dataset.cf;
      renderChecklistView(container, store);
    });
  });

  container.querySelectorAll('.sem-chk').forEach((chk) => {
    chk.addEventListener('change', (e) => store.toggleChecklistItem(e.target.dataset.id));
  });

  container.querySelector('#add-chk-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const wk = Number(fdStr(fd, 'week'));
    const wkEndRaw = fdStr(fd, 'weekEnd');
    const wkEnd = wkEndRaw ? Math.max(wk, Number(wkEndRaw)) : wk;
    const rawSrc = fdStr(fd, 'sourceRef');
    const rawTgt = fdStr(fd, 'targetOfferingId');
    const { sourceType, sourceId } = decodeSourceVal(rawSrc === '__EXPAND_SOURCES__' ? '' : rawSrc);
    draftAddFormState = {
      week: '',
      weekEnd: '',
      category: 'Touchpoint',
      title: '',
      sourceRef: '',
      targetOfferingId: ''
    };
    await store.addChecklistItem({
      week: wk,
      weekEnd: wkEnd,
      category: fdStr(fd, 'category').trim(),
      title: fdStr(fd, 'title').trim(),
      sourceType,
      sourceId,
      targetOfferingId: rawTgt === '__EXPAND_TARGETS__' ? '' : rawTgt || '',
      owner: store.currentUser?.id || ''
    });
    showToast('Punkt tilføjet til Kalendertjeklisten');
  });

  container.querySelectorAll('.btn-edit-chk').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingItemId = editingItemId === btn.dataset.id ? null : btn.dataset.id;
      placingItemId = null;
      renderChecklistView(container, store);
    });
  });

  container.querySelectorAll('.btn-cancel-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingItemId = null;
      renderChecklistView(container, store);
    });
  });

  container.querySelectorAll('.chk-edit-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const wk = Number(fdStr(fd, 'week'));
      const wkEnd = Math.max(wk, Number(fdStr(fd, 'weekEnd') || wk));
      const rawSrc = fdStr(fd, 'sourceRef');
      const rawTgt = fdStr(fd, 'targetOfferingId');
      const { sourceType, sourceId } = decodeSourceVal(rawSrc === '__EXPAND_SOURCES__' ? '' : rawSrc);
      editingItemId = null;
      await store.updateChecklistItem(form.dataset.id, {
        week: wk,
        weekEnd: wkEnd,
        category: fdStr(fd, 'category').trim(),
        title: fdStr(fd, 'title').trim(),
        sourceType,
        sourceId,
        targetOfferingId: rawTgt === '__EXPAND_TARGETS__' ? '' : rawTgt || ''
      });
      showToast('Touchpoint / tjeklistepunkt opdateret');
    });
  });

  container.querySelectorAll('.btn-del-chk').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.deleteChecklistItem(btn.dataset.id);
      showToast('Punkt arkiveret');
    });
  });

  container.querySelectorAll('.btn-unlink-chk').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.unlinkChecklistPlacement(btn.dataset.id);
      showToast('Kobling fjernet — punktet er åbent igen');
    });
  });

  container.querySelectorAll('.chk-jump-special').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectSpecialWeekInView(btn.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  container.querySelectorAll('.chk-jump-lesson').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = GROUP_TO_VIEW[btn.dataset.group] || 'faelles';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view, sub: btn.dataset.oid } }));
    });
  });

  container.querySelectorAll('.chk-jump-week').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
  });

  container.querySelectorAll('.btn-open-place').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.id;
      if (placingItemId === cid) placingItemId = null;
      else {
        placingItemId = cid;
        editingItemId = null;
        const defaultOff = activeTargetOfferings[0] || allArenaPool[0];
        placingOfferingId = btn.dataset.toid || defaultOff?.id || '';
        const tgtOff = activeOfferings.find((o) => o.id === placingOfferingId);
        const chkObj = allItems.find((x) => x.id === cid);
        placingRole =
          /fællesmøde|teammøde/i.test(tgtOff?.title || '') || /orientering|info/i.test(chkObj?.title || '')
            ? 'orientation'
            : 'topic';
      }
      renderChecklistView(container, store);
    });
  });

  container.querySelector('#sel-place-offering')?.addEventListener('change', (e) => {
    if (e.target.value === '__EXPAND_TARGETS__') {
      expandAllTargetsInForms = true;
      renderChecklistView(container, store);
      return;
    }
    placingOfferingId = e.target.value;
    const tgtOff = activeOfferings.find((o) => o.id === placingOfferingId);
    if (/fællesmøde|teammøde/i.test(tgtOff?.title || '')) placingRole = 'orientation';
    renderChecklistView(container, store);
  });

  container.querySelector('#btn-close-place')?.addEventListener('click', () => {
    placingItemId = null;
    renderChecklistView(container, store);
  });

  container.querySelector('#btn-place-autogen')?.addEventListener('click', async (e) => {
    const oid = e.target.dataset.oid;
    const off = activeOfferings.find((o) => o.id === oid);
    if (!off) return;
    const gen = generateLessonsForOffering(sem, off);
    if (gen.length === 0) {
      showToast('Ingen skemadatoer fundet for dette fag.');
      return;
    }
    await store.upsertLessons(
      off.id,
      [...(off.lessons || []), ...gen],
      `Auto-genererede ${gen.length} datoer fra tjeklisten`
    );
    showToast(`Genererede ${gen.length} datoer på ${off.title} — vælg nu dato!`);
  });

  container.querySelector('#sel-place-role')?.addEventListener('change', (e) => {
    placingRole = e.target.value;
  });

  container.querySelector('#btn-confirm-place')?.addEventListener('click', async () => {
    const lessonId = container.querySelector('#sel-place-lesson')?.value;
    const role = container.querySelector('#sel-place-role')?.value || 'topic';
    if (!placingItemId || !placingOfferingId || !lessonId) return;
    const cid = placingItemId,
      oid = placingOfferingId;
    placingItemId = null;
    const res = await store.placeChecklistItemOnLesson(cid, oid, lessonId, role);
    if (res)
      showToast(
        `✓ Satte "${res.chk.title}" ind på ${res.offering.title} (${formatDanishDate(res.lesson.date)})`
      );
  });
}

function renderPlacementPanelHtml(item, sem, activeTargetOfferings, allArenaPool, renderTargetArenaOpts) {
  const fallbackPool = activeTargetOfferings.length > 0 ? activeTargetOfferings : allArenaPool;
  const chosenId = placingOfferingId || item.targetOfferingId || fallbackPool[0]?.id || '';
  const chosenOff = allArenaPool.find((o) => o.id === chosenId) || fallbackPool[0];

  let activeSlots = [];
  if (chosenOff) {
    const raw = (chosenOff.lessons || [])
      .filter((l) => !l.archived && !l.benched)
      .sort(
        (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
      );
    const pObj = (sem.periods || []).find((p) => p.id === chosenOff.periodId);
    const { lessonAlerts } = analyzeOfferingSchedule(sem, chosenOff, raw, pObj);
    activeSlots = raw.filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));
  }

  const inSpan = activeSlots.filter((l) => checklistItemMatchesWeek(item, getIsoWeekNumber(l.date)));
  const outSpan = activeSlots.filter((l) => !checklistItemMatchesWeek(item, getIsoWeekNumber(l.date)));
  const orderedSlots = [...inSpan, ...outSpan];

  return `
    <div class="chk-inline-panel">
      <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;width:100%;">
        <strong class="small">📌 Placer (${escapeHtml(formatTouchpointTimingLabel(item))}):</strong>
        <select id="sel-place-role" style="max-width:215px;">
          <option value="orientation" ${placingRole === 'orientation' ? 'selected' : ''}>📢 Punkt på dagsorden (overtager ikke mødet)</option>
          <option value="topic" ${placingRole === 'topic' ? 'selected' : ''}>🎯 Hele timens hovedemne</option>
        </select>
        <select id="sel-place-offering" style="min-width:195px;">
          ${renderTargetArenaOpts(chosenOff ? chosenOff.id : '', false)}
        </select>
        ${
          orderedSlots.length > 0
            ? `
          <select id="sel-place-lesson" style="flex:1;min-width:240px;">
            ${orderedSlots
              .map((l) => {
                const wk = getIsoWeekNumber(l.date);
                const matches = checklistItemMatchesWeek(item, wk);
                const empty = !(l.title || '').trim();
                return `<option value="${escapeHtml(l.id)}">${matches ? '★ I ugespænd: ' : ''}U${wk} · ${formatDanishDate(l.date)} (${l.time}) — ${empty ? '(Ledig dato)' : escapeHtml(l.title)}</option>`;
              })
              .join('')}
          </select>
          <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-place">Sæt ind & kryds af ✓</button>
        `
            : chosenOff
              ? `
          <span class="small muted">${escapeHtml(chosenOff.title)} har endnu ingen datoer i planen:</span>
          <button type="button" class="btn btn-primary btn-sm" id="btn-place-autogen" data-oid="${escapeHtml(chosenOff.id)}">⚡ Auto-generér datoer først</button>
        `
              : ''
        }
        <button type="button" class="btn btn-outline btn-sm" id="btn-close-place">Luk</button>
      </div>
    </div>
  `;
}
