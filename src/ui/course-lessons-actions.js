/**
 * Læse-/redigeringsfiltre, fold-styring, aflysning, auto-datoer, Bænken og dagsordenspunkter udskilt fra src/ui/courses.js.
 */
import { formatDanishDate, generateLessonsForOffering } from '../domain/calendar-engine.js';
import { isLessonSlotEmpty, normalizeLessonLinks, STATUS_CYCLE } from './course-lessons-toolbar.js';
import { setCourseLessonLayoutPref } from './course-section-prefs.js';
import { flushAllPendingSaves } from './flush-queue.js';
import { selectSpecialWeekInView } from './special-weeks.js';
import { showToast, showUndoToast } from './utils.js';

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   sem: any,
 *   offering: any,
 *   activeLessons: any,
 *   filterState: any,
 *   getFreshOffering: any,
 *   getFlushedLessons: any,
 *   onRerenderDetail: any
 * }} ctx
 */
export function bindCourseLessonsActions({
  container,
  store,
  sem,
  offering,
  activeLessons,
  filterState,
  getFreshOffering,
  getFlushedLessons,
  onRerenderDetail
}) {
  // Skift mellem Liste og Ugerækker (gemmes pr. bruger)
  container.querySelectorAll('[data-les-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const nextLayout =
        /** @type {HTMLElement} */ (btn).dataset.lesLayout === 'week_matrix' ? 'week_matrix' : 'list';
      setCourseLessonLayoutPref(store.currentUser?.id, offering.id, nextLayout);
      onRerenderDetail(getFreshOffering());
    });
  });

  // Skift mellem Læsetilstand (mobil-venlig) og fuld Redigeringstilstand
  container.querySelectorAll('[data-les-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      flushAllPendingSaves();
      const targetMode = /** @type {HTMLElement} */ (btn).dataset.lesMode;
      filterState.lessonModePref = targetMode === 'read' ? 'read' : 'edit';
      onRerenderDetail(getFreshOffering());
    });
  });

  // Læsetilstand-filtre (Kommende / Alle / Kun med indhold)
  container.querySelectorAll('[data-lookup-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextF = /** @type {HTMLElement} */ (btn).dataset.lookupFilter;
      if (nextF === 'upcoming' || nextF === 'all' || nextF === 'filled') {
        filterState.lessonLookupFilter = nextF;
        onRerenderDetail(getFreshOffering());
      }
    });
  });

  container.querySelector('#btn-show-past-lessons')?.addEventListener('click', () => {
    filterState.lessonLookupFilter = 'all';
    onRerenderDetail(getFreshOffering());
  });

  const scrollToLessonCard = (targetLid) => {
    if (!targetLid) return;
    const card = container.querySelector(`[data-lid="${CSS.escape(targetLid)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('mcal-row-flash');
      setTimeout(() => card.classList.remove('mcal-row-flash'), 1400);
    }
  };

  container.querySelector('#btn-jump-focus-lesson')?.addEventListener('click', (e) => {
    const targetLid = /** @type {HTMLElement} */ (e.currentTarget).dataset.targetLid;
    if (!targetLid) return;
    if (!container.querySelector(`[data-lid="${CSS.escape(targetLid)}"]`)) {
      filterState.lessonLookupFilter = 'all';
      filterState.focusLessonId = targetLid;
      onRerenderDetail(getFreshOffering());
      return;
    }
    scrollToLessonCard(targetLid);
  });

  container.querySelectorAll('.btn-read-quick-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const editLid = /** @type {HTMLElement} */ (btn).dataset.editLid;
      filterState.lessonModePref = 'edit';
      filterState.lessonLookupFilter = 'all';
      filterState.focusLessonId = editLid || null;
      if (editLid) filterState.explicitCollapsedMap.set(editLid, false);
      onRerenderDetail(getFreshOffering());
    });
  });

  if (filterState.focusLessonId) {
    const pendingLid = filterState.focusLessonId;
    filterState.focusLessonId = null;
    setTimeout(() => scrollToLessonCard(pendingLid), 70);
  }

  container.querySelector('#btn-toggle-fold-all')?.addEventListener('click', (e) => {
    filterState.allCollapsed = !filterState.allCollapsed;
    filterState.explicitCollapsedMap.clear();
    container.querySelectorAll('.lcard3').forEach((c) => {
      if (filterState.allCollapsed) {
        c.classList.add('is-collapsed');
      } else {
        c.classList.toggle('is-collapsed', c.classList.contains('is-cancelled-day'));
      }
    });
    e.currentTarget.textContent = filterState.allCollapsed ? '▦ Åbn alle' : '▤ Fold alle';
  });

  container.querySelectorAll('.btn-toggle-daycard-meta').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const row = btn.closest('.lesson-row');
      const drawer = row?.querySelector('.daycard-meta-drawer');
      drawer?.classList.toggle('hidden');
    });
  });

  container.querySelectorAll('.daycard-desc-inp').forEach((ta) => {
    ta.addEventListener('focus', () => {
      if (ta.rows < 2) ta.rows = 2;
    });
    ta.addEventListener('blur', () => {
      if (!ta.value.trim()) ta.rows = 1;
    });
  });

  container.querySelectorAll('[data-toggle-lid]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const lid = el.dataset.toggleLid;
      const card = container.querySelector(`.lcard3[data-lid="${lid}"]`);
      if (!card) return;
      const nextCollapsed = !card.classList.contains('is-collapsed');
      filterState.explicitCollapsedMap.set(lid, nextCollapsed);
      card.classList.toggle('is-collapsed', nextCollapsed);
    });
  });

  container.querySelectorAll('.btn-toggle-cancel-day').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const curLessons = getFreshOffering().lessons || [];
      const target = curLessons.find((l) => l.id === lid);
      if (!target) return;
      const nextCancelled = !target.cancelled;
      filterState.explicitCollapsedMap.delete(lid);
      const nextLessons = curLessons.map((l) => (l.id === lid ? { ...l, cancelled: nextCancelled } : l));
      await store.upsertLessons(
        offering.id,
        nextLessons,
        nextCancelled ? `Markerede ${target.date} som aflyst` : `Genaktiverede ${target.date}`
      );
      showToast(
        nextCancelled
          ? `🚫 ${formatDanishDate(target.date)} er markeret som aflyst`
          : `✓ ${formatDanishDate(target.date)} er aktiv igen`
      );
    });
  });

  // Overstyr automatisk skema-aflysning ("Gennemfør undervisning alligevel")
  container.querySelectorAll('.btn-toggle-ignore-autocancel').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const target = getFlushedLessons().find((l) => l.id === lid);
      if (!target) return;
      const nextIgnore = !target.ignoreAutoCancel;
      const nextLessons = getFlushedLessons().map((l) =>
        l.id === lid ? { ...l, ignoreAutoCancel: nextIgnore } : l
      );
      await store.upsertLessons(
        offering.id,
        nextLessons,
        nextIgnore ? 'Valgte at gennemføre trods skema-aflysning' : 'Følger skema-aflysning igen'
      );
      showToast(nextIgnore ? 'Dagen er sat som aktiv trods skemaændring' : 'Følger skemaets aflysning igen');
    });
  });

  container.querySelector('#chk-show-special-weeks')?.addEventListener('change', (e) => {
    filterState.showSpecialInLessons = e.target.checked;
    onRerenderDetail(offering);
  });

  // 1-klik Status-skift
  container.querySelectorAll('.btn-cycle-status').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const nextLessons = getFlushedLessons().map((l) => {
        if (l.id !== lid) return l;
        const idx = STATUS_CYCLE.indexOf(l.status || 'ide');
        const nextSt = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
        return { ...l, status: nextSt };
      });
      await store.upsertLessons(offering.id, nextLessons, 'Opdaterede bekræftelsesstatus');
    });
  });

  container.querySelector('#btn-autogen-lessons')?.addEventListener('click', async () => {
    const newOnes = generateLessonsForOffering(sem, offering);
    if (newOnes.length === 0) {
      showToast('Alle skemaets datoer for dette fag findes allerede i planen.');
      return;
    }
    await store.upsertLessons(
      offering.id,
      [...getFlushedLessons(), ...newOnes],
      `Auto-genererede ${newOnes.length} lektionsdatoer`
    );
    showToast(`Tilføjede ${newOnes.length} datoer fra skemaet!`);
  });

  // Ryd & opdatér tomme datoer fra skemaet (bevarer ALLE udfyldte emner, manuelt aflyste dage og hele bænken!)
  const refreshEmptyDatesFromSchedule = async () => {
    const kept = getFlushedLessons().filter(
      (l) => l.archived || l.benched || l.cancelled || !isLessonSlotEmpty(l)
    );
    const tempOffering = { ...offering, lessons: kept };
    const freshSlots = generateLessonsForOffering(sem, tempOffering);
    await store.upsertLessons(
      offering.id,
      [...kept, ...freshSlots],
      '🔒 Før ryd & opdatér tomme datoer fra skema',
      { pinSnapshot: true }
    );
    showToast(
      `Opdaterede datoer ud fra skemaet (${freshSlots.length} tomme skemadatoer + ${kept.filter((k) => !k.archived && !k.benched).length} udfyldte/låste)`
    );
  };

  container
    .querySelector('#btn-refresh-empty-dates')
    ?.addEventListener('click', refreshEmptyDatesFromSchedule);
  container
    .querySelector('#btn-refresh-empty-dates-top')
    ?.addEventListener('click', refreshEmptyDatesFromSchedule);

  // 🪑 BÆNKEN: Læg KUN emnet (+ sange) på bænken og lad datoen blive stående!
  container.querySelectorAll('.btn-bench-lesson').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lid = btn.dataset.lid;
      const src = getFlushedLessons().find((l) => l.id === lid);
      if (!src) return;
      if (isLessonSlotEmpty(src)) {
        showToast('Datoen er allerede tom — der er intet emne at lægge på bænken.');
        return;
      }

      const benchTopic = {
        id: `bench-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        date: '',
        time: '',
        teacher: '',
        teachers: [],
        title: src.title || 'Uden titel',
        content: src.content || '',
        songs: src.songs || '',
        links: normalizeLessonLinks(src.links),
        ubakPct: src.ubakPct ?? offering.ubakPct,
        status: src.status || 'ide',
        benched: true,
        archived: false
      };

      const nextLessons = [
        ...getFlushedLessons().map((l) =>
          l.id === lid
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
        `Lagde emnet "${benchTopic.title}" på bænken (datoen ${src.date} står tilbage)`
      );
      showToast(`"${benchTopic.title}" lagt på bænken 🪑`);
    });
  });

  container.querySelector('#btn-add-bench')?.addEventListener('click', async () => {
    const title = prompt('Titel på nyt undervisningsemne til bænken:');
    if (!title || !title.trim()) return;
    filterState.sidePanelTab = 'bench';
    const next = {
      id: `bench-${Date.now()}`,
      date: '',
      time: '',
      teacher: '',
      teachers: [],
      status: 'ide',
      title: title.trim(),
      content: '',
      songs: '',
      ubakPct: offering.ubakPct,
      benched: true,
      archived: false
    };
    await store.upsertLessons(
      offering.id,
      [...getFlushedLessons(), next],
      `Tilføjede "${title.trim()}" på bænken`
    );
    showToast('Emne tilføjet på bænken 🪑');
  });

  container.querySelectorAll('.btn-del-bench').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const lid = btn.dataset.lid;
      const curList = getFreshOffering().lessons || [];
      const targetLes = curList.find((l) => l.id === lid);
      const trash = targetLes
        ? store.recordCustomSemesterTrash('lesson', targetLes.title || 'Bænk-emne', offering.title, {
            offeringId: offering.id,
            lessonId: lid,
            lessonSnapshot: targetLes
          })
        : null;
      const nextLessons = curList.map((l) => (l.id === lid ? { ...l, archived: true, benched: false } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Arkiverede emne fra bænken');
      showUndoToast('🗑 Emne fjernet fra bænken', trash ? () => store.restoreTrashItem(trash.id) : null);
    });
  });

  container.querySelector('#btn-add-lesson')?.addEventListener('click', async () => {
    const lastDate = activeLessons.length ? activeLessons[activeLessons.length - 1].date : sem.startDate;
    const next = {
      id: `les-${Date.now()}`,
      date: lastDate,
      time: '10:20-11:50',
      teacher: (offering.teachers && offering.teachers[0]) || '',
      teachers: offering.teachers ? [offering.teachers[0]] : [],
      status: 'ide',
      title: '',
      content: '',
      songs: '',
      cancelled: false,
      cancelReason: '',
      ubakPct: offering.ubakPct,
      archived: false
    };
    await store.upsertLessons(offering.id, [...getFlushedLessons(), next], 'Tilføjede ny dato-gang');
  });

  container.querySelectorAll('.btn-del-lesson').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      flushAllPendingSaves();
      const lid = e.target.closest('.lesson-row').dataset.lid;
      const curList = getFreshOffering().lessons || [];
      const targetLes = curList.find((l) => l.id === lid);
      const trash = targetLes
        ? store.recordCustomSemesterTrash(
            'lesson',
            targetLes.title || targetLes.date || 'Dato-gang',
            `${offering.title} (${targetLes.date || ''})`,
            { offeringId: offering.id, lessonId: lid, lessonSnapshot: targetLes }
          )
        : null;
      const nextLessons = curList.map((l) => (l.id === lid ? { ...l, archived: true } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Fjernede/arkiverede en dato-gang');
      showUndoToast(
        '🗑 Dato-gang fjernet (kan gendannes)',
        trash ? () => store.restoreTrashItem(trash.id) : null
      );
    });
  });

  container.querySelectorAll('.btn-restore-lesson').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      const lid = e.target.dataset.lid;
      const nextLessons = getFlushedLessons().map((l) => (l.id === lid ? { ...l, archived: false } : l));
      await store.upsertLessons(offering.id, nextLessons, 'Gendannede arkiveret lektion');
      showToast('Gendannet');
    });
  });

  // Bind Dagsordens-/Orienteringspunkter på lektioner (`agendaItems`)
  container.querySelectorAll('.btn-add-agenda-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      const txt = prompt('Nyt punkt på dagsordenen / orientering (overtager ikke mødets hovedemne):');
      if (!txt || !txt.trim()) return;
      await store.addLessonAgendaItem(offering.id, btn.dataset.lid, txt.trim());
      showToast('📢 Punkt føjet til dagsordenen');
    });
  });
  container.querySelectorAll('.btn-del-agenda-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      flushAllPendingSaves();
      await store.removeLessonAgendaItem(offering.id, btn.dataset.lid, btn.dataset.agid);
      showToast('Punkt fjernet fra dagsordenen');
    });
  });

  container.querySelectorAll('.btn-jump-leadup').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.lkind === 'special') {
        selectSpecialWeekInView(btn.dataset.lid);
        window.dispatchEvent(new CustomEvent('vih:navigate', { detail: { view: 'special' } }));
      } else {
        const gMap = {
          idraet_b1: 'idraet',
          idraet_b2: 'idraet',
          kompetence: 'kompetence',
          inspiration: 'inspiration',
          dgl: 'dgl',
          faelles: 'faelles'
        };
        window.dispatchEvent(
          new CustomEvent('vih:navigate', {
            detail: { view: gMap[btn.dataset.lgrp] || 'faelles', sub: btn.dataset.lid }
          })
        );
      }
    });
  });
}
