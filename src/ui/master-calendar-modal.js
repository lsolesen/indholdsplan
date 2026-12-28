/**
 * Kompakt Hurtig-Editor Modal til Kalenderen (`src/ui/master-calendar-modal.js`).
 * - Understøtter flere kalenderpunkter på samme dato (skift mellem dagens punkter eller klik "+ Nyt punkt").
 * - Redigerbar titel direkte i toppen + 2-trins toggle på linje med titlen: 💡 Forslag / ☑️ Planlagt.
 * - Datoer + Evt. klokkeslæt på én samlet række med live udtræk af ugedag, dato og ISO-ugenummer.
 * - "🔗 Samspil med indholdsplan" starter altid lukket som standard og ligger OVER Gem-knappen.
 */

import {
  calendarItemsMatchTarget,
  detectContiguousEventSpanForItem,
  getCalendarTrackItems
} from '../domain/calendar-day-items.js';
import {
  enumerateIsoDates,
  formatDanishDate,
  getIsoWeekNumber,
  resolveMasterDateSemesterContext
} from '../domain/calendar-engine.js';
import { CALENDAR_CATEGORIES, CALENDAR_TRACKS, WEEKEND_SUBTYPES } from '../domain/calendar-meta.js';
import { resolveIsoPlanConnection } from '../domain/calendar-plan-bridge.js';
import { normalizeCalendarStatus } from '../domain/calendar-status.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, fdStr, showToast, showUndoToast } from './utils.js';

const WD_NAMES_SHORT = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];

function formatAutoDateMetaText(startIso, endIso) {
  if (!startIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso)) return '';
  const effEnd = endIso && /^\d{4}-\d{2}-\d{2}$/.test(endIso) && endIso >= startIso ? endIso : startIso;
  const [sY, sM, sD] = startIso.split('-').map(Number);
  const [eY, eM, eD] = effEnd.split('-').map(Number);
  const sDow = WD_NAMES_SHORT[new Date(Date.UTC(sY, sM - 1, sD)).getUTCDay()];
  const eDow = WD_NAMES_SHORT[new Date(Date.UTC(eY, eM - 1, eD)).getUTCDay()];
  const sWk = getIsoWeekNumber(startIso);
  const eWk = getIsoWeekNumber(effEnd);
  const sDm = `${String(sD).padStart(2, '0')}/${String(sM).padStart(2, '0')}`;
  const eDm = `${String(eD).padStart(2, '0')}/${String(eM).padStart(2, '0')}`;

  if (effEnd === startIso) {
    return `${sDow} ${sDm}-${sY} · Uge ${sWk}`;
  }
  const dayCount = enumerateIsoDates(startIso, effEnd, 62).length;
  const wkTxt = sWk === eWk ? `Uge ${sWk}` : `Uge ${sWk}–${eWk}`;
  return `${sDow} ${sDm} → ${eDow} ${eDm} · ${wkTxt} (${dayCount} dage)`;
}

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
    for (const it of getCalendarTrackItems(dObj, 'vih')) vihSet.add(it.title);
    for (const it of getCalendarTrackItems(dObj, 'vies')) viesSet.add(it.title);
    for (const it of getCalendarTrackItems(dObj, 'kursus')) kursusSet.add(it.title);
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

  // Starter ALTID lukket som standard (uden `open`-attribut), men viser aktuel koblingsstatus på linjen
  return `
    <details class="mcal-push-details">
      <summary class="mcal-push-summary">
        <span>🔗 Samspil med indholdsplan <span class="muted" style="font-weight:600;">(${escapeHtml(sem.id)} · Uge ${wkNum})</span></span>
        ${
          isLinked
            ? `<span class="badge badge-ok">${escapeHtml(planConn.badgeIcon)} ${escapeHtml(planConn.label)}</span>`
            : needsHint
              ? '<span class="badge badge-warn">🔸 Ukoblet</span>'
              : '<span class="small muted">Fold ud ▾</span>'
        }
      </summary>
      <div class="mcal-push-plan-box">
        ${
          isLinked
            ? `
          <div class="mcal-linked-banner">
            <div>
              <strong>${escapeHtml(planConn.badgeIcon)} Aktiv i indholdsplanen:</strong> ${escapeHtml(planConn.label)}
            </div>
            ${
              planConn.kind === 'special_week' && planConn.specialWeekId
                ? `
              <button type="button" class="btn btn-sm btn-primary btn-mcal-jump-sw" data-sem="${escapeHtml(sem.id)}" data-swid="${escapeHtml(planConn.specialWeekId)}">
                Åbn forløb →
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
            : ''
        }

        <div class="mcal-push-actions">
          <div class="mpa-row">
            <span class="small"><strong>1. Særforløb:</strong></span>
            <select id="mpa-sw-cat" style="width:190px;padding:.2rem .35rem;font-size:.79rem;">
              <option value="saerlig_dag" ${defaultSwCat === 'saerlig_dag' ? 'selected' : ''}>⭐ Særlig dag (1–3 dage)</option>
              <option value="temauge" ${defaultSwCat === 'temauge' ? 'selected' : ''}>🎭 Temauge</option>
              <option value="rejseuge" ${defaultSwCat === 'rejseuge' ? 'selected' : ''}>✈️ Rejseuge</option>
            </select>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-sw" data-sem="${escapeHtml(sem.id)}">Opret forløb →</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>2. Dagstype:</strong></span>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-alt" data-sem="${escapeHtml(sem.id)}" title="Normalfag udgår på valgte hverdage">🔄 Alternativt program</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-off" data-sem="${escapeHtml(sem.id)}" title="Markér valgte hverdage som undervisningsfri">🏖️ Undervisningsfri</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>3. Tidsbrik (Uge ${wkNum}):</strong></span>
            <input type="time" id="mpa-start" value="16:00" style="width:84px;padding:.2rem .3rem;font-size:.79rem;" />
            <span>–</span>
            <input type="time" id="mpa-end" value="17:30" style="width:84px;padding:.2rem .3rem;font-size:.79rem;" />
            <select id="mpa-type" style="width:118px;padding:.2rem .3rem;font-size:.79rem;">
              <option value="undervisning">Undervisning</option>
              <option value="samvaer">Pæd. samvær</option>
            </select>
            <button type="button" class="btn btn-sm btn-outline" id="btn-mpa-push-block" data-sem="${escapeHtml(sem.id)}">🧱 Læg i skema</button>
          </div>

          <div class="mpa-row">
            <span class="small"><strong>4. Optakt 2 uger før:</strong></span>
            <select id="mpa-target-off" style="max-width:185px;padding:.2rem .35rem;font-size:.79rem;">
              <option value="">👌 Kalendertjeklisten</option>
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
 * Renderer den kompakte kalender-editor modal.
 */
export function renderCalendarQuickModalHtml({
  startIso,
  endIso = '',
  explicitRange = false,
  track = 'vih',
  itemId = '',
  itemTitle = '',
  createNew = false,
  cal,
  holidayMap,
  store
}) {
  /** @type {'vih' | 'vies' | 'kursus'} */
  const activeTrack = track === 'vies' || track === 'kursus' ? track : 'vih';
  const trackMeta = CALENDAR_TRACKS[activeTrack];
  const anchorItems = getCalendarTrackItems(cal.days?.[startIso], activeTrack);

  const selectedExisting = createNew
    ? null
    : (itemId || itemTitle
        ? anchorItems.find((it) => calendarItemsMatchTarget(it, { id: itemId, title: itemTitle }))
        : null) ||
      anchorItems[0] ||
      null;

  const hasExisting = Boolean(selectedExisting && String(selectedExisting.title || '').trim());
  const isAddingExtraItem = Boolean(!hasExisting && anchorItems.length > 0);

  const detectedSpan =
    !explicitRange && hasExisting
      ? detectContiguousEventSpanForItem(cal.days, startIso, activeTrack, selectedExisting)
      : { origStartIso: startIso, origEndIso: endIso && endIso >= startIso ? endIso : startIso, dayCount: 1 };

  const effStartIso = explicitRange || !hasExisting ? startIso : detectedSpan.origStartIso;
  const effEndIso =
    explicitRange || !hasExisting
      ? endIso && endIso >= startIso
        ? endIso
        : startIso
      : detectedSpan.origEndIso;
  const spanDates = enumerateIsoDates(effStartIso, effEndIso, 60);
  const spanDatesCount = spanDates.length;

  const planConn =
    activeTrack === 'vih'
      ? resolveIsoPlanConnection(store.state.semesters, effStartIso, selectedExisting)
      : null;
  const rawNormStatus = hasExisting
    ? normalizeCalendarStatus(selectedExisting.status, selectedExisting.title)
    : 'confirmed';
  const isProposal = rawNormStatus === 'proposal';
  const curCategory =
    selectedExisting?.category || (isAddingExtraItem ? 'personale' : planConn?.categoryId || 'faellesskab');
  const curWeekendType = selectedExisting?.weekendType || '';
  const curAudience =
    selectedExisting?.audience === 'staff' || (isAddingExtraItem && curCategory === 'personale')
      ? 'staff'
      : 'all';
  const prefilledTitle = hasExisting
    ? selectedExisting.title
    : !isAddingExtraItem && planConn?.hasPlanLink
      ? planConn.label
      : '';

  const isViggoSynced =
    hasExisting &&
    activeTrack !== 'kursus' &&
    spanDates.every((iso) => {
      const matchOnDay = getCalendarTrackItems(cal.days?.[iso], activeTrack).find((it) =>
        calendarItemsMatchTarget(it, selectedExisting)
      );
      return Boolean(matchOnDay?.viggo?.synced);
    });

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
    curCategory !== 'personale' &&
    (Boolean(curWeekendType) ||
      curCategory === 'weekend' ||
      curCategory === 'rejse_tema' ||
      (!isAddingExtraItem && spanTouchesWeekend(effStartIso, effEndIso)));
  const hasExtraNotes = Boolean(selectedExisting?.notes || campusCtx.coordNote || curAudience === 'staff');

  return `
    <div class="modal-card mcal-quick-modal mcal-compact-modal" style="max-width:620px;">
      <!-- TOPBAR: SPOR-SKIFTER + LUK -->
      <div class="mcal-compact-top">
        <div class="mcal-modal-tracks" style="margin:0;flex:1;">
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
        <button type="button" class="modal-close-corner" id="mcal-det-close" title="Luk (Esc)">✕</button>
      </div>

      ${
        anchorItems.length > 0
          ? `
        <!-- PUNKTER PÅ DATOEN (SKIFT MELLEM PUNKTER ELLER TILFØJ NYT PUNKT SAMME DAG) -->
        <div class="mcal-day-items-bar" role="tablist" aria-label="Kalenderpunkter på ${escapeHtml(formatDanishDate(startIso))}">
          ${anchorItems
            .map((it) => {
              const isAct = Boolean(hasExisting && calendarItemsMatchTarget(it, selectedExisting));
              const itCat =
                activeTrack === 'vih'
                  ? CALENDAR_CATEGORIES[it.category] || CALENDAR_CATEGORIES.faellesskab
                  : null;
              const itProp = normalizeCalendarStatus(it.status, it.title) === 'proposal';
              return `
                <button type="button"
                        class="mcal-day-item-pill ${isAct ? 'is-active' : ''}"
                        data-switch-item-id="${escapeHtml(it.id || '')}"
                        data-switch-item-title="${escapeHtml(it.title)}"
                        title="Redigér '${escapeHtml(it.title)}'">
                  ${itCat ? `<span class="mdip-dot" style="background:${itCat.color};"></span>` : ''}
                  <span class="mdip-txt">${itProp ? '💡 ' : ''}${escapeHtml(it.title)}</span>
                  ${it.audience === 'staff' ? '<span class="mdip-aud" title="Kun lærere">👥</span>' : ''}
                </button>
              `;
            })
            .join('')}
          <button type="button"
                  class="mcal-day-item-pill is-add-new ${!hasExisting ? 'is-active' : ''}"
                  id="btn-mcal-add-another"
                  title="Opret endnu et kalenderpunkt på ${escapeHtml(formatDanishDate(startIso))} (fx et separat lærer- eller elevpunkt)">
            + Nyt punkt
          </button>
        </div>
      `
          : ''
      }

      <form id="mcal-detail-form" class="stack-form mcal-compact-form"
            data-track="${escapeHtml(activeTrack)}"
            data-anchor-iso="${escapeHtml(startIso)}"
            data-orig-start="${escapeHtml(hasExisting ? detectedSpan.origStartIso : '')}"
            data-orig-end="${escapeHtml(hasExisting ? detectedSpan.origEndIso : '')}"
            data-orig-item-id="${escapeHtml(hasExisting ? selectedExisting?.id || '' : '')}"
            data-orig-title="${escapeHtml(hasExisting ? selectedExisting?.title || '' : '')}"
            data-append-new="${!hasExisting ? '1' : '0'}">

        <!-- 1. REDIGERBAR TITEL SOM OVERSKRIFT + 2-TRINS STADIE-TOGGLE PÅ SAMME LINJE -->
        <div class="mcal-title-stage-row">
          <input type="text" name="title" id="mcal-quick-title-inp"
                 class="mcal-hero-title-inp"
                 value="${escapeHtml(prefilledTitle)}"
                 placeholder="${
                   isAddingExtraItem
                     ? 'Nyt punkt samme dag (fx PF-møde, Lærermøde, Elevaktivitet)...'
                     : activeTrack === 'vih'
                       ? 'Skriv titel (fx Aktivitetsweekend, Musik på scenen)...'
                       : `Aktivitet på ${trackMeta.fullLabel}...`
                 }"
                 aria-label="Titel på begivenhed"
                 required autocomplete="off" />

          <input type="hidden" name="status" id="mcal-status-hidden" value="${isProposal ? 'proposal' : 'confirmed'}" />
          <div class="mcal-stage-inline-toggle" role="radiogroup" aria-label="Stadie: Forslag eller Planlagt">
            <button type="button"
                    class="mcal-sit-btn ${isProposal ? 'is-active is-prop' : ''}"
                    data-pick-status="proposal"
                    title="💡 Forslag — idé eller prøvedato (ej i Viggo)">
              💡 Forslag
            </button>
            <button type="button"
                    class="mcal-sit-btn ${!isProposal ? 'is-active is-plan' : ''}"
                    data-pick-status="confirmed"
                    title="☑️ Planlagt — besluttet i kalenderen">
              ☑️ Planlagt
            </button>
          </div>
        </div>

        <!-- 2. DATOER + KLOKKESLÆT LIGE UNDER + AUTO UGEDAG & UGENUMMER -->
        <div class="mcal-datetime-strip">
          <div class="mcal-dt-grid">
            <label>Fra dato
              <input type="date" name="startIso" id="mcal-span-start" value="${escapeHtml(effStartIso)}" required />
            </label>
            <label>Til dato
              <input type="date" name="endIso" id="mcal-span-end" value="${escapeHtml(effEndIso)}" required />
            </label>
            <label>Evt. klokkeslæt
              <input type="text" name="time" value="${escapeHtml(selectedExisting?.time || '')}" placeholder="Fx 19:30-21:00" />
            </label>
          </div>
          <div class="mcal-auto-datemeta" id="mcal-auto-datemeta">
            📅 ${escapeHtml(formatAutoDateMetaText(effStartIso, effEndIso))}
          </div>
        </div>

        <!-- 3. OVERLAP I HUSET -->
        ${
          otherAlerts.length > 0
            ? `
          <div class="mcal-house-banner" style="margin:0;">
            <strong>Samme dato i huset:</strong>
            ${otherAlerts.join('')}
          </div>
        `
            : ''
        }

        <!-- 4. KATEGORI (+ WEEKEND-KVOTETYPE HVIS RELEVANT) -->
        ${
          activeTrack === 'vih'
            ? `
          <div>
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
            <label style="margin:0;">Weekend-kvotetype (tæller i weekend-overblikket)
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

        <!-- 5. MÅLGRUPPE, NOTER & KOORDINERING (SKJULT BOKS SOM STANDARD) -->
        <details class="mcal-extra-details" ${hasExtraNotes ? 'open' : ''}>
          <summary class="mcal-fold-summary">
            <span>👥 Målgruppe, noter &amp; koordinering</span>
            <span class="small muted">${hasExtraNotes ? 'Udfyldt ▾' : 'Valgfri ▾'}</span>
          </summary>
          <div class="stack-form" style="margin-top:.45rem;gap:.35rem;">
            <div class="form-grid" style="grid-template-columns: ${activeTrack === 'vih' ? '180px 1fr' : '1fr'};gap:.5rem;">
              ${
                activeTrack === 'vih'
                  ? `
                <label style="margin:0;">Målgruppe
                  <select name="audience" id="mcal-aud-sel">
                    <option value="all" ${curAudience !== 'staff' ? 'selected' : ''}>🎓 Elever &amp; Lærere</option>
                    <option value="staff" ${curAudience === 'staff' ? 'selected' : ''}>👥 Kun Lærere</option>
                  </select>
                </label>
              `
                  : ''
              }
              <label style="margin:0;">⚠️ Tværgående koordineringsnote (VIH · VIES · Kursus)
                <input type="text" name="coordNote" value="${escapeHtml(campusCtx.coordNote)}" placeholder="Fx Foredragssal eller hal aftalt med VIES..." />
              </label>
            </div>
            <label style="margin:0;">Praktisk note / lokale / ansvarlige
              <input type="text" name="notes" value="${escapeHtml(selectedExisting?.notes || '')}" placeholder="Kort note til kalenderpunktet..." />
            </label>
          </div>
        </details>

        <!-- 6. SAMSPIL MED INDHOLDSPLAN (STARTER LUKKET SOM STANDARD, PLACERET OVER GEM-KNAPPEN) -->
        ${
          activeTrack === 'vih' && !store.isCalendarOnlyUser() && sem
            ? renderPushToPlanDetailsHtml(sem, planConn, wkNum, faellesOfferings, curCategory, spanDatesCount)
            : ''
        }

        <!-- 7. BUNDLINJE: VIGGO-CHECKBOX + SLET & GEM -->
        <div class="mcal-modal-foot">
          <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
            ${
              hasExisting
                ? `
              <button type="button" class="btn btn-sm btn-danger-outline" id="mcal-det-clear">
                🗑 Ryd${detectedSpan.dayCount > 1 ? ` (${detectedSpan.dayCount} d.)` : ' punkt'}
              </button>
            `
                : ''
            }
            ${
              activeTrack !== 'kursus'
                ? `
              <label class="mcal-viggo-foot-chk" id="mcal-viggo-foot-wrap" title="Markér når punktet er tastet ind i Viggo">
                <input type="checkbox" name="viggoSynced" id="mcal-viggo-chk" ${isViggoSynced ? 'checked' : ''} />
                <span>🔵 Lagt i Viggo</span>
              </label>
            `
                : ''
            }
          </div>
          <button type="submit" class="btn btn-primary btn-sm">✓ ${isAddingExtraItem ? 'Tilføj punkt' : 'Gem i kalenderen'}</button>
        </div>
      </form>
    </div>
  `;
}

/**
 * Binder events på den kompakte kalender-modal.
 */
export function bindCalendarQuickModalEvents({
  detModal,
  store,
  onClose,
  onSwitchTrack,
  onSwitchItem = null
}) {
  if (!detModal) return;
  const form = /** @type {HTMLFormElement | null} */ (detModal.querySelector('#mcal-detail-form'));
  if (!form) return;

  const activeTrack = /** @type {'vih' | 'vies' | 'kursus'} */ (form.dataset.track || 'vih');
  const anchorIso = form.dataset.anchorIso || '';
  const origStartIso = form.dataset.origStart || '';
  const origEndIso = form.dataset.origEnd || '';
  const origItemId = form.dataset.origItemId || '';
  const origTitle = form.dataset.origTitle || '';
  const appendNew = form.dataset.appendNew === '1';
  const startInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-span-start'));
  const endInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-span-end'));
  const autoMetaEl = form.querySelector('#mcal-auto-datemeta');
  const audSel = /** @type {HTMLSelectElement | null} */ (form.querySelector('#mcal-aud-sel'));

  setTimeout(() => {
    const titleInp = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-quick-title-inp'));
    if (titleInp) {
      titleInp.focus({ preventScroll: true });
      if (!titleInp.value) titleInp.select();
    }
  }, 20);

  detModal.querySelector('#mcal-det-close')?.addEventListener('click', onClose);
  detModal.addEventListener('click', (e) => {
    if (e.target === detModal) onClose();
  });

  detModal.querySelectorAll('[data-modal-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTrack = /** @type {HTMLElement} */ (btn).dataset.modalTrack || 'vih';
      onSwitchTrack(nextTrack, anchorIso || startInp?.value || '', anchorIso || endInp?.value || '');
    });
  });

  // Skift mellem eksisterende punkter på datoen eller "+ Nyt punkt"
  if (typeof onSwitchItem === 'function') {
    detModal.querySelectorAll('[data-switch-item-title]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bEl = /** @type {HTMLElement} */ (btn);
        onSwitchItem({
          itemId: bEl.dataset.switchItemId || '',
          itemTitle: bEl.dataset.switchItemTitle || '',
          createNew: false
        });
      });
    });
    detModal.querySelector('#btn-mcal-add-another')?.addEventListener('click', () => {
      onSwitchItem({ itemId: '', itemTitle: '', createNew: true });
    });
  }

  // 2-trins stadie-toggle (💡 Forslag vs. ☑️ Planlagt)
  const statusHidden = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-status-hidden'));
  form.querySelectorAll('[data-pick-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = /** @type {HTMLElement} */ (btn).dataset.pickStatus || 'confirmed';
      if (statusHidden) statusHidden.value = picked;
      form.querySelectorAll('[data-pick-status]').forEach((b) => {
        const bSt = /** @type {HTMLElement} */ (b).dataset.pickStatus;
        b.classList.toggle('is-active', bSt === picked);
      });
    });
  });

  // Klikbare kategori-chips + automatisk weekend-kvotetype + auto-målgruppe ved Personale
  const catHidden = /** @type {HTMLInputElement | null} */ (form.querySelector('#mcal-cat-hidden'));
  const wkndWrap = form.querySelector('#mcal-wknd-type-wrap');
  const refreshDateAndWeekendUi = () => {
    const s = startInp?.value || '';
    const e = endInp?.value || s;
    if (autoMetaEl && s) {
      autoMetaEl.textContent = `📅 ${formatAutoDateMetaText(s, e)}`;
    }
    if (!wkndWrap) return;
    const cat = catHidden?.value || 'faellesskab';
    const show =
      cat !== 'personale' &&
      (cat === 'weekend' || cat === 'rejse_tema' || (!appendNew && s && spanTouchesWeekend(s, e)));
    wkndWrap.classList.toggle('hidden', !show);
  };

  form.querySelectorAll('[data-pick-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = /** @type {HTMLElement} */ (btn).dataset.pickCat || 'faellesskab';
      if (catHidden) catHidden.value = picked;
      form.querySelectorAll('[data-pick-cat]').forEach((b) => {
        b.classList.toggle('is-selected', /** @type {HTMLElement} */ (b).dataset.pickCat === picked);
      });
      if (audSel && appendNew) {
        audSel.value = picked === 'personale' ? 'staff' : 'all';
      }
      refreshDateAndWeekendUi();
    });
  });

  startInp?.addEventListener('change', () => {
    if (endInp && startInp.value && endInp.value < startInp.value) {
      endInp.value = startInp.value;
    }
    refreshDateAndWeekendUi();
  });
  endInp?.addEventListener('change', refreshDateAndWeekendUi);

  // Slet / Ryd KUN det valgte punkt på spændet (bevarer andre punkter på samme dato!)
  detModal.querySelector('#mcal-det-clear')?.addEventListener('click', async () => {
    const clearStart = origStartIso || startInp?.value || '';
    const clearEnd = origEndIso || endInp?.value || clearStart;
    onClose();
    if (activeTrack === 'vih') {
      await store.updateMasterCalendarVihDetail({
        startIso: clearStart,
        endIso: clearEnd,
        origItemId,
        origTitle,
        title: ''
      });
    } else {
      await store.updateMasterCalendarOtherTrackSpan({
        track: activeTrack,
        startIso: clearStart,
        endIso: clearEnd,
        origItemId,
        origTitle,
        title: ''
      });
    }
    const latestTrash = store.getAllTrashItems().find((t) => t.kind === 'calendar_event');
    showUndoToast(
      `🗑 Fjernede "${origTitle || CALENDAR_TRACKS[activeTrack]?.label || activeTrack}"`,
      latestTrash ? () => store.restoreTrashItem(latestTrash.id) : null
    );
  });

  // Gem kalenderbegivenhed (+ Viggo-status på netop dette punkt)
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const sIso = fdStr(fd, 'startIso');
    const eIso = fdStr(fd, 'endIso') || sIso;
    const title = fdStr(fd, 'title').trim();
    const status = fdStr(fd, 'status') === 'proposal' ? 'proposal' : 'confirmed';
    const time = fdStr(fd, 'time');
    const notes = fdStr(fd, 'notes');
    const coordNote = fdStr(fd, 'coordNote');
    const wantViggo = fd.get('viggoSynced') === 'on' && status !== 'proposal';

    onClose();
    let savedId = '';
    if (activeTrack === 'vih') {
      savedId =
        (await store.updateMasterCalendarVihDetail({
          startIso: sIso,
          endIso: eIso,
          origStartIso,
          origEndIso,
          origItemId,
          origTitle,
          appendNew,
          title,
          category: fdStr(fd, 'category') || 'faellesskab',
          weekendType: fdStr(fd, 'weekendType'),
          status,
          audience: fdStr(fd, 'audience') || 'all',
          time,
          notes,
          coordNote
        })) || '';
    } else {
      savedId =
        (await store.updateMasterCalendarOtherTrackSpan({
          track: activeTrack,
          startIso: sIso,
          endIso: eIso,
          origStartIso,
          origEndIso,
          origItemId,
          origTitle,
          appendNew,
          title,
          status,
          time,
          notes,
          coordNote
        })) || '';
    }

    if (activeTrack !== 'kursus') {
      const spanDates = enumerateIsoDates(sIso, eIso >= sIso ? eIso : sIso, 60);
      const anyCurrentlySynced = spanDates.some((d) =>
        getCalendarTrackItems(store.getMasterCalendar().days?.[d], activeTrack).some(
          (it) => (savedId ? it.id === savedId : it.title === title) && Boolean(it.viggo?.synced)
        )
      );
      if (wantViggo || anyCurrentlySynced) {
        await store.batchMasterCalendarViggo(spanDates, activeTrack, wantViggo, savedId || null);
      }
    }

    showToast(`${status === 'proposal' ? '💡 Forslag' : '☑️ Planlagt'}: "${title}" gemt!`);
  });

  // Top-down: Samspil med Indholdsplanen & Ugeskemaet
  const readCurrentFormMeta = () => {
    const fd = new FormData(form);
    return {
      title: fdStr(fd, 'title').trim() || 'Kalenderbegivenhed',
      startIso: fdStr(fd, 'startIso') || origStartIso,
      endIso: fdStr(fd, 'endIso') || fdStr(fd, 'startIso') || origStartIso,
      category: fdStr(fd, 'category') || 'faellesskab',
      origStartIso,
      origEndIso,
      origItemId,
      origTitle,
      appendNew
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
    await store.updateMasterCalendarVihDetail({ ...meta, status: 'confirmed' });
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
