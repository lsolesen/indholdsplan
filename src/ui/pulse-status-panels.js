/**
 * UI-paneler til Min Hverdag: Top-skifter (Langt/Kort kursus), 3 Faner,
 * Tidsvægtet "Mine mangler" og "Redaktør & Rykkerliste" (src/ui/).
 */

import { generateLessonsForOffering } from '../domain/calendar-engine.js';
import { getLocalTodayIso } from '../domain/daily-lookup.js';
import { FAGGRUPPER } from '../domain/faggrupper.js';
import {
  formatAllTeachersNudgeOverview,
  formatTeacherNudgeMessage,
  isPlanClosed
} from '../domain/pulse-status-engine.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { escapeHtml, showToast } from './utils.js';

const GROUP_TO_VIEW = {
  idraet_b1: 'idraet',
  idraet_b2: 'idraet',
  kompetence: 'kompetence',
  inspiration: 'inspiration',
  dgl: 'dgl',
  faelles: 'faelles'
};

/**
 * Kopierer tekst sikkert til udklipsholder (med DOM-fallback).
 * @param {string} text
 * @returns {Promise<boolean>}
 */
async function copyTextSafe(text) {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fald tilbage til textarea
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand?.('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

/**
 * Renderer header, top-skifter (lange + korte kurser) og de 3 faner på Min Hverdag.
 * @param {Record<string, any>} opts
 * @returns {string}
 */
export function renderPulseTopHeaderAndTabsHtml({
  store,
  sem,
  user,
  isAdmin,
  activeTab,
  crossStatus,
  totalOpenTasks,
  weeks,
  focusWeek,
  prevWkObj,
  nextWkObj,
  canJumpTodayWeek,
  todayWeekNum
}) {
  const todayIso = getLocalTodayIso();
  const allSems = store
    .getAllSemesters()
    .sort((a, b) => String(a.startDate || a.id).localeCompare(String(b.startDate || b.id)));
  const shortYears = store.getShortCourseYearIdsSorted();
  const curSemClosed = isPlanClosed(sem, todayIso);
  const openLongCnt = crossStatus.openPlansSummary.filter((p) => p.kind === 'long').length;
  const openShortCnt = crossStatus.openPlansSummary.filter((p) => p.kind === 'short').length;

  const myUrgent = crossStatus.myUrgentCount;
  const myTotal = crossStatus.myItems.length;
  const editorUrgent = crossStatus.urgentEditorCount + crossStatus.urgentTeacherGroupsCount;
  const editorTotal = crossStatus.editorStructureItems.length + crossStatus.teacherNudgeGroups.length;

  return `
    <div class="page-head pulse-page-head" style="margin-bottom:.65rem;">
      <div>
        <h1>🏠 Min Hverdag — ${escapeHtml(user?.name || '')}</h1>
        <p class="subtitle">
          ${escapeHtml(sem.title)}
          ${curSemClosed ? ' <span class="badge badge-neutral">🔒 Afsluttet plan</span>' : ''}
          ·
          ${
            myTotal === 0
              ? '<span style="color:var(--color-ok-text);font-weight:700;">✓ Alle dine åbne planer er opdateret</span>'
              : myUrgent > 0
                ? `<strong style="color:var(--color-bad-text);">${myUrgent} ${myUrgent === 1 ? 'aktuelt/forfaldent punkt' : 'aktuelle/forfaldne punkter'}</strong> på tværs af åbne planer`
                : `<strong>${myTotal} ${myTotal === 1 ? 'kommende punkt' : 'kommende punkter'}</strong> på åbne planer`
          }
          ${isAdmin ? ' <span class="badge badge-info" style="margin-left:6px;">Redaktør / Admin</span>' : ''}
          ${crossStatus.hasUnloadedOpenPlans ? ' <span class="badge badge-neutral" style="margin-left:4px;">⏳ Henter åbne planer...</span>' : ''}
        </p>
      </div>

      ${
        activeTab === 'week'
          ? `
        <div class="head-actions pulse-week-nav">
          ${canJumpTodayWeek ? `<button type="button" class="btn btn-sm btn-primary" id="pulse-jump-today">📍 I dag (U${todayWeekNum})</button>` : ''}
          <button type="button" class="btn btn-sm btn-outline" id="pulse-prev-wk" ${!prevWkObj ? 'disabled' : ''}>← ${prevWkObj ? `U${prevWkObj.week}` : ''}</button>
          <select id="pulse-sel-wk" aria-label="Vælg uge på Min hverdag" style="font-weight:700;">
            ${weeks.map((w) => `<option value="${w.week}" ${w.week === focusWeek ? 'selected' : ''}>Uge ${w.week} — ${escapeHtml(w.title.slice(0, 32))}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-sm btn-outline" id="pulse-next-wk" ${!nextWkObj ? 'disabled' : ''}>${nextWkObj ? `U${nextWkObj.week}` : ''} →</button>
        </div>
      `
          : ''
      }
    </div>

    <div class="pulse-plan-switcher-bar">
      <div class="pulse-switcher-group">
        <label class="pulse-switcher-lbl" for="pulse-sem-select">📚 Langt kursus</label>
        <select id="pulse-sem-select" class="pulse-switcher-sel">
          ${allSems
            .map((s) => {
              const closed = isPlanClosed(s, todayIso);
              return `<option value="${escapeHtml(s.id)}" ${s.id === store.currentSemesterId ? 'selected' : ''}>${escapeHtml(s.id)} — ${escapeHtml(s.title)}${closed ? ' 🔒' : ''}${s._isStub ? ' ☁️' : ''}</option>`;
            })
            .join('')}
        </select>
      </div>

      <div class="pulse-switcher-group">
        <label class="pulse-switcher-lbl" for="pulse-shortyear-select">☀️ Korte kurser</label>
        <select id="pulse-shortyear-select" class="pulse-switcher-sel">
          ${shortYears
            .map((yId) => {
              const yDoc = store.getShortCourseYear(yId);
              const closed = isPlanClosed(yDoc, todayIso);
              return `<option value="${escapeHtml(yId)}" ${yId === store.currentShortYearId ? 'selected' : ''}>Skoleåret ${escapeHtml(yId)}${closed ? ' 🔒' : ''}</option>`;
            })
            .join('')}
        </select>
        <button type="button" class="btn btn-sm btn-outline" id="btn-pulse-goto-short" title="Åbn Korte højskolekurser (${escapeHtml(store.currentShortYearId)})">Åbn ↗</button>
      </div>

      <div class="pulse-switcher-meta small muted">
        Overvåger <strong>${openLongCnt} ${openLongCnt === 1 ? 'lang' : 'lange'}</strong> + <strong>${openShortCnt} ${openShortCnt === 1 ? 'kort' : 'korte'}</strong> åbne planer
        ${isAdmin ? ' · <button type="button" class="btn-link-inline" id="btn-pulse-manage-plans">Administrér åbne/låste →</button>' : ''}
      </div>
    </div>

    <div class="subtabs pulse-main-tabs">
      <button type="button" class="subtab-btn btn-pulse-main-tab ${activeTab === 'week' ? 'active' : ''}" data-pulsetab="week">
        📅 Min uge &amp; fag (${escapeHtml(sem.id)})
        ${totalOpenTasks > 0 ? `<span class="pulse-tab-badge is-info">${totalOpenTasks}</span>` : ''}
      </button>
      <button type="button" class="subtab-btn btn-pulse-main-tab ${activeTab === 'missing' ? 'active' : ''}" data-pulsetab="missing">
        🎯 Mine mangler
        ${
          myTotal === 0
            ? '<span class="pulse-tab-badge is-ok">✓</span>'
            : `<span class="pulse-tab-badge ${crossStatus.myOverdueCount > 0 ? 'is-bad' : myUrgent > 0 ? 'is-warn' : 'is-neutral'}">${myUrgent > 0 ? myUrgent : myTotal}</span>`
        }
      </button>
      ${
        isAdmin
          ? `
        <button type="button" class="subtab-btn btn-pulse-main-tab ${activeTab === 'editor' ? 'active' : ''}" data-pulsetab="editor">
          ⚙️ Redaktør &amp; Rykkerliste
          ${
            editorTotal === 0
              ? '<span class="pulse-tab-badge is-ok">✓</span>'
              : `<span class="pulse-tab-badge ${editorUrgent > 0 ? 'is-warn' : 'is-neutral'}">${editorUrgent > 0 ? editorUrgent : editorTotal}</span>`
          }
        </button>
      `
          : ''
      }
    </div>
  `;
}

/**
 * Kompakt status-bjælke øverst på "Min uge & fag", når læreren har forfaldne punkter på åbne planer.
 * @param {any} crossStatus
 * @returns {string}
 */
export function renderCrossPlanUrgentBannerHtml(crossStatus) {
  if (!crossStatus || crossStatus.myOverdueCount === 0) return '';
  return `
    <div class="card pulse-urgent-callout">
      <div>
        <strong>🔴 Du har ${crossStatus.myOverdueCount} ${crossStatus.myOverdueCount === 1 ? 'afsluttet forløb' : 'afsluttede forløb'} med manglende dokumentation</strong>
        <span class="small muted" style="margin-left:6px;">(fx UBAK, praksisfortælling eller lektionsemner på åbne indholdsplaner)</span>
      </div>
      <button type="button" class="btn btn-sm btn-primary btn-pulse-main-tab" data-pulsetab="missing">
        Se &amp; færdiggør (${crossStatus.myOverdueCount}) →
      </button>
    </div>
  `;
}

/**
 * @param {Record<string, any>} item
 * @returns {string}
 */
function renderStatusActionRowHtml(item) {
  const urgBadge =
    item.urgency === 'overdue'
      ? '<span class="badge badge-bad">Afsluttet periode</span>'
      : item.urgency === 'active'
        ? '<span class="badge badge-warn">Aktuel</span>'
        : '';

  let ctaHtml = '';
  if (item.primaryAction === 'autogen_dates') {
    ctaHtml = `
      <button type="button" class="btn btn-sm btn-primary btn-cross-autogen" data-semid="${escapeHtml(item.planId)}" data-oid="${escapeHtml(item.entityId)}">${escapeHtml(item.ctaLabel)}</button>
      <button type="button" class="btn btn-sm btn-outline btn-cross-open" data-pkind="long" data-planid="${escapeHtml(item.planId)}" data-ikind="course" data-eid="${escapeHtml(item.entityId)}" data-grp="${escapeHtml(item.group || '')}">Åbn</button>
    `;
  } else if (item.primaryAction === 'confirm_reviewed') {
    ctaHtml = `
      <button type="button" class="btn btn-sm btn-primary btn-cross-confirm" data-semid="${escapeHtml(item.planId)}" data-oid="${escapeHtml(item.entityId)}">${escapeHtml(item.ctaLabel)}</button>
      <button type="button" class="btn btn-sm btn-outline btn-cross-open" data-pkind="long" data-planid="${escapeHtml(item.planId)}" data-ikind="course" data-eid="${escapeHtml(item.entityId)}" data-grp="${escapeHtml(item.group || '')}">Tjek</button>
    `;
  } else {
    ctaHtml = `
      <button type="button" class="btn btn-sm ${item.urgency === 'overdue' ? 'btn-primary' : 'btn-outline'} btn-cross-open"
              data-pkind="${escapeHtml(item.planKind)}"
              data-planid="${escapeHtml(item.planId)}"
              data-ikind="${escapeHtml(item.kind)}"
              data-eid="${escapeHtml(item.entityId)}"
              data-lid="${escapeHtml(item.lessonId || '')}"
              data-grp="${escapeHtml(item.group || '')}">
        ${escapeHtml(item.ctaLabel)}
      </button>
    `;
  }

  return `
    <div class="pac-row pulse-missing-row is-${escapeHtml(item.urgency)}">
      <div class="pac-info">
        <span class="pac-icon">${escapeHtml(item.icon)}</span>
        <div>
          <div class="pac-title-line">
            <span class="badge badge-info">${escapeHtml(item.planLabel)}</span>
            <strong>${escapeHtml(item.title)}</strong>
            <span class="badge badge-neutral">${escapeHtml(item.scopeBadge)}</span>
            ${urgBadge}
          </div>
          <div class="pac-reason">${escapeHtml(item.reason)}</div>
        </div>
      </div>
      <div class="pac-cta">${ctaHtml}</div>
    </div>
  `;
}

/**
 * Renderer Fane 2: "🎯 Mine mangler" på tværs af alle åbne indholdsplaner og korte kurser.
 * @param {any} crossStatus
 * @returns {string}
 */
export function renderPulseMissingTabHtml(crossStatus) {
  const { overdue, active, upcoming, later } = crossStatus.myTiers;
  if (crossStatus.myItems.length === 0) {
    return `
      <div class="card" style="padding:1.6rem;text-align:center;">
        <div style="font-size:1.5rem;margin-bottom:.35rem;">🎉</div>
        <h2 style="margin:0 0 .3rem;">Alt er opdateret på dine åbne planer!</h2>
        <p class="muted small" style="margin:0;">
          Dine fag, temauger og korte kurser på tværs af ${crossStatus.openPlansSummary.map((p) => escapeHtml(p.id)).join(', ')} har både skema, beskrivelser og UBAK på plads.
        </p>
      </div>
    `;
  }

  const renderTierCard = (title, subtitle, items, tierClass) => {
    if (items.length === 0) return '';
    return `
      <section class="card pulse-tier-section ${tierClass}">
        <div class="section-head" style="margin-bottom:.55rem;">
          <div>
            <h2 style="margin:0;font-size:1.02rem;">${title} (${items.length})</h2>
            <p class="small muted" style="margin:.15rem 0 0;">${subtitle}</p>
          </div>
        </div>
        <div class="pac-list">
          ${items.map(renderStatusActionRowHtml).join('')}
        </div>
      </section>
    `;
  };

  return `
    <div class="pulse-missing-stack">
      ${renderTierCard(
        '🔴 Forfaldne — forløbet eller fagperioden er afsluttet',
        'Disse fag, temauger eller korte kurser er afholdt og bør færdigdokumenteres først af hensyn til tilsyn og arkiv.',
        overdue,
        'pulse-tier-overdue'
      )}
      ${renderTierCard(
        '🟠 Aktuelle — i gang nu eller starter inden for 14 dage',
        'Forløb der kører lige nu eller starter lige om hjørnet.',
        active,
        'pulse-tier-active'
      )}
      ${renderTierCard(
        '🟡 På vej — starter om 2–6 uger',
        'Kommende forløb hvor datoer, skema og formål med fordel kan gøres klar.',
        upcoming,
        ''
      )}
      ${
        later.length > 0
          ? `
        <details class="card collapsible-card">
          <summary class="collapsible-summary">
            <div class="summary-left">
              <span class="summary-title">⚪ Senere på året / næste semester (${later.length})</span>
              <span class="small muted">Ligger mere end 6 uger ude i fremtiden — foldet sammen for arbejdsro</span>
            </div>
            <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
          </summary>
          <div class="collapsible-body">
            <div class="pac-list">
              ${later.map(renderStatusActionRowHtml).join('')}
            </div>
          </div>
        </details>
      `
          : ''
      }
    </div>
  `;
}

/**
 * Renderer Fane 3: "⚙️ Redaktør & Rykkerliste" (kun Admin).
 * @param {Record<string, any>} opts
 * @returns {string}
 */
export function renderPulseEditorTabHtml({
  crossStatus,
  sem,
  blockCounts,
  compliance,
  upcomingUnconfirmed,
  nudgeFilterMode
}) {
  const edItems = crossStatus.editorStructureItems;
  const visibleGroups =
    nudgeFilterMode === 'urgent'
      ? crossStatus.teacherNudgeGroups
          .map((g) => ({
            ...g,
            visibleItems: g.items.filter((x) => x.urgency === 'overdue' || x.urgency === 'active')
          }))
          .filter((g) => g.visibleItems.length > 0)
      : crossStatus.teacherNudgeGroups.map((g) => ({ ...g, visibleItems: g.items }));

  const c = compliance;

  return `
    <div class="pulse-missing-stack">
      <!-- A. REDAKTØRENS EGNE STRUKTUR-, DATO- & LOVMANGLER -->
      <section class="card">
        <div class="section-head" style="margin-bottom:.65rem;">
          <div>
            <h2 style="margin:0;">🛠️ Dine egne mangler — datoer, struktur &amp; godkendelser (${edItems.length})</h2>
            <p class="small muted" style="margin:.15rem 0 0;">
              Fag uden datoer/lærere, temauger og korte kurser uden datoer/godkendelse, ubekræftede fællesfag (${upcomingUnconfirmed.length}) samt lov- og UBAK-tjek på tværs af åbne planer.
            </p>
          </div>
          ${
            c
              ? `
            <span class="badge ${c.ubakOk && c.weeklyOk && c.overnightsOk ? 'badge-ok' : 'badge-warn'}">
              ${escapeHtml(sem.id)}: Worst-case UBAK ${c.worstCaseUbakPct}% · Fastansatte ${c.fastTeacherPct}%
            </span>
          `
              : ''
          }
        </div>

        ${
          edItems.length === 0
            ? '<div class="empty-box" style="padding:.9rem;">✓ Alle åbne planer har datoer, undervisere, rammetekster og lovkrav på plads.</div>'
            : `<div class="pac-list">${edItems.map(renderStatusActionRowHtml).join('')}</div>`
        }

        <details style="border-top:1px solid var(--border);padding-top:.75rem;margin-top:.85rem;">
          <summary class="small" style="font-weight:700;cursor:pointer;color:var(--color-brand-700);">
            📐 Vis faktisk Blok- &amp; Timeregnskab pr. periode i ${escapeHtml(sem.id)} (synkronisering af timetal) ▾
          </summary>
          <div class="table-wrap" style="margin-top:.6rem;">
            <table>
              <thead>
                <tr><th>Periode</th><th>Uger</th><th>Fagblok</th><th>Faktiske gange</th><th>Faktiske timer</th><th></th></tr>
              </thead>
              <tbody>
                ${(blockCounts || [])
                  .filter((b) => b.group !== 'faelles')
                  .map((b) => {
                    const g = FAGGRUPPER[b.group] || { label: b.group, color: '#64748b' };
                    return `
                      <tr>
                        <td><strong>${escapeHtml(b.periodName)}</strong> (${escapeHtml(b.periodId)})</td>
                        <td>Uge ${b.startWeek}–${b.endWeek}</td>
                        <td><span class="dot" style="background:${g.color}"></span>${escapeHtml(g.label)}</td>
                        <td><strong>${b.sessions} gange</strong></td>
                        <td><strong>${b.hours} timer</strong></td>
                        <td>
                          <button type="button" class="btn btn-sm btn-outline btn-sync-hrs" data-pid="${escapeHtml(b.periodId)}" data-grp="${escapeHtml(b.group)}" data-hrs="${b.hours}">
                            Synkronisér ${b.hours} t. til fag
                          </button>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <!-- B. RYKKERLISTE PR. UNDERVISER -->
      <section class="card">
        <div class="section-head" style="margin-bottom:.75rem;">
          <div>
            <h2 style="margin:0;">📣 Rykkerliste pr. underviser (${visibleGroups.length} lærere)</h2>
            <p class="small muted" style="margin:.15rem 0 0;">
              Samler mangler på fag, temauger og korte kurser pr. kollega, så du kan kopiere en venlig, samlet rykker på ét sekund.
            </p>
          </div>
          <div class="head-actions" style="gap:.4rem;">
            <button type="button" class="btn btn-sm ${nudgeFilterMode === 'urgent' ? 'btn-primary' : 'btn-outline'} btn-pulse-nudge-mode" data-nmode="urgent">
              🔥 Kun forfaldne &amp; aktuelle (${crossStatus.urgentTeacherGroupsCount})
            </button>
            <button type="button" class="btn btn-sm ${nudgeFilterMode === 'all' ? 'btn-primary' : 'btn-outline'} btn-pulse-nudge-mode" data-nmode="all">
              📋 Alle åbne (${crossStatus.teacherNudgeGroups.length})
            </button>
            ${
              visibleGroups.length > 0
                ? '<button type="button" class="btn btn-sm btn-outline" id="btn-copy-all-nudges">📋 Kopiér samlet liste</button>'
                : ''
            }
          </div>
        </div>

        ${
          visibleGroups.length === 0
            ? '<div class="empty-box" style="padding:1rem;">✓ Ingen undervisere har forfaldne eller aktuelle mangler på åbne planer lige nu.</div>'
            : `
          <div class="pulse-nudge-list">
            ${visibleGroups
              .map(
                (g) => `
              <div class="pulse-nudge-card ${g.overdueCount > 0 ? 'has-overdue' : ''}">
                <div class="pnc-head">
                  <div class="pnc-teacher">
                    <span class="chip" style="margin:0;font-weight:800;">${escapeHtml(g.teacher.initials)}</span>
                    <strong>${escapeHtml(g.teacher.name)}</strong>
                    <span class="small muted">${escapeHtml(g.teacher.id)}</span>
                    ${g.overdueCount > 0 ? `<span class="badge badge-bad">${g.overdueCount} forfalden</span>` : ''}
                    ${g.activeCount > 0 ? `<span class="badge badge-warn">${g.activeCount} aktuel</span>` : ''}
                  </div>
                  <button type="button" class="btn btn-sm btn-outline btn-copy-teacher-nudge" data-tid="${escapeHtml(g.teacher.id)}">
                    📋 Kopiér rykkertekst
                  </button>
                </div>
                <div class="pnc-items">
                  ${g.visibleItems
                    .map(
                      (it) => `
                    <div class="pnc-item-row">
                      <div>
                        <span class="badge badge-neutral">${escapeHtml(it.planLabel)}</span>
                        ${it.urgency === 'overdue' ? '<span class="badge badge-bad">Afsluttet</span>' : ''}
                        <strong>${escapeHtml(it.title)}</strong>
                        <span class="small muted">(${escapeHtml(it.scopeBadge)})</span>
                        — <span class="pnc-reason">${escapeHtml(it.reason)}</span>
                      </div>
                      <button type="button" class="btn-link-inline btn-cross-open"
                              data-pkind="${escapeHtml(it.planKind)}"
                              data-planid="${escapeHtml(it.planId)}"
                              data-ikind="${escapeHtml(it.kind)}"
                              data-eid="${escapeHtml(it.entityId)}"
                              data-grp="${escapeHtml(it.group || '')}">
                        Åbn →
                      </button>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </section>

      <!-- C. HJEMMESIDE-TJEK (VIH.DK) -->
      ${(() => {
        const withWeb = (sem?.offerings || []).filter(
          (o) => o && !o.archived && String(o.websiteUrl || '').trim()
        );
        const pendingWeb = withWeb
          .filter((o) => o.websiteStatus !== 'ok')
          .sort((a, b) => {
            const pa = a.websiteStatus === 'needs_update' ? 0 : 1;
            const pb = b.websiteStatus === 'needs_update' ? 0 : 1;
            return pa - pb || String(a.title || '').localeCompare(String(b.title || ''), 'da');
          });
        const needsCount = pendingWeb.filter((o) => o.websiteStatus === 'needs_update').length;
        return `
          <details class="card collapsible-card" id="pulse-website-audit-sec" ${needsCount > 0 ? 'open' : ''}>
            <summary class="collapsible-summary">
              <div class="summary-left">
                <span class="summary-title">🌐 Hjemmeside-tjek på vih.dk (${pendingWeb.length} af ${withWeb.length} mangler opdatering)</span>
                ${needsCount > 0 ? `<span class="badge badge-warn">⚠ ${needsCount} trænger til rettelse</span>` : withWeb.length > 0 && pendingWeb.length === 0 ? '<span class="badge badge-ok">✓ Alle sider er tjekket</span>' : ''}
              </div>
              <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
            </summary>
            <div class="collapsible-body">
              ${
                withWeb.length === 0
                  ? '<div class="empty-box" style="padding:.85rem;">Ingen fag har endnu et hjemmeside-link. Tilføj URL under <em>Stamdata &amp; Lærere</em> inde på faget.</div>'
                  : pendingWeb.length === 0
                    ? '<div class="empty-box" style="padding:.85rem;">✓ Alle fag med link til vih.dk er bekræftet opdateret i dette semester.</div>'
                    : `
                  <div class="pac-list">
                    ${pendingWeb
                      .map((o) => {
                        const isNeeds = o.websiteStatus === 'needs_update';
                        const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#64748b' };
                        return `
                          <div class="pac-item" style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;padding:.55rem .75rem;border:1px solid var(--border);border-left:4px solid ${isNeeds ? '#f59e0b' : '#94a3b8'};border-radius:8px;background:var(--color-surface-0);">
                            <div style="min-width:200px;flex:1;">
                              <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
                                <strong>${escapeHtml(o.title)}</strong>
                                <span class="badge badge-neutral">${escapeHtml(grp.label)} · ${escapeHtml(o.periodId || '')}</span>
                                ${
                                  isNeeds
                                    ? `<span class="badge badge-warn">⚠ Trænger til rettelse${o.websiteCheckedBy ? ` (${escapeHtml(o.websiteCheckedBy)})` : ''}</span>`
                                    : '<span class="badge badge-neutral">Ikke tjekket endnu</span>'
                                }
                              </div>
                              ${o.websiteNote ? `<div class="small" style="margin-top:.25rem;color:#92400e;">💬 ${escapeHtml(o.websiteNote)}</div>` : ''}
                            </div>
                            <div style="display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;">
                              <a class="btn btn-sm btn-outline" href="${escapeHtml(o.websiteUrl)}" target="_blank" rel="noopener noreferrer">🌐 vih.dk ↗</a>
                              <button type="button" class="btn btn-sm btn-outline btn-web-open-course" data-oid="${escapeHtml(o.id)}">Åbn fag</button>
                              <button type="button" class="btn btn-sm btn-primary btn-web-mark-done" data-oid="${escapeHtml(o.id)}">✓ Opdateret</button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
              }
            </div>
          </details>
        `;
      })()}
    </div>
  `;
}

/**
 * Binder events for top-skifter, faner, tværgående 1-klik handlinger og rykkerliste-kopiering.
 * @param {HTMLElement} container
 * @param {any} store
 * @param {Record<string, any>} hooks
 */
export function bindPulseStatusPanelsEvents(
  container,
  store,
  { crossStatus, setTab, getNudgeFilter, setNudgeFilter }
) {
  const semSel = /** @type {HTMLSelectElement | null} */ (container.querySelector('#pulse-sem-select'));
  semSel?.addEventListener('change', async () => {
    flushAllPendingSaves();
    await store.setCurrentSemester(semSel.value);
  });

  const sySel = /** @type {HTMLSelectElement | null} */ (container.querySelector('#pulse-shortyear-select'));
  sySel?.addEventListener('change', async () => {
    flushAllPendingSaves();
    await store.setCurrentShortYear(sySel.value);
  });

  container.querySelector('#btn-pulse-goto-short')?.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent('vih:navigate', {
        detail: { view: 'shortcourses', sub: 'courses', shortSubTab: 'courses', shortCourseId: null }
      })
    );
  });

  container.querySelector('#btn-pulse-manage-plans')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'versions' } }));
  });

  container.querySelectorAll('.btn-pulse-main-tab').forEach((el) => {
    el.addEventListener('click', () => {
      const btn = /** @type {HTMLElement} */ (el);
      const next = btn.dataset.pulsetab || 'week';
      setTab(next);
    });
  });

  container.querySelectorAll('.btn-pulse-nudge-mode').forEach((el) => {
    el.addEventListener('click', () => {
      const btn = /** @type {HTMLElement} */ (el);
      setNudgeFilter(btn.dataset.nmode === 'all' ? 'all' : 'urgent');
    });
  });

  container.querySelectorAll('.btn-copy-teacher-nudge').forEach((el) => {
    el.addEventListener('click', async () => {
      const btn = /** @type {HTMLElement} */ (el);
      const tid = btn.dataset.tid || '';
      const grp = crossStatus.teacherNudgeGroups.find((g) => g.teacher.id === tid);
      if (!grp) return;
      const msg = formatTeacherNudgeMessage(grp, getNudgeFilter());
      await copyTextSafe(msg);
      showToast(`📋 Rykkertekst til ${grp.teacher.name} er kopieret`);
    });
  });

  container.querySelector('#btn-copy-all-nudges')?.addEventListener('click', async () => {
    const txt = formatAllTeachersNudgeOverview(crossStatus.teacherNudgeGroups, getNudgeFilter());
    await copyTextSafe(txt);
    showToast('📋 Samlet rykkeroversigt er kopieret til udklipsholderen');
  });

  container.querySelectorAll('.btn-cross-autogen').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const targetSemId = btn.dataset.semid || store.currentSemesterId;
      const oid = btn.dataset.oid || '';
      if (targetSemId !== store.currentSemesterId) {
        await store.setCurrentSemester(targetSemId);
      }
      const targetSem = store.getSemester();
      const off = (targetSem?.offerings || []).find((o) => o.id === oid && !o.archived);
      if (!off) return;
      const gen = generateLessonsForOffering(targetSem, off);
      if (gen.length === 0) {
        showToast('Ingen matchende skemablokke fundet for dette fag.');
        return;
      }
      await store.upsertLessons(
        off.id,
        [...(off.lessons || []), ...gen],
        `Oprettede ${gen.length} datoer fra Min hverdag`
      );
      showToast(`⚡ Oprettede ${gen.length} undervisningsdatoer på ${off.title}!`);
    });
  });

  container.querySelectorAll('.btn-web-open-course').forEach((el) => {
    el.addEventListener('click', () => {
      const oid = /** @type {HTMLElement} */ (el).dataset.oid || '';
      if (!oid) return;
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'fag', sub: oid } }));
    });
  });

  container.querySelectorAll('.btn-web-mark-done').forEach((el) => {
    el.addEventListener('click', async () => {
      const oid = /** @type {HTMLElement} */ (el).dataset.oid || '';
      if (!oid) return;
      const u = store.currentUser;
      const inits = (u?.initials || (u?.name || '??').slice(0, 2)).toUpperCase();
      await store.autoSaveOffering(
        oid,
        {
          websiteStatus: 'ok',
          websiteNote: '',
          websiteCheckedAt: new Date().toISOString(),
          websiteCheckedBy: inits
        },
        'Redaktør markerede hjemmesiden som opdateret',
        false
      );
      showToast('✓ Hjemmesiden er markeret som opdateret');
    });
  });

  container.querySelectorAll('.btn-cross-confirm').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const targetSemId = btn.dataset.semid || store.currentSemesterId;
      const oid = btn.dataset.oid || '';
      if (targetSemId !== store.currentSemesterId) {
        await store.setCurrentSemester(targetSemId);
      }
      await store.markOfferingReviewed(oid);
      showToast(`✓ Faget er bekræftet klar til ${targetSemId}`);
    });
  });

  container.querySelectorAll('.btn-cross-open').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = /** @type {HTMLElement} */ (el);
      const pKind = btn.dataset.pkind || 'long';
      const planId = btn.dataset.planid || '';
      const iKind = btn.dataset.ikind || 'course';
      const eid = btn.dataset.eid || '';
      const lid = btn.dataset.lid || null;
      const grp = btn.dataset.grp || '';

      if (pKind === 'short') {
        if (planId && planId !== store.currentShortYearId) {
          await store.setCurrentShortYear(planId);
        }
        if (iKind === 'short_framework') {
          window.dispatchEvent(
            new CustomEvent('vih:navigate', {
              detail: {
                view: 'shortcourses',
                sub: 'framework',
                shortSubTab: 'framework',
                shortCourseId: null
              }
            })
          );
        } else {
          window.dispatchEvent(
            new CustomEvent('vih:navigate', {
              detail: { view: 'shortcourses', shortSubTab: 'courses', shortCourseId: eid || null }
            })
          );
        }
        return;
      }

      if (planId && planId !== store.currentSemesterId) {
        await store.setCurrentSemester(planId);
      }
      if (iKind === 'special') {
        window.dispatchEvent(
          new CustomEvent('vih:navigate', { detail: { view: 'special', specialWeekId: eid || null } })
        );
      } else if (iKind === 'compliance') {
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'compliance' } }));
      } else {
        const targetView = GROUP_TO_VIEW[grp] || 'idraet';
        window.dispatchEvent(
          new CustomEvent('vih:navigate', {
            detail: { view: targetView, sub: eid || null, focusLessonId: lid }
          })
        );
      }
    });
  });
}
