/**
 * Ren, afhængighedsfri ISO/IEC 18004 QR-kode generator i Vanilla JS (`src/domain/qr-code.js`).
 * - Understøtter UTF-8 Byte-mode med Error Correction Level M (15 % fejlkorrektion) for Version 1–12 (op til ~280 bytes).
 * - Genererer skarp vektor-SVG helt offline uden tredjeparts-API'er eller npm-pakker.
 */

const QR_V1_12_ECC_M = [
  null,
  [16, 10, 1, 16, 0, 0],
  [28, 16, 1, 28, 0, 0],
  [44, 26, 1, 44, 0, 0],
  [64, 18, 2, 32, 0, 0],
  [86, 24, 2, 43, 0, 0],
  [108, 16, 4, 27, 0, 0],
  [124, 18, 4, 31, 0, 0],
  [154, 22, 2, 38, 2, 39],
  [182, 22, 3, 36, 2, 37],
  [216, 26, 4, 43, 1, 44],
  [254, 30, 1, 50, 4, 51],
  [290, 22, 6, 36, 2, 37]
];

const ALIGNMENT_CENTERS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58]
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const nxt = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      nxt[j] ^= poly[j];
      nxt[j + 1] ^= gfMul(poly[j], root);
    }
    poly = nxt;
  }
  return poly;
}

function computeRsRemainder(dataBytes, ecLen) {
  const gen = buildRsGeneratorPoly(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const byte of dataBytes) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(String(str || '')));
  }
  const encoded = unescape(encodeURIComponent(String(str || '')));
  return Array.from(encoded, (ch) => ch.charCodeAt(0));
}

function evaluateMaskCondition(maskId, r, c) {
  if (maskId === 0) return (r + c) % 2 === 0;
  if (maskId === 1) return r % 2 === 0;
  if (maskId === 2) return c % 3 === 0;
  if (maskId === 3) return (r + c) % 3 === 0;
  if (maskId === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
  if (maskId === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
  if (maskId === 6) return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
  return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
}

function writeFormatBits(grid, size, maskId) {
  const data5 = (0b00 << 3) | maskId;
  let rem = data5 << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  const fmt = ((data5 << 10) | rem) ^ 0x5412;

  const coordsLsbToMsb = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0]
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = coordsLsbToMsb[i];
    grid[r][c] = ((fmt >> i) & 1) === 1;
  }
  for (let i = 0; i < 8; i++) {
    grid[8][size - 1 - i] = ((fmt >> i) & 1) === 1;
  }
  for (let i = 8; i < 15; i++) {
    grid[size - 15 + i][8] = ((fmt >> i) & 1) === 1;
  }
}

function scoreMaskPenalty(grid, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) darkCount += 1;
      if (
        r < size - 1 &&
        c < size - 1 &&
        grid[r][c] === grid[r][c + 1] &&
        grid[r][c] === grid[r + 1][c] &&
        grid[r][c] === grid[r + 1][c + 1]
      ) {
        score += 3;
      }
    }
  }
  const pct = (darkCount * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/**
 * Indkoder en tekst/URL til et komplet QR-modul-gitter (`boolean[][]`).
 * @param {string} text
 * @returns {{ version: number, size: number, modules: boolean[][] }}
 */
export function encodeQrMatrix(text) {
  const payload = utf8Bytes(text) || [];
  let ver = 0;
  for (let v = 1; v <= 12; v++) {
    const entry = QR_V1_12_ECC_M[v];
    if (!entry) continue;
    const totalCw = entry[0];
    const lenBits = v <= 9 ? 8 : 16;
    if (4 + lenBits + payload.length * 8 <= totalCw * 8) {
      ver = v;
      break;
    }
  }
  if (!ver) {
    throw new Error('QR-indhold er for langt (maks. ~280 tegn).');
  }

  const spec = QR_V1_12_ECC_M[ver];
  if (!spec) throw new Error(`Ugyldig QR-version: ${ver}`);
  const [totalCw, ecPerBlk, g1Blks, g1Cw, g2Blks, g2Cw] = spec;
  const lenBits = ver <= 9 ? 8 : 16;
  /** @type {any[]} */
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(payload.length, lenBits);
  for (const b of payload) pushBits(b, 8);
  pushBits(0, Math.min(4, totalCw * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  /** @type {any[]} */
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let k = 0; k < 8; k++) val = (val << 1) | bits[i + k];
    codewords.push(val);
  }
  let pIdx = 0;
  while (codewords.length < totalCw) {
    codewords.push(pIdx % 2 === 0 ? 0xec : 0x11);
    pIdx += 1;
  }

  /** @type {any[]} */
  const dataBlocks = [];
  /** @type {any[]} */
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blks; i++) {
    const blk = codewords.slice(offset, offset + g1Cw);
    offset += g1Cw;
    dataBlocks.push(blk);
    ecBlocks.push(computeRsRemainder(blk, ecPerBlk));
  }
  for (let i = 0; i < g2Blks; i++) {
    const blk = codewords.slice(offset, offset + g2Cw);
    offset += g2Cw;
    dataBlocks.push(blk);
    ecBlocks.push(computeRsRemainder(blk, ecPerBlk));
  }

  /** @type {any[]} */
  const interleaved = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) {
      if (i < b.length) interleaved.push(b[i]);
    }
  }
  for (let i = 0; i < ecPerBlk; i++) {
    for (const eb of ecBlocks) interleaved.push(eb[i]);
  }

  /** @type {any[]} */
  const streamBits = [];
  for (const cw of interleaved) {
    for (let i = 7; i >= 0; i--) streamBits.push((cw >> i) & 1);
  }
  if (ver >= 2 && ver <= 6) {
    for (let i = 0; i < 7; i++) streamBits.push(0);
  }

  const size = ver * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = Boolean(dark);
      isFunc[r][c] = true;
    }
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inCore));
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  const centers = ALIGNMENT_CENTERS[ver];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(4 * ver + 9, 8, true);

  if (ver >= 7) {
    let rem = ver << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    const vInfo = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vInfo >> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc <= 1; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          modules[r][c] = bitIdx < streamBits.length ? streamBits[bitIdx] === 1 : false;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  let bestGrid = modules;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mId = 0; mId < 8; mId++) {
    const cand = modules.map((row) => [...row]);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && evaluateMaskCondition(mId, r, c)) {
          cand[r][c] = !cand[r][c];
        }
      }
    }
    writeFormatBits(cand, size, mId);
    const sc = scoreMaskPenalty(cand, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = cand;
    }
  }

  return { version: ver, size, modules: bestGrid };
}

/**
 * Renderer en skarp, skalerbar `<svg>` QR-kode for `text`.
 * @param {string} text
 * @param {{ margin?: number, darkColor?: string, lightColor?: string, sizePx?: number }} [opts]
 * @returns {string}
 */
export function renderQrCodeSvg(
  text,
  { margin = 3, darkColor = '#0f172a', lightColor = '#ffffff', sizePx = 240 } = {}
) {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + margin * 2;
  /** @type {any[]} */
  const subpaths = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        subpaths.push(`M${c + margin} ${r + margin}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR-kode"><rect width="${total}" height="${total}" fill="${lightColor}"/><path d="${subpaths.join('')}" fill="${darkColor}"/></svg>`;
}
