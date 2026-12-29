/**
 * Ren domænemotor til sammenfletning af dublerede undervisere og kanonisering af lærer-ID'er (src/domain/).
 */

/**
 * Normaliserer et personnavn til sammenligning (fjerner "(Underviser)" og "Tidligere underviser (...)").
 * @param {any} rawName
 * @returns {string}
 */
export function normalizePersonNameForMatch(rawName) {
  return String(rawName || '')
    .toLowerCase()
    .replace(/\(\s*underviser\s*\)/gi, ' ')
    .replace(/^tidligere\s+underviser\s*\([^)]*\)/i, ' ')
    .replace(/[^a-zæøå0-9]+/gi, ' ')
    .trim();
}

/**
 * @param {any} rawName
 * @param {any} rawInitials
 * @returns {boolean}
 */
function isPlaceholderTeacherName(rawName, rawInitials) {
  const norm = normalizePersonNameForMatch(rawName);
  const ini = String(rawInitials || '')
    .toLowerCase()
    .trim();
  return !norm || norm === ini || norm.length <= 3;
}

/**
 * Afgør om to lærer-poster repræsenterer den samme fysiske person.
 * @param {any} tA
 * @param {any} tB
 * @returns {boolean}
 */
export function areTeacherRecordsSamePerson(tA, tB) {
  if (!tA || !tB) return false;
  const idA = String(tA.id || tA.email || '')
    .toLowerCase()
    .trim();
  const idB = String(tB.id || tB.email || '')
    .toLowerCase()
    .trim();
  if (idA && idB && idA === idB) return true;

  const roleA = String(tA.role || '');
  const roleB = String(tB.role || '');
  if (roleA.startsWith('calendar_') !== roleB.startsWith('calendar_')) return false;

  if (
    idA &&
    String(tB.mergedInto || '')
      .toLowerCase()
      .trim() === idA
  )
    return true;
  if (
    idB &&
    String(tA.mergedInto || '')
      .toLowerCase()
      .trim() === idB
  )
    return true;

  const aliasesA = Array.isArray(tA.aliases) ? tA.aliases.map((x) => String(x).toLowerCase().trim()) : [];
  const aliasesB = Array.isArray(tB.aliases) ? tB.aliases.map((x) => String(x).toLowerCase().trim()) : [];
  if ((idB && aliasesA.includes(idB)) || (idA && aliasesB.includes(idA))) return true;

  const iniA = String(tA.initials || '')
    .toUpperCase()
    .trim();
  const iniB = String(tB.initials || '')
    .toUpperCase()
    .trim();
  const normA = normalizePersonNameForMatch(tA.name);
  const normB = normalizePersonNameForMatch(tB.name);
  const placeA = isPlaceholderTeacherName(tA.name, iniA);
  const placeB = isPlaceholderTeacherName(tB.name, iniB);

  if (normA && normB && !placeA && !placeB && normA === normB) {
    return true;
  }

  if (iniA && iniB && iniA === iniB) {
    if (placeA || placeB) return true;
    const wordsA = normA.split(/\s+/).filter((w) => w.length > 1);
    const wordsB = normB.split(/\s+/).filter((w) => w.length > 1);
    if (wordsA.length > 0 && wordsB.length > 0) {
      const setA = new Set(wordsA);
      const setB = new Set(wordsB);
      const aInB = wordsA.every((w) => setB.has(w));
      const bInA = wordsB.every((w) => setA.has(w));
      if (aInB || bInA) return true;
      if (wordsA[0] === wordsB[0] && wordsA[wordsA.length - 1] === wordsB[wordsB.length - 1]) {
        return true;
      }
    }
  }

  return false;
}

/**
 * @param {any} t
 * @returns {number}
 */
function scoreCanonicalTeacher(t) {
  let score = 0;
  if (!t.mergedInto) score += 2000;
  if (!t.archived) score += 1000;
  if (t.role === 'admin') score += 250;
  if (!t.historicalFromSemester) score += 120;
  const lowId = String(t.id || '').toLowerCase();
  if (lowId.includes('@') && !lowId.includes('.hist@')) score += 60;
  if (!isPlaceholderTeacherName(t.name, t.initials)) score += 30;
  return score;
}

/**
 * Fletter dublerede lærere sammen og opbygger en alias-tabel (gammelt ID -> kanonisk ID).
 * @param {Array<any>} teachersList
 * @returns {{
 *   canonicalTeachers: Array<any>,
 *   aliasToCanonicalId: Map<string, string>,
 *   mergedDuplicateDocs: Array<any>,
 *   didChange: boolean
 * }}
 */
export function dedupeTeachersAndBuildAliasMap(teachersList) {
  const rawList = (teachersList || []).filter((t) => t && t.id);
  /** @type {Map<string, string>} */
  const aliasToCanonicalId = new Map();
  /** @type {Array<any>} */
  const winners = [];
  /** @type {Map<string, Set<string>>} */
  const aliasesByWinnerId = new Map();
  /** @type {Array<any>} */
  const mergedDuplicateDocs = [];
  let didChange = false;

  const indexed = rawList.map((t, idx) => ({ t, idx, score: scoreCanonicalTeacher(t) }));
  indexed.sort((a, b) => b.score - a.score || a.idx - b.idx);

  for (const { t } of indexed) {
    const lowId = String(t.id).toLowerCase().trim();
    if (t.mergedInto) {
      const targetLow = String(t.mergedInto).toLowerCase().trim();
      const targetWinner = winners.find((w) => String(w.id).toLowerCase().trim() === targetLow);
      if (targetWinner) {
        const winId = String(targetWinner.id);
        if (lowId !== winId.toLowerCase().trim()) {
          aliasToCanonicalId.set(lowId, winId);
          aliasesByWinnerId.get(winId)?.add(lowId);
        }
        didChange = true;
        continue;
      }
    }

    const match = winners.find((w) => areTeacherRecordsSamePerson(w, t));
    if (match) {
      const canonId = String(match.id);
      if (lowId !== canonId.toLowerCase().trim()) {
        aliasToCanonicalId.set(lowId, canonId);
        aliasesByWinnerId.get(canonId)?.add(lowId);
        mergedDuplicateDocs.push({ ...t, archived: true, mergedInto: canonId });
      }
      if (Array.isArray(t.aliases)) {
        for (const al of t.aliases) {
          const alLow = String(al || '')
            .toLowerCase()
            .trim();
          if (alLow && alLow !== canonId.toLowerCase().trim()) {
            aliasToCanonicalId.set(alLow, canonId);
            aliasesByWinnerId.get(canonId)?.add(alLow);
          }
        }
      }
      didChange = true;
    } else {
      const clone = { ...t };
      delete clone.mergedInto;
      if (lowId.includes('.hist@')) {
        const cleanHistSlug = lowId.split('.hist@')[0].replace(/[^a-z0-9_-]+/g, '-') || 'ukendt';
        const nonEmailHistId = `hist:${cleanHistSlug}`;
        aliasToCanonicalId.set(lowId, nonEmailHistId);
        clone.id = nonEmailHistId;
        didChange = true;
      }
      const curLow = String(clone.id).toLowerCase().trim();
      const alSet = new Set(
        (Array.isArray(t.aliases) ? t.aliases : [])
          .map((x) =>
            String(x || '')
              .toLowerCase()
              .trim()
          )
          .filter((x) => x && x !== curLow)
      );
      for (const alLow of alSet) {
        aliasToCanonicalId.set(alLow, String(clone.id));
      }
      aliasesByWinnerId.set(String(clone.id), alSet);
      winners.push(clone);
    }
  }

  const orderMap = new Map(rawList.map((t, i) => [String(t.id), i]));
  winners.sort((a, b) => (orderMap.get(String(a.id)) ?? 9999) - (orderMap.get(String(b.id)) ?? 9999));

  const canonicalTeachers = winners.map((w) => {
    const nextAliases = [...(aliasesByWinnerId.get(String(w.id)) || [])].sort();
    const prevAliases = Array.isArray(w.aliases) ? [...w.aliases].sort() : [];
    if (JSON.stringify(nextAliases) !== JSON.stringify(prevAliases)) {
      if (nextAliases.length > 0) didChange = true;
    }
    return nextAliases.length > 0 ? { ...w, aliases: nextAliases } : w;
  });

  if (canonicalTeachers.length !== rawList.length) didChange = true;

  return {
    canonicalTeachers,
    aliasToCanonicalId,
    mergedDuplicateDocs,
    didChange
  };
}

/**
 * Bygger et komplet omskrivningskort for én underviser (gamle ID'er, alias-mails, entydige initialer og fuldt navn)
 * til brug når en e-mail sættes/rettes eller en ny underviser oprettes i `👥 Lærere`.
 *
 * @param {any} teacher
 * @param {Array<any>} allTeachers
 * @param {string[]} [extraOldTokens]
 * @returns {Map<string, string>}
 */
export function buildSingleTeacherUpgradeMap(teacher, allTeachers = [], extraOldTokens = []) {
  /** @type {Map<string, string>} */
  const remap = new Map();
  if (!teacher || !teacher.id) return remap;
  const canonId = String(teacher.id).trim();
  const canonLow = canonId.toLowerCase();
  if (!canonId.includes('@')) return remap;

  for (const tok of [...(extraOldTokens || []), ...(Array.isArray(teacher.aliases) ? teacher.aliases : [])]) {
    const low = String(tok || '')
      .toLowerCase()
      .trim();
    if (low && low !== canonLow) remap.set(low, canonId);
  }

  const iniUp = String(teacher.initials || '')
    .toUpperCase()
    .trim();
  if (iniUp) {
    const conflictingInit = (allTeachers || []).some(
      (other) =>
        other &&
        !other.mergedInto &&
        String(other.id).toLowerCase().trim() !== canonLow &&
        String(other.initials || '')
          .toUpperCase()
          .trim() === iniUp
    );
    if (!conflictingInit) {
      remap.set(iniUp.toLowerCase(), canonId);
    }
  }

  const normNm = normalizePersonNameForMatch(teacher.name);
  if (normNm && normNm.length > 2 && !isPlaceholderTeacherName(teacher.name, iniUp)) {
    const conflictingName = (allTeachers || []).some(
      (other) =>
        other &&
        !other.mergedInto &&
        String(other.id).toLowerCase().trim() !== canonLow &&
        normalizePersonNameForMatch(other.name) === normNm
    );
    if (!conflictingName) {
      remap.set(normNm, canonId);
      remap.set(`norm::${normNm}`, canonId);
    }
  }

  return remap;
}

/**
 * @param {any} val
 * @param {Map<string, string>} aliasMap
 * @returns {{ next: any, changed: boolean }}
 */
function remapToken(val, aliasMap) {
  if (typeof val !== 'string' || !val.trim()) return { next: val, changed: false };
  const low = val.toLowerCase().trim();
  let mapped = aliasMap.get(low);
  if (!mapped) {
    const norm = normalizePersonNameForMatch(val);
    if (norm) mapped = aliasMap.get(`norm::${norm}`);
  }
  if (mapped && mapped !== val) return { next: mapped, changed: true };
  return { next: val, changed: false };
}

/**
 * @param {any} arr
 * @param {Map<string, string>} aliasMap
 * @returns {{ next: Array<any>, changed: boolean }}
 */
function remapTokenArray(arr, aliasMap) {
  if (!Array.isArray(arr) || arr.length === 0) return { next: arr, changed: false };
  let changed = false;
  /** @type {Array<any>} */
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const { next, changed: c } = remapToken(raw, aliasMap);
    if (c) changed = true;
    const key = typeof next === 'string' ? next.toLowerCase().trim() : next;
    if (seen.has(key)) {
      changed = true;
      continue;
    }
    seen.add(key);
    out.push(next);
  }
  return { next: changed ? out : arr, changed };
}

/**
 * @param {Array<any> | undefined} blocks
 * @param {Map<string, string>} aliasMap
 * @returns {number}
 */
function remapScheduleBlocksInPlace(blocks, aliasMap) {
  if (!Array.isArray(blocks)) return 0;
  let fixes = 0;
  for (const b of blocks) {
    if (!b || !Array.isArray(b.teachers)) continue;
    const res = remapTokenArray(b.teachers, aliasMap);
    if (res.changed) {
      b.teachers = res.next;
      fixes += 1;
    }
  }
  return fixes;
}

/**
 * Omskriver gamle ID'er, alias-mails og entydige navne/initialer til kanoniske e-mails på et helt semester.
 * @param {any} semester
 * @param {Map<string, string>} aliasMap
 * @returns {number}
 */
export function canonicalizeSemesterTeacherRefs(semester, aliasMap) {
  if (!semester || semester._isStub || !aliasMap || aliasMap.size === 0) return 0;
  let fixes = 0;

  const remapField = (obj, field) => {
    if (!obj || typeof obj[field] !== 'string') return;
    const res = remapToken(obj[field], aliasMap);
    if (res.changed) {
      obj[field] = res.next;
      fixes += 1;
    }
  };

  const remapArrField = (obj, field) => {
    if (!obj || !Array.isArray(obj[field])) return;
    const res = remapTokenArray(obj[field], aliasMap);
    if (res.changed) {
      obj[field] = res.next;
      fixes += 1;
    }
  };

  for (const off of semester.offerings || []) {
    if (!off) continue;
    remapArrField(off, 'teachers');
    remapField(off, 'updatedBy');
    remapField(off, 'lessonsUpdatedBy');
    for (const les of off.lessons || []) {
      if (!les) continue;
      remapField(les, 'teacher');
      remapArrField(les, 'teachers');
    }
    for (const ps of off.practiceStories || []) {
      remapField(ps, 'authorId');
    }
    for (const td of off.todos || []) {
      remapField(td, 'owner');
    }
    for (const rev of off.revisions || []) {
      if (!rev) continue;
      remapField(rev, 'user');
      if (rev.snapshot) {
        remapArrField(rev.snapshot, 'teachers');
        for (const sLes of rev.snapshot.lessons || []) {
          remapField(sLes, 'teacher');
          remapArrField(sLes, 'teachers');
        }
      }
    }
  }

  for (const sw of semester.specialWeeks || []) {
    if (!sw) continue;
    remapArrField(sw, 'leaders');
    fixes += remapScheduleBlocksInPlace(sw.schedule, aliasMap);
    for (const tr of sw.subTracks || []) {
      if (!tr) continue;
      remapArrField(tr, 'leaders');
      fixes += remapScheduleBlocksInPlace(tr.schedule, aliasMap);
    }
    for (const prop of sw.proposals || []) {
      remapField(prop, 'authorEmail');
      fixes += remapScheduleBlocksInPlace(prop?.schedule, aliasMap);
    }
  }

  for (const wk of semester.weeks || []) {
    for (const prop of wk?.proposals || []) {
      remapField(prop, 'authorEmail');
    }
  }

  for (const chk of semester.checklist || []) {
    remapField(chk, 'owner');
  }

  for (const ct of semester.crossThemes || []) {
    remapField(ct, 'owner');
  }

  for (const trItem of semester.trashBin || []) {
    remapField(trItem, 'deletedBy');
  }

  if (semester.teacherEmploymentOverrides && typeof semester.teacherEmploymentOverrides === 'object') {
    /** @type {Record<string, string>} */
    const curMap = semester.teacherEmploymentOverrides;
    /** @type {Record<string, string>} */
    const nextMap = {};
    let mapChanged = false;
    for (const [rawKey, empVal] of Object.entries(curMap)) {
      if (empVal !== 'fast' && empVal !== 'timelaerer') {
        mapChanged = true;
        continue;
      }
      const res = remapToken(rawKey, aliasMap);
      const targetKey = String(res.changed && res.next ? res.next : rawKey).trim();
      if (!targetKey) {
        mapChanged = true;
        continue;
      }
      if (res.changed) mapChanged = true;
      nextMap[targetKey] = empVal;
    }
    if (mapChanged) {
      semester.teacherEmploymentOverrides = nextMap;
      fixes += 1;
    }
  }

  return fixes;
}

/**
 * Omskriver gamle ID'er, alias-mails og entydige navne/initialer på et kortkursus-skoleår in-place.
 * @param {any} yearDoc
 * @param {Map<string, string>} aliasMap
 * @returns {number}
 */
export function canonicalizeShortCourseYearTeacherRefs(yearDoc, aliasMap) {
  if (!yearDoc || yearDoc._isStub || !aliasMap || aliasMap.size === 0) return 0;
  let fixes = 0;

  for (const frame of Object.values(yearDoc.sharedWeekFrames || {})) {
    fixes += remapScheduleBlocksInPlace(frame?.schedule, aliasMap);
    for (const subFr of frame?.frames || []) {
      fixes += remapScheduleBlocksInPlace(subFr?.schedule, aliasMap);
    }
  }

  for (const sc of yearDoc.courses || []) {
    if (!sc) continue;
    if (Array.isArray(sc.leaders)) {
      const res = remapTokenArray(sc.leaders, aliasMap);
      if (res.changed) {
        sc.leaders = res.next;
        fixes += 1;
      }
    }
    fixes += remapScheduleBlocksInPlace(sc.schedule, aliasMap);
    for (const tr of sc.subTracks || []) {
      if (!tr) continue;
      if (Array.isArray(tr.leaders)) {
        const res = remapTokenArray(tr.leaders, aliasMap);
        if (res.changed) {
          tr.leaders = res.next;
          fixes += 1;
        }
      }
      fixes += remapScheduleBlocksInPlace(tr.schedule, aliasMap);
    }
  }

  if (yearDoc.teacherWeekShares && typeof yearDoc.teacherWeekShares === 'object') {
    const nextShares = {};
    let shareChanged = false;
    for (const [k, v] of Object.entries(yearDoc.teacherWeekShares)) {
      const sepIdx = k.indexOf('::');
      if (sepIdx !== -1) {
        const wkPart = k.slice(0, sepIdx);
        const tidPart = k.slice(sepIdx + 2);
        const mapped = remapToken(tidPart, aliasMap);
        if (mapped.changed) {
          nextShares[`${wkPart}::${mapped.next}`] = v;
          shareChanged = true;
          fixes += 1;
          continue;
        }
      }
      nextShares[k] = v;
    }
    if (shareChanged) yearDoc.teacherWeekShares = nextShares;
  }

  return fixes;
}

/**
 * Håndhæver at lærer-tilknytninger på fag, temauger og korte kurser kun bruger de eksakte ID'er
 * oprettet under `👥 Lærere`. Ukendte/tilfældige e-mailadresser afvises.
 *
 * @param {Array<any> | null | undefined} rawTokens
 * @param {Array<any>} teachersList
 * @param {{ allowPlainInitials?: boolean }} [opts]
 * @returns {string[]}
 */
export function sanitizeCanonicalTeacherTokens(rawTokens, teachersList, { allowPlainInitials = false } = {}) {
  if (!Array.isArray(rawTokens) || rawTokens.length === 0) return [];
  /** @type {Map<string, any>} */
  const byEmailOrAlias = new Map();
  /** @type {Map<string, any>} */
  const byInit = new Map();
  /** @type {Map<string, any>} */
  const byName = new Map();

  for (const t of teachersList || []) {
    if (!t || !t.id || t.mergedInto) continue;
    const canonId = String(t.id).trim();
    const lowId = canonId.toLowerCase();
    byEmailOrAlias.set(lowId, t);
    if (Array.isArray(t.aliases)) {
      for (const al of t.aliases) {
        const alLow = String(al || '')
          .toLowerCase()
          .trim();
        if (alLow && (!byEmailOrAlias.has(alLow) || !t.archived)) {
          byEmailOrAlias.set(alLow, t);
        }
      }
    }
    if (t.initials) {
      const ini = String(t.initials).toUpperCase().trim();
      if (ini && (!byInit.has(ini) || !t.archived)) byInit.set(ini, t);
    }
    const normNm = normalizePersonNameForMatch(t.name);
    if (normNm && normNm.length > 2 && (!byName.has(normNm) || !t.archived)) {
      byName.set(normNm, t);
    }
  }

  /** @type {string[]} */
  const out = [];
  const seen = new Set();

  for (const raw of rawTokens) {
    const tok = String(raw || '').trim();
    if (!tok) continue;
    const low = tok.toLowerCase();
    const matched =
      byEmailOrAlias.get(low) ||
      byInit.get(tok.toUpperCase()) ||
      byName.get(normalizePersonNameForMatch(tok)) ||
      null;

    if (matched) {
      const exactId = String(matched.id);
      if (!seen.has(exactId)) {
        seen.add(exactId);
        out.push(exactId);
      }
      continue;
    }

    if (tok.includes('@')) {
      continue;
    }

    if (allowPlainInitials) {
      const cleanLabel = tok.slice(0, 40);
      if (!seen.has(cleanLabel)) {
        seen.add(cleanLabel);
        out.push(cleanLabel);
      }
    }
  }

  return out;
}
