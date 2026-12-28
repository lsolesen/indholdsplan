/**
 * Sikker, ikke-overskrivende import af grundskemaer fra den gamle Skema-app (.json) (`src/domain/`).
 * - Konverterer JSON-skemaer til NYE grundskema-skabeloner (`scheduleTemplates`) med garanteret unikke ID'er og navne.
 * - Overskriver ALDRIG eksisterende grundskemaer, `baseSchedule`, `scheduleSlots` eller ugetitler/-noter (`sem.weeks`).
 */

import { createUniqueScheduleBlockId, healScheduleBlocksArray } from './schedule-block-id.js';

/**
 * @typedef {Object} ImportedScheduleTemplateDraft
 * @property {string} id
 * @property {string} name
 * @property {string} notes
 * @property {string} updatedAt
 * @property {Array<Record<string, any>>} schedule
 */

/**
 * @typedef {Object} ScheduleAppJsonParseResult
 * @property {ImportedScheduleTemplateDraft[]} templates
 * @property {number} ignoredWeeksCount
 * @property {string} message
 */

/** @type {Record<string, string>} */
const DAY_ALIAS_TO_KEY = {
  man: 'man',
  mandag: 'man',
  mon: 'man',
  monday: 'man',
  1: 'man',
  tir: 'tir',
  tirs: 'tir',
  tirsdag: 'tir',
  tue: 'tir',
  tuesday: 'tir',
  2: 'tir',
  ons: 'ons',
  onsdag: 'ons',
  wed: 'ons',
  wednesday: 'ons',
  3: 'ons',
  tor: 'tor',
  tors: 'tor',
  torsdag: 'tor',
  thu: 'tor',
  thursday: 'tor',
  4: 'tor',
  fre: 'fre',
  fredag: 'fre',
  fri: 'fre',
  friday: 'fre',
  5: 'fre',
  lor: 'lor',
  lør: 'lor',
  lørdag: 'lor',
  loerdag: 'lor',
  sat: 'lor',
  saturday: 'lor',
  6: 'lor',
  son: 'son',
  søn: 'son',
  søndag: 'son',
  soendag: 'son',
  sun: 'son',
  sunday: 'son',
  0: 'son',
  7: 'son'
};

/**
 * @param {unknown} rawDay
 * @returns {string}
 */
function normalizeImportedDayKey(rawDay) {
  if (rawDay === null || rawDay === undefined) return '';
  const cleaned = String(rawDay).trim().toLowerCase().replace(/\.$/, '');
  if (!cleaned) return '';
  if (DAY_ALIAS_TO_KEY[cleaned]) return DAY_ALIAS_TO_KEY[cleaned];
  const prefix3 = cleaned.slice(0, 3);
  return DAY_ALIAS_TO_KEY[prefix3] || cleaned;
}

/**
 * @param {string} title
 * @returns {{ color: string, textColor: string, type: string, ubakPct: number }}
 */
function inferVihBlockDefaults(title) {
  const t = title.toLowerCase();
  if (t.includes('idræt 1')) {
    return { color: '#38bdf8', textColor: '#0f172a', type: 'undervisning', ubakPct: 20 };
  }
  if (t.includes('idræt 2')) {
    return { color: '#2563eb', textColor: '#ffffff', type: 'undervisning', ubakPct: 20 };
  }
  if (t.includes('kompetence')) {
    return { color: '#22c55e', textColor: '#ffffff', type: 'undervisning', ubakPct: 40 };
  }
  if (t.includes('inspiration')) {
    return { color: '#eab308', textColor: '#0f172a', type: 'undervisning', ubakPct: 50 };
  }
  if (t.includes('dgl') || t.includes('det gælder livet')) {
    return { color: '#f97316', textColor: '#ffffff', type: 'undervisning', ubakPct: 100 };
  }
  if (t.includes('morgensamling')) {
    return { color: '#c084fc', textColor: '#ffffff', type: 'undervisning', ubakPct: 100 };
  }
  if (t.includes('fællessang')) {
    return { color: '#e879f9', textColor: '#ffffff', type: 'undervisning', ubakPct: 60 };
  }
  if (t.includes('connected')) {
    return { color: '#a855f7', textColor: '#ffffff', type: 'undervisning', ubakPct: 100 };
  }
  if (t.includes('rytme') || t.includes('fælles fredag')) {
    return { color: '#ec4899', textColor: '#ffffff', type: 'undervisning', ubakPct: 60 };
  }
  if (t.includes('højskoleaften')) {
    return { color: '#7c3aed', textColor: '#ffffff', type: 'undervisning', ubakPct: 90 };
  }
  if (t.includes('fællesmøde')) {
    return { color: '#ef4444', textColor: '#ffffff', type: 'undervisning', ubakPct: 100 };
  }
  if (t.includes('teammøde')) {
    return { color: '#0d9488', textColor: '#ffffff', type: 'samvaer', ubakPct: 100 };
  }
  if (t.includes('morgenmad') || t.includes('frokost') || t.includes('aftensmad')) {
    return { color: '#e2e8f0', textColor: '#334155', type: 'pause', ubakPct: 0 };
  }
  return { color: '#64748b', textColor: '#ffffff', type: 'samvaer', ubakPct: 50 };
}

/**
 * @param {unknown} rawBlock
 * @returns {Record<string, any> | null}
 */
function enrichImportedScheduleBlock(rawBlock) {
  if (!rawBlock || typeof rawBlock !== 'object') return null;
  const b = /** @type {Record<string, any>} */ (rawBlock);
  const day = normalizeImportedDayKey(b.day);
  const start = String(b.start || '').trim();
  const end = String(b.end || '').trim();
  const title = String(b.title || '').trim();
  if (!day || !start || !end || !title) return null;

  const defaults = inferVihBlockDefaults(title);
  const resolvedType =
    typeof b.type === 'string' &&
    ['undervisning', 'samvaer', 'frivillig', 'praktisk', 'pause'].includes(b.type)
      ? b.type
      : defaults.type;
  const rawPct = b.ubakPct !== undefined && b.ubakPct !== null ? Number(b.ubakPct) : defaults.ubakPct;
  const resolvedPct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : defaults.ubakPct;

  /** @type {Record<string, any>} */
  const enriched = {
    id: createUniqueScheduleBlockId('imp'),
    day,
    title,
    start,
    end,
    color: typeof b.color === 'string' && b.color.trim() ? b.color.trim() : defaults.color,
    textColor:
      typeof b.textColor === 'string' && b.textColor.trim() ? b.textColor.trim() : defaults.textColor,
    type: resolvedType,
    ubakPct: resolvedType === 'pause' ? 0 : resolvedPct,
    note: typeof b.note === 'string' ? b.note : ''
  };

  if (typeof b.teacherNote === 'string' && b.teacherNote.trim()) enriched.teacherNote = b.teacherNote;
  if (b.staffOnly) enriched.staffOnly = true;
  if (typeof b.room === 'string' && b.room.trim()) enriched.room = b.room.trim();
  if (Array.isArray(b.teachers) && b.teachers.length > 0) {
    enriched.teachers = b.teachers.filter((t) => typeof t === 'string' && t.trim());
  }
  if (typeof b.content === 'string' && b.content.trim()) enriched.content = b.content;

  return enriched;
}

/**
 * @param {string} fileName
 * @returns {string}
 */
function cleanScheduleFileName(fileName) {
  return String(fileName || '')
    .replace(/\.json$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} candidateBase
 * @param {Set<string>} usedNamesLower
 * @returns {string}
 */
function allocateUniqueTemplateName(candidateBase, usedNamesLower) {
  const base = candidateBase.trim() || 'Importeret grundskema';
  if (!usedNamesLower.has(base.toLowerCase())) {
    usedNamesLower.add(base.toLowerCase());
    return base;
  }
  const firstFallback = `${base} (Importeret)`;
  if (!usedNamesLower.has(firstFallback.toLowerCase())) {
    usedNamesLower.add(firstFallback.toLowerCase());
    return firstFallback;
  }
  let counter = 2;
  while (usedNamesLower.has(`${base} (Importeret ${counter})`.toLowerCase())) {
    counter += 1;
  }
  const numbered = `${base} (Importeret ${counter})`;
  usedNamesLower.add(numbered.toLowerCase());
  return numbered;
}

/**
 * @param {unknown} jsonObj
 * @returns {Array<{ rawName: string, notes: string, rawBlocks: Array<unknown> }>}
 */
function extractRawTemplateCandidates(jsonObj) {
  if (Array.isArray(jsonObj)) {
    return [{ rawName: '', notes: '', rawBlocks: jsonObj }];
  }
  if (!jsonObj || typeof jsonObj !== 'object') return [];

  const root = /** @type {Record<string, any>} */ (jsonObj);
  const multiList = Array.isArray(root.scheduleTemplates)
    ? root.scheduleTemplates
    : Array.isArray(root.templates)
      ? root.templates
      : null;

  if (multiList && multiList.length > 0) {
    /** @type {Array<{ rawName: string, notes: string, rawBlocks: Array<unknown> }>} */
    const out = [];
    for (const item of multiList) {
      if (!item || typeof item !== 'object') continue;
      const blocks = Array.isArray(item.schedule)
        ? item.schedule
        : Array.isArray(item.blocks)
          ? item.blocks
          : [];
      if (blocks.length > 0) {
        out.push({
          rawName: String(item.name || item.title || '').trim(),
          notes: String(item.notes || '').trim(),
          rawBlocks: blocks
        });
      }
    }
    if (out.length > 0) return out;
  }

  const directBlocks = Array.isArray(root.schedule)
    ? root.schedule
    : Array.isArray(root.baseSchedule)
      ? root.baseSchedule
      : Array.isArray(root.blocks)
        ? root.blocks
        : null;

  if (directBlocks) {
    return [
      {
        rawName: String(root.name || root.title || '').trim(),
        notes: String(root.notes || '').trim(),
        rawBlocks: directBlocks
      }
    ];
  }

  if (root.semester && typeof root.semester === 'object') {
    return extractRawTemplateCandidates(root.semester);
  }

  return [];
}

/**
 * @param {string} rawName
 * @param {string} cleanFile
 * @returns {string}
 */
function pickBaseTemplateName(rawName, cleanFile) {
  const trimmedRaw = rawName.trim();
  const isGenericRaw = !trimmedRaw || trimmedRaw.toLowerCase() === 'skema';
  if (!isGenericRaw) return trimmedRaw;
  if (cleanFile) return cleanFile;
  if (trimmedRaw) return trimmedRaw;
  return 'Importeret grundskema';
}

/**
 * Foreslår et ikke-kolliderende navn til et nyt grundskema før import.
 *
 * @param {unknown} jsonObj
 * @param {string[]} [existingTemplateNames=[]]
 * @param {string} [fileName='']
 * @returns {string}
 */
export function suggestScheduleAppImportName(jsonObj, existingTemplateNames = [], fileName = '') {
  const candidates = extractRawTemplateCandidates(jsonObj);
  const cleanFile = cleanScheduleFileName(fileName);
  const firstRawName = candidates[0]?.rawName || '';
  const baseName = pickBaseTemplateName(firstRawName, cleanFile);
  const usedNamesLower = new Set(
    (existingTemplateNames || [])
      .map((n) =>
        String(n || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean)
  );
  return allocateUniqueTemplateName(baseName, usedNamesLower);
}

/**
 * Parser en Skema-JSON-fil til ét eller flere NYE grundskemaer uden at røre eksisterende skemaer eller uger.
 *
 * @param {unknown} jsonObj
 * @param {{ existingTemplateNames?: string[], preferredName?: string, fileName?: string, nowIso?: string }} [options={}]
 * @returns {ScheduleAppJsonParseResult}
 */
export function parseScheduleAppJsonToTemplates(jsonObj, options = {}) {
  const existingNames = options.existingTemplateNames || [];
  const preferredName = String(options.preferredName || '').trim();
  const cleanFile = cleanScheduleFileName(options.fileName || '');
  const stampIso = options.nowIso || new Date().toISOString();

  const rootObj =
    jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj)
      ? /** @type {Record<string, any>} */ (jsonObj)
      : null;
  const ignoredWeeksCount = rootObj && Array.isArray(rootObj.weeks) ? rootObj.weeks.length : 0;

  const rawCandidates = extractRawTemplateCandidates(jsonObj);
  if (rawCandidates.length === 0) {
    return {
      templates: [],
      ignoredWeeksCount,
      message: 'Filen indeholdt intet gyldigt grundskema (forventede et "schedule"-array med skemablokke).'
    };
  }

  const usedNamesLower = new Set(
    existingNames
      .map((n) =>
        String(n || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean)
  );

  /** @type {ImportedScheduleTemplateDraft[]} */
  const created = [];

  for (let idx = 0; idx < rawCandidates.length; idx += 1) {
    const cand = rawCandidates[idx];
    if (!cand) continue;
    const enrichedBlocks = cand.rawBlocks
      .map((rawBlk) => enrichImportedScheduleBlock(rawBlk))
      .filter((blk) => blk !== null);

    if (enrichedBlocks.length === 0) continue;

    const healed = healScheduleBlocksArray(enrichedBlocks).list;
    const candidateBase = preferredName
      ? rawCandidates.length === 1
        ? preferredName
        : `${preferredName} — ${cand.rawName || `Skema ${idx + 1}`}`
      : pickBaseTemplateName(cand.rawName, cleanFile);

    const uniqueName = allocateUniqueTemplateName(candidateBase, usedNamesLower);
    const rand = Math.random().toString(36).slice(2, 6);

    created.push({
      id: `tpl-imp-${Date.now()}-${idx}-${rand}`,
      name: uniqueName,
      notes: cand.notes || 'Importeret som nyt grundskema fra Skema-JSON',
      updatedAt: stampIso,
      schedule: healed
    });
  }

  if (created.length === 0) {
    return {
      templates: [],
      ignoredWeeksCount,
      message: 'Ingen gyldige skemablokke (med dag, start, slut og titel) blev fundet i JSON-filen.'
    };
  }

  const firstTpl = created[0];
  const baseMsg =
    created.length === 1 && firstTpl
      ? `✓ Oprettede nyt grundskema "${firstTpl.name}" (${firstTpl.schedule.length} blokke)`
      : `✓ Oprettede ${created.length} nye grundskemaer (${created.map((t) => `"${t.name}"`).join(', ')})`;

  const safetySuffix =
    ignoredWeeksCount > 0
      ? ' — eksisterende skemaer og uger blev bevaret uændret'
      : ' — tilknyt det evt. til en periode herunder';

  return {
    templates: created,
    ignoredWeeksCount,
    message: `${baseMsg}${safetySuffix}`
  };
}
