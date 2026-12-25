/**
 * Strømlinet Hurtig-Editor Modal til Årskalenderen & Halvårskalenderen (src/ui/).
 * - Virker for alle 3 afdelinger (🔵 VIH, 🟠 VIES, 🟣 KURSUS) med 1-klik sporskift.
 * - Tydelig 3-trins statusvælger: 💡 Forslag · 📅 Planlagt · ✅ Fastlagt.
 * - Klikbare kategorifarver, hurtig-spænd knapper (1 dag / Weekend Fre–Søn / Hele ugen Man–Fre / +1 dag)
 *   og automatisk oprydning af gamle flerdages-spænd ved forkortelse eller sletning.
 * - Sammenfoldelig "⤵ Skyd ned i Indholdsplan & Ugeskema"-boks, så daglig kalenderredigering er lynhurtig.
 */

import {
  enumerateIsoDates,
  formatDanishDate,
  getIsoWeekNumber,
  resolveMasterDateSemesterContext
} from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES, CALENDAR_TRACKS, WEEKEND_SUBTYPES } from '../domain/calendar-meta.js';
import { resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import {
  CALENDAR_STATUS_META,
  computeQuickSpanDates,
  detectContiguousEventSpan,
  normalizeCalendarStatus
} from '../domain/calendar-status.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, fdStr, showToast, showUndoToast } from './utils.js';

function collectCampusContextInSpan(cal, holidayMap, startIso, endIso) {
  const dates = enumerateIsoDates(startIso, endIso >= startIso ? endIso : startIso, 31);
  const holidays = [];
  const vihSet = new Set();
  const viesSet = new Set();
  const kursusSet = new Set();
  const coords = [];

  for (const iso of dates) {
    const hol = holidayMap.get(iso);
    if (hol) holidays.push(`${formatDanishDate(iso)}: ${hol}`);
    const dObj = cal.days?.[iso] || {};
    if (!dObj.vih?._cleared && (dObj.vih?.title || '').trim()) vihSet.add(dObj.vih.title.trim());
    if (!dObj.vies?._cleared && (dObj.vies?.title || '').trim()) viesSet.add(dObj.vies.title.trim());
    if (!dObj.kursus?._cleared && (dObj.kursus?.title || '').trim()) kursusSet.add(dObj.kursus.title.trim());
    if ((dObj.coordNote || '').trim()) coords.push(dObj.coordNote.trim());
  }

  return {
    holidays,
    vihList: [...vihSet],
    viesList: [...viesSet],
    kursusList: [...kursusSet],
    coordNote: coords[0] || ''
  };
}

function spanTouchesWeekend(startIso, endIso) {
  const dates = enumerateIsoDates(startIso, endIso >= startIso ? endIso : startIso, 14);
  return dates.some((iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return dow === 5 || dow === 6 || dow === 0;
  });
}

function renderPushToPlanDetailsHtml(sem, planConn, wkNum, faellesOfferings, curCategory, spanDatesCount) {
  const isLinked = Boolean(planConn?.hasPlanLink);
  const needsHint = Boolean(planConn?.needsPlanLinkHint);
  const defaultSwCat = /** @type {'saerlig_dag' | 'temauge' | 'rejseuge'} */ (
    curCategory === 'rejse_tema' ? (spanDatesCount >= 4 ? 'temauge' : 'saerlig_dag') : 'saerlig_dag'
  );

  return `
    <details class="mcal-push-details" ${isLinked || needsHint ? 'open' : ''}>
      <summary class="mcal-push-summary">
        <span>🔗 Samspil med Indholdsplan &amp; Ugeskema (${escapeHtml(sem.id)} · Uge ${wkNum})</span>
        ${
          isLinked
            ? `<span class="badge badge-ok">${escapeHtml(planConn.badgeIcon)} ${escapeHtml(planConn.label)}</span>`
            : needsHint
              ? '<span class="badge badge-warn">🔸 Mangler skema-kobling</span>'
              : '<span class="small muted">Vælg skema-effekt (særforløb, dagstype, tidsbrik) ▾</span>'
        }
      </summary>
      <div class="mcal-push-plan-box">
        ${
          isLinked
            ? `
          <div class="mcal-linked-banner">
            <div>
              <strong>${escapeHtml(planConn.badgeIcon)} Aktiv i Indholdsplanen:</strong> ${escapeHtml(planConn.label)}
              <div class="small muted">Ændrer du datoer eller titel på forløbet, holdes kalender og ugeskema automatisk i takt.</div>
            </div>
            ${
              planConn.kind === 'special_week' && planConn.specialWeekId
                ? `
              <button type="button" class="btn btn-sm btn-primary btn-mcal-jump-sw" data-sem="${escapeHtml(sem.id)}" data-swid="${escapeHtml(planConn.specialWeekId)}">
                Åbn forløb &amp; modulskema →
              </button>
            `
                : `
              <button type="button" class="btn btn-sm btn-primary btn-mcal-jump-wk" data-sem="${escapeHtml(sem.id)}" data-wk="${planConn.weekNum || wkNum}">
                Åbn Uge ${planConn.weekNum || wkNum}-skema →
              </button>
            `
            }
          </div>
        `
            : needsHint
              ? `
          <div class="small" style="margin-bottom:.5rem;color:var(--color-warn-text);font-weight:600;">
            🔸 Dette punkt står lige nu kun i Årskalenderen. Vælg herunder hvordan det skal påvirke undervisning og ugeskema:
          </div>
        `
              : ''
        }

        <div class="mcal-push-actions">
          <div class="mpa-row">
            <span class="small"><strong>1. Forløb m. eget modulskema:</strong></span>
            <select id="mpa-sw-cat" style="width:198px;padding:.2rem .35rem;font-size:.79rem;">
              <option value="saerlig_dag" ${defaultSwCat === 'saerlig_dag' ? 'selected' : ''}>⭐ Særlig dag / Forløb (1–3 dage)</option>
              <option value="temauge" ${defaultSwCat === 'temauge' ? 'selected' : ''}>🎭 Temauge (erstatter normaluge)</option>
              <option value="rejseuge" ${defaultSwCat === 'rejseuge' ? 'selected' : ''}>✈️ Rejseuge (m. afrejse/overnat.)</option>
            </select>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-sw" data-sem="${escapeHtml(sem.id)}">Opret forløb →</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>2. Dagstype på hverdag(e):</strong></span>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-alt" data-sem="${escapeHtml(sem.id)}" title="Normalfag udgår på de valgte hverdage (eleverne har alternativt program)">🔄 Alternativt program</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-off" data-sem="${escapeHtml(sem.id)}" title="Markér valgte hverdage som undervisningsfri / restitution">🏖️ Undervisningsfri</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>3. Enkelt tidsbrik i Uge ${wkNum}:</strong></span>
            <input type="time" id="mpa-start" value="16:00" style="width:88px;padding:.2rem .35rem;font-size:.79rem;" />
            <span>–</span>
            <input type="time" id="mpa-end" value="17:30" style="width:88px;padding:.2rem .35rem;font-size:.79rem;" />
            <select id="mpa-type" style="width:122px;padding:.2rem .35rem;font-size:.79rem;">
              <option value="undervisning">Undervisning</option>
              <option value="samvaer">Pæd. samvær</option>
            </select>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-block" data-sem="${escapeHtml(sem.id)}">🧱 Læg i skema</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>4. Optakt 2 uger før:</strong></span>
            <select id="mpa-target-off" style="max-width:190px;padding:.2rem .35rem;font-size:.79rem;">
              <option value="">👌 Generelt på Kalendertjeklisten</option>
              ${faellesOfferings.map((o) => `<option value="${escapeHtml(o.id)}">→ ${escapeHtml(o.title)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-chk" data-sem="${escapeHtml(sem.id)}">📌 Touchpoint</button>
          </div>
        </div>
      </div>
    </details>
  `;
}

/**
 * Renderer den hurtige kalender-editor modal.
 */
export function renderCalendarQuickModalHtml({
  startIso,
  endIso = '',
  explicitRange = false,
  track = 'vih',
  cal,
  holidayMap,
  store
}) {
  /** @type {'vih' | 'vies' | 'kursus'} */
  const activeTrack = track === 'vies' || track === 'kursus' ? track : 'vih';
  const trackMeta = CALENDAR_TRACKS[activeTrack];
  const rawItem = !cal.days?.[startIso]?.[activeTrack]?._cleared ? cal.days?.[startIso]?.[activeTrack] : null;
  const hasExisting = Boolean(rawItem && String(rawItem.title || '').trim());

  const detectedSpan =
    !explicitRange && hasExisting
      ? detectContiguousEventSpan(cal.days, startIso, activeTrack)
      : { origStartIso: startIso, origEndIso: endIso && endIso >= startIso ? endIso : startIso, dayCount: 1 };

  const effStartIso = explicitRange ? startIso : detectedSpan.origStartIso;
  const effEndIso = explicitRange
    ? endIso && endIso >= startIso
      ? endIso
      : startIso
    : detectedSpan.origEndIso;
  const spanDatesCount = enumerateIsoDates(effStartIso, effEndIso, 60).length;

  const planConn =
    activeTrack === 'vih' ? resolveIsoPlanConnection(store.state.semesters, effStartIso, rawItem) : null;
  const curStatus = hasExisting
    ? normalizeCalendarStatus(rawItem.status, rawItem.title)
    : planConn?.hasPlanLink
      ? 'confirmed'
      : 'planned';
  const curCategory = rawItem?.category || planConn?.categoryId || 'faellesskab';
  const curWeekendType = rawItem?.weekendType || '';
  const curAudience = rawItem?.audience === 'staff' ? 'staff' : 'all';
  const prefilledTitle = rawItem?.title || (planConn?.hasPlanLink ? planConn.label : '');

  const campusCtx = collectCampusContextInSpan(cal, holidayMap, effStartIso, effEndIso);
  const otherAlerts = [];
  for (const h of campusCtx.holidays) otherAlerts.push(`<span>🎉 ${escapeHtml(h)}</span>`);
  if (activeTrack !== 'vih' && campusCtx.vihList.length) {
    otherAlerts.push(`<span>🔵 VIH: <strong>${escapeHtml(campusCtx.vihList.join(' · '))}</strong></span>`);
  }
  if (activeTrack !== 'vies' && campusCtx.viesList.length) {
    otherAlerts.push(`<span>🟠 VIES: <strong>${escapeHtml(campusCtx.viesList.join(' · '))}</strong></span>`);
  }
  if (activeTrack !== 'kursus' && campusCtx.kursusList.length) {
    otherAlerts.push(
      `<span>🟣 Kursus: <strong>${escapeHtml(campusCtx.kursusList.join(' · '))}</strong></span>`
    );
  }

  const wkNum = getIsoWeekNumber(effStartIso);
  const semCtx = resolveMasterDateSemesterContext(store.state.semesters, effStartIso);
  const sem = semCtx.semester;
  const faellesOfferings = sem
    ? (sem.offerings || []).filter((o) => !o.archived && o.group === 'faelles')
    : [];
  const showWeekendField =
    activeTrack === 'vih' &&
    (Boolean(curWeekendType) ||
      curCategory === 'weekend' ||
      curCategory === 'rejse_tema' ||
      spanTouchesWeekend(effStartIso, effEndIso));
  const hasExtraNotes = Boolean(
    rawItem?.time || rawItem?.notes || campusCtx.coordNote || curAudience === 'staff'
  );

  return `
    <div class="modal-card mcal-quick-modal" style="max-width:640px;">
      <div class="modal-head">
        <div class="modal-head-text">
          <h2 style="margin:0;">${escapeHtml(trackMeta.label)} — ${escapeHtml(formatDanishDate(effStartIso))}${effEndIso > effStartIso ? ` → ${escapeHtml(formatDanishDate(effEndIso))}` : ''} <span class="muted">(Uge ${wkNum})</span></h2>
        </div>
        <button type="button" class="modal-close-corner" id="mcal-det-close" title="Luk (Esc)">✕</button>
      </div>

      <!-- SPOR-SKIFTER (VIH · VIES · KURSUS) -->
      <div class="mcal-modal-tracks">
        ${Object.values(CALENDAR_TRACKS)
          .map((tr) => {
            const hasOnTrack =
              (tr.id === 'vih' && campusCtx.vihList.length > 0) ||
              (tr.id === 'vies' && campusCtx.viesList.length > 0) ||
              (tr.id === 'kursus' && campusCtx.kursusList.length > 0);
            return `
            <button type="button" class="mcal-mtrack-tab ${tr.id === activeTrack ? 'active' : ''}" data-modal-track="${tr.id}">
              <span>${escapeHtml(tr.label)}</span>
              ${hasOnTrack ? '<span class="mmt-dot" title="Har aktivitet på datospændet">●</span>' : ''}
            </button>
          `;
          })
          .join('')}
      </div>

      ${
        otherAlerts.length > 0
          ? `
        <div class="mcal-house-banner">
          <strong>Samme dato i huset:</strong>
          ${otherAlerts.join('')}
        </div>
      `
          : ''
      }

      <form id="mcal-detail-form" class="stack-form"
            data-track="${escapeHtml(activeTrack)}"
            data-orig-start="${escapeHtml(hasExisting ? detectedSpan.origStartIso : '')}"
            data-orig-end="${escapeHtml(hasExisting ? detectedSpan.origEndIso : '')}">
        <label style="margin-bottom:.1rem;">Aktivitet / Begivenhed på ${escapeHtml(trackMeta.label)}
          <input type="text" name="title" id="mcal-quick-title-inp" value="${escapeHtml(prefilledTitle)}"
                 placeholder="${activeTrack === 'vih' ? 'Fx Musik på scenen, Aktivitetsweekend, Idrætsdag...' : `Aktivitet på ${trackMeta.fullLabel}...`}"
                 required autocomplete="off" />
        </label>

        <!-- SKARP 3-TRINS STATUSVÆLGER -->
        <div>
          <div class="small muted" style="font-weight:700;margin-bottom:.3rem;">Planlægningsstadie</div>
          <input type="hidden" name="status" id="mcal-status-hidden" value="${escapeHtml(curStatus)}" />
          <div class="mcal-stage-picker" role="radiogroup" aria-label="Vælg planlægningsstadie">
            ${Object.values(CALENDAR_STATUS_META)
              .map(
                (st) => `
              <button type="button" class="mcal-stage-card ${curStatus === st.id ? 'is-selected' : ''} is-${st.id}" data-pick-status="${st.id}">
                <strong>${escapeHtml(st.label)}</strong>
                <span>${escapeHtml(st.hint)}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>

        <!-- DATO-SPÆND + 1-KLIK HURTIG-KNAPPER -->
        <div class="mcal-span-box">
          <div class="mcal-span-inputs">
            <label>Fra dato
              <input type="date" name="startIso" id="mcal-span-start" value="${escapeHtml(effStartIso)}" required />
            </label>
            <label>Til dato
              <input type="date" name="endIso" id="mcal-span-end" value="${escapeHtml(effEndIso)}" required />
            </label>
          </div>
          <div class="mcal-quick-spans">
            <span class="small muted">Hurtig-spænd:</span>
            <button type="button" class="chip chip-btn btn-mcal-qspan" data-qspan="single">Kun 1 dag</button>
            <button type="button" class="chip chip-btn btn-mcal-qspan" data-qspan="plus1">+1 dag</button>
            <button type="button" class="chip chip-btn btn-mcal-qspan" data-qspan="weekend">Fre–Søn (Weekend)</button>
            <button type="button" class="chip chip-btn btn-mcal-qspan" data-qspan="workweek">Man–Fre (Uge)</button>
          </div>
        </div>

        ${
          activeTrack === 'vih'
            ? `
          <!-- KLIKBARE KATEGORI-CHIPS -->
          <div>
            <div class="small muted" style="font-weight:700;margin-bottom:.3rem;">Kategori</div>
            <input type="hidden" name="category" id="mcal-cat-hidden" value="${escapeHtml(curCategory)}" />
            <div class="mcal-cat-chips">
              ${Object.values(CALENDAR_CATEGORIES)
                .map(
                  (c) => `
                <button type="button" class="mcal-cat-pick ${curCategory === c.id ? 'is-selected' : ''}"
                        data-pick-cat="${c.id}"
                        style="--cat-bg:${c.bg};--cat-fg:${c.fg};--cat-col:${c.color};">
                  ${escapeHtml(c.label)}
                </button>
              `
                )
                .join('')}
            </div>
          </div>

          <div id="mcal-wknd-type-wrap" class="${showWeekendField ? '' : 'hidden'}">
            <label>Weekend-kvotetype (tæller automatisk i weekend-regnskabet)
              <select name="weekendType" id="mcal-wknd-sel">
                <option value="">— Ingen / Almindelig —</option>
                ${Object.values(WEEKEND_SUBTYPES)
                  .map(
                    (w) =>
                      `<option value="${w.id}" ${curWeekendType === w.id ? 'selected' : ''}>${escapeHtml(w.label)}</option>`
                  )
                  .join('')}
              </select>
            </label>
          </div>
        `
            : ''
        }

        <!-- EKSTRA DETALJER (Klokkeslæt, Målgruppe, Noter & Koordinering) -->
        <details class="mcal-extra-details" ${hasExtraNotes ? 'open' : ''}>
          <summary class="small muted" style="cursor:pointer;font-weight:700;">
            ➕ Klokkeslæt, målgruppe, noter &amp; afdelings-koordinering ${hasExtraNotes ? '(udfyldt)' : '(valgfri)'}
          </summary>
          <div class="stack-form" style="margin-top:.55rem;">
            <div class="form-grid" style="grid-template-columns: 1fr 1fr;">
              <label>Evt. klokkeslæt
                <input type="text" name="time" value="${escapeHtml(rawItem?.time || '')}" placeholder="Fx 19:30-21:00" />
              </label>
              ${
                activeTrack === 'vih'
                  ? `
                <label>Målgruppe
                  <select name="audience">
                    <option value="all" ${curAudience !== 'staff' ? 'selected' : ''}>🎓 Elever &amp; Lærere</option>
                    <option value="staff" ${curAudience === 'staff' ? 'selected' : ''}>👥 Kun Lærere / Personale</option>
                  </select>
                </label>
              `
                  : `<div></div>`
              }
            </div>
            <label>⚠️ Tværgående koordineringsnote (VIH · VIES · Kursus)
              <input type="text" name="coordNote" value="${escapeHtml(campusCtx.coordNote)}" placeholder="Fx Foredragssal eller hal aftalt med VIES..." />
            </label>
            <label>Praktisk note / lokale / ansvarlige
              <textarea name="notes" rows="2" placeholder="Noter til kalenderpunktet...">${escapeHtml(rawItem?.notes || '')}</textarea>
            </label>
          </div>
        </details>

        <div class="mcal-modal-foot">
          ${
            hasExisting
              ? `
            <button type="button" class="btn btn-sm btn-danger-outline" id="mcal-det-clear">
              🗑 Ryd ${detectedSpan.dayCount > 1 ? `hele forløbet (${detectedSpan.dayCount} dage)` : 'datoen'}
            </button>
          `
              : '<span></span>'
          }
          <div style="display:flex;gap:.4rem;align-items:center;">
            ${spanDatesCount > 1 ? `<span class="small muted">${spanDatesCount} dage valgt</span>` : ''}
            <button type="submit" class="btn btn-primary btn-sm">✓ Gem i kalenderen</button>
          </div>
        </div>
      </form>

      ${
        activeTrack === 'vih' && !store.isCalendarOnlyUser() && sem
          ? renderPushToPlanDetailsHtml(sem, planConn, wkNum, faellesOfferings, curCategory, spanDatesCount)
          : ''
      }
    </div>
  `;
}

/**
 * Binder events på den hurtige kalender-modal.
 */
export function bindCalendarQuickModalEvents({ detModal, store, onClose, onSwitchTrack }) {
  if (!detModal) return;
  const form = /** @type {HTMLFormElement | null} */ (detModal.querySelector('#mcal-detail-form'));
  if (!form) return;

  const activeTrack = /** @type {'vih' | 'vies' | 'kursus'} */ (form.dataset.track || 'vih');
  const origStartIso = form.dataset.origStart || '';
  const origEndIso = form.dataset.origEnd || '';
  const startInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-span-start'));
  const endInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-span-end'));

  setTimeout(() => {
    const titleInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-quick-title-inp'));
    if (titleInp) {
      titleInp.focus();
      if (!titleInp.value) titleInp.select();
    }
  }, 25);

  detModal.querySelector('#mcal-det-close')?.addEventListener('click', onClose);
  detModal.addEventListener('click', (e) => {
    if (e.target === detModal) onClose();
  });

  // Skift spor (VIH / VIES / KURSUS) på samme valgte datospænd
  detModal.querySelectorAll('[data-modal-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTrack = /** @type {HTMLElement} */ (btn).dataset.modalTrack || 'vih';
      onSwitchTrack(nextTrack, startInp?.value || '', endInp?.value || '');
    });
  });

  // 3-trins status-kort
  const statusHidden = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-status-hidden'));
  form.querySelectorAll('[data-pick-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = /** @type {HTMLElement} */ (btn).dataset.pickStatus || 'planned';
      if (statusHidden) statusHidden.value = picked;
      form.querySelectorAll('[data-pick-status]').forEach((b) => {
        b.classList.toggle('is-selected', /** @type {HTMLElement} */ (b).dataset.pickStatus === picked);
      });
    });
  });

  // Klikbare kategori-chips + automatisk visning af weekend-kvotetype
  const catHidden = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-cat-hidden'));
  const wkndWrap = form.querySelector('#mcal-wknd-type-wrap');
  const refreshWkndVisibility = () => {
    if (!wkndWrap) return;
    const cat = catHidden?.value || 'faellesskab';
    const s = startInp?.value || '';
    const e = endInp?.value || s;
    const show = cat === 'weekend' || cat === 'rejse_tema' || (s && spanTouchesWeekend(s, e));
    wkndWrap.classList.toggle('hidden', !show);
  };

  form.querySelectorAll('[data-pick-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = /** @type {HTMLElement} */ (btn).dataset.pickCat || 'faellesskab';
      if (catHidden) catHidden.value = picked;
      form.querySelectorAll('[data-pick-cat]').forEach((b) => {
        b.classList.toggle('is-selected', /** @type {HTMLElement} */ (b).dataset.pickCat === picked);
      });
      refreshWkndVisibility();
    });
  });

  // Hurtig-spænd knapper (Kun 1 dag / +1 dag / Fre-Søn / Man-Fre)
  form.querySelectorAll('.btn-mcal-qspan').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!startInp || !endInp) return;
      const preset = /** @type {'single' | 'weekend' | 'workweek' | 'plus1'} */ (
        /** @type {HTMLElement} */ (btn).dataset.qspan || 'single'
      );
      const next = computeQuickSpanDates(startInp.value, preset, endInp.value);
      startInp.value = next.startIso;
      endInp.value = next.endIso;
      refreshWkndVisibility();
    });
  });

  startInp?.addEventListener('change', () => {
    if (endInp && startInp.value && endInp.value < startInp.value) {
      endInp.value = startInp.value;
    }
    refreshWkndVisibility();
  });
  endInp?.addEventListener('change', refreshWkndVisibility);

  // Slet / Ryd hele spændet
  detModal.querySelector('#mcal-det-clear')?.addEventListener('click', async () => {
    const clearStart = origStartIso || startInp?.value || '';
    const clearEnd = origEndIso || endInp?.value || clearStart;
    onClose();
    if (activeTrack === 'vih') {
      await store.updateMasterCalendarVihDetail({
        startIso: clearStart,
        endIso: clearEnd,
        title: ''
      });
    } else {
      await store.updateMasterCalendarOtherTrackSpan({
        track: activeTrack,
        startIso: clearStart,
        endIso: clearEnd,
        title: ''
      });
    }
    const latestTrash = store.getAllTrashItems().find((t) => t.kind === 'calendar_event');
    showUndoToast(
      `🗑 Ryddede ${CALENDAR_TRACKS[activeTrack]?.label || activeTrack} på datospændet`,
      latestTrash ? () => store.restoreTrashItem(latestTrash.id) : null
    );
  });

  // Gem kalenderbegivenhed
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const sIso = fdStr(fd, 'startIso');
    const eIso = fdStr(fd, 'endIso') || sIso;
    const title = fdStr(fd, 'title').trim();
    const status = fdStr(fd, 'status') || 'planned';
    const time = fdStr(fd, 'time');
    const notes = fdStr(fd, 'notes');
    const coordNote = fdStr(fd, 'coordNote');

    onClose();
    if (activeTrack === 'vih') {
      await store.updateMasterCalendarVihDetail({
        startIso: sIso,
        endIso: eIso,
        origStartIso,
        origEndIso,
        title,
        category: fdStr(fd, 'category') || 'faellesskab',
        weekendType: fdStr(fd, 'weekendType'),
        status,
        audience: fdStr(fd, 'audience') || 'all',
        time,
        notes,
        coordNote
      });
    } else {
      await store.updateMasterCalendarOtherTrackSpan({
        track: activeTrack,
        startIso: sIso,
        endIso: eIso,
        origStartIso,
        origEndIso,
        title,
        status,
        time,
        notes,
        coordNote
      });
    }
    const stLbl = CALENDAR_STATUS_META[normalizeCalendarStatus(status, title)]?.label || 'Gemt';
    showToast(`${stLbl}: "${title}" gemt!`);
  });

  // Top-down: Skyd ned i Indholdsplanen & Ugeskemaet
  const readCurrentFormMeta = () => {
    const fd = new FormData(form);
    return {
      title: fdStr(fd, 'title').trim() || 'Kalenderbegivenhed',
      startIso: fdStr(fd, 'startIso') || origStartIso,
      endIso: fdStr(fd, 'endIso') || fdStr(fd, 'startIso') || origStartIso,
      category: fdStr(fd, 'category') || 'faellesskab',
      origStartIso,
      origEndIso
    };
  };

  detModal.querySelectorAll('.btn-mcal-jump-sw').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bEl = /** @type {HTMLElement} */ (btn);
      const semId = bEl.dataset.sem;
      if (semId && store.currentSemesterId !== semId) {
        store.setCurrentSemester(semId);
      }
      onClose();
      selectSpecialWeekInView(bEl.dataset.swid);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });
  });

  detModal.querySelectorAll('.btn-mcal-jump-wk').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bEl = /** @type {HTMLElement} */ (btn);
      const semId = bEl.dataset.sem;
      if (semId && store.currentSemesterId !== semId) {
        store.setCurrentSemester(semId);
      }
      onClose();
      window.dispatchEvent(
        new CustomEvent('vih:navigate', {
          detail: { view: 'overview', sub: 'weeks', focusWeekNum: Number(bEl.dataset.wk || 1) }
        })
      );
    });
  });

  detModal.querySelector('#btn-mpa-push-block')?.addEventListener('click', async (e) => {
    const semId = /** @type {HTMLElement} */ (e.currentTarget).dataset.sem;
    const meta = readCurrentFormMeta();
    const start =
      /** @type {HTMLInputElement | null} */ (detModal.querySelector('#mpa-start'))?.value || '16:00';
    const end = /** @type {HTMLInputElement | null} */ (detModal.querySelector('#mpa-end'))?.value || '17:30';
    const type =
      /** @type {HTMLSelectElement | null} */ (detModal.querySelector('#mpa-type'))?.value || 'undervisning';
    await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed', time: `${start}-${end}` });
    onClose();
    const res = await store.pushCalendarItemToWeekScheduleBlock({
      semId,
      isoDate: meta.startIso,
      title: meta.title,
      start,
      end,
      type,
      ubakPct: 80,
      category: meta.category
    });
    if (res) showToast(`🧱 Lagde "${meta.title}" (${start}–${end}) ind i Uge ${res.week}-skemaet!`);
  });

  detModal.querySelector('#btn-mpa-push-sw')?.addEventListener('click', async (e) => {
    const semId = /** @type {HTMLElement} */ (e.currentTarget).dataset.sem;
    const meta = readCurrentFormMeta();
    const chosenCat =
      /** @type {HTMLSelectElement | null} */ (detModal.querySelector('#mpa-sw-cat'))?.value || 'saerlig_dag';
    const chosenIcon =
      chosenCat === 'rejseuge'
        ? '✈️'
        : chosenCat === 'temauge'
          ? '🎭'
          : CALENDAR_CATEGORIES[meta.category]?.label?.split(' ')[0] || '⭐';
    await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed' });
    onClose();
    const created = await store.pushCalendarRangeToSpecialWeek({
      semId,
      startIso: meta.startIso,
      endIso: meta.endIso,
      title: meta.title,
      specialCategory: chosenCat,
      icon: chosenIcon
    });
    if (created) {
      selectSpecialWeekInView(created.id);
      showToast(
        `${chosenIcon} Oprettede "${created.title}" (Uge ${created.week}) under Rejser, Temauger & Dage!`
      );
    }
  });

  const bindDayModePush = (selector, mode, okPrefix) => {
    detModal.querySelector(selector)?.addEventListener('click', async (e) => {
      const semId = /** @type {HTMLElement} */ (e.currentTarget).dataset.sem;
      const meta = readCurrentFormMeta();
      await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed' });
      onClose();
      const ok = await store.pushCalendarDayToWeekMode({
        semId,
        isoDate: meta.startIso,
        endIso: meta.endIso,
        mode,
        label: meta.title
      });
      if (ok) showToast(`${okPrefix} (${meta.title}) i ugeskemaet!`);
      else showToast('Vælg mindst én hverdag (Man–Fre) for at ændre ugeskemaets dagstype.');
    });
  };
  bindDayModePush('#btn-mpa-push-alt', 'alt_program', '🔄 Satte til Alternativt program');
  bindDayModePush('#btn-mpa-push-off', 'off_day', '🏖️ Satte til Undervisningsfri');

  detModal.querySelector('#btn-mpa-push-chk')?.addEventListener('click', async (e) => {
    const semId = /** @type {HTMLElement} */ (e.currentTarget).dataset.sem;
    const meta = readCurrentFormMeta();
    const targetOffId =
      /** @type {HTMLSelectElement | null} */ (detModal.querySelector('#mpa-target-off'))?.value || '';
    await store.updateMasterCalendarVihDetail({ ...meta, status: 'planned' });
    onClose();
    const calc = await store.pushCalendarItemToChecklist({
      semId,
      isoDate: meta.startIso,
      title: meta.title,
      weeksBefore: 2,
      targetOfferingId: targetOffId
    });
    if (calc)
      showToast(`📌 Tilføjede optakt/orientering i Uge ${calc.week}–${calc.weekEnd} på Kalendertjeklisten!`);
  });
}
