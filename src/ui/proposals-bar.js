import { escapeHtml, showToast } from './utils.js';

const activeProposalSelection = new Map();

export function getSelectedProposalId(targetKind, targetId, proposals = []) {
  const key = `${targetKind}::${targetId}`;
  const cur = activeProposalSelection.get(key) || null;
  if (cur && (proposals || []).some(p => p.id === cur)) {
    return cur;
  }
  activeProposalSelection.delete(key);
  return null;
}

export function setSelectedProposalId(targetKind, targetId, proposalId) {
  const key = `${targetKind}::${targetId}`;
  if (!proposalId) activeProposalSelection.delete(key);
  else activeProposalSelection.set(key, proposalId);
}

export function renderInlineProposalMenuHtml({ targetKind, targetId, label = '+ Skemaforslag ▾' }) {
  return `
    <div class="more-menu-wrap prop-new-menu-wrap" data-pkind-inline="${escapeHtml(targetKind)}" data-pid-inline="${escapeHtml(String(targetId))}">
      <button type="button" class="btn btn-sm btn-outline prop-add-trigger">${escapeHtml(label)}</button>
      <div class="more-menu-dropdown is-right hidden prop-new-dropdown">
        <button type="button" class="more-menu-item btn-create-prop" data-basis="base">
          <span>🗓️ Basér på Grundskemaet</span>
          <small>Indlæser ugens grundskema som udgangspunkt</small>
        </button>
        <button type="button" class="more-menu-item btn-create-prop" data-basis="current">
          <span>📋 Kopiér nuværende skema</span>
          <small>Lav en alternativ variant af ugens skema</small>
        </button>
        <button type="button" class="more-menu-item btn-create-prop" data-basis="meals">
          <span>✨ Start fra tomt udkast (kun måltider)</span>
          <small>Ren tavle med morgenmad, frokost og aftensmad</small>
        </button>
      </div>
    </div>
  `;
}

export function renderProposalsBarHtml({ targetKind, targetId, proposals = [], activeProposalId = null, hideWhenEmpty = false }) {
  if (hideWhenEmpty && (!proposals || proposals.length === 0)) {
    return '';
  }
  const activeProp = activeProposalId ? proposals.find(p => p.id === activeProposalId) : null;

  return `
    <div class="proposals-wrap" data-pkind="${escapeHtml(targetKind)}" data-pid="${escapeHtml(String(targetId))}">
      <div class="proposals-tabbar">
        <div class="proposals-tabs">
          <button type="button" class="prop-tab ${!activeProp ? 'active is-live' : ''}" data-select-prop="">
            <span>✓ Gældende skema</span>
          </button>
          ${proposals.map(p => {
            const isSel = activeProp && p.id === activeProp.id;
            return `
              <button type="button" class="prop-tab ${isSel ? 'active is-draft' : ''}" data-select-prop="${escapeHtml(p.id)}" title="Skemaforslag oprettet/rettet af ${escapeHtml(p.authorName || p.authorInitials || '')}">
                <span>💡 ${escapeHtml(p.name)}</span>
                ${p.authorInitials ? `<span class="prop-init">${escapeHtml(p.authorInitials)}</span>` : ''}
              </button>
            `;
          }).join('')}

          ${renderInlineProposalMenuHtml({ targetKind, targetId, label: '+ Nyt skemaforslag ▾' })}
        </div>
      </div>

      ${activeProp ? `
        <div class="proposal-active-banner">
          <div class="pab-left">
            <span class="badge badge-warn">💡 Udkast / Forslag</span>
            <input type="text" class="prop-name-inp" value="${escapeHtml(activeProp.name)}" placeholder="Navn på forslag..." title="Klik for at omdøbe forslaget" />
            <span class="small muted">
              Sidst rettet ${new Date(activeProp.updatedAt || activeProp.createdAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              af <strong>${escapeHtml(activeProp.authorName || activeProp.authorInitials || 'Ukendt')}</strong>
            </span>
          </div>
          <div class="pab-actions">
            <button type="button" class="btn btn-sm btn-primary btn-activate-prop" data-propid="${escapeHtml(activeProp.id)}">
              ✓ Gør til gældende skema
            </button>
            <button type="button" class="btn btn-sm btn-outline btn-dup-prop" data-propid="${escapeHtml(activeProp.id)}" title="Lav en kopi af dette forslag (fx Eksempel 2)">
              📋 Duplikér
            </button>
            <button type="button" class="btn btn-sm btn-outline btn-base-into-prop" data-propid="${escapeHtml(activeProp.id)}" title="Erstat indholdet i dette forslag med Grundskemaet">
              🗓️ Hent Grundskema
            </button>
            <button type="button" class="btn btn-sm btn-danger-outline btn-del-prop" data-propid="${escapeHtml(activeProp.id)}" title="Slet dette forslag">
              🗑
            </button>
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

export function bindProposalsBar(hostEl, store, { targetKind, targetId, proposals = [], onRerender }) {
  if (!hostEl) return;

  // Bind både fuld proposals-wrap OG evt. inline "+ Skemaforslag ▾" knap i skema-topbar
  hostEl.querySelectorAll(`.prop-new-menu-wrap[data-pkind-inline="${targetKind}"]`).forEach(menuWrap => {
    if (menuWrap.dataset.boundPropMenu === '1') return;
    menuWrap.dataset.boundPropMenu = '1';
    const addTrigger = menuWrap.querySelector('.prop-add-trigger');
    const dropdown = menuWrap.querySelector('.prop-new-dropdown');
    addTrigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown?.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (dropdown && !dropdown.classList.contains('hidden') && !menuWrap.contains(e.target)) {
        dropdown.classList.add('hidden');
      }
    });

    menuWrap.querySelectorAll('.btn-create-prop').forEach(btn => {
      btn.addEventListener('click', async () => {
        dropdown?.classList.add('hidden');
        const basis = btn.dataset.basis || 'current';
        const defaultName = basis === 'base'
          ? `Forslag ${(proposals.length || 0) + 1} (Grundskema)`
          : `Forslag ${(proposals.length || 0) + 1}`;
        const name = prompt('Navn på nyt skemaforslag (fx "Intro Eksempel 1" eller "Outro med grundskema"):', defaultName);
        if (name === null) return;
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
      });
    });
  });

  const wrap = hostEl.querySelector(`.proposals-wrap[data-pkind="${targetKind}"]`);
  if (!wrap) return;

  wrap.querySelectorAll('[data-select-prop]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pid = btn.dataset.selectProp || null;
      setSelectedProposalId(targetKind, targetId, pid);
      if (onRerender) onRerender();
    });
  });

  const nameInp = wrap.querySelector('.prop-name-inp');
  const activePropId = getSelectedProposalId(targetKind, targetId, proposals);
  if (nameInp && activePropId) {
    nameInp.addEventListener('change', async () => {
      const val = nameInp.value.trim();
      if (!val) return;
      await store.updateScheduleProposal({
        targetKind,
        targetId,
        proposalId: activePropId,
        updates: { name: val }
      }, false);
      showToast('Forslagsnavn opdateret');
    });
  }

  wrap.querySelector('.btn-dup-prop')?.addEventListener('click', async (e) => {
    const pid = e.currentTarget.dataset.propid;
    const orig = proposals.find(p => p.id === pid);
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

  wrap.querySelector('.btn-base-into-prop')?.addEventListener('click', async (e) => {
    const pid = e.currentTarget.dataset.propid;
    const ok = confirm('Vil du indlæse Grundskemaet i dette forslag?\n\n(Nuværende brikker i forslaget erstattes af Grundskemaets moduler — det gældende ugeskema påvirkes ikke).');
    if (!ok) return;
    await store.loadBaseScheduleIntoProposal({ targetKind, targetId, proposalId: pid });
    showToast('🗓️ Grundskema indlæst i forslaget');
  });

  wrap.querySelector('.btn-activate-prop')?.addEventListener('click', async (e) => {
    const pid = e.currentTarget.dataset.propid;
    const prop = proposals.find(p => p.id === pid);
    const ok = confirm(`Vil du gøre "${prop ? prop.name : 'dette forslag'}" til det gældende skema?\n\n(Hvis der allerede lå et andet gældende skema, gemmes det automatisk som et tidligere forslag, så intet går tabt).`);
    if (!ok) return;
    setSelectedProposalId(targetKind, targetId, null);
    await store.applyScheduleProposalAsActive({ targetKind, targetId, proposalId: pid, savePreviousAsProposal: true });
    showToast(`✓ "${prop ? prop.name : 'Forslaget'}" er nu det gældende skema!`);
  });

  wrap.querySelector('.btn-del-prop')?.addEventListener('click', async (e) => {
    const pid = e.currentTarget.dataset.propid;
    const prop = proposals.find(p => p.id === pid);
    if (!confirm(`Vil du slette forslaget "${prop ? prop.name : ''}"?`)) return;
    setSelectedProposalId(targetKind, targetId, null);
    await store.deleteScheduleProposal({ targetKind, targetId, proposalId: pid });
    showToast('Forslag slettet');
  });
}
