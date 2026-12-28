/**
 * Ren domænelogik til side-om-side placering af overlappende skemabrikker (src/domain/).
 * Sikrer at samtidige, aktive skemabrikker i Grundskema, Uge-for-uge, Temauger/Rejser,
 * Fuldskærm og A4/PDF-print aldrig skjuler hinanden, men fordeles pænt side om side.
 */

import { timeToMinutes } from './schedule-time.js';

/**
 * Beregner kolonneplacering (`colIndex`, `colSpan`, `totalCols`, `leftPct`, `widthPct`)
 * for en dags synlige skemabrikker (efter evt. aflyste/overskrevne brikker er filtreret væk).
 *
 * - To brikker som kun rører hinanden (fx 09:00–10:30 og 10:30–12:00) overlapper IKKE -> begge får 100 % bredde.
 * - Sammenhængende overlap-klynger (2, 3 eller flere brikker) fordeles i kolonner side om side.
 * - En brik udvider sig automatisk over tomme nabokolonner (`colSpan`), hvis ingen anden brik overlapper der.
 *
 * @param {Array<{ id?: string, start?: string, end?: string, title?: string }>} blocks
 * @returns {Map<string, import('../types.js').ScheduleBlockLayout>}
 */
export function computeDayBlocksSideBySideLayout(blocks) {
  /** @type {Map<string, import('../types.js').ScheduleBlockLayout>} */
  const result = new Map();
  if (!Array.isArray(blocks) || blocks.length === 0) return result;

  /** @type {Set<string>} */
  const seenBaseKeys = new Set();
  const items = blocks.map((b, origIdx) => {
    const startMin = timeToMinutes(b.start);
    const rawEnd = timeToMinutes(b.end);
    const endMin = Math.max(startMin + 15, rawEnd);
    const baseKey = String(b.id || `idx_${origIdx}`);
    const isDupKey = seenBaseKeys.has(baseKey);
    seenBaseKeys.add(baseKey);
    const key = isDupKey ? `${baseKey}__idx_${origIdx}` : baseKey;
    return {
      key,
      startMin,
      endMin,
      dur: endMin - startMin,
      title: String(b.title || ''),
      origIdx
    };
  });

  // Sortér kronologisk: tidligste start først, længste varighed først, derefter stabil original rækkefølge
  items.sort((a, b) => a.startMin - b.startMin || b.dur - a.dur || a.origIdx - b.origIdx);

  // 1) Opdel i uafhængige overlap-klynger (connected components)
  /** @type {Array<typeof items>} */
  const clusters = [];
  /** @type {any[]} */
  let curCluster = [];
  let clusterMaxEnd = -1;

  for (const item of items) {
    if (curCluster.length === 0) {
      curCluster = [item];
      clusterMaxEnd = item.endMin;
    } else if (item.startMin < clusterMaxEnd) {
      curCluster.push(item);
      if (item.endMin > clusterMaxEnd) clusterMaxEnd = item.endMin;
    } else {
      clusters.push(curCluster);
      curCluster = [item];
      clusterMaxEnd = item.endMin;
    }
  }
  if (curCluster.length > 0) clusters.push(curCluster);

  // 2) Tildel kolonner inden for hver klynge + udvid colSpan over frie nabokolonner
  for (const cluster of clusters) {
    /** @type {Array<typeof items>} */
    const columns = [];
    /** @type {Array<{ item: (typeof items)[number], colIndex: number }>} */
    const placed = [];

    for (const item of cluster) {
      let chosenCol = -1;
      for (let c = 0; c < columns.length; c++) {
        const lastInCol = columns[c][columns[c].length - 1];
        if (lastInCol.endMin <= item.startMin) {
          chosenCol = c;
          break;
        }
      }
      if (chosenCol === -1) {
        chosenCol = columns.length;
        columns.push([]);
      }
      columns[chosenCol].push(item);
      placed.push({ item, colIndex: chosenCol });
    }

    const totalCols = Math.max(1, columns.length);

    for (const entry of placed) {
      let colSpan = 1;
      for (let nextCol = entry.colIndex + 1; nextCol < totalCols; nextCol++) {
        const collides = columns[nextCol].some(
          (other) => other.startMin < entry.item.endMin && entry.item.startMin < other.endMin
        );
        if (collides) break;
        colSpan += 1;
      }

      const leftPct = (entry.colIndex / totalCols) * 100;
      const widthPct = (colSpan / totalCols) * 100;

      result.set(entry.item.key, {
        colIndex: entry.colIndex,
        colSpan,
        totalCols,
        leftPct,
        widthPct,
        isSideBySide: totalCols > 1
      });
    }
  }

  return result;
}

/**
 * Formaterer inline horisontal positionering (`left`, `width`, `right`) ud fra beregnet side-om-side layout.
 * @param {import('../types.js').ScheduleBlockLayout | undefined | null} layout
 * @param {number} [edgePx=2]
 * @param {number} [gapPx=2]
 * @returns {string}
 */
export function formatBlockHorizontalStyle(layout, edgePx = 2, gapPx = 2) {
  if (!layout || layout.totalCols <= 1) {
    return `left:${edgePx}px;right:${edgePx}px;`;
  }
  const isFirst = layout.colIndex === 0;
  const isLast = layout.colIndex + layout.colSpan >= layout.totalCols;
  const leftOffset = isFirst ? edgePx : Math.ceil(gapPx / 2);
  const rightOffset = isLast ? edgePx : Math.floor(gapPx / 2);
  const totalInset = leftOffset + rightOffset;

  return `left:calc(${layout.leftPct.toFixed(4)}% + ${leftOffset}px);width:calc(${layout.widthPct.toFixed(4)}% - ${totalInset}px);right:auto;`;
}
