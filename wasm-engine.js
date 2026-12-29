/* Freestanding Blood v0.0.25 WASM32 Engine Loader & Host ABI Wrapper (Ocarina of Time)
 * Zero host imports · 19 ocarina_* + 4 runtime exports · Streaming + arrayBuffer fallback
 * memory.grow safe · Signed BigInt handle guard · Blood v0.0.25 16-byte trap decoder
 */

export const EXPECTED_ABI_VERSION = 1;
export const SCREEN_WIDTH = 320;
export const SCREEN_HEIGHT = 240;
export const FRAMEBUFFER_BYTES = 307200; // 320 * 240 * 4
export const AUDIO_SAMPLE_RATE = 48000;
export const AUDIO_SAMPLES_PER_FRAME = 800;
export const AUDIO_RING_CAPACITY = 3200; // 4 catch-up frames
export const SAVE_RAM_BYTES = 4096;
export const TELEMETRY_WORDS = 20;

export const STEP_FLAG_OK = 0x0001;
export const STEP_FLAG_SAVE_DIRTY = 0x0002;
export const STEP_FLAG_AUDIO_READY = 0x0004;
export const STEP_FLAG_OCARINA_ACTIVE = 0x0008;
export const STEP_FLAG_Z_TARGET_ACTIVE = 0x0010;
export const STEP_FLAG_HAPTIC_PULSE = 0x0020;

export const MODE_TITLE = 0;
export const MODE_FILE_SELECT = 1;
export const MODE_PLAYING = 2;
export const MODE_PAUSE_SUBSCREEN = 3;
export const MODE_DIALOGUE_CUTSCENE = 4;
export const MODE_OCARINA_PLAYING = 5;
export const MODE_GAME_OVER = 6;
export const MODE_VICTORY_CREDITS = 7;

const REQUIRED_EXPORTS = Object.freeze([
  'memory',
  'blood_alloc',
  'blood_free',
  '__blood_last_trap_ptr',
  'ocarina_abi_version',
  'ocarina_init',
  'ocarina_reset',
  'ocarina_destroy',
  'ocarina_step_frame',
  'ocarina_framebuffer_width',
  'ocarina_framebuffer_height',
  'ocarina_framebuffer_len',
  'ocarina_render_rgba',
  'ocarina_audio_sample_rate',
  'ocarina_audio_samples_per_frame',
  'ocarina_drain_audio',
  'ocarina_save_max_len',
  'ocarina_save_export',
  'ocarina_save_load',
  'ocarina_is_save_dirty',
  'ocarina_clear_save_dirty',
  'ocarina_read_telemetry',
  'ocarina_root',
]);

const BLOOD_TRAP_NAMES = Object.freeze({
  1: 'IntegerOverflow',
  2: 'DivisionByZero',
  3: 'ShiftOutOfBounds',
  4: 'BoundsCheck',
  5: 'RequiresViolation',
  6: 'EnsuresViolation',
  7: 'ArenaOutOfMemory',
  8: 'StepBudgetExceeded',
  9: 'AssertionFailed',
  10: 'Utf8Boundary',
  11: 'HeapBudgetExceeded',
  12: 'CallbackOffThread',
  13: 'HostMemoryLimit',
  14: 'HostDepthLimit',
  15: 'BufferCopyBudgetExceeded',
  16: 'HostStepLimit',
  17: 'EmptyRead',
  18: 'UseAfterFree',
  19: 'DoubleFree',
  20: 'ChangeUnderView',
  21: 'Deadlock',
  255: 'Panic',
});

const RETRY_DELAYS_MS = [200, 450, 900];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDocumentHidden() {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

/**
 * Fetches a URL with retries on network/5xx/stall, immediate fail on 4xx,
 * chunk-resettable idle abort timeout (15s), and visible-time slow notice (4s).
 */
async function fetchWithRetry(url, {
  maxRetries = 3,
  idleTimeoutMs = 15000,
  slowNoticeMs = 4000,
  onSlowNotice,
} = {}) {
  let lastError = null;
  let slowFired = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let idleTimer = null;
    let slowTimer = null;
    let receivedBytes = false;

    const resetIdleTimer = () => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (!isDocumentHidden()) {
          controller.abort(new Error(`Stalled downloading ${url} (no bytes for ${idleTimeoutMs}ms)`));
        } else {
          resetIdleTimer();
        }
      }, idleTimeoutMs);
    };

    const armSlowNotice = () => {
      if (slowFired || typeof onSlowNotice !== 'function') return;
      slowTimer = setTimeout(() => {
        if (!receivedBytes && !slowFired) {
          if (isDocumentHidden()) {
            armSlowNotice();
          } else {
            slowFired = true;
            try {
              onSlowNotice(url);
            } catch {
              // Non-fatal UI callback
            }
          }
        }
      }, slowNoticeMs);
    };

    const clearTimers = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (slowTimer !== null) {
        clearTimeout(slowTimer);
        slowTimer = null;
      }
    };

    resetIdleTimer();
    armSlowNotice();

    try {
      const resp = await fetch(url, {
        credentials: 'same-origin',
        signal: controller.signal,
      });

      if (resp.status >= 400 && resp.status < 500) {
        clearTimers();
        const err = new Error(`Failed to fetch ${url} (HTTP ${resp.status})`);
        err.noRetry = true;
        err.httpStatus = resp.status;
        throw err;
      }

      if (!resp.ok) {
        clearTimers();
        throw new Error(`Server error fetching ${url} (HTTP ${resp.status})`);
      }

      return {
        response: resp,
        markChunk() {
          receivedBytes = true;
          resetIdleTimer();
        },
        cleanup: clearTimers,
      };
    } catch (err) {
      clearTimers();
      if (err && err.noRetry) {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const base = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
        const jitter = Math.floor(Math.random() * 80);
        await sleep(base + jitter);
      }
    }
  }

  throw lastError || new Error(`Failed to fetch ${url}`);
}

async function readResponseBytes(handle, onProgress) {
  const { response, markChunk, cleanup } = handle;
  try {
    const contentLengthHeader = response.headers.get('content-length');
    const total = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          markChunk();
          chunks.push(value);
          loaded += value.byteLength;
          if (typeof onProgress === 'function' && total > 0) {
            onProgress(Math.min(1, loaded / total));
          }
        }
      }
      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (typeof onProgress === 'function') onProgress(1);
      return merged.buffer;
    }

    const buf = await response.arrayBuffer();
    markChunk();
    if (typeof onProgress === 'function') onProgress(1);
    return buf;
  } finally {
    cleanup();
  }
}

async function instantiateWasm(url, { onProgress, onSlowNotice } = {}) {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    throw new Error('WebAssembly is not supported by this browser.');
  }

  const handle = await fetchWithRetry(url, { onSlowNotice });
  const contentType = (handle.response.headers.get('content-type') || '').toLowerCase();

  let result = null;

  if (
    typeof WebAssembly.instantiateStreaming === 'function'
    && contentType.includes('application/wasm')
  ) {
    try {
      // Pass real fetch Response directly (Safari/WebKit rejects synthetic wrapped streams)
      result = await WebAssembly.instantiateStreaming(handle.response, {});
      handle.markChunk();
      handle.cleanup();
      if (typeof onProgress === 'function') onProgress(1);
    } catch (err) {
      handle.cleanup();
      if (err instanceof WebAssembly.CompileError || err instanceof WebAssembly.LinkError) {
        throw err;
      }
      const retryHandle = await fetchWithRetry(url, { onSlowNotice });
      const bytes = await readResponseBytes(retryHandle, onProgress);
      if (bytes.byteLength === 0) {
        throw new Error(`Empty WebAssembly binary fetched from ${url}`);
      }
      result = await WebAssembly.instantiate(bytes, {});
    }
  } else {
    const bytes = await readResponseBytes(handle, onProgress);
    if (bytes.byteLength === 0) {
      throw new Error(`Empty WebAssembly binary fetched from ${url}`);
    }
    result = await WebAssembly.instantiate(bytes, {});
  }

  const { module, instance } = result;
  const imports = WebAssembly.Module.imports(module);
  if (imports.length !== 0) {
    const names = imports.map((imp) => `${imp.module}.${imp.name}`).join(', ');
    throw new Error(`WASM module ${url} violates zero-import contract (${imports.length} imports: ${names})`);
  }

  const ex = instance.exports;
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in ex)) {
      throw new Error(`WASM module ${url} missing required export "${name}"`);
    }
  }
  if (!(ex.memory instanceof WebAssembly.Memory)) {
    throw new Error(`WASM module ${url} export "memory" is not a WebAssembly.Memory`);
  }

  return { module, instance, exports: ex };
}

function clampStickPair(rawX, rawY) {
  let sx = Number.isFinite(rawX) ? Math.max(-127, Math.min(127, Math.trunc(rawX))) : 0;
  let sy = Number.isFinite(rawY) ? Math.max(-127, Math.min(127, Math.trunc(rawY))) : 0;
  const mag = Math.hypot(sx, sy);
  if (mag > 127) {
    const s = 127 / mag;
    sx = Math.trunc(sx * s);
    sy = Math.trunc(sy * s);
  }
  return [sx | 0, sy | 0];
}

export class OcarinaWasmEngine {
  #ex;
  #memory;
  #handle;
  #fbPtr;
  #fbBytes;
  #audioPtr;
  #audioCapacity;
  #savePtr;
  #saveBytes;
  #telemetryPtr;
  #sampleRate;
  #samplesPerFrame;
  #cachedBuffer = null;
  #fbView = null;
  #audioView = null;
  #saveView = null;
  #telemetryView = null;
  #drainResult = { view: null, count: 0 };
  #trapped = false;
  #destroyed = false;
  #onTrap = null;
  #textDecoder = new TextDecoder('utf-8', { fatal: false });

  constructor({
    exports,
    handle,
    fbPtr,
    fbBytes,
    audioPtr,
    audioCapacity,
    savePtr,
    saveBytes,
    telemetryPtr,
    sampleRate,
    samplesPerFrame,
    onTrap,
  }) {
    this.#ex = exports;
    this.#memory = exports.memory;
    this.#handle = handle;
    this.#fbPtr = fbPtr;
    this.#fbBytes = fbBytes;
    this.#audioPtr = audioPtr;
    this.#audioCapacity = audioCapacity;
    this.#savePtr = savePtr;
    this.#saveBytes = saveBytes;
    this.#telemetryPtr = telemetryPtr;
    this.#sampleRate = sampleRate;
    this.#samplesPerFrame = samplesPerFrame;
    this.#onTrap = typeof onTrap === 'function' ? onTrap : null;
    this.#ensureViews();
  }

  static async create({
    url = './ocarina.wasm',
    seed = 1,
    onProgress,
    onSlowNotice,
    onTrap,
  } = {}) {
    const { exports: ex } = await instantiateWasm(url, { onProgress, onSlowNotice });

    if (typeof ex.__wasm_call_ctors === 'function') {
      ex.__wasm_call_ctors();
    }

    const abiVersion = ex.ocarina_abi_version() >>> 0;
    if (abiVersion !== EXPECTED_ABI_VERSION) {
      throw new Error(`Incompatible ocarina_abi_version: got ${abiVersion}, expected ${EXPECTED_ABI_VERSION}`);
    }

    const fbWidth = ex.ocarina_framebuffer_width() >>> 0;
    const fbHeight = ex.ocarina_framebuffer_height() >>> 0;
    const fbBytes = ex.ocarina_framebuffer_len() >>> 0;
    const sampleRate = ex.ocarina_audio_sample_rate() >>> 0;
    const samplesPerFrame = ex.ocarina_audio_samples_per_frame() >>> 0;
    const saveBytes = ex.ocarina_save_max_len() >>> 0;

    if (fbWidth !== SCREEN_WIDTH || fbHeight !== SCREEN_HEIGHT || fbBytes !== FRAMEBUFFER_BYTES) {
      throw new Error(
        `Unexpected framebuffer config: ${fbWidth}x${fbHeight} (${fbBytes} B); expected ${SCREEN_WIDTH}x${SCREEN_HEIGHT} (${FRAMEBUFFER_BYTES} B)`,
      );
    }
    if (sampleRate !== AUDIO_SAMPLE_RATE || samplesPerFrame !== AUDIO_SAMPLES_PER_FRAME) {
      throw new Error(`Unexpected audio config: ${sampleRate} Hz / ${samplesPerFrame} smp/f`);
    }
    if (saveBytes !== SAVE_RAM_BYTES) {
      throw new Error(`Unexpected save RAM length: ${saveBytes} (expected ${SAVE_RAM_BYTES})`);
    }

    const audioCapacity = AUDIO_RING_CAPACITY;
    const audioByteLen = audioCapacity * 4;
    const telemetryByteLen = TELEMETRY_WORDS * 4;

    const allocs = [];
    const allocOrFail = (bytes) => {
      const ptr = ex.blood_alloc(bytes, 16) >>> 0;
      if (ptr === 0) {
        for (const [p, b] of allocs) {
          try { ex.blood_free(p, b); } catch {}
        }
        throw new Error(`blood_alloc(${bytes}, 16) failed (OOM)`);
      }
      allocs.push([ptr, bytes]);
      return ptr;
    };

    const fbPtr = allocOrFail(fbBytes);
    const audioPtr = allocOrFail(audioByteLen);
    const savePtr = allocOrFail(saveBytes);
    const telemetryPtr = allocOrFail(telemetryByteLen);

    const handle = ex.ocarina_init(seed >>> 0);
    // Blood u64 handle maps to signed BigInt in JS (negative values are valid!); only 0n is null.
    if (typeof handle !== 'bigint' || handle === 0n) {
      for (const [p, b] of allocs) {
        try { ex.blood_free(p, b); } catch {}
      }
      throw new Error(`ocarina_init(${seed >>> 0}) returned invalid handle`);
    }

    return new OcarinaWasmEngine({
      exports: ex,
      handle,
      fbPtr,
      fbBytes,
      audioPtr,
      audioCapacity,
      savePtr,
      saveBytes,
      telemetryPtr,
      sampleRate,
      samplesPerFrame,
      onTrap,
    });
  }

  get saveMaxLen() {
    return this.#saveBytes;
  }

  get sampleRate() {
    return this.#sampleRate;
  }

  get samplesPerFrame() {
    return this.#samplesPerFrame;
  }

  isReady() {
    return !this.#destroyed && !this.#trapped && this.#handle !== 0n;
  }

  isTrapped() {
    return this.#trapped;
  }

  getMemoryBytes() {
    return this.#memory ? this.#memory.buffer.byteLength : 0;
  }

  #ensureViews() {
    const buf = this.#memory.buffer;
    if (this.#cachedBuffer === buf && this.#fbView && this.#fbView.buffer === buf) {
      return;
    }
    this.#cachedBuffer = buf;
    this.#fbView = new Uint8ClampedArray(buf, this.#fbPtr, this.#fbBytes);
    this.#audioView = new Float32Array(buf, this.#audioPtr, this.#audioCapacity);
    this.#saveView = new Uint8Array(buf, this.#savePtr, this.#saveBytes);
    this.#telemetryView = new Uint32Array(buf, this.#telemetryPtr, TELEMETRY_WORDS);
  }

  /**
   * Decodes Blood v0.0.25 16-byte trap record at __blood_last_trap_ptr().
   */
  decodeLastTrap() {
    if (!this.#ex || !this.#memory) return null;
    try {
      const ptr = this.#ex.__blood_last_trap_ptr() >>> 0;
      const buf = this.#memory.buffer;
      if (!ptr || ptr + 16 > buf.byteLength) return null;

      const dv = new DataView(buf, ptr, 16);
      const code = dv.getUint32(0, true);
      const lineRaw = dv.getUint32(4, true);
      const msgPtrOrHash = dv.getUint32(8, true);
      const msgLen = dv.getUint32(12, true);

      if (code === 0 && msgLen === 0) return null;

      const name = BLOOD_TRAP_NAMES[code] || 'UnknownTrap';
      const line = lineRaw === 0xFFFFFFFF ? null : lineRaw;

      let utf8Message = null;
      let siteHash = null;
      if (msgLen > 0 && msgLen <= 4096 && msgPtrOrHash > 0 && msgPtrOrHash + msgLen <= buf.byteLength) {
        const msgBytes = new Uint8Array(buf, msgPtrOrHash, msgLen);
        utf8Message = this.#textDecoder.decode(msgBytes);
      } else if (msgLen === 0 && msgPtrOrHash !== 0) {
        siteHash = '0x' + msgPtrOrHash.toString(16).padStart(8, '0');
      }

      let formatted = `Blood trap #${code} (${name})`;
      if (line !== null) formatted += ` line ${line}`;
      if (utf8Message) {
        formatted += `: ${utf8Message}`;
      } else if (siteHash) {
        formatted += ` [site ${siteHash}]`;
      }

      return { code, name, line, siteHash, utf8Message, formatted };
    } catch {
      return null;
    }
  }

  #recordTrap(opName, err) {
    this.#trapped = true;
    const trap = this.decodeLastTrap();
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const report = {
      opName,
      trap,
      errorName: errorObj.name || 'Error',
      errorMessage: errorObj.message || String(err),
      stack: typeof errorObj.stack === 'string' ? errorObj.stack.slice(0, 4000) : '',
      memoryBytes: this.getMemoryBytes(),
      timestamp: Date.now(),
    };
    if (this.#onTrap) {
      try {
        this.#onTrap(report);
      } catch {
        // Never throw out of trap callback
      }
    }
  }

  #callWasm(opName, fallback, fn) {
    if (this.#trapped || this.#destroyed || this.#handle === 0n) {
      return fallback;
    }
    try {
      return fn();
    } catch (err) {
      this.#recordTrap(opName, err);
      return fallback;
    }
  }

  stepFrame(buttonsMask, stickX = 0, stickY = 0) {
    if (this.#trapped || this.#destroyed || this.#handle === 0n) {
      return 0;
    }
    const cleanMask = (buttonsMask >>> 0) & 0x3FFF;
    const [sx, sy] = clampStickPair(stickX, stickY);
    try {
      return this.#ex.ocarina_step_frame(this.#handle, cleanMask, sx, sy) >>> 0;
    } catch (err) {
      this.#recordTrap('ocarina_step_frame', err);
      return 0;
    }
  }

  renderInto(ctx, imageData) {
    if (this.#trapped || this.#destroyed || this.#handle === 0n) {
      return 0;
    }
    try {
      const written = this.#ex.ocarina_render_rgba(this.#handle, this.#fbPtr, this.#fbBytes) >>> 0;
      if (written !== this.#fbBytes) return 0;
      this.#ensureViews();
      imageData.data.set(this.#fbView);
      ctx.putImageData(imageData, 0, 0);
      return written;
    } catch (err) {
      this.#recordTrap('ocarina_render_rgba', err);
      return 0;
    }
  }

  drainAudio() {
    const res = this.#drainResult;
    if (this.#trapped || this.#destroyed || this.#handle === 0n) {
      res.view = this.#audioView;
      res.count = 0;
      return res;
    }
    try {
      const count = this.#ex.ocarina_drain_audio(this.#handle, this.#audioPtr, this.#audioCapacity) >>> 0;
      this.#ensureViews();
      res.view = this.#audioView;
      res.count = count;
      return res;
    } catch (err) {
      this.#recordTrap('ocarina_drain_audio', err);
      res.view = this.#audioView;
      res.count = 0;
      return res;
    }
  }

  exportSave() {
    return this.#callWasm('ocarina_save_export', null, () => {
      const written = this.#ex.ocarina_save_export(this.#handle, this.#savePtr, this.#saveBytes) >>> 0;
      if (written !== this.#saveBytes) return null;
      this.#ensureViews();
      return this.#saveView.slice();
    });
  }

  loadSave(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== this.#saveBytes) {
      return false;
    }
    return this.#callWasm('ocarina_save_load', false, () => {
      this.#ensureViews();
      this.#saveView.set(bytes);
      const ok = this.#ex.ocarina_save_load(this.#handle, this.#savePtr, this.#saveBytes) >>> 0;
      this.#ensureViews();
      return ok === 1;
    });
  }

  isSaveDirty() {
    if (this.#trapped || this.#destroyed || this.#handle === 0n) {
      return false;
    }
    try {
      return (this.#ex.ocarina_is_save_dirty(this.#handle) >>> 0) === 1;
    } catch (err) {
      this.#recordTrap('ocarina_is_save_dirty', err);
      return false;
    }
  }

  clearSaveDirty() {
    return this.#callWasm('ocarina_clear_save_dirty', false, () => (
      (this.#ex.ocarina_clear_save_dirty(this.#handle) >>> 0) === 1
    ));
  }

  reset(seed = 1, hard = 0) {
    return this.#callWasm('ocarina_reset', false, () => (
      (this.#ex.ocarina_reset(this.#handle, seed >>> 0, hard ? 1 : 0) >>> 0) === 1
    ));
  }

  readTelemetry() {
    return this.#callWasm('ocarina_read_telemetry', null, () => {
      const written = this.#ex.ocarina_read_telemetry(this.#handle, this.#telemetryPtr, TELEMETRY_WORDS) >>> 0;
      if (written !== TELEMETRY_WORDS) return null;
      this.#ensureViews();
      const w = this.#telemetryView;
      const keysRaw = w[12] >>> 0;
      const flags = w[19] >>> 0;
      const lxQ8 = w[4] | 0;
      const lyQ8 = w[5] | 0;
      const lzQ8 = w[6] | 0;
      const frameLo = w[18] >>> 0;

      return {
        mode: w[0] >>> 0,
        zone_id: w[1] >>> 0,
        era: w[2] >>> 0,
        time_of_day: w[3] >>> 0,
        link_x_q8: lxQ8,
        link_y_q8: lyQ8,
        link_z_q8: lzQ8,
        link_x: lxQ8 / 256,
        link_y: lyQ8 / 256,
        link_z: lzQ8 / 256,
        link_yaw_u16: w[7] >>> 0,
        hp_quarters: w[8] >>> 0,
        max_hp_quarters: w[9] >>> 0,
        magic: w[10] >>> 0,
        rupees: w[11] >>> 0,
        keys: keysRaw & 0xFF,
        keys_raw: keysRaw,
        boss_key: (keysRaw & 0x100) !== 0,
        dungeon_map: (keysRaw & 0x200) !== 0,
        compass: (keysRaw & 0x400) !== 0,
        stones_medallions_mask: w[13] >>> 0,
        songs_mask: w[14] >>> 0,
        z_target_active: w[15] >>> 0,
        ocarina_active: w[16] >>> 0,
        active_boss_hp: w[17] >>> 0,
        frame_lo: frameLo,
        frame_count: frameLo,
        flags,
        save_dirty: (flags & 0x01) !== 0,
        on_epona: (flags & (1 << 1)) !== 0,
        lens_active: (flags & (1 << 2)) !== 0,
        shield_up: (flags & (1 << 3)) !== 0,
        sword_swing: (flags & (1 << 4)) !== 0,
        double_defense: (flags & (1 << 5)) !== 0,
        magic_tier: (flags >>> 6) & 0x03,
        a_context_action: (flags >>> 8) & 0x0F,
        haptic_pulse: (flags & (1 << 12)) !== 0,
        song_flash_id: (flags >>> 13) & 0x07,
        words: Array.from(w),
      };
    });
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    const h = this.#handle;
    this.#handle = 0n;
    if (this.#ex && !this.#trapped) {
      if (h !== 0n) {
        try { this.#ex.ocarina_destroy(h); } catch {}
      }
      const freeList = [
        [this.#fbPtr, this.#fbBytes],
        [this.#audioPtr, this.#audioCapacity * 4],
        [this.#savePtr, this.#saveBytes],
        [this.#telemetryPtr, TELEMETRY_WORDS * 4],
      ];
      for (const [ptr, bytes] of freeList) {
        if (ptr) {
          try { this.#ex.blood_free(ptr, bytes); } catch {}
        }
      }
    }
    this.#fbPtr = 0;
    this.#audioPtr = 0;
    this.#savePtr = 0;
    this.#telemetryPtr = 0;
    this.#cachedBuffer = null;
    this.#fbView = null;
    this.#audioView = null;
    this.#saveView = null;
    this.#telemetryView = null;
    this.#drainResult.view = null;
    this.#drainResult.count = 0;
  }
}
