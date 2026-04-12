import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  isURL,
  getVersionForLength,
  encodeData,
  createMatrix,
  buildMatrix,
  placeCodewords,
  applyMask,
  chooseMask,
  generateQR,
} from '../src/qr-encode.js';

import { normalizeColor, calculateCanvasSize } from '../src/qr-gen.js';

import { t, MESSAGES } from '../src/i18n.js';

// ---------------------------------------------------------------------------
// isURL
// ---------------------------------------------------------------------------

describe('isURL', () => {
  test('recognises http URL', () => {
    assert.ok(isURL('http://example.com'));
  });

  test('recognises https URL', () => {
    assert.ok(isURL('https://sen.ltd/portfolio/'));
  });

  test('ignores plain text', () => {
    assert.ok(!isURL('hello world'));
  });

  test('ignores empty string', () => {
    assert.ok(!isURL(''));
  });

  test('ignores ftp scheme', () => {
    assert.ok(!isURL('ftp://example.com'));
  });

  test('handles leading whitespace', () => {
    assert.ok(isURL('  https://example.com'));
  });

  test('returns false for non-string', () => {
    assert.ok(!isURL(null));
    assert.ok(!isURL(42));
  });
});

// ---------------------------------------------------------------------------
// getVersionForLength
// ---------------------------------------------------------------------------

describe('getVersionForLength', () => {
  test('version 1 for small data at L', () => {
    // v1 L capacity = 17 bytes
    assert.equal(getVersionForLength(17, 'L'), 1);
  });

  test('version 1 is not enough for 18 bytes at L', () => {
    assert.ok(getVersionForLength(18, 'L') > 1);
  });

  test('returns null for data too long', () => {
    assert.equal(getVersionForLength(99999, 'L'), null);
  });

  test('higher EC level needs larger version for same data', () => {
    const vL = getVersionForLength(15, 'L');
    const vH = getVersionForLength(15, 'H');
    assert.ok(vH >= vL);
  });

  test('version 1 M can handle 14 bytes', () => {
    assert.equal(getVersionForLength(14, 'M'), 1);
  });
});

// ---------------------------------------------------------------------------
// encodeData
// ---------------------------------------------------------------------------

describe('encodeData', () => {
  test('returns codewords as Uint8Array', () => {
    const { codewords } = encodeData('HELLO', 'M');
    assert.ok(codewords instanceof Uint8Array);
    assert.ok(codewords.length > 0);
  });

  test('returns correct version for short text', () => {
    const { version } = encodeData('Hi', 'M');
    assert.ok(version >= 1 && version <= 10);
  });

  test('longer text yields larger version', () => {
    const { version: v1 } = encodeData('A', 'M');
    const { version: v2 } = encodeData('A'.repeat(100), 'M');
    assert.ok(v2 >= v1);
  });

  test('different EC levels produce different codeword counts', () => {
    // H needs more EC codewords → totalCodewords may differ or version differs
    const resL = encodeData('Hello QR', 'L');
    const resH = encodeData('Hello QR', 'H');
    // At minimum, versions or total sizes differ since H has more redundancy
    assert.ok(resH.version >= resL.version || resH.totalCodewords >= resL.totalCodewords);
  });

  test('unicode text is encoded', () => {
    const { codewords, version } = encodeData('こんにちは', 'M');
    assert.ok(codewords.length > 0);
    assert.ok(version >= 1);
  });

  test('URL text is encoded without error', () => {
    const { codewords } = encodeData('https://sen.ltd/portfolio/qr-scanner/', 'M');
    assert.ok(codewords.length > 0);
  });

  test('throws for overly long data', () => {
    assert.throws(() => encodeData('x'.repeat(3000), 'H'), /too long/i);
  });

  test('codeword count matches version total', () => {
    const { codewords, totalCodewords } = encodeData('TEST', 'M');
    assert.equal(codewords.length, totalCodewords);
  });
});

// ---------------------------------------------------------------------------
// createMatrix
// ---------------------------------------------------------------------------

describe('createMatrix', () => {
  test('version 1 matrix is 21x21', () => {
    const m = createMatrix(1);
    assert.equal(m.length, 21);
    assert.ok(m.every(row => row.length === 21));
  });

  test('version 2 matrix is 25x25', () => {
    const m = createMatrix(2);
    assert.equal(m.length, 25);
  });

  test('version 10 matrix is 57x57', () => {
    const m = createMatrix(10);
    assert.equal(m.length, 57);
  });

  test('all cells start as null', () => {
    const m = createMatrix(1);
    assert.ok(m.every(row => row.every(c => c === null)));
  });
});

// ---------------------------------------------------------------------------
// buildMatrix
// ---------------------------------------------------------------------------

describe('buildMatrix', () => {
  test('version 1 matrix has correct size', () => {
    const m = buildMatrix(1);
    assert.equal(m.length, 21);
  });

  test('finder pattern top-left corner is dark', () => {
    const m = buildMatrix(1);
    assert.equal(m[0][0], true);
  });

  test('finder pattern top-right corner is dark', () => {
    const m = buildMatrix(1);
    assert.equal(m[0][20], true);
  });

  test('finder pattern bottom-left corner is dark', () => {
    const m = buildMatrix(1);
    assert.equal(m[20][0], true);
  });

  test('timing pattern row 6 alternates', () => {
    const m = buildMatrix(1);
    // Row 6, cols 8-12 should alternate dark/light
    assert.equal(m[6][8], true);
    assert.equal(m[6][9], false);
    assert.equal(m[6][10], true);
  });

  test('function patterns leave data areas as null', () => {
    const m = buildMatrix(1);
    let nullCount = 0;
    for (const row of m) for (const c of row) if (c === null) nullCount++;
    // Version 1 has 21*21=441 modules, 208 data bits = 26 codewords * 8 bits
    // At least some null modules should exist for data placement
    assert.ok(nullCount > 0);
  });

  test('version 2 has alignment pattern', () => {
    const m = buildMatrix(2);
    // Alignment pattern center should be at (18, 18) for v2
    assert.equal(m[18][18], true);
  });
});

// ---------------------------------------------------------------------------
// placeCodewords
// ---------------------------------------------------------------------------

describe('placeCodewords', () => {
  test('returns matrix of same size', () => {
    const base = buildMatrix(1);
    const { codewords } = encodeData('A', 'M');
    const filled = placeCodewords(base, codewords);
    assert.equal(filled.length, 21);
  });

  test('no null data modules remain after placement', () => {
    const { codewords, version } = encodeData('TEST', 'M');
    const base = buildMatrix(version);
    const filled = placeCodewords(base, codewords);
    const nullCount = filled.flat().filter(v => v === null).length;
    assert.equal(nullCount, 0);
  });

  test('does not modify original matrix', () => {
    const base = buildMatrix(1);
    const origNull = base.flat().filter(v => v === null).length;
    const { codewords } = encodeData('A', 'M');
    placeCodewords(base, codewords);
    const afterNull = base.flat().filter(v => v === null).length;
    assert.equal(origNull, afterNull);
  });
});

// ---------------------------------------------------------------------------
// applyMask
// ---------------------------------------------------------------------------

describe('applyMask', () => {
  test('returns same-size matrix', () => {
    const base = buildMatrix(1);
    const { codewords } = encodeData('A', 'M');
    const filled = placeCodewords(base, codewords);
    const masked = applyMask(filled, 0);
    assert.equal(masked.length, filled.length);
  });

  test('applying same mask twice restores original', () => {
    const base = buildMatrix(1);
    const { codewords } = encodeData('A', 'M');
    const filled = placeCodewords(base, codewords);
    const masked = applyMask(filled, 3);
    const restored = applyMask(masked, 3);
    // All non-null values should match original
    for (let r = 0; r < filled.length; r++) {
      for (let c = 0; c < filled.length; c++) {
        if (filled[r][c] !== null) {
          assert.equal(restored[r][c], filled[r][c]);
        }
      }
    }
  });

  test('different mask patterns produce different matrices', () => {
    const base = buildMatrix(1);
    const { codewords } = encodeData('A', 'M');
    const filled = placeCodewords(base, codewords);
    const m0 = applyMask(filled, 0);
    const m1 = applyMask(filled, 1);
    // They should differ in at least one cell
    let differ = false;
    for (let r = 0; r < filled.length && !differ; r++) {
      for (let c = 0; c < filled.length && !differ; c++) {
        if (m0[r][c] !== m1[r][c]) differ = true;
      }
    }
    assert.ok(differ);
  });
});

// ---------------------------------------------------------------------------
// chooseMask
// ---------------------------------------------------------------------------

describe('chooseMask', () => {
  test('returns a value 0-7', () => {
    const { codewords, version } = encodeData('Hello', 'M');
    const base = buildMatrix(version);
    const filled = placeCodewords(base, codewords);
    const mask = chooseMask(filled, version, 'M');
    assert.ok(mask >= 0 && mask <= 7);
  });
});

// ---------------------------------------------------------------------------
// generateQR (integration)
// ---------------------------------------------------------------------------

describe('generateQR', () => {
  test('returns matrix, version, size', () => {
    const result = generateQR('Hello');
    assert.ok(Array.isArray(result.matrix));
    assert.ok(typeof result.version === 'number');
    assert.ok(typeof result.size === 'number');
  });

  test('matrix dimensions match size', () => {
    const { matrix, size } = generateQR('Hello');
    assert.equal(matrix.length, size);
    assert.ok(matrix.every(row => row.length === size));
  });

  test('all matrix values are boolean', () => {
    const { matrix } = generateQR('Test QR');
    for (const row of matrix) {
      for (const val of row) {
        assert.ok(typeof val === 'boolean');
      }
    }
  });

  test('version 1 for single char at L', () => {
    const { version } = generateQR('A', { ecLevel: 'L' });
    assert.equal(version, 1);
  });

  test('size = version * 4 + 17', () => {
    const { version, size } = generateQR('Hello World');
    assert.equal(size, version * 4 + 17);
  });

  test('ecLevel H produces valid matrix', () => {
    const { matrix } = generateQR('SEN LLC', { ecLevel: 'H' });
    assert.ok(Array.isArray(matrix));
    assert.ok(matrix.length >= 21);
  });

  test('URL input produces valid matrix', () => {
    const { matrix } = generateQR('https://sen.ltd/', { ecLevel: 'M' });
    assert.ok(matrix.length >= 21);
  });

  test('Japanese text produces valid matrix', () => {
    const { matrix } = generateQR('こんにちは世界', { ecLevel: 'M' });
    assert.ok(matrix.length >= 21);
  });

  test('different texts produce different matrices', () => {
    const { matrix: m1 } = generateQR('AAA');
    const { matrix: m2 } = generateQR('BBB');
    // At least one cell should differ
    let differ = false;
    const size = Math.min(m1.length, m2.length);
    for (let r = 0; r < size && !differ; r++) {
      for (let c = 0; c < size && !differ; c++) {
        if (m1[r][c] !== m2[r][c]) differ = true;
      }
    }
    assert.ok(differ);
  });
});

// ---------------------------------------------------------------------------
// normalizeColor
// ---------------------------------------------------------------------------

describe('normalizeColor', () => {
  test('passes through valid hex', () => {
    assert.equal(normalizeColor('#ff0000'), '#ff0000');
  });

  test('expands short hex', () => {
    assert.equal(normalizeColor('#f00'), '#ff0000');
  });

  test('returns black for invalid input', () => {
    assert.equal(normalizeColor('invalid'), '#000000');
  });

  test('returns black for non-string', () => {
    assert.equal(normalizeColor(null), '#000000');
    assert.equal(normalizeColor(42), '#000000');
  });

  test('handles white', () => {
    assert.equal(normalizeColor('#ffffff'), '#ffffff');
  });
});

// ---------------------------------------------------------------------------
// calculateCanvasSize
// ---------------------------------------------------------------------------

describe('calculateCanvasSize', () => {
  test('returns positive number', () => {
    const size = calculateCanvasSize(256, 1);
    assert.ok(size > 0);
  });

  test('returns a clean multiple of module size', () => {
    // For v1, size = 21 modules + 8 quiet = 29 total modules
    const size = calculateCanvasSize(256, 1);
    const total = 21 + 8;
    assert.equal(size % total, 0);
  });

  test('larger desired size returns larger or equal result', () => {
    const s1 = calculateCanvasSize(200, 1);
    const s2 = calculateCanvasSize(400, 1);
    assert.ok(s2 >= s1);
  });

  test('works for version 10', () => {
    const size = calculateCanvasSize(500, 10);
    assert.ok(size > 0);
    // v10 = 57 modules + 8 quiet = 65 total
    assert.equal(size % 65, 0);
  });
});

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------

describe('i18n', () => {
  test('MESSAGES has ja and en keys', () => {
    assert.ok('ja' in MESSAGES);
    assert.ok('en' in MESSAGES);
  });

  test('t() returns ja translation', () => {
    assert.equal(t('ja', 'title'), 'QR コード');
  });

  test('t() returns en translation', () => {
    assert.equal(t('en', 'title'), 'QR Code');
  });

  test('t() falls back to en for unknown lang', () => {
    assert.equal(t('fr', 'title'), 'QR Code');
  });

  test('t() returns key for unknown key', () => {
    assert.equal(t('en', 'nonExistentKey'), 'nonExistentKey');
  });

  test('both languages have same keys', () => {
    const jaKeys = Object.keys(MESSAGES.ja).sort();
    const enKeys = Object.keys(MESSAGES.en).sort();
    assert.deepEqual(jaKeys, enKeys);
  });
});
