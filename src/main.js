/**
 * main.js — DOM, events, tabs, camera
 */

import { renderQR, downloadPNG } from './qr-gen.js';
import { isURL } from './qr-encode.js';
import { t, MESSAGES } from './i18n.js';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  lang: 'ja',
  tab: 'gen',
  text: '',
  ecLevel: 'M',
  size: 256,
  fg: '#000000',
  bg: '#ffffff',
  cameraActive: false,
  cameraStream: null,
  scanLoop: null,
  lastResult: '',
};

// ---------------------------------------------------------------------------
// Element references
// ---------------------------------------------------------------------------

const $ = id => document.getElementById(id);

const els = {
  title: $('title'),
  subtitle: $('subtitle'),
  langSelect: $('lang-select'),
  tabGen: $('tab-gen'),
  tabScan: $('tab-scan'),
  genPanel: $('panel-gen'),
  scanPanel: $('panel-scan'),

  // Generator
  textInput: $('text-input'),
  charCount: $('char-count'),
  errorMsg: $('error-msg'),
  sizeInput: $('size-input'),
  sizeValue: $('size-value'),
  ecSelect: $('ec-select'),
  fgInput: $('fg-input'),
  bgInput: $('bg-input'),
  fgLabel: $('fg-label'),
  bgLabel: $('bg-label'),
  canvas: $('qr-canvas'),
  downloadBtn: $('download-btn'),

  // Scanner
  video: $('scan-video'),
  cameraBtn: $('camera-btn'),
  scanResultLabel: $('scan-result-label'),
  scanResult: $('scan-result'),
  copyBtn: $('copy-btn'),
  openBtn: $('open-btn'),
  unsupportedMsg: $('unsupported-msg'),
  footer: $('footer'),
};

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------

function applyLang() {
  const lang = state.lang;
  document.documentElement.lang = lang;
  els.title.textContent = t(lang, 'title');
  document.title = t(lang, 'title');
  els.subtitle.textContent = t(lang, 'subtitle');
  els.tabGen.textContent = t(lang, 'tabGen');
  els.tabScan.textContent = t(lang, 'tabScan');
  els.textInput.placeholder = t(lang, 'inputPlaceholder');
  $('size-label').textContent = t(lang, 'size');
  $('ec-label').textContent = t(lang, 'ecLevel');
  els.fgLabel.textContent = t(lang, 'fgColor');
  els.bgLabel.textContent = t(lang, 'bgColor');
  els.downloadBtn.textContent = t(lang, 'download');
  els.cameraBtn.textContent = state.cameraActive ? t(lang, 'stopCamera') : t(lang, 'startCamera');
  els.scanResultLabel.textContent = t(lang, 'scanResult');
  els.copyBtn.textContent = t(lang, 'copyResult');
  els.openBtn.textContent = t(lang, 'openURL');
  els.footer.textContent = t(lang, 'footer');
  $('lang-label').textContent = t(lang, 'lang');

  // Update EC select options
  const ecLabels = ['ecL', 'ecM', 'ecQ', 'ecH'];
  const ecVals = ['L', 'M', 'Q', 'H'];
  for (let i = 0; i < 4; i++) {
    els.ecSelect.options[i].textContent = t(lang, ecLabels[i]);
  }

  // Update scan result placeholder
  if (!state.lastResult) {
    els.scanResult.textContent = t(lang, 'noResult');
  }
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function switchTab(tab) {
  state.tab = tab;
  els.tabGen.classList.toggle('active', tab === 'gen');
  els.tabScan.classList.toggle('active', tab === 'scan');
  els.genPanel.hidden = tab !== 'gen';
  els.scanPanel.hidden = tab !== 'scan';

  if (tab !== 'scan' && state.cameraActive) stopCamera();
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

function updateQR() {
  const text = state.text;
  const lang = state.lang;

  els.errorMsg.textContent = '';
  els.errorMsg.hidden = true;

  if (!text) {
    clearCanvas();
    return;
  }

  const byteLen = new TextEncoder().encode(text).length;
  els.charCount.textContent = `${text.length} chars / ${byteLen} bytes`;

  if (byteLen > 2953) {
    els.errorMsg.textContent = t(lang, 'tooLong');
    els.errorMsg.hidden = false;
    clearCanvas();
    return;
  }

  try {
    renderQR(els.canvas, text, {
      size: state.size,
      ecLevel: state.ecLevel,
      fg: state.fg,
      bg: state.bg,
    });
    els.downloadBtn.disabled = false;
  } catch (e) {
    els.errorMsg.textContent = e.message;
    els.errorMsg.hidden = false;
    clearCanvas();
    els.downloadBtn.disabled = true;
  }
}

function clearCanvas() {
  const ctx = els.canvas.getContext('2d');
  els.canvas.width = state.size;
  els.canvas.height = state.size;
  ctx.fillStyle = state.bg;
  ctx.fillRect(0, 0, state.size, state.size);
  els.downloadBtn.disabled = true;
}

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

async function startCamera() {
  if (typeof BarcodeDetector === 'undefined') {
    els.unsupportedMsg.textContent = t(state.lang, 'unsupported');
    els.unsupportedMsg.hidden = false;
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
    });
    state.cameraStream = stream;
    state.cameraActive = true;
    els.video.srcObject = stream;
    await els.video.play();
    els.cameraBtn.textContent = t(state.lang, 'stopCamera');
    els.cameraBtn.classList.add('active');
    startScanLoop();
  } catch (err) {
    els.unsupportedMsg.textContent = t(state.lang, 'cameraError') + ': ' + err.message;
    els.unsupportedMsg.hidden = false;
  }
}

function stopCamera() {
  if (state.scanLoop) {
    clearInterval(state.scanLoop);
    state.scanLoop = null;
  }
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach(t => t.stop());
    state.cameraStream = null;
  }
  state.cameraActive = false;
  els.video.srcObject = null;
  els.cameraBtn.textContent = t(state.lang, 'startCamera');
  els.cameraBtn.classList.remove('active');
}

function startScanLoop() {
  const detector = new BarcodeDetector({ formats: ['qr_code'] });
  state.scanLoop = setInterval(async () => {
    if (!state.cameraActive || els.video.readyState < 2) return;
    try {
      const barcodes = await detector.detect(els.video);
      if (barcodes.length > 0) {
        const val = barcodes[0].rawValue;
        if (val !== state.lastResult) {
          state.lastResult = val;
          showScanResult(val);
        }
      }
    } catch {
      // ignore detection errors
    }
  }, 200);
}

function showScanResult(value) {
  els.scanResult.textContent = value;
  els.copyBtn.disabled = false;
  els.copyBtn.textContent = t(state.lang, 'copyResult');

  const asURL = isURL(value);
  els.openBtn.hidden = !asURL;

  // Flash effect
  els.scanResult.classList.remove('flash');
  void els.scanResult.offsetWidth; // reflow
  els.scanResult.classList.add('flash');
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------

function init() {
  // Language
  els.langSelect.addEventListener('change', () => {
    state.lang = els.langSelect.value;
    applyLang();
    updateQR();
  });

  // Tabs
  els.tabGen.addEventListener('click', () => switchTab('gen'));
  els.tabScan.addEventListener('click', () => switchTab('scan'));

  // Text input
  els.textInput.addEventListener('input', () => {
    state.text = els.textInput.value;
    updateQR();
  });

  // Size
  els.sizeInput.addEventListener('input', () => {
    state.size = Number(els.sizeInput.value);
    els.sizeValue.textContent = `${state.size}px`;
    updateQR();
  });

  // EC level
  els.ecSelect.addEventListener('change', () => {
    state.ecLevel = els.ecSelect.value;
    updateQR();
  });

  // Colors
  els.fgInput.addEventListener('input', () => {
    state.fg = els.fgInput.value;
    updateQR();
  });
  els.bgInput.addEventListener('input', () => {
    state.bg = els.bgInput.value;
    updateQR();
  });

  // Download
  els.downloadBtn.addEventListener('click', () => {
    if (state.text) downloadPNG(els.canvas, 'qr-code.png');
  });

  // Camera
  els.cameraBtn.addEventListener('click', () => {
    if (state.cameraActive) stopCamera();
    else startCamera();
  });

  // Copy result
  els.copyBtn.addEventListener('click', async () => {
    if (!state.lastResult) return;
    try {
      await navigator.clipboard.writeText(state.lastResult);
      els.copyBtn.textContent = t(state.lang, 'copied');
      setTimeout(() => {
        els.copyBtn.textContent = t(state.lang, 'copyResult');
      }, 1500);
    } catch {
      // clipboard not available
    }
  });

  // Open URL
  els.openBtn.addEventListener('click', () => {
    if (state.lastResult && isURL(state.lastResult)) {
      window.open(state.lastResult, '_blank', 'noopener');
    }
  });

  // Initial render
  applyLang();
  clearCanvas();
}

document.addEventListener('DOMContentLoaded', init);
