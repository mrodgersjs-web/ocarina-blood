import fs from 'node:fs';
import {
  ABI,
  DEFAULT_WASM_PATH,
  FORBIDDEN_HOST_PATH_MARKERS,
  MOCK_CUSTOM_SECTION_NAME,
  OCARINA_EXPORTS,
  RUNTIME_EXPORTS,
  decodeStepFlags,
  decodeTelemetry,
} from './constants.mjs';

export class WasmLoadError extends Error {
  constructor(code, message) {
    super(`[${code}] ${message}`);
    this.name = 'WasmLoadError';
    this.code = code;
  }
}

export function inspectWasmBinary(bytes, { strictReal = true } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength < 8) {
    throw new WasmLoadError(
      'INVALID_WASM_BINARY',
      `Binary too small (${u8.byteLength} bytes < 8)`,
    );
  }
  if (
    u8[0] !== 0x00 || u8[1] !== 0x61 || u8[2] !== 0x73 || u8[3] !== 0x6d ||
    u8[4] !== 0x01 || u8[5] !== 0x00 || u8[6] !== 0x00 || u8[7] !== 0x00
  ) {
    throw new WasmLoadError('INVALID_WASM_BINARY', 'Missing \\0asm v1 header');
  }
  if (!WebAssembly.validate(u8)) {
    throw new WasmLoadError('INVALID_WASM_BINARY', 'WebAssembly.validate returned false');
  }

  const mod = new WebAssembly.Module(u8);

  const mockSections = WebAssembly.Module.customSections(mod, MOCK_CUSTOM_SECTION_NAME);
  const isMockBinary = mockSections.length > 0;
  if (strictReal && isMockBinary) {
    throw new WasmLoadError(
      'MOCK_BINARY_FORBIDDEN_IN_STRICT_REAL',
      `Refusing WASM containing custom section "${MOCK_CUSTOM_SECTION_NAME}" under --strict-real`,
    );
  }

  const imports = WebAssembly.Module.imports(mod);
  if (imports.length > 0) {
    const desc = imports.map((imp) => `${imp.module}.${imp.name}:${imp.kind}`).join(', ');
    throw new WasmLoadError(
      'HOST_IMPORTS_FORBIDDEN',
      `Expected 0 host imports, found ${imports.length}: ${desc}`,
    );
  }

  const exportsList = WebAssembly.Module.exports(mod);
  const exportMap = new Map(exportsList.map((e) => [e.name, e.kind]));

  const missing = [];
  const wrongKind = [];
  for (const req of RUNTIME_EXPORTS) {
    if (!exportMap.has(req.name)) {
      missing.push(req.name);
    } else if (exportMap.get(req.name) !== req.kind) {
      wrongKind.push(`${req.name}(got=${exportMap.get(req.name)},want=${req.kind})`);
    }
  }
  for (const fnName of OCARINA_EXPORTS) {
    if (!exportMap.has(fnName)) {
      missing.push(fnName);
    } else if (exportMap.get(fnName) !== 'function') {
      wrongKind.push(`${fnName}(got=${exportMap.get(fnName)},want=function)`);
    }
  }
  if (missing.length > 0) {
    throw new WasmLoadError(
      'MISSING_EXPORTS',
      `Missing required WASM exports (${missing.length}): ${missing.join(', ')}`,
    );
  }
  if (wrongKind.length > 0) {
    throw new WasmLoadError(
      'WRONG_EXPORT_KIND',
      `Export kind mismatch: ${wrongKind.join(', ')}`,
    );
  }

  const rawBuf = Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
  for (const marker of FORBIDDEN_HOST_PATH_MARKERS) {
    const idx = rawBuf.indexOf(marker);
    if (idx !== -1) {
      throw new WasmLoadError(
        'LEAKED_HOST_PATH',
        `Forbidden host path marker "${marker}" found in WASM binary at byte offset ${idx}`,
      );
    }
  }

  return {
    module: mod,
    byteLength: u8.byteLength,
    importsCount: 0,
    exportsCount: exportsList.length,
    exportNames: exportsList.map((e) => e.name),
    isMockBinary,
  };
}

export class OcarinaWasmHost {
  constructor(wasmBytes, inspection, wasmPath = '<memory>') {
    this.wasmPath = wasmPath;
    this.wasmBytes = wasmBytes;
    this.inspection = inspection;
    this.instance = new WebAssembly.Instance(inspection.module, {});
    this.exports = this.instance.exports;
    this.memory = this.exports.memory;
    this._allocs = new Map();
    this._disposed = false;

    if (typeof this.exports.__wasm_call_ctors === 'function') {
      this.exports.__wasm_call_ctors();
    }

    this.fbPtr = this.alloc(ABI.FB_BYTES, 16);
    this.pcmPtr = this.alloc(ABI.AUDIO_DRAIN_CAP * 4, 16);
    this.sramPtr = this.alloc(ABI.SRAM_BYTES, 16);
    this.telPtr = this.alloc(ABI.TELEMETRY_WORDS * 4, 16);
    this.tinyPtr = this.alloc(16, 16);
  }

  static load(wasmPath = DEFAULT_WASM_PATH, { strictReal = true } = {}) {
    if (!fs.existsSync(wasmPath)) {
      throw new WasmLoadError(
        'WASM_NOT_FOUND',
        `[FAIL-LOUD] Required WASM binary not found at "${wasmPath}". Build web/ocarina.wasm first.`,
      );
    }
    const stat = fs.statSync(wasmPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new WasmLoadError(
        'WASM_NOT_FOUND',
        `[FAIL-LOUD] WASM binary at "${wasmPath}" is empty or not a regular file.`,
      );
    }
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const inspection = inspectWasmBinary(bytes, { strictReal });
    return new OcarinaWasmHost(bytes, inspection, wasmPath);
  }

  static fromBytes(bytes, { strictReal = false, label = '<memory>' } = {}) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const inspection = inspectWasmBinary(u8, { strictReal });
    return new OcarinaWasmHost(u8, inspection, label);
  }

  _readLastTrapMessage() {
    try {
      const tp = this.exports.__blood_last_trap_ptr() >>> 0;
      if (tp === 0 || tp >= this.memory.buffer.byteLength) return '';
      const mem = new Uint8Array(this.memory.buffer);
      let end = tp;
      const limit = Math.min(mem.byteLength, tp + 256);
      while (end < limit && mem[end] !== 0) end++;
      if (end === tp) return '';
      return new TextDecoder('utf-8', { fatal: false }).decode(mem.subarray(tp, end));
    } catch {
      return '';
    }
  }

  _call(name, fn) {
    try {
      return fn();
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) {
        const trapMsg = this._readLastTrapMessage();
        const detail = trapMsg ? ` (Blood trap: "${trapMsg}")` : '';
        throw new Error(`WASM trap in ${name}: ${err.message}${detail}`);
      }
      throw err;
    }
  }

  // Always construct views fresh from current memory.buffer (detached-buffer safe after memory.grow)
  _u8(ptr, len) {
    return new Uint8Array(this.memory.buffer, ptr >>> 0, len);
  }

  _u32(ptr, len) {
    return new Uint32Array(this.memory.buffer, ptr >>> 0, len);
  }

  _f32(ptr, len) {
    return new Float32Array(this.memory.buffer, ptr >>> 0, len);
  }

  alloc(byteLen, align = 16) {
    const ptr = this._call('blood_alloc', () => this.exports.blood_alloc(byteLen | 0, align | 0)) >>> 0;
    if (byteLen > 0 && ptr === 0) {
      throw new Error(`blood_alloc(${byteLen}, ${align}) returned NULL (0)`);
    }
    this._allocs.set(ptr, byteLen);
    return ptr;
  }

  free(ptr) {
    const uptr = ptr >>> 0;
    const size = this._allocs.get(uptr);
    if (size === undefined) return;
    this._allocs.delete(uptr);
    this._call('blood_free', () => this.exports.blood_free(uptr | 0, size | 0));
  }

  withTempSlice(byteLen, align, fn) {
    const ptr = byteLen > 0 ? this.alloc(byteLen, align) : 0;
    try {
      return fn(ptr);
    } finally {
      if (ptr !== 0) this.free(ptr);
    }
  }

  memoryByteLength() {
    return this.memory.buffer.byteLength;
  }

  memoryPages() {
    return this.memory.buffer.byteLength / 65536;
  }

  abiVersion() {
    return this._call('ocarina_abi_version', () => this.exports.ocarina_abi_version()) >>> 0;
  }

  fbWidth() {
    return this._call('ocarina_framebuffer_width', () => this.exports.ocarina_framebuffer_width()) >>> 0;
  }

  fbHeight() {
    return this._call('ocarina_framebuffer_height', () => this.exports.ocarina_framebuffer_height()) >>> 0;
  }

  fbLen() {
    return this._call('ocarina_framebuffer_len', () => this.exports.ocarina_framebuffer_len()) >>> 0;
  }

  audioSampleRate() {
    return this._call('ocarina_audio_sample_rate', () => this.exports.ocarina_audio_sample_rate()) >>> 0;
  }

  audioSamplesPerFrame() {
    return this._call('ocarina_audio_samples_per_frame', () => this.exports.ocarina_audio_samples_per_frame()) >>> 0;
  }

  saveMaxLen() {
    return this._call('ocarina_save_max_len', () => this.exports.ocarina_save_max_len()) >>> 0;
  }

  root(flag = ABI.ROOT_MAGIC) {
    return this._call('ocarina_root', () => this.exports.ocarina_root(flag >>> 0)) >>> 0;
  }

  init(seed = 1) {
    const handle = this._call('ocarina_init', () => this.exports.ocarina_init(seed >>> 0));
    if (typeof handle !== 'bigint') {
      throw new Error(`ocarina_init must return BigInt u64 handle, got ${typeof handle}`);
    }
    return BigInt.asUintN(64, handle);
  }

  reset(handle, seed = 1, hard = 0) {
    return this._call('ocarina_reset', () =>
      this.exports.ocarina_reset(BigInt.asUintN(64, BigInt(handle)), seed >>> 0, hard >>> 0),
    ) >>> 0;
  }

  destroy(handle) {
    return this._call('ocarina_destroy', () =>
      this.exports.ocarina_destroy(BigInt.asUintN(64, BigInt(handle))),
    ) >>> 0;
  }

  stepFrame(handle, buttons = 0, stickX = 0, stickY = 0) {
    const raw = this._call('ocarina_step_frame', () =>
      this.exports.ocarina_step_frame(
        BigInt.asUintN(64, BigInt(handle)),
        buttons >>> 0,
        stickX | 0,
        stickY | 0,
      ),
    ) >>> 0;
    return decodeStepFlags(raw);
  }

  renderRgba(handle, { copy = true, ptr = this.fbPtr, len = ABI.FB_BYTES } = {}) {
    const written = this._call('ocarina_render_rgba', () =>
      this.exports.ocarina_render_rgba(BigInt.asUintN(64, BigInt(handle)), ptr | 0, len | 0),
    ) >>> 0;
    const view = written > 0 ? this._u8(ptr, written) : new Uint8Array(0);
    return {
      written,
      rgba: copy ? new Uint8Array(view) : view,
    };
  }

  drainAudio(handle, { maxSamples = ABI.AUDIO_DRAIN_CAP, copy = true, ptr = this.pcmPtr, len = null } = {}) {
    const elemLen = len !== null ? len : maxSamples;
    const count = this._call('ocarina_drain_audio', () =>
      this.exports.ocarina_drain_audio(BigInt.asUintN(64, BigInt(handle)), ptr | 0, elemLen | 0),
    ) >>> 0;
    const view = count > 0 ? this._f32(ptr, count) : new Float32Array(0);
    return {
      count,
      pcm: copy ? new Float32Array(view) : view,
    };
  }

  saveExport(handle, { ptr = this.sramPtr, len = ABI.SRAM_BYTES } = {}) {
    const written = this._call('ocarina_save_export', () =>
      this.exports.ocarina_save_export(BigInt.asUintN(64, BigInt(handle)), ptr | 0, len | 0),
    ) >>> 0;
    const bytes = written > 0 ? new Uint8Array(this._u8(ptr, written)) : new Uint8Array(0);
    return { written, bytes };
  }

  saveLoad(handle, bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength === ABI.SRAM_BYTES) {
      this._u8(this.sramPtr, ABI.SRAM_BYTES).set(u8);
      return this._call('ocarina_save_load', () =>
        this.exports.ocarina_save_load(
          BigInt.asUintN(64, BigInt(handle)),
          this.sramPtr | 0,
          ABI.SRAM_BYTES,
        ),
      ) >>> 0;
    }
    return this.withTempSlice(u8.byteLength, 16, (ptr) => {
      if (u8.byteLength > 0) {
        this._u8(ptr, u8.byteLength).set(u8);
      }
      return this._call('ocarina_save_load', () =>
        this.exports.ocarina_save_load(
          BigInt.asUintN(64, BigInt(handle)),
          ptr | 0,
          u8.byteLength | 0,
        ),
      ) >>> 0;
    });
  }

  isSaveDirty(handle) {
    return this._call('ocarina_is_save_dirty', () =>
      this.exports.ocarina_is_save_dirty(BigInt.asUintN(64, BigInt(handle))),
    ) >>> 0;
  }

  clearSaveDirty(handle) {
    return this._call('ocarina_clear_save_dirty', () =>
      this.exports.ocarina_clear_save_dirty(BigInt.asUintN(64, BigInt(handle))),
    ) >>> 0;
  }

  readTelemetry(handle, { ptr = this.telPtr, len = ABI.TELEMETRY_WORDS } = {}) {
    const written = this._call('ocarina_read_telemetry', () =>
      this.exports.ocarina_read_telemetry(BigInt.asUintN(64, BigInt(handle)), ptr | 0, len | 0),
    ) >>> 0;
    const raw = written > 0 ? new Uint32Array(this._u32(ptr, written)) : new Uint32Array(0);
    const decoded = written === ABI.TELEMETRY_WORDS ? decodeTelemetry(raw) : null;
    return { written, raw, decoded };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    const ptrs = Array.from(this._allocs.keys()).reverse();
    for (const p of ptrs) {
      try {
        this.free(p);
      } catch {
        // Ignore cleanup errors on already-torn-down mock instances
      }
    }
  }
}
