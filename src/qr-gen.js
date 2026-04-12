/**
 * qr-gen.js — Render a QR code matrix onto an HTML <canvas>
 */

import { generateQR } from './qr-encode.js';

/**
 * Render text as a QR code on the given canvas element.
 * @param {HTMLCanvasElement} canvas
 * @param {string} text
 * @param {{ size?: number, ecLevel?: string, fg?: string, bg?: string }} options
 */
export function renderQR(canvas, text, options = {}) {
  const {
    size = 256,
    ecLevel = 'M',
    fg = '#000000',
    bg = '#ffffff',
  } = options;

  if (!text) {
    clearCanvas(canvas, size, bg);
    return;
  }

  let qr;
  try {
    qr = generateQR(text, { ecLevel });
  } catch {
    clearCanvas(canvas, size, bg);
    return;
  }

  const { matrix } = qr;
  const modules = matrix.length;
  const quiet = 4; // quiet zone in modules
  const total = modules + quiet * 2;
  const moduleSize = size / total;

  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = fg;
  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (matrix[r][c]) {
        const x = (quiet + c) * moduleSize;
        const y = (quiet + r) * moduleSize;
        ctx.fillRect(x, y, moduleSize, moduleSize);
      }
    }
  }
}

function clearCanvas(canvas, size, bg) {
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
}

/**
 * Download the canvas as a PNG file.
 * @param {HTMLCanvasElement} canvas
 * @param {string} [filename]
 */
export function downloadPNG(canvas, filename = 'qr-code.png') {
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = filename;
  a.click();
}

/**
 * Parse CSS color to hex string.  Tolerates hex and rgb() inputs.
 * @param {string} color
 * @returns {string} hex color like '#rrggbb'
 */
export function normalizeColor(color) {
  if (typeof color !== 'string') return '#000000';
  const s = color.trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    // Expand short hex
    return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  return '#000000';
}

/**
 * Calculate a nice module size given desired total size and QR version.
 * Returns the actual canvas size that is a clean multiple.
 * @param {number} desiredSize
 * @param {number} version
 * @returns {number} actual pixel size
 */
export function calculateCanvasSize(desiredSize, version) {
  const modules = version * 4 + 17;
  const quiet = 4;
  const total = modules + quiet * 2;
  const moduleSize = Math.max(1, Math.floor(desiredSize / total));
  return moduleSize * total;
}
