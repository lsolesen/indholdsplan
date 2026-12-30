/**
 * Sideordnet højre kolonne på Fag & Lektionsplaner (🪑 Bænken, 📖 Sidste års plan, 👌 Tjekliste)
 * samt HTML5 Drag & Drop mellem højre kolonne, datokort og bænken (`src/ui/course-sidepanel-dnd.js`).
 */
import { parseSongsList } from '../data/songbook-service.js';
import {
  analyzeOfferingSchedule,
  checklistItemMatchesWeek,
  formatChecklistWeekSpanShort,
  formatDanishDate,
  generateLessonsForOffering,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { normalizeLinksArray } from './links-helper.js';
import { escapeHtml, showToast } from './utils.js';

let activeCourseDrag = null;
const normalizeLessonLinks = (rawLinks) => normalizeLinksArray(rawLinks);

/**
 * @param {{
 *   activeSideTab: any,
 *   offering: any,
 *   benchedLessons: any,
 *   nonCancelledLessons: any,
 *   refSources: any,
 *   activeRefSource: any,
 *   refLessons: any,
 *   openTargetChk: any,
 *   isLessonSlotEmpty: any
 * }} ctx
 */
export function renderCourseSidePanelHtml({
  activeSideTab,
  offering,
  benchedLessons,
  nonCancelledLessons,
  refSources,
  activeRefSource,
  refLessons,
  openTargetChk,
  isLessonSlotEmpty
}) {
  let sidePanelHtml = '';
  if (activeSideTab) {
    const emptyFirstSlots = [
      ...nonCancelledLessons.filter((l) => isLessonSlotEmpty(l)),
      ...nonCancelledLessons.filter((l) => !isLessonSlotEmpty(l))
    ];

    let tabBodyHtml = '';
    if (activeSideTab === 'bench') {
      tabBodyHtml = `
                <div class="sp-subhead">
                  <form id="sp-add-bench-form" class="sp-bench-form">
                    <input type="text" name="title" placeholder="+ Ny idé / emne til bænken..." required autocomplete="off" />
                    <button type="submit" class="btn btn-sm btn-primary">+ Tilføj</button>
                  </form>
                  <div class="small muted">Træk et emne herfra over på en dato til venstre — eller træk <strong>⠿</strong> fra en dato herover for at lægge det på bænken.</div>
                </div>
                <div class="sp-card-list bench-drop-zone" id="sp-bench-drop-body">
                  ${
                    benchedLessons.length === 0
                      ? `
                    <div class="sp-empty-hint">
                      🪑 Bænken er tom lige nu.<br/>
                      <span class="small muted">Skriv en idé herover, træk et kort fra <em>Sidste års plan</em>, eller klik 🪑 på en dato til venstre.</span>
                    </div>
                  `
                      : benchedLessons
                          .map(
                            (bl) => `
                    <div class="sp-drag-card" draggable="true" data-drag-kind="bench" data-bid="${escapeHtml(bl.id)}">
                      <div class="sp-card-top">
                        <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                        <strong class="sp-card-title">${escapeHtml(bl.title || 'Uden titel')}</strong>
                        <span class="badge badge-neutral">${bl.ubakPct ?? offering.ubakPct}%</span>
                        ${normalizeLessonLinks(bl.links).length ? `<span class="badge" style="background:#e0f2fe;color:#0369a1;">🔗 ${normalizeLessonLinks(bl.links).length}</span>` : ''}
                        ${parseSongsList(bl.songs).length ? `<span class="badge" style="background:#fef9c3;color:#854d0e;">🎵 ${parseSongsList(bl.songs).length}</span>` : ''}
                        <button type="button" class="btn-icon-subtle btn-del-bench" data-lid="${escapeHtml(bl.id)}" title="Arkivér fra bænken">×</button>
                      </div>
                      ${bl.content ? `<div class="sp-card-desc">${escapeHtml(bl.content)}</div>` : ''}
                      <div class="sp-card-actions">
                        <button type="button" class="btn btn-sm btn-outline btn-bench-to-next" data-bid="${escapeHtml(bl.id)}">← Næste ledige</button>
                        ${
                          emptyFirstSlots.length > 0
                            ? `
                          <select class="sp-quick-slot-sel sel-bench-to-slot" data-bid="${escapeHtml(bl.id)}">
                            <option value="">Vælg dato...</option>
                            ${emptyFirstSlots
                              .map((sl) => {
                                const emp = isLessonSlotEmpty(sl);
                                const wk = getIsoWeekNumber(sl.date);
                                return `<option value="${escapeHtml(sl.id)}">${emp ? '★ Ledig: ' : 'Byt: '}U${wk} · ${formatDanishDate(sl.date)}</option>`;
                              })
                              .join('')}
                          </select>
                        `
                            : ''
                        }
                      </div>
                    </div>
                  `
                          )
                          .join('')
                  }
                </div>
              `;
    } else if (activeSideTab === 'archive') {
      tabBodyHtml = `
                <div class="sp-subhead">
                  ${
                    refSources.length > 1
                      ? `
                    <div style="margin-bottom:.45rem;">
                      <label class="small muted" style="display:flex;align-items:center;gap:.4rem;margin:0;flex-direction:row;">
                        <span>Årgang:</span>
                        <select id="sel-archive-source" style="flex:1;font-size:.78rem;padding:.2rem .4rem;">
                          ${refSources.map((s) => `<option value="${escapeHtml(s.sourceId)}" ${activeRefSource?.sourceId === s.sourceId ? 'selected' : ''}>${escapeHtml(s.label)} (${s.lessons.length} gange)</option>`).join('')}
                        </select>
                      </label>
                    </div>
                  `
                      : activeRefSource
                        ? `<div class="small muted" style="margin-bottom:.3rem;">Kilde: <strong>${escapeHtml(activeRefSource.label)}</strong></div>`
                        : ''
                  }
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:.4rem;flex-wrap:wrap;">
                    <span class="small muted">Træk kort over på en dato til venstre:</span>
                    <button type="button" class="btn btn-sm btn-primary" id="btn-archive-fill-all" title="Sætter emnerne ind i rækkefølge på årets ledige datoer">⚡ Fyld på ledige datoer</button>
                  </div>
                </div>
                <div class="sp-card-list">
                  ${refLessons
                    .map(
                      (rl, rIdx) => `
                    <div class="sp-drag-card" draggable="true" data-drag-kind="archive" data-ridx="${rIdx}">
                      <div class="sp-card-top">
                        <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                        <span class="badge badge-neutral">#${rIdx + 1} · ${escapeHtml(rl.label || 'Sidste år')}</span>
                        ${rl.ubakPct !== undefined ? `<span class="badge badge-info">${rl.ubakPct}% UBAK</span>` : ''}
                      </div>
                      <div class="sp-card-title" style="margin-top:.2rem;">${escapeHtml(rl.title)}</div>
                      ${rl.content ? `<div class="sp-card-desc">${escapeHtml(rl.content)}</div>` : ''}
                      <div class="sp-card-actions">
                        <button type="button" class="btn btn-sm btn-outline btn-use-ref-next" data-ridx="${rIdx}">← Næste ledige</button>
                        <button type="button" class="btn btn-sm btn-outline btn-use-ref-bench" data-ridx="${rIdx}">🪑 Til bænken</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              `;
    } else if (activeSideTab === 'checklist') {
      tabBodyHtml = `
                <div class="sp-subhead">
                  <div class="small muted">Kun punkter fra <strong>👌 Kalendertjekliste</strong> målrettet <strong>${escapeHtml(offering.title)}</strong>. Træk ind på en dato til venstre for at placere og krydse af automatisk.</div>
                </div>
                <div class="sp-card-list">
                  ${
                    openTargetChk.length === 0
                      ? `
                    <div class="sp-empty-hint">
                      ✓ Alle tjeklistepunkter målrettet <strong>${escapeHtml(offering.title)}</strong> er sat på dato!
                    </div>
                  `
                      : openTargetChk
                          .map((c) => {
                            const inSpan = nonCancelledLessons.filter((l) =>
                              checklistItemMatchesWeek(c, getIsoWeekNumber(l.date))
                            );
                            const outSpan = nonCancelledLessons.filter(
                              (l) => !checklistItemMatchesWeek(c, getIsoWeekNumber(l.date))
                            );
                            const ordered = [...inSpan, ...outSpan];
                            return `
                      <div class="sp-drag-card is-chk-card" draggable="true" data-drag-kind="checklist" data-cid="${escapeHtml(c.id)}" data-wstart="${c.week || 1}" data-wend="${c.weekEnd || c.week || 1}">
                        <div class="sp-card-top">
                          <span class="sp-grip" title="Træk over på en dato til venstre">⠿</span>
                          <span class="badge badge-warn">${escapeHtml(formatChecklistWeekSpanShort(c))}</span>
                          <span class="badge badge-info">${escapeHtml(c.category)}</span>
                        </div>
                        <div class="sp-card-title" style="margin-top:.25rem;">${escapeHtml(c.title)}</div>
                        ${
                          ordered.length > 0
                            ? `
                          <div class="sp-card-actions">
                            <select class="sp-quick-slot-sel sel-place-course-chk" data-cid="${escapeHtml(c.id)}" style="width:100%;max-width:none;">
                              <option value="">📌 Eller vælg dato her (${inSpan.length} i ugespænd)...</option>
                              ${ordered
                                .map((l) => {
                                  const wk = getIsoWeekNumber(l.date);
                                  const match = checklistItemMatchesWeek(c, wk);
                                  const emp = isLessonSlotEmpty(l);
                                  return `<option value="${escapeHtml(l.id)}">${match ? '★ ' : ''}U${wk} · ${formatDanishDate(l.date)} (${l.time})${emp ? ' — Ledig' : ' — ' + escapeHtml(l.title)}</option>`;
                                })
                                .join('')}
                            </select>
                          </div>
                        `
                            : `<div class="small muted" style="margin-top:.35rem;">Træk til venstre (opretter automatisk datoer fra skemaet)</div>`
                        }
                      </div>
                    `;
                          })
                          .join('')
                  }
                </div>
              `;
    }

    sidePanelHtml = `
              <aside class="course-side-panel">
                <div class="csp-tabs">
                  <button type="button" class="csp-tab ${activeSideTab === 'bench' ? 'active' : ''} bench-drop-zone" data-sp-tab="bench">
                    🪑 Bænken (${benchedLessons.length})
                  </button>
                  ${
                    refLessons.length > 0
                      ? `
                    <button type="button" class="csp-tab ${activeSideTab === 'archive' ? 'active' : ''}" data-sp-tab="archive">
                      📖 Sidste år (${refLessons.length})
                    </button>
                  `
                      : ''
                  }
                  ${
                    openTargetChk.length > 0 || activeSideTab === 'checklist'
                      ? `
                    <button type="button" class="csp-tab ${activeSideTab === 'checklist' ? 'active' : ''}" data-sp-tab="checklist">
                      👌 Tjekliste (${openTargetChk.length})
                    </button>
                  `
                      : ''
                  }
                  <button type="button" class="csp-close" id="btn-close-side-panel" title="Luk højre kolonne">✕</button>
                </div>
                ${tabBodyHtml}
              </aside>
            `;
  }

  return sidePanelHtml;
}

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   sem: any,
 *   offering: any,
 *   periodObj: any,
 *   refLessons: any,
 *   filterState: any,
 *   getFreshOffering: any,
 *   isLessonSlotEmpty: any,
 *   onRerenderDetail: any
 * }} ctx
 */
export function bindCourseSidePanelAndDragDrop({
  container,
  store,
  sem,
  offering,
  periodObj,
  refLessons,
  filterState,
  getFreshOffering,
  isLessonSlotEmpty,
  onRerenderDetail
}) {
  // === SIDEORDNET HØJRE KOLONNE (Bænken, Sidste års plan & Fagets Tjekliste) + DRAG & DROP ===
  const rerenderDetail = () => {
    flushAllPendingSaves();
    const freshOff = store.getSemester().offerings.find((o) => o.id === offering.id) || offering;
    onRerenderDetail(freshOff);
  };

  // Skift / åbn / luk sidepanel-faner med korrekt groupFilterKey
  container.querySelectorAll('.btn-toggle-sp').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.spTab;
      filterState.sidePanelTab = filterState.sidePanelTab === tab ? null : tab;
      rerenderDetail();
    });
  });

  container.querySelectorAll('.csp-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterState.sidePanelTab = btn.dataset.spTab;
      rerenderDetail();
    });
  });

  container.querySelector('#btn-close-side-panel')?.addEventListener('click', () => {
    filterState.sidePanelTab = null;
    rerenderDetail();
  });

  // Hurtig-opret ny idé direkte i Bænkens sidepanel
  container.querySelector('#sp-add-bench-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    flushAllPendingSaves();
    const inp = e.target.querySelector('input[name="title"]');
    const title = (inp?.value || '').trim();
    if (!title) return;
    const next = {
      id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      date: '',
      time: '',
      teacher: '',
      teachers: [],
      status: 'ide',
      title,
      content: '',
      songs: '',
      ubakPct: offering.ubakPct,
      benched: true,
      archived: false
    };
    await store.upsertLessons(
      offering.id,
      [...(getFreshOffering().lessons || []), next],
      `Tilføjede "${title}" på bænken`
    );
    showToast(`🪑 "${title}" tilføjet på Bænken`);
  });

  // Sørg for at faget har dato-slots (auto-generér fra skemaet hvis listen er helt tom)
  const ensureCourseDateSlots = () => {
    let curList = [...(getFreshOffering().lessons || [])];
    let activeSlots = curList
      .filter((l) => !l.archived && !l.benched)
      .sort(
        (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')
      );
    if (activeSlots.length === 0) {
      const gen = generateLessonsForOffering(sem, getFreshOffering());
      curList = [...curList, ...gen];
      activeSlots = gen;
    }
    const { lessonAlerts: curAlerts } = analyzeOfferingSchedule(
      sem,
      getFreshOffering(),
      activeSlots,
      periodObj
    );
    const activeNonCanc = activeSlots.filter((l) => !isLessonEffectivelyCancelled(l, curAlerts.get(l.id)));
    return { curList, activeNonCanc };
  };

  /**
   * Indsætter et emne på en allerede optaget dato med 1 af 3 sikre strategier:
   * - 'insert_shift': Indsætter emnet her og skubber det eksisterende emne (og sammenhængende emner) 1 aktiv dato frem til næste ledige hul!
   * - 'combine': Beholder dagens emne og kombinerer det nye emne på samme dato
   * - 'replace_to_bench': Sætter det nye emne ind på datoen og lægger dagens gamle emne trygt på Bænken
   */
  const executeTopicPlacementOnOccupiedSlot = async ({
    incomingTopic,
    removeBenchId = null,
    targetLid,
    strategy
  }) => {
    flushAllPendingSaves();
    let { curList, activeNonCanc } = ensureCourseDateSlots();
    if (removeBenchId) {
      curList = curList.filter((l) => l.id !== removeBenchId);
    }
    const targetSlot = curList.find((l) => l.id === targetLid);
    if (!targetSlot) return;

    if (strategy === 'combine') {
      const combTitle = [targetSlot.title, incomingTopic.title]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' + ');
      const combContent = [targetSlot.content, incomingTopic.content]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join('\n\n');
      const combSongs = [targetSlot.songs, incomingTopic.songs]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join('; ');
      const combLinks = [
        ...normalizeLessonLinks(targetSlot.links),
        ...normalizeLessonLinks(incomingTopic.links)
      ];
      const nextLessons = curList.map((l) =>
        l.id === targetLid
          ? {
              ...l,
              title: combTitle,
              content: combContent,
              songs: combSongs,
              links: combLinks
            }
          : l
      );
      await store.upsertLessons(
        offering.id,
        nextLessons,
        `Kombinerede "${incomingTopic.title}" på ${targetSlot.date}`
      );
      showToast(
        `➕ Kombinerede "${incomingTopic.title}" med dagens emne på ${formatDanishDate(targetSlot.date)}`
      );
      return;
    }

    if (strategy === 'replace_to_bench') {
      const rescued = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        title: targetSlot.title || 'Tidligere emne',
        content: targetSlot.content || '',
        songs: targetSlot.songs || '',
        links: normalizeLessonLinks(targetSlot.links),
        ubakPct: targetSlot.ubakPct ?? offering.ubakPct,
        status: targetSlot.status || 'ide',
        benched: true,
        archived: false
      };
      const nextLessons = [
        ...curList.map((l) =>
          l.id === targetLid
            ? {
                ...l,
                title: incomingTopic.title || '',
                content: incomingTopic.content || '',
                songs: incomingTopic.songs || '',
                links: normalizeLessonLinks(incomingTopic.links),
                ubakPct: incomingTopic.ubakPct ?? l.ubakPct,
                status: incomingTopic.status || 'ide'
              }
            : l
        ),
        rescued
      ];
      await store.upsertLessons(
        offering.id,
        nextLessons,
        `Erstattede emne på ${targetSlot.date} (gammelt lagt på bænken)`
      );
      showToast(
        `🪑 Satte "${incomingTopic.title}" på ${formatDanishDate(targetSlot.date)} — tidligere emne ligger på Bænken`
      );
      return;
    }

    // Standard / Anbefalet: 'insert_shift' (Indsæt her & skub eksisterende frem til næste ledige hul!)
    const startIdx = activeNonCanc.findIndex((l) => l.id === targetLid);
    if (startIdx === -1) return;

    // Find kæden fra startIdx frem til og med det FØRSTE tomme hul (så senere planlagte uger efter hullet ikke forskydes unødigt!)
    const tail = activeNonCanc.slice(startIdx);
    const firstEmptyIdx = tail.findIndex((l) => isLessonSlotEmpty(l));
    const chain = firstEmptyIdx !== -1 ? tail.slice(0, firstEmptyIdx + 1) : tail;

    const prevTopics = chain.map((l) => ({
      title: l.title || '',
      content: l.content || '',
      songs: l.songs || '',
      links: normalizeLessonLinks(l.links),
      ubakPct: l.ubakPct ?? offering.ubakPct,
      status: l.status || 'ide',
      checklistItemId: l.checklistItemId || null
    }));

    const updateById = new Map();
    updateById.set(chain[0].id, {
      title: incomingTopic.title || '',
      content: incomingTopic.content || '',
      songs: incomingTopic.songs || '',
      links: normalizeLessonLinks(incomingTopic.links),
      ubakPct: incomingTopic.ubakPct ?? offering.ubakPct,
      status: incomingTopic.status || 'ide',
      checklistItemId: null
    });
    for (let i = 1; i < chain.length; i++) {
      updateById.set(chain[i].id, prevTopics[i - 1]);
    }

    const extraBench = [];
    if (firstEmptyIdx === -1) {
      // Alle efterfølgende datoer var fulde -> det sidste skubbede emne lægges trygt på Bænken
      const overflow = prevTopics[prevTopics.length - 1];
      if ((overflow.title || '').trim() || (overflow.content || '').trim()) {
        extraBench.push({
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '',
          time: '',
          teacher: '',
          teachers: [],
          ...overflow,
          benched: true,
          archived: false
        });
      }
    }

    const nextLessons = [
      ...curList.map((l) => (updateById.has(l.id) ? { ...l, ...updateById.get(l.id) } : l)),
      ...extraBench
    ];
    await store.upsertLessons(
      offering.id,
      nextLessons,
      `Indsatte "${incomingTopic.title}" på ${targetSlot.date} og skubbede eksisterende frem`
    );
    showToast(
      extraBench.length
        ? `⤵ Indsat på ${formatDanishDate(targetSlot.date)} og skubbet frem (sidste emne gemt på Bænken 🪑)`
        : `⤵ Indsat på ${formatDanishDate(targetSlot.date)} — efterfølgende emner rykket 1 aktiv dato frem!`
    );
  };

  const openOccupiedSlotChoiceModal = ({ incomingTopic, removeBenchId = null, targetSlot }) => {
    const occModal = container.querySelector('#occupied-drop-modal');
    const occBody = container.querySelector('#occupied-drop-body');
    if (!occModal || !occBody) return;

    occBody.innerHTML = `
      <p class="small" style="margin-top:0;line-height:1.45;">
        På <strong>${escapeHtml(formatDanishDate(targetSlot.date))} (${escapeHtml(targetSlot.time)})</strong> ligger allerede:<br/>
        <span class="badge badge-warn" style="margin-top:4px;">${escapeHtml(targetSlot.title || '(Indhold uden titel)')}</span>
      </p>
      <p class="small" style="margin-bottom:.75rem;">
        Hvad vil du gøre med <strong>“${escapeHtml(incomingTopic.title || 'Nyt emne')}”</strong>, så du ikke ødelægger det planlagte?
      </p>
      <div style="display:flex;flex-direction:column;gap:.5rem;">
        <button type="button" class="btn btn-primary" id="btn-occ-shift" style="justify-content:flex-start;text-align:left;">
          ⤵ Indsæt her & skub “${escapeHtml((targetSlot.title || 'eksisterende').slice(0, 28))}” 1 aktiv dato frem (Anbefalet)
        </button>
        <button type="button" class="btn btn-outline" id="btn-occ-combine" style="justify-content:flex-start;text-align:left;">
          ➕ Kombinér begge emner på ${escapeHtml(formatDanishDate(targetSlot.date))}
        </button>
        <button type="button" class="btn btn-outline" id="btn-occ-bench" style="justify-content:flex-start;text-align:left;">
          🪑 Erstat på datoen & læg “${escapeHtml((targetSlot.title || 'eksisterende').slice(0, 28))}” på Bænken
        </button>
      </div>
    `;
    occModal.classList.remove('hidden');

    const closeOcc = () => occModal.classList.add('hidden');
    container.querySelector('#btn-close-occ-drop')?.addEventListener('click', closeOcc, { once: true });

    occBody.querySelector('#btn-occ-shift')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({
        incomingTopic,
        removeBenchId,
        targetLid: targetSlot.id,
        strategy: 'insert_shift'
      });
    });
    occBody.querySelector('#btn-occ-combine')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({
        incomingTopic,
        removeBenchId,
        targetLid: targetSlot.id,
        strategy: 'combine'
      });
    });
    occBody.querySelector('#btn-occ-bench')?.addEventListener('click', async () => {
      closeOcc();
      await executeTopicPlacementOnOccupiedSlot({
        incomingTopic,
        removeBenchId,
        targetLid: targetSlot.id,
        strategy: 'replace_to_bench'
      });
    });
  };

  // Placer et emne fra Sidste års plan på en specifik dato eller næste ledige
  const applyArchiveItemToSlot = async (ridx, explicitTargetLid = null) => {
    flushAllPendingSaves();
    const rl = refLessons[Number(ridx)];
    if (!rl) return;
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const targetSlot = explicitTargetLid
      ? curList.find((l) => l.id === explicitTargetLid)
      : activeNonCanc.find((l) => isLessonSlotEmpty(l));

    if (!targetSlot) {
      curList.push({
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        status: 'ide',
        title: rl.title || '',
        content: rl.content || '',
        songs: rl.songs || '',
        ubakPct: rl.ubakPct ?? offering.ubakPct,
        benched: true,
        archived: false
      });
      await store.upsertLessons(offering.id, curList, `Lagde "${rl.title}" på bænken`);
      showToast('Ingen ledige datoer tilbage — lagde emnet på Bænken 🪑');
      return;
    }

    const incomingTopic = {
      title: rl.title || '',
      content: rl.content || '',
      songs: rl.songs || '',
      ubakPct: rl.ubakPct ?? offering.ubakPct,
      status: 'ide'
    };

    // Hvis brugeren trak ind på en dato der ALLEREDE har et emne -> spørg i stedet for blindt at overskrive!
    if (!isLessonSlotEmpty(targetSlot)) {
      openOccupiedSlotChoiceModal({ incomingTopic, removeBenchId: null, targetSlot });
      return;
    }

    const updated = curList.map((l) =>
      l.id === targetSlot.id
        ? {
            ...l,
            title: incomingTopic.title,
            content: incomingTopic.content,
            songs: incomingTopic.songs || l.songs || '',
            ubakPct: incomingTopic.ubakPct
          }
        : l
    );
    await store.upsertLessons(
      offering.id,
      updated,
      `Satte "${rl.title}" fra sidste års plan ind på ${targetSlot.date}`
    );
    showToast(`✓ Satte "${rl.title}" ind på ${formatDanishDate(targetSlot.date)}`);
  };

  // Placer et emne fra Bænken på en specifik dato eller næste ledige
  const applyBenchItemToSlot = async (benchId, explicitTargetLid = null) => {
    flushAllPendingSaves();
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const benchItem = curList.find((l) => l.id === benchId && l.benched);
    if (!benchItem) return;

    const targetSlot = explicitTargetLid
      ? curList.find((l) => l.id === explicitTargetLid)
      : activeNonCanc.find((l) => isLessonSlotEmpty(l));

    if (!targetSlot) {
      showToast('Ingen ledige datoer i planen — klik evt. + Tilføj dato-gang eller træk direkte på en dato.');
      return;
    }

    if (!isLessonSlotEmpty(targetSlot)) {
      openOccupiedSlotChoiceModal({
        incomingTopic: {
          title: benchItem.title || '',
          content: benchItem.content || '',
          songs: benchItem.songs || '',
          links: normalizeLessonLinks(benchItem.links),
          ubakPct: benchItem.ubakPct ?? offering.ubakPct,
          status: benchItem.status || 'ide'
        },
        removeBenchId: benchId,
        targetSlot
      });
      return;
    }

    const nextLessons = curList
      .filter((l) => l.id !== benchId)
      .map((l) =>
        l.id === targetSlot.id
          ? {
              ...l,
              title: benchItem.title,
              content: benchItem.content || '',
              songs: benchItem.songs || '',
              links: normalizeLessonLinks(benchItem.links),
              ubakPct: benchItem.ubakPct ?? offering.ubakPct,
              status: benchItem.status || 'ide'
            }
          : l
      );

    await store.upsertLessons(
      offering.id,
      nextLessons,
      `Satte "${benchItem.title}" fra bænken ind på ${targetSlot.date}`
    );
    showToast(`✓ "${benchItem.title}" sat ind på ${formatDanishDate(targetSlot.date)}`);
  };

  container.querySelectorAll('.btn-bench-to-next').forEach((btn) => {
    btn.addEventListener('click', () => applyBenchItemToSlot(btn.dataset.bid, null));
  });
  container.querySelectorAll('.sel-bench-to-slot').forEach((sel) => {
    sel.addEventListener('change', () => {
      if (sel.value) applyBenchItemToSlot(sel.dataset.bid, sel.value);
    });
  });

  container.querySelectorAll('.btn-use-ref-bench').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const rl = refLessons[Number(btn.dataset.ridx)];
      if (!rl) return;
      const curList = getFreshOffering().lessons || [];
      const benchItem = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        status: 'ide',
        title: rl.title || '',
        content: rl.content || '',
        songs: rl.songs || '',
        ubakPct: rl.ubakPct ?? offering.ubakPct,
        benched: true,
        archived: false
      };
      await store.upsertLessons(
        offering.id,
        [...curList, benchItem],
        `Lagde "${rl.title}" fra sidste års plan på bænken`
      );
      showToast(`🪑 Lagde "${rl.title}" på Bænken`);
    });
  });

  container.querySelectorAll('.btn-use-ref-next').forEach((btn) => {
    btn.addEventListener('click', () => applyArchiveItemToSlot(btn.dataset.ridx, null));
  });

  container.querySelector('#sel-archive-source')?.addEventListener('change', (e) => {
    filterState.archiveSourceId = e.target.value;
    rerenderDetail();
  });

  container.querySelector('#btn-archive-fill-all')?.addEventListener('click', async () => {
    flushAllPendingSaves();
    const { curList, activeNonCanc } = ensureCourseDateSlots();
    const emptySlots = activeNonCanc.filter((l) => isLessonSlotEmpty(l));
    if (emptySlots.length === 0) {
      showToast('Alle aktive datoer har allerede et emne.');
      return;
    }
    const count = Math.min(emptySlots.length, refLessons.length);
    const ok = confirm(
      `Vil du sætte ${count} emner fra sidste års plan ind i rækkefølge på årets ${emptySlots.length} ledige datoer?\n\n(Eksisterende udfyldte datoer røres ikke).`
    );
    if (!ok) return;

    const fillMap = new Map();
    for (let i = 0; i < count; i++) fillMap.set(emptySlots[i].id, refLessons[i]);
    const updated = curList.map((l) => {
      const rl = fillMap.get(l.id);
      return rl
        ? { ...l, title: rl.title || '', content: rl.content || '', ubakPct: rl.ubakPct ?? l.ubakPct }
        : l;
    });
    await store.upsertLessons(offering.id, updated, `🔒 Før fyld af ${count} emner fra sidste års plan`, {
      pinSnapshot: true
    });
    showToast(`✓ Fyldte ${count} emner fra sidste års plan ind på årets datoer!`);
  });

  container.querySelectorAll('.sel-place-course-chk').forEach((sel) => {
    sel.addEventListener('change', async () => {
      flushAllPendingSaves();
      const cid = sel.dataset.cid;
      const lid = sel.value;
      if (!cid || !lid) return;
      const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
      const res = await store.placeChecklistItemOnLesson(cid, offering.id, lid, defRole);
      if (res) {
        showToast(
          `👌 Satte "${res.chk.title}" ind på ${formatDanishDate(res.lesson.date)} og krydsede tjeklisten af!`
        );
      }
    });
  });

  // === HTML5 DRAG & DROP MELLEM HØJRE KOLONNE, DATO-KORT & BÆNKEN ===
  const clearCourseDragHighlights = () => {
    activeCourseDrag = null;
    container
      .querySelectorAll('.is-drop-over, .is-drop-over-occupied, .is-span-recommended, .is-dragging-card')
      .forEach((el) => {
        el.classList.remove(
          'is-drop-over',
          'is-drop-over-occupied',
          'is-span-recommended',
          'is-dragging-card'
        );
      });
  };

  const readDragPayload = (e) => {
    if (activeCourseDrag) return activeCourseDrag;
    try {
      return JSON.parse(e.dataTransfer.getData('text/plain'));
    } catch {
      return null;
    }
  };

  container.querySelectorAll('.sp-drag-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('button, select, input, textarea')) {
        e.preventDefault();
        return;
      }
      const kind = card.dataset.dragKind;
      const payload = {
        kind,
        ridx: card.dataset.ridx !== undefined ? Number(card.dataset.ridx) : null,
        benchId: card.dataset.bid || null,
        checklistId: card.dataset.cid || null,
        wStart: card.dataset.wstart ? Number(card.dataset.wstart) : null,
        wEnd: card.dataset.wend ? Number(card.dataset.wend) : null
      };
      activeCourseDrag = payload;
      card.classList.add('is-dragging-card');
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));

      if (kind === 'checklist' && payload.wStart) {
        container.querySelectorAll('.lesson-drop-target').forEach((row) => {
          const wk = Number(row.dataset.wk || 0);
          if (wk >= payload.wStart && wk <= (payload.wEnd || payload.wStart)) {
            row.classList.add('is-span-recommended');
          }
        });
      }
    });
    card.addEventListener('dragend', clearCourseDragHighlights);
  });

  container.querySelectorAll('.les-drag-handle').forEach((grip) => {
    grip.addEventListener('click', (e) => e.stopPropagation());
    grip.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      flushAllPendingSaves();
      const lid = grip.dataset.dragLid;
      const payload = { kind: 'lesson', srcLid: lid };
      activeCourseDrag = payload;
      grip.closest('.lcard3')?.classList.add('is-dragging-card');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    });
    grip.addEventListener('dragend', clearCourseDragHighlights);
  });

  container.querySelectorAll('.lesson-drop-target').forEach((row) => {
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      const occupied = !row.classList.contains('is-empty-slot');
      row.classList.toggle('is-drop-over-occupied', occupied);
      row.classList.toggle('is-drop-over', !occupied);
    });
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget)) {
        row.classList.remove('is-drop-over', 'is-drop-over-occupied');
      }
    });
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;
      const targetLid = row.dataset.lid;

      if (payload.kind === 'archive' && payload.ridx !== null) {
        await applyArchiveItemToSlot(payload.ridx, targetLid);
      } else if (payload.kind === 'bench' && payload.benchId) {
        await applyBenchItemToSlot(payload.benchId, targetLid);
      } else if (payload.kind === 'checklist' && payload.checklistId) {
        flushAllPendingSaves();
        const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
        const res = await store.placeChecklistItemOnLesson(
          payload.checklistId,
          offering.id,
          targetLid,
          defRole
        );
        if (res) {
          showToast(
            `👌 Satte "${res.chk.title}" på ${formatDanishDate(res.lesson.date)} og krydsede tjeklisten af!`
          );
        }
      } else if (payload.kind === 'lesson' && payload.srcLid && payload.srcLid !== targetLid) {
        flushAllPendingSaves();
        const curList = getFreshOffering().lessons || [];
        const src = curList.find((l) => l.id === payload.srcLid);
        const tgt = curList.find((l) => l.id === targetLid);
        if (!src || !tgt) return;
        const srcTopic = {
          title: src.title || '',
          content: src.content || '',
          songs: src.songs || '',
          links: normalizeLessonLinks(src.links),
          ubakPct: src.ubakPct ?? offering.ubakPct,
          status: src.status || 'ide',
          checklistItemId: src.checklistItemId || null
        };
        const tgtTopic = {
          title: tgt.title || '',
          content: tgt.content || '',
          songs: tgt.songs || '',
          links: normalizeLessonLinks(tgt.links),
          ubakPct: tgt.ubakPct ?? offering.ubakPct,
          status: tgt.status || 'ide',
          checklistItemId: tgt.checklistItemId || null
        };
        const nextLessons = curList.map((l) => {
          if (l.id === payload.srcLid) return { ...l, ...tgtTopic };
          if (l.id === targetLid) return { ...l, ...srcTopic };
          return l;
        });
        await store.upsertLessons(
          offering.id,
          nextLessons,
          `Flyttede/byttede emne mellem ${src.date} og ${tgt.date}`
        );
        showToast(
          isLessonSlotEmpty(tgt)
            ? `✓ Emne flyttet til ${formatDanishDate(tgt.date)}`
            : `⇄ Byttede emner mellem ${formatDanishDate(src.date)} og ${formatDanishDate(tgt.date)}`
        );
      }
    });
  });

  container.querySelectorAll('.empty-lesson-dropzone').forEach((zone) => {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('is-drop-over');
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-drop-over');
    });
    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;
      if (payload.kind === 'archive' && payload.ridx !== null) {
        await applyArchiveItemToSlot(payload.ridx, null);
      } else if (payload.kind === 'bench' && payload.benchId) {
        await applyBenchItemToSlot(payload.benchId, null);
      } else if (payload.kind === 'checklist' && payload.checklistId) {
        const { curList, activeNonCanc } = ensureCourseDateSlots();
        if (activeNonCanc.length === 0) {
          showToast('Kunne ikke finde skemadatoer for faget.');
          return;
        }
        await store.upsertLessons(offering.id, curList, 'Auto-genererede skemadatoer');
        const defRole = /fællesmøde|teammøde/i.test(offering.title || '') ? 'orientation' : 'topic';
        const res = await store.placeChecklistItemOnLesson(
          payload.checklistId,
          offering.id,
          activeNonCanc[0].id,
          defRole
        );
        if (res)
          showToast(
            `👌 Oprettede datoer og satte "${res.chk.title}" på ${formatDanishDate(res.lesson.date)}!`
          );
      }
    });
  });

  container.querySelectorAll('.bench-drop-zone').forEach((bZone) => {
    bZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      bZone.classList.add('is-drop-over');
    });
    bZone.addEventListener('dragleave', (e) => {
      if (!bZone.contains(e.relatedTarget)) bZone.classList.remove('is-drop-over');
    });
    bZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const payload = readDragPayload(e);
      clearCourseDragHighlights();
      if (!payload) return;

      if (payload.kind === 'lesson' && payload.srcLid) {
        flushAllPendingSaves();
        const curList = getFreshOffering().lessons || [];
        const src = curList.find((l) => l.id === payload.srcLid);
        if (!src || isLessonSlotEmpty(src)) return;
        const benchTopic = {
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '',
          time: '',
          teacher: '',
          teachers: [],
          title: src.title || 'Uden titel',
          content: src.content || '',
          songs: src.songs || '',
          ubakPct: src.ubakPct ?? offering.ubakPct,
          status: src.status || 'ide',
          benched: true,
          archived: false
        };
        const nextLessons = [
          ...curList.map((l) =>
            l.id === payload.srcLid
              ? {
                  ...l,
                  title: '',
                  content: '',
                  songs: '',
                  links: [],
                  status: 'ide',
                  ubakPct: offering.ubakPct
                }
              : l
          ),
          benchTopic
        ];
        await store.upsertLessons(
          offering.id,
          nextLessons,
          `Lagde "${benchTopic.title}" på bænken via træk-og-slip`
        );
        showToast(`🪑 "${benchTopic.title}" lagt på Bænken (datoen står nu ledig)`);
      } else if (payload.kind === 'archive' && payload.ridx !== null) {
        flushAllPendingSaves();
        const rl = refLessons[Number(payload.ridx)];
        if (!rl) return;
        const curList = getFreshOffering().lessons || [];
        const benchItem = {
          id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          date: '',
          time: '',
          teacher: '',
          teachers: [],
          status: 'ide',
          title: rl.title || '',
          content: rl.content || '',
          songs: rl.songs || '',
          ubakPct: rl.ubakPct ?? offering.ubakPct,
          benched: true,
          archived: false
        };
        await store.upsertLessons(
          offering.id,
          [...curList, benchItem],
          `Kopierede "${rl.title}" fra sidste års plan til bænken`
        );
        showToast(`🪑 Kopierede "${rl.title}" til Bænken`);
      }
    });
  });
}
