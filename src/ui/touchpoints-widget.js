/**
 * 2-vejs Touchpoints & Optakt-forløb (bruges på både Fag, Rejser, Temauger & Særlige dage):
 * - Klik direkte på uge-badgen (eller ✎) for at redigere uger — vælg mellem PRÆCISE UGER (fx Uge 15–16)
 *   eller RELATIV TIMING ("4 uger før", "2–3 uger før", "1 uge før", "1 uge efter"), der følger begivenheden!
 * - Hurtigknapper til Optakt-forløb (fx Folkemødet / Præstationsdøgn): Morgensamling, Højskoleaften,
 *   Orientering på Fællesmøde, Teammøde eller Specifikt modul.
 * - Direkte "📌 Sæt på dato ▾" inde i boksen med valg mellem "🎯 Hovedemne / modul" og "📢 Kort orientering".
 */

import {
  analyzeOfferingSchedule,
  checklistItemMatchesWeek,
  computeRelativeTouchpointWeeks,
  formatDanishDate,
  formatTouchpointTimingLabel,
  generateLessonsForOffering,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import { escapeHtml, fdStr, showToast } from './utils.js';

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

// UI-state for åbne redigerings- og placeringspaneler pr. touchpoint
let tpEditingId = null;
let tpPlacingId = null;
let tpPlacingOfferingId = '';
let tpPlacingRole = 'topic'; // 'topic' | 'orientation'
/** @type {Set<string>} */
const tpAddOpenSourceKeys = new Set();

const RELATIVE_PRESETS = [
  { key: 'exact', label: '📅 Præcise ugenumre' },
  { key: '-4:-4', label: '⏪ 4 uger før' },
  { key: '-4:-3', label: '⏪ 3–4 uger før' },
  { key: '-3:-3', label: '⏪ 3 uger før' },
  { key: '-3:-2', label: '⏪ 2–3 uger før' },
  { key: '-2:-2', label: '⏪ 2 uger før' },
  { key: '-2:-1', label: '⏪ 1–2 uger før' },
  { key: '-1:-1', label: '⏪ 1 uge før' },
  { key: '0:0', label: '📍 Selve ugen' },
  { key: '1:1', label: '⏩ 1 uge efter (evaluering)' }
];

function getPresetKeyForItem(item) {
  if (!item || item.timingMode !== 'relative' || typeof item.relOffsetStart !== 'number') return 'exact';
  const k = `${item.relOffsetStart}:${item.relOffsetEnd ?? item.relOffsetStart}`;
  return RELATIVE_PRESETS.some((p) => p.key === k) ? k : 'custom_rel';
}

export function renderTouchpointsCardHtml(
  sem,
  { sourceType, sourceId, sourceLabel, defaultWeek = 2, anchorWeek = null }
) {
  const effAnchor = Number(anchorWeek || defaultWeek || 2);
  const totalWeeks = (sem.weeks || []).length || 25;
  const items = (sem.checklist || [])
    .filter((c) => !c.archived && c.sourceType === sourceType && c.sourceId === sourceId)
    .sort((a, b) => a.week - b.week || (a.weekEnd || a.week) - (b.weekEnd || b.week));

  const activeOfferings = (sem.offerings || []).filter((o) => !o.archived);
  const offeringMap = new Map(activeOfferings.map((o) => [o.id, o]));
  const faellesOfferings = activeOfferings
    .filter((o) => o.group === 'faelles')
    .sort((a, b) => a.title.localeCompare(b.title, 'da'));
  const dglOfferings = activeOfferings
    .filter((o) => o.group === 'dgl')
    .sort((a, b) => a.title.localeCompare(b.title, 'da'));
  const arenaOfferings = [...faellesOfferings, ...dglOfferings];
  const renderArenaOptionsHtml = (selectedId = '') => `
    <optgroup label="🧤 Fællesfag (Morgensamling, Fællesmøde, Højskoleaften, Team...)">
      ${faellesOfferings.map((o) => `<option value="${escapeHtml(o.id)}" ${selectedId === o.id ? 'selected' : ''}>→ ${escapeHtml(o.title)}</option>`).join('')}
    </optgroup>
    <optgroup label="🌍 Det Gælder Livet (DGL)">
      ${dglOfferings.map((o) => `<option value="${escapeHtml(o.id)}" ${selectedId === o.id ? 'selected' : ''}>→ ${escapeHtml(o.title)}</option>`).join('')}
    </optgroup>
  `;

  const findFaellesId = (sub) =>
    activeOfferings.find((o) => o.group === 'faelles' && o.title.toLowerCase().includes(sub))?.id || '';
  const msId = findFaellesId('morgensamling');
  const haId = findFaellesId('højskoleaften');
  const fmId = findFaellesId('fællesmøde');
  const tmId = findFaellesId('teammøde');

  const openCount = items.filter((c) => !c.done).length;
  const sourceKey = `${sourceType}::${sourceId}`;
  const isAddOpen = tpAddOpenSourceKeys.has(sourceKey);

  return `
    <details class="card collapsible-card tp-widget" data-tp-stype="${escapeHtml(sourceType)}" data-tp-sid="${escapeHtml(sourceId)}" data-tp-anchor="${effAnchor}" ${items.length > 0 ? 'open' : ''}>
      <summary class="collapsible-summary">
        <div class="summary-left">
          <span class="summary-title">📌 Touchpoints & Optakt på Kalendertjeklisten (${items.length})</span>
          ${
            items.length > 0
              ? `
            <span class="badge ${openCount > 0 ? 'badge-warn' : 'badge-ok'}">${openCount > 0 ? `${openCount} åbne` : '✓ Alle klaret'}</span>
          `
              : '<span class="small muted">Planlæg optakt (fx 2–3 uger før), morgensamlinger, orienteringer eller praktiske deadlines</span>'
          }
        </div>
        <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
      </summary>

      <div class="collapsible-body">
        <div class="tp-top-bar-compact">
          <span class="muted small tp-one-line-hint">
            Klik på et <strong>uge-badge</strong> for at rette uger, eller <strong>📌 Sæt på dato</strong> for at koble til et fællesfag/modul.
          </span>
          ${
            !isAddOpen
              ? `<button type="button" class="btn btn-sm btn-outline tp-toggle-add-btn">+ Tilføj touchpoint</button>`
              : ''
          }
        </div>

        ${
          items.length > 0
            ? `
          <div class="chk-rows" style="margin-bottom:.8rem;">
            ${items
              .map((item) => {
                const targetOff = item.targetOfferingId ? offeringMap.get(item.targetOfferingId) : null;
                const lp = item.linkedPlacement;
                const isEd = tpEditingId === item.id;
                const isPl = tpPlacingId === item.id;
                const presetKey = getPresetKeyForItem(item);
                const timingLbl = formatTouchpointTimingLabel(item);

                return `
                <div class="chk-card-row ${item.done ? 'is-done' : ''}" data-tp-cid="${escapeHtml(item.id)}">
                  <div class="chk-row-main">
                    <input type="checkbox" class="tp-chk-done" data-id="${escapeHtml(item.id)}" ${item.done ? 'checked' : ''} />

                    <button type="button"
                            class="badge tp-week-btn ${item.timingMode === 'relative' ? 'badge-info' : item.weekEnd && item.weekEnd > item.week ? 'badge-warn' : 'badge-neutral'}"
                            data-id="${escapeHtml(item.id)}"
                            title="Klik for at redigere uger / 'X uger før' og mål-fag">
                      ${escapeHtml(timingLbl)} ✎
                    </button>

                    <input type="text" class="tp-inline-title" data-id="${escapeHtml(item.id)}" value="${escapeHtml(item.title)}" title="Klik for at rette teksten direkte" />

                    <div class="chk-row-right">
                      ${
                        lp && lp.kind === 'lesson'
                          ? `
                        <button type="button" class="badge badge-ok tp-jump-offering" data-group="${escapeHtml(lp.group || 'faelles')}" data-oid="${escapeHtml(lp.offeringId)}" title="Klik for at åbne ${escapeHtml(lp.offeringTitle)}">
                          ✓ ${lp.role === 'orientation' ? '📢 Orientering på ' : ''}${escapeHtml(lp.offeringTitle)} · U${lp.week} (${escapeHtml(formatDanishDate(lp.date))}) →
                        </button>
                        <button type="button" class="btn-icon-subtle tp-unlink-btn" data-id="${escapeHtml(item.id)}" title="Fjern dato-kobling">↺</button>
                      `
                          : lp && lp.kind === 'schedule'
                            ? `
                        <button type="button" class="badge badge-ok tp-jump-week" data-wk="${lp.week}">
                          ✓ Ugeskema · Uge ${lp.week} →
                        </button>
                        <button type="button" class="btn-icon-subtle tp-unlink-btn" data-id="${escapeHtml(item.id)}" title="Fjern kobling">↺</button>
                      `
                            : `
                        ${
                          targetOff
                            ? `
                          <button type="button" class="chip chip-btn tp-jump-offering" style="margin:0;font-size:.75rem;" data-group="${escapeHtml(targetOff.group)}" data-oid="${escapeHtml(targetOff.id)}" title="Åbn ${escapeHtml(targetOff.title)}">
                            Mål: <strong>${escapeHtml(targetOff.title)} ↗</strong>
                          </button>
                        `
                            : ''
                        }
                        <button type="button" class="btn btn-sm btn-outline tp-open-place-btn" data-id="${escapeHtml(item.id)}" data-toid="${escapeHtml(item.targetOfferingId || msId)}">
                          📌 Sæt på dato ▾
                        </button>
                      `
                      }
                      <button type="button" class="btn-icon-subtle tp-edit-btn" data-id="${escapeHtml(item.id)}" title="Redigér uger, relativ timing & mål-arena">✎</button>
                      <button type="button" class="btn-icon-subtle tp-del-btn" data-id="${escapeHtml(item.id)}" title="Fjern touchpoint">×</button>
                    </div>
                  </div>

                  ${
                    isEd
                      ? `
                    <form class="chk-inline-panel tp-edit-form" data-id="${escapeHtml(item.id)}">
                      <label>Tidspunkt / “Uger før” (ift. Uge ${effAnchor})
                        <select name="timingPreset" class="tp-edit-preset-sel">
                          ${RELATIVE_PRESETS.map((p) => `<option value="${p.key}" ${presetKey === p.key ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
                          ${presetKey === 'custom_rel' ? `<option value="custom_rel" selected>⏪ Brugerdefineret relativ (${escapeHtml(timingLbl)})</option>` : ''}
                        </select>
                      </label>
                      <label class="tp-exact-wk-wrap ${presetKey !== 'exact' ? 'is-dimmed' : ''}">Fra uge
                        <input type="number" name="week" min="1" max="53" value="${item.week}" style="width:68px;" required />
                      </label>
                      <label class="tp-exact-wk-wrap ${presetKey !== 'exact' ? 'is-dimmed' : ''}">Til uge
                        <input type="number" name="weekEnd" min="1" max="53" value="${item.weekEnd || item.week}" style="width:68px;" required />
                      </label>
                      <label style="flex:1;min-width:170px;">Mål-arena / Fag
                        <select name="targetOfferingId">
                          <option value="">🗓️ Ugeskema / Praktisk / Lærermøde</option>
                          ${renderArenaOptionsHtml(item.targetOfferingId)}
                        </select>
                      </label>
                      <div style="display:flex;gap:.35rem;align-self:end;padding-bottom:.15rem;">
                        <button type="submit" class="btn btn-primary btn-sm">Gem uger</button>
                        <button type="button" class="btn btn-outline btn-sm tp-cancel-edit">Luk</button>
                      </div>
                    </form>
                  `
                      : ''
                  }

                  ${isPl ? renderTpPlacementPanelHtml(item, sem, arenaOfferings, msId) : ''}
                </div>
              `;
              })
              .join('')}
          </div>
        `
            : ''
        }

        <div class="tp-add-drawer ${isAddOpen ? '' : 'hidden'}">
          <div class="tp-quick-presets">
            <span class="small muted" style="font-weight:600;">Hurtig optakt:</span>
            <button type="button" class="chip chip-btn tp-preset-chip" data-tpl-title="${escapeHtml(sourceLabel)}: Morgensamling-optakt" data-tpl-target="${escapeHtml(msId)}" data-tpl-rel="-2:-2">
              + 🌅 Morgensamling
            </button>
            <button type="button" class="chip chip-btn tp-preset-chip" data-tpl-title="${escapeHtml(sourceLabel)}: Højskoleaften / Oplæg" data-tpl-target="${escapeHtml(haId)}" data-tpl-rel="-3:-2">
              + 🌙 Højskoleaften
            </button>
            <button type="button" class="chip chip-btn tp-preset-chip" data-tpl-title="${escapeHtml(sourceLabel)}: Orientering på Fællesmøde" data-tpl-target="${escapeHtml(fmId)}" data-tpl-rel="-2:-1">
              + 📢 Orientering (Fællesmøde)
            </button>
            <button type="button" class="chip chip-btn tp-preset-chip" data-tpl-title="${escapeHtml(sourceLabel)}: Forberedelse i teams" data-tpl-target="${escapeHtml(tmId)}" data-tpl-rel="-2:-1">
              + 👥 Teammøde
            </button>
          </div>

          <form class="tp-add-form tp-add-flex">
            <select name="timingPreset" class="tp-add-preset-sel" title="Vælg 'X uger før' eller præcise ugenumre">
              <option value="exact">📅 Præcis uge</option>
              <option value="-4:-4">⏪ 4 uger før (U${computeRelativeTouchpointWeeks(effAnchor, -4, -4, 1, totalWeeks).week})</option>
              <option value="-3:-2" selected>⏪ 2–3 uger før (U${computeRelativeTouchpointWeeks(effAnchor, -3, -2, 1, totalWeeks).week}–${computeRelativeTouchpointWeeks(effAnchor, -3, -2, 1, totalWeeks).weekEnd})</option>
              <option value="-2:-2">⏪ 2 uger før (U${computeRelativeTouchpointWeeks(effAnchor, -2, -2, 1, totalWeeks).week})</option>
              <option value="-2:-1">⏪ 1–2 uger før (U${computeRelativeTouchpointWeeks(effAnchor, -2, -1, 1, totalWeeks).week}–${computeRelativeTouchpointWeeks(effAnchor, -2, -1, 1, totalWeeks).weekEnd})</option>
              <option value="-1:-1">⏪ 1 uge før (U${computeRelativeTouchpointWeeks(effAnchor, -1, -1, 1, totalWeeks).week})</option>
              <option value="0:0">📍 Selve ugen (U${effAnchor})</option>
              <option value="1:1">⏩ 1 uge efter (U${computeRelativeTouchpointWeeks(effAnchor, 1, 1, 1, totalWeeks).week})</option>
            </select>

            <div class="tp-add-exact-inputs hidden">
              <input type="number" name="week" min="1" max="53" value="${defaultWeek}" placeholder="Fra" style="width:62px;" title="Fra uge" />
              <span>–</span>
              <input type="number" name="weekEnd" min="1" max="53" placeholder="Til" style="width:62px;" title="Valgfri slut-uge" />
            </div>

            <input type="text" name="title" class="tp-add-title-inp" placeholder="Nyt touchpoint / optakt (fx Morgensamling om emnet, Orientering på Fællesmøde)..." required />

            <select name="targetOfferingId" class="tp-add-target-sel" title="Mål-fag eller ugeskema">
              <option value="">🗓️ Ugeskema / Praktisk</option>
              ${renderArenaOptionsHtml('')}
            </select>

            <button type="submit" class="btn btn-primary btn-sm">Tilføj</button>
            <button type="button" class="btn btn-outline btn-sm tp-cancel-add-btn">Luk</button>
          </form>
        </div>
      </div>
    </details>
  `;
}

function renderTpPlacementPanelHtml(item, sem, arenaOfferings, fallbackOfferingId) {
  const chosenId =
    tpPlacingOfferingId || item.targetOfferingId || fallbackOfferingId || arenaOfferings[0]?.id || '';
  const chosenOff = arenaOfferings.find((o) => o.id === chosenId) || arenaOfferings[0];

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
    <div class="chk-inline-panel tp-place-panel">
      <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;width:100%;">
        <select class="tp-place-role-sel" style="max-width:195px;" title="Skal punktet være hele timens emne eller en kort orientering på dagen?">
          <option value="orientation" ${tpPlacingRole === 'orientation' ? 'selected' : ''}>📢 Punkt på dagsorden (overtager ikke mødet)</option>
          <option value="topic" ${tpPlacingRole === 'topic' ? 'selected' : ''}>🎯 Hele timens hovedemne</option>
        </select>

        <select class="tp-place-off-sel" style="min-width:185px;">
          ${arenaOfferings.map((o) => `<option value="${escapeHtml(o.id)}" ${chosenOff && o.id === chosenOff.id ? 'selected' : ''}>${escapeHtml(o.title)} (${escapeHtml(o.periodId)})</option>`).join('')}
        </select>

        ${
          orderedSlots.length > 0
            ? `
          <select class="tp-place-les-sel" style="flex:1;min-width:230px;">
            ${orderedSlots
              .map((l) => {
                const wk = getIsoWeekNumber(l.date);
                const matches = checklistItemMatchesWeek(item, wk);
                const empty = !(l.title || '').trim();
                return `<option value="${escapeHtml(l.id)}">${matches ? '★ I ugespænd: ' : ''}U${wk} · ${formatDanishDate(l.date)} (${l.time}) — ${empty ? '(Ledig dato)' : escapeHtml(l.title)}</option>`;
              })
              .join('')}
          </select>
          <button type="button" class="btn btn-primary btn-sm tp-confirm-place-btn" data-cid="${escapeHtml(item.id)}">Sæt ind ✓</button>
        `
            : chosenOff
              ? `
          <span class="small muted">${escapeHtml(chosenOff.title)} har endnu ingen datoer:</span>
          <button type="button" class="btn btn-primary btn-sm tp-autogen-place-btn" data-oid="${escapeHtml(chosenOff.id)}">⚡ Auto-generér datoer</button>
        `
              : ''
        }

        <button type="button" class="btn btn-outline btn-sm tp-close-place-btn">Luk</button>
      </div>
    </div>
  `;
}

export function bindTouchpointsWidget(hostContainer, store, { sourceType, sourceId, onRerender = null }) {
  const widget = hostContainer.querySelector(`.tp-widget[data-tp-sid="${sourceId}"]`);
  if (!widget) return;

  const sem = store.getSemester();
  const anchorWeek = Number(widget.dataset.tpAnchor || 2);
  const totalWeeks = (sem.weeks || []).length || 25;

  const triggerRerender = () => {
    if (onRerender) onRerender();
    else store._notify();
  };

  widget.querySelectorAll('.tp-chk-done').forEach((chk) => {
    chk.addEventListener('change', (e) => store.toggleChecklistItem(e.target.dataset.id));
  });

  widget.querySelectorAll('.tp-inline-title').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const val = e.target.value.trim();
      if (val) store.updateChecklistItem(e.target.dataset.id, { title: val }, true);
    });
  });

  // Klik på uge-badge eller ✎ for at redigere uger / "2–3 uger før"
  widget.querySelectorAll('.tp-week-btn, .tp-edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.id;
      tpEditingId = tpEditingId === cid ? null : cid;
      tpPlacingId = null;
      triggerRerender();
    });
  });

  widget.querySelectorAll('.tp-cancel-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      tpEditingId = null;
      triggerRerender();
    });
  });

  // Live opdatering af Fra/Til uge-felter når man vælger en "X uger før"-preset i redigeringspanelet
  widget.querySelectorAll('.tp-edit-form').forEach((form) => {
    const presetSel = form.querySelector('.tp-edit-preset-sel');
    const wkInp = form.querySelector('input[name="week"]');
    const wkEndInp = form.querySelector('input[name="weekEnd"]');
    const wraps = form.querySelectorAll('.tp-exact-wk-wrap');

    presetSel?.addEventListener('change', () => {
      const val = presetSel.value;
      if (val === 'exact') {
        wraps.forEach((w) => w.classList.remove('is-dimmed'));
        wkInp?.focus();
      } else if (val.includes(':')) {
        const [sOff, eOff] = val.split(':').map(Number);
        const calc = computeRelativeTouchpointWeeks(anchorWeek, sOff, eOff, 1, totalWeeks);
        if (wkInp) wkInp.value = calc.week;
        if (wkEndInp) wkEndInp.value = calc.weekEnd;
        wraps.forEach((w) => w.classList.add('is-dimmed'));
      }
    });

    // Hvis brugeren taster direkte i Fra/Til uge, skift automatisk til "Præcise ugenumre"
    [wkInp, wkEndInp].forEach((inp) => {
      inp?.addEventListener('input', () => {
        if (presetSel) presetSel.value = 'exact';
        wraps.forEach((w) => w.classList.remove('is-dimmed'));
      });
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const pVal = fdStr(fd, 'timingPreset');
      let wk = Number(fd.get('week') || anchorWeek);
      let wkEnd = Math.max(wk, Number(fd.get('weekEnd') || wk));
      let timingUpdates = { timingMode: 'exact', relOffsetStart: null, relOffsetEnd: null };

      if (pVal && pVal.includes(':')) {
        const [sOff, eOff] = pVal.split(':').map(Number);
        const calc = computeRelativeTouchpointWeeks(anchorWeek, sOff, eOff, 1, totalWeeks);
        wk = calc.week;
        wkEnd = calc.weekEnd;
        timingUpdates = { timingMode: 'relative', relOffsetStart: sOff, relOffsetEnd: eOff };
      }

      tpEditingId = null;
      await store.updateChecklistItem(form.dataset.id, {
        week: wk,
        weekEnd: wkEnd,
        ...timingUpdates,
        targetOfferingId: fd.get('targetOfferingId') || ''
      });
      showToast('✓ Opdaterede uger på touchpoint!');
    });
  });

  // Inline "📌 Sæt på dato ▾" direkte fra Touchpoints-boksen
  widget.querySelectorAll('.tp-open-place-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.id;
      if (tpPlacingId === cid) {
        tpPlacingId = null;
      } else {
        tpPlacingId = cid;
        tpEditingId = null;
        tpPlacingOfferingId = btn.dataset.toid || '';
        const item = (sem.checklist || []).find((c) => c.id === cid);
        const tgtOff = (sem.offerings || []).find((o) => o.id === tpPlacingOfferingId);
        tpPlacingRole =
          /fællesmøde|teammøde/i.test(tgtOff?.title || '') ||
          /orientering|info|fællesmøde/i.test(item?.title || '')
            ? 'orientation'
            : 'topic';
      }
      triggerRerender();
    });
  });

  widget.querySelector('.tp-place-role-sel')?.addEventListener('change', (e) => {
    tpPlacingRole = e.target.value;
  });

  widget.querySelector('.tp-place-off-sel')?.addEventListener('change', (e) => {
    tpPlacingOfferingId = e.target.value;
    const tgtOff = (sem.offerings || []).find((o) => o.id === tpPlacingOfferingId);
    if (/fællesmøde|teammøde/i.test(tgtOff?.title || '')) tpPlacingRole = 'orientation';
    triggerRerender();
  });

  widget.querySelector('.tp-close-place-btn')?.addEventListener('click', () => {
    tpPlacingId = null;
    triggerRerender();
  });

  widget.querySelector('.tp-autogen-place-btn')?.addEventListener('click', async (e) => {
    const oid = e.currentTarget.dataset.oid;
    const off = (sem.offerings || []).find((o) => o.id === oid);
    if (!off) return;
    const gen = generateLessonsForOffering(sem, off);
    if (gen.length === 0) {
      showToast('Ingen skemadatoer fundet for faget.');
      return;
    }
    await store.upsertLessons(
      off.id,
      [...(off.lessons || []), ...gen],
      `Auto-genererede ${gen.length} datoer`
    );
    showToast(`Genererede ${gen.length} datoer på ${off.title} — vælg nu dato!`);
  });

  widget.querySelector('.tp-confirm-place-btn')?.addEventListener('click', async (e) => {
    const cid = e.currentTarget.dataset.cid;
    const oid = widget.querySelector('.tp-place-off-sel')?.value;
    const lid = widget.querySelector('.tp-place-les-sel')?.value;
    const role = widget.querySelector('.tp-place-role-sel')?.value || 'topic';
    if (!cid || !oid || !lid) return;
    tpPlacingId = null;
    const res = await store.placeChecklistItemOnLesson(cid, oid, lid, role);
    if (res) {
      showToast(
        `✓ Satte "${res.chk.title}" ind på ${res.offering.title} (${formatDanishDate(res.lesson.date)})`
      );
    }
  });

  widget.querySelectorAll('.tp-unlink-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.unlinkChecklistPlacement(btn.dataset.id);
      showToast('Dato-kobling fjernet — touchpoint er åbent igen');
    });
  });

  widget.querySelectorAll('.tp-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.deleteChecklistItem(btn.dataset.id);
      showToast('Touchpoint fjernet fra Kalendertjeklisten');
    });
  });

  widget.querySelectorAll('.tp-jump-offering').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = GROUP_TO_VIEW[btn.dataset.group] || 'faelles';
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view, sub: btn.dataset.oid } }));
    });
  });

  widget.querySelectorAll('.tp-jump-week').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'weeks' } }));
    });
  });

  const sourceKey = `${sourceType}::${sourceId}`;
  const addDrawer = widget.querySelector('.tp-add-drawer');
  const toggleAddBtn = widget.querySelector('.tp-toggle-add-btn');

  toggleAddBtn?.addEventListener('click', () => {
    tpAddOpenSourceKeys.add(sourceKey);
    addDrawer?.classList.remove('hidden');
    toggleAddBtn.classList.add('hidden');
    /** @type {HTMLInputElement | null} */ (widget.querySelector('.tp-add-title-inp'))?.focus();
  });

  widget.querySelector('.tp-cancel-add-btn')?.addEventListener('click', () => {
    tpAddOpenSourceKeys.delete(sourceKey);
    triggerRerender();
  });

  // Hurtigknapper til Optakt (+ Morgensamling, + Højskoleaften, + Orientering, + Teammøde)
  const addForm = widget.querySelector('.tp-add-form');
  const addPresetSel = addForm?.querySelector('.tp-add-preset-sel');
  const addExactWrap = addForm?.querySelector('.tp-add-exact-inputs');
  const addTitleInp = addForm?.querySelector('.tp-add-title-inp');
  const addTargetSel = addForm?.querySelector('.tp-add-target-sel');

  addPresetSel?.addEventListener('change', () => {
    addExactWrap?.classList.toggle('hidden', addPresetSel.value !== 'exact');
  });

  widget.querySelectorAll('.tp-preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!addForm) return;
      if (addTitleInp) {
        addTitleInp.value = chip.dataset.tplTitle || '';
        addTitleInp.focus();
        addTitleInp.select();
      }
      if (addTargetSel && chip.dataset.tplTarget) {
        addTargetSel.value = chip.dataset.tplTarget;
      }
      if (addPresetSel && chip.dataset.tplRel) {
        addPresetSel.value = chip.dataset.tplRel;
        addExactWrap?.classList.add('hidden');
      }
    });
  });

  addForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(addForm);
    const pVal = fdStr(fd, 'timingPreset');
    let wk = Number(fd.get('week') || anchorWeek);
    const wkEndRaw = fd.get('weekEnd');
    let wkEnd = wkEndRaw ? Math.max(wk, Number(wkEndRaw)) : wk;
    let timingMeta = { timingMode: 'exact', relOffsetStart: null, relOffsetEnd: null };

    if (pVal && pVal.includes(':')) {
      const [sOff, eOff] = pVal.split(':').map(Number);
      const calc = computeRelativeTouchpointWeeks(anchorWeek, sOff, eOff, 1, totalWeeks);
      wk = calc.week;
      wkEnd = calc.weekEnd;
      timingMeta = { timingMode: 'relative', relOffsetStart: sOff, relOffsetEnd: eOff };
    }

    await store.addChecklistItem({
      week: wk,
      weekEnd: wkEnd,
      ...timingMeta,
      category: 'Touchpoint',
      title: fdStr(fd, 'title').trim(),
      sourceType,
      sourceId,
      targetOfferingId: fd.get('targetOfferingId') || '',
      owner: store.currentUser?.id || ''
    });
    tpAddOpenSourceKeys.delete(sourceKey);
    showToast('📌 Touchpoint føjet til Kalendertjeklisten!');
  });
}
