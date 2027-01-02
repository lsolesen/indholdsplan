/**
 * Kirurgisk lektions-autogem (dirtyLessonIds), inline UBAK-redigering, sanglog-DOM, links og initial-chips udskilt fra src/ui/courses.js.
 */
import { parseSongsList } from '../data/songbook-service.js';
import { formatDanishDate, getDanishWeekdayShort, getIsoWeekNumber } from '../domain/calendar-engine.js';
import { calculateLessonPlanWeightedUbak } from '../domain/lesson-ubak.js';
import { formatCourseUserDisplay as formatUserDisplay } from './course-history-modal.js';
import { normalizeLessonLinks, renderLessonLinksChipsHtml } from './course-lessons-toolbar.js';
import { flushAllPendingSaves, registerPendingFlush } from './flush-queue.js';
import { deriveLinkLabel } from './links-helper.js';
import { bindMultiSongPickers } from './song-picker.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   offering: any,
 *   tMap: any,
 *   getFreshOffering: any,
 *   onRerenderDetail: any
 * }} ctx
 */
export function bindCourseLessonsAutosaveAndInlineUi({
  container,
  store,
  offering,
  tMap,
  getFreshOffering,
  onRerenderDetail
}) {
  // Auto-gem lektioner + live opdatering af summary & sanglog (kun rækker markeret i dirtyLessonIds overskrives!)
  let lesTimer = null;
  let lesDirty = false;
  /** @type {Set<string>} */
  const dirtyLessonIds = new Set();
  const markLessonRowDirty = (rowEl) => {
    lesDirty = true;
    const lid = rowEl instanceof HTMLElement ? rowEl.dataset.lid : '';
    if (lid) dirtyLessonIds.add(lid);
  };

  const refreshBottomSonglogDom = () => {
    const chipsBox = container.querySelector('#course-songlog-chips');
    const countSpan = container.querySelector('#course-songlog-count');
    if (!chipsBox || !countSpan) return;
    const items = [];
    container.querySelectorAll('.lesson-row:not(.is-cancelled-day)').forEach((row) => {
      const dVal = row.querySelector('.les-date')?.value || '';
      const wk = getIsoWeekNumber(dVal);
      const sVal = row.querySelector('.les-songs')?.value || '';
      parseSongsList(sVal).forEach((song) => items.push({ date: dVal, week: wk, song }));
    });
    countSpan.textContent = String(items.length);
    chipsBox.innerHTML =
      items.length > 0
        ? items
            .map(
              (s) =>
                `<span class="chip" style="background:#fef9c3;color:#854d0e;"><strong>U${s.week}</strong> (${escapeHtml((s.date || '').slice(5))}): ${escapeHtml(s.song)}</span>`
            )
            .join('')
        : '<span class="small muted">Ingen sange tilføjet på aktive dage endnu.</span>';
  };

  const syncCardSummaryDom = (row) => {
    const dVal = row.querySelector('.les-date')?.value || '';
    const tVal = row.querySelector('.les-time')?.value || '';
    const titleVal = row.querySelector('.les-title')?.value?.trim() || '';
    const contentVal = row.querySelector('.les-content')?.value?.trim() || '';
    const songsVal = row.querySelector('.les-songs')?.value || '';
    let linksArr = [];
    try {
      linksArr = normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]'));
    } catch {
      linksArr = [];
    }
    const ubakInpEl = row.querySelector('.les-ubak');
    const rawUbakVal = ubakInpEl instanceof HTMLInputElement ? ubakInpEl.value.trim() : '';
    const ubakVal =
      rawUbakVal !== '' && !Number.isNaN(Number(rawUbakVal))
        ? Math.max(0, Math.min(100, Number(rawUbakVal)))
        : Number(offering.ubakPct || 0);
    const wk = getIsoWeekNumber(dVal);

    const wkBadgeEl = row.querySelector('.les-wk-badge');
    if (wkBadgeEl) wkBadgeEl.textContent = wk ? `U${wk}` : '—';
    const sumWkEl = row.querySelector('.sum-wk');
    if (sumWkEl) sumWkEl.textContent = wk ? `U${wk}` : '—';
    const wdPillEl = row.querySelector('.les-weekday-pill');
    if (wdPillEl) wdPillEl.textContent = getDanishWeekdayShort(dVal);
    const sumDtEl = row.querySelector('.sum-dt');
    if (sumDtEl) sumDtEl.textContent = `${formatDanishDate(dVal)} · ${tVal}`;
    const dtTxtEl = row.querySelector('.daycard-dt-txt');
    const tmTxtEl = row.querySelector('.daycard-time-txt');
    if (dtTxtEl) dtTxtEl.textContent = formatDanishDate(dVal);
    if (tmTxtEl) tmTxtEl.textContent = tVal;

    if (!row.classList.contains('is-cancelled-day')) {
      const sumTitle = row.querySelector('.sum-title');
      const emptyNow =
        !titleVal && !contentVal && parseSongsList(songsVal).length === 0 && linksArr.length === 0;
      const sumLinksBadge = row.querySelector('.sum-links-badge');
      if (sumLinksBadge) {
        sumLinksBadge.textContent = `🔗 ${linksArr.length}`;
        sumLinksBadge.classList.toggle('hidden', linksArr.length === 0);
      }
      row.classList.toggle('is-empty-slot', emptyNow);
      if (sumTitle) {
        sumTitle.textContent = emptyNow
          ? '— Tom undervisningsgang (intet emne valgt endnu) —'
          : titleVal || '(Uden overskrift)';
        sumTitle.classList.toggle('is-empty', emptyNow);
      }
      const sumUbak = row.querySelector('.sum-ubak');
      if (sumUbak) sumUbak.textContent = `${ubakVal}% UBAK`;
      const dcUbak = row.querySelector('.daycard-ubak-pill');
      if (dcUbak) dcUbak.textContent = `${ubakVal}% UBAK`;
    }
    refreshWeightedUbakBarDom();
  };

  const refreshWeightedUbakBarDom = () => {
    const bar = container.querySelector('#lesson-weighted-ubak-bar');
    if (!bar) return;
    const minUbak = Number(bar.dataset.minUbak || 0);
    const defUbak = Number(bar.dataset.defaultUbak || 0);
    const liveLessons = [];
    container.querySelectorAll('.lesson-row:not(.is-cancelled-day)').forEach((r) => {
      let lLinks = [];
      try {
        lLinks = normalizeLessonLinks(JSON.parse(r.querySelector('.les-links-data')?.value || '[]'));
      } catch {
        lLinks = [];
      }
      liveLessons.push({
        id: r.dataset.lid,
        time: r.querySelector('.les-time')?.value || '',
        ubakPct: Number(r.querySelector('.les-ubak')?.value ?? defUbak),
        title: r.querySelector('.les-title')?.value || '',
        content: r.querySelector('.les-content')?.value || '',
        ...(r.querySelector('.les-teacher-note')
          ? { teacherNote: r.querySelector('.les-teacher-note').value }
          : {}),
        songs: r.querySelector('.les-songs')?.value || '',
        links: lLinks
      });
    });
    const res = calculateLessonPlanWeightedUbak(liveLessons, { defaultUbakPct: defUbak });
    const fmtDa = (v) =>
      Number(v || 0)
        .toFixed(1)
        .replace('.', ',');
    const pctEl = bar.querySelector('#lwu-all-pct');
    const badgeEl = bar.querySelector('#lwu-min-badge');
    const hrsEl = bar.querySelector('#lwu-all-hours');
    const filledEl = bar.querySelector('#lwu-filled-split');
    const ok = res.weightedUbakPct >= minUbak;
    if (pctEl) pctEl.textContent = `${fmtDa(res.weightedUbakPct)}%`;
    if (badgeEl) {
      badgeEl.textContent = ok ? `✓ ≥ min. ${minUbak}%` : `⚠ Under min. ${minUbak}%`;
      badgeEl.className = `badge ${ok ? 'badge-ok' : 'badge-bad'}`;
    }
    if (hrsEl)
      hrsEl.textContent = `${fmtDa(res.ubakHours)} af ${fmtDa(res.totalHours)} t. (${res.activeCount} aktive gange)`;
    if (filledEl) {
      const showSplit = res.filledCount > 0 && res.filledCount < res.activeCount;
      filledEl.classList.toggle('hidden', !showSplit);
      filledEl.innerHTML = `· Udfyldte (${res.filledCount}): <strong>${fmtDa(res.filledWeightedUbakPct)}%</strong> (${fmtDa(res.filledUbakHours)}/${fmtDa(res.filledTotalHours)} t.)`;
    }
  };

  container.querySelector('#btn-apply-weighted-ubak')?.addEventListener('click', () => {
    flushAllPendingSaves();
    store.autoSaveOffering(
      offering.id,
      { useLessonAvgUbak: true },
      'Aktiverede vægtet UBAK fra lektionsplanen',
      false
    );
    showToast('📊 Faget bruger nu automatisk den vægtede UBAK-% fra lektionsplanen!');
  });

  const persistLessonsSilent = () => {
    clearTimeout(lesTimer);
    lesDirty = false;
    if (!document.body.contains(container) || dirtyLessonIds.size === 0) return;
    const rows = container.querySelectorAll('.lesson-row');
    if (rows.length === 0) return;
    const touchedIds = new Set(dirtyLessonIds);
    dirtyLessonIds.clear();
    const updatedMap = new Map();
    rows.forEach((row) => {
      if (!touchedIds.has(row.dataset.lid)) return;
      const songsEl = row.querySelector('.les-songs');
      const linksEl = row.querySelector('.les-links-data');
      let parsedLinks;
      if (linksEl) {
        try {
          parsedLinks = normalizeLessonLinks(JSON.parse(linksEl.value || '[]'));
        } catch {
          parsedLinks = [];
        }
      }
      const reasonEl = row.querySelector('.les-cancel-reason');
      const selectedChips = [...row.querySelectorAll('.init-chip.is-on')].map((b) => b.dataset.val);
      const extraRaw = (row.querySelector('.les-extra-inits')?.value || '').trim();
      const extraList = extraRaw
        ? extraRaw
            .split(/[,/\s+]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      const mergedTeachers = [...new Set([...selectedChips, ...extraList])];
      updatedMap.set(row.dataset.lid, {
        date: row.querySelector('.les-date').value,
        time: row.querySelector('.les-time').value,
        teacher: mergedTeachers[0] || '',
        teachers: mergedTeachers,
        ubakPct: Math.max(
          0,
          Math.min(100, Number(row.querySelector('.les-ubak')?.value ?? offering.ubakPct ?? 0))
        ),
        title: row.querySelector('.les-title').value,
        content: row.querySelector('.les-content').value,
        ...(row.querySelector('.les-teacher-note')
          ? { teacherNote: row.querySelector('.les-teacher-note').value }
          : {}),
        ...(songsEl ? { songs: songsEl.value } : {}),
        ...(parsedLinks !== undefined ? { links: parsedLinks } : {}),
        ...(reasonEl ? { cancelReason: reasonEl.value } : {})
      });
    });
    const curOff = getFreshOffering();
    const nextLessons = (curOff.lessons || []).map((l) =>
      updatedMap.has(l.id) ? { ...l, ...updatedMap.get(l.id) } : l
    );
    store.autoSaveOffering(offering.id, { lessons: nextLessons }, 'Opdateret lektionsplan', true);
    const updatedOff = getFreshOffering();
    const whoEl = container.querySelector('#les-audit-who');
    const whenEl = container.querySelector('#les-audit-when');
    const cntEl = container.querySelector('#les-rev-count');
    if (whoEl && updatedOff.lessonsUpdatedAt) {
      whoEl.textContent = (
        updatedOff.lessonsUpdatedByInitials ||
        updatedOff.updatedByInitials ||
        tMap.get(updatedOff.lessonsUpdatedBy || updatedOff.updatedBy)?.initials ||
        '?'
      ).toUpperCase();
      whoEl.title = formatUserDisplay(
        updatedOff.lessonsUpdatedBy || updatedOff.updatedBy,
        updatedOff.lessonsUpdatedByName || updatedOff.updatedByName,
        updatedOff.lessonsUpdatedByInitials || updatedOff.updatedByInitials,
        tMap
      );
    }
    if (whenEl && updatedOff.lessonsUpdatedAt) {
      whenEl.textContent = new Date(updatedOff.lessonsUpdatedAt).toLocaleString('da-DK', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    }
    if (cntEl) {
      cntEl.textContent = String((updatedOff.revisions || []).length);
    }
  };

  registerPendingFlush(() => {
    if (lesDirty) persistLessonsSilent();
  }, 'course::lessons');

  // Multi-Sangvælger binding (tilføj så mange sange pr. begivenhed som man ønsker!)
  bindMultiSongPickers(
    container,
    () => store.getSettings().customSongs || [],
    (_newStr, _arr, pickerEl) => {
      const row = pickerEl.closest('.lesson-row');
      if (row) {
        markLessonRowDirty(row);
        syncCardSummaryDom(row);
      }
      persistLessonsSilent();
      refreshBottomSonglogDom();
    }
  );

  const updateRowLinks = (row, nextLinks) => {
    const clean = normalizeLessonLinks(nextLinks);
    const hiddenInp = row.querySelector('.les-links-data');
    const chipsDiv = row.querySelector('.les-links-chips');
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');

    if (hiddenInp) hiddenInp.value = JSON.stringify(clean);
    if (chipsDiv) chipsDiv.innerHTML = renderLessonLinksChipsHtml(clean);
    if (toggleBtn) {
      toggleBtn.innerHTML = clean.length > 0 ? `🔗 ${clean.length}` : '🔗';
      toggleBtn.classList.toggle('has-links', clean.length > 0);
    }
    if (box) {
      const adderOpen = adder && !adder.classList.contains('hidden');
      box.classList.toggle('hidden', clean.length === 0 && !adderOpen);
    }
    markLessonRowDirty(row);
    syncCardSummaryDom(row);
    persistLessonsSilent();
  };

  container.querySelectorAll('.lesson-row').forEach((row) => {
    const box = row.querySelector('.les-links-box');
    const adder = row.querySelector('.les-link-adder');
    const tnoteBox = row.querySelector('.les-tnote-box');
    const tnoteBtn = row.querySelector('.btn-toggle-les-tnote');
    const tnoteTa = /** @type {HTMLTextAreaElement | null} */ (row.querySelector('.les-teacher-note'));
    if (tnoteBtn && tnoteBox) {
      tnoteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willShow = tnoteBox.classList.contains('hidden');
        tnoteBox.classList.toggle('hidden', !willShow);
        if (willShow) tnoteTa?.focus();
      });
    }
    if (tnoteTa && tnoteBtn) {
      tnoteTa.addEventListener('input', () => {
        tnoteBtn.classList.toggle('has-links', Boolean(tnoteTa.value.trim()));
      });
    }

    const urlInp = row.querySelector('.les-link-url-inp');
    const lblInp = row.querySelector('.les-link-lbl-inp');
    const toggleBtn = row.querySelector('.btn-toggle-les-links');
    if (!box || !adder || !urlInp) return;

    const readLinks = () => {
      try {
        return normalizeLessonLinks(JSON.parse(row.querySelector('.les-links-data')?.value || '[]'));
      } catch {
        return [];
      }
    };

    const openAdder = () => {
      box.classList.remove('hidden');
      adder.classList.remove('hidden');
      urlInp.focus();
    };

    const closeAdder = () => {
      adder.classList.add('hidden');
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      if (readLinks().length === 0) box.classList.add('hidden');
    };

    const commitNewLink = () => {
      let rawUrl = urlInp.value.trim();
      if (!rawUrl) return;
      if (!/^https?:\/\//i.test(rawUrl) && !/^mailto:/i.test(rawUrl)) {
        rawUrl = `https://${rawUrl}`;
      }
      const label = (lblInp?.value || '').trim() || deriveLinkLabel(rawUrl);
      const next = [...readLinks(), { url: rawUrl, label }];
      urlInp.value = '';
      if (lblInp) lblInp.value = '';
      adder.classList.add('hidden');
      updateRowLinks(row, next);
      showToast(`🔗 Link "${label}" tilføjet til timen`);
    };

    toggleBtn?.addEventListener('click', () => {
      if (adder.classList.contains('hidden')) openAdder();
      else closeAdder();
    });

    row.querySelector('.btn-add-les-link')?.addEventListener('click', commitNewLink);
    row.querySelector('.btn-cancel-les-link')?.addEventListener('click', closeAdder);
    [urlInp, lblInp].forEach((inp) => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitNewLink();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeAdder();
        }
      });
    });

    box.querySelector('.les-links-chips')?.addEventListener('click', (e) => {
      const remBtn = e.target.closest('.les-link-remove');
      if (remBtn) {
        const idx = Number(remBtn.dataset.lidx);
        const next = readLinks().filter((_, i) => i !== idx);
        updateRowLinks(row, next);
        return;
      }
      if (e.target.closest('.les-link-add-more')) {
        openAdder();
      }
    });
  });

  container.querySelectorAll('.lesson-row').forEach((row) => {
    row.querySelector('.les-date')?.addEventListener('change', () => {
      markLessonRowDirty(row);
      persistLessonsSilent();
      onRerenderDetail(getFreshOffering());
    });
    row
      .querySelectorAll(
        'input:not(.les-date):not(.msong-search-inp):not(.les-songs):not(.les-links-data):not(.les-link-url-inp):not(.les-link-lbl-inp), select, textarea'
      )
      .forEach((el) => {
        el.addEventListener('input', () => {
          markLessonRowDirty(row);
          syncCardSummaryDom(row);
          clearTimeout(lesTimer);
          lesTimer = setTimeout(persistLessonsSilent, 550);
        });
        el.addEventListener('change', () => {
          markLessonRowDirty(row);
          syncCardSummaryDom(row);
          persistLessonsSilent();
        });
      });
  });

  // Klik på UBAK-procenten i toppen af en åben lektion åbner redigeringsfeltet direkte på pladsen
  container.querySelectorAll('.daycard-ubak-wrap').forEach((wrap) => {
    const pill = wrap.querySelector('.daycard-ubak-pill');
    const editor = wrap.querySelector('.daycard-ubak-editor');
    const inp = wrap.querySelector('.les-ubak');
    if (
      !(pill instanceof HTMLElement) ||
      !(editor instanceof HTMLElement) ||
      !(inp instanceof HTMLInputElement)
    )
      return;

    const openEditor = () => {
      pill.classList.add('hidden');
      editor.classList.remove('hidden');
      inp.focus();
      inp.select();
    };

    const commitUbakEdit = () => {
      const raw = inp.value.trim();
      const parsed = raw === '' ? Number(offering.ubakPct || 0) : Number(raw);
      inp.value = String(Math.max(0, Math.min(100, Number.isNaN(parsed) ? 0 : parsed)));
      const row = wrap.closest('.lesson-row');
      if (row) {
        markLessonRowDirty(row);
        syncCardSummaryDom(row);
      }
      persistLessonsSilent();
    };

    const closeEditor = (commitChange = true) => {
      if (commitChange) commitUbakEdit();
      editor.classList.add('hidden');
      pill.classList.remove('hidden');
    };

    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditor();
    });

    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeEditor(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeEditor(false);
      }
    });
    inp.addEventListener('blur', () => closeEditor(true));
  });

  container.querySelectorAll('.init-plus-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.init-picker');
      const inp = wrap.querySelector('.les-extra-inits');
      btn.classList.add('hidden');
      inp.classList.remove('hidden');
      inp.focus();
    });
  });

  container.querySelectorAll('.init-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('is-on');
      const row = chip.closest('.lesson-row');
      if (row) {
        const inits =
          [...row.querySelectorAll('.init-chip.is-on')].map((c) => c.textContent).join('+') || '—';
        const sumInits = row.querySelector('.sum-inits');
        if (sumInits) sumInits.textContent = inits;
        const dcInits = row.querySelector('.daycard-inits-pill');
        if (dcInits) dcInits.textContent = inits;
        markLessonRowDirty(row);
      }
      persistLessonsSilent();
    });
  });

  container.querySelectorAll('.lwm-desc-inp').forEach((ta) => {
    const syncH = () => {
      if (!(ta instanceof HTMLTextAreaElement)) return;
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(52, ta.scrollHeight + 2)}px`;
    };
    syncH();
    ta.addEventListener('input', syncH);
  });
}
