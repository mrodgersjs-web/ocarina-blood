#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.blood/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p web

OUT_WASM="web/ocarina.wasm"
TMP_WASM="web/ocarina.wasm.tmp.$$"
cleanup() {
    rm -f "$TMP_WASM"
}
trap cleanup EXIT

# Build freestanding zero-import WASM32 cdylib (--opt 3 enables +simd128 + LTO-O3 + --strip-all)
blood build ocarina_wasm \
    --emit cdylib \
    --target wasm32-unknown-unknown \
    --opt 3 \
    -o "$TMP_WASM"

# Structural WebAssembly + SIMD128 validation
wasm-validate "$TMP_WASM"

# Verify genuine hardware WASM32 SIMD128 instruction lowering (fail closed if 0)
SIMD_OPS="$(wasm-objdump -d "$TMP_WASM" | grep -cE '\b(v128\.|f32x4\.|i32x4\.)' || true)"
if [ "$SIMD_OPS" -lt 10 ]; then
    echo "ERROR: Expected genuine WASM32 SIMD128 instructions in $TMP_WASM, found $SIMD_OPS" >&2
    exit 1
fi

# Verify max WASM stack frame decrement stays strictly < 4096 B
MAX_STACK_FRAME="$(wasm-objdump -d "$TMP_WASM" | awk '/global\.get 0/{getline; if ($0 ~ /i32\.const/) { v=$NF+0; getline; if ($0 ~ /i32\.sub/ && v > max) max=v }} END{print max+0}')"
if [ "$MAX_STACK_FRAME" -ge 4096 ]; then
    echo "ERROR: Max WASM stack frame ${MAX_STACK_FRAME} B exceeds 4096 B budget!" >&2
    exit 1
fi

# Node v22 ABI, 0-import, 24-export, path-hygiene, 3D pixel variance, 48kHz audio, 4096B SRAM, O2 multi-zone & ms/frame gate
node --input-type=module - "$TMP_WASM" "$SIMD_OPS" "$MAX_STACK_FRAME" <<'EOF'
import fs from 'node:fs';

const wasmPath = process.argv[2];
const simdOps = Number(process.argv[3] || 0);
const maxStackFrame = Number(process.argv[4] || 0);
const bytes = fs.readFileSync(wasmPath);

if (!WebAssembly.validate(bytes)) {
    throw new Error(`${wasmPath} failed WebAssembly.validate`);
}
if (bytes.includes(Buffer.from('/home/antigravity'))) {
    throw new Error(`${wasmPath} contains leaked absolute host path /home/antigravity`);
}

const mod = await WebAssembly.compile(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) {
    throw new Error(`Expected 0 host imports, got ${imports.length}: ${JSON.stringify(imports)}`);
}

const requiredExports = [
    'memory',
    '__wasm_call_ctors',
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

const exportedNames = new Set(WebAssembly.Module.exports(mod).map((ex) => ex.name));
const missing = requiredExports.filter((name) => !exportedNames.has(name));
if (missing.length > 0) {
    throw new Error(`Missing required WASM exports: ${missing.join(', ')}`);
}
if (exportedNames.size !== 24) {
    throw new Error(`Expected exact 24 WASM exports (19 ocarina_* + 5 runtime), got ${exportedNames.size}: ${[...exportedNames].join(', ')}`);
}

const inst = await WebAssembly.instantiate(mod, {});
const e = inst.exports;
if (typeof e.__wasm_call_ctors === 'function') {
    e.__wasm_call_ctors();
}

const assertEq = (label, got, want) => {
    if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`);
};

// Independent IEEE 802.3 CRC32 for forged-CRC schema rejection checks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
}
const crc32 = (u8, len) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < len; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
};

// 1. Constant exports & keep-alive root check
assertEq('ocarina_abi_version', e.ocarina_abi_version() >>> 0, 1);
assertEq('ocarina_framebuffer_width', e.ocarina_framebuffer_width() >>> 0, 320);
assertEq('ocarina_framebuffer_height', e.ocarina_framebuffer_height() >>> 0, 240);
assertEq('ocarina_framebuffer_len', e.ocarina_framebuffer_len() >>> 0, 307200);
assertEq('ocarina_audio_sample_rate', e.ocarina_audio_sample_rate() >>> 0, 48000);
assertEq('ocarina_audio_samples_per_frame', e.ocarina_audio_samples_per_frame() >>> 0, 800);
assertEq('ocarina_save_max_len', e.ocarina_save_max_len() >>> 0, 4096);
assertEq('ocarina_root(0)', e.ocarina_root(0) >>> 0, 0x4F4F5436);
assertEq('ocarina_root(magic)', e.ocarina_root(0x4F4F5436) >>> 0, 0x4F4F5436);

// 2. Allocate host scratch buffers once
const h = e.ocarina_init(1);
if (h === 0n) throw new Error('ocarina_init(1) returned null handle 0n');

const fbPtr = e.blood_alloc(307200, 16) >>> 0;
const pcmPtr = e.blood_alloc(800 * 4, 16) >>> 0;
const sramPtr = e.blood_alloc(4096, 16) >>> 0;
const telPtr = e.blood_alloc(20 * 4, 16) >>> 0;
if (!fbPtr || !pcmPtr || !sramPtr || !telPtr) {
    throw new Error('blood_alloc failed during smoke gate');
}

// 3. Step + 3D render pixel variance & motion delta check
const stepFlags = e.ocarina_step_frame(h, 0, 0, 0) >>> 0;
if ((stepFlags & 0x01) === 0) throw new Error(`step_frame failed: flags=0x${stepFlags.toString(16)}`);
assertEq('ocarina_render_rgba', e.ocarina_render_rgba(h, fbPtr, 307200) >>> 0, 307200);

const fb1 = new Uint8Array(e.memory.buffer, fbPtr, 307200).slice();
const uniqueColors = new Set();
let nonBlack = 0;
for (let i = 0; i < 307200; i += 4) {
    if (fb1[i + 3] !== 0xFF) throw new Error(`Pixel alpha != 0xFF at byte ${i}`);
    const rgb = (fb1[i] << 16) | (fb1[i + 1] << 8) | fb1[i + 2];
    if (rgb !== 0) nonBlack++;
    if (uniqueColors.size < 64) uniqueColors.add(rgb);
}
if (nonBlack < 10000 || uniqueColors.size < 8) {
    throw new Error(`Low 3D visual variance: nonBlack=${nonBlack}, uniqueColors=${uniqueColors.size}`);
}

// Advance 10 frames and verify animated 3D Title flyover updates pixels
for (let f = 0; f < 10; f++) {
    e.ocarina_step_frame(h, 0, 0, 0);
}
assertEq('ocarina_render_rgba(frame11)', e.ocarina_render_rgba(h, fbPtr, 307200) >>> 0, 307200);
const fb2 = new Uint8Array(e.memory.buffer, fbPtr, 307200);
let changedPx = 0;
for (let i = 0; i < 307200; i += 4) {
    if (fb1[i] !== fb2[i] || fb1[i + 1] !== fb2[i + 1] || fb1[i + 2] !== fb2[i + 2]) changedPx++;
}
if (changedPx < 200) {
    throw new Error(`Expected animated 3D scene motion delta >= 200 px, got ${changedPx}`);
}

// 4. 48 kHz audio RMS > 0 & finite [-1.0, 1.0] check
const drained = e.ocarina_drain_audio(h, pcmPtr, 800) >>> 0;
if (drained === 0 || drained > 800) throw new Error(`Unexpected drained audio count: ${drained}`);
const pcmView = new Float32Array(e.memory.buffer, pcmPtr, drained);
let sumSq = 0;
for (let i = 0; i < drained; i++) {
    const v = pcmView[i];
    if (!Number.isFinite(v) || v < -1.0 || v > 1.0) {
        throw new Error(`Invalid PCM sample[${i}] = ${v}`);
    }
    sumSq += v * v;
}
const rms = Math.sqrt(sumSq / drained);
if (!(rms > 1e-4)) throw new Error(`Audio RMS too low / silent: ${rms}`);

// 5. 4096B "OOTB" v1 SRAM export, load, magic & atomic bad-CRC / forged-CRC rejection
assertEq('ocarina_save_export', e.ocarina_save_export(h, sramPtr, 4096) >>> 0, 4096);
const sramView = new Uint8Array(e.memory.buffer, sramPtr, 4096);
const magic = String.fromCharCode(sramView[0], sramView[1], sramView[2], sramView[3]);
assertEq('SRAM magic', magic, 'OOTB');
assertEq('ocarina_save_load(valid)', e.ocarina_save_load(h, sramPtr, 4096) >>> 0, 1);

const savedCopy = sramView.slice();
sramView[100] ^= 0x01;
assertEq('ocarina_save_load(corrupt)', e.ocarina_save_load(h, sramPtr, 4096) >>> 0, 0);
assertEq('ocarina_save_load(short)', e.ocarina_save_load(h, sramPtr, 1024) >>> 0, 0);

// Forged-CRC tail non-zero rejection
sramView.set(savedCopy);
sramView[4084] = 0xFF;
new DataView(e.memory.buffer, sramPtr, 4096).setUint32(4092, crc32(sramView, 4092), true);
assertEq('ocarina_save_load(forged tail)', e.ocarina_save_load(h, sramPtr, 4096) >>> 0, 0);

// Short buffer guards (must return 0 without trapping or losing handle)
assertEq('render_rgba(short)', e.ocarina_render_rgba(h, fbPtr, 128) >>> 0, 0);
assertEq('save_export(short)', e.ocarina_save_export(h, sramPtr, 128) >>> 0, 0);
assertEq('read_telemetry(short)', e.ocarina_read_telemetry(h, telPtr, 4) >>> 0, 0);

// 6. 20-word telemetry & save-dirty flags
assertEq('ocarina_read_telemetry', e.ocarina_read_telemetry(h, telPtr, 20) >>> 0, 20);
const tel = new Uint32Array(e.memory.buffer, telPtr, 20);
assertEq('telemetry[0] mode=Title(0)', tel[0], 0);
assertEq('telemetry[18] frame_lo=11', tel[18], 11);
assertEq('ocarina_clear_save_dirty', e.ocarina_clear_save_dirty(h) >>> 0, 1);
assertEq('ocarina_is_save_dirty(after clear)', e.ocarina_is_save_dirty(h) >>> 0, 0);

// 7. Hard-reset bit-exact equivalence smoke check (frame 0 render & telemetry vs fresh init)
const hFresh = e.ocarina_init(777);
assertEq('ocarina_render_rgba(fresh)', e.ocarina_render_rgba(hFresh, fbPtr, 307200) >>> 0, 307200);
const freshFb0 = new Uint8Array(e.memory.buffer, fbPtr, 307200).slice();
assertEq('ocarina_reset(hard)', e.ocarina_reset(h, 777, 1) >>> 0, 1);
assertEq('ocarina_render_rgba(hardReset)', e.ocarina_render_rgba(h, fbPtr, 307200) >>> 0, 307200);
const resetFb0 = new Uint8Array(e.memory.buffer, fbPtr, 307200);
for (let i = 0; i < 307200; i++) {
    if (resetFb0[i] !== freshFb0[i]) {
        throw new Error(`Hard-reset frame 0 byte mismatch at ${i}: got ${resetFb0[i]}, want ${freshFb0[i]}`);
    }
}
assertEq('ocarina_destroy(fresh)', e.ocarina_destroy(hFresh) >>> 0, 1);

// 7b. O2 Live WASM Gameplay, Multi-Zone, Flowing/Static Clock & Active Hyrule Field 120f Benchmark
const hO2 = e.ocarina_init(202);
if (hO2 === 0n) throw new Error('ocarina_init(202) returned null handle 0n');
const readTelO2 = () => {
    assertEq('o2 read_telemetry', e.ocarina_read_telemetry(hO2, telPtr, 20) >>> 0, 20);
    return new Uint32Array(e.memory.buffer, telPtr, 20);
};
const BTN_A = 0x0001;
const BTN_START = 0x0020;
const pulseBtn = (btn) => {
    e.ocarina_step_frame(hO2, 0, 0, 0);
    e.ocarina_step_frame(hO2, btn, 0, 0);
};
// Enter Slot 0 Playing: Title -> FileSelect -> NameEntry -> Create -> Launch
pulseBtn(BTN_START);
pulseBtn(BTN_A);
pulseBtn(BTN_START);
pulseBtn(BTN_A);
let telO2 = readTelO2();
assertEq('o2 mode=Playing(2)', telO2[0], 2);
assertEq('o2 zone=KokiriForest(0)', telO2[1], 0);

// Hold stick North (0, 127) for 20 frames -> assert signed Q24.8 Z moved North > 1.0m & Context-A == Roll(1)
const zStartQ = telO2[6] | 0;
for (let f = 0; f < 20; f++) {
    e.ocarina_step_frame(hO2, 0, 0, 127);
}
telO2 = readTelO2();
const zEndQ = telO2[6] | 0;
if (zEndQ - zStartQ >= -256) {
    throw new Error(`Expected North movement delta_z < -256 Q24.8, got ${zEndQ - zStartQ}`);
}
assertEq('o2 running Context-A=Roll(1)', (telO2[19] >>> 8) & 0xF, 1);

// Patch valid 4096B SRAM -> HyruleField(3), Adult(1), epona_unlocked=1, songs=0x1FFF, day_time=0x4500
assertEq('o2 save_export', e.ocarina_save_export(hO2, sramPtr, 4096) >>> 0, 4096);
const sramO2 = new Uint8Array(e.memory.buffer, sramPtr, 4096);
const dvO2 = new DataView(e.memory.buffer, sramPtr, 4096);
dvO2.setUint32(8, 0, true);          // last_active_slot = 0
sramO2[16 + 0] = 1;                  // occupied
sramO2[16 + 1] = 1;                  // era = Adult
dvO2.setUint16(16 + 12, 3, true);    // spawn_zone_id = HyruleField (3)
dvO2.setUint16(16 + 16, 0x4500, true); // day_time = 0x4500
sramO2[16 + 18] = 0;                 // is_night = 0
sramO2[16 + 43] = 1;                 // epona_unlocked = 1
dvO2.setUint16(16 + 154, 0x1FFF, true); // songs_mask = all 13 songs
dvO2.setUint32(4092, crc32(sramO2, 4092), true);
assertEq('o2 save_load(HyruleField)', e.ocarina_save_load(hO2, sramPtr, 4096) >>> 0, 1);
for (let f = 0; f < 30; f++) {
    e.ocarina_step_frame(hO2, 0, 0, 0);
}
telO2 = readTelO2();
assertEq('o2 zone=HyruleField(3)', telO2[1], 3);
assertEq('o2 era=Adult(1)', telO2[2], 1);
if (!(telO2[3] > 0x4500)) {
    throw new Error(`Expected flowing clock in Hyrule Field > 0x4500, got 0x${telO2[3].toString(16)}`);
}
assertEq('o2 render_rgba(HyruleField)', e.ocarina_render_rgba(hO2, fbPtr, 307200) >>> 0, 307200);
const hfFb = new Uint8Array(e.memory.buffer, fbPtr, 307200);
const hfColors = new Set();
let hfNonBlack = 0;
for (let i = 0; i < 307200; i += 4) {
    const rgb = (hfFb[i] << 16) | (hfFb[i + 1] << 8) | hfFb[i + 2];
    if (rgb !== 0) hfNonBlack++;
    if (hfColors.size < 64) hfColors.add(rgb);
}
if (hfNonBlack < 10000 || hfColors.size < 8) {
    throw new Error(`Low Hyrule Field 3D variance: nonBlack=${hfNonBlack}, colors=${hfColors.size}`);
}

// Active Playing Hyrule Field 120-frame steady-state benchmark (p99 < 16.67ms & 0 B linear memory growth!)
const hfMemBefore = e.memory.buffer.byteLength;
const hfFrameTimes = [];
for (let i = 0; i < 120; i++) {
    const tf0 = performance.now();
    e.ocarina_step_frame(hO2, 0, 48, 110);
    e.ocarina_render_rgba(hO2, fbPtr, 307200);
    e.ocarina_drain_audio(hO2, pcmPtr, 800);
    hfFrameTimes.push(performance.now() - tf0);
}
const hfSorted = [...hfFrameTimes].sort((a, b) => a - b);
const hfP99 = hfSorted[Math.min(hfSorted.length - 1, Math.floor(hfSorted.length * 0.99))];
const hfMemAfter = e.memory.buffer.byteLength;
if (hfMemAfter !== hfMemBefore) {
    throw new Error(`WASM memory grew during active Hyrule Field gameplay: ${hfMemBefore} -> ${hfMemAfter}`);
}
if (hfP99 >= 16.67) {
    throw new Error(`Active Hyrule Field p99 exceeded 60Hz budget: ${hfP99.toFixed(2)} ms`);
}

// Load Death Mountain Crater (12) static clock check + zero traps
const sramO2b = new Uint8Array(e.memory.buffer, sramPtr, 4096);
const dvO2b = new DataView(e.memory.buffer, sramPtr, 4096);
dvO2b.setUint16(16 + 12, 12, true);   // spawn_zone_id = DeathMountainCrater (12)
dvO2b.setUint16(16 + 16, 0x8000, true); // day_time = 0x8000
dvO2b.setUint32(4092, crc32(sramO2b, 4092), true);
assertEq('o2 save_load(DMC)', e.ocarina_save_load(hO2, sramPtr, 4096) >>> 0, 1);
for (let f = 0; f < 60; f++) {
    e.ocarina_step_frame(hO2, 0, 0, 0);
}
telO2 = readTelO2();
assertEq('o2 zone=DMC(12)', telO2[1], 12);
assertEq('o2 static clock in DMC', telO2[3], 0x8000);
const trapPtr = e.__blood_last_trap_ptr() >>> 0;
const trapVal = trapPtr > 0 ? new DataView(e.memory.buffer).getUint32(trapPtr, true) : 0;
assertEq('o2 zero traps', trapVal, 0);
assertEq('ocarina_destroy(hO2)', e.ocarina_destroy(hO2) >>> 0, 1);

// 8. Live 120-frame steady-state benchmark (p50/p95/p99 tails per opengame-performance) & zero memory-growth gate
const memBefore = e.memory.buffer.byteLength;
const frameTimes = [];
const t0 = performance.now();
for (let i = 0; i < 120; i++) {
    const tf0 = performance.now();
    e.ocarina_step_frame(h, 0, 64, 96);
    e.ocarina_render_rgba(h, fbPtr, 307200);
    e.ocarina_drain_audio(h, pcmPtr, 800);
    frameTimes.push(performance.now() - tf0);
}
const elapsedMs = performance.now() - t0;
const msPerFrame = elapsedMs / 120;
const sortedFt = [...frameTimes].sort((a, b) => a - b);
const p50 = sortedFt[Math.floor(sortedFt.length * 0.50)];
const p95 = sortedFt[Math.floor(sortedFt.length * 0.95)];
const p99 = sortedFt[Math.min(sortedFt.length - 1, Math.floor(sortedFt.length * 0.99))];
const maxFt = sortedFt[sortedFt.length - 1];
const memAfter = e.memory.buffer.byteLength;
if (memAfter !== memBefore) {
    throw new Error(`WASM linear memory grew during steady-state loop: ${memBefore} -> ${memAfter}`);
}
if (msPerFrame > 16.67 || p99 >= 16.67) {
    throw new Error(`Frame time exceeded 60Hz budget: avg=${msPerFrame.toFixed(2)} ms, p99=${p99.toFixed(2)} ms`);
}

// 9. Soft reset, destroy, double-destroy & invalid-handle guards
assertEq('ocarina_reset(soft)', e.ocarina_reset(h, 42, 0) >>> 0, 1);
assertEq('ocarina_destroy', e.ocarina_destroy(h) >>> 0, 1);
assertEq('ocarina_destroy(double)', e.ocarina_destroy(h) >>> 0, 0);

for (const badH of [0n, h]) {
    assertEq('invalid reset', e.ocarina_reset(badH, 1, 0) >>> 0, 0);
    assertEq('invalid step_frame', e.ocarina_step_frame(badH, 0, 0, 0) >>> 0, 0);
    assertEq('invalid render_rgba', e.ocarina_render_rgba(badH, fbPtr, 307200) >>> 0, 0);
    assertEq('invalid drain_audio', e.ocarina_drain_audio(badH, pcmPtr, 800) >>> 0, 0);
    assertEq('invalid save_export', e.ocarina_save_export(badH, sramPtr, 4096) >>> 0, 0);
    assertEq('invalid save_load', e.ocarina_save_load(badH, sramPtr, 4096) >>> 0, 0);
    assertEq('invalid is_save_dirty', e.ocarina_is_save_dirty(badH) >>> 0, 0);
    assertEq('invalid clear_save_dirty', e.ocarina_clear_save_dirty(badH) >>> 0, 0);
    assertEq('invalid read_telemetry', e.ocarina_read_telemetry(badH, telPtr, 20) >>> 0, 0);
}

e.blood_free(telPtr, 20 * 4);
e.blood_free(sramPtr, 4096);
e.blood_free(pcmPtr, 800 * 4);
e.blood_free(fbPtr, 307200);

console.log(
    `OK: web/ocarina.wasm (${bytes.length} bytes, 0 imports, ${exportedNames.size} exports, ` +
    `simd_ops=${simdOps}, max_stack=${maxStackFrame}B, colors>=${uniqueColors.size}, changedPx=${changedPx}, audio_rms=${rms.toFixed(4)}, ` +
    `title_p99=${p99.toFixed(3)}ms hf_p99=${hfP99.toFixed(3)}ms avg=${msPerFrame.toFixed(3)}ms max=${maxFt.toFixed(3)}ms, ` +
    `mem=${(memAfter / 1048576).toFixed(2)} MiB)`
);
EOF

# Atomic publish only after every validation & runtime gate succeeded
mv -f "$TMP_WASM" "$OUT_WASM"

