import { filterEligiblePlanModules, renderModulePlanFilterPillsHtml } from './module-plan-filter.js';
/**
 * Arbejdsrum til ugens Fællesrammer under ☀️ Korte Højskolekurser (`src/ui/short-course-week-frames.js`).
 */

import {
  buildDateRangeColumns,
  formatDanishDate,
  normalizeScheduleForColumns
} from '../domain/calendar-engine.js';
import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
import {
  buildCombinedShortCourseTeachers,
  getNormalizedWeekSharedFrames,
  isSharedFrameActiveForCourse
} from '../domain/short-courses-engine.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { escapeHtml, showToast, showUndoToast } from './utils.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

function buildSharedFramePresetBlocks(customDays, preset) {
  /** @type {Array<any>} */
  const blocks = [];
  customDays.forEach((col, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === customDays.length - 1 && customDays.length >= 4;

    if (preset === 'meals' || preset === 'full') {
      if (isFirst) {
        blocks.push({
          id: `wf-d0-${idx}`,
          day: col.key,
          start: '18:00',
          end: '19:00',
          title: 'Aftensmad',
          type: 'pause',
          ubakPct: 0,
          color: '#e2e8f0',
          textColor: '#334155'
        });
      } else if (isLast) {
        blocks.push({
          id: `wf-b9-${idx}`,
          day: col.key,
          start: '07:45',
          end: '08:30',
          title: 'Morgenmad',
          type: 'pause',
          ubakPct: 0,
          color: '#e2e8f0',
          textColor: '#334155'
        });
      } else {
        blocks.push(
          {
            id: `wf-bf-${idx}`,
            day: col.key,
            start: '07:45',
            end: '08:30',
            title: 'Morgenmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-lu-${idx}`,
            day: col.key,
            start: '12:15',
            end: '13:15',
            title: 'Frokost',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          },
          {
            id: `wf-dn-${idx}`,
            day: col.key,
            start: '18:00',
            end: '19:00',
            title: 'Aftensmad',
            type: 'pause',
            ubakPct: 0,
            color: '#e2e8f0',
            textColor: '#334155'
          }
        );
      }
    }

    if (preset === 'lectures' || preset === 'full') {
      if (isFirst) {
        blocks.push({
          id: `wf-v0-${idx}`,
          day: col.key,
          start: '19:15',
          end: '21:15',
          title: 'Fælles velkomst, højskolesang & rundvisning',
          type: 'undervisning',
          ubakPct: 100,
          color: '#7c3aed',
          textColor: '#ffffff',
          content:
            'Fælles opstart på højskoleugen med sang fra Højskolesangbogen, introduktion og præsentation på tværs af ugens hold.'
        });
      } else if (isLast) {
        blocks.push({
          id: `wf-m9-${idx}`,
          day: col.key,
          start: '08:30',
          end: '10:15',
          title: 'Afsluttende morgensamling & farvelsang',
          type: 'undervisning',
          ubakPct: 100,
          color: '#c084fc',
          textColor: '#ffffff',
          content: 'Fælles afrunding og højskolesang på tværs af ugens kurser før afrejse.'
        });
      } else {
        blocks.push(
          {
            id: `wf-ms-${idx}`,
            day: col.key,
            start: '08:30',
            end: '09:15',
            title: 'Morgensamling & Fællessang',
            type: 'undervisning',
            ubakPct: 100,
            color: '#c084fc',
            textColor: '#ffffff',
            content: 'Fælles morgensamling med livsoplysende oplæg og sang fra Højskolesangbogen.'
          },
          {
            id: `wf-ev-${idx}`,
            day: col.key,
            start: '19:30',
            end: '21:15',
            title: 'Fælles højskoleaften / Foredrag & sang',
            type: 'undervisning',
            ubakPct: 100,
            color: '#7c3aed',
            textColor: '#ffffff',
            content: 'Fælles folkeoplysende aftenforedrag, samtale eller sangaften for ugens kursister.'
          }
        );
      }
    }
  });
  return blocks;
}

/**
 * Renderer det fokuserede arbejdsrum for én uges Fællesrammer (med mulighed for flere rammer på samme uge).
 * @param {Record<string, any>} opts
 */
export function renderWeekSharedFrameWorkspace({
  container,
  store,
  yearDoc,
  weekEntry,
  activeFrameId,
  backLabel = '← Tilbage til Korte kurser',
  onBack,
  onSelectFrame,
  onCreateNewFrame
}) {
  const frames = getNormalizedWeekSharedFrames(yearDoc, weekEntry.weekKey);
  const activeFrame = frames.find((f) => f.id === activeFrameId) || frames[0] || null;

  if (!activeFrame) {
    container.innerHTML = `
      <div class="course-page">
        <div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-wfr-back">${escapeHtml(backLabel)}</button>
        </div>
        <div class="card empty-box" style="padding:1.5rem;">
          <p style="margin:0 0 .75rem;">Der er endnu ikke oprettet nogen fællesramme på <strong>Uge ${weekEntry.weekNum}</strong>.</p>
          <button type="button" class="btn btn-primary btn-sm" id="btn-wfr-create-first">+ Opret første fællesramme på Uge ${weekEntry.weekNum}</button>
        </div>
      </div>
    `;
    container.querySelector('#btn-wfr-back')?.addEventListener('click', () => onBack());
    container.querySelector('#btn-wfr-create-first')?.addEventListener('click', () => onCreateNewFrame());
    return;
  }

  const customDays = buildDateRangeColumns(weekEntry.minStart, weekEntry.maxEnd) || [];
  const normSched = customDays.length
    ? normalizeScheduleForColumns(
        (activeFrame.schedule || []).map((b) => ({ ...b })),
        customDays
      )
    : (activeFrame.schedule || []).map((b) => ({ ...b }));
  const nonMealMods = filterEligiblePlanModules(normSched);
  const combinedTeachers = buildCombinedShortCourseTeachers(store.state.teachers, yearDoc);
  const tMap = new Map(combinedTeachers.map((t) => [t.id, t]));
  const activeTeachers = combinedTeachers.filter(
    (t) => t && !t.archived && !t.mergedInto && !String(t.role || '').startsWith('calendar_')
  );

  container.innerHTML = `
    <div class="course-page">
      <div class="page-head" style="align-items:flex-start;">
        <div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-wfr-back">${escapeHtml(backLabel)}</button>
          <div style="display:flex;align-items:center;gap:.5rem;margin-top:.55rem;flex-wrap:wrap;">
            <h1 style="margin:0;">${escapeHtml(activeFrame.icon || '🏡')} ${escapeHtml(activeFrame.name)} — Uge ${weekEntry.weekNum}</h1>
            <span class="badge badge-info">${escapeHtml(formatDanishDate(weekEntry.minStart))} – ${escapeHtml(formatDanishDate(weekEntry.maxEnd))}</span>
          </div>
          <p class="subtitle">
            Læg fælles foredrag, morgensamlinger eller måltider ind her — og klik til/fra herunder hvilke af ugens kurser der skal arve netop denne fællesramme.
          </p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-outline" id="btn-wfr-add-another">+ Ny fællesramme i Uge ${weekEntry.weekNum}</button>
          <button type="button" class="btn btn-sm btn-danger-outline" id="btn-wfr-delete">🗑 Slet fællesramme</button>
        </div>
      </div>

      <!-- SKIFT MELLEM UGENS FÆLLESRAMMER + OMDØB -->
      <div class="card" style="padding:.8rem 1rem;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.75rem;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;">
            <span class="small muted" style="font-weight:700;">Fællesrammer i Uge ${weekEntry.weekNum}:</span>
            ${frames
              .map(
                (fr) => `
              <button type="button" class="prop-tab btn-wfr-switch ${fr.id === activeFrame.id ? 'active is-live' : ''}" data-frid="${escapeHtml(fr.id)}">
                <span>${escapeHtml(fr.icon || '🏡')} ${escapeHtml(fr.name)}</span>
                <span class="prop-init">${(fr.schedule || []).length}</span>
              </button>
            `
              )
              .join('')}
          </div>

          <form id="form-wfr-rename" class="inline-form" style="margin:0;">
            <input type="text" id="inp-wfr-icon" value="${escapeHtml(activeFrame.icon || '🏡')}" aria-label="Ikon" style="width:46px;text-align:center;padding:.28rem .35rem;font-size:.85rem;" />
            <input type="text" id="inp-wfr-name" value="${escapeHtml(activeFrame.name)}" placeholder="Navn (fx Fælles foredrag)" aria-label="Navn på fællesramme" style="min-width:195px;padding:.28rem .55rem;font-size:.83rem;font-weight:700;" required />
            <button type="submit" class="btn btn-sm btn-outline">Gem navn</button>
          </form>
        </div>

        <div style="margin-top:.65rem;padding-top:.65rem;border-top:1px solid var(--border);display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;">
          <span class="small muted" style="font-weight:700;">Nedarves på kurser i Uge ${weekEntry.weekNum}:</span>
          ${
            weekEntry.courses.length === 0
              ? '<span class="small muted">Ingen kurser i denne uge endnu.</span>'
              : weekEntry.courses
                  .map((c) => {
                    const on = isSharedFrameActiveForCourse(c, activeFrame);
                    return `
                  <button type="button"
                          class="sc-frame-toggle-chip btn-wfr-toggle-course ${on ? 'is-on' : 'is-off'}"
                          data-scid="${escapeHtml(c.id)}"
                          title="${on ? 'Klik for at slå denne fællesramme fra på kurset' : 'Klik for at lade kurset arve denne fællesramme'}">
                    <span>${on ? '✓' : '○'} ${escapeHtml(c.icon || '☀️')} ${escapeHtml(c.title)}</span>
                  </button>
                `;
                  })
                  .join('')
          }
        </div>
      </div>

      <!-- VISUEL SKEMAEDITOR FOR DENNE FÆLLESRAMME -->
      <div class="card vsched-card-tight" id="wfr-vsched-host"></div>

      <!-- MODULBESKRIVELSER & UBAK FOR IKKE-MÅLTIDS-MODULER I FÆLLESRAMMEN -->
      <section class="card">
        <div class="section-head">
          <div>
            <h2 style="margin:0;">📋 Modulbeskrivelser i "${escapeHtml(activeFrame.name)}" (${nonMealMods.length} moduler)</h2>
            <p class="muted small" style="margin:.2rem 0 0;">
              Skriv beskrivelse, UBAK-% og underviser én gang her — så følger det automatisk med over i indholdsplanen, krydsskemaet, lærerskemaet og PDF'en på alle kurser, der har slået rammen til.
            </p>
          </div>
        </div>

        ${
          nonMealMods.length === 0
            ? '<div class="empty-box">Ingen undervisnings- eller samværsmoduler i denne fællesramme (kun måltider eller tom tavle).</div>'
            : `
          ${renderModulePlanFilterPillsHtml(nonMealMods, 'wfr-modplan')}
        <div class="sw-modplan-days">
            ${customDays
              .map((col) => {
                const dayMods = nonMealMods
                  .filter((b) => b.day === col.key)
                  .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
                if (dayMods.length === 0) return '';
                return `
                <div class="sw-mod-daygroup">
                  <div class="sw-mod-dayhead">${escapeHtml(col.label)} (${escapeHtml(formatDanishDate(col.isoDate))})</div>
                  <div class="lesson-cards-stack">
                    ${dayMods
                      .map((m) => {
                        const modTeachers = Array.isArray(m.teachers) ? m.teachers : [];
                        return `
                        <div class="lcard3 wfr-mod-card" data-bid="${escapeHtml(m.id)}" style="border-left:4px solid ${escapeHtml(m.color || '#7c3aed')};padding:.65rem .85rem;">
                          <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.45rem;">
                            <span class="daycard-dt-pill"><strong>${escapeHtml(m.start)}–${escapeHtml(m.end)}</strong></span>
                            <input type="text" class="wfr-mod-title" value="${escapeHtml(m.title)}" placeholder="Modultitel..." style="flex:1;min-width:190px;font-weight:700;font-size:.86rem;padding:.28rem .5rem;" />
                            <select class="wfr-mod-type" style="font-size:.78rem;padding:.25rem .45rem;width:auto;">
                              <option value="undervisning" ${m.type === 'undervisning' ? 'selected' : ''}>Undervisning (UV)</option>
                              <option value="samvaer" ${m.type === 'samvaer' ? 'selected' : ''}>Pæd. samvær</option>
                              <option value="frivillig" ${m.type === 'frivillig' ? 'selected' : ''}>Frivilligt</option>
                              <option value="praktisk" ${m.type === 'praktisk' ? 'selected' : ''}>Praktisk</option>
                            </select>
                            <label class="lcard3-ubak-inline wfr-mod-ubak-wrap ${m.type === 'undervisning' ? '' : 'hidden'}" style="margin:0;">
                              <span>UBAK</span>
                              <input type="number" class="wfr-mod-ubak" min="0" max="100" value="${m.type === 'undervisning' ? (m.ubakPct ?? 100) : 0}" style="width:54px;padding:.2rem .35rem;" />
                              <span>%</span>
                            </label>
                            <select class="wfr-mod-teacher" style="font-size:.78rem;padding:.25rem .45rem;max-width:185px;" title="Primær underviser på fællesmodulet">
                              <option value="">— Lærer (valgfri) —</option>
                              ${activeTeachers
                                .map((t) => {
                                  const sel =
                                    modTeachers.includes(t.id) || modTeachers.includes(t.initials)
                                      ? 'selected'
                                      : '';
                                  return `<option value="${escapeHtml(t.id)}" ${sel}>${escapeHtml(t.initials)} — ${escapeHtml(t.name)}${t.isSeasonExternal ? ' (Ekstern)' : ''}</option>`;
                                })
                                .join('')}
                            </select>
                            <span class="badge badge-neutral wfr-mod-badge">${
                              m.type === 'undervisning'
                                ? `UV · ${m.ubakPct ?? 100}%`
                                : escapeHtml(formatScheduleBlockTypeLabel(m.type))
                            }</span>
                          </div>
                          <textarea class="wfr-mod-content full-w" rows="${(m.content || '').trim() ? 2 : 1}" placeholder="Kort pædagogisk beskrivelse til indholdsplanen (nedarves af kurserne)...">${escapeHtml(m.content || '')}</textarea>
                        </div>
                      `;
                      })
                      .join('')}
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>
        `
        }
      </section>
    </div>
  `;

  container.querySelector('#btn-wfr-back')?.addEventListener('click', () => {
    flushAllPendingSaves();
    onBack();
  });

  container.querySelector('#btn-wfr-add-another')?.addEventListener('click', () => {
    flushAllPendingSaves();
    onCreateNewFrame();
  });

  container.querySelectorAll('.btn-wfr-switch').forEach((el) => {
    el.addEventListener('click', () => {
      flushAllPendingSaves();
      const btn = /** @type {HTMLElement} */ (el);
      if (btn.dataset.frid) onSelectFrame(btn.dataset.frid);
    });
  });

  container.querySelector('#form-wfr-rename')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const iconEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-wfr-icon'));
    const nameEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#inp-wfr-name'));
    const nextName = (nameEl?.value || '').trim();
    if (!nextName) return;
    await store.saveShortCourseWeekNamedFrame(yearDoc.id, weekEntry.weekKey, {
      frameId: activeFrame.id,
      name: nextName,
      icon: (iconEl?.value || '').trim() || '🏡',
      week: weekEntry.weekNum
    });
    showToast(`✓ Omdøbte fællesrammen til "${nextName}"`);
  });

  container.querySelector('#btn-wfr-delete')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const ok = confirm(
      `Vil du slette fællesrammen "${activeFrame.name}" fra Uge ${weekEntry.weekNum}?\n\n(Du kan fortryde med det samme eller gendanne fra Papirkurven).`
    );
    if (!ok) return;
    const res = await store.deleteShortCourseWeekNamedFrame(yearDoc.id, weekEntry.weekKey, activeFrame.id);
    const remaining = getNormalizedWeekSharedFrames(store.getShortCourseYear(yearDoc.id), weekEntry.weekKey);
    if (remaining.length > 0) {
      onSelectFrame(remaining[0].id);
    } else {
      onBack();
    }
    showUndoToast(
      `🗑 Slettede fællesrammen "${activeFrame.name}"`,
      res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
    );
  });

  container.querySelectorAll('.btn-wfr-toggle-course').forEach((el) => {
    el.addEventListener('click', async () => {
      flushAllPendingSaves();
      const btn = /** @type {HTMLElement} */ (el);
      const scId = btn.dataset.scid || '';
      if (!scId) return;
      await store.toggleShortCourseSharedFrame(scId, weekEntry.weekKey, activeFrame.id);
    });
  });

  const applyPreset = async (preset, labelTxt) => {
    const blocks = buildSharedFramePresetBlocks(customDays, preset);
    await store.saveShortCourseWeekNamedFrame(yearDoc.id, weekEntry.weekKey, {
      frameId: activeFrame.id,
      week: weekEntry.weekNum,
      schedule: blocks
    });
    showToast(`✓ Indsatte ${labelTxt} i "${activeFrame.name}"`);
  };

  mountVisualScheduleEditor(container.querySelector('#wfr-vsched-host'), {
    schedule: normSched,
    mode: 'special',
    dayCount: customDays.length || 7,
    customDays,
    title: `${activeFrame.name} — Uge ${weekEntry.weekNum}`,
    subtitle: `${formatDanishDate(weekEntry.minStart)} – ${formatDanishDate(weekEntry.maxEnd)}`,
    semesterTitle: yearDoc.label,
    contextBadge: `${activeFrame.icon || '🏡'} Fællesramme`,
    contextTone: 'common',
    allowClearSchedule: true,
    onRecordScheduleTrash: (prevBlocks, label) => {
      store.recordCustomSemesterTrash(
        'schedule_blocks',
        label,
        `${activeFrame.name} (Uge ${weekEntry.weekNum})`,
        {
          scopeKind: 'short_week_named_frame',
          yearId: yearDoc.id,
          weekKey: weekEntry.weekKey,
          frame: { ...activeFrame, schedule: prevBlocks },
          previousSchedule: prevBlocks
        }
      );
    },
    moreMenuItems: [
      {
        label: '🎤 Indsæt kun morgensamlinger & aftenforedrag (uden måltider)',
        onClick: () => applyPreset('lectures', 'morgensamlinger & aftenforedrag')
      },
      {
        label: '🍽️ Indsæt kun fælles måltider (morgenmad, frokost & aftensmad)',
        onClick: () => applyPreset('meals', 'fælles måltider')
      },
      {
        label: '🏡 Indsæt komplet ugeramme (både måltider, morgensamling & aftener)',
        onClick: () => applyPreset('full', 'komplet ugeramme')
      }
    ],
    emptyStarterActions: [
      {
        label: '🎤 Start med morgensamling & aftenforedrag',
        hint: 'Uden måltider — perfekt når kurserne kun deler foredrag/samlinger',
        primary: true,
        onClick: () => applyPreset('lectures', 'morgensamlinger & aftenforedrag')
      },
      {
        label: '🍽️ Start kun med fælles måltider',
        hint: 'Morgenmad, frokost og aftensmad som valgte kurser deler',
        onClick: () => applyPreset('meals', 'fælles måltider')
      },
      {
        label: '🏡 Indsæt komplet højskole-ugeramme',
        hint: 'Både fælles måltider, morgensamlinger og højskoleaftener',
        onClick: () => applyPreset('full', 'komplet ugeramme')
      }
    ],
    teachersList: combinedTeachers,
    onChange: (newSched) =>
      store.saveShortCourseWeekNamedFrame(yearDoc.id, weekEntry.weekKey, {
        frameId: activeFrame.id,
        week: weekEntry.weekNum,
        schedule: newSched
      })
  });

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let modTimer;
  let modDirty = false;
  /** @type {Set<string>} */
  const dirtyIds = new Set();

  const saveFrameModCards = (silent = true) => {
    if (dirtyIds.size === 0 || !document.body.contains(container)) return;
    clearTimeout(modTimer);
    modDirty = false;
    const touched = new Set(dirtyIds);
    dirtyIds.clear();

    const latestFrames = getNormalizedWeekSharedFrames(
      store.getShortCourseYear(yearDoc.id),
      weekEntry.weekKey
    );
    const curFrame = latestFrames.find((f) => f.id === activeFrame.id) || activeFrame;
    const curList = customDays.length
      ? normalizeScheduleForColumns(
          (curFrame.schedule || []).map((b) => ({ ...b })),
          customDays
        )
      : (curFrame.schedule || []).map((b) => ({ ...b }));

    const updMap = new Map();
    container.querySelectorAll('.wfr-mod-card').forEach((card) => {
      const bid = /** @type {HTMLElement} */ (card).dataset.bid || '';
      if (!touched.has(bid)) return;
      const titleEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.wfr-mod-title'));
      const typeEl = /** @type {HTMLSelectElement | null} */ (card.querySelector('.wfr-mod-type'));
      const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.wfr-mod-ubak'));
      const tchrEl = /** @type {HTMLSelectElement | null} */ (card.querySelector('.wfr-mod-teacher'));
      const contEl = /** @type {HTMLTextAreaElement | null} */ (card.querySelector('.wfr-mod-content'));
      const tVal = typeEl?.value || 'undervisning';
      const uVal = tVal === 'undervisning' ? Math.max(0, Math.min(100, Number(ubakEl?.value ?? 100))) : 0;
      const chosenT = (tchrEl?.value || '').trim();
      updMap.set(bid, {
        title: (titleEl?.value || '').trim(),
        type: tVal,
        ubakPct: uVal,
        teachers: chosenT && tMap.has(chosenT) ? [chosenT] : chosenT ? [chosenT] : [],
        content: contEl?.value || ''
      });
    });

    const nextSched = curList.map((b) => {
      const u = updMap.get(b.id);
      if (!u) return b;
      return {
        ...b,
        title: u.title || b.title,
        type: u.type,
        ubakPct: u.ubakPct,
        teachers: u.teachers,
        content: u.content
      };
    });

    store.saveShortCourseWeekNamedFrame(
      yearDoc.id,
      weekEntry.weekKey,
      {
        frameId: activeFrame.id,
        week: weekEntry.weekNum,
        schedule: nextSched
      },
      silent
    );
  };

  registerPendingFlush(() => {
    if (modDirty) saveFrameModCards(true);
  }, 'sc::weekframe_mods');

  container.querySelectorAll('.wfr-mod-card').forEach((card) => {
    const bid = /** @type {HTMLElement} */ (card).dataset.bid || '';
    const mark = () => {
      modDirty = true;
      if (bid) dirtyIds.add(bid);
    };
    const syncBadge = () => {
      const typeEl = /** @type {HTMLSelectElement | null} */ (card.querySelector('.wfr-mod-type'));
      const ubakWrap = card.querySelector('.wfr-mod-ubak-wrap');
      const ubakEl = /** @type {HTMLInputElement | null} */ (card.querySelector('.wfr-mod-ubak'));
      const badgeEl = card.querySelector('.wfr-mod-badge');
      const tVal = typeEl?.value || 'undervisning';
      ubakWrap?.classList.toggle('hidden', tVal !== 'undervisning');
      if (badgeEl) {
        badgeEl.textContent =
          tVal === 'undervisning'
            ? `UV · ${Number(ubakEl?.value ?? 100)}%`
            : formatScheduleBlockTypeLabel(tVal);
      }
    };

    card.querySelectorAll('.wfr-mod-type, .wfr-mod-teacher').forEach((sel) => {
      sel.addEventListener('change', () => {
        mark();
        syncBadge();
        saveFrameModCards(false);
      });
    });

    card.querySelectorAll('.wfr-mod-title, .wfr-mod-ubak, .wfr-mod-content').forEach((inp) => {
      inp.addEventListener('input', () => {
        mark();
        syncBadge();
        clearTimeout(modTimer);
        modTimer = setTimeout(() => saveFrameModCards(true), 480);
      });
      inp.addEventListener('change', () => {
        mark();
        syncBadge();
        const isStruct = inp.classList.contains('wfr-mod-title') || inp.classList.contains('wfr-mod-ubak');
        saveFrameModCards(!isStruct);
      });
    });
  });
}
