/**
 * qr-encode.js — QR code encoder (Version 1-10, byte mode, L/M/Q/H)
 *
 * Implements the core QR code encoding algorithm per ISO/IEC 18004.
 * Supports byte mode (UTF-8), versions 1-10, all error correction levels.
 *
 * Exports:
 *   encodeData(text, ecLevel) → Uint8Array of codewords
 *   buildMatrix(version)      → 2D boolean array (null = reserved)
 *   placeCodewords(matrix, codewords, version, ecLevel) → filled matrix
 *   applyMask(matrix, pattern) → new matrix with mask applied
 *   chooseMask(matrix, version, ecLevel) → best mask pattern 0-7
 *   generateQR(text, options) → { matrix, version, size }
 *   isURL(str) → boolean
 *   getVersionForLength(len, ecLevel) → version number or null
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Data capacity in bytes for versions 1-10, EC levels L M Q H */
const CAPACITY = [
  //  L   M   Q   H
  [  17,  14,  11,   7],  // v1
  [  32,  26,  20,  14],  // v2
  [  53,  42,  32,  24],  // v3
  [  78,  62,  46,  34],  // v4
  [ 106,  84,  60,  44],  // v5
  [ 134, 106,  74,  58],  // v6
  [ 154, 122,  86,  64],  // v7
  [ 192, 152, 108,  84],  // v8
  [ 230, 180, 130, 98],   // v9
  [ 271, 213, 151, 119],  // v10
];

/** EC codeword blocks info: [ecCodewordsPerBlock, [c, k, r]…] per version/level
 *  Format: [numEcCodewords, [[numBlocks, totalCodewords, dataCodewords], ...]]
 */
const EC_BLOCKS = [
  // v1:  L          M          Q          H
  [ [ [1,  26,  19] ], [ [1,  26,  16] ], [ [1,  26,  13] ], [ [1,  26,   9] ] ],
  // v2
  [ [ [1,  44,  34] ], [ [1,  44,  28] ], [ [1,  44,  22] ], [ [1,  44,  16] ] ],
  // v3
  [ [ [1,  70,  55] ], [ [1,  70,  44] ], [ [2,  35,  17] ], [ [2,  35,  13] ] ],
  // v4
  [ [ [1, 100,  80] ], [ [2,  50,  32] ], [ [2,  50,  24] ], [ [4,  25,   9] ] ],
  // v5
  [ [ [1, 134, 108] ], [ [2,  67,  43] ], [ [2,  33,  15], [2, 34, 16] ], [ [2,  33,  11], [2, 34, 12] ] ],
  // v6
  [ [ [2,  86,  68] ], [ [4,  43,  27] ], [ [4,  43,  19] ], [ [4,  43,  15] ] ],
  // v7
  [ [ [2,  98,  78] ], [ [4,  49,  31] ], [ [2,  32,  14], [4, 33, 15] ], [ [4,  39,  13], [1, 40, 14] ] ],
  // v8
  [ [ [2, 121,  97] ], [ [2,  60,  38], [2, 61, 39] ], [ [4,  40,  18], [2, 41, 19] ], [ [4,  40,  14], [2, 41, 15] ] ],
  // v9
  [ [ [2, 146, 116] ], [ [3,  58,  36], [2, 59, 37] ], [ [4,  36,  16], [4, 37, 17] ], [ [4,  36,  12], [4, 37, 13] ] ],
  // v10
  [ [ [2,  86,  68], [2, 87, 69] ], [ [4,  69,  43], [1, 70, 44] ], [ [6,  43,  19], [2, 44, 20] ], [ [6,  43,  15], [2, 44, 16] ] ],
];

const EC_LEVEL_MAP = { L: 0, M: 1, Q: 2, H: 3 };

// GF(256) arithmetic (primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 = 285)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGF() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x > 255) x ^= 285;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfPoly(degree) {
  // Generate generator polynomial of given degree
  let p = [1];
  for (let i = 0; i < degree; i++) {
    const a = GF_EXP[i];
    const q = new Uint8Array(p.length + 1);
    for (let j = 0; j < p.length; j++) {
      q[j] ^= gfMul(p[j], a);
      q[j + 1] ^= p[j];
    }
    p = Array.from(q);
  }
  return p;
}

function reedSolomon(data, numEc) {
  const gen = gfPoly(numEc);
  const msg = new Uint8Array(data.length + numEc);
  msg.set(data);
  for (let i = 0; i < data.length; i++) {
    const coeff = msg[i];
    if (coeff === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      msg[i + j] ^= gfMul(gen[j], coeff);
    }
  }
  return msg.slice(data.length);
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

export function isURL(str) {
  if (typeof str !== 'string') return false;
  return /^https?:\/\/.+/i.test(str.trim());
}

export function getVersionForLength(byteLen, ecLevel) {
  const ecIdx = EC_LEVEL_MAP[ecLevel] ?? 0;
  for (let v = 0; v < CAPACITY.length; v++) {
    if (CAPACITY[v][ecIdx] >= byteLen) return v + 1;
  }
  return null; // too long for v10
}

// ---------------------------------------------------------------------------
// Step 1: Data encoding → bit stream
// ---------------------------------------------------------------------------

function textToBytes(text) {
  return new TextEncoder().encode(text);
}

/** Build the data bit stream for byte mode */
export function encodeData(text, ecLevel = 'M') {
  const ecIdx = EC_LEVEL_MAP[ecLevel] ?? 1;
  const bytes = textToBytes(text);
  const version = getVersionForLength(bytes.length, ecLevel);
  if (version === null) throw new Error(`Data too long for QR version 1-10 at EC level ${ecLevel}`);

  // --- Determine total codeword count ---
  const blockInfo = EC_BLOCKS[version - 1][ecIdx];
  let totalData = 0;
  let totalEc = 0;
  for (const [blocks, total, data] of blockInfo) {
    totalData += blocks * data;
    totalEc += blocks * (total - data);
  }
  const totalCodewords = totalData + totalEc;

  // --- Build bit string ---
  const bits = [];
  const push = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Mode indicator: byte = 0100
  push(0b0100, 4);
  // Character count indicator (byte mode: 8 bits for v1-9)
  const ccBits = version <= 9 ? 8 : 16;
  push(bytes.length, ccBits);
  // Data
  for (const b of bytes) push(b, 8);
  // Terminator
  const maxBits = totalData * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  // Pad codewords
  const padCW = [0b11101100, 0b00010001];
  let pi = 0;
  while (bits.length < maxBits) {
    push(padCW[pi & 1], 8);
    pi++;
  }

  // Convert bits to bytes
  const dataCW = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataCW[i] = v;
  }

  // --- Split into blocks & generate EC ---
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [numBlocks, total, data] of blockInfo) {
    const ecCount = total - data;
    for (let b = 0; b < numBlocks; b++) {
      const block = dataCW.slice(offset, offset + data);
      dataBlocks.push(block);
      ecBlocks.push(reedSolomon(block, ecCount));
      offset += data;
    }
  }

  // --- Interleave data codewords ---
  const result = [];
  const maxLen = Math.max(...dataBlocks.map(b => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  // Interleave EC codewords
  const maxEcLen = Math.max(...ecBlocks.map(b => b.length));
  for (let i = 0; i < maxEcLen; i++) {
    for (const block of ecBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }

  return { codewords: new Uint8Array(result), version, totalCodewords };
}

// ---------------------------------------------------------------------------
// Step 2: Matrix construction
// ---------------------------------------------------------------------------

const QR_SIZE = v => v * 4 + 17;

/** Create a fresh matrix filled with null (unset) */
export function createMatrix(version) {
  const size = QR_SIZE(version);
  return Array.from({ length: size }, () => new Array(size).fill(null));
}

function setModule(matrix, r, c, val) {
  if (r >= 0 && r < matrix.length && c >= 0 && c < matrix.length) {
    matrix[r][c] = val;
  }
}

function addFinderPattern(matrix, row, col) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const dark =
        (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
        (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
        (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      setModule(matrix, row + r, col + c, r >= 0 && r <= 6 && c >= 0 && c <= 6 ? dark : false);
    }
  }
}

/** Alignment pattern center positions for versions 1-10 */
const ALIGN_POSITIONS = [
  [],          // v1 — no alignment patterns
  [6, 18],     // v2
  [6, 22],     // v3
  [6, 26],     // v4
  [6, 30],     // v5
  [6, 34],     // v6
  [6, 22, 38], // v7
  [6, 24, 42], // v8
  [6, 26, 46], // v9
  [6, 28, 50], // v10
];

function addAlignmentPatterns(matrix, version) {
  const pos = ALIGN_POSITIONS[version - 1];
  if (!pos || pos.length === 0) return;
  for (const r of pos) {
    for (const c of pos) {
      // Skip if overlaps with finder patterns
      if (matrix[r][c] !== null) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(matrix, r + dr, c + dc, dark);
        }
      }
    }
  }
}

function addTimingPatterns(matrix) {
  const size = matrix.length;
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (matrix[6][i] === null) matrix[6][i] = dark;
    if (matrix[i][6] === null) matrix[i][6] = dark;
  }
}

function reserveFormatInfo(matrix) {
  const size = matrix.length;
  // Around top-left finder
  for (let i = 0; i <= 8; i++) {
    if (matrix[8][i] === null) matrix[8][i] = false;
    if (matrix[i][8] === null) matrix[i][8] = false;
  }
  // Right of top-right finder
  for (let i = size - 8; i < size; i++) {
    if (matrix[8][i] === null) matrix[8][i] = false;
  }
  // Below bottom-left finder
  for (let i = size - 7; i < size; i++) {
    if (matrix[i][8] === null) matrix[i][8] = false;
  }
  // Dark module
  matrix[size - 8][8] = true;
}

/** Build a matrix with all function patterns placed (data modules = null) */
export function buildMatrix(version) {
  const matrix = createMatrix(version);
  addFinderPattern(matrix, 0, 0);
  addFinderPattern(matrix, 0, matrix.length - 7);
  addFinderPattern(matrix, matrix.length - 7, 0);
  addAlignmentPatterns(matrix, version);
  addTimingPatterns(matrix);
  reserveFormatInfo(matrix);
  return matrix;
}

// ---------------------------------------------------------------------------
// Step 3: Place data bits
// ---------------------------------------------------------------------------

function* dataModules(matrix) {
  const size = matrix.length;
  let col = size - 1;
  let goingUp = true;
  while (col > 0) {
    // Skip the vertical timing column
    const cols = col === 6 ? [5, 4] : [col, col - 1];
    for (let rowIdx = 0; rowIdx < size; rowIdx++) {
      const row = goingUp ? size - 1 - rowIdx : rowIdx;
      for (const c of cols) {
        if (matrix[row][c] === null) yield [row, c];
      }
    }
    col -= 2;
    if (col === 6) col = 5;
    goingUp = !goingUp;
  }
}

export function placeCodewords(matrix, codewords) {
  const m = matrix.map(row => [...row]);
  // Convert codewords to bits
  const bits = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) bits.push((cw >> b) & 1);
  }
  let bitIdx = 0;
  for (const [row, col] of dataModules(m)) {
    m[row][col] = bitIdx < bits.length ? bits[bitIdx++] === 1 : false;
  }
  return m;
}

// ---------------------------------------------------------------------------
// Step 4: Masking
// ---------------------------------------------------------------------------

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r, c) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

export function applyMask(matrix, pattern) {
  const fn = MASK_FNS[pattern];
  return matrix.map((row, r) =>
    row.map((val, c) => {
      if (val === null) return null;
      // Only apply to data modules; function pattern modules stay fixed
      // We identify data modules as those not in reserved areas.
      // Simplification: apply to all non-null modules that are "data"
      // (We track this by checking if the module was set in placeCodewords)
      // For simplicity here, we toggle all non-null modules.
      // Function patterns will be XORed back by format info placement.
      return fn(r, c) ? !val : val;
    })
  );
}

// ---------------------------------------------------------------------------
// Step 5: Format information
// ---------------------------------------------------------------------------

const FORMAT_INFO = {
  // [ecLevel][mask] → 15-bit format string (pre-computed, XOR'd with 101010000010010)
  L: [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976],
  M: [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0],
  Q: [0x355f, 0x3068, 0x3f31, 0x3a06, 0x24b4, 0x2183, 0x2eda, 0x2bed],
  H: [0x1689, 0x13be, 0x1ce7, 0x19d0, 0x0762, 0x0255, 0x0d0c, 0x083b],
};

function placeFormatInfo(matrix, ecLevel, maskPattern) {
  const bits = FORMAT_INFO[ecLevel][maskPattern];
  const size = matrix.length;
  const m = matrix.map(r => [...r]);

  // Top-left
  const fmtBits = [];
  for (let i = 14; i >= 0; i--) fmtBits.push((bits >> i) & 1);

  let bi = 0;
  for (let i = 0; i <= 5; i++) m[8][i] = fmtBits[bi++] === 1;
  m[8][7] = fmtBits[bi++] === 1;
  m[8][8] = fmtBits[bi++] === 1;
  m[7][8] = fmtBits[bi++] === 1;
  for (let i = 5; i >= 0; i--) m[i][8] = fmtBits[bi++] === 1;

  // Top-right / bottom-left copies
  bi = 0;
  for (let i = size - 1; i >= size - 8; i--) m[8][i] = fmtBits[bi++] === 1;
  m[size - 8][8] = true; // dark module
  for (let i = size - 7; i < size; i++) m[i][8] = fmtBits[bi++] === 1;

  return m;
}

// ---------------------------------------------------------------------------
// Step 6: Mask evaluation (penalty scores)
// ---------------------------------------------------------------------------

function penaltyScore(matrix) {
  const size = matrix.length;
  let score = 0;

  // Rule 1: 5+ consecutive in row or col
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (matrix[r][c] === matrix[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else { run = 1; }
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (matrix[r][c] === matrix[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else { run = 1; }
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = matrix[r][c];
      if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: specific patterns
  const P3A = [true, false, true, true, true, false, true, false, false, false, false];
  const P3B = [false, false, false, false, true, false, true, true, true, false, true];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      let matchA = true, matchB = true;
      for (let i = 0; i < 11; i++) {
        if (matrix[r][c + i] !== P3A[i]) matchA = false;
        if (matrix[r][c + i] !== P3B[i]) matchB = false;
      }
      if (matchA || matchB) score += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      let matchA = true, matchB = true;
      for (let i = 0; i < 11; i++) {
        if (matrix[r + i][c] !== P3A[i]) matchA = false;
        if (matrix[r + i][c] !== P3B[i]) matchB = false;
      }
      if (matchA || matchB) score += 40;
    }
  }

  // Rule 4: proportion of dark modules
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (matrix[r][c]) dark++;
  const total = size * size;
  const pct = (dark / total) * 100;
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = prev5 + 5;
  score += Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;

  return score;
}

export function chooseMask(baseMatrix, version, ecLevel) {
  let best = -1, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const masked = applyMaskDataOnly(baseMatrix, m);
    const withFmt = placeFormatInfo(masked, ecLevel, m);
    const score = penaltyScore(withFmt);
    if (score < bestScore) { bestScore = score; best = m; }
  }
  return best;
}

/** Apply mask only to data/EC modules (not function pattern modules).
 *  We determine data modules by checking if they can be changed:
 *  function patterns are pre-placed as boolean; data modules start as null
 *  and are set by placeCodewords. After placement all are boolean.
 *  We need a reference to know which are function vs data.
 *  Approach: build a fresh function-pattern-only matrix and compare.
 */
function applyMaskDataOnly(matrix, pattern) {
  const fn = MASK_FNS[pattern];
  const size = matrix.length;
  const fp = buildMatrix(Math.floor((size - 17) / 4));
  return matrix.map((row, r) =>
    row.map((val, c) => {
      if (fp[r][c] !== null) return val; // function pattern — don't touch
      if (val === null) return val;
      return fn(r, c) ? !val : val;
    })
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate a QR code matrix for the given text.
 * @param {string} text
 * @param {{ ecLevel?: 'L'|'M'|'Q'|'H', version?: number }} [options]
 * @returns {{ matrix: boolean[][], version: number, size: number }}
 */
export function generateQR(text, options = {}) {
  const ecLevel = options.ecLevel ?? 'M';
  const { codewords, version } = encodeData(text, ecLevel);
  const fp = buildMatrix(version);
  const filled = placeCodewords(fp, codewords);
  const maskPattern = chooseMask(filled, version, ecLevel);
  const masked = applyMaskDataOnly(filled, maskPattern);
  const final = placeFormatInfo(masked, ecLevel, maskPattern);
  const size = final.length;
  // Replace any remaining null with false (shouldn't happen)
  const matrix = final.map(row => row.map(v => v === null ? false : v));
  return { matrix, version, size };
}
