/**
 * Montering af ugeskema for normaluger og inline specialuger, skemaeksempler, spor-bar og dagstype-modal.
 */
import {
  buildDateRangeColumns,
  checklistItemMatchesWeek,
  computeVisualScheduleStats,
  extractNormalWeekStandaloneModules,
  formatDanishDate,
  getWeekDatesMap,
  normalizeWeekDayModeEntry
} from '../domain/calendar-engine.js';
import { createUniqueScheduleBlockId } from '../domain/schedule-block-id.js';
import {
  stripInheritedBlocksForTrackSave,
  summarizeSubTracksHoursAndUbak
} from '../domain/special-week-tracks.js';
import { ovFlowState } from './overview-state.js';
import {
  bindProposalsBar,
  createProposalFromImportedSchedule,
  getSelectedProposalId,
  promptAndCreateScheduleProposal,
  promptAndRenameLiveSchedule,
  renderProposalsBarHtml
} from './proposals-bar.js';
import { openSpecialWeekShareModal } from './share-modal.js';
import {
  bindSpecialWeekModulesPlanEvents,
  renderSpecialWeekModulesPlanHtml
} from './special-week-modules-plan.js';
import {
  bindSpecialWeekSubTracksEvents,
  buildPresentationSubTrackOptions,
  promptAndCreateSubTrack,
  renderSpecialWeekSubTracksBarHtml,
  resolveActiveSpecialWeekTrackContext,
  setSelectedSpecialWeekSubTrack
} from './special-week-tracks-bar.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { escapeHtml, renderShareButtonInnerHtml, showToast, showUndoToast } from './utils.js';
import { preserveViewportDuring } from './viewport-anchor.js';
import { mountVisualScheduleEditor } from './visual-schedule.js';

/**
 * @param {{
 *   body: any,
 *   store: any,
 *   sem: any,
 *   templates: any,
 *   weeks: any,
 *   activeWeek: any,
 *   prevWeek: any,
 *   activeWkDates: any,
 *   overlappingSwInWeek: any,
 *   matchingSpecials: any,
 *   specialDaysInWeek: any,
 *   weekChecklist: any,
 *   tpl: any,
 *   prevTpl: any,
 *   isScheduleSwitch: any,
 *   activePeriods: any,
 *   isSpecialWeek: any,
 *   activeSwIdForHero: any,
 *   activeHeroSw: any,
 *   displayedOvernightNights: any,
 *   overnightTitleAttr: any,
 *   rerenderWeekView: any,
 *   rerenderOverview: any
 * }} ctx
 */
export function mountOverviewWeekScheduleHost({
  body,
  store,
  sem,
  templates,
  weeks,
  activeWeek,
  matchingSpecials,
  weekChecklist,
  tpl,
  activePeriods,
  isSpecialWeek,
  rerenderWeekView
}) {
  const host = body.querySelector('#wk-visual-host');
  const belowHost = body.querySelector('#wk-extra-below-host');

  if (isSpecialWeek && matchingSpecials.length > 0) {
    const activeSwId =
      ovFlowState.selectedTrackByWeek[activeWeek.week] &&
      matchingSpecials.some((s) => s.id === ovFlowState.selectedTrackByWeek[activeWeek.week])
        ? ovFlowState.selectedTrackByWeek[activeWeek.week]
        : matchingSpecials[0].id;
    const chosenSw = matchingSpecials.find((s) => s.id === activeSwId) || matchingSpecials[0];

    const swProposals = chosenSw.proposals || [];
    const activePropId = getSelectedProposalId('special', chosenSw.id, swProposals);
    const activeProp = activePropId ? swProposals.find((p) => p.id === activePropId) : null;
    const chosenCustomDays = buildDateRangeColumns(chosenSw.startDate, chosenSw.endDate);
    const daysForTpl = chosenCustomDays
      ? chosenCustomDays.map((c) => c.key)
      : chosenSw.dayCount === 7
        ? ['man', 'tir', 'ons', 'tor', 'fre', 'lor', 'son']
        : ['man', 'tir', 'ons', 'tor', 'fre'];
    const dayColsForBar = chosenCustomDays || daysForTpl.map((k) => ({ key: k, label: k.toUpperCase() }));

    // Skemaeksempler (`activeProp`) gælder for Fællesskemaet og nedarves live på sporene!
    const baseCommonRaw = activeProp ? activeProp.schedule || [] : chosenSw.schedule || [];
    const trackCtx = resolveActiveSpecialWeekTrackContext(chosenSw, baseCommonRaw, chosenCustomDays);
    const shownSchedule = trackCtx.editorSchedule;

    const swChecklist = (sem.checklist || []).filter(
      (c) =>
        !c.archived &&
        !c.done &&
        !c.targetOfferingId &&
        checklistItemMatchesWeek(c, activeWeek.week) &&
        (!c.sourceId || c.sourceType !== 'special' || c.sourceId === chosenSw.id)
    );

    const rerenderOvWeek = () => preserveViewportDuring(body, () => rerenderWeekView());

    const insertInlineTemplate = async () => {
      const tplBlocks = [];
      daysForTpl.forEach((d, i) => {
        tplBlocks.push({
          id: `t1-${i}`,
          day: d,
          title: 'Morgenmad',
          start: '07:30',
          end: '08:15',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        tplBlocks.push({
          id: `t2-${i}`,
          day: d,
          title: 'Formiddagsmodul',
          start: '09:00',
          end: '12:00',
          color: '#2563eb',
          textColor: '#ffffff',
          type: 'undervisning',
          ubakPct: 55,
          note: ''
        });
        tplBlocks.push({
          id: `t3-${i}`,
          day: d,
          title: 'Frokost',
          start: '12:00',
          end: '12:45',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        tplBlocks.push({
          id: `t4-${i}`,
          day: d,
          title: 'Eftermiddagsmodul',
          start: '13:30',
          end: '16:00',
          color: '#22c55e',
          textColor: '#ffffff',
          type: 'undervisning',
          ubakPct: 55,
          note: ''
        });
        tplBlocks.push({
          id: `t5-${i}`,
          day: d,
          title: 'Aftensamling / Fællesskab',
          start: '19:30',
          end: '21:00',
          color: '#7c3aed',
          textColor: '#ffffff',
          type: 'samvaer',
          ubakPct: 0,
          note: ''
        });
      });
      if (activeProp && trackCtx.mode === 'common') {
        await store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: tplBlocks }
          },
          false
        );
      } else if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        await store.updateSpecialWeekSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          { schedule: tplBlocks },
          false
        );
      } else {
        await store.updateSpecialWeek(chosenSw.id, { schedule: tplBlocks });
      }
      showToast(`⚡ Indsatte ${daysForTpl.length}-dags skabelon`);
    };

    const insertInlineMealsOnly = async () => {
      const mealBlocks = [];
      daysForTpl.forEach((d, i) => {
        mealBlocks.push({
          id: `m1-${i}`,
          day: d,
          title: 'Morgenmad',
          start: '07:30',
          end: '08:15',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        mealBlocks.push({
          id: `m2-${i}`,
          day: d,
          title: 'Frokost',
          start: '12:00',
          end: '12:45',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
        mealBlocks.push({
          id: `m3-${i}`,
          day: d,
          title: 'Aftensmad',
          start: '17:45',
          end: '18:30',
          color: '#e2e8f0',
          textColor: '#334155',
          type: 'pause',
          ubakPct: 0,
          note: ''
        });
      });
      if (activeProp && trackCtx.mode === 'common') {
        await store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: mealBlocks }
          },
          false
        );
      } else {
        await store.updateSpecialWeek(chosenSw.id, { schedule: mealBlocks });
      }
      showToast('☕ Indsatte dagens måltider');
    };

    const copyNormalWeekIntoInlineSw = async () => {
      if (
        shownSchedule.length > 0 &&
        !confirm(
          'Vil du kopiere alle moduler fra normalugens fagskema (Idræt, Kompetence, Fællesfag osv.) ind her?\n\n(Du kan altid tømme skemaet igen under ⋯ i hjørnet).'
        )
      ) {
        return;
      }
      if (activeProp) {
        await store.loadBaseScheduleIntoProposal({
          targetKind: 'special',
          targetId: chosenSw.id,
          proposalId: activeProp.id
        });
      } else {
        await store.applyBaseScheduleToSpecialWeek(chosenSw.id);
      }
      showToast('🗓️ Kopierede normalugens fagskema ind');
    };

    const promptAddParallelSw = async () => {
      const name = prompt(
        `Navn på nyt parallelt forløb i Uge ${activeWeek.week} (fx "Hjemme på VIH" eller "Kulturrejse"):`
      );
      if (!name || !name.trim()) return;
      const isHome = name.toLowerCase().includes('hjemme');
      const created = await store.addSpecialWeek({
        week: activeWeek.week,
        category: isHome ? 'hjemmespor' : 'rejseuge',
        icon: isHome ? '🏡' : '✈️',
        title: `Uge ${activeWeek.week} — ${name.trim()}`,
        subtitle: '',
        dayCount: isHome ? 5 : 7,
        leaders: store.currentUser ? [store.currentUser.id] : [],
        overnightNights: 0,
        purpose: ''
      });
      ovFlowState.selectedTrackByWeek[activeWeek.week] = created.id;
      showToast(`Tilføjede "${created.title}"`);
    };

    const isOnStaffOnlyTrack = Boolean(trackCtx.mode === 'track' && trackCtx.activeSubTrack?.staffOnly);
    const isShareActive = Boolean(chosenSw.studentShare?.enabled || chosenSw.staffShare?.enabled);

    host.innerHTML = `
      <div class="wk-embedded-vsched">
        ${
          matchingSpecials.length > 1
            ? `
          <div class="parallel-tracks-bar compact">
            <div class="ptb-tabs">
              ${matchingSpecials
                .map((sw) => {
                  const swCols = buildDateRangeColumns(sw.startDate, sw.endDate);
                  const trkSum = summarizeSubTracksHoursAndUbak(sw.schedule || [], sw.subTracks, (sched) =>
                    computeVisualScheduleStats(sched, undefined, null, swCols)
                  );
                  const hasSched = trkSum.avgHours > 0 || (sw.schedule || []).length > 0;
                  const cleanName = sw.title
                    .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
                    .replace(/\s*\((Rejseuge|Hjemmespor|Temauge)\)\s*$/i, '');
                  return `
                  <button type="button"
                          class="ptb-tab ${sw.id === chosenSw.id ? 'active' : ''}"
                          data-swid="${escapeHtml(sw.id)}"
                          title="${escapeHtml(cleanName)} (${hasSched ? `${trkSum.avgHours} UV-timer` : 'Tomt skema'})">
                    <span>${escapeHtml(sw.icon || '✈️')} ${escapeHtml(cleanName)}</span>
                  </button>
                `;
                })
                .join('')}
              <button type="button" class="prop-add-pill" id="btn-add-parallel-track" title="Tilføj parallelt forløb i Uge ${activeWeek.week} (fx Hjemmespor)">+ Forløb</button>
            </div>
            <div class="head-actions">
              <button type="button" class="btn btn-sm ${isShareActive ? 'btn-primary' : 'btn-outline'}" id="btn-inline-sw-share" title="Del skemaet med elever eller lærere via link og QR-kode">
                ${renderShareButtonInnerHtml(isShareActive, 'Del')}
              </button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-goto-special-tab">Forløbsside →</button>
            </div>
          </div>
        `
            : ''
        }

        ${renderSpecialWeekSubTracksBarHtml(chosenSw, trackCtx, store.state.teachers, dayColsForBar, activeProp ? activeProp.name : '')}

        ${
          trackCtx.mode === 'common'
            ? renderProposalsBarHtml({
                targetKind: 'special',
                targetId: chosenSw.id,
                proposals: swProposals,
                activeProposalId: activePropId,
                liveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Hovedskema',
                liveScheduleName: chosenSw.liveScheduleName || '',
                scopePrefix: trackCtx.hasTracks ? '🌐 Fællesskema:' : '📋 Skema:',
                hideWhenEmpty: true
              })
            : ''
        }

        <div id="sw-single-host"></div>
      </div>
    `;
    if (belowHost) {
      belowHost.innerHTML = isOnStaffOnlyTrack
        ? ''
        : renderSpecialWeekModulesPlanHtml({
            sem,
            sw: chosenSw,
            trackCtx,
            activeProp,
            customDays: chosenCustomDays,
            shownSchedule,
            teachersList: store.state.teachers
          });
    }

    const bindSwPropsAndTracks = () => {
      bindProposalsBar(host, store, {
        targetKind: 'special',
        targetId: chosenSw.id,
        proposals: swProposals,
        liveScheduleName: chosenSw.liveScheduleName || '',
        defaultLiveLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Gældende skema',
        onRerender: rerenderOvWeek
      });
      bindSpecialWeekSubTracksEvents(host, store, chosenSw, trackCtx, {
        onRerender: rerenderOvWeek
      });
    };
    bindSwPropsAndTracks();

    host.querySelectorAll('.ptb-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        ovFlowState.selectedTrackByWeek[activeWeek.week] = /** @type {HTMLElement} */ (btn).dataset.swid;
        rerenderOvWeek();
      });
    });

    host.querySelector('#btn-add-parallel-track')?.addEventListener('click', promptAddParallelSw);

    host.querySelector('#btn-inline-sw-share')?.addEventListener('click', () => {
      openSpecialWeekShareModal(store, chosenSw.id);
    });

    host.querySelector('#btn-goto-special-tab')?.addEventListener('click', () => {
      selectSpecialWeekInView(chosenSw.id);
      window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
    });

    const swContextBadge =
      trackCtx.mode === 'track' && trackCtx.activeSubTrack
        ? `${trackCtx.activeSubTrack.icon} Spor: ${trackCtx.activeSubTrack.name}`
        : trackCtx.mode === 'all'
          ? '👁️ Alle spor samlet'
          : activeProp
            ? `💡 Forslag: ${activeProp.name}`
            : trackCtx.hasTracks
              ? '🌐 Fællesskema'
              : '✓ Gældende skema';

    const swContextTone =
      trackCtx.mode === 'track'
        ? 'track'
        : activeProp
          ? 'draft'
          : trackCtx.hasTracks && trackCtx.mode === 'common'
            ? 'common'
            : 'live';

    const swMoreItems = [
      ...(trackCtx.mode === 'common'
        ? [
            {
              label: '💡 + Nyt skemaforslag...',
              sub: trackCtx.hasTracks
                ? 'Lav et alternativt forslag til 🌐 Fællesskemaet'
                : 'Afprøv et forslag uden at røre det gældende skema',
              onClick: () =>
                promptAndCreateScheduleProposal(store, {
                  targetKind: 'special',
                  targetId: chosenSw.id,
                  proposals: swProposals,
                  basis: 'current',
                  onRerender: rerenderOvWeek
                })
            }
          ]
        : []),
      {
        label: '🔀 + Tilføj spor (nedarver fra Fællesskema)...',
        sub: 'Fx Boldspil og Cykling med fælles morgen-/aftensamling',
        onClick: () => promptAndCreateSubTrack(store, chosenSw, trackCtx, rerenderOvWeek)
      },
      {
        label: '🔒 + Tilføj internt booking- / lærerspor...',
        sub: 'Kun for lærere (fx banetider på La Santa) — kan lægges som baggrundslag',
        onClick: () =>
          promptAndCreateSubTrack(store, chosenSw, trackCtx, rerenderOvWeek, 'special', {
            defaultStaffOnly: true
          })
      },
      ...(matchingSpecials.length <= 1
        ? [
            {
              label: '✈️ + Tilføj parallelt forløb i samme uge...',
              sub: `Fx Hjemmespor eller anden rejse i Uge ${activeWeek.week}`,
              onClick: promptAddParallelSw
            }
          ]
        : []),
      ...(trackCtx.mode === 'common'
        ? [
            {
              dividerBefore: true,
              label: `⚡ Indsæt ${daysForTpl.length}-dags temaskabelon`,
              sub: 'Måltider + formiddags-, eftermiddags- og aftenmodul',
              onClick: insertInlineTemplate
            },
            {
              label: '☕ Indsæt kun måltider',
              sub: 'Morgenmad, frokost og aftensmad',
              onClick: insertInlineMealsOnly
            },
            {
              label: '🗓️ Kopiér normalugens fagskema ind',
              sub: 'Indsætter almindelige fagblokke (Idræt, Kompetence m.fl.)',
              onClick: copyNormalWeekIntoInlineSw
            }
          ]
        : []),
      {
        dividerBefore: true,
        label: `🗑 Slet forløbet "${chosenSw.title}"`,
        danger: true,
        onClick: async () => {
          if (!confirm(`Vil du slette "${chosenSw.title}"?`)) return;
          delete ovFlowState.selectedTrackByWeek[activeWeek.week];
          const trash = await store.deleteSpecialWeek(chosenSw.id);
          showUndoToast(
            `🗑 "${chosenSw.title}" flyttet til papirkurven`,
            trash ? () => store.restoreTrashItem(trash.id) : null
          );
        }
      }
    ];

    const swEmptyStarters =
      trackCtx.mode === 'common'
        ? [
            {
              label: `⚡ Indsæt ${daysForTpl.length}-dags temaskabelon`,
              primary: true,
              onClick: insertInlineTemplate
            },
            { label: '☕ Start kun med måltider', onClick: insertInlineMealsOnly },
            {
              label: '🔀 Opdel i Fællesskema + Spor',
              onClick: () => promptAndCreateSubTrack(store, chosenSw, trackCtx, rerenderOvWeek)
            }
          ]
        : [];

    const buildSwTrackTransferTargets = () => {
      if (!trackCtx.hasTracks || trackCtx.mode === 'all') return [];
      const fmtTrk = (tr) => ({
        id: tr.id,
        name: tr.name,
        label: `${tr.staffOnly && !String(tr.icon || '').includes('🔒') ? '🔒 ' : ''}${tr.icon} ${tr.name}`,
        isStaffOnly: Boolean(tr.staffOnly)
      });
      if (trackCtx.mode === 'common') {
        return trackCtx.subTracks.map(fmtTrk);
      }
      if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        return [
          {
            id: '__common__',
            name: 'Fællesskema',
            label: activeProp ? `🌐 Fællesskema (${activeProp.name})` : '🌐 Fællesskema',
            isStaffOnly: false
          },
          ...trackCtx.subTracks.filter((tr) => tr.id !== trackCtx.activeSubTrack.id).map(fmtTrk)
        ];
      }
      return [];
    };

    const saveInlineSwScheduleTarget = (newSched, silent = false) => {
      if (activeProp && trackCtx.mode === 'common') {
        return store.updateScheduleProposal(
          {
            targetKind: 'special',
            targetId: chosenSw.id,
            proposalId: activeProp.id,
            updates: { schedule: newSched }
          },
          silent
        );
      }
      if (trackCtx.mode === 'track' && trackCtx.activeSubTrack) {
        return store.updateSpecialWeekSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          { schedule: newSched },
          silent
        );
      }
      return store.updateSpecialWeek(chosenSw.id, { schedule: newSched }, silent);
    };

    mountVisualScheduleEditor(host.querySelector('#sw-single-host'), {
      schedule: shownSchedule,
      mode: 'special',
      dayCount: daysForTpl.length,
      customDays: chosenCustomDays,
      travelMeta: {
        startDate: chosenSw.startDate,
        startTime: chosenSw.startTime,
        endDate: chosenSw.endDate,
        endTime: chosenSw.endTime
      },
      title:
        trackCtx.mode === 'track' && trackCtx.activeSubTrack
          ? `${chosenSw.title} — ${trackCtx.activeSubTrack.name}`
          : activeProp && trackCtx.mode === 'common'
            ? `${chosenSw.title} — ${activeProp.name}`
            : chosenSw.title,
      subtitle: chosenSw.subtitle || `Uge ${chosenSw.week}`,
      semesterTitle: sem.title,
      semester: sem,
      weekNum: activeWeek.week,
      contextBadge: swContextBadge,
      contextTone: swContextTone,
      compactHeader: true,
      moreMenuItems: swMoreItems,
      emptyStarterActions: swEmptyStarters,
      allowClearSchedule: trackCtx.mode !== 'all',
      isStaffOnlyTrack: isOnStaffOnlyTrack,
      staffOverlayBlocks: trackCtx.staffOverlayBlocks || [],
      governanceState:
        trackCtx.mode === 'common' &&
        (swProposals.length > 0 || Boolean((chosenSw.liveScheduleName || '').trim()))
          ? activeProp
            ? 'proposal'
            : 'live'
          : '',
      governanceLabel: activeProp
        ? activeProp.name
        : chosenSw.liveScheduleName || (trackCtx.hasTracks ? 'Fællesskema' : chosenSw.title),
      onRenameLiveSchedule:
        trackCtx.mode === 'common'
          ? () =>
              promptAndRenameLiveSchedule(store, {
                targetKind: 'special',
                targetId: chosenSw.id,
                currentName: chosenSw.liveScheduleName || '',
                defaultLabel: trackCtx.hasTracks ? 'Fællesskema' : 'Gældende skema',
                onRerender: rerenderOvWeek
              })
          : null,
      subTracksForExport: trackCtx.subTracks || [],
      onCreateProposalFromImport: (blocks, propLabel) =>
        createProposalFromImportedSchedule(store, {
          targetKind: 'special',
          targetId: chosenSw.id,
          proposals: swProposals,
          customSchedule: blocks,
          label: propLabel,
          onRerender: rerenderOvWeek
        }),
      onImportMultiTrack: async ({ commonBlocks, tracks, importMode }) => {
        const res = await store.importMultiTrackToSpecialWeek(chosenSw.id, {
          commonBlocks,
          tracks,
          importMode
        });
        showUndoToast(
          `📋 Importerede fællesskema + ${tracks.length} spor på "${chosenSw.title}"`,
          res?.trash ? () => store.restoreTrashItem(res.trash.id) : null
        );
        rerenderOvWeek();
      },
      onRecordScheduleTrash: (prevBlocks, label) => {
        store.recordCustomSemesterTrash(
          'schedule_blocks',
          label,
          chosenSw.title,
          trackCtx.mode === 'track' && trackCtx.activeSubTrack
            ? {
                scopeKind: 'special_track',
                swId: chosenSw.id,
                trackId: trackCtx.activeSubTrack.id,
                previousSchedule: prevBlocks
              }
            : { scopeKind: 'special', swId: chosenSw.id, previousSchedule: prevBlocks }
        );
      },
      teachersList: store.state.teachers,
      weekChecklistItems: swChecklist,
      disruptionPalette: store.getDisruptionPalette(),
      onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
      onResetDisruptionPalette: () => store.resetDisruptionPalette(),
      viggoFallbackPrefix: trackCtx.activeSubTrack
        ? `${chosenSw.id}::${trackCtx.activeSubTrack.id}`
        : chosenSw.id,
      onToggleViggoDay: async (vKey, sig) => {
        const synced = await store.toggleViggoDaySync(vKey, sig);
        showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
      },
      onBatchViggoWeek: async (entries, targetState) => {
        await store.setViggoDaysBatch(entries, targetState);
        showToast(
          targetState
            ? `🔵 Markerede alle ${entries.length} dage i ugen som lagt i Viggo!`
            : '⚪ Nulstillede Viggo-markering for ugen'
        );
      },
      scheduleNotesHtml: chosenSw.scheduleNotes || '',
      scheduleNoteConfig: {
        id: 'rte-inline-sw-sched-note',
        label: '📝 Kort note til ugens skema',
        initialHtml: chosenSw.scheduleNotes || '',
        placeholder:
          'Skriv en kort note under skemaet (fx mødetid, transport, påklædning eller praktisk info)...',
        onSave: (val) => store.updateSpecialWeek(chosenSw.id, { scheduleNotes: val }, true)
      },
      readOnly: trackCtx.mode === 'all',
      initialEditBlockId: trackCtx.initialEditBlockId,
      inheritedTrackLabel: trackCtx.activeSubTrack
        ? `${trackCtx.activeSubTrack.icon} ${trackCtx.activeSubTrack.name}`
        : '',
      trackTransferTargets: buildSwTrackTransferTargets(),
      onTransferBlockToTrack: async ({
        block,
        targetTrackId,
        transferMode,
        remainingSourceBlocks,
        wasUnsavedDraft
      }) => {
        const latestSem = store.getSemester() || sem;
        const latestSw = (latestSem.specialWeeks || []).find((s) => s.id === chosenSw.id) || chosenSw;
        const prevSourceSnapshot = stripInheritedBlocksForTrackSave(shownSchedule).map((x) => ({ ...x }));
        const targetTrk =
          targetTrackId === '__common__'
            ? null
            : (latestSw.subTracks || []).find((t) => t.id === targetTrackId) || null;
        if (targetTrackId !== '__common__' && !targetTrk) return;

        const prevTargetSnapshot =
          targetTrackId === '__common__'
            ? (activeProp ? activeProp.schedule || [] : latestSw.schedule || []).map((x) => ({ ...x }))
            : (targetTrk?.schedule || []).map((x) => ({ ...x }));

        const cleanBase = stripInheritedBlocksForTrackSave([{ ...block, id: 'tmp-xfer' }])[0] || { ...block };
        const clonedForTarget = {
          ...cleanBase,
          id: createUniqueScheduleBlockId('blk'),
          ...(targetTrk?.staffOnly ? { staffOnly: true } : {})
        };

        if (transferMode === 'move' && !wasUnsavedDraft) {
          await saveInlineSwScheduleTarget(remainingSourceBlocks, true);
        }

        const saveToTarget = async (schedArr, silent = false) => {
          if (targetTrackId === '__common__') {
            if (activeProp) {
              await store.updateScheduleProposal(
                {
                  targetKind: 'special',
                  targetId: chosenSw.id,
                  proposalId: activeProp.id,
                  updates: { schedule: schedArr }
                },
                silent
              );
            } else {
              await store.updateSpecialWeek(chosenSw.id, { schedule: schedArr }, silent);
            }
          } else {
            await store.updateSpecialWeekSubTrack(chosenSw.id, targetTrackId, { schedule: schedArr }, silent);
          }
        };

        await saveToTarget([...prevTargetSnapshot, clonedForTarget], false);
        const targetLabel =
          targetTrackId === '__common__'
            ? '🌐 Fællesskema'
            : `${targetTrk?.icon || '🎯'} ${targetTrk?.name || 'Spor'}`;
        showUndoToast(
          transferMode === 'move'
            ? `↗ Flyttede "${clonedForTarget.title}" til ${targetLabel}`
            : `📋 Kopierede "${clonedForTarget.title}" til ${targetLabel}`,
          async () => {
            if (transferMode === 'move' && !wasUnsavedDraft) {
              await saveInlineSwScheduleTarget(prevSourceSnapshot, true);
            }
            await saveToTarget(prevTargetSnapshot, false);
            rerenderOvWeek();
          }
        );
        rerenderOvWeek();
      },
      onEditInCommonSchedule: (cbid) => {
        setSelectedSpecialWeekSubTrack(chosenSw.id, '__common__', cbid);
        rerenderOvWeek();
      },
      onCustomizeCommonBlockOnTrack: async (cbid) => {
        if (!trackCtx.activeSubTrack) return;
        const clonedId = await store.customizeCommonBlockOnSubTrack(
          chosenSw.id,
          trackCtx.activeSubTrack.id,
          cbid
        );
        if (clonedId) setSelectedSpecialWeekSubTrack(chosenSw.id, trackCtx.activeSubTrack.id, clonedId);
        showToast(`✂️ Oprettede lokal tilpasning på ${trackCtx.activeSubTrack.name}`);
        rerenderOvWeek();
      },
      onExcludeCommonBlockOnTrack: async (cbid) => {
        if (!trackCtx.activeSubTrack) return;
        await store.excludeCommonBlockOnSubTrack(chosenSw.id, trackCtx.activeSubTrack.id, cbid);
        showToast(`🚫 Undtog fællesmodulet på ${trackCtx.activeSubTrack.name}`);
      },
      presentationTrackGroups: [
        ...(matchingSpecials.length > 1
          ? [
              {
                ariaLabel: 'Vælg forløb i ugen',
                options: matchingSpecials.map((swItem) => {
                  const cleanSwName = swItem.title
                    .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
                    .replace(/\s*\((Rejseuge|Hjemmespor|Temauge)\)\s*$/i, '');
                  return {
                    id: `sw::${swItem.id}`,
                    label: `${swItem.icon || '✈️'} ${cleanSwName}`,
                    active: swItem.id === chosenSw.id
                  };
                })
              }
            ]
          : []),
        ...(trackCtx.hasTracks
          ? [
              {
                ariaLabel: 'Vælg spor',
                options: buildPresentationSubTrackOptions(trackCtx).map((opt) => ({
                  ...opt,
                  id: `trk::${opt.id}`
                }))
              }
            ]
          : [])
      ],
      onSelectPresentationTrack: (token) => {
        if (String(token).startsWith('sw::')) {
          ovFlowState.selectedTrackByWeek[activeWeek.week] = String(token).slice(4);
        } else {
          setSelectedSpecialWeekSubTrack(chosenSw.id, String(token).replace(/^trk::/, ''));
        }
        rerenderOvWeek();
      },
      onSelectCombinedBlock: (blk) => {
        if (blk._fromSubTrackId)
          setSelectedSpecialWeekSubTrack(chosenSw.id, blk._fromSubTrackId, blk._fromSubTrackBlockId || null);
        else setSelectedSpecialWeekSubTrack(chosenSw.id, '__common__', blk._commonBlockId || blk.id);
        rerenderOvWeek();
      },
      onAfterRender: () => bindSwPropsAndTracks(),
      onNavigateWeek: (delta) => {
        const idx = weeks.findIndex((w) => w.week === ovFlowState.selectedWeekNum);
        const nxt = weeks[idx + delta];
        if (nxt) {
          ovFlowState.selectedWeekNum = nxt.week;
          rerenderOvWeek();
        }
      },
      onChecklistItemPlaced: (chkId, dayKey) => {
        if (!activeProp) {
          store.markChecklistPlacedOnSchedule(chkId, activeWeek.week, dayKey);
          showToast(`👌 Krydsede punktet af på Kalendertjeklisten (lagt i Uge ${activeWeek.week})`);
        } else {
          showToast('📌 Punkt lagt ind i forslaget (krydses af på tjeklisten, når forslaget gøres gældende)');
        }
      },
      onMoveBlockToIsoDate: (updatedBlk, targetIso) =>
        store.moveScheduleBlockToIsoDate({
          targetIso,
          updatedBlock: updatedBlk,
          preferSpecial: true,
          excludeSwId: chosenSw.id
        }),
      onChange: (newSched) => saveInlineSwScheduleTarget(newSched, false)
    });

    bindSpecialWeekModulesPlanEvents({
      zoneEl: belowHost || host,
      store,
      sem,
      sw: chosenSw,
      trackCtx,
      activeProp,
      customDays: chosenCustomDays,
      resolveTrackContext: (freshSwNow, rawCommonNow) =>
        resolveActiveSpecialWeekTrackContext(freshSwNow, rawCommonNow, chosenCustomDays),
      saveScheduleTarget: saveInlineSwScheduleTarget,
      flushKey: 'ov::sw_modules'
    });
  } else {
    const wkProposals = activeWeek.proposals || [];
    const activePropId = getSelectedProposalId('week', activeWeek.week, wkProposals);
    const activeProp = activePropId ? wkProposals.find((p) => p.id === activePropId) : null;
    const effectiveSchedule = activeProp
      ? activeProp.schedule || []
      : activeWeek.overrideSchedule || tpl.schedule || [];

    const virtualWeekSw = {
      id: `normal-wk-${activeWeek.week}`,
      week: activeWeek.week,
      dayCount: 7,
      title: `Uge ${activeWeek.week} — ${activeWeek.title}`,
      leaders: [],
      links: [],
      scheduleNotes: activeWeek.scheduleNotes || ''
    };
    const virtualWeekTrackCtx = {
      mode: 'common',
      hasTracks: false,
      activeSubTrack: null,
      editorSchedule: []
    };
    const saveNormalWeekScheduleTarget = (newBlocks, silent = false) => {
      if (activeProp) {
        return store.updateScheduleProposal(
          {
            targetKind: 'week',
            targetId: activeWeek.week,
            proposalId: activeProp.id,
            updates: { schedule: newBlocks }
          },
          silent
        );
      }
      return store.saveWeekOverrideSchedule(activeWeek.week, newBlocks, silent);
    };
    const mountOrRefreshNormalWeekModulesPlan = () => {
      if (!belowHost) return;
      const freshSemNow = store.getSemester() || sem;
      const freshWkNow = (freshSemNow.weeks || []).find((w) => w.week === activeWeek.week) || activeWeek;
      const freshPropNow = activeProp
        ? (freshWkNow.proposals || []).find((p) => p.id === activeProp.id)
        : null;
      const freshSchedNow = freshPropNow
        ? freshPropNow.schedule || []
        : freshWkNow.overrideSchedule || tpl.schedule || [];
      const freshStandalone = extractNormalWeekStandaloneModules(
        freshSemNow,
        activeWeek.week,
        freshSchedNow,
        tpl.schedule || []
      );
      if (freshStandalone.length === 0) {
        belowHost.innerHTML = '';
        return;
      }
      const hasWknd = freshSchedNow.some((b) => b && (b.day === 'lor' || b.day === 'son'));
      virtualWeekSw.dayCount = hasWknd ? 7 : 5;
      virtualWeekTrackCtx.editorSchedule = freshStandalone;
      belowHost.innerHTML = renderSpecialWeekModulesPlanHtml({
        sem: freshSemNow,
        sw: virtualWeekSw,
        trackCtx: virtualWeekTrackCtx,
        activeProp: freshPropNow,
        customDays: null,
        shownSchedule: freshStandalone,
        teachersList: store.state.teachers,
        cardTitle: '📋 Indholdsplan & UBAK for ugens særindslag',
        cardSubtitle:
          'Beskriv indhold og UBAK for aktiviteter i denne uge, som ligger ud over de almindelige fag'
      });
      bindSpecialWeekModulesPlanEvents({
        zoneEl: belowHost,
        store,
        sem: freshSemNow,
        sw: virtualWeekSw,
        trackCtx: virtualWeekTrackCtx,
        activeProp: freshPropNow,
        customDays: null,
        resolveTrackContext: () => ({
          ...virtualWeekTrackCtx,
          editorSchedule: freshStandalone
        }),
        readCurrentRawSchedule: () => {
          const sNow = store.getSemester() || sem;
          const wNow = (sNow.weeks || []).find((w) => w.week === activeWeek.week) || activeWeek;
          const pNow = activeProp ? (wNow.proposals || []).find((p) => p.id === activeProp.id) : null;
          return pNow ? pNow.schedule || [] : wNow.overrideSchedule || tpl.schedule || [];
        },
        saveScheduleTarget: saveNormalWeekScheduleTarget,
        flushKey: `ov::normal_wk_modules_${activeWeek.week}`
      });
    };
    mountOrRefreshNormalWeekModulesPlan();
    host.innerHTML = `
      <div class="wk-embedded-vsched">
        ${renderProposalsBarHtml({
          targetKind: 'week',
          targetId: activeWeek.week,
          proposals: wkProposals,
          activeProposalId: activePropId,
          liveLabel: 'Ugeskema',
          liveScheduleName: activeWeek.liveScheduleName || '',
          hideWhenEmpty: true
        })}
        <div id="normal-wk-editor"></div>
      </div>
    `;

    const bindWkProps = () =>
      bindProposalsBar(host, store, {
        targetKind: 'week',
        targetId: activeWeek.week,
        proposals: wkProposals,
        liveScheduleName: activeWeek.liveScheduleName || '',
        defaultLiveLabel: 'Ugeskema',
        onRerender: () => preserveViewportDuring(body, () => rerenderWeekView())
      });
    bindWkProps();

    mountVisualScheduleEditor(host.querySelector('#normal-wk-editor'), {
      schedule: effectiveSchedule,
      baseSchedule: tpl.schedule || [],
      mode: 'week_override',
      dayCount: 5,
      title: activeProp
        ? `Uge ${activeWeek.week} — ${activeProp.name}`
        : `Uge ${activeWeek.week} — ${activeWeek.title}`,
      subtitle: activePeriods.map((p) => p.name).join(' · ') || `Uge ${activeWeek.week}`,
      semesterTitle: sem.title,
      semester: sem,
      weekNum: activeWeek.week,
      weekObj: activeWeek,
      scheduleNotesHtml: activeWeek.scheduleNotes || '',
      scheduleNoteConfig: {
        id: 'rte-normal-wk-sched-note',
        label: `📝 Kort note til skemaet (Uge ${activeWeek.week})`,
        initialHtml: activeWeek.scheduleNotes || '',
        placeholder:
          'Skriv evt. en kort formateret note under ugeskemaet (fx særlige tidspunkter, omlægninger eller beskeder til ugen)...',
        onSave: (val) => store.updateWeek(activeWeek.week, { scheduleNotes: val }, true)
      },
      contextBadge: activeProp
        ? `💡 Forslag: ${activeProp.name}`
        : activeWeek.overrideSchedule
          ? '⚡ Tilpasset ugeskema'
          : `🗓️ ${tpl.name}`,
      contextTone: activeProp ? 'draft' : 'live',
      compactHeader: true,
      governanceState:
        wkProposals.length > 0 || (activeWeek.liveScheduleName || '').trim()
          ? activeProp
            ? 'proposal'
            : 'live'
          : '',
      governanceLabel: activeProp ? activeProp.name : activeWeek.liveScheduleName || `Uge ${activeWeek.week}`,
      onRenameLiveSchedule: () =>
        promptAndRenameLiveSchedule(store, {
          targetKind: 'week',
          targetId: activeWeek.week,
          currentName: activeWeek.liveScheduleName || '',
          defaultLabel: 'Ugeskema',
          onRerender: () => preserveViewportDuring(body, () => rerenderWeekView())
        }),
      onCreateProposalFromImport: (blocks, propLabel) =>
        createProposalFromImportedSchedule(store, {
          targetKind: 'week',
          targetId: activeWeek.week,
          proposals: wkProposals,
          customSchedule: blocks,
          label: propLabel,
          onRerender: () => rerenderWeekView()
        }),
      moreMenuItems: [
        {
          label: '💡 + Nyt skemaforslag...',
          sub: 'Afprøv en variant af ugeskemaet uden at ændre det gældende',
          onClick: () =>
            promptAndCreateScheduleProposal(store, {
              targetKind: 'week',
              targetId: activeWeek.week,
              proposals: wkProposals,
              basis: 'current',
              onRerender: () => rerenderWeekView()
            })
        },
        {
          label: `🎭 Omdan Uge ${activeWeek.week} til Temauge...`,
          sub: 'Flytter alle ugens nuværende skemabrikker over på sin egen forløbsside med Del-link & spor',
          onClick: async () => {
            const ok = confirm(
              `Vil du omdanne Uge ${activeWeek.week} ("${activeWeek.title}") til en Temauge?\n\nAlle ugens nuværende skemabrikker, noter og forslag bevares.`
            );
            if (!ok) return;
            const created = await store.convertNormalWeekToSpecialWeek(activeWeek.week, {
              category: 'temauge'
            });
            if (created) {
              ovFlowState.selectedTrackByWeek[activeWeek.week] = created.id;
              showToast(`🎭 Uge ${activeWeek.week} er nu omdannet til "${created.title}"`);
            }
          }
        },
        ...(activeWeek.overrideSchedule && !activeProp
          ? [
              {
                dividerBefore: true,
                label: '↺ Nulstil til ugens Grundskema',
                sub: 'Fjerner manuelle tilpasninger i denne uge',
                danger: true,
                onClick: async () => {
                  if (!confirm(`Vil du nulstille Uge ${activeWeek.week} til ${tpl.name}?`)) return;
                  const trash = await store.resetWeekOverride(activeWeek.week);
                  showUndoToast(
                    `↺ Nulstillede Uge ${activeWeek.week} til Grundskemaet`,
                    trash ? () => store.restoreTrashItem(trash.id) : null
                  );
                }
              }
            ]
          : [])
      ],
      onAfterRender: () => {
        bindWkProps();
        mountOrRefreshNormalWeekModulesPlan();
      },
      teachersList: store.state.teachers,
      weekChecklistItems: weekChecklist,
      disruptionPalette: store.getDisruptionPalette(),
      onSaveDisruptionPalette: (list) => store.saveDisruptionPalette(list),
      onResetDisruptionPalette: () => store.resetDisruptionPalette(),
      isAlternateTemplate: Boolean(templates.length > 0 && tpl.id !== templates[0].id),
      viggoFallbackPrefix: `wk${activeWeek.week}`,
      onToggleViggoDay: async (vKey, sig) => {
        const synced = await store.toggleViggoDaySync(vKey, sig);
        showToast(synced ? '🔵 Markeret som lagt i Viggo' : '⚪ Viggo-markering fjernet');
      },
      onBatchViggoWeek: async (entries, targetState) => {
        await store.setViggoDaysBatch(entries, targetState);
        showToast(
          targetState
            ? `🔵 Markerede ${entries.length} tilpassede dage i Uge ${activeWeek.week} som lagt i Viggo!`
            : '⚪ Nulstillede Viggo-markering for ugen'
        );
      },
      onNavigateWeek: (delta) => {
        const idx = weeks.findIndex((w) => w.week === ovFlowState.selectedWeekNum);
        const nxt = weeks[idx + delta];
        if (nxt) {
          ovFlowState.selectedWeekNum = nxt.week;
          rerenderWeekView();
        }
      },
      onToggleOffDay: (dayKey) => {
        const dayTitleMap = {
          man: 'Mandag',
          tir: 'Tirsdag',
          ons: 'Onsdag',
          tor: 'Torsdag',
          fre: 'Fredag',
          lor: 'Lørdag',
          son: 'Søndag'
        };
        const wkDatesMap = getWeekDatesMap(sem, activeWeek.week);
        const iso = wkDatesMap[dayKey] || '';
        const holObj = (sem.holidays || []).find((h) => h.date === iso);
        const isHolActive = Boolean(activeWeek.activeHolidayDays?.[dayKey]);
        const curEntry = normalizeWeekDayModeEntry(activeWeek.offDays?.[dayKey]);
        const dmModal = body.querySelector('#day-mode-modal');
        const dmBody = body.querySelector('#dmm-body');
        const dmHeading = body.querySelector('#dmm-heading');
        if (!dmModal || !dmBody) return;

        if (dmHeading)
          dmHeading.textContent = `⚙️ ${dayTitleMap[dayKey] || dayKey}${iso ? ' (' + formatDanishDate(iso) + ')' : ''} · Uge ${activeWeek.week}`;
        const defAlt =
          curEntry?.mode === 'alt_program'
            ? curEntry.label
            : /gensyn/i.test(activeWeek.title)
              ? 'Gensynsweekend'
              : 'Alternativt program';
        const defOff =
          curEntry?.mode === 'off_day'
            ? curEntry.label
            : /restitution/i.test(activeWeek.title)
              ? 'Restitutionsdag'
              : 'Undervisningsfri';

        dmBody.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:.65rem;">
            ${
              holObj
                ? `
              <div class="dmm-option-box ${isHolActive ? 'is-selected' : ''}" style="border-color:#fca5a5;background:#fef2f2;">
                <div style="font-weight:700;font-size:.88rem;color:#991b1b;margin-bottom:.2rem;">🎉 Helligdag: ${escapeHtml(holObj.name)}</div>
                <div class="small muted" style="margin-bottom:.5rem;">
                  Helligdage er som standard undervisningsfri i skemaet. Brug kun override herunder, hvis I ekstraordinært gennemfører normalundervisning på selve helligdagen.
                </div>
                <button type="button" class="btn btn-sm ${isHolActive ? 'btn-outline' : 'btn-primary'}" id="dmm-toggle-hol">
                  ${isHolActive ? '🏖️ Luk normalundervisning igen (standard for helligdag)' : '✓ Override helligdag: Gennemfør normalundervisning'}
                </button>
              </div>
            `
                : ''
            }

            <div class="dmm-option-box ${curEntry?.mode === 'alt_program' ? 'is-selected' : ''}">
              <div style="font-weight:700;font-size:.88rem;margin-bottom:.2rem;">🔄 Alternativt program (Normalfag udgår — eleverne har IKKE fri)</div>
              <div class="small muted" style="margin-bottom:.45rem;">Brug ved fx afrejsedag eller fællesdag: Normalfag aflyses automatisk, måltider står kvar, og du lægger dagens alternative programbrikker ind.</div>
              <div style="display:flex;gap:.4rem;">
                <input type="text" id="dmm-alt-inp" value="${escapeHtml(defAlt)}" placeholder="Fx Afrejsedag, Fællesdag..." style="flex:1;" />
                <button type="button" class="btn btn-primary btn-sm" id="dmm-save-alt">Sæt alt. program</button>
              </div>
            </div>

            <div class="dmm-option-box ${curEntry?.mode === 'off_day' ? 'is-selected' : ''}">
              <div style="font-weight:700;font-size:.88rem;margin-bottom:.2rem;">🏖️ Undervisningsfri / Restitutionsdag</div>
              <div class="small muted" style="margin-bottom:.45rem;">Brug ved fx Restitutionsfredag, hvor eleverne reelt har fri uden skemalagt program (dækkes evt. af en Flyttedag).</div>
              <div style="display:flex;gap:.4rem;">
                <input type="text" id="dmm-off-inp" value="${escapeHtml(defOff)}" placeholder="Fx Restitutionsfredag..." style="flex:1;" />
                <button type="button" class="btn btn-outline btn-sm" id="dmm-save-off">Sæt fridag</button>
              </div>
            </div>

            ${
              curEntry
                ? `
              <button type="button" class="btn btn-outline" id="dmm-restore-normal" style="width:100%;">
                ↺ Nulstil til normal skemadag (alle normalfag kører)
              </button>
            `
                : ''
            }

            <div style="padding-top:.45rem;border-top:1px solid var(--border);display:flex;justify-content:flex-end;">
              <button type="button" class="btn-link-inline" id="dmm-goto-central">⚙️ Se & redigér alle semestrets helligdage og dagstyper samlet →</button>
            </div>
          </div>
        `;
        dmModal.classList.remove('hidden');

        const closeDm = () => dmModal.classList.add('hidden');
        body.querySelector('#dmm-close')?.addEventListener('click', closeDm, { once: true });
        dmModal.onclick = (ev) => {
          if (ev.target === dmModal) closeDm();
        };

        dmBody.querySelector('#dmm-toggle-hol')?.addEventListener('click', async () => {
          closeDm();
          await store.toggleWeekHolidayTeaching(activeWeek.week, dayKey);
          showToast(
            isHolActive
              ? `🎉 ${holObj.name} sat tilbage til undervisningsfri`
              : `✓ Override slået til: Normalundervisning vises på ${holObj.name}`
          );
        });
        dmBody.querySelector('#dmm-save-alt')?.addEventListener('click', async () => {
          const lbl = (dmBody.querySelector('#dmm-alt-inp')?.value || '').trim() || 'Alternativt program';
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, { mode: 'alt_program', label: lbl });
          showToast(`🔄 ${dayTitleMap[dayKey]} sat til alternativt program (${lbl})`);
        });
        dmBody.querySelector('#dmm-save-off')?.addEventListener('click', async () => {
          const lbl = (dmBody.querySelector('#dmm-off-inp')?.value || '').trim() || 'Undervisningsfri';
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, { mode: 'off_day', label: lbl });
          showToast(`🏖️ ${dayTitleMap[dayKey]} markeret undervisningsfri (${lbl})`);
        });
        dmBody.querySelector('#dmm-restore-normal')?.addEventListener('click', async () => {
          closeDm();
          await store.setWeekOffDay(activeWeek.week, dayKey, '');
          showToast(`✓ ${dayTitleMap[dayKey]} er normal skemadag igen`);
        });
        dmBody.querySelector('#dmm-goto-central')?.addEventListener('click', () => {
          closeDm();
          ovFlowState.flowSubTab = 'daytypes';
          window.dispatchEvent(
            new CustomEvent('vih:navigate', { detail: { view: 'overview', sub: 'daytypes' } })
          );
        });
      },
      onToggleHolidayTeaching: async (dayKey) => {
        await store.toggleWeekHolidayTeaching(activeWeek.week, dayKey);
      },
      onOpenSpecialDay: (swId) => {
        selectSpecialWeekInView(swId);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
      },
      onChecklistItemPlaced: (chkId, dayKey) => {
        if (!activeProp) {
          store.markChecklistPlacedOnSchedule(chkId, activeWeek.week, dayKey);
          showToast(`👌 Krydsede punktet af på Kalendertjeklisten (lagt i Uge ${activeWeek.week})`);
        } else {
          showToast('📌 Punkt lagt ind i forslaget (krydses af på tjeklisten, når forslaget gøres gældende)');
        }
      },
      onSaveLinkedLesson: async (offeringId, lessonData, silent = false) => {
        await store.upsertLinkedLessonFromSchedule(offeringId, lessonData, silent);
        showToast('✓ Opdaterede indholdsplanen direkte fra ugeskemaet!');
      },
      onMoveBlockToIsoDate: (updatedBlk, targetIso) =>
        store.moveScheduleBlockToIsoDate({
          targetIso,
          updatedBlock: updatedBlk,
          preferSpecial: false
        }),
      onBlockMoved: (oldBlk, newBlk) => {
        if (!activeProp) {
          store.syncLinkedLessonOnBlockMove(activeWeek.week, oldBlk, newBlk);
        }
      },
      onChange: (newBlocks) => {
        if (activeProp) {
          store.updateScheduleProposal(
            {
              targetKind: 'week',
              targetId: activeWeek.week,
              proposalId: activeProp.id,
              updates: { schedule: newBlocks }
            },
            true
          );
        } else {
          store.saveWeekOverrideSchedule(activeWeek.week, newBlocks, true);
        }
      }
    });
  }
}
