#!/usr/bin/env node
/**
 * STRICTLY ISOLATED --self-check WASM32 Binary Emitter.
 *
 * Pure-JS, zero-dependency hand-assembled WebAssembly 1.0 binary implementing
 * all 19 locked `ocarina_*` ABI exports + 4 Blood runtime exports (`memory`,
 * `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`), real IEEE 802.3 CRC32,
 * 256-entry f32 Sine LUT (D5..D6 + Z/R/stick bend), 12-song suffix recognizer,
 * 320x240 multi-color rasterizer, and M1..M8 negative mutation toggles.
 *
 * ALWAYS embeds custom section "ocarina_mock_fixture" so `--strict-real`
 * rejects this binary immediately if ever placed in `web/ocarina.wasm`.
 * NEVER imported by production runners or production test suites.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ABI,
  MOCK_CUSTOM_SECTION_NAME,
  OCARINA_NOTE_LIST,
  OCARINA_SONG_LIST,
} from './lib/constants.mjs';
import { getCrc32Table } from './lib/sram_crc32.mjs';

// WASM value types
const I32 = 0x7f;
const I64 = 0x7e;
const F32 = 0x7d;

// WASM opcodes
const OP = {
  UNREACHABLE: 0x00,
  NOP: 0x01,
  BLOCK: 0x02,
  LOOP: 0x03,
  IF: 0x04,
  ELSE: 0x05,
  END: 0x0b,
  BR: 0x0c,
  BR_IF: 0x0d,
  RETURN: 0x0f,
  CALL: 0x10,
  DROP: 0x1a,
  SELECT: 0x1b,
  LOCAL_GET: 0x20,
  LOCAL_SET: 0x21,
  LOCAL_TEE: 0x22,
  GLOBAL_GET: 0x23,
  GLOBAL_SET: 0x24,
  I32_LOAD: 0x28,
  F32_LOAD: 0x2a,
  I32_LOAD8_U: 0x2d,
  I32_LOAD16_U: 0x2f,
  I32_STORE: 0x36,
  F32_STORE: 0x38,
  I32_STORE8: 0x3a,
  I32_STORE16: 0x3b,
  MEMORY_SIZE: 0x3f,
  MEMORY_GROW: 0x40,
  I32_CONST: 0x41,
  I64_CONST: 0x42,
  F32_CONST: 0x43,
  I32_EQZ: 0x45,
  I32_EQ: 0x46,
  I32_NE: 0x47,
  I32_LT_S: 0x48,
  I32_LT_U: 0x49,
  I32_GT_S: 0x4a,
  I32_GT_U: 0x4b,
  I32_LE_S: 0x4c,
  I32_LE_U: 0x4d,
  I32_GE_S: 0x4e,
  I32_GE_U: 0x4f,
  I64_EQZ: 0x50,
  I32_ADD: 0x6a,
  I32_SUB: 0x6b,
  I32_MUL: 0x6c,
  I32_DIV_S: 0x6d,
  I32_DIV_U: 0x6e,
  I32_REM_U: 0x70,
  I32_AND: 0x71,
  I32_OR: 0x72,
  I32_XOR: 0x73,
  I32_SHL: 0x74,
  I32_SHR_S: 0x75,
  I32_SHR_U: 0x76,
  I64_OR: 0x84,
  I64_SHL: 0x86,
  I64_SHR_U: 0x88,
  F32_SQRT: 0x91,
  F32_ADD: 0x92,
  F32_SUB: 0x93,
  F32_MUL: 0x94,
  F32_DIV: 0x95,
  I32_WRAP_I64: 0xa7,
  I32_TRUNC_F32_S: 0xa8,
  I32_TRUNC_F32_U: 0xa9,
  I64_EXTEND_I32_U: 0xad,
  F32_CONVERT_I32_S: 0xb2,
  F32_CONVERT_I32_U: 0xb3,
};

function uleb(v) {
  let n = v >>> 0;
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
}

function sleb(v) {
  let n = v | 0;
  const out = [];
  let more = true;
  while (more) {
    let b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function sleb64(v) {
  let n = BigInt(v);
  const out = [];
  let more = true;
  while (more) {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if ((n === 0n && (b & 0x40) === 0) || (n === -1n && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function f32Bytes(v) {
  const b = new ArrayBuffer(4);
  new DataView(b).setFloat32(0, v, true);
  return Array.from(new Uint8Array(b));
}

function strBytes(s) {
  const enc = new TextEncoder().encode(s);
  return [...uleb(enc.length), ...enc];
}

function section(id, payload) {
  return [id, ...uleb(payload.length), ...payload];
}

function vec(items) {
  const flat = [];
  for (const it of items) {
    for (let i = 0; i < it.length; i++) flat.push(it[i]);
  }
  return [...uleb(items.length), ...flat];
}

class FuncBody {
  constructor(params, localsSpec = []) {
    this.locals = new Map();
    let idx = 0;
    for (const [name] of params) {
      this.locals.set(name, idx++);
    }
    this.localDecls = [];
    for (const [name, type] of localsSpec) {
      this.locals.set(name, idx++);
      this.localDecls.push([1, type]);
    }
    this.code = [];
  }

  loc(name) {
    const idx = this.locals.get(name);
    if (idx === undefined) throw new Error(`Unknown local "${name}"`);
    return idx;
  }

  emit(...bytes) {
    for (let i = 0; i < bytes.length; i++) this.code.push(bytes[i]);
    return this;
  }

  i32(v) { return this.emit(OP.I32_CONST, ...sleb(v)); }
  i64(v) { return this.emit(OP.I64_CONST, ...sleb64(v)); }
  f32(v) { return this.emit(OP.F32_CONST, ...f32Bytes(v)); }
  get(name) { return this.emit(OP.LOCAL_GET, ...uleb(this.loc(name))); }
  set(name) { return this.emit(OP.LOCAL_SET, ...uleb(this.loc(name))); }
  tee(name) { return this.emit(OP.LOCAL_TEE, ...uleb(this.loc(name))); }
  gget(idx) { return this.emit(OP.GLOBAL_GET, ...uleb(idx)); }
  gset(idx) { return this.emit(OP.GLOBAL_SET, ...uleb(idx)); }
  call(fnIdx) { return this.emit(OP.CALL, ...uleb(fnIdx)); }
  load32(off = 0) { return this.emit(OP.I32_LOAD, 2, ...uleb(off)); }
  loadf32(off = 0) { return this.emit(OP.F32_LOAD, 2, ...uleb(off)); }
  load8u(off = 0) { return this.emit(OP.I32_LOAD8_U, 0, ...uleb(off)); }
  load16u(off = 0) { return this.emit(OP.I32_LOAD16_U, 1, ...uleb(off)); }
  store32(off = 0) { return this.emit(OP.I32_STORE, 2, ...uleb(off)); }
  storef32(off = 0) { return this.emit(OP.F32_STORE, 2, ...uleb(off)); }
  store8(off = 0) { return this.emit(OP.I32_STORE8, 0, ...uleb(off)); }
  store16(off = 0) { return this.emit(OP.I32_STORE16, 1, ...uleb(off)); }
  block(bt = 0x40) { return this.emit(OP.BLOCK, bt); }
  loop(bt = 0x40) { return this.emit(OP.LOOP, bt); }
  if_(bt = 0x40) { return this.emit(OP.IF, bt); }
  else_() { return this.emit(OP.ELSE); }
  end() { return this.emit(OP.END); }
  br(d) { return this.emit(OP.BR, ...uleb(d)); }
  brIf(d) { return this.emit(OP.BR_IF, ...uleb(d)); }
  ret() { return this.emit(OP.RETURN); }

  encode() {
    const decls = [];
    for (const [count, type] of this.localDecls) {
      decls.push(...uleb(count), type);
    }
    const body = [...uleb(this.localDecls.length), ...decls, ...this.code, OP.END];
    return [...uleb(body.length), ...body];
  }
}

class WasmBuilder {
  constructor() {
    this.types = [];
    this.typeMap = new Map();
    this.imports = [];
    this.funcs = [];
    this.exports = [];
    this.globals = [];
    this.dataSegs = [];
    this.customSections = [];
    this.funcIndexByName = new Map();
  }

  addType(params, results) {
    const key = `${params.join(',')}=>${results.join(',')}`;
    if (this.typeMap.has(key)) return this.typeMap.get(key);
    const idx = this.types.length;
    this.types.push([0x60, ...uleb(params.length), ...params, ...uleb(results.length), ...results]);
    this.typeMap.set(key, idx);
    return idx;
  }

  addImportFunc(mod, name, params, results) {
    const typeIdx = this.addType(params, results);
    const idx = this.imports.length;
    this.imports.push([...strBytes(mod), ...strBytes(name), 0x00, ...uleb(typeIdx)]);
    this.funcIndexByName.set(`${mod}.${name}`, idx);
    return idx;
  }

  declareFunc(name, params, results) {
    const paramTypes = params.map((p) => p[1]);
    const typeIdx = this.addType(paramTypes, results);
    const idx = this.imports.length + this.funcs.length;
    this.funcs.push({ name, typeIdx, params, results, body: null });
    this.funcIndexByName.set(name, idx);
    return idx;
  }

  defineFunc(name, localsSpec, buildFn) {
    const idx = this.funcIndexByName.get(name);
    if (idx === undefined) throw new Error(`Undeclared func "${name}"`);
    const rec = this.funcs[idx - this.imports.length];
    const fb = new FuncBody(rec.params, localsSpec);
    buildFn(fb);
    rec.body = fb;
    return idx;
  }

  fnIdx(name) {
    const idx = this.funcIndexByName.get(name);
    if (idx === undefined) throw new Error(`Unknown func "${name}"`);
    return idx;
  }

  addGlobal(type, mutable, initI32) {
    const idx = this.globals.length;
    this.globals.push([type, mutable ? 1 : 0, OP.I32_CONST, ...sleb(initI32), OP.END]);
    return idx;
  }

  addExport(name, kind, idx) {
    this.exports.push([...strBytes(name), kind, ...uleb(idx)]);
  }

  addData(addr, bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.dataSegs.push([0x00, OP.I32_CONST, ...sleb(addr), OP.END, ...uleb(u8.length), ...u8]);
  }

  addCustom(name, payloadBytes) {
    const u8 = typeof payloadBytes === 'string'
      ? new TextEncoder().encode(payloadBytes)
      : payloadBytes;
    this.customSections.push([...strBytes(name), ...u8]);
  }

  build(memInitPages = 48, memMaxPages = 128) {
    const out = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    out.push(...section(1, vec(this.types)));
    if (this.imports.length > 0) {
      out.push(...section(2, vec(this.imports)));
    }
    const funcTypeVec = this.funcs.map((f) => uleb(f.typeIdx));
    out.push(...section(3, vec(funcTypeVec)));
    // Memory section (id=5): limits with max
    out.push(...section(5, [0x01, 0x01, ...uleb(memInitPages), ...uleb(memMaxPages)]));
    out.push(...section(6, vec(this.globals)));
    out.push(...section(7, vec(this.exports)));
    const codeBodies = this.funcs.map((f) => {
      if (!f.body) throw new Error(`Missing body for func "${f.name}"`);
      return f.body.encode();
    });
    out.push(...section(10, vec(codeBodies)));
    out.push(...section(11, vec(this.dataSegs)));
    for (const c of this.customSections) {
      out.push(...section(0, c));
    }
    return new Uint8Array(out);
  }
}

// Memory layout constants
const ADDR_CRC_TABLE = 0x1000;   // 1024 B (u32[256])
const ADDR_SINE_LUT = 0x1400;    // 1024 B (f32[256])
const ADDR_NOTE_HZ = 0x1800;     // 20 B (f32[5])
const ADDR_SONG_TABLE = 0x1820;  // 12 * 16 B = 192 B
const ADDR_SLOTS = 0x10000;      // 16 slots * 0x8000 (32 KiB) = 512 KiB
const SLOT_STRIDE = 0x8000;
const MAX_SLOTS = 16;
const ADDR_HEAP_START = 0x100000; // 1 MiB

// Per-handle slot field offsets
const S_ACTIVE = 0x0000;
const S_GEN = 0x0004;
const S_SEED = 0x0008;
const S_PREV_BTN = 0x000c;
const S_TEL = 0x0010;            // 20 * u32 = 80 B (+0x0010..+0x005F)
const S_DIRTY = 0x0060;
const S_AUDIO_AVAIL = 0x0064;
const S_AUDIO_PHASE = 0x0068;    // f32 phase in [0..256)
const S_NOTE_HZ = 0x006c;        // f32 active Hz
const S_SONG_LEN = 0x0074;
const S_SONG_BUF = 0x0078;       // u8[8]
const S_PAUSE_PAGE = 0x0084;
const S_ROLL_TIMER = 0x0088;
const S_NONDET_TAG = 0x008c;
const S_MINIMAP_VIS = 0x0090;
const S_BRIGHTNESS = 0x0094;
const S_SWORD_TIMER = 0x0098;
const S_SRAM = 0x0100;           // 4096 B
const S_AUDIO_RING = 0x1200;     // 3200 * f32 = 12800 B

// Telemetry word byte offsets from slot base
const T_OFF = (w) => S_TEL + w * 4;

/**
 * Generates a valid, zero-import (unless M1) 19+4 export WASM32 binary
 * for `--self-check` green validation and M1..M8 negative mutation proofs.
 */
export function generateMockWasm(mutOpts = {}) {
  const {
    injectHostImport = false,
    leakPath = null,
    omitExport = null,
    silentAudio = false,
    acceptBadSramCrc = false,
    nondeterministicFb = false,
    blankFb = false,
    wrongOcarinaPitch = false,
  } = mutOpts;

  const b = new WasmBuilder();

  // M1: optional injected host import
  if (injectHostImport) {
    b.addImportFunc('env', 'host_log', [I32], []);
  }

  // Globals
  const G_HEAP = b.addGlobal(I32, true, ADDR_HEAP_START);
  const G_GEN = b.addGlobal(I32, true, 1);
  const G_NONDET = b.addGlobal(I32, true, 0);

  // Declare internal helpers
  b.declareFunc('resolve_slot', [['h', I64]], [I32]);
  b.declareFunc('crc32_buf', [['ptr', I32], ['len', I32]], [I32]);
  b.declareFunc('init_slot_state', [['base', I32], ['seed', I32], ['hard', I32]], []);
  b.declareFunc('sync_slot_to_sram', [['base', I32]], []);
  b.declareFunc('load_sram_to_slot', [['base', I32]], []);
  b.declareFunc('synth_frame_audio', [['base', I32]], []);
  b.declareFunc('check_song_match', [['base', I32]], [I32]);

  // Declare 3 runtime exports + 19 ocarina_* exports
  b.declareFunc('blood_alloc', [['bytes', I32], ['align', I32]], [I32]);
  b.declareFunc('blood_free', [['ptr', I32], ['bytes', I32]], []);
  b.declareFunc('__blood_last_trap_ptr', [], [I32]);

  b.declareFunc('ocarina_abi_version', [], [I32]);
  b.declareFunc('ocarina_init', [['seed', I32]], [I64]);
  b.declareFunc('ocarina_reset', [['h', I64], ['seed', I32], ['hard', I32]], [I32]);
  b.declareFunc('ocarina_destroy', [['h', I64]], [I32]);
  b.declareFunc('ocarina_step_frame', [['h', I64], ['btns', I32], ['sx', I32], ['sy', I32]], [I32]);
  b.declareFunc('ocarina_framebuffer_width', [], [I32]);
  b.declareFunc('ocarina_framebuffer_height', [], [I32]);
  b.declareFunc('ocarina_framebuffer_len', [], [I32]);
  b.declareFunc('ocarina_render_rgba', [['h', I64], ['ptr', I32], ['len', I32]], [I32]);
  b.declareFunc('ocarina_audio_sample_rate', [], [I32]);
  b.declareFunc('ocarina_audio_samples_per_frame', [], [I32]);
  b.declareFunc('ocarina_drain_audio', [['h', I64], ['ptr', I32], ['max_s', I32]], [I32]);
  b.declareFunc('ocarina_save_max_len', [], [I32]);
  b.declareFunc('ocarina_save_export', [['h', I64], ['ptr', I32], ['len', I32]], [I32]);
  b.declareFunc('ocarina_save_load', [['h', I64], ['ptr', I32], ['len', I32]], [I32]);
  b.declareFunc('ocarina_is_save_dirty', [['h', I64]], [I32]);
  b.declareFunc('ocarina_clear_save_dirty', [['h', I64]], [I32]);
  b.declareFunc('ocarina_read_telemetry', [['h', I64], ['ptr', I32], ['len', I32]], [I32]);
  b.declareFunc('ocarina_root', [['flag', I32]], [I32]);

  // --- Define resolve_slot(h: i64) -> basePtr (0 if invalid) ---
  b.defineFunc('resolve_slot', [['slot', I32], ['gen', I32], ['base', I32]], (f) => {
    f.get('h').emit(OP.I64_EQZ).if_().i32(0).ret().end();
    // slot = (i32(h) & 0xFFFF) - 1
    f.get('h').emit(OP.I32_WRAP_I64).i32(0xffff).emit(OP.I32_AND).i32(1).emit(OP.I32_SUB).set('slot');
    // gen = i32(h >> 32)
    f.get('h').i64(32).emit(OP.I64_SHR_U).emit(OP.I32_WRAP_I64).set('gen');
    f.get('slot').i32(MAX_SLOTS).emit(OP.I32_GE_U).if_().i32(0).ret().end();
    f.i32(ADDR_SLOTS).get('slot').i32(SLOT_STRIDE).emit(OP.I32_MUL).emit(OP.I32_ADD).set('base');
    f.get('base').load32(S_ACTIVE).emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').load32(S_GEN).get('gen').emit(OP.I32_NE).if_().i32(0).ret().end();
    f.get('base');
  });

  // --- Define crc32_buf(ptr, len) -> u32 ---
  b.defineFunc('crc32_buf', [['c', I32], ['i', I32], ['idx', I32]], (f) => {
    f.i32(-1).set('c');
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').get('len').emit(OP.I32_GE_U).brIf(1);
    // idx = (c ^ u8[ptr+i]) & 0xFF
    f.get('c').get('ptr').get('i').emit(OP.I32_ADD).load8u(0).emit(OP.I32_XOR).i32(0xff).emit(OP.I32_AND).set('idx');
    // c = crc_table[idx] ^ (c >>> 8)
    f.i32(ADDR_CRC_TABLE).get('idx').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).load32(0);
    f.get('c').i32(8).emit(OP.I32_SHR_U).emit(OP.I32_XOR).set('c');
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.get('c').i32(-1).emit(OP.I32_XOR);
  });

  // --- Define sync_slot_to_sram(base) ---
  b.defineFunc('sync_slot_to_sram', [['sram', I32], ['crc', I32]], (f) => {
    f.get('base').i32(S_SRAM).emit(OP.I32_ADD).set('sram');
    // Header "OOTB" + version 1
    f.get('sram').i32(0x4f).store8(0);
    f.get('sram').i32(0x4f).store8(1);
    f.get('sram').i32(0x54).store8(2);
    f.get('sram').i32(0x42).store8(3);
    f.get('sram').i32(1).store16(4);
    f.get('sram').get('base').load32(S_BRIGHTNESS).store16(6);
    f.get('sram').i32(0).store8(8);
    // Store active telemetry fields cleanly inside Slot 0 (sram + 16 ..)
    for (let w = 1; w <= 14; w++) {
      f.get('sram').get('base').load32(T_OFF(w)).store32(16 + (w - 1) * 4);
    }
    // Store CRC32 at sram + 4092
    f.get('sram').i32(ABI.SRAM_CRC_OFFSET).call(b.fnIdx('crc32_buf')).set('crc');
    f.get('sram').get('crc').store32(ABI.SRAM_CRC_OFFSET);
  });

  // --- Define load_sram_to_slot(base) ---
  b.defineFunc('load_sram_to_slot', [['sram', I32]], (f) => {
    f.get('base').i32(S_SRAM).emit(OP.I32_ADD).set('sram');
    f.get('base').get('sram').load16u(6).store32(S_BRIGHTNESS);
    for (let w = 1; w <= 14; w++) {
      f.get('base').get('sram').load32(16 + (w - 1) * 4).store32(T_OFF(w));
    }
    // Ensure sane HP floor if slot was uninitialized
    f.get('base').load32(T_OFF(9)).i32(12).emit(OP.I32_LT_U).if_();
    f.get('base').i32(12).store32(T_OFF(8));
    f.get('base').i32(12).store32(T_OFF(9));
    f.end();
  });

  // --- Define init_slot_state(base, seed, hard) ---
  b.defineFunc('init_slot_state', [['i', I32], ['sram', I32]], (f) => {
    f.get('base').get('seed').store32(S_SEED);
    f.get('base').i32(0).store32(S_PREV_BTN);
    // Zero telemetry[0..19]
    for (let w = 0; w < 20; w++) {
      f.get('base').i32(0).store32(T_OFF(w));
    }
    // Defaults: mode=0 (Title), zone=0, era=0, tod=0x6000, hp=12, max_hp=12
    f.get('base').i32(0x6000).store32(T_OFF(3));
    f.get('base').i32(12).store32(T_OFF(8));
    f.get('base').i32(12).store32(T_OFF(9));
    f.get('base').i32(0).store32(S_DIRTY);
    f.get('base').i32(0).store32(S_AUDIO_AVAIL);
    f.get('base').f32(0.0).storef32(S_AUDIO_PHASE);
    f.get('base').f32(0.0).storef32(S_NOTE_HZ);
    f.get('base').i32(0).store32(S_SONG_LEN);
    f.get('base').i32(0).store32(S_PAUSE_PAGE);
    f.get('base').i32(0).store32(S_ROLL_TIMER);
    f.get('base').i32(1).store32(S_MINIMAP_VIS);
    f.get('base').i32(0).store32(S_BRIGHTNESS);
    f.get('base').i32(0).store32(S_SWORD_TIMER);
    // Clear audio ring
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.AUDIO_DRAIN_CAP).emit(OP.I32_GE_U).brIf(1);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).f32(0.0).storef32(0);
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();

    // If hard != 0, zero entire 4096B SRAM and re-seal clean envelope
    f.get('hard').if_();
    f.get('base').i32(S_SRAM).emit(OP.I32_ADD).set('sram');
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.SRAM_BYTES).emit(OP.I32_GE_U).brIf(1);
    f.get('sram').get('i').emit(OP.I32_ADD).i32(0).store32(0);
    f.get('i').i32(4).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.get('base').call(b.fnIdx('sync_slot_to_sram'));
    f.end();
  });

  // --- Define check_song_match(base) -> matched song bit (or -1) ---
  b.defineFunc('check_song_match', [['s', I32], ['entry', I32], ['slen', I32], ['blen', I32], ['k', I32], ['ok', I32]], (f) => {
    f.get('base').load32(S_SONG_LEN).set('blen');
    f.i32(0).set('s');
    f.block().loop();
    f.get('s').i32(12).emit(OP.I32_GE_U).brIf(1);
    f.i32(ADDR_SONG_TABLE).get('s').i32(4).emit(OP.I32_SHL).emit(OP.I32_ADD).set('entry');
    f.get('entry').load8u(0).set('slen');
    f.get('blen').get('slen').emit(OP.I32_GE_U).if_();
    f.i32(1).set('ok');
    f.i32(0).set('k');
    f.block().loop();
    f.get('k').get('slen').emit(OP.I32_GE_U).brIf(1);
    // compare song_buf[blen - slen + k] vs entry[2 + k]
    f.get('base').i32(S_SONG_BUF).emit(OP.I32_ADD)
      .get('blen').get('slen').emit(OP.I32_SUB).get('k').emit(OP.I32_ADD)
      .emit(OP.I32_ADD).load8u(0);
    f.get('entry').i32(2).emit(OP.I32_ADD).get('k').emit(OP.I32_ADD).load8u(0);
    f.emit(OP.I32_NE).if_();
    f.i32(0).set('ok');
    f.br(2);
    f.end();
    f.get('k').i32(1).emit(OP.I32_ADD).set('k');
    f.br(0).end().end();
    f.get('ok').if_();
    f.get('entry').load8u(1).ret();
    f.end();
    f.end();
    f.get('s').i32(1).emit(OP.I32_ADD).set('s');
    f.br(0).end().end();
    f.i32(-1);
  });

  // --- Define synth_frame_audio(base) ---
  b.defineFunc('synth_frame_audio', [
    ['avail', I32], ['i', I32], ['hz', F32], ['amp', F32], ['phase', F32], ['step', F32], ['idx', I32], ['val', F32], ['mode', I32],
  ], (f) => {
    f.get('base').load32(S_AUDIO_AVAIL).set('avail');
    // Ring cap at 3200: if avail + 800 > 3200, drop oldest 800 (shift down to 2400)
    f.get('avail').i32(ABI.AUDIO_SPF).emit(OP.I32_ADD).i32(ABI.AUDIO_DRAIN_CAP).emit(OP.I32_GT_U).if_();
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.AUDIO_DRAIN_CAP - ABI.AUDIO_SPF).emit(OP.I32_GE_U).brIf(1);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').i32(ABI.AUDIO_SPF).emit(OP.I32_ADD).i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).loadf32(0);
    f.storef32(0);
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.i32(ABI.AUDIO_DRAIN_CAP - ABI.AUDIO_SPF).set('avail');
    f.end();

    // Choose frequency & amplitude
    f.get('base').load32(T_OFF(0)).set('mode');
    if (silentAudio) {
      f.f32(0.0).set('amp');
      f.f32(220.0).set('hz');
    } else {
      f.get('base').loadf32(S_NOTE_HZ).set('hz');
      // If Ocarina active & note_hz > 1.0, loud flute tone; else gentle mode-distinct BGM
      f.get('base').load32(T_OFF(16)).if_();
      // Check if note_hz > 1.0 by converting to i32
      f.get('hz').emit(OP.I32_TRUNC_F32_U).if_();
      f.f32(0.45).set('amp');
      f.else_();
      f.f32(220.0).set('hz');
      f.f32(0.04).set('amp');
      f.end();
      f.else_();
      f.f32(0.18).set('amp');
      f.get('mode').i32(0).emit(OP.I32_EQ).if_().f32(261.63).set('hz').else_();
      f.get('mode').i32(3).emit(OP.I32_EQ).if_().f32(196.0).set('hz').f32(0.08).set('amp').else_();
      f.get('base').load32(T_OFF(1)).i32(3).emit(OP.I32_EQ).if_().f32(329.63).set('hz').else_();
      f.f32(293.66).set('hz');
      f.end().end().end();
      f.end();
    }

    // phase step per sample = hz * 256.0 / 48000.0
    f.get('hz').f32(256.0 / ABI.AUDIO_RATE).emit(OP.F32_MUL).set('step');
    f.get('base').loadf32(S_AUDIO_PHASE).set('phase');

    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.AUDIO_SPF).emit(OP.I32_GE_U).brIf(1);
    f.get('phase').emit(OP.I32_TRUNC_F32_U).i32(255).emit(OP.I32_AND).set('idx');
    f.i32(ADDR_SINE_LUT).get('idx').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).loadf32(0).get('amp').emit(OP.F32_MUL).set('val');
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('avail').get('i').emit(OP.I32_ADD).i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD)
      .get('val').storef32(0);
    f.get('phase').get('step').emit(OP.F32_ADD).set('phase');
    // Keep phase wrapped in [0..256)
    f.get('phase').emit(OP.I32_TRUNC_F32_U).i32(256).emit(OP.I32_GE_U).if_();
    f.get('phase').f32(256.0).emit(OP.F32_SUB).set('phase');
    f.end();
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();

    f.get('base').get('phase').storef32(S_AUDIO_PHASE);
    f.get('base').get('avail').i32(ABI.AUDIO_SPF).emit(OP.I32_ADD).store32(S_AUDIO_AVAIL);
  });

  // --- Runtime exports ---
  b.defineFunc('blood_alloc', [['p', I32], ['endp', I32], ['curBytes', I32], ['needPages', I32]], (f) => {
    f.get('align').i32(1).emit(OP.I32_LT_U).if_().i32(1).set('align').end();
    // p = (heap + align - 1) & ~(align - 1)
    f.gget(G_HEAP).get('align').emit(OP.I32_ADD).i32(1).emit(OP.I32_SUB);
    f.get('align').i32(1).emit(OP.I32_SUB).i32(-1).emit(OP.I32_XOR).emit(OP.I32_AND).set('p');
    f.get('p').get('bytes').emit(OP.I32_ADD).set('endp');
    f.emit(OP.MEMORY_SIZE, 0).i32(16).emit(OP.I32_SHL).set('curBytes');
    f.get('endp').get('curBytes').emit(OP.I32_GT_U).if_();
    f.get('endp').get('curBytes').emit(OP.I32_SUB).i32(65535).emit(OP.I32_ADD).i32(16).emit(OP.I32_SHR_U).set('needPages');
    f.get('needPages').emit(OP.MEMORY_GROW, 0).i32(-1).emit(OP.I32_EQ).if_().i32(0).ret().end();
    f.end();
    f.get('endp').gset(G_HEAP);
    f.get('p');
  });

  b.defineFunc('blood_free', [], (f) => {
    // Reclaim tail allocation safely
    f.get('ptr').get('bytes').emit(OP.I32_ADD).gget(G_HEAP).emit(OP.I32_EQ).if_();
    f.get('ptr').gset(G_HEAP);
    f.end();
  });

  b.defineFunc('__blood_last_trap_ptr', [], (f) => { f.i32(0); });

  // --- Constant ABI getters ---
  b.defineFunc('ocarina_abi_version', [], (f) => { f.i32(ABI.VERSION); });
  b.defineFunc('ocarina_framebuffer_width', [], (f) => { f.i32(ABI.FB_WIDTH); });
  b.defineFunc('ocarina_framebuffer_height', [], (f) => { f.i32(ABI.FB_HEIGHT); });
  b.defineFunc('ocarina_framebuffer_len', [], (f) => { f.i32(ABI.FB_BYTES); });
  b.defineFunc('ocarina_audio_sample_rate', [], (f) => { f.i32(ABI.AUDIO_RATE); });
  b.defineFunc('ocarina_audio_samples_per_frame', [], (f) => { f.i32(ABI.AUDIO_SPF); });
  b.defineFunc('ocarina_save_max_len', [], (f) => { f.i32(ABI.SRAM_BYTES); });
  b.defineFunc('ocarina_root', [], (f) => { f.get('flag'); });

  // --- ocarina_init(seed) -> u64 handle ---
  b.defineFunc('ocarina_init', [['s', I32], ['base', I32], ['gen', I32]], (f) => {
    f.i32(0).set('s');
    f.block().loop();
    f.get('s').i32(MAX_SLOTS).emit(OP.I32_GE_U).brIf(1);
    f.i32(ADDR_SLOTS).get('s').i32(SLOT_STRIDE).emit(OP.I32_MUL).emit(OP.I32_ADD).set('base');
    f.get('base').load32(S_ACTIVE).emit(OP.I32_EQZ).if_();
    f.gget(G_GEN).tee('gen').i32(1).emit(OP.I32_ADD).gset(G_GEN);
    f.get('base').i32(1).store32(S_ACTIVE);
    f.get('base').get('gen').store32(S_GEN);
    f.gget(G_NONDET).i32(1).emit(OP.I32_ADD).gset(G_NONDET);
    f.get('base').gget(G_NONDET).store32(S_NONDET_TAG);
    f.get('base').get('seed').i32(1).call(b.fnIdx('init_slot_state'));
    // handle = (i64(gen) << 32) | i64(s + 1)
    f.get('gen').emit(OP.I64_EXTEND_I32_U).i64(32).emit(OP.I64_SHL);
    f.get('s').i32(1).emit(OP.I32_ADD).emit(OP.I64_EXTEND_I32_U).emit(OP.I64_OR).ret();
    f.end();
    f.get('s').i32(1).emit(OP.I32_ADD).set('s');
    f.br(0).end().end();
    f.i64(0);
  });

  // --- ocarina_reset(h, seed, hard) -> 1/0 ---
  b.defineFunc('ocarina_reset', [['base', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').get('seed').get('hard').call(b.fnIdx('init_slot_state'));
    f.i32(1);
  });

  // --- ocarina_destroy(h) -> 1/0 ---
  b.defineFunc('ocarina_destroy', [['base', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').i32(0).store32(S_ACTIVE);
    f.get('base').i32(0).store32(S_GEN);
    f.i32(1);
  });

  // --- ocarina_step_frame(h, btns, sx, sy) -> step_flags ---
  b.defineFunc('ocarina_step_frame', [
    ['base', I32], ['prev', I32], ['rise', I32], ['mode', I32],
    ['cx', I32], ['cy', I32], ['mag2', I32], ['scale', F32],
    ['dx', I32], ['dz', I32], ['haptic', I32], ['flags', I32],
    ['nid', I32], ['sbit', I32], ['k', I32], ['hz', F32], ['t', F32], ['zone', I32],
  ], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();

    // Mask reserved button bits 14..31
    f.get('btns').i32(0x3fff).emit(OP.I32_AND).set('btns');
    f.get('base').load32(S_PREV_BTN).set('prev');
    f.get('btns').get('prev').i32(-1).emit(OP.I32_XOR).emit(OP.I32_AND).set('rise');
    f.get('base').get('btns').store32(S_PREV_BTN);

    // Clamp stick to [-127..127]
    f.get('sx').set('cx');
    f.get('cx').i32(-127).emit(OP.I32_LT_S).if_().i32(-127).set('cx').end();
    f.get('cx').i32(127).emit(OP.I32_GT_S).if_().i32(127).set('cx').end();
    f.get('sy').set('cy');
    f.get('cy').i32(-127).emit(OP.I32_LT_S).if_().i32(-127).set('cy').end();
    f.get('cy').i32(127).emit(OP.I32_GT_S).if_().i32(127).set('cy').end();

    // Radial unit clamp (mag2 > 16129) & 12% deadzone (mag2 < 232)
    f.get('cx').get('cx').emit(OP.I32_MUL).get('cy').get('cy').emit(OP.I32_MUL).emit(OP.I32_ADD).set('mag2');
    f.get('mag2').i32(16129).emit(OP.I32_GT_S).if_();
    f.f32(127.0).get('mag2').emit(OP.F32_CONVERT_I32_S).emit(OP.F32_SQRT).emit(OP.F32_DIV).set('scale');
    f.get('cx').emit(OP.F32_CONVERT_I32_S).get('scale').emit(OP.F32_MUL).emit(OP.I32_TRUNC_F32_S).set('cx');
    f.get('cy').emit(OP.F32_CONVERT_I32_S).get('scale').emit(OP.F32_MUL).emit(OP.I32_TRUNC_F32_S).set('cy');
    f.get('cx').get('cx').emit(OP.I32_MUL).get('cy').get('cy').emit(OP.I32_MUL).emit(OP.I32_ADD).set('mag2');
    f.end();
    f.get('mag2').i32(232).emit(OP.I32_LT_S).if_();
    f.i32(0).set('cx');
    f.i32(0).set('cy');
    f.i32(0).set('mag2');
    f.end();

    f.i32(0).set('haptic');
    f.get('base').f32(0.0).storef32(S_NOTE_HZ);
    f.get('base').load32(T_OFF(0)).set('mode');

    // Clear transient flags (shield_up, sword_swing, a_context_action, haptic_pulse, song_flash_id)
    f.get('base').load32(T_OFF(19)).i32(0x00e7).emit(OP.I32_AND).set('flags');

    // === MODE 0: TITLE ===
    f.get('mode').i32(0).emit(OP.I32_EQ).if_();
    f.get('rise').i32(0x0021).emit(OP.I32_AND).if_(); // START or A
    f.get('base').i32(1).store32(T_OFF(0));
    f.i32(1).set('haptic');
    f.end();
    f.else_();

    // === MODE 1: FILE SELECT ===
    f.get('mode').i32(1).emit(OP.I32_EQ).if_();
    f.get('rise').i32(0x0021).emit(OP.I32_AND).if_(); // START or A
    f.get('base').i32(2).store32(T_OFF(0));
    f.get('base').i32(0).store32(T_OFF(1)); // Kokiri Forest
    f.get('base').i32(0).store32(T_OFF(2)); // Child
    f.get('base').i32(12).store32(T_OFF(8));
    f.get('base').i32(12).store32(T_OFF(9));
    f.get('base').call(b.fnIdx('sync_slot_to_sram'));
    f.get('base').i32(1).store32(S_DIRTY);
    f.i32(1).set('haptic');
    f.end();
    f.else_();

    // === MODE 3: PAUSE SUBSCREEN ===
    f.get('mode').i32(3).emit(OP.I32_EQ).if_();
    f.get('rise').i32(0x0020).emit(OP.I32_AND).if_(); // START resumes
    f.get('base').i32(2).store32(T_OFF(0));
    f.else_();
    f.get('rise').i32(0x0008).emit(OP.I32_AND).if_(); // R next page
    f.get('base').get('base').load32(S_PAUSE_PAGE).i32(1).emit(OP.I32_ADD).i32(3).emit(OP.I32_AND).store32(S_PAUSE_PAGE);
    f.end();
    f.get('rise').i32(0x0010).emit(OP.I32_AND).if_(); // L prev page
    f.get('base').get('base').load32(S_PAUSE_PAGE).i32(3).emit(OP.I32_ADD).i32(3).emit(OP.I32_AND).store32(S_PAUSE_PAGE);
    f.end();
    f.get('rise').i32(0x0002).emit(OP.I32_AND).if_(); // B saves!
    f.get('base').call(b.fnIdx('sync_slot_to_sram'));
    f.get('base').i32(1).store32(S_DIRTY);
    f.i32(1).set('haptic');
    f.end();
    f.end();
    f.else_();

    // === MODE 5: OCARINA PLAYING ===
    f.get('mode').i32(5).emit(OP.I32_EQ).if_();
    f.get('base').i32(1).store32(T_OFF(16));
    f.get('base').i32(0).store32(T_OFF(15));
    // B exits Ocarina cleanly & clears rolling note buffer
    f.get('rise').i32(0x0002).emit(OP.I32_AND).if_();
    f.get('base').i32(2).store32(T_OFF(0));
    f.get('base').i32(0).store32(T_OFF(16));
    f.get('base').i32(0).store32(S_SONG_LEN);
    f.else_();
    // Detect rising note button: A=0, CD=1, CR=2, CL=3, CU=4
    f.i32(-1).set('nid');
    f.get('rise').i32(0x0001).emit(OP.I32_AND).if_().i32(0).set('nid').end();
    f.get('rise').i32(0x0080).emit(OP.I32_AND).if_().i32(1).set('nid').end();
    f.get('rise').i32(0x0200).emit(OP.I32_AND).if_().i32(2).set('nid').end();
    f.get('rise').i32(0x0100).emit(OP.I32_AND).if_().i32(3).set('nid').end();
    f.get('rise').i32(0x0040).emit(OP.I32_AND).if_().i32(4).set('nid').end();

    f.get('nid').i32(0).emit(OP.I32_GE_S).if_();
    // Push into 8-byte rolling song_buf
    f.get('base').load32(S_SONG_LEN).i32(8).emit(OP.I32_GE_U).if_();
    f.i32(0).set('k');
    f.block().loop();
    f.get('k').i32(7).emit(OP.I32_GE_U).brIf(1);
    f.get('base').i32(S_SONG_BUF).emit(OP.I32_ADD).get('k').emit(OP.I32_ADD);
    f.get('base').i32(S_SONG_BUF + 1).emit(OP.I32_ADD).get('k').emit(OP.I32_ADD).load8u(0);
    f.store8(0);
    f.get('k').i32(1).emit(OP.I32_ADD).set('k');
    f.br(0).end().end();
    f.get('base').get('nid').store8(S_SONG_BUF + 7);
    f.else_();
    f.get('base').i32(S_SONG_BUF).emit(OP.I32_ADD).get('base').load32(S_SONG_LEN).emit(OP.I32_ADD)
      .get('nid').store8(0);
    f.get('base').get('base').load32(S_SONG_LEN).i32(1).emit(OP.I32_ADD).store32(S_SONG_LEN);
    f.end();

    // Check 12-song suffix table
    f.get('base').call(b.fnIdx('check_song_match')).set('sbit');
    f.get('sbit').i32(0).emit(OP.I32_GE_S).if_();
    f.get('base').get('base').load32(T_OFF(14)).i32(1).get('sbit').emit(OP.I32_SHL).emit(OP.I32_OR).store32(T_OFF(14));
    f.get('flags').get('sbit').i32(7).emit(OP.I32_AND).i32(1).emit(OP.I32_ADD).i32(7).emit(OP.I32_AND).i32(13).emit(OP.I32_SHL).emit(OP.I32_OR).set('flags');
    f.i32(1).set('haptic');
    f.get('base').i32(1).store32(S_DIRTY);
    f.get('base').i32(0).store32(S_SONG_LEN);
    // Sun's Song (bit 3): immediately toggle Day <-> Night!
    f.get('sbit').i32(3).emit(OP.I32_EQ).if_();
    f.get('base').get('base').load32(T_OFF(3)).i32(0x8000).emit(OP.I32_ADD).i32(0xffff).emit(OP.I32_AND).store32(T_OFF(3));
    f.end();
    f.get('base').call(b.fnIdx('sync_slot_to_sram'));
    f.end();
    f.end();

    // Determine currently held note for audio pitch synthesis
    f.i32(-1).set('nid');
    f.get('btns').i32(0x0001).emit(OP.I32_AND).if_().i32(0).set('nid').end();
    f.get('btns').i32(0x0080).emit(OP.I32_AND).if_().i32(1).set('nid').end();
    f.get('btns').i32(0x0200).emit(OP.I32_AND).if_().i32(2).set('nid').end();
    f.get('btns').i32(0x0100).emit(OP.I32_AND).if_().i32(3).set('nid').end();
    f.get('btns').i32(0x0040).emit(OP.I32_AND).if_().i32(4).set('nid').end();

    f.get('nid').i32(0).emit(OP.I32_GE_S).if_();
    if (wrongOcarinaPitch) {
      f.f32(440.0).set('hz');
    } else {
      f.i32(ADDR_NOTE_HZ).get('nid').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).loadf32(0).set('hz');
      // Z flat (-1 semitone = 2^(-1/12))
      f.get('btns').i32(0x0004).emit(OP.I32_AND).if_();
      f.get('hz').f32(0.9438743).emit(OP.F32_MUL).set('hz');
      f.end();
      // R sharp (+1 semitone = 2^(+1/12))
      f.get('btns').i32(0x0008).emit(OP.I32_AND).if_();
      f.get('hz').f32(1.0594631).emit(OP.F32_MUL).set('hz');
      f.end();
      // Stick Y pitch bend (±2 semitones: 2^(2*t/12) ≈ 1 + 0.1155245*t + 0.006673*t^2)
      f.get('cy').if_();
      f.get('cy').emit(OP.F32_CONVERT_I32_S).f32(127.0).emit(OP.F32_DIV).set('t');
      f.get('hz')
        .f32(1.0)
        .get('t').f32(0.1155245).emit(OP.F32_MUL).emit(OP.F32_ADD)
        .get('t').get('t').emit(OP.F32_MUL).f32(0.006673).emit(OP.F32_MUL).emit(OP.F32_ADD)
        .emit(OP.F32_MUL).set('hz');
      f.end();
    }
    f.get('base').get('hz').storef32(S_NOTE_HZ);
    f.end();
    f.end();
    f.else_();

    // === MODE 2: PLAYING ===
    f.get('base').i32(0).store32(T_OFF(16));
    // START -> Pause
    f.get('rise').i32(0x0020).emit(OP.I32_AND).if_();
    f.get('base').i32(3).store32(T_OFF(0));
    f.else_();
    // D-UP or C-LEFT -> Ocarina Mode
    f.get('rise').i32(0x0500).emit(OP.I32_AND).if_();
    f.get('base').i32(5).store32(T_OFF(0));
    f.get('base').i32(1).store32(T_OFF(16));
    f.get('base').i32(0).store32(T_OFF(15));
    f.get('base').i32(0).store32(S_SONG_LEN);
    f.else_();
    // L toggles minimap
    f.get('rise').i32(0x0010).emit(OP.I32_AND).if_();
    f.get('base').get('base').load32(S_MINIMAP_VIS).i32(1).emit(OP.I32_XOR).store32(S_MINIMAP_VIS);
    f.end();
    // Z-Target FreeSnap (1) while held
    f.get('btns').i32(0x0004).emit(OP.I32_AND).if_();
    f.get('base').i32(1).store32(T_OFF(15));
    f.else_();
    f.get('base').i32(0).store32(T_OFF(15));
    f.end();
    // R -> Shield Up
    f.get('btns').i32(0x0008).emit(OP.I32_AND).if_();
    f.get('flags').i32(0x0008).emit(OP.I32_OR).set('flags');
    f.end();
    // B -> Sword Swing (10-frame swing duration) + Haptic Pulse
    f.get('rise').i32(0x0002).emit(OP.I32_AND).if_();
    f.get('base').i32(10).store32(S_SWORD_TIMER);
    f.i32(1).set('haptic');
    f.end();
    f.get('base').load32(S_SWORD_TIMER).if_();
    f.get('flags').i32(0x0010).emit(OP.I32_OR).set('flags');
    f.get('base').get('base').load32(S_SWORD_TIMER).i32(1).emit(OP.I32_SUB).store32(S_SWORD_TIMER);
    f.end();

    // Roll timer decrement
    f.get('base').load32(S_ROLL_TIMER).if_();
    f.get('base').get('base').load32(S_ROLL_TIMER).i32(1).emit(OP.I32_SUB).store32(S_ROLL_TIMER);
    f.end();

    // Analog movement: walk (< 55%: mag2 < 4880 -> 0.5x) vs run (>= 55% -> 1.0x, plus Roll burst!)
    f.get('mag2').if_();
    f.get('mag2').i32(4880).emit(OP.I32_GE_S).if_();
    // Running: a_context_action = 1 (Roll)
    f.get('flags').i32(0x0100).emit(OP.I32_OR).set('flags');
    f.get('rise').i32(0x0001).emit(OP.I32_AND).if_();
    f.get('base').i32(15).store32(S_ROLL_TIMER);
    f.end();
    f.get('cx').i32(2).emit(OP.I32_SHR_S).set('dx'); // ~31 q8/frame at 127
    f.get('cy').i32(2).emit(OP.I32_SHR_S).set('dz');
    f.get('base').load32(S_ROLL_TIMER).if_();
    f.get('dx').get('dx').i32(1).emit(OP.I32_SHR_S).emit(OP.I32_ADD).set('dx');
    f.get('dz').get('dz').i32(1).emit(OP.I32_SHR_S).emit(OP.I32_ADD).set('dz');
    f.end();
    f.else_();
    // Walking: half speed (~1/4 of stick)
    f.get('cx').i32(3).emit(OP.I32_SHR_S).set('dx');
    f.get('cy').i32(3).emit(OP.I32_SHR_S).set('dz');
    f.end();

    // Update link_x_q8 (+= dx), link_z_q8 (-= dz), link_yaw_u16
    f.get('base').get('base').load32(T_OFF(4)).get('dx').emit(OP.I32_ADD).store32(T_OFF(4));
    f.get('base').get('base').load32(T_OFF(6)).get('dz').emit(OP.I32_SUB).store32(T_OFF(6));
    f.get('base').get('base').load32(T_OFF(7)).get('cx').i32(8).emit(OP.I32_MUL).emit(OP.I32_ADD).i32(0xffff).emit(OP.I32_AND).store32(T_OFF(7));
    f.end();

    // Kokiri (0) <-> Hyrule Field (3) portal transitions
    f.get('base').load32(T_OFF(1)).set('zone');
    f.get('zone').i32(0).emit(OP.I32_EQ).if_();
    f.get('base').load32(T_OFF(6)).i32(-1024).emit(OP.I32_LT_S).if_();
    f.get('base').i32(3).store32(T_OFF(1)); // enter Hyrule Field!
    f.get('base').i32(0).store32(T_OFF(6));
    f.end();
    f.else_();
    f.get('zone').i32(3).emit(OP.I32_EQ).if_();
    f.get('base').load32(T_OFF(6)).i32(1024).emit(OP.I32_GT_S).if_();
    f.get('base').i32(0).store32(T_OFF(1)); // back to Kokiri
    f.get('base').i32(0).store32(T_OFF(6));
    f.end();
    f.end();
    f.end();

    // Flowing Day/Night clock in flowing zones {3, 10, 13, 16, 17, 20}
    f.get('base').load32(T_OFF(1)).set('zone');
    f.get('zone').i32(3).emit(OP.I32_EQ)
      .get('zone').i32(10).emit(OP.I32_EQ).emit(OP.I32_OR)
      .get('zone').i32(13).emit(OP.I32_EQ).emit(OP.I32_OR)
      .get('zone').i32(16).emit(OP.I32_EQ).emit(OP.I32_OR)
      .get('zone').i32(17).emit(OP.I32_EQ).emit(OP.I32_OR)
      .get('zone').i32(20).emit(OP.I32_EQ).emit(OP.I32_OR)
      .if_();
    f.get('base').get('base').load32(T_OFF(3)).i32(5).emit(OP.I32_ADD).i32(0xffff).emit(OP.I32_AND).store32(T_OFF(3));
    f.end();

    f.end().end();
    f.end().end().end().end(); // end mode branches

    // Sync save_dirty (b0) and haptic_pulse (b12) into telemetry[19]
    f.get('base').load32(S_DIRTY).if_();
    f.get('flags').i32(1).emit(OP.I32_OR).set('flags');
    f.else_();
    f.get('flags').i32(-2).emit(OP.I32_AND).set('flags');
    f.end();
    f.get('haptic').if_();
    f.get('flags').i32(0x1000).emit(OP.I32_OR).set('flags');
    f.end();
    f.get('base').get('flags').store32(T_OFF(19));

    // Increment frame_lo
    f.get('base').get('base').load32(T_OFF(18)).i32(1).emit(OP.I32_ADD).store32(T_OFF(18));

    // Generate 800 audio samples
    f.get('base').call(b.fnIdx('synth_frame_audio'));

    // Build 6-bit return flags: b0=ok(1), b1=dirty, b2=audio_ready(1), b3=oca, b4=ztarget, b5=haptic
    f.i32(0x05); // b0=1 | b2=1
    f.get('base').load32(S_DIRTY).i32(1).emit(OP.I32_SHL).emit(OP.I32_OR);
    f.get('base').load32(T_OFF(16)).i32(3).emit(OP.I32_SHL).emit(OP.I32_OR);
    f.get('base').load32(T_OFF(15)).i32(0).emit(OP.I32_GT_U).i32(4).emit(OP.I32_SHL).emit(OP.I32_OR);
    f.get('haptic').i32(5).emit(OP.I32_SHL).emit(OP.I32_OR);
  });

  // --- ocarina_render_rgba(h, ptr, len) -> 307200 / 0 ---
  b.defineFunc('ocarina_render_rgba', [
    ['base', I32], ['y', I32], ['x', I32], ['p', I32],
    ['r', I32], ['g', I32], ['bl', I32],
    ['mode', I32], ['tod', I32], ['day', I32], ['yaw', I32], ['frame', I32],
    ['zt', I32], ['oca', I32], ['pp', I32], ['zone', I32], ['mm', I32], ['sunX', I32], ['lx', I32], ['lz', I32],
  ], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('len').i32(ABI.FB_BYTES).emit(OP.I32_LT_U).if_().i32(0).ret().end();

    if (blankFb) {
      f.i32(0).set('x');
      f.block().loop();
      f.get('x').i32(ABI.FB_BYTES).emit(OP.I32_GE_U).brIf(1);
      f.get('ptr').get('x').emit(OP.I32_ADD).i32(0xff000000 | 0).store32(0);
      f.get('x').i32(4).emit(OP.I32_ADD).set('x');
      f.br(0).end().end();
      f.i32(ABI.FB_BYTES).ret();
    }

    f.get('base').load32(T_OFF(0)).set('mode');
    f.get('base').load32(T_OFF(1)).set('zone');
    f.get('base').load32(T_OFF(3)).set('tod');
    f.get('base').load32(T_OFF(4)).i32(4).emit(OP.I32_SHR_S).set('lx');
    f.get('base').load32(T_OFF(6)).i32(4).emit(OP.I32_SHR_S).set('lz');
    f.get('base').load32(T_OFF(7)).i32(7).emit(OP.I32_SHR_U).set('yaw');
    f.get('base').load32(T_OFF(15)).set('zt');
    f.get('base').load32(T_OFF(16)).set('oca');
    f.get('base').load32(T_OFF(18)).set('frame');
    f.get('base').load32(S_PAUSE_PAGE).set('pp');
    f.get('base').load32(S_MINIMAP_VIS).set('mm');

    // Compute daylight intensity [0..255]: peak at tod=0x8000, dark at tod=0x0000
    // day = 255 - abs(tod - 32768) / 128
    f.get('tod').i32(32768).emit(OP.I32_SUB).set('day');
    f.get('day').i32(0).emit(OP.I32_LT_S).if_().i32(0).get('day').emit(OP.I32_SUB).set('day').end();
    f.i32(255).get('day').i32(7).emit(OP.I32_SHR_U).emit(OP.I32_SUB).set('day');
    f.get('day').i32(24).emit(OP.I32_LT_S).if_().i32(24).set('day').end();

    // Sun/landmark X position driven by yaw + frame (Title flyover moves!)
    f.get('mode').i32(0).emit(OP.I32_EQ).if_();
    f.get('frame').i32(3).emit(OP.I32_MUL).i32(320).emit(OP.I32_REM_U).set('sunX');
    f.else_();
    f.get('yaw').i32(160).emit(OP.I32_ADD).i32(320).emit(OP.I32_REM_U).set('sunX');
    f.end();

    f.get('ptr').set('p');
    f.i32(0).set('y');
    f.block().loop();
    f.get('y').i32(ABI.FB_HEIGHT).emit(OP.I32_GE_U).brIf(1);
    f.i32(0).set('x');
    f.block().loop();
    f.get('x').i32(ABI.FB_WIDTH).emit(OP.I32_GE_U).brIf(1);

    // Pause Subscreen (mode == 3): 4 visually distinct pages!
    f.get('mode').i32(3).emit(OP.I32_EQ).if_();
    f.i32(28).get('pp').i32(45).emit(OP.I32_MUL).emit(OP.I32_ADD).get('x').i32(3).emit(OP.I32_SHR_U).emit(OP.I32_ADD).i32(255).emit(OP.I32_AND).set('r');
    f.i32(34).i32(3).get('pp').emit(OP.I32_SUB).i32(40).emit(OP.I32_MUL).emit(OP.I32_ADD).get('y').i32(2).emit(OP.I32_SHR_U).emit(OP.I32_ADD).i32(255).emit(OP.I32_AND).set('g');
    f.i32(95).get('pp').i32(35).emit(OP.I32_MUL).emit(OP.I32_ADD).i32(255).emit(OP.I32_AND).set('bl');
    f.else_();

    // Base Sky (y < 120) vs Patterned Ground (y >= 120)
    f.get('y').i32(120).emit(OP.I32_LT_U).if_();
    // Sky gradient driven by daylight intensity + subtle x shimmer
    f.get('day').i32(2).emit(OP.I32_SHR_U).get('y').i32(2).emit(OP.I32_SHR_U).emit(OP.I32_ADD).set('r');
    f.get('day').i32(1).emit(OP.I32_SHR_U).get('y').i32(2).emit(OP.I32_SHR_U).emit(OP.I32_ADD).set('g');
    f.get('day').i32(28).emit(OP.I32_ADD).set('bl');
    f.get('bl').i32(255).emit(OP.I32_GT_S).if_().i32(255).set('bl').end();
    // Sun/moon disc around (sunX, 34)
    f.get('x').get('sunX').emit(OP.I32_SUB).i32(12).emit(OP.I32_ADD).i32(24).emit(OP.I32_LT_U)
      .get('y').i32(22).emit(OP.I32_SUB).i32(24).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.i32(250).set('r');
    f.i32(235).set('g');
    f.i32(140).set('bl');
    f.end();
    f.else_();
    // Perspective ground bands scrolling with yaw, lx, lz
    f.get('zone').i32(3).emit(OP.I32_EQ).if_();
    f.i32(68).set('r'); f.i32(142).set('g'); f.i32(52).set('bl');
    f.else_();
    f.i32(42).set('r'); f.i32(128).set('g'); f.i32(62).set('bl');
    f.end();
    f.get('x').get('yaw').emit(OP.I32_ADD).get('lx').emit(OP.I32_ADD).i32(4).emit(OP.I32_SHR_S)
      .get('y').get('lz').emit(OP.I32_ADD).i32(3).emit(OP.I32_SHR_S).emit(OP.I32_XOR).i32(1).emit(OP.I32_AND).if_();
    f.get('r').i32(22).emit(OP.I32_ADD).set('r');
    f.get('g').i32(26).emit(OP.I32_ADD).set('g');
    f.end();
    f.end();

    // Central 3D Link/landmark silhouette shifted by yaw
    f.get('x').i32(140).get('yaw').i32(31).emit(OP.I32_AND).emit(OP.I32_ADD).emit(OP.I32_SUB).i32(36).emit(OP.I32_LT_U)
      .get('y').i32(95).emit(OP.I32_SUB).i32(65).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.i32(36).set('r'); f.i32(184).set('g'); f.i32(72).set('bl');
    f.end();

    // HUD Overlays in Playing/Ocarina
    f.get('mode').i32(2).emit(OP.I32_GE_U).if_();
    // Top-Left Red Hearts (x=10..80, y=10..24)
    f.get('x').i32(10).emit(OP.I32_GE_U).get('x').i32(76).emit(OP.I32_LT_U).emit(OP.I32_AND)
      .get('y').i32(10).emit(OP.I32_GE_U).get('y').i32(24).emit(OP.I32_LT_U).emit(OP.I32_AND).emit(OP.I32_AND).if_();
    f.i32(228).set('r'); f.i32(34).set('g'); f.i32(42).set('bl');
    f.end();
    // Top-Right Blue A / Green B / Yellow C buttons
    f.get('y').i32(10).emit(OP.I32_GE_U).get('y').i32(30).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.get('x').i32(222).emit(OP.I32_GE_U).get('x').i32(242).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.i32(36).set('r'); f.i32(192).set('g'); f.i32(64).set('bl'); // Green B
    f.end();
    f.get('x').i32(252).emit(OP.I32_GE_U).get('x').i32(272).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.i32(42).set('r'); f.i32(108).set('g'); f.i32(236).set('bl'); // Blue A
    f.end();
    f.get('x').i32(282).emit(OP.I32_GE_U).get('x').i32(308).emit(OP.I32_LT_U).emit(OP.I32_AND).if_();
    f.i32(242).set('r'); f.i32(204).set('g'); f.i32(34).set('bl'); // Yellow C
    f.end();
    f.end();
    // Bottom-Left Rupee counter
    f.get('x').i32(12).emit(OP.I32_GE_U).get('x').i32(38).emit(OP.I32_LT_U).emit(OP.I32_AND)
      .get('y').i32(208).emit(OP.I32_GE_U).get('y').i32(226).emit(OP.I32_LT_U).emit(OP.I32_AND).emit(OP.I32_AND).if_();
    f.i32(40).set('r'); f.i32(220).set('g'); f.i32(110).set('bl');
    f.end();
    // Bottom-Right Minimap (toggled by L!)
    f.get('mm').if_();
    f.get('x').i32(266).emit(OP.I32_GE_U).get('x').i32(308).emit(OP.I32_LT_U).emit(OP.I32_AND)
      .get('y').i32(194).emit(OP.I32_GE_U).get('y').i32(230).emit(OP.I32_LT_U).emit(OP.I32_AND).emit(OP.I32_AND).if_();
    f.i32(24).set('r'); f.i32(176).set('g'); f.i32(202).set('bl');
    f.end();
    f.end();
    f.end();

    // Ocarina Staff (y=164..226) when ocarina_active == 1
    f.get('oca').if_();
    f.get('x').i32(24).emit(OP.I32_GE_U).get('x').i32(296).emit(OP.I32_LT_U).emit(OP.I32_AND)
      .get('y').i32(164).emit(OP.I32_GE_U).get('y').i32(226).emit(OP.I32_LT_U).emit(OP.I32_AND).emit(OP.I32_AND).if_();
    f.get('y').i32(10).emit(OP.I32_REM_U).i32(4).emit(OP.I32_EQ).if_();
    f.i32(244).set('r'); f.i32(244).set('g'); f.i32(244).set('bl'); // white staff lines
    f.else_();
    f.i32(22).set('r'); f.i32(26).set('g'); f.i32(48).set('bl');
    f.end();
    f.end();
    f.end();

    // Z-Target Black Letterbox bars (y < 18 or y >= 222)
    f.get('zt').if_();
    f.get('y').i32(18).emit(OP.I32_LT_U).get('y').i32(222).emit(OP.I32_GE_U).emit(OP.I32_OR).if_();
    f.i32(0).set('r'); f.i32(0).set('g'); f.i32(0).set('bl');
    f.end();
    f.end();

    f.end(); // end mode!=3

    // Pack RGBA8888 (little-endian: R | G<<8 | B<<16 | 0xFF<<24)
    f.get('p')
      .get('r').i32(255).emit(OP.I32_AND)
      .get('g').i32(255).emit(OP.I32_AND).i32(8).emit(OP.I32_SHL).emit(OP.I32_OR)
      .get('bl').i32(255).emit(OP.I32_AND).i32(16).emit(OP.I32_SHL).emit(OP.I32_OR)
      .i32(0xff000000 | 0).emit(OP.I32_OR)
      .store32(0);

    f.get('p').i32(4).emit(OP.I32_ADD).set('p');
    f.get('x').i32(1).emit(OP.I32_ADD).set('x');
    f.br(0).end().end();
    f.get('y').i32(1).emit(OP.I32_ADD).set('y');
    f.br(0).end().end();

    // M6: nondeterministic pixel injection using per-init tag
    if (nondeterministicFb) {
      const centerOff = (120 * ABI.FB_WIDTH + 160) * 4;
      f.get('ptr').i32(centerOff).emit(OP.I32_ADD);
      f.get('ptr').i32(centerOff).emit(OP.I32_ADD).load32(0);
      f.get('base').load32(S_NONDET_TAG).i32(0xff).emit(OP.I32_AND).emit(OP.I32_XOR);
      f.i32(0xff000000 | 0).emit(OP.I32_OR).store32(0);
    }

    f.i32(ABI.FB_BYTES);
  });

  // --- ocarina_drain_audio(h, ptr, max_s) -> count ---
  b.defineFunc('ocarina_drain_audio', [['base', I32], ['avail', I32], ['n', I32], ['rem', I32], ['i', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').load32(S_AUDIO_AVAIL).set('avail');
    f.get('max_s').get('avail').emit(OP.I32_LT_U).if_().get('max_s').set('n').else_().get('avail').set('n').end();
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').get('n').emit(OP.I32_GE_U).brIf(1);
    f.get('ptr').get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).loadf32(0);
    f.storef32(0);
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();

    // Shift remaining samples down
    f.get('avail').get('n').emit(OP.I32_SUB).set('rem');
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').get('rem').emit(OP.I32_GE_U).brIf(1);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD);
    f.get('base').i32(S_AUDIO_RING).emit(OP.I32_ADD).get('i').get('n').emit(OP.I32_ADD).i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).loadf32(0);
    f.storef32(0);
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();

    f.get('base').get('rem').store32(S_AUDIO_AVAIL);
    f.get('n');
  });

  // --- ocarina_save_export(h, ptr, len) -> 4096 / 0 ---
  b.defineFunc('ocarina_save_export', [['base', I32], ['i', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('len').i32(ABI.SRAM_BYTES).emit(OP.I32_LT_U).if_().i32(0).ret().end();
    f.get('base').call(b.fnIdx('sync_slot_to_sram'));
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.SRAM_BYTES).emit(OP.I32_GE_U).brIf(1);
    f.get('ptr').get('i').emit(OP.I32_ADD);
    f.get('base').i32(S_SRAM).emit(OP.I32_ADD).get('i').emit(OP.I32_ADD).load32(0);
    f.store32(0);
    f.get('i').i32(4).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.i32(ABI.SRAM_BYTES);
  });

  // --- ocarina_save_load(h, ptr, len) -> 1 / 0 (atomic!) ---
  b.defineFunc('ocarina_save_load', [['base', I32], ['crc', I32], ['stored', I32], ['i', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('len').i32(ABI.SRAM_BYTES).emit(OP.I32_NE).if_().i32(0).ret().end();
    // Validate magic "OOTB"
    f.get('ptr').load8u(0).i32(0x4f).emit(OP.I32_NE)
      .get('ptr').load8u(1).i32(0x4f).emit(OP.I32_NE).emit(OP.I32_OR)
      .get('ptr').load8u(2).i32(0x54).emit(OP.I32_NE).emit(OP.I32_OR)
      .get('ptr').load8u(3).i32(0x42).emit(OP.I32_NE).emit(OP.I32_OR)
      .if_().i32(0).ret().end();
    // Validate version == 1
    f.get('ptr').load16u(4).i32(1).emit(OP.I32_NE).if_().i32(0).ret().end();
    // Validate IEEE CRC32 (skipped ONLY under M5!)
    if (!acceptBadSramCrc) {
      f.get('ptr').i32(ABI.SRAM_CRC_OFFSET).call(b.fnIdx('crc32_buf')).set('crc');
      f.get('ptr').load32(ABI.SRAM_CRC_OFFSET).set('stored');
      f.get('crc').get('stored').emit(OP.I32_NE).if_().i32(0).ret().end();
    }
    // Atomic copy into slot SRAM & apply to active slot
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.SRAM_BYTES).emit(OP.I32_GE_U).brIf(1);
    f.get('base').i32(S_SRAM).emit(OP.I32_ADD).get('i').emit(OP.I32_ADD);
    f.get('ptr').get('i').emit(OP.I32_ADD).load32(0);
    f.store32(0);
    f.get('i').i32(4).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.get('base').call(b.fnIdx('load_sram_to_slot'));
    f.get('base').i32(0).store32(S_DIRTY);
    f.i32(1);
  });

  // --- Dirty flag & Telemetry ---
  b.defineFunc('ocarina_is_save_dirty', [['base', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').load32(S_DIRTY);
  });

  b.defineFunc('ocarina_clear_save_dirty', [['base', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('base').i32(0).store32(S_DIRTY);
    f.get('base').get('base').load32(T_OFF(19)).i32(-2).emit(OP.I32_AND).store32(T_OFF(19));
    f.i32(1);
  });

  b.defineFunc('ocarina_read_telemetry', [['base', I32], ['i', I32]], (f) => {
    f.get('h').call(b.fnIdx('resolve_slot')).tee('base').emit(OP.I32_EQZ).if_().i32(0).ret().end();
    f.get('len').i32(ABI.TELEMETRY_WORDS).emit(OP.I32_LT_U).if_().i32(0).ret().end();
    f.i32(0).set('i');
    f.block().loop();
    f.get('i').i32(ABI.TELEMETRY_WORDS).emit(OP.I32_GE_U).brIf(1);
    f.get('ptr').get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD);
    f.get('base').i32(S_TEL).emit(OP.I32_ADD).get('i').i32(2).emit(OP.I32_SHL).emit(OP.I32_ADD).load32(0);
    f.store32(0);
    f.get('i').i32(1).emit(OP.I32_ADD).set('i');
    f.br(0).end().end();
    f.i32(ABI.TELEMETRY_WORDS);
  });

  // --- Exports (4 runtime + 19 ocarina_*; M3 omits omitExport if set) ---
  b.addExport('memory', 0x02, 0);
  const fnExports = [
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
  ];
  for (const name of fnExports) {
    if (name === omitExport) continue;
    b.addExport(name, 0x00, b.fnIdx(name));
  }

  // --- Data Segments ---
  // Seg 0: 256-entry IEEE CRC32 table (1024 B)
  const crcTable = getCrc32Table();
  const crcBytes = new Uint8Array(1024);
  const crcView = new DataView(crcBytes.buffer);
  for (let i = 0; i < 256; i++) crcView.setUint32(i * 4, crcTable[i], true);
  b.addData(ADDR_CRC_TABLE, crcBytes);

  // Seg 1: 256-entry f32 Sine LUT (1024 B)
  const sineBytes = new Uint8Array(1024);
  const sineView = new DataView(sineBytes.buffer);
  for (let i = 0; i < 256; i++) {
    sineView.setFloat32(i * 4, Math.sin((2 * Math.PI * i) / 256), true);
  }
  b.addData(ADDR_SINE_LUT, sineBytes);

  // Seg 2: Ocarina 5-note Hz + 12-song table
  const ocaData = new Uint8Array(0x100);
  const ocaView = new DataView(ocaData.buffer);
  for (let i = 0; i < OCARINA_NOTE_LIST.length; i++) {
    ocaView.setFloat32(i * 4, OCARINA_NOTE_LIST[i].hz, true);
  }
  for (let s = 0; s < OCARINA_SONG_LIST.length; s++) {
    const song = OCARINA_SONG_LIST[s];
    const baseOff = 0x20 + s * 16;
    ocaData[baseOff] = song.notes.length;
    ocaData[baseOff + 1] = song.bit;
    for (let k = 0; k < song.notes.length; k++) {
      ocaData[baseOff + 2 + k] = song.notes[k];
    }
  }
  b.addData(ADDR_NOTE_HZ, ocaData);

  // Custom section: mandatory mock tag so --strict-real always rejects it
  b.addCustom(MOCK_CUSTOM_SECTION_NAME, 'ocarina-self-check-mock-v1');
  if (leakPath) {
    b.addCustom('producers', String(leakPath));
  }

  return b.build(48, 128);
}

// CLI mode: `node tests/wasm/self_check_wasm_gen.mjs --out /tmp/.../ocarina.wasm`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  let outPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) {
      outPath = args[++i];
    }
  }
  if (!outPath) {
    console.error('Usage: node self_check_wasm_gen.mjs --out <temp_wasm_path>');
    process.exit(2);
  }
  const resolved = path.resolve(outPath);
  const projectWebDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');
  if (resolved.startsWith(projectWebDir + path.sep) || resolved === projectWebDir) {
    console.error(`[FAIL-LOUD] Refusing to emit mock WASM inside project web/ directory: ${resolved}`);
    process.exit(2);
  }
  const wasm = generateMockWasm();
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, wasm);
  console.log(`Emitted mock WASM32 (${wasm.byteLength} bytes) -> ${resolved}`);
}
