/**
 * Rolig 1-linjes skifter til skemaeksempler / skemaforslag (src/ui/).
 * - Ingen store gule bannere og ingen hoppende knapper.
 * - Fastholder scroll-position og knap-fokus ved skift mellem Gældende og Forslag.
 * - Fungerer også når en temauge/rejseuge har Spor (skemaeksemplerne gælder for 🌐 Fællesskemaet, og sporene nedarver live fra det valgte eksempel).
 */

import { escapeHtml, showToast, showUndoToast } from './utils.js';
import { preserveViewportDuring } from './viewport-anchor.js';

const activeProposalSelection = new Map();

export function getSelectedProposalId(targetKind, targetId, proposals = []) {
  const key = `${targetKind}::${targetId}`;
  const cur = activeProposalSelection.get(key) || null;
  if (cur && (proposals || []).some((p) => p.id === cur)) {
    return cur;
  }
  activeProposalSelection.delete(key);
  return null;
}

function setSelectedProposalId(targetKind, targetId, proposalId) {
  const key = `${targetKind}::${targetId}`;
  if (!proposalId) activeProposalSelection.delete(key);
  else activeProposalSelection.set(key, proposalId);
}

/**
 * Finder en specifik forslagsfane i DOM'en uden at fejle på specialtegn i ID'er.
 * @param {HTMLElement | null | undefined} hostEl
 * @param {string} targetKind
 * @param {string | null} proposalId
 * @returns {HTMLElement | null}
 */
function findProposalTabButton(hostEl, targetKind, proposalId) {
  if (!hostEl) return null;
  const want = proposalId || '';
  const tabs = hostEl.querySelectorAll(`.proposals-wrap[data-pkind="${targetKind}"] [data-select-prop]`);
  for (const el of tabs) {
    const btn = /** @type {HTMLElement} */ (el);
    if ((btn.dataset.selectProp || '') === want) return btn;
  }
  return null;
}

/**
 * Opretter et nyt skemaeksempel / forslag med dialog og vælger det straks som aktivt.
 */
export async function promptAndRenameLiveSchedule(
  store,
  {
    targetKind,
    targetId,
    currentName = '',
    defaultLabel = 'Gældende skema',
    onRerender = null,
    anchorEl = null
  }
) {
  const next = prompt(
    `Navn på det gældende skema (lad feltet være tomt for standardnavnet "${defaultLabel}"):`,
    currentName || ''
  );
  if (next === null) return null;
  return preserveViewportDuring(anchorEl, async () => {
    const saved = await store.renameActiveLiveSchedule({ targetKind, targetId, name: next });
    showToast(saved ? `✓ Gældende skema hedder nu "${saved}"` : '✓ Nulstillede navn på gældende skema');
    if (onRerender) onRerender();
    return saved;
  });
}

export async function promptAndCreateScheduleProposal(
  store,
  { targetKind, targetId, proposals = [], basis = 'current', onRerender = null, anchorEl = null }
) {
  const nextNum = (proposals.length || 0) + 1;
  const defaultName =
    basis === 'base'
      ? `Forslag ${nextNum} (fra normaluge)`
      : basis === 'meals'
        ? `Forslag ${nextNum} (kun måltider)`
        : `Forslag ${nextNum}`;
  const name = prompt('Navn på nyt skemaforslag (fx "Forslag 1" eller "Alternativt program"):', defaultName);
  if (name === null) return null;
  return preserveViewportDuring(anchorEl, async () => {
    const created = await store.createScheduleProposal({
      targetKind,
      targetId,
      name: name.trim() || defaultName,
      basis
    });
    if (created) {
      setSelectedProposalId(targetKind, targetId, created.id);
      showToast(`💡 Oprettede "${created.name}"`);
      if (onRerender) onRerender();
    }
    return created;
  });
}

/**
 * Opretter og aktiverer et nyt skemaeksempel direkte ud fra et importeret tekst-/AI-skema.
 */
export async function createProposalFromImportedSchedule(
  store,
  {
    targetKind,
    targetId,
    proposals = [],
    customSchedule = [],
    label = '',
    onRerender = null,
    anchorEl = null
  }
) {
  const nextNum = (proposals.length || 0) + 1;
  const cleanName = String(label || '').trim() || `Importeret forslag ${nextNum}`;
  return preserveViewportDuring(anchorEl, async () => {
    const created = await store.createScheduleProposal({
      targetKind,
      targetId,
      name: cleanName,
      basis: 'import',
      customSchedule
    });
    if (created) {
      setSelectedProposalId(targetKind, targetId, created.id);
      showToast(`💡 Importerede ${customSchedule.length} moduler til "${created.name}"`);
      if (onRerender) onRerender();
    }
    return created;
  });
}

function renderAddProposalDropdownHtml({ targetKind, targetId, label = '+ Forslag ▾' }) {
  return `
    <div class="more-menu-wrap prop-new-menu-wrap" data-pkind-inline="${escapeHtml(targetKind)}" data-pid-inline="${escapeHtml(String(targetId))}">
      <button type="button" class="prop-add-pill prop-add-trigger" title="Opret et nyt skemaforslag / udkast">${escapeHtml(label)}</button>
      <div class="more-menu-dropdown hidden prop-new-dropdown">
        <button type="button" class="more-menu-item btn-create-prop" data-basis="current">
          <span>📋 Kopiér nuværende skema</span>
          <small>Lav en alternativ variant af det viste skema</small>
        </button>
        <button type="button" class="more-menu-item btn-create-prop" data-basis="meals">
          <span>☕ Start kun med måltider</span>
          <small>Ren tavle med morgenmad, frokost og aftensmad</small>
        </button>
        <button type="button" class="more-menu-item btn-create-prop" data-basis="base">
          <span>🗓️ Kopiér normalugens fagskema</span>
          <small>Henter fagblokke fra en almindelig højskoleuge</small>
        </button>
      </div>
    </div>
  `;
}

export function renderProposalsBarHtml({
  targetKind,
  targetId,
  proposals = [],
  activeProposalId = null,
  liveLabel = 'Gældende',
  liveScheduleName = '',
  scopePrefix = '',
  hideWhenEmpty = true
}) {
  const cleanLiveName = String(liveScheduleName || '').trim();
  if (hideWhenEmpty && (!proposals || proposals.length === 0) && !cleanLiveName) {
    return '';
  }
  const activeProp = activeProposalId ? proposals.find((p) => p.id === activeProposalId) : null;
  const shownLiveTitle = cleanLiveName || liveLabel;

  return `
    <div class="proposals-wrap is-compact-strip" data-pkind="${escapeHtml(targetKind)}" data-pid="${escapeHtml(String(targetId))}">
      <div class="proposals-tabbar">
        <div class="proposals-tabs">
          ${scopePrefix ? `<span class="prop-scope-lbl">${escapeHtml(scopePrefix)}</span>` : ''}
          <button type="button" class="prop-tab ${!activeProp ? 'active is-live' : ''}" data-select-prop="" title="Vis det gældende skema">
            <span>✓ ${escapeHtml(shownLiveTitle)}</span>
          </button>
          ${proposals
            .map((p) => {
              const isSel = Boolean(activeProp && p.id === activeProp.id);
              const updatedStr = new Date(p.updatedAt || p.createdAt).toLocaleString('da-DK', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
              });
              return `
              <button type="button"
                      class="prop-tab ${isSel ? 'active is-draft' : ''}"
                      data-select-prop="${escapeHtml(p.id)}"
                      title="Skemaforslag (sidst rettet ${escapeHtml(updatedStr)} af ${escapeHtml(p.authorName || p.authorInitials || 'Ukendt')})">
                <span>💡 ${escapeHtml(p.name)}</span>
                ${p.authorInitials ? `<span class="prop-init">${escapeHtml(p.authorInitials)}</span>` : ''}
              </button>
            `;
            })
            .join('')}

          ${renderAddProposalDropdownHtml({ targetKind, targetId, label: '+ Forslag ▾' })}
        </div>

        ${
          activeProp
            ? `
          <div class="prop-inline-actions">
            <button type="button" class="btn btn-sm btn-primary btn-activate-prop" data-propid="${escapeHtml(activeProp.id)}" title="Gør dette forslag til det gældende skema (det nuværende gældende skema gemmes automatisk som backup)">
              ✓ Gør gældende
            </button>
            <div class="more-menu-wrap prop-actions-more-wrap">
              <button type="button" class="btn btn-sm btn-outline prop-actions-more-trigger" title="Flere handlinger for dette forslag" aria-label="Flere handlinger">⋯</button>
              <div class="more-menu-dropdown is-right hidden prop-actions-more-dropdown">
                <button type="button" class="more-menu-item btn-rename-prop" data-propid="${escapeHtml(activeProp.id)}">
                  <span>✏️ Omdøb "${escapeHtml(activeProp.name)}"...</span>
                </button>
                <button type="button" class="more-menu-item btn-dup-prop" data-propid="${escapeHtml(activeProp.id)}">
                  <span>📋 Duplikér dette forslag</span>
                </button>
                <button type="button" class="more-menu-item btn-del-prop is-danger-item" data-propid="${escapeHtml(activeProp.id)}">
                  <span>🗑 Slet forslaget</span>
                </button>
              </div>
            </div>
          </div>
        `
            : `
          <div class="prop-inline-actions">
            <div class="more-menu-wrap prop-actions-more-wrap">
              <button type="button" class="btn btn-sm btn-outline prop-actions-more-trigger" title="Flere valg for det gældende skema" aria-label="Flere handlinger">⋯</button>
              <div class="more-menu-dropdown is-right hidden prop-actions-more-dropdown">
                <button type="button" class="more-menu-item btn-rename-live-prop">
                  <span>✏️ Omdøb "${escapeHtml(shownLiveTitle)}"...</span>
                </button>
              </div>
            </div>
          </div>
        `
        }
      </div>
    </div>
  `;
}

export function bindProposalsBar(
  hostEl,
  store,
  {
    targetKind,
    targetId,
    proposals = [],
    liveScheduleName = '',
    defaultLiveLabel = 'Gældende skema',
    onRerender
  }
) {
  if (!hostEl) return;

  hostEl.querySelectorAll(`.prop-new-menu-wrap[data-pkind-inline="${targetKind}"]`).forEach((menuWrap) => {
    if (/** @type {HTMLElement} */ (menuWrap).dataset.boundPropMenu === '1') return;
    /** @type {HTMLElement} */ (menuWrap).dataset.boundPropMenu = '1';
    const addTrigger = menuWrap.querySelector('.prop-add-trigger');
    const dropdown = menuWrap.querySelector('.prop-new-dropdown');
    addTrigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown?.classList.toggle('hidden');
    });

    menuWrap.querySelectorAll('.btn-create-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        dropdown?.classList.add('hidden');
        const basis = /** @type {HTMLElement} */ (btn).dataset.basis || 'current';
        await promptAndCreateScheduleProposal(store, {
          targetKind,
          targetId,
          proposals,
          basis,
          onRerender,
          anchorEl: hostEl
        });
      });
    });
  });

  const wrap = hostEl.querySelector(`.proposals-wrap[data-pkind="${targetKind}"]`);
  if (!wrap || /** @type {HTMLElement} */ (wrap).dataset.boundPropWrap === '1') return;
  /** @type {HTMLElement} */ (wrap).dataset.boundPropWrap = '1';

  wrap.querySelectorAll('[data-select-prop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = /** @type {HTMLElement} */ (btn).dataset.selectProp || null;
      setSelectedProposalId(targetKind, targetId, pid);
      if (onRerender) {
        preserveViewportDuring(
          hostEl,
          () => {
            onRerender();
          },
          {
            resolveFocusEl: () => findProposalTabButton(hostEl, targetKind, pid)
          }
        );
      }
    });
  });

  const moreWrap = wrap.querySelector('.prop-actions-more-wrap');
  if (moreWrap) {
    const moreBtn = moreWrap.querySelector('.prop-actions-more-trigger');
    const moreDrop = moreWrap.querySelector('.prop-actions-more-dropdown');
    moreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      moreDrop?.classList.toggle('hidden');
    });
  }

  wrap.querySelector('.btn-rename-live-prop')?.addEventListener('click', async () => {
    wrap.querySelector('.prop-actions-more-dropdown')?.classList.add('hidden');
    await promptAndRenameLiveSchedule(store, {
      targetKind,
      targetId,
      currentName: liveScheduleName,
      defaultLabel: defaultLiveLabel,
      onRerender,
      anchorEl: hostEl
    });
  });

  wrap.querySelector('.btn-rename-prop')?.addEventListener('click', async (e) => {
    const pid = /** @type {HTMLElement} */ (e.currentTarget).dataset.propid;
    const orig = proposals.find((p) => p.id === pid);
    if (!orig) return;
    const nextName = prompt('Nyt navn på skemaforslaget:', orig.name);
    if (!nextName || !nextName.trim()) return;
    await preserveViewportDuring(hostEl, async () => {
      await store.updateScheduleProposal(
        { targetKind, targetId, proposalId: pid, updates: { name: nextName.trim() } },
        true
      );
      showToast('Navn opdateret');
      if (onRerender) onRerender();
    });
  });

  wrap.querySelector('.btn-dup-prop')?.addEventListener('click', async (e) => {
    const pid = /** @type {HTMLElement} */ (e.currentTarget).dataset.propid;
    const orig = proposals.find((p) => p.id === pid);
    await preserveViewportDuring(hostEl, async () => {
      const created = await store.createScheduleProposal({
        targetKind,
        targetId,
        name: `${orig ? orig.name : 'Forslag'} (kopi)`,
        basis: 'duplicate',
        sourceProposalId: pid
      });
      if (created) {
        setSelectedProposalId(targetKind, targetId, created.id);
        showToast(`📋 Duplikerede til "${created.name}"`);
        if (onRerender) onRerender();
      }
    });
  });

  wrap.querySelector('.btn-activate-prop')?.addEventListener('click', async (e) => {
    const pid = /** @type {HTMLElement} */ (e.currentTarget).dataset.propid;
    const prop = proposals.find((p) => p.id === pid);
    const ok = confirm(
      `Vil du gøre "${prop ? prop.name : 'dette forslag'}" til det gældende skema?\n\n(Hvis der allerede lå et andet gældende skema, gemmes det automatisk som et tidligere forslag, så intet går tabt).`
    );
    if (!ok) return;
    await preserveViewportDuring(hostEl, async () => {
      setSelectedProposalId(targetKind, targetId, null);
      await store.applyScheduleProposalAsActive({
        targetKind,
        targetId,
        proposalId: pid,
        savePreviousAsProposal: true
      });
      showToast(`✓ "${prop ? prop.name : 'Forslaget'}" er nu det gældende skema!`);
    });
  });

  wrap.querySelector('.btn-del-prop')?.addEventListener('click', async (e) => {
    const pid = /** @type {HTMLElement} */ (e.currentTarget).dataset.propid;
    const prop = proposals.find((p) => p.id === pid);
    if (!confirm(`Vil du slette "${prop ? prop.name : ''}"?`)) return;
    await preserveViewportDuring(hostEl, async () => {
      setSelectedProposalId(targetKind, targetId, null);
      const trash = await store.deleteScheduleProposal({ targetKind, targetId, proposalId: pid });
      showUndoToast(
        '🗑 Skemaforslag flyttet til papirkurven',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });
}
