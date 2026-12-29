/* Main Application Orchestrator — Ocarina of Time (Blood N64 PWA Shell)
 * - Fixed 60 Hz ProMotion/120Hz-safe loop (STEP_MS=1000/60, STEP_EPS=0.001, MAX_DT_MS=100, MAX_STEPS=4)
 * - 320x240 RGBA8888 rendering onto #game-canvas with zero per-frame allocations
 * - Live telemetry UI sync: Context-A label, Navi Z-Target glow, Auto-Morph #ocarina-pad, Song Sheet unlock state, Android haptics
 * - Strict visibilitychange/blur/pagehide pause, input clear, audio suspend & 4096B SRAM flush
 * - Read-only frozen window.__ocarinaDebug + window.__ocarinaAudioAnalyser
 */

import {
  OcarinaWasmEngine,
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  FRAMEBUFFER_BYTES,
  STEP_FLAG_SAVE_DIRTY,
  STEP_FLAG_OCARINA_ACTIVE,
  STEP_FLAG_HAPTIC_PULSE,
  MODE_OCARINA_PLAYING,
} from './wasm-engine.js';
import { InputController } from './input.js';
import { OcarinaAudioEngine } from './audio.js';
import { createPersistenceController } from './persistence.js';
import { createGlRenderer } from './gl-renderer.js';

const STEP_MS = 1000 / 60;
const STEP_EPS = 0.001;
const MAX_DT_MS = 100;
const MAX_STEPS = 4;

const ASPECT_STORAGE_KEY = 'ocarina_blood_aspect_v1';
const CONTROLS_STORAGE_KEY = 'ocarina_blood_controls_v1';
const CRASH_STORAGE_KEY = 'ocarina_blood_last_crash_v1';
const SESSION_ACTIVE_KEY = 'ocarina_blood_session_active';
const EVENT_RING_CAPACITY = 64;

const CONTEXT_A_LABELS = Object.freeze([
  '',         // 0: None
  'ROLL',     // 1: Roll
  'ATTACK',   // 2: Attack
  'CHECK',    // 3: Check
  'SPEAK',    // 4: Speak
  'OPEN',     // 5: Open
  'CLIMB',    // 6: Climb
  'GRAB',     // 7: Grab
  'DROP',     // 8: Drop
  'THROW',    // 9: Throw
  'SWIM',     // 10: Swim/Dive
  'MOUNT',    // 11: Mount
  'PUT AWAY', // 12: PutAway
]);

const NAVI_STATE_NAMES = Object.freeze(['off', 'free', 'blue', 'yellow', 'green']);

const $ = (id) => document.getElementById(id);

const els = {
  shell: $('app-shell'),
  canvas: $('game-canvas'),
  loadingOverlay: $('loading-overlay'),
  loadingText: $('loading-text'),
  loadingProgressBar: $('loading-progressbar'),
  loadingProgress: $('loading-progress'),
  audioHint: $('audio-hint'),
  statusToast: $('status-toast'),
  statusToastText: $('status-toast-text'),
  btnToastDismiss: $('btn-toast-dismiss'),
  statusLive: $('status-live'),
  errorCard: $('error-card'),
  errorTitle: $('error-title'),
  errorDetail: $('error-detail'),
  btnErrorRetry: $('btn-error-retry'),
  deck: $('controller-deck'),
  stickZone: $('stick-zone'),
  stick: $('stick'),
  stickPuck: $('stick-puck'),
  n64Cluster: $('n64-action-cluster'),
  ocarinaPad: $('ocarina-pad'),
  btnA: $('btn-a'),
  btnACtx: $('btn-a-ctx'),
  btnB: $('btn-b'),
  btnZ: $('btn-z'),
  btnZMode: $('btn-z-mode'),
  btnR: $('btn-r'),
  btnL: $('btn-l'),
  btnStart: $('btn-start'),
  btnOcarina: $('btn-ocarina'),
  btnCUp: $('btn-c-up'),
  btnCDown: $('btn-c-down'),
  btnCLeft: $('btn-c-left'),
  btnCRight: $('btn-c-right'),
  btnOcaD4: $('btn-oca-d4'),
  btnOcaF4: $('btn-oca-f4'),
  btnOcaA4: $('btn-oca-a4'),
  btnOcaB4: $('btn-oca-b4'),
  btnOcaD5: $('btn-oca-d5'),
  btnOcaFlat: $('btn-oca-flat'),
  btnOcaSharp: $('btn-oca-sharp'),
  btnOcaExit: $('btn-oca-exit'),
  btnMute: $('btn-mute'),
  btnSongSheet: $('btn-song-sheet'),
  songDialog: $('song-sheet-dialog'),
  btnSongSheetClose: $('btn-song-sheet-close'),
  songList: $('song-sheet-list'),
  btnQuickSave: $('btn-quicksave'),
  btnAspect: $('btn-aspect'),
  btnSaveExport: $('btn-save-export'),
  inputSaveImport: $('input-save-import'),
  btnControlsToggle: $('btn-controls-toggle'),
};

const eventRing = [];
function recordEvent(type, detail = '') {
  if (eventRing.length >= EVENT_RING_CAPACITY) {
    eventRing.shift();
  }
  eventRing.push({ ts: Date.now(), type, detail });
}

function safeLocalGet(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeLocalSet(key, val) {
  try {
    globalThis.localStorage?.setItem(key, val);
  } catch {}
}

function setSessionActive(active) {
  try {
    if (active) {
      globalThis.sessionStorage?.setItem(SESSION_ACTIVE_KEY, String(Date.now()));
    } else {
      globalThis.sessionStorage?.removeItem(SESSION_ACTIVE_KEY);
    }
  } catch {}
}

function persistCrashReport(kind, payload) {
  try {
    const record = {
      kind,
      timestamp: Date.now(),
      payload,
      events: eventRing.slice(-EVENT_RING_CAPACITY),
    };
    safeLocalSet(CRASH_STORAGE_KEY, JSON.stringify(record));
  } catch {}
}

// Monotonic boot progress tracker
let displayedProgress = 0;
function setBootProgress(pct, label) {
  const clamped = Math.max(displayedProgress, Math.min(100, Math.round(pct)));
  displayedProgress = clamped;
  if (els.loadingProgress) {
    els.loadingProgress.style.transform = `scaleX(${clamped / 100})`;
  }
  if (els.loadingProgressBar) {
    els.loadingProgressBar.setAttribute('aria-valuenow', String(clamped));
  }
  if (label && els.loadingText && els.loadingText.textContent !== label) {
    els.loadingText.textContent = label;
  }
}

// Accessible status toast
let toastTimer = null;
let toastFocused = false;
function hideToast() {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (els.statusToast) {
    els.statusToast.hidden = true;
  }
}

function showToast(message, { level = 'info', durationMs = 4000 } = {}) {
  const text = String(message || '').trim();
  if (!text) return;

  if (els.statusLive) {
    els.statusLive.textContent = '';
    els.statusLive.textContent = text;
  }
  if (typeof document.ariaNotify === 'function') {
    try { document.ariaNotify(text); } catch {}
  }

  if (!els.statusToast || !els.statusToastText) return;
  els.statusToastText.textContent = text;
  els.statusToast.dataset.level = level;
  els.statusToast.hidden = false;

  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!toastFocused && durationMs > 0) {
    toastTimer = setTimeout(() => {
      if (!toastFocused) hideToast();
    }, durationMs);
  }
}

if (els.btnToastDismiss) {
  els.btnToastDismiss.addEventListener('click', (e) => {
    toastFocused = false;
    hideToast();
    if (e && e.detail === 0 && els.canvas && typeof els.canvas.focus === 'function') {
      els.canvas.focus();
    }
  });
}
if (els.statusToast) {
  els.statusToast.addEventListener('focusin', () => {
    toastFocused = true;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  });
  els.statusToast.addEventListener('focusout', () => {
    toastFocused = false;
    if (!els.statusToast.hidden) {
      toastTimer = setTimeout(() => {
        if (!toastFocused) hideToast();
      }, 2500);
    }
  });
}

let lastMuteUiKey = '';

function showErrorCard(title, detail, buttonLabel = 'Retry') {
  lastMuteUiKey = '';
  if (els.loadingOverlay) els.loadingOverlay.hidden = true;
  if (els.audioHint) els.audioHint.hidden = true;
  if (els.errorTitle) els.errorTitle.textContent = title;
  if (els.errorDetail) els.errorDetail.textContent = detail;
  if (els.btnErrorRetry) els.btnErrorRetry.textContent = buttonLabel;
  if (els.errorCard) els.errorCard.hidden = false;
  if (els.btnErrorRetry && typeof els.btnErrorRetry.focus === 'function') {
    els.btnErrorRetry.focus();
  }
}

function hideErrorCard() {
  lastMuteUiKey = '';
  if (els.errorCard) els.errorCard.hidden = true;
}

// Display scaling toggle (4:3 fit vs integer pixel)
function applyAspectMode(mode, persist = true) {
  const normalized = mode === 'pixel' ? 'pixel' : '4:3';
  if (els.shell) els.shell.dataset.aspect = normalized;
  if (els.btnAspect) {
    els.btnAspect.dataset.aspectMode = normalized;
    els.btnAspect.setAttribute('aria-pressed', normalized === 'pixel' ? 'true' : 'false');
    const codeSpan = els.btnAspect.querySelector('.util-code');
    if (codeSpan) codeSpan.textContent = normalized === 'pixel' ? 'PX' : '4:3';
  }
  if (persist) safeLocalSet(ASPECT_STORAGE_KEY, normalized);
}

// Virtual controller visibility toggle (auto -> mobile shown, desktop hidden)
function isDesktopFinePointer() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function isVirtualControlsVisible() {
  const mode = els.shell ? els.shell.dataset.controls : 'auto';
  if (mode === 'shown') return true;
  if (mode === 'hidden') return false;
  return !isDesktopFinePointer();
}

function applyControlsMode(mode, persist = true) {
  const normalized = mode === 'shown' || mode === 'hidden' ? mode : 'auto';
  if (els.shell) els.shell.dataset.controls = normalized;
  if (els.btnControlsToggle) {
    els.btnControlsToggle.setAttribute('aria-pressed', isVirtualControlsVisible() ? 'true' : 'false');
  }
  if (persist) safeLocalSet(CONTROLS_STORAGE_KEY, normalized);
}

applyAspectMode(safeLocalGet(ASPECT_STORAGE_KEY) || '4:3', false);
applyControlsMode(safeLocalGet(CONTROLS_STORAGE_KEY) || 'auto', false);

// Canvas 2D setup (320x240 RGBA8888, alpha: false, zero per-frame allocations)
const ctx = els.canvas ? els.canvas.getContext('2d', { alpha: false }) : null;
if (ctx) {
  ctx.imageSmoothingEnabled = false;
}
const imageData = ctx ? ctx.createImageData(SCREEN_WIDTH, SCREEN_HEIGHT) : null;

// Core runtime state
let engine = null;
let ready = false;
let running = false;
let pageHidden = false;
let windowBlurred = false;
let rafId = 0;
let lastTs = 0;
let accMs = 0;
let totalSteps = 0;
let bootInFlight = false;
let swRegistered = false;
let glRenderer = null;
let glCanvas2d = null;
let lastAmbX = null;
let lastAmbZ = null;

// Cached telemetry DOM diff keys (zero DOM churn when unchanged)
let lastOcarinaActive = false;
let lastContextAction = -1;
let lastNaviState = -1;
let lastSongsMask = -1;

// Rolling step-rate circular buffer (works with real & synthetic rAF clocks)
const rateTs = new Float64Array(64);
const rateSteps = new Float64Array(64);
let rateHead = 0;
let rateCount = 0;

function resetStepRateSampler() {
  rateHead = 0;
  rateCount = 0;
}

function recordStepRateSample(ts, steps) {
  rateTs[rateHead] = ts;
  rateSteps[rateHead] = steps;
  rateHead = (rateHead + 1) & 63;
  if (rateCount < 64) rateCount += 1;
}

function getStepRate() {
  if (rateCount < 2) return 0;
  const newestIdx = (rateHead - 1) & 63;
  const newestTs = rateTs[newestIdx];
  const newestSteps = rateSteps[newestIdx];

  let chosenIdx = newestIdx;
  for (let i = 1; i < rateCount; i++) {
    const idx = (newestIdx - i) & 63;
    const span = newestTs - rateTs[idx];
    if (span < 0) break;
    chosenIdx = idx;
    if (span >= 1000) break;
  }

  const spanMs = newestTs - rateTs[chosenIdx];
  if (spanMs < 50) return 0;
  return ((newestSteps - rateSteps[chosenIdx]) * 1000) / spanMs;
}

function syncAudioUi({ uiState, muted }) {
  const errorHidden = !els.errorCard || els.errorCard.hidden;
  const key = `${uiState}|${muted}|${ready}|${errorHidden}`;
  if (key === lastMuteUiKey) return;
  lastMuteUiKey = key;

  if (els.btnMute) {
    els.btnMute.dataset.audioState = uiState;
    els.btnMute.setAttribute('aria-pressed', uiState === 'muted' ? 'true' : 'false');
    let label = 'Mute audio';
    if (uiState === 'muted') label = 'Unmute audio';
    else if (uiState === 'interrupted') label = 'Audio interrupted — tap to resume';
    else if (uiState === 'suspended') label = 'Tap to enable audio';
    else if (uiState === 'unavailable') label = 'Audio unavailable';
    els.btnMute.setAttribute('aria-label', label);
  }

  if (els.audioHint) {
    const showHint = ready && errorHidden && (uiState === 'suspended' || uiState === 'interrupted');
    if (showHint) {
      els.audioHint.textContent = uiState === 'interrupted' ? 'Tap to resume sound' : 'Tap to enable sound';
      els.audioHint.hidden = false;
    } else {
      els.audioHint.hidden = true;
    }
  }
}

function syncSongSheetList(songsMask) {
  if (!els.songList || songsMask === lastSongsMask) return;
  lastSongsMask = songsMask;
  const rows = els.songList.querySelectorAll('.song-row[data-song-bit]');
  for (const row of rows) {
    const bit = Number.parseInt(row.dataset.songBit || '0', 10);
    const unlocked = (songsMask & (1 << bit)) !== 0;
    const val = unlocked ? 'true' : 'false';
    if (row.dataset.unlocked !== val) {
      row.dataset.unlocked = val;
    }
  }
}

function syncTelemetryUi(tel, stepFlags = 0) {
  if (!tel) return;

  // 1. Auto-Morph Ocarina Mode (#controller-deck[data-ocarina-active] + #ocarina-pad)
  const ocaActive = Boolean(
    tel.ocarina_active === 1
    || tel.mode === MODE_OCARINA_PLAYING
    || (stepFlags & STEP_FLAG_OCARINA_ACTIVE) !== 0,
  );
  if (ocaActive !== lastOcarinaActive) {
    lastOcarinaActive = ocaActive;
    if (els.deck) {
      els.deck.dataset.ocarinaActive = ocaActive ? 'true' : 'false';
    }
    if (els.n64Cluster) {
      els.n64Cluster.hidden = ocaActive;
    }
    if (els.ocarinaPad) {
      els.ocarinaPad.hidden = !ocaActive;
    }
    input.setOcarinaActive(ocaActive);
  }

  // 2. Context-Sensitive Blue A Button Label
  const ctxAction = tel.a_context_action | 0;
  if (ctxAction !== lastContextAction) {
    lastContextAction = ctxAction;
    const label = CONTEXT_A_LABELS[ctxAction] || '';
    if (els.btnA) {
      els.btnA.dataset.contextAction = String(ctxAction);
      els.btnA.setAttribute('aria-label', label ? `A button (${label})` : 'A button');
    }
    if (els.btnACtx) {
      els.btnACtx.textContent = label;
    }
  }

  // 3. Canonical N64 Navi Z-Target Ring Color (0=Off, 1=FreeSnap, 2=Blue, 3=Yellow, 4=Green)
  const navi = tel.z_target_active | 0;
  if (navi !== lastNaviState) {
    lastNaviState = navi;
    if (els.btnZ) {
      els.btnZ.dataset.navi = NAVI_STATE_NAMES[navi] || 'off';
    }
  }

  // 4. Song Sheet unlocked rows
  syncSongSheetList(tel.songs_mask >>> 0);

  // 5. Android micro-haptic pulse on WASM haptic flag (damage, recoil, Stone of Agony)
  if (tel.haptic_pulse || (stepFlags & STEP_FLAG_HAPTIC_PULSE) !== 0) {
    input.pulseHaptic(14);
  }
}

const audio = new OcarinaAudioEngine({
  muteBtnEl: els.btnMute,
  onStateChange(info) {
    if (info.uiState === 'running') {
      recordEvent('audio_running', info.path);
    } else if (info.uiState === 'interrupted') {
      recordEvent('audio_interrupted');
    }
    syncAudioUi(info);
  },
});

const persistence = createPersistenceController({
  onToast(msg, opts) {
    showToast(msg, opts);
  },
});

function triggerQuickSave() {
  if (engine && engine.isReady()) {
    persistence.flush(engine, { force: true, notify: true });
  }
}

const input = new InputController({
  deckEl: els.deck,
  stickZoneEl: els.stickZone,
  stickEl: els.stick,
  stickPuckEl: els.stickPuck,
  btnAEl: els.btnA,
  btnBEl: els.btnB,
  btnZEl: els.btnZ,
  btnZModeEl: els.btnZMode,
  btnREl: els.btnR,
  btnLEl: els.btnL,
  btnStartEl: els.btnStart,
  btnOcarinaEl: els.btnOcarina,
  btnCUpEl: els.btnCUp,
  btnCDownEl: els.btnCDown,
  btnCLeftEl: els.btnCLeft,
  btnCRightEl: els.btnCRight,
  btnOcaD4El: els.btnOcaD4,
  btnOcaF4El: els.btnOcaF4,
  btnOcaA4El: els.btnOcaA4,
  btnOcaB4El: els.btnOcaB4,
  btnOcaD5El: els.btnOcaD5,
  btnOcaFlatEl: els.btnOcaFlat,
  btnOcaSharpEl: els.btnOcaSharp,
  btnOcaExitEl: els.btnOcaExit,
  canvasEl: els.canvas,
  songDialogEl: els.songDialog,
  errorCardEl: els.errorCard,
  statusToastEl: els.statusToast,
  onFirstGesture() {
    if (windowBlurred && !document.hidden && !pageHidden) {
      windowBlurred = false;
      resumeLoop();
    }
    audio.unlock();
  },
  onQuickSave() {
    triggerQuickSave();
  },
  onGamepadChange(connected, id) {
    recordEvent(connected ? 'gamepad_connected' : 'gamepad_disconnected', id);
    showToast(connected ? 'Controller connected.' : 'Controller disconnected.', {
      level: connected ? 'info' : 'warn',
      durationMs: 2500,
    });
  },
});

function blurIfPointerClick(e, btn) {
  if (e && e.detail > 0 && btn && typeof btn.blur === 'function') {
    btn.blur();
  }
}

if (els.btnMute) {
  els.btnMute.addEventListener('click', (e) => {
    audio.toggleMute();
    blurIfPointerClick(e, els.btnMute);
  });
}

if (els.btnSongSheet && els.songDialog) {
  els.btnSongSheet.addEventListener('click', (e) => {
    audio.unlock();
    input.clearAll();
    if (engine && engine.isReady()) {
      const tel = engine.readTelemetry();
      if (tel) syncSongSheetList(tel.songs_mask >>> 0);
    }
    if (!els.songDialog.open) {
      if (typeof els.songDialog.showModal === 'function') {
        els.songDialog.showModal();
      } else {
        els.songDialog.setAttribute('open', '');
      }
    }
    blurIfPointerClick(e, els.btnSongSheet);
  });
}

if (els.btnSongSheetClose && els.songDialog) {
  els.btnSongSheetClose.addEventListener('click', () => {
    if (typeof els.songDialog.close === 'function') {
      els.songDialog.close();
    } else {
      els.songDialog.removeAttribute('open');
    }
  });
}

if (els.songDialog) {
  els.songDialog.addEventListener('click', (e) => {
    if (e.target === els.songDialog && typeof els.songDialog.close === 'function') {
      els.songDialog.close();
    }
  });
  els.songDialog.addEventListener('close', () => {
    if (els.btnSongSheet && typeof els.btnSongSheet.focus === 'function') {
      els.btnSongSheet.focus();
    }
  });
}

if (els.btnQuickSave) {
  els.btnQuickSave.addEventListener('click', (e) => {
    audio.unlock();
    triggerQuickSave();
    blurIfPointerClick(e, els.btnQuickSave);
  });
}

if (els.btnAspect) {
  els.btnAspect.addEventListener('click', (e) => {
    const next = els.shell?.dataset.aspect === 'pixel' ? '4:3' : 'pixel';
    applyAspectMode(next, true);
    blurIfPointerClick(e, els.btnAspect);
  });
}

if (els.btnControlsToggle) {
  els.btnControlsToggle.addEventListener('click', (e) => {
    const next = isVirtualControlsVisible() ? 'hidden' : 'shown';
    applyControlsMode(next, true);
    blurIfPointerClick(e, els.btnControlsToggle);
  });
}

if (els.btnSaveExport) {
  els.btnSaveExport.addEventListener('click', (e) => {
    persistence.exportFile(engine);
    blurIfPointerClick(e, els.btnSaveExport);
  });
}

if (els.inputSaveImport) {
  els.inputSaveImport.addEventListener('change', async () => {
    const file = els.inputSaveImport.files && els.inputSaveImport.files[0];
    if (!file) return;
    els.inputSaveImport.value = '';
    try {
      const ok = await persistence.importFile(engine, file);
      if (ok && engine && engine.isReady() && ctx && imageData) {
        engine.renderInto(ctx, imageData);
        const impTel = engine.readTelemetry();
        syncTelemetryUi(impTel, 0);
        if (glRenderer) { glRenderer.setTelemetry(impTel); glRenderer.render(performance.now()); }
      }
    } finally {
      els.inputSaveImport.value = '';
      if (typeof els.inputSaveImport.blur === 'function') {
        els.inputSaveImport.blur();
      }
    }
  });
}

if (els.btnErrorRetry) {
  els.btnErrorRetry.addEventListener('click', () => {
    boot();
  });
}

// Fixed 60 Hz ProMotion/120Hz-safe game loop
function pauseLoop() {
  running = false;
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastTs = 0;
  accMs = 0;
}

function resumeLoop() {
  if (!ready || !engine || engine.isTrapped() || document.hidden || pageHidden || windowBlurred || running) {
    return;
  }
  running = true;
  lastTs = 0;
  accMs = 0;
  rafId = requestAnimationFrame(tick);
}

function tick(ts) {
  if (!running || !engine || engine.isTrapped()) {
    rafId = 0;
    return;
  }

  if (lastTs === 0 || ts < lastTs) {
    lastTs = ts;
  }
  const dt = Math.min(Math.max(ts - lastTs, 0), MAX_DT_MS);
  lastTs = ts;
  accMs += dt;

  let stepped = 0;
  let stepFlags = 0;
  while (accMs + STEP_EPS >= STEP_MS && stepped < MAX_STEPS) {
    const { buttons, stickX, stickY } = input.consumeFrame();
    const flags = engine.stepFrame(buttons, stickX, stickY);
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    stepFlags |= flags;
    accMs = Math.max(0, accMs - STEP_MS);
    totalSteps += 1;
    stepped += 1;

    const drained = engine.drainAudio();
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    if (drained.count > 0) {
      audio.pushPcm(drained.view, drained.count);
    }
  }

  // Discard excess accumulator after spiral-of-death cap
  if (stepped >= MAX_STEPS && accMs >= STEP_MS) {
    accMs = 0;
  }

  recordStepRateSample(ts, totalSteps);

  if (stepped > 0 && ctx && imageData) {
    engine.renderInto(ctx, imageData);
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    const tel = engine.readTelemetry();
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    syncTelemetryUi(tel, stepFlags);
    if (lastAmbX !== null) {
      const ambMove = Math.hypot(tel.link_x - lastAmbX, tel.link_z - lastAmbZ) > 0.02;
      audio.setAmbient(tel.zone_id | 0, ambMove);
    }
    lastAmbX = tel.link_x;
    lastAmbZ = tel.link_z;
    if (glRenderer) {
      try {
        glRenderer.setTelemetry(tel);
        glRenderer.render(ts);
      } catch {
        // GL overlay is non-fatal; the 2D WASM framebuffer remains the fallback
      }
    }

    if ((stepFlags & STEP_FLAG_SAVE_DIRTY) !== 0 || engine.isSaveDirty()) {
      persistence.flush(engine);
    }
  }

  if (running && !engine.isTrapped()) {
    rafId = requestAnimationFrame(tick);
  } else {
    rafId = 0;
  }
}

// Visibility, blur/focus, pagehide, pageshow (bfcache-safe), freeze/resume, and crash handlers
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    recordEvent('visibility_hidden');
    pauseLoop();
    input.clearAll();
    if (engine) persistence.flush(engine);
    audio.handleVisibilityHidden();
  } else {
    recordEvent('visibility_visible');
    const wasPageHidden = pageHidden;
    pageHidden = false;
    windowBlurred = false;
    if (wasPageHidden && ready && engine && !engine.isTrapped()) {
      setSessionActive(true);
    }
    audio.handleVisibilityVisible();
    resumeLoop();
  }
});

window.addEventListener('blur', (event) => {
  if (event && event.target && event.target !== window) return;
  recordEvent('window_blur');
  windowBlurred = true;
  pauseLoop();
  input.clearAll();
});

window.addEventListener('focus', () => {
  if (!windowBlurred) return;
  recordEvent('window_focus');
  windowBlurred = false;
  if (!document.hidden && !pageHidden) {
    resumeLoop();
  }
});

window.addEventListener('pagehide', () => {
  recordEvent('pagehide');
  pageHidden = true;
  pauseLoop();
  input.clearAll();
  if (engine) persistence.flush(engine);
  audio.handleVisibilityHidden();
  setSessionActive(false);
});

window.addEventListener('pageshow', (event) => {
  if ((event && event.persisted) || pageHidden) {
    recordEvent(event && event.persisted ? 'pageshow_bfcache' : 'pageshow_restore');
    pageHidden = false;
    windowBlurred = false;
    if (ready && engine && !engine.isTrapped()) {
      setSessionActive(true);
    }
    if (!document.hidden) {
      audio.handleVisibilityVisible();
      resumeLoop();
    }
  }
});

document.addEventListener('freeze', () => {
  recordEvent('page_freeze');
  pauseLoop();
  input.clearAll();
  if (engine) persistence.flush(engine);
  audio.handleVisibilityHidden();
});

document.addEventListener('resume', () => {
  recordEvent('page_resume');
  windowBlurred = false;
  if (!document.hidden && !pageHidden) {
    audio.handleVisibilityVisible();
    resumeLoop();
  }
});

window.addEventListener('error', (event) => {
  persistCrashReport('window_error', {
    message: event?.message || 'Uncaught error',
    filename: event?.filename || '',
    lineno: event?.lineno || 0,
    colno: event?.colno || 0,
    stack: event?.error?.stack ? String(event.error.stack).slice(0, 4000) : '',
  });
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  persistCrashReport('unhandled_rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error && reason.stack ? String(reason.stack).slice(0, 4000) : '',
  });
});

function registerServiceWorkerOnce() {
  if (swRegistered) return;
  try {
    if (!window.isSecureContext) return;
    const sw = navigator.serviceWorker;
    if (!sw || typeof sw.register !== 'function') return;
    swRegistered = true;
    sw.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal; offline cache unavailable in restricted contexts
    });
  } catch {
    // Non-fatal: Service Worker API blocked in a sandboxed iframe (e.g., OpenGame play wrapper)
  }
}

async function boot() {
  if (bootInFlight) return;
  bootInFlight = true;
  ready = false;
  windowBlurred = false;
  setSessionActive(false);
  pauseLoop();
  input.clearAll();
  audio.clear();
  hideErrorCard();
  displayedProgress = 0;

  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  setBootProgress(5, 'Checking browser support...');
  recordEvent('boot_start');

  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    bootInFlight = false;
    showErrorCard(
      'WebAssembly Required',
      'This browser does not support WebAssembly. Please open this game in Safari 15+, Chrome, Firefox, or Edge.',
      'Retry',
    );
    return;
  }
  if (!ctx || !imageData) {
    bootInFlight = false;
    showErrorCard(
      'Canvas 2D Unavailable',
      'Unable to initialize the 2D display surface required to render the game.',
      'Retry',
    );
    return;
  }

  if (engine) {
    engine.destroy();
    engine = null;
  }
  totalSteps = 0;
  lastOcarinaActive = false;
  lastContextAction = -1;
  lastNaviState = -1;
  lastSongsMask = -1;
  resetStepRateSampler();

  try {
    setBootProgress(10, 'Loading ./ocarina.wasm...');
    const created = await OcarinaWasmEngine.create({
      url: './ocarina.wasm',
      seed: 1,
      onProgress(fraction) {
        setBootProgress(10 + fraction * 60, 'Loading ./ocarina.wasm...');
      },
      onSlowNotice(url) {
        if (els.loadingText && !els.loadingOverlay?.hidden) {
          els.loadingText.textContent = `Slow connection — still loading ${url}...`;
        }
      },
      onTrap(report) {
        recordEvent('wasm_trap', report.trap ? report.trap.formatted : report.errorMessage);
        persistCrashReport('wasm_trap', report);
        pauseLoop();
        ready = false;
        setSessionActive(false);
        input.clearAll();
        audio.clear();
        const detail = report.trap
          ? `${report.trap.formatted} during ${report.opName}`
          : `${report.errorName}: ${report.errorMessage}`;
        showErrorCard('Engine Halted', detail, 'Restart Engine');
      },
    });

    engine = created;
    recordEvent('wasm_ready', `${engine.getMemoryBytes()}B`);
    setBootProgress(85, 'Restoring save memory...');

    const restoreRes = persistence.restore(engine);
    recordEvent('sram_restore', restoreRes.status);
    if (engine.isTrapped()) {
      return;
    }

    setBootProgress(95, 'Drawing first frame...');
    const rendered = engine.renderInto(ctx, imageData);
    if (engine.isTrapped()) {
      return;
    }
    if (rendered !== FRAMEBUFFER_BYTES) {
      throw new Error('Initial frame render failed.');
    }

    const firstTel = engine.readTelemetry();
    syncTelemetryUi(firstTel, 0);
    if (!glRenderer && els.canvas) {
      try {
        glRenderer = createGlRenderer({ canvas2d: els.canvas, container: els.canvas.parentElement });
        if (glRenderer) {
          glRenderer.setTelemetry(firstTel);
          glRenderer.render(performance.now());
        }
      } catch {
        glRenderer = null;
      }
    }

    setBootProgress(100, 'Ready');
    if (els.loadingOverlay) els.loadingOverlay.hidden = true;

    ready = true;
    windowBlurred = false;
    if (!pageHidden) setSessionActive(true);
    syncAudioUi({ uiState: audio.getUiState(), muted: audio.isMuted() });
    registerServiceWorkerOnce();
    resumeLoop();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordEvent('boot_error', msg);
    persistCrashReport('boot_error', {
      message: msg,
      stack: err instanceof Error && err.stack ? String(err.stack).slice(0, 4000) : '',
    });
    showErrorCard('Unable to load game', msg, 'Retry');
  } finally {
    bootInFlight = false;
  }
}

// Strictly read-only diagnostic surface (Contract #5; zero mutators, zero gameplay branching)
window.__ocarinaDebug = Object.freeze({
  isReady() {
    return Boolean(ready && engine && engine.isReady());
  },
  getTelemetry() {
    return ready && engine && engine.isReady() ? engine.readTelemetry() : null;
  },
  getFrameCount() {
    return totalSteps;
  },
  getInputMask() {
    return input.getMask();
  },
  getStick() {
    return input.getStick();
  },
  getInputState() {
    const stick = input.getStick();
    return {
      buttons: input.getMask(),
      stickX: stick.x,
      stickY: stick.y,
    };
  },
  isOcarinaPadVisible() {
    return Boolean(
      els.ocarinaPad
      && !els.ocarinaPad.hidden
      && getComputedStyle(els.ocarinaPad).display !== 'none',
    );
  },
  getAudioState() {
    return audio.getState();
  },
  getAudioPath() {
    return audio.getPath();
  },
  getStepRate() {
    return getStepRate();
  },
  getMode() {
    if (!ready || !engine || !engine.isReady()) return -1;
    const tel = engine.readTelemetry();
    return tel ? tel.mode : -1;
  },
  getZMode() {
    return input.getZMode();
  },
});

boot();
