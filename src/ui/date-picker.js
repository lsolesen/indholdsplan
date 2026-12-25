import {
  buildMonthCalendarGrid,
  formatDanishDate,
  getIsoWeekNumber,
  isCompleteIsoDate
} from '../domain/calendar-engine.js';
import { escapeHtml } from './utils.js';

const MONTH_NAMES = [
  'Januar',
  'Februar',
  'Marts',
  'April',
  'Maj',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'December'
];

let initialized = false;
/** @type {HTMLDivElement | null} */
let popoverEl = null;
/** @type {HTMLInputElement | null} */
let activeInput = null;
/** @type {() => string} */
let defaultDateProvider = () => '';
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth();

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Finder et eventuelt tilhørende makker-datofelt i samme formular/container
 * (fx startDate <-> endDate), så intervallet kan fremhæves diskret i kalenderen.
 * @param {HTMLInputElement} input
 * @returns {{ rangeStart: string, rangeEnd: string }}
 */
function findCompanionRange(input) {
  const empty = { rangeStart: '', rangeEnd: '' };
  const scope =
    input.form || input.closest('.card, .modal-card, .mcal-custom-dates, .ap-course-card') || null;
  if (!scope) return empty;

  const val = isCompleteIsoDate(input.value) ? input.value : '';
  const name = input.getAttribute('name') || '';
  const id = input.id || '';

  /** @type {Array<[string, string]>} */
  const namePairs = [
    ['startDate', 'endDate'],
    ['startIso', 'endIso']
  ];
  for (const [sName, eName] of namePairs) {
    if (name === sName || name === eName) {
      const otherName = name === sName ? eName : sName;
      const other = scope.querySelector(`input[type="date"][name="${otherName}"]`);
      const otherVal = other instanceof HTMLInputElement && isCompleteIsoDate(other.value) ? other.value : '';
      const s = name === sName ? val : otherVal;
      const e = name === eName ? val : otherVal;
      if (s && e && s <= e) return { rangeStart: s, rangeEnd: e };
      return empty;
    }
  }

  /** @type {Array<[string, string]>} */
  const classPairs = [
    ['ap-inp-start', 'ap-inp-end'],
    ['ap-inp-bstart', 'ap-inp-bend'],
    ['mp-start-date', 'mp-end-date']
  ];
  for (const [sCls, eCls] of classPairs) {
    if (input.classList.contains(sCls) || input.classList.contains(eCls)) {
      const isStart = input.classList.contains(sCls);
      const other = scope.querySelector(`input[type="date"].${isStart ? eCls : sCls}`);
      const otherVal = other instanceof HTMLInputElement && isCompleteIsoDate(other.value) ? other.value : '';
      const s = isStart ? val : otherVal;
      const e = isStart ? otherVal : val;
      if (s && e && s <= e) return { rangeStart: s, rangeEnd: e };
      return empty;
    }
  }

  if (id === 'mcal-start-inp' || id === 'mcal-end-inp') {
    const other = scope.querySelector(id === 'mcal-start-inp' ? '#mcal-end-inp' : '#mcal-start-inp');
    const otherVal = other instanceof HTMLInputElement && isCompleteIsoDate(other.value) ? other.value : '';
    const s = id === 'mcal-start-inp' ? val : otherVal;
    const e = id === 'mcal-end-inp' ? val : otherVal;
    if (s && e && s <= e) return { rangeStart: s, rangeEnd: e };
  }

  return empty;
}

/**
 * Finder hvilken måned/år datovælgeren skal åbne på for et givent inputfelt.
 * @param {HTMLInputElement} input
 */
function resolveInitialIso(input) {
  if (isCompleteIsoDate(input.value)) return input.value;

  const anchorName = input.dataset.pickerAnchor || '';
  if (anchorName && input.form) {
    const anchorEl = input.form.querySelector(`input[type="date"][name="${anchorName}"]`);
    if (anchorEl instanceof HTMLInputElement && isCompleteIsoDate(anchorEl.value)) {
      return anchorEl.value;
    }
  }

  const defAttr = input.dataset.pickerDefault || '';
  if (isCompleteIsoDate(defAttr)) return defAttr;

  const semDef = defaultDateProvider();
  if (isCompleteIsoDate(semDef)) return semDef;

  return getTodayIso();
}

function ensurePopoverEl() {
  if (popoverEl && document.body.contains(popoverEl)) return popoverEl;
  const el = document.createElement('div');
  el.className = 'vih-dp-popover hidden';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Datovælger med ugenumre');

  // Undgå at klik på knapper i popoveren fjerner fokus fra inputfeltet før valg
  el.addEventListener('mousedown', (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && t.tagName.toUpperCase() === 'SELECT') return;
    e.preventDefault();
  });

  el.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    const prevBtn = target.closest('[data-dp-nav="prev"]');
    if (prevBtn) {
      shiftMonth(-1);
      return;
    }
    const nextBtn = target.closest('[data-dp-nav="next"]');
    if (nextBtn) {
      shiftMonth(1);
      return;
    }
    const dayBtn = target.closest('[data-dp-iso]');
    if (dayBtn instanceof HTMLElement) {
      const iso = dayBtn.dataset.dpIso || '';
      if (iso) commitDateValue(iso);
      return;
    }
    if (target.closest('[data-dp-action="today"]')) {
      commitDateValue(getTodayIso());
      return;
    }
    if (target.closest('[data-dp-action="clear"]')) {
      commitDateValue('');
    }
  });

  el.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.classList.contains('vih-dp-month-sel')) {
      viewMonth = Number(target.value);
      renderPopover();
    } else if (target.classList.contains('vih-dp-year-sel')) {
      viewYear = Number(target.value);
      renderPopover();
    }
  });

  el.addEventListener('mouseover', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement) || !popoverEl) return;
    const dayBtn = target.closest('[data-dp-iso]');
    const footInfo = popoverEl.querySelector('.vih-dp-foot-info');
    if (dayBtn instanceof HTMLElement && footInfo) {
      const iso = dayBtn.dataset.dpIso || '';
      const wk = getIsoWeekNumber(iso);
      footInfo.textContent = iso ? `Uge ${wk} · ${formatDanishDate(iso)}` : '';
    }
  });

  document.body.appendChild(el);
  popoverEl = el;
  return el;
}

function shiftMonth(delta) {
  const dt = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
  viewYear = dt.getUTCFullYear();
  viewMonth = dt.getUTCMonth();
  renderPopover();
}

function positionPopover() {
  if (!popoverEl || !activeInput || popoverEl.classList.contains('hidden')) return;
  if (!document.body.contains(activeInput)) {
    closeDatePicker();
    return;
  }

  const rect = activeInput.getBoundingClientRect();
  const popW = popoverEl.offsetWidth || 284;
  const popH = popoverEl.offsetHeight || 292;
  const margin = 8;

  let left = rect.left;
  if (left + popW > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - popW - margin);
  }
  if (left < margin) left = margin;

  let top = rect.bottom + 6;
  if (top + popH > window.innerHeight - margin && rect.top - popH - 6 >= margin) {
    top = rect.top - popH - 6;
  } else if (top + popH > window.innerHeight - margin) {
    top = Math.max(margin, window.innerHeight - popH - margin);
  }

  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
}

function renderPopover() {
  if (!popoverEl || !activeInput) return;

  const selectedIso = isCompleteIsoDate(activeInput.value) ? activeInput.value : '';
  const todayIso = getTodayIso();
  const { rangeStart, rangeEnd } = findCompanionRange(activeInput);
  const weeks = buildMonthCalendarGrid(viewYear, viewMonth);

  const minYear = Math.min(2023, viewYear - 2);
  const maxYear = Math.max(2032, viewYear + 3);
  const yearOpts = [];
  for (let y = minYear; y <= maxYear; y++) {
    yearOpts.push(`<option value="${y}" ${y === viewYear ? 'selected' : ''}>${y}</option>`);
  }

  const monthOpts = MONTH_NAMES.map(
    (name, idx) => `<option value="${idx}" ${idx === viewMonth ? 'selected' : ''}>${name}</option>`
  ).join('');

  const selWk = selectedIso ? getIsoWeekNumber(selectedIso) : '';
  const footText = selectedIso ? `Uge ${selWk} · ${formatDanishDate(selectedIso)}` : `Vælg dato`;

  const canClear = !activeInput.required;

  popoverEl.innerHTML = `
    <div class="vih-dp-head">
      <button type="button" class="vih-dp-nav-btn" data-dp-nav="prev" title="Forrige måned" aria-label="Forrige måned">‹</button>
      <div class="vih-dp-head-sels">
        <select class="vih-dp-month-sel" aria-label="Vælg måned">${monthOpts}</select>
        <select class="vih-dp-year-sel" aria-label="Vælg år">${yearOpts.join('')}</select>
      </div>
      <button type="button" class="vih-dp-nav-btn" data-dp-nav="next" title="Næste måned" aria-label="Næste måned">›</button>
    </div>

    <div class="vih-dp-grid" role="grid">
      <div class="vih-dp-wk-head" title="ISO-ugenummer">Uge</div>
      <div class="vih-dp-dow">Ma</div>
      <div class="vih-dp-dow">Ti</div>
      <div class="vih-dp-dow">On</div>
      <div class="vih-dp-dow">To</div>
      <div class="vih-dp-dow">Fr</div>
      <div class="vih-dp-dow is-wknd">Lø</div>
      <div class="vih-dp-dow is-wknd">Sø</div>

      ${weeks
        .map(
          (row) => `
        <div class="vih-dp-wk-cell" title="Uge ${row.week}">${row.week}</div>
        ${row.days
          .map((d) => {
            const isSel = d.iso === selectedIso;
            const isToday = d.iso === todayIso;
            const inRange = Boolean(rangeStart && rangeEnd && d.iso > rangeStart && d.iso < rangeEnd);
            const isEdge = Boolean(rangeStart && rangeEnd && (d.iso === rangeStart || d.iso === rangeEnd));
            const cls = [
              'vih-dp-day',
              !d.inMonth ? 'is-other' : '',
              d.isWeekend ? 'is-wknd' : '',
              isToday ? 'is-today' : '',
              inRange ? 'is-in-range' : '',
              isEdge && !isSel ? 'is-range-edge' : '',
              isSel ? 'is-selected' : ''
            ]
              .filter(Boolean)
              .join(' ');
            return `<button type="button" class="${cls}" data-dp-iso="${escapeHtml(d.iso)}" title="Uge ${row.week} · ${escapeHtml(formatDanishDate(d.iso))}">${d.day}</button>`;
          })
          .join('')}
      `
        )
        .join('')}
    </div>

    <div class="vih-dp-foot">
      <span class="vih-dp-foot-info">${escapeHtml(footText)}</span>
      <div class="vih-dp-foot-btns">
        <button type="button" class="vih-dp-foot-btn" data-dp-action="today">I dag</button>
        ${canClear ? `<button type="button" class="vih-dp-foot-btn is-muted" data-dp-action="clear">Ryd</button>` : ''}
      </div>
    </div>
  `;

  positionPopover();
}

/**
 * Åbner datovælgeren for et specifikt input[type="date"].
 * @param {HTMLInputElement} input
 */
function openDatePickerFor(input) {
  if (input.disabled || input.readOnly) return;
  const pop = ensurePopoverEl();
  activeInput = input;

  const initIso = resolveInitialIso(input);
  const parts = initIso.split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    viewYear = parts[0];
    viewMonth = parts[1] - 1;
  } else {
    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
  }

  pop.classList.remove('hidden');
  renderPopover();
}

/**
 * Skriver den valgte dato ind i inputfeltet og udsender input + change events.
 * @param {string} iso
 */
function commitDateValue(iso) {
  const target = activeInput;
  if (!target) return;
  closeDatePicker();

  if (target.value !== iso) {
    target.value = iso;
  }
  target.dataset.vihDpCommit = '1';
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.dispatchEvent(new Event('change', { bubbles: true }));
  delete target.dataset.vihDpCommit;
}

export function closeDatePicker() {
  if (popoverEl) popoverEl.classList.add('hidden');
  activeInput = null;
}

export function isDatePickerOpen() {
  return Boolean(popoverEl && !popoverEl.classList.contains('hidden') && activeInput);
}

/**
 * Initialiserer global dansk datovælger med diskrete ugenumre til venstre for alle `<input type="date">`.
 * Beskytter samtidig globalt mod Chromes ufuldstændige årstal-events (fx "0002-10-12") under tastatur-indtastning.
 * @param {() => string} [getDefaultIsoDate]
 */
export function initGlobalDatePicker(getDefaultIsoDate) {
  if (typeof getDefaultIsoDate === 'function') {
    defaultDateProvider = getDefaultIsoDate;
  }
  if (initialized) return;
  initialized = true;

  // 1. Globalt værn: Bloker ufuldstændige årstal (fx "0002-10-12" mens man skriver "2026") i capture-fasen
  document.addEventListener(
    'change',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'date') return;
      if (target.value && !isCompleteIsoDate(target.value)) {
        e.stopImmediatePropagation();
      }
    },
    true
  );

  // 2. Klik på input[type="date"]: bloker native popup på kalender-ikonet og åbn VIH-datovælgeren
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement && target.type === 'date') {
        if (target.disabled || target.readOnly) return;
        const rect = target.getBoundingClientRect();
        const clickedIndicatorZone = e.clientX >= rect.right - 30;
        if (clickedIndicatorZone) {
          e.preventDefault();
          if (isDatePickerOpen() && activeInput === target) {
            closeDatePicker();
            return;
          }
        }
        openDatePickerFor(target);
        return;
      }

      if (isDatePickerOpen() && popoverEl && target instanceof Node && !popoverEl.contains(target)) {
        closeDatePicker();
      }
    },
    true
  );

  // 3. Tastatur-genveje og pæn lukning ved Escape / Tab
  document.addEventListener('keydown', (e) => {
    const target = e.target;
    if (e.key === 'Escape' && isDatePickerOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeDatePicker();
      return;
    }
    if (target instanceof HTMLInputElement && target.type === 'date') {
      if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') {
        e.preventDefault();
        openDatePickerFor(target);
      } else if (e.key === 'Tab' && isDatePickerOpen()) {
        closeDatePicker();
      }
    }
  });

  // 4. Live-synkronisér datovælgerens måned når brugeren taster en komplet dato i feltet
  document.addEventListener(
    'input',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'date') return;
      if (isDatePickerOpen() && activeInput === target && isCompleteIsoDate(target.value)) {
        const parts = target.value.split('-').map(Number);
        viewYear = parts[0];
        viewMonth = parts[1] - 1;
        renderPopover();
      }
    },
    true
  );

  // 5. Opdatér placering ved scroll og vindues-resize
  window.addEventListener('resize', () => {
    if (isDatePickerOpen()) positionPopover();
  });
  window.addEventListener(
    'scroll',
    () => {
      if (isDatePickerOpen()) positionPopover();
    },
    true
  );
}
