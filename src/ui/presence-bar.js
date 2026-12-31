/**
 * UI-komponent til Live Kollega-Tilstedeværelse ("Google Docs Presence", `src/ui/presence-bar.js`).
 * - Viser live avatar-pills på fagsider, specialuger, ugeskemaer og kalenderen når en kollega arbejder samme sted.
 * - Detekterer hvilket felt/lektion brugeren klikker ind i, broadcaster det til kolleger, og advarer straks
 *   hvis en kollega allerede sidder og taster i netop det samme felt.
 */

import { presenceService } from '../data/presence-service.js';
import { escapeHtml, showToast } from './utils.js';

let globalFieldTrackingBound = false;
let lastCollisionWarnKey = '';
let lastCollisionWarnAt = 0;

function describeFocusedField(el) {
  if (!(el instanceof HTMLElement)) return { fieldKey: '', fieldLabel: '' };

  const lesRow = el.closest('.lesson-row[data-lid]');
  if (lesRow instanceof HTMLElement) {
    const lid = lesRow.dataset.lid || '';
    const dateInp = /** @type {HTMLInputElement | null} */ (lesRow.querySelector('.les-date'));
    const dtTxt = dateInp?.value ? dateInp.value.slice(5).split('-').reverse().join('/') : 'lektion';
    return { fieldKey: `lesson::${lid}`, fieldLabel: `Lektion ${dtTxt}` };
  }

  const swModCard = el.closest('.sw-mod-card[data-bid]');
  if (swModCard instanceof HTMLElement) {
    const bid = swModCard.dataset.bid || '';
    const tInp = /** @type {HTMLInputElement | null} */ (swModCard.querySelector('.sw-mod-title-inp'));
    const shortT = (tInp?.value || 'Modul').slice(0, 22);
    return { fieldKey: `swmod::${bid}`, fieldLabel: shortT };
  }

  const rteWrap = el.closest('.rte-wrapper[data-rte-id]');
  if (rteWrap instanceof HTMLElement) {
    const rteId = rteWrap.dataset.rteId || '';
    const labelMap = {
      'rte-purpose': 'Formål',
      'rte-description': 'Fagbeskrivelse',
      'rte-ubak': 'UBAK-overvejelser',
      'rte-sw-purpose': 'Ugens formål',
      'sw-internal-notes': 'Interne noter',
      'course-internal-notes': 'Interne noter',
      'about-internal-notes': 'Interne opstartsnoter',
      'rte-doc-plan-purpose': 'Indholdsplanens formål',
      'rte-doc-values': 'Værdigrundlag',
      'rte-doc-main-aim': 'Hovedsigte',
      'rte-doc-community': 'Pædagogisk samvær',
      'rte-doc-freetime': 'Kostskoleliv & fri tid',
      'rte-doc-language': 'Undervisningssprog',
      'rte-doc-guidance': 'Uddannelsesvejledning',
      'rte-doc-mentors': 'Mentorelever',
      'rte-doc-team': 'Teamordning',
      'rte-doc-subject-groups': 'Fag & faggrupper'
    };
    const friendly = rteId.startsWith('rte-pstory-') ? 'Praksisfortælling' : labelMap[rteId] || 'Tekstfelt';
    return { fieldKey: `rte::${rteId}`, fieldLabel: friendly };
  }

  const mcalInp = el.closest('.mcal-cell-inp[data-iso]');
  if (mcalInp instanceof HTMLElement) {
    const iso = mcalInp.dataset.iso || '';
    const fld = (mcalInp.dataset.field || 'vih').toUpperCase();
    return { fieldKey: `cal::${iso}::${fld}`, fieldLabel: `${iso.slice(8)}/${iso.slice(5, 7)} (${fld})` };
  }

  if (el.closest('#course-meta-form, #sw-meta-form')) {
    return { fieldKey: 'meta::stamdata', fieldLabel: 'Stamdata' };
  }
  if (
    el.id === 'course-internal-notes' ||
    el.id === 'sw-internal-notes' ||
    el.id === 'about-internal-notes'
  ) {
    return { fieldKey: `notes::${el.id}`, fieldLabel: 'Interne noter' };
  }

  return { fieldKey: '', fieldLabel: '' };
}

/**
 * Renderer HTML til den kompakte live-tilstedeværelsesbjælke for den aktuelle entitet.
 */
function renderColleaguePresencePillsHtml({ semId = '', view = '', entityId = '' } = {}) {
  const peers = presenceService.getActivePeers({ semId, view, entityId });
  if (peers.length === 0) return '';

  return `
    <div class="live-presence-strip" role="status" aria-live="polite">
      <span class="lps-pulse-dot" aria-hidden="true"></span>
      <span class="lps-lead">Live:</span>
      ${peers
        .map((p) => {
          const detail = p.fieldLabel ? ` · skriver i ${p.fieldLabel}` : ' · ser planen';
          return `
          <span class="lps-peer-chip ${p.fieldKey ? 'is-typing' : ''}" title="${escapeHtml(`${p.userName} (${p.initials})${detail}`)}">
            <span class="lps-avatar">${escapeHtml(p.initials || '??')}</span>
            <span>${escapeHtml(p.userName?.split(' ')[0] || p.initials)}${p.fieldLabel ? ` <em>(${escapeHtml(p.fieldLabel)})</em>` : ''}</span>
          </span>
        `;
        })
        .join('')}
    </div>
  `;
}

/**
 * Indsætter en live-opdateret presence-slot (`<div class="live-presence-host">`).
 */
export function renderLivePresenceHostHtml({ semId = '', view = '', entityId = '' } = {}) {
  return `<div class="live-presence-host" data-psem="${escapeHtml(semId)}" data-pview="${escapeHtml(view)}" data-pentity="${escapeHtml(entityId)}">${renderColleaguePresencePillsHtml({ semId, view, entityId })}</div>`;
}

/**
 * Opdaterer eksisterende `.live-presence-host`-slots i DOM'en direkte uden at gen-rendere hele visningen.
 */
function refreshLivePresenceHostsInDom() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.live-presence-host').forEach((el) => {
    const host = /** @type {HTMLElement} */ (el);
    const semId = host.dataset.psem || '';
    const view = host.dataset.pview || '';
    const entityId = host.dataset.pentity || '';
    host.innerHTML = renderColleaguePresencePillsHtml({ semId, view, entityId });
  });
}

/**
 * Installerer globale fokus-lyttere til felt-tilstedeværelse og straks-advarsel ved felt-kollision.
 */
export function installLivePresenceDomTracking() {
  if (globalFieldTrackingBound || typeof document === 'undefined') return;
  globalFieldTrackingBound = true;

  presenceService.onChange(() => {
    refreshLivePresenceHostsInDom();
  });

  document.addEventListener('focusin', (e) => {
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (!target) return;
    const { fieldKey, fieldLabel } = describeFocusedField(target);
    presenceService.updateLocalContext({ fieldKey, fieldLabel });

    if (fieldKey) {
      const ctx = presenceService.localContext;
      const sameEntityPeers = presenceService.getActivePeers({
        semId: ctx.semId,
        view: ctx.view,
        entityId: ctx.entityId
      });
      const collidingPeer = sameEntityPeers.find((p) => p.fieldKey === fieldKey);
      if (collidingPeer) {
        const warnKey = `${collidingPeer.sessionId}::${fieldKey}`;
        const now = Date.now();
        if (warnKey !== lastCollisionWarnKey || now - lastCollisionWarnAt > 10000) {
          lastCollisionWarnKey = warnKey;
          lastCollisionWarnAt = now;
          showToast(
            `👀 Obs: ${collidingPeer.userName} (${collidingPeer.initials}) skriver allerede i "${fieldLabel}" lige nu!`
          );
        }
      }
    }
  });

  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const ae = document.activeElement;
      if (!ae || ae === document.body) {
        presenceService.updateLocalContext({ fieldKey: '', fieldLabel: '' });
      }
    }, 120);
  });
}
