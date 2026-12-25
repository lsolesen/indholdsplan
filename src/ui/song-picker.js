/**
 * Genbrugelig Multi-Sangvælger til begivenheder, lektioner og ugeskema-moduler.
 * - Viser valgte sange som tydelige chips med [×] fjern-knap
 * - Live-søger i alle 601 HSB-sange + skolens egne sange mens du skriver
 * - Når en sang vælges (klik eller Enter), tilføjes den til listen, feltet tømmes
 *   og markøren bliver i søgefeltet, så man lynhurtigt kan tilføje 2, 3, 4+ sange i træk!
 * - Understøtter også flere numre på én gang (fx "10, 82, 142" + Enter) samt fritekst-sange.
 */

import {
  parseSongsList,
  resolveSongInputToItems,
  serializeSongsList,
  songbookService
} from '../data/songbook-service.js';
import { escapeHtml } from './utils.js';

export function renderMultiSongPickerHtml({ pickerId, songsString = '', editionLabel = 'HSB' }) {
  const songs = parseSongsList(songsString);
  return `
    <div class="msong-picker" data-msong-id="${escapeHtml(pickerId)}">
      <input type="hidden" class="les-songs" value="${escapeHtml(serializeSongsList(songs))}" />
      <div class="msong-top">
        <span class="msong-title">🎵 Sange (${escapeHtml(editionLabel)}):</span>
        <div class="msong-chips">
          ${songs
            .map(
              (s, idx) => `
            <span class="msong-chip">
              <span>${escapeHtml(s)}</span>
              <button type="button" class="msong-remove" data-sidx="${idx}" title="Fjern sang">×</button>
            </span>
          `
            )
            .join('')}
        </div>
      </div>
      <div class="msong-add-row">
        <div class="msong-input-wrap">
          <input type="text" class="msong-search-inp" placeholder="+ Tilføj sang (skriv nr., titel eller fx 10, 142 — tryk Enter for at tilføje flere)..." autocomplete="off" />
          <div class="msong-dropdown hidden"></div>
        </div>
        <button type="button" class="btn btn-sm btn-outline msong-add-btn">+ Tilføj</button>
      </div>
    </div>
  `;
}

export function bindMultiSongPickers(rootContainer, getCustomSongs, onSongsChanged) {
  rootContainer.querySelectorAll('.msong-picker').forEach((picker) => {
    if (picker.dataset.bound === '1') return;
    picker.dataset.bound = '1';

    const hiddenInput = picker.querySelector('.les-songs');
    const chipsHost = picker.querySelector('.msong-chips');
    const searchInp = picker.querySelector('.msong-search-inp');
    const dropdown = picker.querySelector('.msong-dropdown');
    const addBtn = picker.querySelector('.msong-add-btn');

    let activeSuggestIdx = -1;
    let currentMatches = [];

    const getList = () => parseSongsList(hiddenInput.value);

    const updateSongs = (newList) => {
      const deduped = [...new Set(newList.map((s) => s.trim()).filter(Boolean))];
      hiddenInput.value = serializeSongsList(deduped);
      chipsHost.innerHTML = deduped
        .map(
          (s, idx) => `
        <span class="msong-chip">
          <span>${escapeHtml(s)}</span>
          <button type="button" class="msong-remove" data-sidx="${idx}" title="Fjern sang">×</button>
        </span>
      `
        )
        .join('');
      bindRemoveButtons();
      if (onSongsChanged) onSongsChanged(hiddenInput.value, deduped, picker);
    };

    const bindRemoveButtons = () => {
      chipsHost.querySelectorAll('.msong-remove').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.sidx);
          const next = getList().filter((_, i) => i !== idx);
          updateSongs(next);
        });
      });
    };

    const closeDropdown = () => {
      dropdown.classList.add('hidden');
      dropdown.innerHTML = '';
      currentMatches = [];
      activeSuggestIdx = -1;
    };

    const commitSongItems = (newItems) => {
      if (!newItems || newItems.length === 0) return;
      updateSongs([...getList(), ...newItems]);
      searchInp.value = '';
      closeDropdown();
      searchInp.focus();
    };

    const commitRawInput = () => {
      const val = searchInp.value.trim();
      if (!val) return;
      const customSongs = typeof getCustomSongs === 'function' ? getCustomSongs() : [];
      if (activeSuggestIdx >= 0 && currentMatches[activeSuggestIdx]) {
        commitSongItems([songbookService.formatSongLabel(currentMatches[activeSuggestIdx])]);
        return;
      }
      const resolved = resolveSongInputToItems(val, customSongs);
      commitSongItems(resolved);
    };

    const renderSuggestions = () => {
      const q = searchInp.value.trim();
      if (!q || q.includes(',')) {
        closeDropdown();
        return;
      }
      const customSongs = typeof getCustomSongs === 'function' ? getCustomSongs() : [];
      currentMatches = songbookService.searchSongs(q, customSongs, 10);
      if (currentMatches.length === 0) {
        closeDropdown();
        return;
      }
      activeSuggestIdx = 0;
      dropdown.innerHTML = currentMatches
        .map(
          (s, idx) => `
        <div class="msong-opt ${idx === activeSuggestIdx ? 'is-active' : ''}" data-opt-idx="${idx}">
          <span class="msong-opt-nr">${s.isCustom ? '#' : 'HSB #'}${escapeHtml(s.nr)}</span>
          <span class="msong-opt-title">${escapeHtml(s.title)}</span>
          ${s.category ? `<span class="msong-opt-cat">${escapeHtml(s.category)}</span>` : ''}
        </div>
      `
        )
        .join('');
      dropdown.classList.remove('hidden');

      dropdown.querySelectorAll('.msong-opt').forEach((opt) => {
        opt.addEventListener('mousedown', (e) => {
          e.preventDefault(); // Undgå blur før valg
          const chosen = currentMatches[Number(opt.dataset.optIdx)];
          if (chosen) commitSongItems([songbookService.formatSongLabel(chosen)]);
        });
      });
    };

    searchInp.addEventListener('input', renderSuggestions);
    searchInp.addEventListener('focus', () => {
      if (searchInp.value.trim()) renderSuggestions();
    });
    searchInp.addEventListener('blur', () => {
      setTimeout(closeDropdown, 150);
    });

    searchInp.addEventListener('keydown', (e) => {
      if (!dropdown.classList.contains('hidden') && currentMatches.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeSuggestIdx = (activeSuggestIdx + 1) % currentMatches.length;
          dropdown
            .querySelectorAll('.msong-opt')
            .forEach((el, i) => el.classList.toggle('is-active', i === activeSuggestIdx));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeSuggestIdx = (activeSuggestIdx - 1 + currentMatches.length) % currentMatches.length;
          dropdown
            .querySelectorAll('.msong-opt')
            .forEach((el, i) => el.classList.toggle('is-active', i === activeSuggestIdx));
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeDropdown();
          return;
        }
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        commitRawInput();
      }
    });

    addBtn.addEventListener('click', (e) => {
      e.preventDefault();
      commitRawInput();
    });

    bindRemoveButtons();
  });
}
