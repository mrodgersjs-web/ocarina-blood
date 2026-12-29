#!/usr/bin/env python3
"""STRICTLY ISOLATED Layer 3 (--self-check) Web Fixture & 11-Mutation Red-Proof Harness.

NEVER imported by production runners (`run_e2e_web.py`) or production suites (`tests/e2e/suites/*`).
1. Materializes a Contract #5 compliant static web bundle inside TemporaryDirectory()
   powered by the REAL 19+4 export WASM32 binary emitted by `self_check_wasm_gen.mjs`
   + 5 real non-blank PIL-generated PNG icons (180/192/512 any + maskable).
2. Executes ALL 74 real production Layer 3 Playwright tests across all 6 browser profiles
   (WebKit iPhone 15 Pro P/L, Chromium Pixel 7 P/L, 360x740 Compact, Desktop 1280x800)
   + verifies all 4 Retina visual proof PNGs & capture_manifest.json.
3. Executes ALL 11 Layer 3 Negative Mutation Checks (M1..M11) proving every regression
   turns RED loudly!
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Callable, List, Tuple

from PIL import Image, ImageDraw

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tests.e2e.browser_harness import (
    ANDROID_HAPTICS_SPY,
    BrowserPool,
    RAF_VIRTUAL_CLOCK_HARNESS,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
)
from tests.e2e.probes import (
    OCARINA_PAD_BUTTONS,
    boot_web_to_playing,
    call_debug,
    enter_web_ocarina_mode,
    probe_120hz_fixed_step,
    probe_android_contextmenu_guard,
    probe_audio_ac_rms,
    probe_canvas_render,
    probe_ghost_finger_immunity,
    probe_layout_and_targets,
    wait_ready,
)
from tests.e2e.sram_png import decode_sram_b64, encode_sram_b64, flip_sram_bit, write_capture_manifest
from tests.e2e.subpath_server import SubpathServer
from tests.e2e.suites import WebTestContext, build_web_registry, execute_web_tests

TESTS_DIR = Path(__file__).resolve().parents[1]
WASM_GEN_SCRIPT = TESTS_DIR / "wasm" / "self_check_wasm_gen.mjs"

# =============================================================================
# Compliant Contract #5 Static Web Fixture Templates (powered by real WASM32!)
# =============================================================================

FIXTURE_INDEX_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <meta name="theme-color" content="#0d1b2a" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <title>Ocarina of Time (Blood WASM)</title>
  <link rel="manifest" href="./manifest.webmanifest" />
  <link rel="icon" type="image/png" href="./icons/icon-192.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="./icons/apple-touch-icon-180.png" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header id="top-bar">
    <button id="btn-mute" type="button" aria-pressed="false">SFX</button>
    <button id="btn-quicksave" type="button">SAV</button>
    <button id="btn-song-sheet" type="button">SNG</button>
    <button id="btn-save-export" type="button">EXP</button>
    <button id="btn-controls-toggle" type="button">PAD</button>
    <input id="input-save-import" type="file" accept=".osave" aria-label="Import save" />
  </header>
  <main id="app-main">
    <section id="stage">
      <canvas id="game-canvas" width="320" height="240"></canvas>
    </section>
    <section id="controller-deck" data-ocarina-active="false">
      <div id="combat-pad">
        <div id="deck-left">
          <div class="shoulder-group">
            <button id="btn-z" type="button">Z</button>
            <button id="btn-z-mode" type="button">HLD</button>
            <button id="btn-l" type="button">L</button>
          </div>
          <div id="stick-zone" role="slider" aria-label="Analog Stick">
            <div id="stick-puck"></div>
          </div>
        </div>
        <div id="deck-right">
          <div class="shoulder-group">
            <button id="btn-start" type="button">STR</button>
            <button id="btn-r" type="button">R</button>
          </div>
          <div class="c-grid">
            <span class="c-spacer"></span>
            <button id="btn-c-up" type="button">C▲</button>
            <span class="c-spacer"></span>
            <button id="btn-c-left" type="button">C◄</button>
            <button id="btn-c-down" type="button">C▼</button>
            <button id="btn-c-right" type="button">C►</button>
          </div>
          <div class="ab-row">
            <button id="btn-b" type="button">B</button>
            <button id="btn-a" type="button">A</button>
          </div>
        </div>
      </div>
      <div id="ocarina-pad" aria-label="Ocarina Note Pad">
        <button id="btn-oca-d4" type="button">D4</button>
        <button id="btn-oca-f4" type="button">F4</button>
        <button id="btn-oca-a4" type="button">A4</button>
        <button id="btn-oca-b4" type="button">B4</button>
        <button id="btn-oca-d5" type="button">D5</button>
        <button id="btn-oca-flat" type="button">Z♭</button>
        <button id="btn-oca-sharp" type="button">R♯</button>
        <button id="btn-oca-exit" type="button">EXIT</button>
      </div>
    </section>
  </main>
  <dialog id="song-sheet-dialog">
    <div class="dialog-inner">
      <h2>Song Sheet</h2>
      <ul id="song-sheet-list">
        <li data-song-bit="0">Zelda's Lullaby: B4 D5 A4 B4 D5 A4</li>
        <li data-song-bit="1">Epona's Song: D5 B4 A4 D5 B4 A4</li>
        <li data-song-bit="2">Saria's Song: F4 A4 B4 F4 A4 B4</li>
        <li data-song-bit="3">Sun's Song: A4 F4 D5 A4 F4 D5</li>
        <li data-song-bit="4">Song of Time: A4 D4 F4 A4 D4 F4</li>
        <li data-song-bit="5">Song of Storms: D4 F4 D5 D4 F4 D5</li>
        <li data-song-bit="6">Minuet of Forest: D4 D5 B4 A4 B4 A4</li>
        <li data-song-bit="7">Bolero of Fire: F4 D4 F4 D4 A4 F4 A4 F4</li>
        <li data-song-bit="8">Serenade of Water: D4 F4 A4 A4 B4</li>
        <li data-song-bit="9">Nocturne of Shadow: B4 A4 A4 D4 B4 A4 F4</li>
        <li data-song-bit="10">Requiem of Spirit: D4 F4 D4 A4 F4 D4</li>
        <li data-song-bit="11">Prelude of Light: D5 A4 D5 A4 B4 D5</li>
      </ul>
      <button id="btn-close-songs" type="button">Close</button>
    </div>
  </dialog>
  <script type="module" src="./app.js"></script>
</body>
</html>
"""

FIXTURE_STYLES_CSS = """* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: #0d1b2a;
  color: #f1f5f9;
  font-family: system-ui, -apple-system, sans-serif;
  overscroll-behavior: none;
  -webkit-touch-callout: none;
  user-select: none;
  -webkit-user-select: none;
}
body {
  display: flex;
  flex-direction: column;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
#top-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 48px;
  flex: 0 0 48px;
  padding: 2px 6px;
  background: #132238;
}
#top-bar button {
  min-width: 48px;
  height: 44px;
  padding: 0 6px;
  border: 1px solid #415a77;
  border-radius: 8px;
  background: #1b263b;
  color: #f8fafc;
  font-size: 12px;
  font-weight: 700;
  touch-action: none;
}
#input-save-import {
  position: fixed;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
}
#app-main {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  min-height: 0;
  padding: 4px 6px 6px;
  gap: 6px;
}
#stage {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
#game-canvas {
  width: 320px;
  height: 240px;
  image-rendering: pixelated;
  background: #000;
  border: 1px solid #334155;
  touch-action: none;
  display: block;
}
#controller-deck {
  width: 100%;
  max-width: 400px;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
#combat-pad {
  width: 100%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
#deck-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
#deck-right {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.shoulder-group {
  display: flex;
  gap: 4px;
}
.shoulder-group button,
.c-grid button,
.ab-row button,
#ocarina-pad button {
  border: 1px solid #64748b;
  border-radius: 10px;
  font-weight: 700;
  font-size: 12px;
  color: #f8fafc;
  touch-action: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
#btn-z { width: 46px; height: 44px; background: #475569; }
#btn-z-mode { width: 48px; height: 44px; background: #334155; }
#btn-l { width: 46px; height: 44px; background: #475569; }
#btn-start { width: 52px; height: 44px; background: #b91c1c; }
#btn-r { width: 48px; height: 44px; background: #475569; }
#stick-zone {
  position: relative;
  width: 120px;
  height: 120px;
  border-radius: 50%;
  background: #1e293b;
  border: 2px solid #64748b;
  touch-action: none;
  display: flex;
  align-items: center;
  justify-content: center;
}
#stick-puck {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #94a3b8;
  transform: translate(0px, 0px);
  pointer-events: none;
}
.c-grid {
  display: grid;
  grid-template-columns: repeat(3, 46px);
  grid-template-rows: repeat(2, 44px);
  gap: 4px;
}
.c-grid button { width: 46px; height: 44px; background: #ca8a04; color: #0f172a; }
.c-spacer { display: block; width: 46px; height: 44px; }
.ab-row {
  display: flex;
  gap: 8px;
}
#btn-b { width: 52px; height: 46px; background: #15803d; }
#btn-a { width: 64px; height: 46px; background: #1d4ed8; }

/* Auto-Morphing Ocarina Pad */
#ocarina-pad {
  display: none;
  grid-template-columns: repeat(4, 64px);
  grid-template-rows: repeat(2, 50px);
  gap: 8px;
  justify-content: center;
  align-content: center;
}
#ocarina-pad button { width: 64px; height: 50px; background: #1e40af; }
#btn-oca-flat, #btn-oca-sharp { background: #475569; }
#btn-oca-exit { background: #15803d; }

#controller-deck[data-ocarina-active="true"] #combat-pad { display: none; }
#controller-deck[data-ocarina-active="true"] #ocarina-pad { display: grid; }

dialog#song-sheet-dialog {
  margin: auto;
  padding: 16px;
  border: 1px solid #64748b;
  border-radius: 12px;
  background: #0f172a;
  color: #f8fafc;
  max-width: 92vw;
  max-height: 82dvh;
  overflow: auto;
}
dialog#song-sheet-dialog::backdrop {
  background: rgba(0, 0, 0, 0.72);
}
#song-sheet-list {
  list-style: none;
  margin: 8px 0 12px;
  font-size: 13px;
  line-height: 1.5;
}
#btn-close-songs {
  min-width: 80px;
  height: 44px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid #64748b;
  background: #1d4ed8;
  color: #fff;
  font-weight: 700;
}

/* Landscape mobile 3-column Switch-style layout (852x393 & 915x412) */
@media (orientation: landscape) and (max-height: 500px) {
  #app-main {
    display: grid;
    grid-template-columns: 204px 1fr 224px;
    align-items: center;
    justify-items: center;
    gap: 6px;
    padding: 4px 8px;
  }
  #stage { grid-column: 2; grid-row: 1; }
  #game-canvas { width: 360px; height: 270px; }
  #controller-deck { display: contents; max-width: none; }
  #combat-pad { display: contents; }
  #deck-left { grid-column: 1; grid-row: 1; }
  #deck-right { grid-column: 3; grid-row: 1; }
  #controller-deck[data-ocarina-active="true"] #combat-pad { display: none; }
  #controller-deck[data-ocarina-active="true"] #ocarina-pad {
    display: grid;
    grid-column: 3;
    grid-row: 1;
    grid-template-columns: repeat(2, 72px);
    grid-template-rows: repeat(4, 48px);
    gap: 6px;
  }
  #controller-deck[data-ocarina-active="true"] #ocarina-pad button {
    width: 72px;
    height: 48px;
  }
}

/* Desktop 1280x800: crisp large 4:3 canvas + touch deck hidden by default */
@media (min-width: 1024px) and (pointer: fine) {
  #game-canvas { width: 640px; height: 480px; }
  #controller-deck { display: none; }
  body.show-touch-deck #game-canvas { width: 480px; height: 360px; }
  body.show-touch-deck #controller-deck { display: flex; }
}
"""

FIXTURE_WORKLET_JS = """class OcarinaAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(16384);
    this.rIdx = 0;
    this.wIdx = 0;
    this.count = 0;
    this.port.onmessage = (ev) => {
      const chunk = ev.data;
      if (!(chunk instanceof Float32Array)) return;
      for (let i = 0; i < chunk.length; i++) {
        this.ring[this.wIdx] = chunk[i];
        this.wIdx = (this.wIdx + 1) & 16383;
        if (this.count < 16384) this.count++;
        else this.rIdx = (this.rIdx + 1) & 16383;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    if (!out) return true;
    for (let i = 0; i < out.length; i++) {
      if (this.count > 0) {
        out[i] = this.ring[this.rIdx];
        this.rIdx = (this.rIdx + 1) & 16383;
        this.count--;
      } else {
        out[i] = 0;
      }
    }
    return true;
  }
}
registerProcessor('ocarina-audio-processor', OcarinaAudioProcessor);
"""

FIXTURE_MANIFEST_JSON = """{
  "name": "The Legend of Zelda: Ocarina of Time (Blood)",
  "short_name": "Ocarina Blood",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "background_color": "#0d1b2a",
  "theme_color": "#0d1b2a",
  "icons": [
    { "src": "./icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "./icons/icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable" },
    { "src": "./icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
"""

FIXTURE_SW_JS = """const CACHE_NAME = 'ocarina-blood-v1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './audio-worklet.js',
  './ocarina.wasm',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];
self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)).catch(() => {}));
});
self.addEventListener('fetch', (ev) => {
  ev.respondWith(fetch(ev.request).catch(() => caches.match(ev.request)));
});
"""

FIXTURE_APP_JS = r"""// Strictly isolated --self-check web fixture wired directly to the REAL 19-export WASM32 binary!
const SRAM_KEY = 'ocarina_blood_sram_v1';
const SRAM_BACKUP_KEY = 'ocarina_blood_sram_corrupt_backup';
const ZMODE_KEY = 'ocarina_blood_z_mode';

const CTX_LABELS = ['A', 'ROLL', 'ATK', 'CHK', 'TALK', 'OPEN', 'CLMB', 'GRAB', 'DROP', 'THRW', 'SWIM', 'RIDE', 'AWAY'];

const state = {
  ready: false,
  wasm: null,
  mem: null,
  handle: 0n,
  fbPtr: 0,
  pcmPtr: 0,
  sramPtr: 0,
  telPtr: 0,
  frameCount: 0,
  tel: new Uint32Array(20),
  touchButtons: 0,
  latchedButtons: 0,
  keyButtons: 0,
  padButtons: 0,
  zMode: 'hold',
  zLatched: false,
  stickX: 0,
  stickY: 0,
  keyStickX: 0,
  keyStickY: 0,
  padStickX: 0,
  padStickY: 0,
  activeStickPointer: null,
  pointerButtons: new Map(),
  keysDown: new Set(),
  hidden: false,
  audioCtx: null,
  masterGain: null,
  analyser: null,
  workletNode: null,
  audioPath: 'uninitialized',
  muted: false,
  nextPlayTime: 0,
  lastTime: null,
  accum: 0,
};

function safeStorageGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
function safeStorageSet(k, v) {
  try { localStorage.setItem(k, v); return true; } catch { return false; }
}
function u8ToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}
function b64ToU8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function vibrateGuard(ms) {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(ms);
  } catch {}
}

function combinedInput() {
  const buttons = (state.touchButtons | state.keyButtons | state.padButtons | (state.zLatched ? 0x0004 : 0)) & 0x3fff;
  let sx = state.stickX || state.keyStickX || state.padStickX || 0;
  let sy = state.stickY || state.keyStickY || state.padStickY || 0;
  const mag = Math.hypot(sx, sy);
  if (mag > 127) {
    sx = Math.round((sx * 127) / mag);
    sy = Math.round((sy * 127) / mag);
  }
  return { buttons, stickX: sx | 0, stickY: sy | 0 };
}

function decodeTelObj(raw) {
  const flags = raw[19] >>> 0;
  return {
    mode: raw[0] >>> 0,
    zoneId: raw[1] >>> 0,
    era: raw[2] >>> 0,
    timeOfDay: raw[3] >>> 0,
    linkXQ8: raw[4] | 0,
    linkYQ8: raw[5] | 0,
    linkZQ8: raw[6] | 0,
    linkYawU16: raw[7] >>> 0,
    hpQuarters: raw[8] >>> 0,
    maxHpQuarters: raw[9] >>> 0,
    magic: raw[10] >>> 0,
    rupees: raw[11] >>> 0,
    keysRaw: raw[12] >>> 0,
    stonesMedallionsMask: raw[13] >>> 0,
    songsMask: raw[14] >>> 0,
    zTargetActive: raw[15] >>> 0,
    ocarinaActive: raw[16] >>> 0,
    activeBossHp: raw[17] >>> 0,
    frameLo: raw[18] >>> 0,
    flagsRaw: flags,
    aContextAction: (flags >> 8) & 0xf,
    hapticPulse: (flags >> 12) & 1,
  };
}

async function ensureAudioUnlocked() {
  try {
    if (navigator.audioSession && typeof navigator.audioSession === 'object') {
      navigator.audioSession.type = 'playback';
    }
  } catch {}
  if (!state.audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ sampleRate: 48000 });
    const gain = ctx.createGain();
    gain.gain.value = state.muted ? 0.0 : 0.85;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    gain.connect(analyser);
    analyser.connect(ctx.destination);
    state.audioCtx = ctx;
    state.masterGain = gain;
    state.analyser = analyser;
    window.__ocarinaAudioAnalyser = analyser;
    ctx.addEventListener('statechange', () => {
      if (ctx.state === 'interrupted' || ctx.state === 'suspended') {
        // Re-armed for recovery on next touch/visibility
      }
    });
    if (window.isSecureContext && ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
      try {
        await ctx.audioWorklet.addModule('./audio-worklet.js');
        const wn = new AudioWorkletNode(ctx, 'ocarina-audio-processor');
        wn.connect(gain);
        state.workletNode = wn;
        state.audioPath = 'worklet';
      } catch {
        state.audioPath = 'buffer-source';
      }
    } else {
      state.audioPath = 'buffer-source';
    }
  }
  if (state.audioCtx && state.audioCtx.state !== 'running') {
    try { await state.audioCtx.resume(); } catch {}
  }
}

function feedAudio(pcmFloat32) {
  if (!state.audioCtx || state.audioCtx.state !== 'running' || pcmFloat32.length === 0) return;
  if (state.audioPath === 'worklet' && state.workletNode) {
    state.workletNode.port.postMessage(pcmFloat32);
  } else {
    const ctx = state.audioCtx;
    const buf = ctx.createBuffer(1, pcmFloat32.length, 48000);
    buf.copyToChannel(pcmFloat32, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(state.masterGain);
    const now = ctx.currentTime;
    if (state.nextPlayTime < now) state.nextPlayTime = now + 0.005;
    src.start(state.nextPlayTime);
    state.nextPlayTime += buf.duration;
  }
}

function exportSramBytes() {
  const n = state.wasm.ocarina_save_export(state.handle, state.sramPtr, 4096) >>> 0;
  if (n !== 4096) return null;
  return new Uint8Array(state.mem.buffer, state.sramPtr, 4096).slice();
}

function persistSram() {
  const bytes = exportSramBytes();
  if (!bytes) return false;
  return safeStorageSet(SRAM_KEY, u8ToB64(bytes));
}

function loadSramFromBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 4096) return false;
  new Uint8Array(state.mem.buffer, state.sramPtr, 4096).set(bytes);
  return (state.wasm.ocarina_save_load(state.handle, state.sramPtr, 4096) >>> 0) === 1;
}

function restoreSramFromStorage() {
  const saved = safeStorageGet(SRAM_KEY);
  if (!saved) return;
  let ok = false;
  try {
    const raw = b64ToU8(saved);
    ok = loadSramFromBytes(raw);
  } catch {
    ok = false;
  }
  if (!ok) {
    safeStorageSet(SRAM_BACKUP_KEY, saved);
  }
}

function clearAllInputs() {
  state.touchButtons = 0;
  state.latchedButtons = 0;
  state.keyButtons = 0;
  state.stickX = 0;
  state.stickY = 0;
  state.keyStickX = 0;
  state.keyStickY = 0;
  state.activeStickPointer = null;
  state.pointerButtons.clear();
  state.keysDown.clear();
  const puck = document.getElementById('stick-puck');
  if (puck) puck.style.transform = 'translate(0px, 0px)';
}

function recomputeKeyboard() {
  let sx = 0, sy = 0, b = 0;
  if (state.keysDown.has('KeyW')) sy += 127;
  if (state.keysDown.has('KeyS')) sy -= 127;
  if (state.keysDown.has('KeyD')) sx += 127;
  if (state.keysDown.has('KeyA')) sx -= 127;
  if (state.keysDown.has('AltLeft') || state.keysDown.has('KeyF')) {
    sx = Math.round(sx * 0.5);
    sy = Math.round(sy * 0.5);
  }
  if (state.keysDown.has('Space')) b |= 0x0001;
  if (state.keysDown.has('KeyJ')) b |= 0x0002;
  if (state.keysDown.has('KeyZ')) b |= 0x0004;
  if (state.keysDown.has('KeyE')) b |= 0x0008;
  if (state.keysDown.has('KeyQ')) b |= 0x0010;
  if (state.keysDown.has('Enter')) b |= 0x0020;
  if (state.keysDown.has('ArrowUp')) b |= 0x0040;
  if (state.keysDown.has('ArrowDown')) b |= 0x0080;
  if (state.keysDown.has('ArrowLeft')) b |= 0x0100;
  if (state.keysDown.has('ArrowRight')) b |= 0x0200;
  if (state.keysDown.has('Digit1')) b |= 0x0400;
  state.keyStickX = sx;
  state.keyStickY = sy;
  state.keyButtons = b;
}

function pollGamepad() {
  state.padButtons = 0;
  state.padStickX = 0;
  state.padStickY = 0;
  if (typeof navigator.getGamepads !== 'function') return;
  const pads = navigator.getGamepads();
  if (!pads || !pads[0]) return;
  const gp = pads[0];
  if (gp.axes && gp.axes.length >= 2) {
    const ax = gp.axes[0] || 0;
    const ay = -(gp.axes[1] || 0);
    if (Math.hypot(ax, ay) > 0.12) {
      state.padStickX = Math.round(ax * 127);
      state.padStickY = Math.round(ay * 127);
    }
  }
  if (gp.buttons) {
    if (gp.buttons[0]?.pressed) state.padButtons |= 0x0001;
    if (gp.buttons[1]?.pressed) state.padButtons |= 0x0002;
    if (gp.buttons[6]?.pressed) state.padButtons |= 0x0004;
    if (gp.buttons[7]?.pressed) state.padButtons |= 0x0008;
    if (gp.buttons[9]?.pressed) state.padButtons |= 0x0020;
  }
}

function updateDomFromTelemetry(tel) {
  const deck = document.getElementById('controller-deck');
  const ocaOn = tel.ocarinaActive === 1;
  if (ocaOn && state.zLatched) state.zLatched = false;
  if (deck) deck.setAttribute('data-ocarina-active', ocaOn ? 'true' : 'false');
  const btnA = document.getElementById('btn-a');
  if (btnA) {
    const lbl = CTX_LABELS[tel.aContextAction] || 'A';
    if (btnA.textContent !== lbl) btnA.textContent = lbl;
  }
  if (tel.hapticPulse === 1) vibrateGuard(12);
}

function stepOnce(canvasCtx, imgData) {
  pollGamepad();
  const inp = combinedInput();
  const frameButtons = (inp.buttons | state.latchedButtons) & 0x3fff;
  state.latchedButtons = 0;
  const flags = state.wasm.ocarina_step_frame(state.handle, frameButtons, inp.stickX, inp.stickY) >>> 0;
  state.frameCount++;
  state.wasm.ocarina_read_telemetry(state.handle, state.telPtr, 20);
  state.tel.set(new Uint32Array(state.mem.buffer, state.telPtr, 20));
  const decoded = decodeTelObj(state.tel);
  updateDomFromTelemetry(decoded);

  const drained = state.wasm.ocarina_drain_audio(state.handle, state.pcmPtr, 3200) >>> 0;
  if (drained > 0) {
    const pcm = new Float32Array(state.mem.buffer, state.pcmPtr, drained).slice();
    feedAudio(pcm);
  }
  if ((flags & 0x02) !== 0) {
    persistSram();
    state.wasm.ocarina_clear_save_dirty(state.handle);
  }
  const written = state.wasm.ocarina_render_rgba(state.handle, state.fbPtr, 307200) >>> 0;
  if (written === 307200) {
    imgData.data.set(new Uint8Array(state.mem.buffer, state.fbPtr, 307200));
    canvasCtx.putImageData(imgData, 0, 0);
  }
}

function bindControls() {
  const deck = document.getElementById('controller-deck');
  deck.addEventListener('contextmenu', (e) => e.preventDefault());

  const zSaved = safeStorageGet(ZMODE_KEY);
  if (zSaved === 'toggle' || zSaved === 'hold') state.zMode = zSaved;
  const zModeBtn = document.getElementById('btn-z-mode');
  zModeBtn.textContent = state.zMode === 'toggle' ? 'TGL' : 'HLD';
  zModeBtn.addEventListener('click', () => {
    ensureAudioUnlocked();
    state.zMode = state.zMode === 'hold' ? 'toggle' : 'hold';
    state.zLatched = false;
    zModeBtn.textContent = state.zMode === 'toggle' ? 'TGL' : 'HLD';
    safeStorageSet(ZMODE_KEY, state.zMode);
    vibrateGuard(8);
  });

  // Analog Stick
  const zone = document.getElementById('stick-zone');
  const puck = document.getElementById('stick-puck');
  function updateStick(clientX, clientY) {
    const r = zone.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const maxR = Math.min(r.width, r.height) / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < maxR * 0.12) {
      state.stickX = 0;
      state.stickY = 0;
      puck.style.transform = 'translate(0px, 0px)';
      return;
    }
    const clamped = Math.min(dist, maxR);
    const nx = (dx / dist) * (clamped / maxR);
    const ny = -(dy / dist) * (clamped / maxR); // DOM -Y -> N64 +Y!
    state.stickX = Math.round(nx * 127);
    state.stickY = Math.round(ny * 127);
    const px = Math.round((dx / dist) * clamped * 0.55);
    const py = Math.round((dy / dist) * clamped * 0.55);
    puck.style.transform = `translate(${px}px, ${py}px)`;
  }
  function releaseStick(pid) {
    if (state.activeStickPointer !== pid) return;
    state.activeStickPointer = null;
    state.stickX = 0;
    state.stickY = 0;
    puck.style.transform = 'translate(0px, 0px)';
  }
  zone.addEventListener('pointerdown', (e) => {
    ensureAudioUnlocked();
    try { zone.setPointerCapture(e.pointerId); } catch {}
    state.activeStickPointer = e.pointerId;
    updateStick(e.clientX, e.clientY);
  });
  zone.addEventListener('pointermove', (e) => {
    if (state.activeStickPointer === e.pointerId) updateStick(e.clientX, e.clientY);
  });
  zone.addEventListener('pointerup', (e) => releaseStick(e.pointerId));
  zone.addEventListener('pointercancel', (e) => releaseStick(e.pointerId));
  zone.addEventListener('lostpointercapture', (e) => releaseStick(e.pointerId));
  window.addEventListener('pointerup', (e) => releaseStick(e.pointerId));

  // Buttons mapped to canonical 16-bit N64 bitmasks
  const bitMap = [
    ['#btn-a', 0x0001], ['#btn-b', 0x0002], ['#btn-z', 0x0004], ['#btn-r', 0x0008],
    ['#btn-l', 0x0010], ['#btn-start', 0x0020],
    ['#btn-c-up', 0x0040], ['#btn-c-down', 0x0080], ['#btn-c-left', 0x0100], ['#btn-c-right', 0x0200],
    ['#btn-oca-d4', 0x0001], ['#btn-oca-f4', 0x0080], ['#btn-oca-a4', 0x0200],
    ['#btn-oca-b4', 0x0100], ['#btn-oca-d5', 0x0040],
    ['#btn-oca-flat', 0x0004], ['#btn-oca-sharp', 0x0008], ['#btn-oca-exit', 0x0002],
  ];
  function recomputeTouchMask() {
    let m = 0;
    for (const bit of state.pointerButtons.values()) m |= bit;
    state.touchButtons = m;
  }
  for (const [sel, bit] of bitMap) {
    const el = document.querySelector(sel);
    if (!el) continue;
    el.addEventListener('pointerdown', (e) => {
      ensureAudioUnlocked();
      vibrateGuard(10);
      if (sel === '#btn-z' && state.zMode === 'toggle') {
        state.zLatched = !state.zLatched;
        return;
      }
      state.pointerButtons.set(e.pointerId, bit);
      state.latchedButtons |= bit;
      recomputeTouchMask();
    });
    const rel = (e) => {
      if (state.pointerButtons.delete(e.pointerId)) recomputeTouchMask();
    };
    const cancelRel = (e) => {
      if (state.pointerButtons.delete(e.pointerId)) {
        state.latchedButtons &= ~bit;
        recomputeTouchMask();
      }
    };
    el.addEventListener('pointerup', rel);
    el.addEventListener('pointercancel', cancelRel);
    el.addEventListener('lostpointercapture', cancelRel);
  }

  // Top-bar actions
  const muteBtn = document.getElementById('btn-mute');
  muteBtn.addEventListener('click', () => {
    ensureAudioUnlocked();
    state.muted = !state.muted;
    muteBtn.setAttribute('aria-pressed', state.muted ? 'true' : 'false');
    if (state.masterGain) state.masterGain.gain.value = state.muted ? 0.0 : 0.85;
  });

  document.getElementById('btn-quicksave').addEventListener('click', () => {
    ensureAudioUnlocked();
    persistSram();
    vibrateGuard(12);
  });

  const dlg = document.getElementById('song-sheet-dialog');
  document.getElementById('btn-song-sheet').addEventListener('click', () => {
    ensureAudioUnlocked();
    if (!dlg.open) dlg.showModal();
  });
  document.getElementById('btn-close-songs').addEventListener('click', () => {
    if (dlg.open) dlg.close();
  });

  document.getElementById('btn-save-export').addEventListener('click', () => {
    const bytes = exportSramBytes();
    if (!bytes) return;
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ocarina_blood.osave';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.getElementById('input-save-import').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    if (loadSramFromBytes(buf)) {
      persistSram();
      state.wasm.ocarina_read_telemetry(state.handle, state.telPtr, 20);
      state.tel.set(new Uint32Array(state.mem.buffer, state.telPtr, 20));
    }
    e.target.value = '';
  });

  document.getElementById('btn-controls-toggle').addEventListener('click', () => {
    document.body.classList.toggle('show-touch-deck');
  });

  // Keyboard & Lifecycle safety
  window.addEventListener('keydown', (e) => {
    ensureAudioUnlocked();
    state.keysDown.add(e.code);
    recomputeKeyboard();
    state.latchedButtons |= state.keyButtons;
  });
  window.addEventListener('keyup', (e) => {
    state.keysDown.delete(e.code);
    recomputeKeyboard();
  });
  window.addEventListener('blur', clearAllInputs);
  window.addEventListener('pagehide', () => { persistSram(); });
  document.addEventListener('visibilitychange', () => {
    state.hidden = !!document.hidden;
    if (state.hidden) {
      clearAllInputs();
      persistSram();
    } else {
      state.lastTime = null;
      if (state.audioCtx && state.audioCtx.state !== 'running') {
        state.audioCtx.resume().catch(() => {});
      }
    }
  });
}

async function boot() {
  const resp = await fetch('./ocarina.wasm');
  let inst;
  try {
    const res = await WebAssembly.instantiateStreaming(resp.clone(), {});
    inst = res.instance;
  } catch {
    const ab = await resp.arrayBuffer();
    const res = await WebAssembly.instantiate(ab, {});
    inst = res.instance;
  }

  state.wasm = inst.exports;
  state.mem = inst.exports.memory;
  state.fbPtr = state.wasm.blood_alloc(307200, 16) >>> 0;
  state.pcmPtr = state.wasm.blood_alloc(3200 * 4, 16) >>> 0;
  state.sramPtr = state.wasm.blood_alloc(4096, 16) >>> 0;
  state.telPtr = state.wasm.blood_alloc(80, 16) >>> 0;
  state.handle = state.wasm.ocarina_init(0x007b007);

  restoreSramFromStorage();
  state.wasm.ocarina_read_telemetry(state.handle, state.telPtr, 20);
  state.tel.set(new Uint32Array(state.mem.buffer, state.telPtr, 20));

  bindControls();

  const canvas = document.getElementById('game-canvas');
  const cctx = canvas.getContext('2d');
  const imgData = cctx.createImageData(320, 240);

  // Initial render frame
  stepOnce(cctx, imgData);

  // Read-only Contract #5 debug hook (ZERO mutating cheats!)
  window.__ocarinaDebug = Object.freeze({
    isReady: () => state.ready,
    getFrameCount: () => state.frameCount,
    getTelemetry: () => decodeTelObj(state.tel),
    getInputState: () => combinedInput(),
    getAudioState: () => (state.audioCtx ? state.audioCtx.state : 'uninitialized'),
    getAudioPath: () => state.audioPath,
    getZMode: () => state.zMode,
    isOcarinaPadVisible: () => {
      const pad = document.getElementById('ocarina-pad');
      return !!(pad && getComputedStyle(pad).display !== 'none');
    },
  });

  state.ready = true;

  const STEP_MS = 1000 / 60;
  const MAX_STEPS = 4;
  function tick(now) {
    requestAnimationFrame(tick);
    if (state.hidden) {
      state.lastTime = now;
      return;
    }
    if (state.lastTime === null) {
      state.lastTime = now;
      return;
    }
    let dt = now - state.lastTime;
    state.lastTime = now;
    if (dt < 0) dt = 0;
    if (dt > STEP_MS * MAX_STEPS) dt = STEP_MS * MAX_STEPS;
    state.accum += dt;
    let steps = 0;
    while (state.accum >= STEP_MS - 1e-6 && steps < MAX_STEPS) {
      stepOnce(cctx, imgData);
      state.accum -= STEP_MS;
      steps++;
    }
  }
  requestAnimationFrame(tick);
}

boot();
"""


def _generate_icon_png(path: Path, size: int, *, maskable: bool = False) -> None:
    img = Image.new("RGBA", (size, size), (13, 27, 42, 255))
    draw = ImageDraw.Draw(img)
    pad = int(size * (0.18 if maskable else 0.10))
    # Clean-room stylized golden triforce-inspired triangle emblem over cobalt sky disc
    draw.ellipse([pad, pad, size - pad, size - pad], fill=(30, 88, 178, 255), outline=(234, 179, 8, 255), width=max(3, size // 36))
    cx = size // 2
    top_y = pad + int((size - 2 * pad) * 0.18)
    bot_y = size - pad - int((size - 2 * pad) * 0.18)
    half_w = int((size - 2 * pad) * 0.34)
    draw.polygon([(cx, top_y), (cx - half_w, bot_y), (cx + half_w, bot_y)], fill=(250, 204, 21, 255))
    img.save(path, format="PNG")


def materialize_clean_web_fixture(target_dir: Path) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    # 1. Emit the REAL 19+4 export WASM32 binary via self_check_wasm_gen.mjs
    wasm_out = target_dir / "ocarina.wasm"
    proc = subprocess.run(
        ["node", str(WASM_GEN_SCRIPT), "--out", str(wasm_out)],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0 or not wasm_out.is_file():
        raise RuntimeError(f"Failed to emit mock WASM32 binary: {proc.stderr or proc.stdout}")

    # 2. Write compliant Contract #5 HTML/CSS/JS/Worklet/Manifest/SW
    (target_dir / "index.html").write_text(FIXTURE_INDEX_HTML, encoding="utf-8")
    (target_dir / "styles.css").write_text(FIXTURE_STYLES_CSS, encoding="utf-8")
    (target_dir / "app.js").write_text(FIXTURE_APP_JS, encoding="utf-8")
    (target_dir / "audio-worklet.js").write_text(FIXTURE_WORKLET_JS, encoding="utf-8")
    (target_dir / "manifest.webmanifest").write_text(FIXTURE_MANIFEST_JSON, encoding="utf-8")
    (target_dir / "sw.js").write_text(FIXTURE_SW_JS, encoding="utf-8")

    # 3. Generate all 5 real PIL PNG icons
    icons_dir = target_dir / "icons"
    icons_dir.mkdir(exist_ok=True)
    _generate_icon_png(icons_dir / "apple-touch-icon-180.png", 180, maskable=False)
    _generate_icon_png(icons_dir / "icon-192.png", 192, maskable=False)
    _generate_icon_png(icons_dir / "icon-512.png", 512, maskable=False)
    _generate_icon_png(icons_dir / "icon-maskable-192.png", 192, maskable=True)
    _generate_icon_png(icons_dir / "icon-maskable-512.png", 512, maskable=True)
    return target_dir


def _expect_red_proof(mut_id: str, fn: Callable[[], None]) -> str:
    try:
        fn()
    except AssertionError as exc:
        return str(exc).splitlines()[0]
    except Exception as exc:
        return f"{type(exc).__name__}: {str(exc).splitlines()[0]}"
    raise AssertionError(f"[MUTATION ESCAPED] {mut_id} was NOT caught by Layer 3 probes!")


def run_layer3_mutations(clean_dir: Path, tmp_root: Path, pool: BrowserPool) -> List[Tuple[str, str]]:
    """Executes all 11 surgical Layer 3 negative mutation checks (M1..M11)."""
    caught: List[Tuple[str, str]] = []

    def clone_mut(name: str) -> Path:
        dst = tmp_root / f"mut_{name}"
        shutil.copytree(clean_dir, dst)
        return dst

    # M1: Injected console error & unhandled exception on boot
    m1_dir = clone_mut("M1_console_error")
    (m1_dir / "app.js").write_text(
        'console.error("injected fault"); setTimeout(() => { throw new Error("injected unhandled"); }, 10);\n'
        + (m1_dir / "app.js").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    def run_m1() -> None:
        with SubpathServer(m1_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("webkit_iphone_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, aud, _s, _c):
                wait_ready(page)
                page.wait_for_timeout(50)
                aud.assert_clean()
    caught.append(("L3-M1_console_error", _expect_red_proof("L3-M1_console_error", run_m1)))

    # M2: Shrink #btn-c-left to 28x28 CSS px (< 44x44)
    m2_dir = clone_mut("M2_small_touch_target")
    (m2_dir / "styles.css").write_text(
        (m2_dir / "styles.css").read_text(encoding="utf-8") + "\n#btn-c-left { width: 28px !important; height: 28px !important; }\n",
        encoding="utf-8",
    )
    def run_m2() -> None:
        with SubpathServer(m2_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("chromium_android_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_layout_and_targets(page, check_targets=True)
    caught.append(("L3-M2_small_touch_target", _expect_red_proof("L3-M2_small_touch_target", run_m2)))

    # M3: 120 Hz speed bug (steps 1 frame per raw rAF -> 120 steps/s instead of 60)
    m3_dir = clone_mut("M3_120hz_speed_bug")
    js3 = (m3_dir / "app.js").read_text(encoding="utf-8").replace(
        "while (state.accum >= STEP_MS - 1e-6 && steps < MAX_STEPS) {",
        "if (true) { // M3 bug: raw rAF step without 60Hz accumulator",
    )
    (m3_dir / "app.js").write_text(js3, encoding="utf-8")
    def run_m3() -> None:
        with SubpathServer(m3_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page(
                "webkit_iphone_portrait", srv.base_url, allowed_origin=srv.origin_url, init_scripts=(RAF_VIRTUAL_CLOCK_HARNESS,)
            ) as (page, _aud, _s, _c):
                probe_120hz_fixed_step(page)
    caught.append(("L3-M3_120hz_speed_bug", _expect_red_proof("L3-M3_120hz_speed_bug", run_m3)))

    # M4: Stuck analog stick after pointercancel
    m4_dir = clone_mut("M4_stuck_analog_pointercancel")
    js4 = (m4_dir / "app.js").read_text(encoding="utf-8").replace(
        "zone.addEventListener('pointercancel', (e) => releaseStick(e.pointerId));",
        "// M4 bug: pointercancel dropped",
    )
    (m4_dir / "app.js").write_text(js4, encoding="utf-8")
    def run_m4() -> None:
        with SubpathServer(m4_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page(
                "chromium_android_portrait", srv.base_url, allowed_origin=srv.origin_url, init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,)
            ) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_ghost_finger_immunity(page)
    caught.append(("L3-M4_stuck_analog_pointercancel", _expect_red_proof("L3-M4_stuck_analog_pointercancel", run_m4)))

    # M5: Root-absolute /ocarina.wasm fetch caught by strict /ocarina-blood/ 404 server
    m5_dir = clone_mut("M5_root_absolute_wasm_404")
    js5 = (m5_dir / "app.js").read_text(encoding="utf-8").replace("fetch('./ocarina.wasm')", "fetch('/ocarina.wasm')")
    (m5_dir / "app.js").write_text(js5, encoding="utf-8")
    def run_m5() -> None:
        with SubpathServer(m5_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("webkit_iphone_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, aud, _s, _c):
                page.wait_for_timeout(120)
                srv.assert_subpath_hygiene()
                aud.assert_clean()
    caught.append(("L3-M5_root_absolute_wasm_404", _expect_red_proof("L3-M5_root_absolute_wasm_404", run_m5)))

    # M6: Silent audio bus (masterGain permanently 0)
    m6_dir = clone_mut("M6_silent_audio_bus")
    js6 = (m6_dir / "app.js").read_text(encoding="utf-8").replace("gain.gain.value = state.muted ? 0.0 : 0.85;", "gain.gain.value = 0.0;")
    (m6_dir / "app.js").write_text(js6, encoding="utf-8")
    def run_m6() -> None:
        with SubpathServer(m6_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("chromium_android_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                page.wait_for_timeout(120)
                rms = probe_audio_ac_rms(page)
                assert rms > 1e-4, f"Audio bus silent (ac_rms={rms})"
    caught.append(("L3-M6_silent_audio_bus", _expect_red_proof("L3-M6_silent_audio_bus", run_m6)))

    # M7: Corrupt SRAM silently accepted without backing up to ocarina_blood_sram_corrupt_backup
    m7_dir = clone_mut("M7_corrupt_sram_crc_accepted")
    js7 = (m7_dir / "app.js").read_text(encoding="utf-8").replace(
        "safeStorageSet(SRAM_BACKUP_KEY, saved);",
        "// M7 bug: corrupt backup skipped",
    )
    (m7_dir / "app.js").write_text(js7, encoding="utf-8")
    def run_m7() -> None:
        with SubpathServer(m7_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page(
                "webkit_iphone_portrait",
                srv.base_url,
                allowed_origin=srv.origin_url,
                pre_seed_storage={"ocarina_blood_sram_v1": "CORRUPT_BAD_CRC_PAYLOAD"},
            ) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                bak = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')")
                assert bak == "CORRUPT_BAD_CRC_PAYLOAD", "Corrupt SRAM was not backed up!"
    caught.append(("L3-M7_corrupt_sram_crc_accepted", _expect_red_proof("L3-M7_corrupt_sram_crc_accepted", run_m7)))

    # M8: #ocarina-pad fails to appear when ocarina_active == 1
    m8_dir = clone_mut("M8_ocarina_pad_missing")
    js8 = (m8_dir / "app.js").read_text(encoding="utf-8").replace(
        "if (deck) deck.setAttribute('data-ocarina-active', ocaOn ? 'true' : 'false');",
        "// M8 bug: auto-morph broken",
    )
    (m8_dir / "app.js").write_text(js8, encoding="utf-8")
    def run_m8() -> None:
        with SubpathServer(m8_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("chromium_android_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                enter_web_ocarina_mode(page, is_touch=True)
                page.wait_for_timeout(80)
                assert call_debug(page, "isOcarinaPadVisible"), "#ocarina-pad did not appear!"
    caught.append(("L3-M8_ocarina_pad_missing", _expect_red_proof("L3-M8_ocarina_pad_missing", run_m8)))

    # M9: Canvas/control overlap on 360x740 + solid blank black canvas
    m9_dir = clone_mut("M9_overlap_and_blank_canvas")
    (m9_dir / "styles.css").write_text(
        (m9_dir / "styles.css").read_text(encoding="utf-8") + "\n#controller-deck { margin-top: -60px !important; }\n",
        encoding="utf-8",
    )
    js9 = (m9_dir / "app.js").read_text(encoding="utf-8").replace(
        "canvasCtx.putImageData(imgData, 0, 0);",
        "canvasCtx.fillStyle = '#000'; canvasCtx.fillRect(0, 0, 320, 240);",
    )
    (m9_dir / "app.js").write_text(js9, encoding="utf-8")
    def run_m9() -> None:
        with SubpathServer(m9_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("chromium_android_compact", srv.base_url, allowed_origin=srv.origin_url) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_canvas_render(page)
                probe_layout_and_targets(page, check_targets=True)
    caught.append(("L3-M9_overlap_and_blank_canvas", _expect_red_proof("L3-M9_overlap_and_blank_canvas", run_m9)))

    # M10: Broken Android contextmenu suppression AND missing navigator.vibrate
    m10_dir = clone_mut("M10_android_haptics_and_contextmenu")
    js10 = (
        (m10_dir / "app.js")
        .read_text(encoding="utf-8")
        .replace("deck.addEventListener('contextmenu', (e) => e.preventDefault());", "// M10 bug")
        .replace("if (typeof navigator.vibrate === 'function') navigator.vibrate(ms);", "// M10 bug")
    )
    (m10_dir / "app.js").write_text(js10, encoding="utf-8")
    def run_m10() -> None:
        with SubpathServer(m10_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page(
                "chromium_android_portrait", srv.base_url, allowed_origin=srv.origin_url, init_scripts=(ANDROID_HAPTICS_SPY,)
            ) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_android_contextmenu_guard(page)
                page.locator("#btn-b").tap()
                assert len(page.evaluate("() => window.__hapticsSpy.calls")) >= 1
    caught.append(("L3-M10_android_haptics_and_contextmenu", _expect_red_proof("L3-M10_android_haptics_and_contextmenu", run_m10)))

    # M11 (OpenGame iOS FPS guard): backdrop-filter: blur(8px) overlay over #game-canvas
    m11_dir = clone_mut("M11_ios_backdrop_blur_over_canvas")
    html11 = (m11_dir / "index.html").read_text(encoding="utf-8").replace(
        '<canvas id="game-canvas" width="320" height="240"></canvas>',
        '<canvas id="game-canvas" width="320" height="240"></canvas>'
        '<div id="blur-overlay" style="position:fixed;inset:0;pointer-events:none;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);"></div>',
    )
    (m11_dir / "index.html").write_text(html11, encoding="utf-8")
    def run_m11() -> None:
        with SubpathServer(m11_dir, mount_prefix="/ocarina-blood") as srv:
            with pool.open_page("webkit_iphone_portrait", srv.base_url, allowed_origin=srv.origin_url) as (page, _aud, _s, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_layout_and_targets(page, check_targets=True, check_no_blur=True)
    caught.append(("L3-M11_ios_backdrop_blur_over_canvas", _expect_red_proof("L3-M11_ios_backdrop_blur_over_canvas", run_m11)))

    return caught


def main() -> int:
    t0 = time.perf_counter()
    reg = build_web_registry()
    all_tests = reg.all()

    with tempfile.TemporaryDirectory(prefix="ocarina_web_sc_") as tmp_str:
        tmp_root = Path(tmp_str)
        clean_dir = materialize_clean_web_fixture(tmp_root / "clean")
        artifacts_dir = tmp_root / "artifacts"

        with SubpathServer(clean_dir, mount_prefix="/ocarina-blood", require_artifacts=True) as srv, BrowserPool() as pool:
            ctx = WebTestContext(
                pool=pool,
                server=srv,
                web_dir=clean_dir,
                artifacts_dir=artifacts_dir,
            )
            report = execute_web_tests(all_tests, ctx)

            if report["failed"] > 0:
                for r in report["results"]:
                    if r["status"] == "FAIL":
                        print(f"FAIL {r['id']} — {r['reason']}", file=sys.stderr)
                print(
                    f"[FAIL-LOUD] Layer 3 self-check baseline had {report['failed']}/{report['executed']} failure(s)!",
                    file=sys.stderr,
                )
                return 1

            # Verify all 4 Retina visual proof PNGs + companion capture_manifest.json
            manifest_path = write_capture_manifest(artifacts_dir, clean_dir, ctx.manifest_entries)
            for req_png in (
                "iphone15pro_portrait.png",
                "iphone15pro_landscape.png",
                "pixel7_portrait.png",
                "pixel7_landscape.png",
            ):
                p = artifacts_dir / req_png
                assert p.is_file() and p.stat().st_size > 1000, f"Missing Retina proof PNG: {req_png}"
            assert manifest_path.is_file()

            print(
                f"[L3-GREEN] {report['passed']}/{report['executed']} real production Layer 3 Playwright tests PASSED "
                f"across all 6 profiles + 4 Retina PNGs + capture_manifest.json ({report['elapsedMs']} ms)"
            )

            # Run all 11 Layer 3 negative mutation checks (M1..M11)
            caught = run_layer3_mutations(clean_dir, tmp_root, pool)
            for mut_id, reason in caught:
                print(f"[L3-RED-PROOF PASS] {mut_id} -> CAUGHT ({reason[:120]})")

    elapsed = round(time.perf_counter() - t0, 2)
    print(
        f"\nLayer 3 Self-Check COMPLETE: {report['passed']}/{report['executed']} green + "
        f"{len(caught)}/11 negative mutations CAUGHT ({elapsed} s)\n"
        "Epistemic Tags: mobile_execution=EMULATED audio_review=MEASURED_ONLY_NO_HUMAN_LISTENER "
        "motion_review=STILLS_AND_STEPPED_ONLY"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
