/**
 * Top-header, nøgletalsstribe, ⋯-menu-opbygning og venstre brik-palet udskilt fra src/ui/visual-schedule.js.
 */
import { formatChecklistWeekSpanShort } from '../domain/calendar-engine.js';
import { DISRUPTION_PALETTE, NORMAL_PALETTE, SPECIAL_WEEK_PALETTE } from '../domain/schedule-palette.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { escapeHtml } from './utils.js';

/** @type {Record<string, boolean>} */
export const paletteSectionOpenState = {
  checklist: true,
  disruptions: true,
  special: true,
  normal_extra: false,
  normal_base: true
};

export function buildChecklistChips(weekChecklistItems = []) {
  return (weekChecklistItems || []).map((c, i) => {
    const spanTxt = formatChecklistWeekSpanShort(c);
    return {
      id: `chk_chip_${i}`,
      checklistId: c.id,
      isDisruption: true,
      spanBadge: spanTxt,
      title: `📌 ${c.title}`,
      cleanTitle: c.title,
      color: '#ec4899',
      textColor: '#ffffff',
      duration: 60,
      type: 'samvaer',
      ubakPct: 0
    };
  });
}

export function buildActiveDisruptionList(disruptionPalette) {
  const src =
    Array.isArray(disruptionPalette) && disruptionPalette.length > 0
      ? disruptionPalette
      : Array.isArray(window.__vihSettings?.customDisruptionPalette) &&
          window.__vihSettings.customDisruptionPalette.length > 0
        ? window.__vihSettings.customDisruptionPalette
        : DISRUPTION_PALETTE;
  return src.map((d) => ({
    defaultStart: '10:00',
    quickOnOffDay: false,
    ...d,
    isDisruption: !d.staffOnly
  }));
}

function chipHtml(p) {
  return `
    <div class="palette-chip" draggable="true" data-pid="${escapeHtml(p.id)}" style="background:${p.color};color:${p.textColor};" title="${escapeHtml(p.title)}${p.spanBadge ? ' (' + p.spanBadge + ')' : ''}">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.title)}</span>
      <span class="palette-dur">${p.spanBadge ? escapeHtml(p.spanBadge) : `${p.duration}m`}</span>
    </div>
  `;
}

function renderPaletteSectionHtml(secKey, secTitle, chipsArr, extraActionHtml = '') {
  if (!chipsArr.length) return '';
  const isOpen = paletteSectionOpenState[secKey] !== false;
  return `
    <details class="pal-sec" data-pal-sec="${escapeHtml(secKey)}" ${isOpen ? 'open' : ''}>
      <summary class="pal-sec-summary">
        <span class="vsched-palette-title" style="margin:0;">${escapeHtml(secTitle)} (${chipsArr.length})</span>
        <span class="pal-sec-right">
          ${extraActionHtml}
          <span class="summary-chevron is-sm" aria-hidden="true"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
        </span>
      </summary>
      <div class="pal-sec-body">
        ${chipsArr.map(chipHtml).join('')}
      </div>
    </details>
  `;
}

/**
 * @param {{
 *   mode: any,
 *   checklistChips: any,
 *   taggedDisruptions: any,
 *   onSaveDisruptionPalette: any
 * }} ctx
 */
export function renderVisualSchedulePaletteHtml({
  mode,
  checklistChips,
  taggedDisruptions,
  onSaveDisruptionPalette
}) {
  if (mode === 'special') {
    return `
      <div class="vsched-palette">
        ${renderPaletteSectionHtml('checklist', 'Ugens tjekliste', checklistChips)}
        ${renderPaletteSectionHtml('special', 'Rejse- & Temabrikker', SPECIAL_WEEK_PALETTE)}
        ${renderPaletteSectionHtml('normal_extra', 'Normale fagblokke', NORMAL_PALETTE)}
      </div>
    `;
  }
  if (mode === 'week_override') {
    const editBtn = onSaveDisruptionPalette
      ? '<button type="button" class="pal-edit-link-btn btn-open-pal-editor" title="Tilpas dine hurtig-indslag og brikker">✎ Tilpas</button>'
      : '';
    return `
      <div class="vsched-palette">
        ${renderPaletteSectionHtml('checklist', 'Ugens tjekliste', checklistChips)}
        ${renderPaletteSectionHtml('disruptions', 'Forstyrrelser & Indslag', taggedDisruptions, editBtn)}
        ${renderPaletteSectionHtml('normal_extra', 'Normale fagblokke', NORMAL_PALETTE)}
      </div>
    `;
  }
  return `
    <div class="vsched-palette">
      ${renderPaletteSectionHtml('normal_base', 'Fagblokke (Normaluge)', NORMAL_PALETTE)}
    </div>
  `;
}

/**
 * @param {{
 *   items: any,
 *   readOnly: any,
 *   allowClearSchedule: any,
 *   contextBadge: any,
 *   contextTone: any,
 *   compactHeader: any,
 *   moreMenuItems: any,
 *   viewLayout: any,
 *   stats: any,
 *   viggoEntriesForWeek: any,
 *   viggoSyncedCount: any,
 *   onBatchViggoWeek: any,
 *   extraActionsHtml: any,
 *   semester: any,
 *   weekNum: any,
 *   mode: any,
 *   hasAnyStaffItems: any,
 *   previewAudience: any,
 *   title: any,
 *   emptyStarterActions: any
 * }} ctx
 */
export function renderVisualScheduleTopHeaderHtml({
  items,
  readOnly,
  allowClearSchedule,
  contextBadge,
  contextTone,
  compactHeader,
  moreMenuItems,
  viewLayout,
  stats,
  viggoEntriesForWeek,
  viggoSyncedCount,
  onBatchViggoWeek,
  extraActionsHtml,
  semester,
  weekNum,
  mode,
  hasAnyStaffItems,
  previewAudience,
  title,
  emptyStarterActions
}) {
  const ownEditableBlocks = stripInheritedBlocksForTrackSave(items);
  const canClearNow = Boolean(!readOnly && allowClearSchedule && ownEditableBlocks.length > 0);
  const effContextBadge =
    contextBadge ||
    (mode === 'base'
      ? '🗓️ Grundskema'
      : mode === 'week_override'
        ? '✓ Gældende ugeskema'
        : '✓ Gældende skema');

  const customMoreItems = Array.isArray(moreMenuItems) ? moreMenuItems.filter(Boolean) : [];
  const activeMenuItems = [
    {
      id: '__print_schedule__',
      label: '🖨 Udskriv skema (A4)...',
      sub: viewLayout === 'list' ? 'Printvenlig dag-for-dag liste' : 'Printvenligt A4-ugeskema'
    },
    ...customMoreItems.map((it, idx) => (idx === 0 ? { dividerBefore: true, ...it } : it)),
    ...(!readOnly
      ? [
          {
            id: '__open_text_import__',
            dividerBefore: true,
            label: '📋 Importér / Eksportér tekst (AI)...',
            sub: 'Indsæt skema fra billede/AI eller redigér som tekst'
          }
        ]
      : []),
    ...(canClearNow
      ? [
          {
            id: '__clear_schedule__',
            label: '🧹 Tøm skemaet helt',
            sub: `Fjerner alle ${ownEditableBlocks.length} egne moduler i dette skema`,
            danger: true
          }
        ]
      : [])
  ];

  const statsPillsHtml = `
      <div class="vsched-stats">
        <span class="vstat ${stats.hours >= 21 ? 'ok' : 'warn'}"><strong>${stats.hours}</strong> UV-timer</span>
        <span class="vstat"><strong>${stats.samvaerHours}</strong> t. pæd. samvær</span>
        <span class="vstat ${stats.ubakPct >= 50 ? 'ok' : ''}"><strong>${stats.ubakPct}%</strong> UBAK (${stats.ubakHours} t.)</span>
        <span class="vstat ${stats.daysCount >= 5 ? 'ok' : 'warn'}" title="Mindst 2 afsnit på forskellige sider af et hovedmåltid"><strong>${stats.daysCount}</strong> hele dage</span>
        ${
          viggoEntriesForWeek.length > 0 && onBatchViggoWeek
            ? `
          <button type="button" class="vstat vstat-viggo-btn ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-all-synced' : ''}" id="btn-viggo-week-batch" title="Klik for at markere alle ${viggoEntriesForWeek.length} tilpassede dage som lagt i Viggo (eller nulstille)">
            <span class="viggo-mini-dot ${viggoSyncedCount === viggoEntriesForWeek.length ? 'is-synced' : 'is-pending'}"></span>
            Viggo: <strong>${viggoSyncedCount}/${viggoEntriesForWeek.length}</strong>${viggoSyncedCount === viggoEntriesForWeek.length ? ' ✓' : ''}
          </button>
        `
            : ''
        }
      </div>
    `;

  const utilityCornerHtml = `
      <div class="vsched-utility-corner">
        ${extraActionsHtml}
        ${
          semester && weekNum && mode === 'week_override'
            ? `
          <button type="button" class="btn btn-outline btn-sm" id="btn-house-pulse" title="Se dagens og ugens aktiviteter på tværs af huset">🏠 I huset</button>
        `
            : ''
        }
        ${
          hasAnyStaffItems
            ? `
          <div class="seg-group vsched-aud-toggle" role="group" aria-label="Skift mellem lærer- og elevudgave">
            <button type="button" class="seg-btn btn-vsched-aud ${previewAudience === 'staff' ? 'active' : ''}" data-vaud="staff" title="Vis fuld lærerudgave inkl. 🔒 lærerbrikker og interne noter">🔒 Lærer</button>
            <button type="button" class="seg-btn btn-vsched-aud ${previewAudience === 'student' ? 'active' : ''}" data-vaud="student" title="Forhåndsvis og print ren elevudgave uden 🔒 lærerbrikker og interne noter">👀 Elev</button>
          </div>
        `
            : ''
        }
        <div class="seg-group vsched-view-toggle" role="group" aria-label="Skift mellem skema- og listevisning">
          <button type="button" class="seg-btn btn-vsched-layout ${viewLayout === 'grid' ? 'active' : ''}" data-vlayout="grid" title="Vis som klassisk tidsskema">▦ Skema</button>
          <button type="button" class="seg-btn btn-vsched-layout ${viewLayout === 'list' ? 'active' : ''}" data-vlayout="list" title="Vis som overskuelig dag-for-dag liste">☰ Liste</button>
        </div>
        <button type="button" class="btn btn-outline btn-sm vsched-fullscreen-corner-btn" id="btn-vsched-present" title="Fuldskærm / Lærermøde-visning" aria-label="Åbn i fuldskærm">⛶</button>
        <div class="more-menu-wrap" id="vsched-more-menu-wrap">
          <button type="button" class="btn btn-outline btn-sm" id="btn-vsched-more-trigger" title="Udskriv, skemaeksempler, skabeloner og tekst-import" aria-label="Flere skemavalg">⋯</button>
          <div class="more-menu-dropdown is-right hidden" id="vsched-more-dropdown">
            ${activeMenuItems
              .map(
                (mi, idx) => `
              ${mi.dividerBefore ? '<div class="more-menu-sep"></div>' : ''}
              <button type="button" class="more-menu-item btn-vsched-more-item ${mi.danger ? 'is-danger-item' : ''}" data-midx="${idx}">
                <span>${escapeHtml(mi.label)}</span>
                ${mi.sub ? `<small>${escapeHtml(mi.sub)}</small>` : ''}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

  return `
      <div class="vsched-header-box ${compactHeader ? 'is-compact-merged' : ''}">
        ${
          compactHeader
            ? `
          <div class="vsched-compact-bar">
            ${statsPillsHtml}
            ${utilityCornerHtml}
          </div>
        `
            : `
          <div class="vsched-header-top">
            <div class="vsched-context-id">
              <span class="vsched-ctx-badge is-${escapeHtml(contextTone)}">${escapeHtml(effContextBadge)}</span>
              <strong class="vsched-ctx-title">${escapeHtml(title)}</strong>
            </div>
            ${utilityCornerHtml}
          </div>
          <div class="vsched-stats-strip">
            ${statsPillsHtml}
          </div>
        `
        }

        ${
          !readOnly &&
          ownEditableBlocks.length === 0 &&
          Array.isArray(emptyStarterActions) &&
          emptyStarterActions.length > 0
            ? `
          <div class="vsched-empty-starter">
            <span class="small"><strong>Kom hurtigt i gang med dette skema:</strong> Træk brikker ind fra venstre, klik i en kolonne — eller start med:</span>
            <div class="vsched-es-btns">
              ${emptyStarterActions
                .map(
                  (sa, idx) => `
                <button type="button" class="btn btn-sm ${sa.primary ? 'btn-primary' : 'btn-outline'} btn-vsched-starter-act" data-sidx="${idx}" title="${escapeHtml(sa.hint || '')}">
                  ${escapeHtml(sa.label)}
                </button>
              `
                )
                .join('')}
              <button type="button" class="btn btn-sm btn-outline" id="btn-vsched-open-import-empty" title="Indsæt skema som tekst eller kopiér AI-prompt til at aflæse et billede/PDF af skemaet">
                📋 Indsæt fra tekst / AI
              </button>
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;
}
