import { formatScheduleBlockTypeLabel } from '../domain/schedule-palette.js';
/**
 * UI-modal til Smart Skema-tekst Import, 2-vejs Tekst-eksport & 1-klik AI-prompt (`src/ui/schedule-import-modal.js`).
 * - Lader brugeren indsætte skemaer fra tekst eller AI (fx konverteret fra et foto/screenshot af et skema).
 * - Viser live-forhåndsvisning af fundne dage, moduler, spor, UV-timer, pæd. samvær, UBAK-% og hele dage.
 * - Understøtter 3 sikre import-tilstande:
 *   1) 💡 Som nyt Skemaeksempel (rører ikke det gældende skema før det godkendes)
 *   2) ↻ Erstat nuværende skema (med backup i Papirkurven + ↺ Fortryd)
 *   3) ➕ Tilføj / flet ind i nuværende skema
 */

import { computeVisualScheduleStats, formatShortDayMonth } from '../domain/calendar-engine.js';
import {
  buildSampleSmartScheduleText,
  buildScheduleAiPromptText,
  parseSmartScheduleText,
  serializeScheduleToSmartText
} from '../domain/schedule-text-io.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * Renderer HTML for `#schedule-import-modal`.
 */
export function renderScheduleImportModalHtml({
  title = 'Ugeskema',
  subtitle = '',
  daysList = [],
  datesMap = null,
  hasExistingBlocks = false,
  canImportAsProposal = false,
  supportsMultiTrack = false
}) {
  const defaultMode = canImportAsProposal && hasExistingBlocks ? 'proposal' : 'replace';
  const dayChips = daysList
    .map((d) => {
      const iso = d.isoDate || datesMap?.[d.key] || '';
      const dm = iso && !/\d/.test(d.label) ? ` ${formatShortDayMonth(iso)}` : '';
      return `${d.label}${dm}`;
    })
    .join(' · ');

  return `
    <div class="modal-card" style="max-width:820px;">
      <div class="modal-head">
        <div class="modal-head-text">
          <h2 style="margin:0;">📋 Importér / Eksportér skema (Tekst &amp; AI) — ${escapeHtml(title)}</h2>
          <p class="muted small" style="margin:.2rem 0 0;">
            Skriv skemaet som enkel tekst, eller kopiér AI-prompten herunder og giv en AI et billede/screenshot af jeres skema.
          </p>
        </div>
        <button type="button" class="modal-close-corner" id="sim-close" title="Luk">✕</button>
      </div>

      <div class="sim-toolbar">
        <div class="sim-tool-btns">
          <button type="button" class="btn btn-sm btn-primary" id="btn-sim-copy-prompt" title="Kopiér en færdig instruks med dette skemas præcise datoer og lærerinitialer — klar til ChatGPT, Claude eller Gemini sammen med et billede af et skema">
            🤖 Kopiér AI-prompt (til billede/PDF)
          </button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sim-load-current" title="Hent det nuværende skema ind i tekstfeltet så du kan redigere eller kopiere det">
            📤 Hent nuværende skema som tekst
          </button>
          <button type="button" class="btn btn-sm btn-outline" id="btn-sim-insert-sample">
            ✨ Indsæt eksempel
          </button>
        </div>
        <button type="button" class="btn-link-tiny" id="btn-sim-toggle-guide">Vis format &amp; AI-prompt ▾</button>
      </div>

      <div class="sim-guide-box hidden" id="sim-guide-box">
        <div class="small" style="margin-bottom:.4rem;line-height:1.45;">
          <strong>Sådan skriver du (kun Tid + Titel er påkrævet — alt efter <code>|</code> er valgfrit):</strong><br/>
          <code>Søndag-Torsdag</code> <em>(eller enkeltdag som <code>Lørdag 3/7</code>, <code>Mandag</code>, <code>Alle dage</code>)</em><br/>
          <code>08:30-09:15 Morgensamling &amp; Fællessang | 100% | @SO | 📍 Salen | Kort beskrivelse til indholdsplanen.</code>
          ${supportsMultiTrack ? `<br/>Har skemaet opdelte spor, kan du skrive <code>[Fælles]</code> og <code>[Spor: Voksne]</code> / <code>[Spor: Børn]</code>.` : ''}
        </div>
        <label class="small" style="margin:0;">Skræddersyet AI-prompt for dette skema:
          <textarea id="sim-prompt-preview" rows="5" class="full-w sim-mono-ta" readonly></textarea>
        </label>
      </div>

      <div class="small muted" style="margin:.35rem 0 .25rem;">
        <strong>Gyldige dage her:</strong> ${escapeHtml(dayChips)}${subtitle ? ` · <span>${escapeHtml(subtitle)}</span>` : ''}
      </div>

      <textarea id="sim-input-ta"
                rows="11"
                class="full-w sim-mono-ta"
                placeholder="Indsæt skematekst her (eller klik '✨ Indsæt eksempel' / '📤 Hent nuværende skema' ovenfor)..."></textarea>

      <!-- LIVE FORHÅNDSVISNING -->
      <div id="sim-live-preview" class="sim-preview-box"></div>

      <!-- VALG AF IMPORT-TILSTAND & HANDLING -->
      <div class="sim-footer">
        <div class="sim-mode-group" role="radiogroup" aria-label="Vælg hvordan skemaet skal indsættes">
          ${
            canImportAsProposal
              ? `
            <label class="sim-mode-opt">
              <input type="radio" name="simImportMode" value="proposal" ${defaultMode === 'proposal' ? 'checked' : ''} />
              <span>💡 Som nyt Skemaeksempel</span>
            </label>
          `
              : ''
          }
          <label class="sim-mode-opt">
            <input type="radio" name="simImportMode" value="replace" ${defaultMode === 'replace' ? 'checked' : ''} />
            <span>↻ Erstat nuværende</span>
          </label>
          <label class="sim-mode-opt">
            <input type="radio" name="simImportMode" value="merge" />
            <span>➕ Tilføj til nuværende</span>
          </label>
        </div>

        <div style="display:flex;gap:.45rem;align-items:center;">
          <button type="button" class="btn btn-sm btn-outline" id="sim-cancel">Annullér</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-sim-commit" disabled>
            ✓ Importér skema
          </button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Binder logik og live-forhåndsvisning i `#schedule-import-modal`.
 */
export function bindScheduleImportModalLogic(
  modalEl,
  {
    title = 'Ugeskema',
    subtitle = '',
    daysList = [],
    datesMap = null,
    customDays = null,
    teachersList = [],
    paletteItems = [],
    mode = 'special',
    currentSchedule = [],
    currentSubTracks = [],
    supportsMultiTrack = false,
    onClose,
    onCommitSingleSchedule,
    onCommitAsProposal = null,
    onCommitMultiTrack = null
  }
) {
  const ta = /** @type {HTMLTextAreaElement | null} */ (modalEl.querySelector('#sim-input-ta'));
  const previewEl = /** @type {HTMLElement | null} */ (modalEl.querySelector('#sim-live-preview'));
  const commitBtn = /** @type {HTMLButtonElement | null} */ (modalEl.querySelector('#btn-sim-commit'));
  const guideBox = modalEl.querySelector('#sim-guide-box');
  const promptTa = /** @type {HTMLTextAreaElement | null} */ (modalEl.querySelector('#sim-prompt-preview'));

  const aiPromptTxt = buildScheduleAiPromptText({
    title,
    subtitle,
    daysList,
    datesMap,
    teachersList,
    supportsTracks: supportsMultiTrack
  });
  if (promptTa) promptTa.value = aiPromptTxt;

  const dayLabelByKey = new Map(daysList.map((d) => [d.key, d.label]));

  const evaluateCurrentInput = () =>
    parseSmartScheduleText(ta?.value || '', {
      daysList,
      datesMap,
      teachersList,
      paletteItems,
      mode
    });

  const refreshPreview = () => {
    if (!previewEl || !commitBtn) return;
    const raw = (ta?.value || '').trim();
    if (!raw) {
      previewEl.innerHTML = `<div class="small muted">Indsæt eller skriv skemalinjer ovenfor for at se live-optælling af moduler, UV-timer, UBAK-% og hele dage før import.</div>`;
      commitBtn.disabled = true;
      commitBtn.textContent = '✓ Importér skema';
      return;
    }

    const parsed = evaluateCurrentInput();
    commitBtn.disabled = parsed.totalModulesCount === 0;
    commitBtn.textContent =
      parsed.totalModulesCount > 0
        ? `✓ Importér ${parsed.totalModulesCount} ${parsed.totalModulesCount === 1 ? 'modul' : 'moduler'}${parsed.hasTracks && supportsMultiTrack ? ` (+ ${parsed.tracks.length} spor)` : ''}`
        : '✓ Importér skema';

    // Beregn time-/UBAK-statistik for forhåndsvisningen (hvis der er spor, vis første spor inkl. fælles; ellers fælles)
    const sampleEffectiveForStats =
      parsed.hasTracks && parsed.tracks.length > 0
        ? [...parsed.commonBlocks, ...parsed.tracks[0].schedule]
        : parsed.commonBlocks;
    const stats = computeVisualScheduleStats(
      sampleEffectiveForStats,
      daysList.map((d) => d.key),
      null,
      customDays
    );

    const previewSample = parsed.flatBlocks.slice(0, 8);

    previewEl.innerHTML = `
      <div class="sim-stats-row">
        <span class="badge ${parsed.totalModulesCount > 0 ? 'badge-ok' : 'badge-warn'}">
          <strong>${parsed.totalModulesCount}</strong> moduler på <strong>${parsed.coveredDayKeys.length}</strong> ${parsed.coveredDayKeys.length === 1 ? 'dag' : 'dage'}
        </span>
        ${
          parsed.hasTracks
            ? `
          <span class="badge badge-info">
            🔀 Fælles (${parsed.commonBlocks.length}) + ${parsed.tracks.map((t) => `${escapeHtml(t.icon)} ${escapeHtml(t.name)} (${t.schedule.length})`).join(', ')}
          </span>
        `
            : ''
        }
        <span class="chip" style="margin:0;"><strong>${stats.hours}</strong> UV-timer</span>
        <span class="chip" style="margin:0;"><strong>${stats.samvaerHours}</strong> t. samvær</span>
        <span class="chip" style="margin:0;"><strong>${stats.ubakPct}%</strong> UBAK</span>
        <span class="chip" style="margin:0;"><strong>${stats.daysCount}</strong> hele dage</span>
      </div>

      ${
        parsed.hasTracks && !supportsMultiTrack
          ? `
        <div class="sim-warn-list">
          <div>ℹ️ Dette skema har ikke separate under-spor — sporenes navne føjes automatisk på modultitlerne side om side.</div>
        </div>
      `
          : ''
      }

      ${
        parsed.warnings.length > 0
          ? `
        <div class="sim-warn-list">
          ${parsed.warnings
            .slice(0, 4)
            .map((w) => `<div>⚠️ Linje ${w.lineNum}: ${escapeHtml(w.message)}</div>`)
            .join('')}
          ${parsed.warnings.length > 4 ? `<div>… samt ${parsed.warnings.length - 4} øvrige bemærkninger.</div>` : ''}
        </div>
      `
          : ''
      }

      ${
        previewSample.length > 0
          ? `
        <div class="sim-sample-chips">
          ${previewSample
            .map((b) => {
              const dLbl = dayLabelByKey.get(b.day) || b.day;
              return `
              <span class="sim-blk-pill" style="border-left:4px solid ${escapeHtml(b.color || '#2563eb')};">
                <strong>${escapeHtml(dLbl.slice(0, 3))} ${escapeHtml(b.start)}–${escapeHtml(b.end)}</strong>
                <span>${escapeHtml(b.title)}</span>
                <small>${escapeHtml(formatScheduleBlockTypeLabel(b.type, { short: true, ubakPct: b.ubakPct ?? 0 }))}</small>
                ${b.content ? '<small title="Har beskrivelse til indholdsplanen">📝</small>' : ''}
              </span>
            `;
            })
            .join('')}
          ${parsed.flatBlocks.length > previewSample.length ? `<span class="small muted">+ ${parsed.flatBlocks.length - previewSample.length} flere…</span>` : ''}
        </div>
      `
          : ''
      }
    `;
  };

  modalEl.querySelector('#sim-close')?.addEventListener('click', onClose);
  modalEl.querySelector('#sim-cancel')?.addEventListener('click', onClose);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) onClose();
  });

  modalEl.querySelector('#btn-sim-toggle-guide')?.addEventListener('click', (e) => {
    guideBox?.classList.toggle('hidden');
    const isHidden = guideBox?.classList.contains('hidden');
    /** @type {HTMLElement} */ (e.currentTarget).textContent = isHidden
      ? 'Vis format & AI-prompt ▾'
      : 'Skjul format & AI-prompt ▴';
  });

  modalEl.querySelector('#btn-sim-copy-prompt')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(aiPromptTxt);
      showToast('🤖 AI-prompt kopieret! Indsæt den hos din AI sammen med et billede af skemaet.');
    } catch {
      guideBox?.classList.remove('hidden');
      promptTa?.focus();
      promptTa?.select();
      showToast('Markér og kopiér AI-prompten (Ctrl+C)');
    }
  });

  modalEl.querySelector('#btn-sim-load-current')?.addEventListener('click', () => {
    const exported = serializeScheduleToSmartText({
      schedule: currentSchedule,
      subTracks: currentSubTracks,
      daysList,
      datesMap,
      teachersList
    });
    if (!exported.trim()) {
      showToast('Det nuværende skema er tomt — klik evt. "✨ Indsæt eksempel" i stedet.');
      return;
    }
    if (ta) {
      ta.value = exported;
      ta.focus();
      refreshPreview();
      showToast('📤 Nuværende skema hentet ind som redigerbar tekst');
    }
  });

  modalEl.querySelector('#btn-sim-insert-sample')?.addEventListener('click', () => {
    if (ta) {
      ta.value = buildSampleSmartScheduleText({
        daysList,
        datesMap,
        includeTracks: Boolean(supportsMultiTrack && currentSubTracks.length > 0)
      });
      ta.focus();
      refreshPreview();
    }
  });

  ta?.addEventListener('input', refreshPreview);

  commitBtn?.addEventListener('click', async () => {
    const parsed = evaluateCurrentInput();
    if (parsed.totalModulesCount === 0) return;

    const chosenModeEl = /** @type {HTMLInputElement | null} */ (
      modalEl.querySelector('input[name="simImportMode"]:checked')
    );
    const importMode = chosenModeEl?.value || 'replace';

    // Hvis teksten indeholder [Spor: ...] og skemaet understøtter ægte spor (Temauge/Rejse/Kort kursus)
    if (
      parsed.hasTracks &&
      supportsMultiTrack &&
      typeof onCommitMultiTrack === 'function' &&
      importMode !== 'proposal'
    ) {
      await onCommitMultiTrack({
        commonBlocks: parsed.commonBlocks,
        tracks: parsed.tracks,
        importMode
      });
      onClose();
      return;
    }

    const blocksToApply = parsed.hasTracks ? parsed.flatBlocks : parsed.commonBlocks;

    if (importMode === 'proposal' && typeof onCommitAsProposal === 'function') {
      const propLabel = prompt(
        'Navn på nyt Skemaeksempel til de importerede moduler:',
        `Importeret skema (${new Date().toLocaleDateString('da-DK')})`
      );
      if (propLabel === null) return;
      await onCommitAsProposal(blocksToApply, propLabel);
      onClose();
      return;
    }

    await onCommitSingleSchedule(blocksToApply, importMode);
    onClose();
  });

  refreshPreview();
  setTimeout(() => ta?.focus(), 40);
}
