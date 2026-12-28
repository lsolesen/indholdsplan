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
export async function promptAndCreateScheduleProposal(
  store,
  { targetKind, targetId, proposals = [], basis = 'current', onRerender = null, anchorEl = null }
) {
  const nextNum = (proposals.length || 0) + 1;
  const defaultName =
    basis === 'base'
      ? `Eksempel ${nextNum} (fra normaluge)`
      : basis === 'meals'
        ? `Eksempel ${nextNum} (kun måltider)`
        : `Eksempel ${nextNum}`;
  const name = prompt(
    'Navn på nyt skemaeksempel / forslag (fx "Eksempel 1" eller "Alternativt program"):',
    defaultName
  );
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
  const cleanName = String(label || '').trim() || `Importeret eksempel ${nextNum}`;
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

function renderAddProposalDropdownHtml({ targetKind, targetId, label = '+ Eksempel ▾' }) {
  return `
    <div class="more-menu-wrap prop-new-menu-wrap" data-pkind-inline="${escapeHtml(targetKind)}" data-pid-inline="${escapeHtml(String(targetId))}">
      <button type="button" class="prop-add-pill prop-add-trigger" title="Opret et nyt skemaeksempel / udkast">${escapeHtml(label)}</button>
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
  scopePrefix = '',
  hideWhenEmpty = true
}) {
  if (hideWhenEmpty && (!proposals || proposals.length === 0)) {
    return '';
  }
  const activeProp = activeProposalId ? proposals.find((p) => p.id === activeProposalId) : null;

  return `
    <div class="proposals-wrap is-compact-strip" data-pkind="${escapeHtml(targetKind)}" data-pid="${escapeHtml(String(targetId))}">
      <div class="proposals-tabbar">
        <div class="proposals-tabs">
          ${scopePrefix ? `<span class="prop-scope-lbl">${escapeHtml(scopePrefix)}</span>` : ''}
          <button type="button" class="prop-tab ${!activeProp ? 'active is-live' : ''}" data-select-prop="" title="Vis det gældende skema">
            <span>✓ ${escapeHtml(liveLabel)}</span>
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
                      title="Skemaeksempel (sidst rettet ${escapeHtml(updatedStr)} af ${escapeHtml(p.authorName || p.authorInitials || 'Ukendt')})">
                <span>💡 ${escapeHtml(p.name)}</span>
                ${p.authorInitials ? `<span class="prop-init">${escapeHtml(p.authorInitials)}</span>` : ''}
              </button>
            `;
            })
            .join('')}

          ${renderAddProposalDropdownHtml({ targetKind, targetId, label: '+ Eksempel ▾' })}
        </div>

        ${
          activeProp
            ? `
          <div class="prop-inline-actions">
            <button type="button" class="btn btn-sm btn-primary btn-activate-prop" data-propid="${escapeHtml(activeProp.id)}" title="Gør dette eksempel til det gældende skema (det nuværende gældende skema gemmes automatisk som backup)">
              ✓ Gør gældende
            </button>
            <div class="more-menu-wrap prop-actions-more-wrap">
              <button type="button" class="btn btn-sm btn-outline prop-actions-more-trigger" title="Flere handlinger for dette eksempel" aria-label="Flere handlinger">⋯</button>
              <div class="more-menu-dropdown is-right hidden prop-actions-more-dropdown">
                <button type="button" class="more-menu-item btn-rename-prop" data-propid="${escapeHtml(activeProp.id)}">
                  <span>✏️ Omdøb "${escapeHtml(activeProp.name)}"...</span>
                </button>
                <button type="button" class="more-menu-item btn-dup-prop" data-propid="${escapeHtml(activeProp.id)}">
                  <span>📋 Duplikér dette eksempel</span>
                </button>
                <button type="button" class="more-menu-item btn-del-prop is-danger-item" data-propid="${escapeHtml(activeProp.id)}">
                  <span>🗑 Slet eksemplet</span>
                </button>
              </div>
            </div>
          </div>
        `
            : ''
        }
      </div>
    </div>
  `;
}

export function bindProposalsBar(hostEl, store, { targetKind, targetId, proposals = [], onRerender }) {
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

  wrap.querySelector('.btn-rename-prop')?.addEventListener('click', async (e) => {
    const pid = /** @type {HTMLElement} */ (e.currentTarget).dataset.propid;
    const orig = proposals.find((p) => p.id === pid);
    if (!orig) return;
    const nextName = prompt('Nyt navn på skemaeksemplet:', orig.name);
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
        name: `${orig ? orig.name : 'Eksempel'} (kopi)`,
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
      `Vil du gøre "${prop ? prop.name : 'dette eksempel'}" til det gældende skema?\n\n(Hvis der allerede lå et andet gældende skema, gemmes det automatisk som et tidligere eksempel, så intet går tabt).`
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
      showToast(`✓ "${prop ? prop.name : 'Eksemplet'}" er nu det gældende skema!`);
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
        '🗑 Skemaeksempel flyttet til papirkurven',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });
}
