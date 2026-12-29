/**
 * Delte hjælpefunktioner og alias-opsamling på tværs af `src/data/store*.js`.
 * Holder fælles katalog- og tombstone-logik samlet uden cirkulære afhængigheder.
 */

import { stampTombstone } from '../domain/revision-utils.js';

/** @type {Map<string, string>} */
export const activeTeacherAliasMap = new Map();

export function buildShortCourseCatalogEntry(yrDoc) {
  return {
    id: yrDoc.id,
    label: yrDoc.label || `Skoleåret ${yrDoc.id}`,
    ...(typeof yrDoc.isClosed === 'boolean' ? { isClosed: yrDoc.isClosed } : {}),
    coursesCount: Array.isArray(yrDoc.courses) ? yrDoc.courses.length : Number(yrDoc._coursesCount || 0),
    updatedAt: yrDoc.updatedAt || new Date().toISOString()
  };
}

export function buildShortCourseStubFromCatalogEntry(entry) {
  return {
    id: entry.id,
    label: entry.label || `Skoleåret ${entry.id}`,
    ...(typeof entry.isClosed === 'boolean' ? { isClosed: entry.isClosed } : {}),
    departments: [],
    yearDocs: {},
    defaultApprover: '',
    boardDelegationDate: '',
    sharedWeekFrames: {},
    courses: [],
    _coursesCount: Number(entry.coursesCount || 0),
    _isStub: true,
    updatedAt: entry.updatedAt || ''
  };
}

export function stampScheduleBlocksAndRecordRemovals(
  holderObj,
  prevBlocks = [],
  nextBlocks = [],
  nowIso = new Date().toISOString()
) {
  const prevMap = new Map(
    (prevBlocks || []).filter(Boolean).map((b) => [b.id, JSON.stringify({ ...b, updatedAt: undefined })])
  );
  const nextIds = new Set((nextBlocks || []).filter(Boolean).map((b) => b.id));

  for (const oldId of prevMap.keys()) {
    if (oldId && !nextIds.has(oldId)) {
      stampTombstone(holderObj, oldId, nowIso);
    }
  }

  return (nextBlocks || []).map((b) => {
    if (!b) return b;
    const comparable = JSON.stringify({ ...b, updatedAt: undefined });
    const prevComparable = prevMap.get(b.id);
    if (prevComparable !== comparable || !b.updatedAt) {
      return { ...b, updatedAt: nowIso };
    }
    return b;
  });
}

export const STORAGE_KEY = 'vih_indholdsplan_state';
export const LEGACY_KEYS = [
  'vih_indholdsplan_state_v12',
  'vih_indholdsplan_state_v11',
  'vih_indholdsplan_state_v10',
  'vih_indholdsplan_state_v9',
  'vih_indholdsplan_state_v8',
  'vih_indholdsplan_state_v7',
  'vih_indholdsplan_state_v6',
  'vih_indholdsplan_state_v5',
  'vih_indholdsplan_state_v4',
  'vih_indholdsplan_state_v3',
  'vih_indholdsplan_state_v2',
  'vih_indholdsplan_state_v1'
];
