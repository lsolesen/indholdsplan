import { autoInferVihMetaFromTitle } from './calendar-meta.js';

/**
 * Parser en `OVERSIGT`-CSV (fra Google Sheets / Excel med kolonnerne Dag, Dato, VIH, VIES, KURSUS, Uge, UDFORDRING, LØSNING)
 * direkte til `masterCalendar.days`-format!
 */
export function parseOversigtCsvText(csvText) {
  /** @type {any[]} */
  const rows = [];
  let cur = '';
  let inQuotes = false;
  /** @type {any[]} */
  let row = [];
  const src = String(csvText || '').replace(/\r\n/g, '\n');

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const nxt = src[i + 1];
    if (inQuotes) {
      if (ch === '"' && nxt === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',' || (ch === ';' && !src.slice(0, 120).includes(','))) {
        row.push(cur);
        cur = '';
      } else if (ch === '\n') {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  if (cur || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }

  const outDays = {};
  const nowIso = new Date().toISOString();
  let importedCount = 0;

  for (const r of rows) {
    // Find kolonne med ISO-dato (typisk indeks 1, men vi scanner også kolonne 0..2)
    let dateIdx = -1;
    for (let c = 0; c < Math.min(3, r.length); c++) {
      if (/^20\d{2}-\d{2}-\d{2}$/.test((r[c] || '').trim())) {
        dateIdx = c;
        break;
      }
    }
    if (dateIdx === -1) continue;
    const iso = r[dateIdx].trim();
    const cleanCell = (v) =>
      String(v || '')
        .replace(/\s+/g, ' ')
        .trim();
    const vihTxt = cleanCell(r[dateIdx + 1]);
    const viesTxt = cleanCell(r[dateIdx + 2]);
    const kursusTxt = cleanCell(r[dateIdx + 3]);
    const udfTxt = cleanCell(r[dateIdx + 5]);
    const losTxt = cleanCell(r[dateIdx + 6]);

    if (!vihTxt && !viesTxt && !kursusTxt && !udfTxt && !losTxt) continue;
    const entry = {};
    if (vihTxt) {
      const meta = autoInferVihMetaFromTitle(vihTxt);
      entry.vih = {
        title: vihTxt,
        ...meta,
        time: '',
        notes: '',
        viggo: { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      };
    }
    if (viesTxt) {
      entry.vies = {
        title: viesTxt,
        status: viesTxt.includes('?') || /^evt\b/i.test(viesTxt) ? 'tentative' : 'confirmed',
        viggo: { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      };
    }
    if (kursusTxt) {
      entry.kursus = {
        title: kursusTxt,
        status: 'confirmed',
        viggo: { synced: false, sig: '', by: '', at: '' },
        updatedAt: nowIso
      };
    }
    if (udfTxt || losTxt) {
      entry.coordNote = [udfTxt, losTxt].filter(Boolean).join(' — ');
      entry.coordUpdatedAt = nowIso;
    }
    outDays[iso] = entry;
    importedCount++;
  }

  return { outDays, importedCount };
}
