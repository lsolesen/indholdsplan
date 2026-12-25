/**
 * Versionshistorik, Audit-trail & Låste Gendannelsespunkter modal for et fag (src/ui/).
 * Udskilt fra `courses.js` for lavere filstørrelse og klarere ansvarsdeling.
 */

import { escapeHtml, showToast } from './utils.js';

/**
 * Formaterer brugervisning (navn + initialer) ud fra lærer-map eller eksplicitte felter.
 */
export function formatCourseUserDisplay(email, explicitName, explicitInits, tMap) {
  const hasExplicitPair = Boolean(explicitName && explicitInits && explicitName !== email);
  if (hasExplicitPair) return `${explicitName} (${explicitInits})`;
  const found = email ? tMap.get(email) : null;
  return found ? `${found.name} (${found.initials})` : explicitName || email || 'Ukendt';
}

/**
 * Renderer `#history-modal` HTML for faget.
 */
export function renderCourseHistoryModalHtml(offering, tMap) {
  const lastWho = formatCourseUserDisplay(
    offering.lessonsUpdatedBy || offering.updatedBy,
    offering.lessonsUpdatedByName || offering.updatedByName,
    offering.lessonsUpdatedByInitials || offering.updatedByInitials,
    tMap
  );

  return `
    <div id="history-modal" class="modal hidden">
      <div class="modal-card" style="max-width:710px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <h2 style="margin:0;">🕒 Versioner &amp; Ændringsspor — ${escapeHtml(offering.title)}</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Backups gemmes <strong>kun når der har været reelle ændringer</strong> (1 automatisk dags-backup pr. redigeringsdag + seneste trin). Låste versioner (<strong>📌</strong>) bevares mod udskiftning.
            </p>
          </div>
          <button type="button" class="modal-close-corner" id="btn-close-history" title="Luk">✕</button>
        </div>

        <div class="history-trail-box">
          <div>
            <strong>✍️ Sidste ændring i lektionsplanen:</strong>
            ${escapeHtml(lastWho)}
            · ${new Date(offering.lessonsUpdatedAt || offering.updatedAt).toLocaleString('da-DK')}
            ${offering.lessonsLastAction ? `<span class="muted">(${escapeHtml(offering.lessonsLastAction)})</span>` : ''}
          </div>
        </div>

        <form id="create-checkpoint-form" class="inline-form" style="margin-bottom:.85rem;padding:.6rem .75rem;background:var(--color-surface-50);border:1px solid var(--color-border-subtle);border-radius:var(--radius-md);">
          <input type="text" name="label" placeholder="Navngiv version (fx 'Før omrokering af uge 4–8' eller 'Godkendt kladde')..." style="flex:1;min-width:210px;" />
          <button type="submit" class="btn btn-primary btn-sm">📌 Gem låst version nu</button>
        </form>

        <div class="rev-list" style="max-height:52vh;overflow-y:auto;">
          ${
            (offering.revisions || []).length === 0
              ? '<p class="muted">Ingen gemte backups endnu — første backup oprettes automatisk, så snart du foretager en ændring.</p>'
              : offering.revisions
                  .map((r) => {
                    const snapLessons = r.snapshot?.lessons || [];
                    const activeSnap = snapLessons.filter((l) => !l.archived && !l.benched && !l.cancelled);
                    const filledSnap = activeSnap.filter((l) =>
                      Boolean((l.title || '').trim() || (l.content || '').trim())
                    );
                    const benchSnap = snapLessons.filter((l) => !l.archived && l.benched);
                    const whoDisplay = formatCourseUserDisplay(r.user, r.userName, r.userInitials, tMap);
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
                  })
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

/**
 * Binder events til versionshistorik-modalen og låste checkpoints på et fag.
 */
export function bindCourseHistoryModal({
  container,
  store,
  offering,
  getFreshOffering,
  flushAllPendingSaves,
  onRerenderDetail
}) {
  const modal = container.querySelector('#history-modal');
  const openHistoryModal = async () => {
    flushAllPendingSaves();
    const beforeLen = (offering.revisions || []).length;
    await store.ensureOfferingRevisionsLoaded(offering.id);
    const freshOff = getFreshOffering();
    if ((freshOff.revisions || []).length !== beforeLen) {
      onRerenderDetail(freshOff);
      container.querySelector('#history-modal')?.classList.remove('hidden');
      return;
    }
    modal?.classList.remove('hidden');
  };

  container.querySelectorAll('.btn-open-history').forEach((btn) => {
    btn.addEventListener('click', openHistoryModal);
  });
  container
    .querySelector('#btn-close-history')
    ?.addEventListener('click', () => modal?.classList.add('hidden'));
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });

  container.querySelectorAll('.btn-quick-checkpoint-trigger').forEach((cpBtn) =>
    cpBtn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const defaultName = `Gemt version (${new Date().toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })})`;
      const note = prompt(
        'Giv evt. denne version et kort navn (gemmes kun hvis der er ændringer siden sidste låste version):',
        defaultName
      );
      if (note === null) return;
      const res = await store.createOfferingCheckpoint(offering.id, note);
      if (res?.unchanged) {
        showToast('✓ Ingen ændringer siden seneste låste version — ny backup ikke nødvendig');
      } else {
        showToast('📌 Låst version gemt under 🕒 Versioner!');
      }
    })
  );

  container.querySelector('#create-checkpoint-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const res = await store.createOfferingCheckpoint(offering.id, String(fd.get('label') || ''));
    if (res?.unchanged) {
      showToast('✓ Ingen ændringer siden seneste låste version');
    } else {
      showToast('📌 Låst version gemt!');
    }
  });

  container.querySelectorAll('.btn-pin-rev').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.toggleOfferingRevisionPin(offering.id, /** @type {HTMLElement} */ (btn).dataset.rid);
      showToast('Opdaterede lås på version');
    });
  });

  container.querySelectorAll('.btn-del-rev').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Slet dette versionspunkt fra historikken?')) return;
      await store.deleteOfferingRevision(offering.id, /** @type {HTMLElement} */ (btn).dataset.rid);
      showToast('Version fjernet');
    });
  });

  container.querySelectorAll('.btn-restore-rev').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rid = /** @type {HTMLElement} */ (btn).dataset.rid;
      if (
        !confirm(
          'Vil du gendanne faget til denne version?\n\n(Din nuværende plan gemmes automatisk som et fortryd-punkt inden gendannelsen).'
        )
      ) {
        return;
      }
      await store.restoreOfferingRevision(offering.id, rid);
      showToast('↺ Tidligere version gendannet!');
    });
  });
}
