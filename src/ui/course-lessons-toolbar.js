/**
 * Lektions-header, værktøjslinje, vægtet UBAK-bjælke, sanglog, arkivliste og delte lektions-hjælpere udskilt fra src/ui/courses.js.
 */
import { parseSongsList } from '../data/songbook-service.js';
import { formatDanishDate } from '../domain/calendar-engine.js';
import { formatCourseUserDisplay as formatUserDisplay } from './course-history-modal.js';
import { normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { escapeHtml } from './utils.js';

function resolveCompactInitials(email, name, initials, tMap) {
  if (initials && String(initials).trim()) return String(initials).trim().toUpperCase();
  const t = email && tMap ? tMap.get(email) : null;
  if (t?.initials) return String(t.initials).trim().toUpperCase();
  const fallback = String(name || email || '?').trim();
  return fallback.slice(0, 2).toUpperCase();
}

export const STATUS_CYCLE = ['ide', 'forespurgt', 'bekraeftet'];
export const STATUS_META = {
  ide: { label: '💡 Idé', cls: 'st-ide' },
  forespurgt: { label: '📩 Forespurgt', cls: 'st-forespurgt' },
  bekraeftet: { label: '✅ Bekræftet', cls: 'st-bekraeftet' }
};

export const normalizeLessonLinks = (rawLinks) => normalizeLinksArray(rawLinks);

export const renderLessonLinksChipsHtml = (links) =>
  renderLinksChipsHtml(links, { addMoreTitle: 'Tilføj endnu et link' });

export function isLessonSlotEmpty(les) {
  const hasText = Boolean((les.title || '').trim() || (les.content || '').trim());
  const hasExtras =
    parseSongsList(les.songs).length > 0 ||
    normalizeLessonLinks(les.links).length > 0 ||
    (Array.isArray(les.agendaItems) && les.agendaItems.length > 0);
  return !hasText && !hasExtras;
}

/**
 * @param {{
 *   offering: any,
 *   tMap: any,
 *   filledSlotCount: any,
 *   nonCancelledLessons: any,
 *   weekSet: any,
 *   cancelledLessonsCount: any,
 *   focusLessonInfo: any,
 *   isReadMode: any,
 *   activeLessons: any,
 *   activeLookupFilter: any,
 *   todayIso: any,
 *   activeSideTab: any,
 *   benchedLessons: any,
 *   refLessons: any,
 *   openTargetChk: any,
 *   filterState: any,
 *   lessonLayout?: 'list' | 'week_matrix',
 *   weightedUbak: any,
 *   grp: any
 * }} ctx
 */
export function renderCourseLessonsToolbarAndUbakHtml({
  offering,
  tMap,
  filledSlotCount,
  nonCancelledLessons,
  weekSet,
  cancelledLessonsCount,
  focusLessonInfo,
  isReadMode,
  activeLessons,
  activeLookupFilter,
  todayIso,
  activeSideTab,
  benchedLessons,
  refLessons,
  openTargetChk,
  filterState,
  lessonLayout = 'list',
  weightedUbak,
  grp
}) {
  const lesAt = offering.lessonsUpdatedAt || offering.updatedAt;
  const lesAuthorFull = formatUserDisplay(
    offering.lessonsUpdatedBy || offering.updatedBy,
    offering.lessonsUpdatedByName || offering.updatedByName,
    offering.lessonsUpdatedByInitials || offering.updatedByInitials,
    tMap
  );
  const lesAuthor = resolveCompactInitials(
    offering.lessonsUpdatedBy || offering.updatedBy,
    offering.lessonsUpdatedByName || offering.updatedByName,
    offering.lessonsUpdatedByInitials || offering.updatedByInitials,
    tMap
  );
  const latestRev = (offering.revisions || [])[0] || null;
  const revAuthorFull = latestRev
    ? formatUserDisplay(latestRev.user, latestRev.userName, latestRev.userInitials, tMap)
    : '';
  const revAuthor = latestRev
    ? resolveCompactInitials(latestRev.user, latestRev.userName, latestRev.userInitials, tMap)
    : '';
  return `
            <div class="les-section-top les-section-top-flex">
              <div style="min-width:0;flex:1;">
                <h2 style="margin:0;">Lektionsplan (${filledSlotCount}/${nonCancelledLessons.length} med emne · ${weekSet.size} uger${cancelledLessonsCount ? ` · ${cancelledLessonsCount} aflyst` : ''})</h2>
                <div class="les-audit-trail" id="lesson-audit-trail">
                  <span>✍️ Sidst ændret: <strong id="les-audit-who" title="${escapeHtml(lesAuthorFull)}">${escapeHtml(lesAuthor)}</strong> (<span id="les-audit-when">${new Date(lesAt).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>)</span>
                  ${
                    latestRev
                      ? `
                    <span class="audit-sep">·</span>
                    <button type="button" class="btn-link-inline btn-open-history" title="Seneste backup af ${escapeHtml(revAuthorFull)} — klik for at se alle gemte versioner">
                      🕒 Seneste backup: ${new Date(latestRev.timestamp).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} af ${escapeHtml(revAuthor)}
                    </button>
                  `
                      : ''
                  }
                </div>
              </div>
              <div class="les-mode-controls">
                ${
                  focusLessonInfo
                    ? `
                  <button type="button" class="btn btn-sm btn-outline" id="btn-jump-focus-lesson" data-target-lid="${escapeHtml(focusLessonInfo.lessonId)}" title="Rul direkte til ${focusLessonInfo.kind === 'today' ? 'dagens lektion' : 'næste kommende gang'}">
                    ${focusLessonInfo.kind === 'today' ? '📍 I dag' : `📍 Næste (${escapeHtml(formatDanishDate(focusLessonInfo.date))})`}
                  </button>
                `
                    : ''
                }
                <div class="seg-group les-layout-seg" role="group" aria-label="Vælg liste eller ugerækker">
                  <button type="button" class="seg-btn ${lessonLayout !== 'week_matrix' ? 'active' : ''}" data-les-layout="list" title="Standard tidslinje-liste med én række pr. undervisningsgang">☰ Liste</button>
                  <button type="button" class="seg-btn ${lessonLayout === 'week_matrix' ? 'active' : ''}" data-les-layout="week_matrix" title="Tabel med én række pr. uge og kolonner for fagets ugedage (som klassisk ugeskema-tabel)">▦ Ugerækker</button>
                </div>
                <div class="seg-group les-mode-seg" role="group" aria-label="Visningstilstand for lektionsplanen">
                  <button type="button" class="seg-btn ${isReadMode ? 'active' : ''}" data-les-mode="read" title="Rolig læsevisning uden tastatur og planlægningsstøj">📖 Læs</button>
                  <button type="button" class="seg-btn ${!isReadMode ? 'active' : ''}" data-les-mode="edit" title="Fuld redigeringstilstand med alle værktøjer">✏️ Redigér</button>
                </div>
              </div>
            </div>

            ${
              isReadMode && activeLessons.length > 0
                ? `
              <div class="les-read-filter-bar">
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'upcoming' ? 'active' : ''}" data-lookup-filter="upcoming">
                  Kommende (${activeLessons.filter((l) => !l.date || l.date >= todayIso).length})
                </button>
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'all' ? 'active' : ''}" data-lookup-filter="all">
                  Alle gange (${activeLessons.length})
                </button>
                <button type="button" class="pulse-day-pill ${activeLookupFilter === 'filled' ? 'active' : ''}" data-lookup-filter="filled">
                  Kun med indhold (${filledSlotCount})
                </button>
              </div>
            `
                : ''
            }

            <div class="lesson-main-toolbar ${isReadMode ? 'is-hidden-in-read-mode' : ''}">
              <div class="lmt-left">
                ${
                  activeLessons.length === 0
                    ? `
                  <button type="button" class="btn btn-primary btn-sm" id="btn-autogen-lessons">⚡ Auto-generér datoer</button>
                `
                    : ''
                }
                <button type="button" class="btn btn-sm ${activeSideTab === 'bench' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp bench-drop-zone" data-sp-tab="bench" title="Åbn Bænken sideordnet til højre (eller træk et emne herop)">
                  🪑 Bænken (${benchedLessons.length})
                </button>
                ${
                  refLessons.length > 0
                    ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'archive' ? 'btn-primary' : 'btn-outline'} btn-toggle-sp" data-sp-tab="archive" title="Åbn sidste års plan sideordnet til højre og træk emner over">
                    📖 Sidste års plan (${refLessons.length})
                  </button>
                `
                    : ''
                }
                ${
                  openTargetChk.length > 0 || activeSideTab === 'checklist'
                    ? `
                  <button type="button" class="btn btn-sm ${activeSideTab === 'checklist' ? 'btn-primary' : 'btn-outline sp-has-alert'} btn-toggle-sp" data-sp-tab="checklist" title="Åbn tjeklistepunkter målrettet ${escapeHtml(offering.title)}">
                    👌 Tjekliste (${openTargetChk.length})
                  </button>
                `
                    : ''
                }
              </div>

              <div class="lmt-right">
                ${
                  activeLessons.length > 0 && lessonLayout !== 'week_matrix'
                    ? `
                  <button type="button" class="btn btn-outline btn-sm" id="btn-toggle-fold-all" title="Skift mellem kompakt 1-linjes overblik og åbne kort">
                    ${filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle'}
                  </button>
                `
                    : ''
                }
                <button type="button" class="btn btn-outline btn-sm btn-print-course-trigger" title="Udskriv lektionsplanen (A4)">
                  🖨 Udskriv
                </button>

                <div class="more-menu-wrap" id="les-more-wrap">
                  <button type="button" class="btn btn-outline btn-sm btn-more-dots" id="btn-lesson-more-menu" title="Gemte versioner, Lås version, Tabel/Excel & Dato-opdatering">⋯</button>
                  <div class="more-menu-dropdown is-right hidden" id="lesson-more-dropdown">
                    <button type="button" class="more-menu-item btn-quick-checkpoint-trigger" id="btn-quick-checkpoint">
                      <span>📌 Gem låst version nu...</span>
                      <small>Opretter et navngivet gendannelsespunkt</small>
                    </button>
                    <button type="button" class="more-menu-item btn-open-history">
                      <span>🕒 Gemte versioner (<span id="les-rev-count">${(offering.revisions || []).length}</span>)</span>
                      <small>Se ændringsspor eller gendan en tidligere version</small>
                    </button>
                    <button type="button" class="more-menu-item" id="btn-open-table-io">
                      <span>📋 Tabel — Kopiér / Paste (Excel)</span>
                      <small>Eksportér eller indsæt redigeret tabel</small>
                    </button>
                    <div class="more-menu-sep"></div>
                    ${
                      activeLessons.length > 0
                        ? `
                      <button type="button" class="more-menu-item" id="btn-autogen-lessons">
                        <span>⚡ Tilføj manglende datoer fra skema</span>
                        <small>Tilføjer nye datoer uden at røre eksisterende</small>
                      </button>
                      <button type="button" class="more-menu-item" id="btn-refresh-empty-dates-top">
                        <span>↻ Ryd & opdatér tomme datoer</span>
                        <small>Genberegner tomme datoer (bevarer alt indhold)</small>
                      </button>
                    `
                        : ''
                    }
                    <label class="more-menu-check">
                      <input type="checkbox" id="chk-show-special-weeks" ${filterState.showSpecialInLessons ? 'checked' : ''} />
                      <span>Vis specialuger i tidslinjen</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            ${
              weightedUbak.activeCount > 0
                ? (
                    () => {
                      const wOk = weightedUbak.weightedUbakPct >= grp.minUbak;
                      const fmtDa = (v) =>
                        Number(v || 0)
                          .toFixed(1)
                          .replace('.', ',');
                      const showFilledSplit =
                        weightedUbak.filledCount > 0 && weightedUbak.filledCount < weightedUbak.activeCount;
                      return `
                <div class="les-weighted-ubak-bar" id="lesson-weighted-ubak-bar" data-min-ubak="${grp.minUbak}" data-default-ubak="${Number(offering.ubakPct || 0)}">
                  <div class="lwu-main">
                    <span class="lwu-label">📊 Vægtet UBAK (hele lektionsplanen):</span>
                    <strong class="lwu-pct" id="lwu-all-pct">${fmtDa(weightedUbak.weightedUbakPct)}%</strong>
                    <span class="badge ${wOk ? 'badge-ok' : 'badge-bad'}" id="lwu-min-badge">${wOk ? `✓ ≥ min. ${grp.minUbak}%` : `⚠ Under min. ${grp.minUbak}%`}</span>
                    <span class="lwu-hours" id="lwu-all-hours">${fmtDa(weightedUbak.ubakHours)} af ${fmtDa(weightedUbak.totalHours)} t. (${weightedUbak.activeCount} aktive gange)</span>
                    <span class="lwu-filled ${showFilledSplit ? '' : 'hidden'}" id="lwu-filled-split">
                      · Udfyldte (${weightedUbak.filledCount}): <strong>${fmtDa(weightedUbak.filledWeightedUbakPct)}%</strong> (${fmtDa(weightedUbak.filledUbakHours)}/${fmtDa(weightedUbak.filledTotalHours)} t.)
                    </span>
                  </div>
                  <div class="lwu-actions">
                    ${
                      offering.useLessonAvgUbak
                        ? `
                      <span class="badge badge-info" title="Fagets officielle UBAK-% følger automatisk lektionsplanens vægtede snit">✓ Bruges som fagets UBAK</span>
                    `
                        : `
                      <button type="button" class="btn btn-sm btn-outline" id="btn-apply-weighted-ubak" title="Sæt faget til automatisk at bruge den vægtede UBAK-% fra lektionsplanen">
                        Brug som fagets UBAK
                      </button>
                    `
                    }
                  </div>
                </div>
              `;
                    }
                  )()
                : ''
            }
          `;
}

/**
 * @param {{
 *   offering: any,
 *   isReadMode: any,
 *   activeLessons: any,
 *   activeSideTab: any,
 *   benchedLessons: any,
 *   showSongs: any,
 *   allSongs: any,
 *   archivedLessons: any
 * }} ctx
 */
export function renderCourseLessonsFooterHtml({
  offering,
  isReadMode,
  activeLessons,
  activeSideTab,
  benchedLessons,
  showSongs,
  allSongs,
  archivedLessons
}) {
  return `
        <div class="${isReadMode ? 'is-hidden-in-read-mode' : ''}" style="margin-top:.85rem;display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;">
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-lesson">+ Tilføj dato-gang</button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-add-bench">+ Ny idé på bænken 🪑</button>
            ${activeLessons.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="btn-refresh-empty-dates" title="Genberegner tomme datoer ud fra skemaet (bevarer alle udfyldte emner)">↻ Ryd & opdatér tomme datoer fra skema</button>` : ''}
          </div>
          ${
            activeSideTab !== 'bench'
              ? `
            <button type="button" class="btn btn-sm btn-outline btn-toggle-sp bench-drop-zone" data-sp-tab="bench">
              🪑 Åbn Bænken sideordnet (${benchedLessons.length} emner) ↗
            </button>
          `
              : ''
          }
        </div>

        ${
          showSongs
            ? `
          <details class="songlog-box" ${allSongs.length > 0 ? 'open' : ''} style="margin-top:1rem;" id="course-songlog-details">
            <summary class="small" style="font-weight:700;cursor:pointer;">🎵 Samlet sanglog for ${escapeHtml(offering.title)} (<span id="course-songlog-count">${allSongs.length}</span> sange noteret)</summary>
            <div class="chip-wrap" style="margin-top:.5rem;" id="course-songlog-chips">
              ${
                allSongs.length > 0
                  ? allSongs
                      .map(
                        (s) =>
                          `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`
                      )
                      .join('')
                  : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>'
              }
            </div>
          </details>
        `
            : ''
        }

        ${
          archivedLessons.length > 0
            ? `
          <details style="margin-top:1rem;">
            <summary class="small muted">Arkiverede datoer/emner (${archivedLessons.length}) — klik for at gendanne</summary>
            <ul class="archived-list">
              ${archivedLessons
                .map(
                  (l) => `
                <li>
                  <span>${escapeHtml(l.date || 'Bænk-emne')} — ${escapeHtml(l.title || '(Tom dato)')}</span>
                  <button class="btn btn-sm btn-outline btn-restore-lesson" data-lid="${escapeHtml(l.id)}">Gendan</button>
                </li>
              `
                )
                .join('')}
            </ul>
          </details>
        `
            : ''
        }
  `;
}
