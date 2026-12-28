/**
 * Sikker ID-generering og selvreparering af skemabrikker (`src/domain/schedule-block-id.js`).
 * - Garanterer globalt unikke ID'er på nye og duplikerede skemabrikker (selv inden for samme millisekund).
 * - Reparerer eksisterende skemaer, der har fået ødelagte `$Date.now`-ID'er eller dublet-ID'er:
 *   • Identiske spøgelses-kloner på præcis samme dag, tid og titel fjernes automatisk (løser halv-bredde-fejlen).
 *   • Forskellige brikker med samme ID bevares alle og tildeles hvert sit friske, unikke ID.
 *   • Forgiftede `$Date.now`-tombstones fjernes fra `deletedIds`, så sync-motoren ikke skjuler brikker.
 */

let blockIdSeqCounter = 0;

/**
 * Genererer et garanteret unikt ID til en skemabrik.
 * @param {string} [prefix='blk']
 * @returns {string}
 */
export function createUniqueScheduleBlockId(prefix = 'blk') {
  blockIdSeqCounter = (blockIdSeqCounter + 1) % 1000000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${Date.now()}-${blockIdSeqCounter.toString(36)}-${rand}`;
}

/**
 * @param {unknown} rawId
 * @returns {boolean}
 */
function isBrokenBlockId(rawId) {
  if (typeof rawId !== 'string') return true;
  const trimmed = rawId.trim();
  if (!trimmed) return true;
  return trimmed.includes('$Date.now') || trimmed.includes('$Math.random');
}

/**
 * @param {Record<string, any>} b
 * @returns {string}
 */
function buildBlockContentSignature(b) {
  return [
    String(b.day || ''),
    String(b.start || ''),
    String(b.end || ''),
    String(b.title || '').trim(),
    String(b.type || ''),
    String(b.note || '').trim(),
    String(b.teacherNote || '').trim()
  ].join('|');
}

/**
 * Renser og reparerer et array af skemabrikker samt evt. tilhørende `deletedIds`-map.
 *
 * @param {Array<any> | null | undefined} blocks
 * @param {Record<string, any> | null | undefined} [deletedIdsMap=null]
 * @returns {{ list: Array<any>, fixed: number }}
 */
export function healScheduleBlocksArray(blocks, deletedIdsMap = null) {
  let fixed = 0;

  if (deletedIdsMap && typeof deletedIdsMap === 'object') {
    for (const key of Object.keys(deletedIdsMap)) {
      if (isBrokenBlockId(key)) {
        delete deletedIdsMap[key];
        fixed += 1;
      }
    }
  }

  if (!Array.isArray(blocks)) {
    return { list: [], fixed: fixed + 1 };
  }

  /** @type {Set<string>} */
  const usedFinalIds = new Set();
  /** @type {Map<string, Set<string>>} */
  const seenRawIdSignatures = new Map();
  /** @type {Array<any>} */
  const out = [];

  for (const b of blocks) {
    if (!b || typeof b !== 'object') {
      fixed += 1;
      continue;
    }

    const rawId = typeof b.id === 'string' ? b.id.trim() : '';
    const rawKey = rawId || '__missing_id__';
    const sig = buildBlockContentSignature(b);

    let sigSet = seenRawIdSignatures.get(rawKey);
    if (sigSet && sigSet.has(sig)) {
      // Eksakt spøgelses-dublet med samme rå ID, dag, tid og titel -> drop klonen
      fixed += 1;
      continue;
    }
    if (!sigSet) {
      sigSet = new Set();
      seenRawIdSignatures.set(rawKey, sigSet);
    }
    sigSet.add(sig);

    const needsFreshId = isBrokenBlockId(rawId) || usedFinalIds.has(rawId);
    if (needsFreshId) {
      let nextId = createUniqueScheduleBlockId('blk');
      while (usedFinalIds.has(nextId)) {
        nextId = createUniqueScheduleBlockId('blk');
      }
      usedFinalIds.add(nextId);
      out.push({ ...b, id: nextId });
      fixed += 1;
    } else {
      usedFinalIds.add(rawId);
      out.push(b);
    }
  }

  return { list: out, fixed };
}
