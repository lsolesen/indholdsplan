/**
 * Redigeringsmodal for skemabrikker i Visuel Skemaeditor (`src/ui/visual-schedule-block-modal.js`).
 * Håndterer både koblede 1-til-1 fællesfag, parallelle hold, nedarvede fællesskema-brikker og frie moduler.
 */
import { parseSongsList, songbookService } from '../data/songbook-service.js';
import {
  formatDanishDate,
  formatShortDayMonth,
  isCompleteIsoDate,
  resolveScheduleBlockLink
} from '../domain/calendar-engine.js';
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import { BLOCK_COLOR_SWATCHES } from '../domain/schedule-palette.js';
import { timeToMinutes } from '../domain/schedule-time.js';
import { stripInheritedBlocksForTrackSave } from '../domain/special-week-tracks.js';
import { deriveLinkLabel, normalizeLinksArray, renderLinksChipsHtml } from './links-helper.js';
import { setScheduleBlockClipboard } from './schedule-clipboard.js';
import { bindMultiSongPickers, renderMultiSongPickerHtml } from './song-picker.js';
import { bindTeacherMultiSelects, renderTeacherMultiSelectHtml } from './teacher-multiselect.js';
import { escapeHtml, fdStr, showToast, showUndoToast } from './utils.js';

function renderInheritedCommonBlockModal(
  b,
  daysList,
  {
    datesMap,
    inheritedTrackLabel,
    onEditInCommonSchedule,
    onCustomizeCommonBlockOnTrack,
    onExcludeCommonBlockOnTrack
  }
) {
  const dayObj = daysList.find((d) => d.key === b.day);
  const iso = datesMap?.[b.day] || '';
  const trLabel = inheritedTrackLabel || 'dette spor';
  return `
      <div class="modal-card" style="max-width:520px;">
        <div class="modal-head">
          <div class="modal-head-text">
            <span class="badge badge-info" style="margin-bottom:.25rem;">🌐 Nedarvet fra Fællesskemaet</span>
            <h2 style="margin:0;">${escapeHtml(b.title)}</h2>
            <div class="small muted">${escapeHtml(dayObj?.label || b.day)}${iso ? ` ${escapeHtml(formatDanishDate(iso))}` : ''} · ${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
          </div>
          <button type="button" class="modal-close-corner" id="vm-close" title="Luk">✕</button>
        </div>

        ${
          (b.content || '').trim() || (b.note || '').trim()
            ? `
          <div class="card" style="background:var(--color-surface-50);padding:.6rem .75rem;margin-bottom:.75rem;font-size:.84rem;">
            ${(b.note || '').trim() ? `<div><strong>Lokale / note:</strong> ${escapeHtml(b.note)}</div>` : ''}
            ${(b.content || '').trim() ? `<div style="margin-top:2px;">${escapeHtml(b.content)}</div>` : ''}
          </div>
        `
            : ''
        }

        <p class="small muted" style="margin:0 0 .75rem;line-height:1.45;">
          Dette modul ligger i <strong>🌐 Fællesskemaet</strong> og nedarves automatisk på tværs af sporene. Vælg om du vil rette det for alle, lave en særskilt udgave kun for <strong>${escapeHtml(trLabel)}</strong>, eller undtage det på dette spor:
        </p>

        <div class="stack-form" style="gap:.45rem;">
          ${
            typeof onEditInCommonSchedule === 'function'
              ? `
            <button type="button" class="btn btn-primary btn-sm" id="btn-inh-edit-common" data-cbid="${escapeHtml(b._commonBlockId)}">
              🌐 Redigér i Fællesskemaet (gælder alle spor) →
            </button>
          `
              : ''
          }
          ${
            typeof onCustomizeCommonBlockOnTrack === 'function'
              ? `
            <button type="button" class="btn btn-outline btn-sm" id="btn-inh-customize-track" data-cbid="${escapeHtml(b._commonBlockId)}">
              ✂️ Tilpas kun på ${escapeHtml(trLabel)} (lav lokal kopi på sporet)
            </button>
          `
              : ''
          }
          ${
            typeof onExcludeCommonBlockOnTrack === 'function'
              ? `
            <button type="button" class="btn btn-danger-outline btn-sm" id="btn-inh-exclude-track" data-cbid="${escapeHtml(b._commonBlockId)}">
              🚫 Undtag fra ${escapeHtml(trLabel)} (skjul fællesmodulet her)
            </button>
          `
              : ''
          }
        </div>
      </div>
    `;
}

/**
 * @param {any} b
 * @param {Array<any>} daysList
 * @param {any} ctx
 */
export function renderVisualScheduleBlockModalHtml(
  b,
  daysList,
  {
    semester,
    weekNum,
    mode,
    datesMap,
    annotatedItems = null,
    teacherMap,
    teachersList,
    showSpecialSongsToggle,
    inheritedTrackLabel,
    trackTransferTargets = [],
    onEditInCommonSchedule,
    onCustomizeCommonBlockOnTrack,
    onExcludeCommonBlockOnTrack
  }
) {
  if (!b) return '';
  if (b._isInheritedCommon) {
    return renderInheritedCommonBlockModal(b, daysList, {
      datesMap,
      inheritedTrackLabel,
      onEditInCommonSchedule,
      onCustomizeCommonBlockOnTrack,
      onExcludeCommonBlockOnTrack
    });
  }
  const link =
    semester && weekNum && b.type !== 'pause' && !b._isDisruption
      ? resolveScheduleBlockLink(semester, weekNum, b, annotatedItems)
      : null;
  const activeBookName = songbookService.getActiveBook().name || 'HSB';
  const hasLinkedContent = Boolean(link);

  const existingStandaloneSongs = parseSongsList(b.songs);
  const canHaveSpecialSongs = (mode === 'special' || b._isDisruption) && !link;
  const songsInitiallyOpen =
    canHaveSpecialSongs && (showSpecialSongsToggle || existingStandaloneSongs.length > 0);

  const currentIso = datesMap?.[b.day] || (isCompleteIsoDate(b.day) ? b.day : '');
  const useIsoDateInput = Boolean(currentIso);

  const dayOptionsHtml = daysList
    .map((d) => {
      const dm = datesMap?.[d.key] ? ` (${formatShortDayMonth(datesMap[d.key])})` : '';
      return `<option value="${escapeHtml(d.key)}" ${b.day === d.key ? 'selected' : ''}>${escapeHtml(d.label + dm)}</option>`;
    })
    .join('');

  const dateTimeFieldsHtml = `
      <div class="form-grid-3">
        ${
          useIsoDateInput
            ? `
          <label>Dato
            <input type="date" name="isoDate" id="vm-iso-date" value="${escapeHtml(currentIso)}" required />
          </label>
        `
            : `
          <label>Dag
            <select name="day" id="vm-day-sel">${dayOptionsHtml}</select>
          </label>
        `
        }
        <label>Start
          <input type="time" name="start" id="vm-start-inp" value="${escapeHtml(b.start)}" required />
        </label>
        <label>Slut
          <input type="time" name="end" id="vm-end-inp" value="${escapeHtml(b.end)}" required />
        </label>
      </div>
    `;

  const showStaffOnlyToggle = mode !== 'base' && !hasLinkedContent;
  const typeAndUbakFieldsHtml = `
      <div class="vm-type-ubak-grid ${showStaffOnlyToggle ? 'has-staff-toggle' : ''}">
        <label>Type
          <select name="type" id="vm-type-sel">
            <option value="undervisning" ${b.type === 'undervisning' ? 'selected' : ''}>Undervisning</option>
            <option value="samvaer" ${b.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
            <option value="frivillig" ${b.type === 'frivillig' ? 'selected' : ''}>Frivilligt</option>
            <option value="praktisk" ${b.type === 'praktisk' ? 'selected' : ''}>Praktisk</option>
            <option value="pause" ${b.type === 'pause' ? 'selected' : ''}>Måltid</option>
          </select>
        </label>
        <label id="vm-ubak-wrap" class="${b.type === 'undervisning' && !b.staffOnly ? '' : 'hidden'}">UBAK %
          <input type="number" name="ubakPct" id="vm-ubak-inp" min="0" max="100" value="${b.type === 'undervisning' ? (b.ubakPct ?? 50) : 0}" />
        </label>
        ${
          showStaffOnlyToggle
            ? `
          <div class="vm-toggles-pair">
            <label class="vm-confirmed-pill ${!b.tentative ? 'is-on' : 'is-unconfirmed'}" id="vm-confirmed-lbl" title="Slået til: Punktet er bekræftet. Klikket fra: Vises med 💡 og stiplet kant som forslag.">
              <input type="checkbox" name="confirmed" id="vm-confirmed-chk" ${!b.tentative ? 'checked' : ''} />
              <span id="vm-confirmed-txt">${!b.tentative ? 'Bekræftet' : '💡 Bekræftet'}</span>
            </label>
            <label class="vm-staffonly-pill ${b.staffOnly ? 'is-on' : ''}" id="vm-staffonly-lbl" title="Slået til: Brikken vises KUN på lærerskemaet og Lærer-QR (skjules helt på Elev-QR og i officielle PDF-indholdsplaner)">
              <input type="checkbox" name="staffOnly" id="vm-staffonly-chk" ${b.staffOnly ? 'checked' : ''} />
              <span>🔒 Kun for lærere</span>
            </label>
          </div>
        `
            : ''
        }
      </div>
    `;

  const colorSwatchesHtml = `
      <div class="color-palette-field">
        <span class="field-label">Farve</span>
        <input type="hidden" name="color" id="vm-color-val" value="${escapeHtml((b.color || '#2563eb').toLowerCase())}" />
        <div class="swatch-grid">
          ${BLOCK_COLOR_SWATCHES.map((sw) => {
            const isAct = (b.color || '').toLowerCase() === sw.color.toLowerCase();
            return `
              <button type="button" class="color-swatch-btn ${isAct ? 'is-active' : ''}" data-hex="${sw.color}" style="background:${sw.color};color:${sw.textColor};" title="${escapeHtml(sw.label)}">
                ${isAct ? '✓' : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

  const overwritesInfoHtml =
    b._isDisruption && b._overwrites && b._overwrites.length > 0
      ? `
          <div class="overwrites-info-box">
            <strong>↷ Aflyser i normalskemaet (skjult &amp; tæller 0 t. mens denne brik ligger her):</strong>
            <div class="chip-wrap" style="margin-top:.35rem;">
              ${b._overwrites.map((o) => `<span class="chip" style="background:#fee2e2;color:#991b1b;text-decoration:line-through;">${escapeHtml(o.title)} (${escapeHtml(o.start)}–${escapeHtml(o.end)})</span>`).join('')}
            </div>
          </div>
        `
      : '';

  if (hasLinkedContent) {
    return `
        <div class="modal-card" style="max-width:580px;">
          <div class="modal-head">
            <div class="modal-head-text">
              <h2 style="margin:0;">${escapeHtml(b.title)}${currentIso ? ` — ${escapeHtml(formatDanishDate(currentIso))}` : ''}</h2>
              <div class="small muted">${escapeHtml(b.start)}–${escapeHtml(b.end)}</div>
            </div>
            <button type="button" class="modal-close-corner" id="vm-close" title="Luk">✕</button>
          </div>

          <form id="vm-form">
            ${overwritesInfoHtml}

            ${
              link?.kind === 'single'
                ? (
                    () => {
                      const off = link.offering;
                      const les = link.lesson;
                      const curStatus = les?.status || 'ide';
                      const showCourseSongs = Boolean(off.enableSongLog);
                      return `
                <div class="linked-lesson-panel" style="margin-top:0;margin-bottom:.85rem;">
                  <div class="llp-head">
                    <div>
                      <span class="badge badge-info">🔗 Indholdsplan · 1-til-1 Fællesfag</span>
                    </div>
                    <button type="button" class="btn btn-sm btn-outline btn-jump-offering" data-group="${escapeHtml(off.group)}" data-oid="${escapeHtml(off.id)}">
                      Åbn hele ${escapeHtml(off.title)} →
                    </button>
                  </div>

                  <div class="form-grid" style="grid-template-columns: 1fr 145px;">
                    <label style="margin-bottom:.45rem;">Planlagt emne på dagen (${escapeHtml(formatDanishDate(link.isoDate))} · ${escapeHtml(b.start)}–${escapeHtml(b.end)})
                      <input type="text" name="linkedTitle" value="${escapeHtml(les?.title || '')}" placeholder="Fx Fortælleaften, gæst eller tema..." />
                    </label>
                    <label style="margin-bottom:.45rem;">Status
                      <select name="linkedStatus">
                        <option value="ide" ${curStatus === 'ide' ? 'selected' : ''}>💡 Idé</option>
                        <option value="forespurgt" ${curStatus === 'forespurgt' ? 'selected' : ''}>📩 Forespurgt</option>
                        <option value="bekraeftet" ${curStatus === 'bekraeftet' ? 'selected' : ''}>✅ Bekræftet</option>
                      </select>
                    </label>
                  </div>

                  <label style="margin-bottom:.5rem;">Beskrivelse / indhold
                    <textarea name="linkedContent" rows="2" placeholder="Kort beskrivelse af indholdet denne gang...">${escapeHtml(les?.content || '')}</textarea>
                  </label>

                  ${
                    showCourseSongs
                      ? renderMultiSongPickerHtml({
                          pickerId: `vm-linked-songs-${b.id}`,
                          songsString: les?.songs || '',
                          editionLabel: activeBookName
                        })
                      : ''
                  }
                </div>
              `;
                    }
                  )()
                : ''
            }

            ${
              link?.kind === 'parallel'
                ? `
              <div class="linked-lesson-panel" style="margin-top:0;margin-bottom:.85rem;">
                <div class="llp-head">
                  <div>
                    <span class="badge badge-info">🏠 Hvad sker der i huset? (${link.items.length} parallelle hold)</span>
                  </div>
                </div>
                <div class="small muted" style="margin-bottom:.45rem;">
                  Her er alle aktive hold i <strong>${escapeHtml(b.title)}</strong> på ${escapeHtml(formatDanishDate(link.isoDate))}. Du kan skrive eller rette dagens emne direkte ud for hvert hold:
                </div>
                <div class="llp-parallel-list" style="max-height:250px;">
                  ${link.items
                    .map(({ offering: off, lesson: les }) => {
                      const inits = (off.teachers || [])
                        .map((e) => teacherMap.get(e)?.initials || '')
                        .filter(Boolean)
                        .join('+');
                      return `
                      <div class="llp-parallel-edit-row">
                        <div class="llp-pe-meta">
                          <strong>${escapeHtml(off.title)}</strong>
                          ${inits && !(off.title || '').includes(`(${inits})`) ? `<span class="chip" style="margin:0;font-size:.7rem;">${escapeHtml(inits)}</span>` : ''}
                        </div>
                        <input type="text" class="parallel-topic-inp"
                               data-oid="${escapeHtml(off.id)}"
                               data-lid="${escapeHtml(les?.id || '')}"
                               data-orig="${escapeHtml(les?.title || '')}"
                               value="${escapeHtml(les?.title || '')}"
                               placeholder="Skriv dagens emne for holdet..." />
                        <button type="button" class="link-btn btn-jump-offering" data-group="${escapeHtml(off.group)}" data-oid="${escapeHtml(off.id)}">Åbn →</button>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              </div>
            `
                : ''
            }

            <details class="collapsible-card" style="border:1px solid var(--border);border-radius:8px;margin-bottom:.5rem;">
              <summary class="collapsible-summary" style="padding:.55rem 2.35rem .55rem .8rem;">
                <span class="small"><strong>⚙️ Tilpas skemabrik i denne uge</strong> (dato, tidspunkt, farve)</span>
                <span class="summary-chevron" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 7.5 10 12.5 15 7.5"></polyline></svg></span>
              </summary>
              <div class="collapsible-body stack-form" style="padding:.75rem .85rem;">
                <label>Modultitel i skemaet
                  <input type="text" name="title" value="${escapeHtml(b.title)}" required />
                </label>
                ${dateTimeFieldsHtml}
                ${typeAndUbakFieldsHtml}
                <label>Skemanote / lokale (valgfri)
                  <input type="text" name="note" value="${escapeHtml(b.note || '')}" placeholder="Fx Foredragssalen, Hal 1..." />
                </label>
                ${colorSwatchesHtml}
              </div>
            </details>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:1rem;gap:.5rem;">
              <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-danger-outline" id="vm-delete">Slet fra skema</button>
                <button type="button" class="btn btn-sm btn-outline" id="vm-dup">Duplikér</button>
                <button type="button" class="btn btn-sm btn-outline" id="vm-copy-clip" title="Kopiér brikken til udklipsholder, så du kan indsætte den i et andet skema">📋 Kopiér</button>
              </div>
              <button type="submit" class="btn btn-primary">Gem ændringer</button>
            </div>
          </form>
        </div>
      `;
  }

  const bLinks = normalizeLinksArray(b.links);
  const hideDescInitially = b.type === 'pause' && !(b.content || '').trim() && bLinks.length === 0;

  return `
      <div class="modal-card vm-compact-modal" style="max-width:610px;">
        <form id="vm-form">
          <div class="modal-head vm-editable-modal-head">
            <div class="modal-head-text" style="flex:1;min-width:0;">
              <input
                type="text"
                name="title"
                class="vm-inline-title-inp"
                value="${escapeHtml(b.title)}"
                placeholder="Modultitel..."
                aria-label="Modultitel"
                required
              />
            </div>
            <button type="button" class="modal-close-corner" id="vm-close" title="Luk">✕</button>
          </div>

          ${overwritesInfoHtml}

          <div class="stack-form">
            ${dateTimeFieldsHtml}
            ${typeAndUbakFieldsHtml}
            ${
              mode !== 'base' && (teachersList || []).length > 0
                ? `
              <div id="vm-teachers-section" class="${b.type === 'pause' ? 'hidden' : ''}">
                ${renderTeacherMultiSelectHtml({
                  fieldName: 'blockTeachers',
                  selectedIds: Array.isArray(b.teachers) ? b.teachers : [],
                  teachers: teachersList,
                  label: 'Undervisere på modulet (valgfri)',
                  placeholder: 'Søg fast eller ekstern lærer...',
                  compact: true
                })}
              </div>
            `
                : ''
            }

            ${
              mode !== 'base'
                ? `
              <div id="vm-desc-section" class="vm-desc-section ${hideDescInitially ? 'hidden' : ''}">
                <div class="vm-desc-head">
                  <label for="vm-content-ta" id="vm-desc-label" class="field-label" style="margin:0;">
                    ${b.type === 'undervisning' ? '📋 Indholdsplan &amp; UBAK-perspektiv' : '📋 Beskrivelse af modulet'}
                  </label>
                  <button type="button" class="btn btn-sm btn-outline" id="vm-toggle-link-adder" style="padding:.18rem .52rem;font-size:.76rem;">🔗 Tilføj link</button>
                </div>
                <textarea id="vm-content-ta" name="content" rows="2" placeholder="Skriv kort beskrivelse af modulet (fx indhold, aktiviteter, oplæg eller rammer)...">${escapeHtml(b.content || '')}</textarea>
                <div id="vm-links-wrap" class="les-links-box ${bLinks.length > 0 ? '' : 'hidden'}">
                  <input type="hidden" id="vm-links-json" value="${escapeHtml(JSON.stringify(bLinks))}" />
                  <div class="les-links-chips" id="vm-links-chips">${renderLinksChipsHtml(bLinks)}</div>
                  <div class="les-link-adder hidden" id="vm-link-adder">
                    <input type="url" id="vm-link-url" class="les-link-url-inp" placeholder="Indsæt URL (fx Google Docs, Slides, rute, PDF)..." />
                    <input type="text" id="vm-link-lbl" class="les-link-lbl-inp" placeholder="Kort titel (valgfrit)" />
                    <button type="button" class="btn btn-sm btn-primary" id="vm-link-commit">Tilføj</button>
                    <button type="button" class="btn btn-sm btn-outline" id="vm-link-cancel">✕</button>
                  </div>
                </div>
              </div>
            `
                : ''
            }

            ${
              mode !== 'base'
                ? `
              <div class="vm-notes-grid">
                <label>Skemanote / lokale (for alle)
                  <input type="text" name="note" value="${escapeHtml(b.note || '')}" placeholder="Fx Foredragssalen, Hal 1..." />
                </label>
                <label title="Vises kun for lærere (og på Lærer-QR) — sendes aldrig med på Elev-QR eller officiel PDF">🔒 Intern lærernote (kun lærere)
                  <input type="text" name="teacherNote" value="${escapeHtml(b.teacherNote || '')}" placeholder="Fx RT+JK køber ind, MO kører bil..." />
                </label>
              </div>
            `
                : `
              <label>Skemanote / lokale (valgfri)
                <input type="text" name="note" value="${escapeHtml(b.note || '')}" placeholder="Fx Foredragssalen, Hal 1, mødested..." />
              </label>
            `
            }

            ${colorSwatchesHtml}

            ${
              canHaveSpecialSongs
                ? `
              <div id="vm-songs-section" class="${b.type === 'pause' ? 'hidden' : ''}">
                <button type="button" class="btn-link-tiny ${songsInitiallyOpen ? 'hidden' : ''}" id="btn-enable-special-songs">
                  + 🎵 Tilføj fællessange til modulet
                </button>
                <div id="vm-standalone-songs-box" class="${songsInitiallyOpen ? '' : 'hidden'}">
                  ${renderMultiSongPickerHtml({
                    pickerId: `vm-songs-${b.id}`,
                    songsString: b.songs || '',
                    editionLabel: activeBookName
                  })}
                </div>
              </div>
            `
                : ''
            }

            ${
              mode === 'week_override'
                ? `
              <label id="vm-cancels-normal-wrap" class="checkbox-line ${b.type === 'pause' ? 'hidden' : ''}" style="margin:.1rem 0 .2rem;" title="Slået til: aflyser og skjuler overlappende normalfag i denne uge. Slået fra: lægger sig side om side med normalfagene.">
                <input type="checkbox" name="cancelsNormal" ${b._isDisruption ? 'checked' : ''} />
                <span>Aflyser overlappende normalfag i denne uge (slå fra for side-om-side)</span>
              </label>
            `
                : ''
            }
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:1rem;gap:.5rem;flex-wrap:wrap;">
            <div style="display:flex;gap:.38rem;align-items:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-danger-outline" id="vm-delete">Slet</button>
              <button type="button" class="btn btn-sm btn-outline" id="vm-dup" title="Lav en kopi i dette skema">Duplikér</button>
              <button type="button" class="btn btn-sm btn-outline" id="vm-copy-clip" title="Kopiér brikken til udklipsholder, så den kan sættes ind i et andet spor, forslag eller ugeskema">📋 Kopiér</button>
              ${
                Array.isArray(trackTransferTargets) && trackTransferTargets.length > 0
                  ? `
                <div class="more-menu-wrap vm-transfer-wrap">
                  <button type="button" class="btn btn-sm btn-outline" id="vm-transfer-trigger" title="Flyt eller kopiér denne brik direkte over på et andet spor (fx Bookinger eller Fællesskema)">
                    ↗ Til spor ▾
                  </button>
                  <div class="more-menu-dropdown vm-transfer-dropdown hidden" id="vm-transfer-dropdown">
                    ${trackTransferTargets
                      .map(
                        (t, idx) => `
                      ${idx > 0 ? '<div class="more-menu-sep"></div>' : ''}
                      <button type="button" class="more-menu-item btn-vm-transfer-track" data-target-track="${escapeHtml(t.id)}" data-transfer-mode="move">
                        <span>↗ Flyt til ${escapeHtml(t.label)}</span>
                        <small>Fjerner herfra og lægger over på ${escapeHtml(t.name || t.label)}</small>
                      </button>
                      <button type="button" class="more-menu-item btn-vm-transfer-track" data-target-track="${escapeHtml(t.id)}" data-transfer-mode="copy">
                        <span>📋 Kopiér til ${escapeHtml(t.label)}</span>
                        <small>Beholder her og lægger en kopi på ${escapeHtml(t.name || t.label)}</small>
                      </button>
                    `
                      )
                      .join('')}
                  </div>
                </div>
              `
                  : ''
              }
            </div>
            <button type="submit" class="btn btn-primary">Gem ændringer</button>
          </div>
        </form>
      </div>
    `;
}

/**
 * @param {{
 *   container: any,
 *   annotatedItems: any,
 *   days: any,
 *   datesMap: any,
 *   semester: any,
 *   weekNum: any,
 *   GROUP_TO_VIEW: any,
 *   getEditingId: any,
 *   getItems: any,
 *   isUnsavedDraft: any,
 *   clearEditingState: any,
 *   setEditingId: any,
 *   cancelOrCloseBlockModal: any,
 *   onEnableSpecialSongs: any,
 *   commit: any,
 *   onEditInCommonSchedule: any,
 *   onCustomizeCommonBlockOnTrack: any,
 *   onExcludeCommonBlockOnTrack: any,
 *   onTransferBlockToTrack?: any,
 *   onBlockCopiedToClipboard?: any,
 *   scheduleTitle?: string,
 *   onRecordScheduleTrash: any,
 *   onMoveBlockToIsoDate: any,
 *   onSaveLinkedLesson: any,
 *   onBlockMoved: any
 * }} ctx
 */
export function bindVisualScheduleBlockModalEvents({
  container,
  annotatedItems,
  days,
  datesMap,
  semester,
  weekNum,
  GROUP_TO_VIEW,
  getEditingId,
  getItems,
  isUnsavedDraft,
  clearEditingState,
  setEditingId,
  cancelOrCloseBlockModal,
  onEnableSpecialSongs,
  commit,
  onEditInCommonSchedule,
  onCustomizeCommonBlockOnTrack,
  onExcludeCommonBlockOnTrack,
  onTransferBlockToTrack = null,
  onBlockCopiedToClipboard = null,
  scheduleTitle = '',
  onRecordScheduleTrash,
  onMoveBlockToIsoDate,
  onSaveLinkedLesson,
  onBlockMoved
}) {
  const currentBlock = annotatedItems.find((x) => x.id === getEditingId());
  const currentLink =
    semester && weekNum && currentBlock && currentBlock.type !== 'pause' && !currentBlock._isDisruption
      ? resolveScheduleBlockLink(semester, weekNum, currentBlock, annotatedItems)
      : null;

  bindMultiSongPickers(container, () => window.__vihSettings?.customSongs || []);
  bindTeacherMultiSelects(container.querySelector('#vm-form'));
  const confChk = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-confirmed-chk'));
  confChk?.addEventListener('change', () => {
    const isConf = Boolean(confChk.checked);
    const lbl = container.querySelector('#vm-confirmed-lbl');
    lbl?.classList.toggle('is-on', isConf);
    lbl?.classList.toggle('is-unconfirmed', !isConf);
    const txtEl = container.querySelector('#vm-confirmed-txt');
    if (txtEl) txtEl.textContent = isConf ? 'Bekræftet' : '💡 Bekræftet';
  });

  container.querySelector('#btn-enable-special-songs')?.addEventListener('click', (ev) => {
    onEnableSpecialSongs();
    /** @type {HTMLElement} */ (ev.currentTarget).classList.add('hidden');
    const box = container.querySelector('#vm-standalone-songs-box');
    box?.classList.remove('hidden');
    /** @type {HTMLInputElement | null} */ (
      box?.querySelector('input[type="text"], input[type="search"]')
    )?.focus({ preventScroll: true });
  });

  const vmTypeSel = /** @type {HTMLSelectElement | null} */ (container.querySelector('#vm-type-sel'));
  const vmStaffChk = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-staffonly-chk'));
  const vmStaffLbl = container.querySelector('#vm-staffonly-lbl');
  vmStaffChk?.addEventListener('change', () => {
    vmStaffLbl?.classList.toggle('is-on', vmStaffChk.checked);
    if (vmStaffChk.checked && vmTypeSel) {
      if (vmTypeSel.value === 'undervisning' || vmTypeSel.value === 'samvaer') {
        vmTypeSel.value = 'praktisk';
      }
      container.querySelector('#vm-ubak-wrap')?.classList.add('hidden');
    } else if (vmTypeSel) {
      vmTypeSel.dispatchEvent(new Event('change'));
    }
  });
  vmTypeSel?.addEventListener('change', () => {
    const nextType = vmTypeSel.value;
    if (vmStaffChk?.checked && (nextType === 'undervisning' || nextType === 'samvaer')) {
      vmStaffChk.checked = false;
      vmStaffLbl?.classList.remove('is-on');
    }
    const isUv = nextType === 'undervisning' && !vmStaffChk?.checked;
    const isMeal = nextType === 'pause';
    container.querySelector('#vm-ubak-wrap')?.classList.toggle('hidden', !isUv);
    const ubakInp = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-ubak-inp'));
    if (isUv && ubakInp && Number(ubakInp.value || 0) === 0) {
      ubakInp.value = '50';
    }
    const descSec = container.querySelector('#vm-desc-section');
    const descLbl = container.querySelector('#vm-desc-label');
    const descTa = /** @type {HTMLTextAreaElement | null} */ (container.querySelector('#vm-content-ta'));
    const linksJsonEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-links-json'));
    if (descLbl) {
      descLbl.textContent = isUv ? '📋 Indholdsplan & UBAK-perspektiv' : '📋 Beskrivelse af modulet';
    }
    if (descSec) {
      const hasTxt = Boolean((descTa?.value || '').trim());
      const hasLnks = Boolean(linksJsonEl?.value && linksJsonEl.value !== '[]');
      descSec.classList.toggle('hidden', isMeal && !hasTxt && !hasLnks);
    }
    container.querySelector('#vm-songs-section')?.classList.toggle('hidden', isMeal);
    container.querySelector('#vm-teachers-section')?.classList.toggle('hidden', isMeal);
    container.querySelector('#vm-cancels-normal-wrap')?.classList.toggle('hidden', isMeal);
  });

  // 🔗 Modul-links i skemabrik-modalen
  const vmLinksWrap = container.querySelector('#vm-links-wrap');
  const vmLinksJson = container.querySelector('#vm-links-json');
  const vmLinksChips = container.querySelector('#vm-links-chips');
  const vmLinkAdder = container.querySelector('#vm-link-adder');
  const vmUrlInp = container.querySelector('#vm-link-url');
  const vmLblInp = container.querySelector('#vm-link-lbl');

  if (vmLinksWrap && vmLinksJson) {
    const readVmLinks = () => {
      try {
        return normalizeLinksArray(JSON.parse(vmLinksJson.value || '[]'));
      } catch {
        return [];
      }
    };
    const writeVmLinks = (arr) => {
      const clean = normalizeLinksArray(arr);
      vmLinksJson.value = JSON.stringify(clean);
      if (vmLinksChips) vmLinksChips.innerHTML = renderLinksChipsHtml(clean);
      const adderOpen = vmLinkAdder && !vmLinkAdder.classList.contains('hidden');
      vmLinksWrap.classList.toggle('hidden', clean.length === 0 && !adderOpen);
    };
    const openVmAdder = () => {
      vmLinksWrap.classList.remove('hidden');
      vmLinkAdder?.classList.remove('hidden');
      vmUrlInp?.focus({ preventScroll: true });
    };
    const closeVmAdder = () => {
      vmLinkAdder?.classList.add('hidden');
      if (vmUrlInp) vmUrlInp.value = '';
      if (vmLblInp) vmLblInp.value = '';
      if (readVmLinks().length === 0) vmLinksWrap.classList.add('hidden');
    };
    const commitVmLink = () => {
      let u = (vmUrlInp?.value || '').trim();
      if (!u) return;
      if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) u = `https://${u}`;
      const lbl = (vmLblInp?.value || '').trim() || deriveLinkLabel(u);
      writeVmLinks([...readVmLinks(), { url: u, label: lbl }]);
      if (vmUrlInp) vmUrlInp.value = '';
      if (vmLblInp) vmLblInp.value = '';
      vmLinkAdder?.classList.add('hidden');
    };

    container.querySelector('#vm-toggle-link-adder')?.addEventListener('click', () => {
      if (vmLinkAdder?.classList.contains('hidden')) openVmAdder();
      else closeVmAdder();
    });
    container.querySelector('#vm-link-commit')?.addEventListener('click', commitVmLink);
    container.querySelector('#vm-link-cancel')?.addEventListener('click', closeVmAdder);
    [vmUrlInp, vmLblInp].forEach((inp) => {
      inp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commitVmLink();
        }
        if (ev.key === 'Escape') {
          ev.preventDefault();
          closeVmAdder();
        }
      });
    });
    vmLinksChips?.addEventListener('click', (ev) => {
      const rem = ev.target.closest('.les-link-remove');
      if (rem) {
        const idx = Number(rem.dataset.lidx);
        writeVmLinks(readVmLinks().filter((_, i) => i !== idx));
        return;
      }
      if (ev.target.closest('.les-link-add-more')) openVmAdder();
    });
  }

  const hiddenColor = container.querySelector('#vm-color-val');
  const syncSwatchUi = (hex) => {
    if (!hiddenColor) return;
    hiddenColor.value = hex;
    container.querySelectorAll('.color-swatch-btn').forEach((btn) => {
      const match = btn.dataset.hex.toLowerCase() === hex.toLowerCase();
      btn.classList.toggle('is-active', match);
      btn.textContent = match ? '✓' : '';
    });
  };
  container.querySelectorAll('.color-swatch-btn').forEach((btn) => {
    btn.addEventListener('click', () => syncSwatchUi(btn.dataset.hex));
  });

  container.querySelectorAll('.btn-jump-offering').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = GROUP_TO_VIEW[btn.dataset.group] || 'faelles';
      clearEditingState();
      window.dispatchEvent(
        new CustomEvent('vih:navigate', { detail: { view: targetView, sub: btn.dataset.oid } })
      );
    });
  });

  container.querySelector('#vm-close')?.addEventListener('click', cancelOrCloseBlockModal);
  container.querySelector('#btn-inh-edit-common')?.addEventListener('click', (ev) => {
    const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
    clearEditingState();
    if (typeof onEditInCommonSchedule === 'function') onEditInCommonSchedule(cbid);
  });
  container.querySelector('#btn-inh-customize-track')?.addEventListener('click', (ev) => {
    const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
    clearEditingState();
    if (typeof onCustomizeCommonBlockOnTrack === 'function') onCustomizeCommonBlockOnTrack(cbid);
  });
  container.querySelector('#btn-inh-exclude-track')?.addEventListener('click', (ev) => {
    const cbid = /** @type {HTMLElement} */ (ev.currentTarget).dataset.cbid || '';
    clearEditingState();
    if (typeof onExcludeCommonBlockOnTrack === 'function') onExcludeCommonBlockOnTrack(cbid);
  });
  container.querySelector('#vsched-modal')?.addEventListener('click', (ev) => {
    if (ev.target.id === 'vsched-modal') {
      cancelOrCloseBlockModal();
    }
  });
  container.querySelector('#vm-delete')?.addEventListener('click', () => {
    if (isUnsavedDraft()) {
      cancelOrCloseBlockModal();
      return;
    }
    const prevBackup = stripInheritedBlocksForTrackSave(getItems()).map((x) => ({ ...x }));
    const removedBlk = getItems().find((x) => x.id === getEditingId());
    const next = getItems().filter((x) => x.id !== getEditingId());
    clearEditingState();
    if (removedBlk && typeof onRecordScheduleTrash === 'function') {
      onRecordScheduleTrash(prevBackup, `Fjernet skemabrik: ${removedBlk.title}`);
    }
    commit(next);
    if (removedBlk) {
      showUndoToast(`🗑 Fjernede "${removedBlk.title}" fra skemaet`, () => commit(prevBackup));
    }
  });
  container.querySelector('#vm-dup')?.addEventListener('click', () => {
    const orig = getItems().find((x) => x.id === getEditingId());
    if (!orig) return;
    const copy = { ...orig, id: createUniqueScheduleBlockId('blk') };
    setEditingId(copy.id);
    commit([...getItems(), copy]);
  });

  const readCurrentModalBlockSnapshot = () => {
    const rawOrig = getItems().find((x) => x.id === getEditingId()) || currentBlock;
    const formEl = /** @type {HTMLFormElement | null} */ (container.querySelector('#vm-form'));
    if (!formEl || !rawOrig) return rawOrig;
    const fd = new FormData(formEl);
    const color = fdStr(fd, 'color') || rawOrig.color || '#2563eb';
    const r = parseInt(color.slice(1, 3), 16) || 0;
    const g = parseInt(color.slice(3, 5), 16) || 0;
    const b = parseInt(color.slice(5, 7), 16) || 0;
    const textColor = r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#0f172a' : '#ffffff';

    const rawIso = fd.has('isoDate') ? fdStr(fd, 'isoDate').trim() : '';
    let resolvedDay = fd.has('day') ? fdStr(fd, 'day') : rawOrig.day;
    if (rawIso && isCompleteIsoDate(rawIso)) {
      const localMatch = datesMap ? Object.entries(datesMap).find(([, iso]) => iso === rawIso) : null;
      if (localMatch) resolvedDay = localMatch[0];
      else if (days.some((d) => d.key === rawIso)) resolvedDay = rawIso;
    }

    const newStart = fdStr(fd, 'start') || rawOrig.start;
    const newEnd = fdStr(fd, 'end') || rawOrig.end;
    const validTimes = timeToMinutes(newEnd) > timeToMinutes(newStart);
    const hasStaffToggle = Boolean(container.querySelector('#vm-staffonly-chk'));
    const staffOnlyVal = hasStaffToggle ? fd.get('staffOnly') === 'on' : Boolean(rawOrig.staffOnly);
    const hasConfirmedChk = Boolean(container.querySelector('#vm-confirmed-chk'));
    const tentativeVal = hasConfirmedChk ? fd.get('confirmed') !== 'on' : Boolean(rawOrig.tentative);
    const chosenType = fdStr(fd, 'type') || rawOrig.type || 'undervisning';
    const contentField = fd.has('content') ? fdStr(fd, 'content') : null;
    const teacherNoteVal = fd.has('teacherNote')
      ? fdStr(fd, 'teacherNote').trim()
      : rawOrig.teacherNote || '';
    const hasBlockTeacherPicker = Boolean(container.querySelector('#vm-teachers-section'));
    const pickedBlockTeachers = hasBlockTeacherPicker
      ? chosenType === 'pause'
        ? []
        : fd
            .getAll('blockTeachers')
            .map((v) => String(v).trim())
            .filter(Boolean)
      : null;

    let blockLinks = rawOrig.links || [];
    const linksEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-links-json'));
    if (linksEl) {
      try {
        blockLinks = normalizeLinksArray(JSON.parse(linksEl.value || '[]'));
      } catch {}
    }
    const songsEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-form .les-songs'));
    const songsFromPicker = songsEl ? songsEl.value : undefined;

    return {
      ...rawOrig,
      title: fdStr(fd, 'title').trim() || rawOrig.title,
      day: resolvedDay,
      start: validTimes ? newStart : rawOrig.start,
      end: validTimes ? newEnd : rawOrig.end,
      type: chosenType,
      ubakPct: chosenType === 'undervisning' && !staffOnlyVal ? Number(fd.get('ubakPct') || 0) : 0,
      staffOnly: staffOnlyVal,
      tentative: tentativeVal,
      teacherNote: teacherNoteVal,
      color,
      textColor,
      note: fd.has('note') ? fdStr(fd, 'note').trim() : rawOrig.note || '',
      ...(pickedBlockTeachers !== null ? { teachers: pickedBlockTeachers } : {}),
      ...(contentField !== null ? { content: contentField.trim() } : {}),
      links: blockLinks,
      songs: currentLink ? '' : songsFromPicker !== undefined ? songsFromPicker : rawOrig.songs || ''
    };
  };

  container.querySelector('#vm-copy-clip')?.addEventListener('click', () => {
    const snap = readCurrentModalBlockSnapshot();
    if (!snap) return;
    const entry = setScheduleBlockClipboard(snap, {
      datesMap,
      days,
      sourceTitle: scheduleTitle
    });
    if (entry) {
      if (isUnsavedDraft()) {
        cancelOrCloseBlockModal();
      } else {
        clearEditingState();
        if (typeof onBlockCopiedToClipboard === 'function') onBlockCopiedToClipboard();
      }
      showToast(`📋 Kopierede "${entry.block.title}" — klik "📥 Indsæt" på det skema, hvor den skal ind`);
    }
  });

  const transferTrig = container.querySelector('#vm-transfer-trigger');
  const transferDrop = container.querySelector('#vm-transfer-dropdown');
  transferTrig?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    transferDrop?.classList.toggle('hidden');
  });

  container.querySelectorAll('.btn-vm-transfer-track').forEach((btn) => {
    btn.addEventListener('click', async () => {
      transferDrop?.classList.add('hidden');
      if (typeof onTransferBlockToTrack !== 'function') return;
      const targetTrackId = /** @type {HTMLElement} */ (btn).dataset.targetTrack || '';
      const transferMode = /** @type {HTMLElement} */ (btn).dataset.transferMode === 'copy' ? 'copy' : 'move';
      if (!targetTrackId) return;
      const snap = readCurrentModalBlockSnapshot();
      if (!snap) return;
      const wasDraft = isUnsavedDraft();
      const remainingOwn = stripInheritedBlocksForTrackSave(
        getItems().filter((x) => x.id !== getEditingId())
      );
      clearEditingState();
      await onTransferBlockToTrack({
        block: snap,
        targetTrackId,
        transferMode,
        remainingSourceBlocks: remainingOwn,
        wasUnsavedDraft: wasDraft
      });
    });
  });

  container.querySelector('#vm-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
    const color = fdStr(fd, 'color') || '#2563eb';
    const r = parseInt(color.slice(1, 3), 16) || 0;
    const g = parseInt(color.slice(3, 5), 16) || 0;
    const b = parseInt(color.slice(5, 7), 16) || 0;
    const textColor = r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#0f172a' : '#ffffff';

    const rawOrig = getItems().find((x) => x.id === getEditingId()) || currentBlock;
    const rawIso = fd.has('isoDate') ? fdStr(fd, 'isoDate').trim() : '';
    let newDay = fd.has('day') ? fdStr(fd, 'day') : rawOrig.day;
    let movedOutsideCurrentRange = false;

    if (rawIso) {
      if (!isCompleteIsoDate(rawIso)) {
        showToast('⚠️ Angiv en gyldig dato.');
        return;
      }
      const localMatch = datesMap ? Object.entries(datesMap).find(([, iso]) => iso === rawIso) : null;
      if (localMatch) {
        newDay = localMatch[0];
      } else if (days.some((d) => d.key === rawIso)) {
        newDay = rawIso;
      } else {
        movedOutsideCurrentRange = true;
      }
    }

    const newStart = fdStr(fd, 'start');
    const newEnd = fdStr(fd, 'end');
    if (timeToMinutes(newEnd) <= timeToMinutes(newStart)) {
      showToast('⚠️ Sluttidspunktet skal ligge efter starttidspunktet.');
      return;
    }
    const songsEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-form .les-songs'));
    const songsFromPicker = songsEl ? songsEl.value : undefined;

    let blockLinks = rawOrig.links || [];
    const linksEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-links-json'));
    if (linksEl) {
      const pendingUrlEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-link-url'));
      const pendingLblEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#vm-link-lbl'));
      const pendingUrl = (pendingUrlEl?.value || '').trim();
      const pendingLbl = (pendingLblEl?.value || '').trim();
      try {
        blockLinks = normalizeLinksArray(JSON.parse(linksEl.value || '[]'));
      } catch {
        blockLinks = [];
      }
      if (pendingUrl) {
        const fullU =
          /^https?:\/\//i.test(pendingUrl) || /^mailto:/i.test(pendingUrl)
            ? pendingUrl
            : `https://${pendingUrl}`;
        blockLinks = normalizeLinksArray([
          ...blockLinks,
          { url: fullU, label: pendingLbl || deriveLinkLabel(fullU) }
        ]);
      }
    }

    const contentField = fd.has('content') ? fdStr(fd, 'content') : null;
    const hasCancelsToggle = Boolean(container.querySelector('#vm-form input[name="cancelsNormal"]'));
    const cancelsNormal = fd.get('cancelsNormal') === 'on';
    const hasStaffToggle = Boolean(container.querySelector('#vm-staffonly-chk'));
    const staffOnlyVal = hasStaffToggle ? fd.get('staffOnly') === 'on' : Boolean(rawOrig.staffOnly);
    const hasConfirmedChk = Boolean(container.querySelector('#vm-confirmed-chk'));
    const tentativeVal = hasConfirmedChk ? fd.get('confirmed') !== 'on' : Boolean(rawOrig.tentative);
    const teacherNoteVal = fd.has('teacherNote')
      ? fdStr(fd, 'teacherNote').trim()
      : rawOrig.teacherNote || '';
    const chosenType = fdStr(fd, 'type') || 'undervisning';
    const hasBlockTeacherPicker = Boolean(container.querySelector('#vm-teachers-section'));
    const pickedBlockTeachers = hasBlockTeacherPicker
      ? chosenType === 'pause'
        ? []
        : fd
            .getAll('blockTeachers')
            .map((v) => String(v).trim())
            .filter(Boolean)
      : null;
    const updatedBlock = {
      ...rawOrig,
      title: fdStr(fd, 'title').trim() || rawOrig.title,
      day: newDay,
      start: newStart,
      end: newEnd,
      type: chosenType,
      ubakPct: chosenType === 'undervisning' && !staffOnlyVal ? Number(fd.get('ubakPct') || 0) : 0,
      staffOnly: staffOnlyVal,
      tentative: tentativeVal,
      teacherNote: teacherNoteVal,
      color,
      textColor,
      note: fdStr(fd, 'note').trim(),
      ...(pickedBlockTeachers !== null ? { teachers: pickedBlockTeachers } : {}),
      ...(hasCancelsToggle
        ? {
            isDisruption: staffOnlyVal ? false : cancelsNormal,
            parallelWithNormal: staffOnlyVal ? true : !cancelsNormal
          }
        : {}),
      ...(contentField !== null ? { content: contentField.trim() } : {}),
      links: blockLinks,
      songs: currentLink ? '' : songsFromPicker !== undefined ? songsFromPicker : rawOrig.songs || ''
    };

    if (movedOutsideCurrentRange) {
      if (typeof onMoveBlockToIsoDate !== 'function') {
        showToast(`⚠️ Datoen ${formatDanishDate(rawIso)} ligger uden for dette skemas periode.`);
        return;
      }
      const moveRes = await onMoveBlockToIsoDate(updatedBlock, rawIso);
      if (!moveRes || !moveRes.ok) {
        showToast(`⚠️ Datoen ${formatDanishDate(rawIso)} ligger uden for semestrets kursusuger.`);
        return;
      }
      if (currentLink?.kind === 'single' && typeof onSaveLinkedLesson === 'function') {
        await onSaveLinkedLesson(currentLink.offering.id, {
          lessonId: currentLink.lesson?.id || null,
          isoDate: rawIso,
          timeStr: `${newStart}-${newEnd}`,
          title: fdStr(fd, 'linkedTitle').trim(),
          content: fdStr(fd, 'linkedContent').trim(),
          status: fdStr(fd, 'linkedStatus') || 'ide',
          ...(songsFromPicker !== undefined ? { songs: songsFromPicker } : {})
        });
      }
      const remainingList = getItems().filter((x) => x.id !== getEditingId());
      clearEditingState();
      commit(remainingList);
      showToast(
        `✓ Flyttede "${updatedBlock.title}" til ${formatDanishDate(rawIso)}${moveRes.targetLabel ? ` (${moveRes.targetLabel})` : ''}`
      );
      return;
    }

    const targetEditId = getEditingId();
    const updatedList = getItems().map((x) => (x.id === targetEditId ? updatedBlock : x));
    clearEditingState();

    if (currentLink?.kind === 'single' && typeof onSaveLinkedLesson === 'function') {
      const targetIsoDate = rawIso || (datesMap && datesMap[newDay] ? datesMap[newDay] : currentLink.isoDate);
      await onSaveLinkedLesson(currentLink.offering.id, {
        lessonId: currentLink.lesson?.id || null,
        isoDate: targetIsoDate,
        timeStr: `${newStart}-${newEnd}`,
        title: fdStr(fd, 'linkedTitle').trim(),
        content: fdStr(fd, 'linkedContent').trim(),
        status: fdStr(fd, 'linkedStatus') || 'ide',
        ...(songsFromPicker !== undefined ? { songs: songsFromPicker } : {})
      });
    } else if (currentLink?.kind === 'parallel' && typeof onSaveLinkedLesson === 'function') {
      const targetIsoDate = rawIso || (datesMap && datesMap[newDay] ? datesMap[newDay] : currentLink.isoDate);
      const inputs = [...container.querySelectorAll('.parallel-topic-inp')];
      for (const el of inputs) {
        const inp = /** @type {HTMLInputElement} */ (el);
        const newVal = inp.value.trim();
        const origVal = (inp.dataset.orig || '').trim();
        if (newVal !== origVal) {
          await onSaveLinkedLesson(
            inp.dataset.oid,
            {
              lessonId: inp.dataset.lid || null,
              isoDate: targetIsoDate,
              timeStr: `${newStart}-${newEnd}`,
              title: newVal
            },
            true
          );
        }
      }
    } else if (typeof onBlockMoved === 'function') {
      onBlockMoved(rawOrig, updatedBlock);
    }

    commit(updatedList);
  });
}
