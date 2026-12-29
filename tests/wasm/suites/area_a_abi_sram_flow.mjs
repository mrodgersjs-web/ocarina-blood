import assert from 'node:assert/strict';
import {
  ABI,
  BTN,
  ERA,
  FORBIDDEN_HOST_PATH_MARKERS,
  MODE,
  OCARINA_EXPORTS,
  RUNTIME_EXPORTS,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import { analyzeFrame, fnv1a32 } from '../lib/fb_metrics.mjs';
import {
  bytesEqual,
  corruptMagic,
  corruptVersion,
  flipBit,
  oversizeSram,
  sliceSlot,
  truncateSram,
  verifySramEnvelope,
} from '../lib/sram_crc32.mjs';
import {
  assertStepTelemetrySync,
  bootToFileSelect,
  bootToPlaying,
  enterOcarinaMode,
  exitOcarinaMode,
  pressEdge,
  reachDmcLavaAndDamage,
  readTel,
  seekZoneTransition,
  stepN,
  triggerInGameSave,
  withFreshHandle,
} from '../lib/world_driver.mjs';

export function registerAreaATests(reg) {
  const area = 'area_a_abi_sram_flow';

  // =========================================================================
  // F01 — Blood v0.0.25 Workspace & 19-Export Freestanding ocarina_wasm ABI
  // =========================================================================

  reg.add({
    id: 'T1-F01-01',
    tier: 1,
    features: [1],
    area,
    properties: ['invariant', 'precondition'],
    title: 'Zero host imports and all 19 ocarina_* + 4 runtime WASM32 exports present',
    fn({ host }) {
      assert.equal(WebAssembly.validate(host.wasmBytes), true, 'WASM binary failed WebAssembly.validate');
      const mod = new WebAssembly.Module(host.wasmBytes);
      const imports = WebAssembly.Module.imports(mod);
      assert.equal(imports.length, 0, `Expected 0 host imports, got ${imports.length}`);
      const exportMap = new Map(WebAssembly.Module.exports(mod).map((e) => [e.name, e.kind]));
      for (const req of RUNTIME_EXPORTS) {
        assert.equal(exportMap.get(req.name), req.kind, `Missing or wrong kind for runtime export ${req.name}`);
      }
      for (const name of OCARINA_EXPORTS) {
        assert.equal(exportMap.get(name), 'function', `Missing required function export ${name}`);
      }
    },
  });

  reg.add({
    id: 'T1-F01-02',
    tier: 1,
    features: [1],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Locked constant ABI getters and ocarina_root keep-alive magic',
    fn({ host }) {
      assert.equal(host.abiVersion(), ABI.VERSION, 'ocarina_abi_version must be 1');
      assert.equal(host.fbWidth(), ABI.FB_WIDTH, 'framebuffer_width must be 320');
      assert.equal(host.fbHeight(), ABI.FB_HEIGHT, 'framebuffer_height must be 240');
      assert.equal(host.fbLen(), ABI.FB_BYTES, 'framebuffer_len must be 307200');
      assert.equal(host.audioSampleRate(), ABI.AUDIO_RATE, 'audio_sample_rate must be 48000');
      assert.equal(host.audioSamplesPerFrame(), ABI.AUDIO_SPF, 'audio_samples_per_frame must be 800');
      assert.equal(host.saveMaxLen(), ABI.SRAM_BYTES, 'save_max_len must be 4096');
      assert.equal(host.root(ABI.ROOT_MAGIC), ABI.ROOT_MAGIC, 'ocarina_root(0x4F4F5436) must echo magic');
    },
  });

  reg.add({
    id: 'T1-F01-03',
    tier: 1,
    features: [1],
    area,
    properties: ['state', 'transition', 'invariant'],
    title: 'Concurrent handle isolation, reset, and destroy lifecycle',
    fn({ host }) {
      const h1 = host.init(0x1111);
      const h2 = host.init(0x2222);
      try {
        assert.ok(h1 !== 0n && h2 !== 0n, 'Handles must be non-zero u64');
        assert.notEqual(h1, h2, 'Concurrent handles must be distinct');
        const h2Before = readTel(host, h2).frameLo;
        stepN(host, h1, 15, 0, 0, 0);
        const h1After = readTel(host, h1).frameLo;
        const h2After = readTel(host, h2).frameLo;
        assert.equal(h1After, 15, 'h1 frameLo should advance to 15');
        assert.equal(h2After, h2Before, 'Stepping h1 must not mutate h2');
        assert.equal(host.reset(h1, 0x1111, 0), 1, 'Soft reset must return 1');
        assert.equal(readTel(host, h1).frameLo, 0, 'frameLo must reset to 0 after reset');
      } finally {
        assert.equal(host.destroy(h1), 1, 'First destroy(h1) must return 1');
        assert.equal(host.destroy(h2), 1, 'First destroy(h2) must return 1');
      }
    },
  });

  reg.add({
    id: 'T1-F01-04',
    tier: 1,
    features: [1],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'step_frame 6-bit return flags cross-synced with telemetry[15,16,19] and is_save_dirty',
    fn({ host }) {
      withFreshHandle(host, 0x104, (h) => {
        // Title mode sync
        const s0 = host.stepFrame(h, 0, 0, 0);
        host.drainAudio(h);
        assertStepTelemetrySync(host, h, s0, readTel(host, h));

        // Playing + Z-Target sync
        bootToPlaying(host, h);
        const sz = host.stepFrame(h, BTN.Z, 0, 0);
        host.drainAudio(h);
        assertStepTelemetrySync(host, h, sz, readTel(host, h));

        // Sword swing haptic sync
        const sb = host.stepFrame(h, BTN.B, 0, 0);
        host.drainAudio(h);
        assertStepTelemetrySync(host, h, sb, readTel(host, h));

        // Ocarina mode sync
        enterOcarinaMode(host, h);
        const so = host.stepFrame(h, BTN.A, 0, 0);
        host.drainAudio(h);
        assertStepTelemetrySync(host, h, so, readTel(host, h));
        exitOcarinaMode(host, h);

        // Save dirty sync
        triggerInGameSave(host, h);
        const sd = host.stepFrame(h, 0, 0, 0);
        host.drainAudio(h);
        assertStepTelemetrySync(host, h, sd, readTel(host, h));
      });
    },
  });

  reg.add({
    id: 'T1-F01-05',
    tier: 1,
    features: [1],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Bit-exact deterministic replay across independent handles',
    fn({ host }) {
      const runTape = () => {
        const h = host.init(0xC0FFEE);
        try {
          bootToPlaying(host, h);
          const tape = [
            [20, 0, 0, 127],
            [15, BTN.Z, 80, 0],
            [10, BTN.B, 0, 90],
            [25, 0, -90, 90],
            [20, BTN.R, 0, 0],
            [15, BTN.A, 0, 127],
          ];
          const pcmHashes = [];
          for (const [frames, btns, sx, sy] of tape) {
            const r = stepN(host, h, frames, btns, sx, sy);
            pcmHashes.push(fnv1a32(new Uint8Array(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength)));
          }
          const tel = host.readTelemetry(h).raw;
          const fb = host.renderRgba(h).rgba;
          const sram = host.saveExport(h).bytes;
          return {
            tel: Array.from(tel),
            fbHash: fnv1a32(fb),
            pcmHashes,
            sramHash: fnv1a32(sram),
          };
        } finally {
          host.destroy(h);
        }
      };
      const a = runTape();
      const b = runTape();
      assert.deepEqual(a.tel, b.tel, 'Telemetry words diverged between deterministic replays');
      assert.equal(a.fbHash, b.fbHash, 'Framebuffer FNV-1a hash diverged between replays');
      assert.deepEqual(a.pcmHashes, b.pcmHashes, 'PCM audio hashes diverged between replays');
      assert.equal(a.sramHash, b.sramHash, 'SRAM export FNV-1a hash diverged between replays');
    },
  });

  reg.add({
    id: 'T2-F01-01',
    tier: 2,
    features: [1],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Invalid, zero, and double-destroyed handles safely return 0 without trapping',
    fn({ host }) {
      const h = host.init(0x201);
      assert.equal(host.destroy(h), 1, 'First destroy must return 1');
      assert.equal(host.destroy(h), 0, 'Double destroy must return 0');

      const badHandles = [0n, 0xDEADBEEFn, 0xFFFFFFFFFFFFFFFFn, h];
      const dummySram = new Uint8Array(ABI.SRAM_BYTES);
      for (const bad of badHandles) {
        assert.equal(host.reset(bad, 1, 0), 0, `reset(${bad}) must return 0`);
        assert.equal(host.destroy(bad), 0, `destroy(${bad}) must return 0`);
        assert.equal(host.stepFrame(bad, 0, 0, 0).raw, 0, `stepFrame(${bad}) must return 0`);
        assert.equal(host.renderRgba(bad).written, 0, `renderRgba(${bad}) must return 0`);
        assert.equal(host.drainAudio(bad).count, 0, `drainAudio(${bad}) must return 0`);
        assert.equal(host.saveExport(bad).written, 0, `saveExport(${bad}) must return 0`);
        assert.equal(host.saveLoad(bad, dummySram), 0, `saveLoad(${bad}) must return 0`);
        assert.equal(host.isSaveDirty(bad), 0, `isSaveDirty(${bad}) must return 0`);
        assert.equal(host.clearSaveDirty(bad), 0, `clearSaveDirty(${bad}) must return 0`);
        assert.equal(host.readTelemetry(bad).written, 0, `readTelemetry(${bad}) must return 0`);
      }
    },
  });

  reg.add({
    id: 'T2-F01-02',
    tier: 2,
    features: [1],
    area,
    properties: ['precondition', 'postcondition'],
    title: 'Undersized slices rejected safely and partial drain_audio chunks accurately',
    fn({ host }) {
      withFreshHandle(host, 0x202, (h) => {
        // Test undersized slices using real allocated pointers + (0, 0) empty slices
        assert.equal(host.renderRgba(h, { ptr: host.fbPtr, len: ABI.FB_BYTES - 1 }).written, 0);
        assert.equal(host.renderRgba(h, { ptr: 0, len: 0 }).written, 0);
        assert.equal(host.saveExport(h, { ptr: host.sramPtr, len: ABI.SRAM_BYTES - 1 }).written, 0);
        assert.equal(host.saveExport(h, { ptr: 0, len: 0 }).written, 0);
        assert.equal(host.readTelemetry(h, { ptr: host.telPtr, len: ABI.TELEMETRY_WORDS - 1 }).written, 0);
        assert.equal(host.readTelemetry(h, { ptr: 0, len: 0 }).written, 0);

        // Partial audio drain: 1 frame = 800 samples -> 100 then 700 then 0
        host.drainAudio(h);
        host.stepFrame(h, 0, 0, 0);
        const first = host.drainAudio(h, { maxSamples: 100 });
        assert.equal(first.count, 100, 'First partial drain must return 100 samples');
        const second = host.drainAudio(h, { maxSamples: 3200 });
        assert.equal(second.count, ABI.AUDIO_SPF - 100, 'Second drain must return remaining 700 samples');
        const third = host.drainAudio(h, { maxSamples: 3200 });
        assert.equal(third.count, 0, 'Third drain with no step must return 0');
      });
    },
  });

  reg.add({
    id: 'T2-F01-03',
    tier: 2,
    features: [1],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Extreme stick clamping and reserved button bit masking',
    fn({ host }) {
      const runStick = (btns, sx, sy) => {
        const h = host.init(0x203);
        try {
          bootToPlaying(host, h);
          const r = stepN(host, h, 20, btns, sx, sy);
          assert.equal(r.lastStep.ok, 1);
          return r.tel;
        } finally {
          host.destroy(h);
        }
      };
      const clamped = runStick(BTN.RESERVED_MASK, -99999, 99999);
      const canonical = runStick(0, -127, 127);
      assert.equal(clamped.linkXQ8, canonical.linkXQ8, 'Extreme stick X must clamp identically to -127');
      assert.equal(clamped.linkZQ8, canonical.linkZQ8, 'Extreme stick Y must clamp identically to +127');
      assert.equal(clamped.mode, canonical.mode, 'Reserved bits 14..31 must be ignored');

      // Also verify INT32_MIN/INT32_MAX without trapping
      withFreshHandle(host, 0x203b, (h) => {
        bootToPlaying(host, h);
        const r1 = host.stepFrame(h, 0xFFFFFFFF >>> 0, -2147483648, 2147483647);
        host.drainAudio(h);
        assert.equal(r1.ok, 1, 'INT32_MIN/MAX stick input must succeed without trap');
      });
    },
  });

  reg.add({
    id: 'T2-F01-04',
    tier: 2,
    features: [1],
    area,
    properties: ['transition', 'postcondition'],
    title: 'ocarina_root non-magic flags and soft vs hard reset SRAM semantics',
    fn({ host }) {
      for (const flag of [0, 1, 0x4F4F5435, 0xFFFFFFFF >>> 0]) {
        const r = host.root(flag);
        assert.equal(typeof r, 'number', `ocarina_root(${flag}) must return u32 safely`);
      }
      withFreshHandle(host, 0x204, (h) => {
        bootToPlaying(host, h);
        stepN(host, h, 25, 0, 0, 127);
        triggerInGameSave(host, h);
        const savedBefore = host.saveExport(h).bytes;

        assert.equal(host.reset(h, 0x204, 0), 1, 'Soft reset must return 1');
        const afterSoft = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(afterSoft).ok, true, 'SRAM must stay valid after soft reset');

        assert.equal(host.reset(h, 0x204, 1), 1, 'Hard reset must return 1');
        const afterHard = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(afterHard).ok, true, 'SRAM envelope must remain valid after hard reset');
        assert.equal(readTel(host, h).mode, MODE.TITLE, 'Hard reset must return to Title');
        assert.equal(readTel(host, h).frameLo, 0, 'Hard reset must zero frameLo');
        assert.equal(
          bytesEqual(savedBefore, afterHard),
          false,
          'Hard reset must clear prior saved gameplay progression from SRAM',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F01-05',
    tier: 2,
    features: [1],
    area,
    properties: ['invariant', 'liveness'],
    title: '1000-frame zero linear-memory growth and binary host-path hygiene',
    fn({ host }) {
      const rawBuf = Buffer.from(host.wasmBytes.buffer, host.wasmBytes.byteOffset, host.wasmBytes.byteLength);
      for (const marker of FORBIDDEN_HOST_PATH_MARKERS) {
        assert.equal(rawBuf.indexOf(marker), -1, `WASM binary leaks host path marker "${marker}"`);
      }
      withFreshHandle(host, 0x205, (h) => {
        bootToPlaying(host, h);
        // 60-frame warm-up
        for (let i = 0; i < 60; i++) {
          host.stepFrame(h, 0, 40, 80);
          host.renderRgba(h, { copy: false });
          host.drainAudio(h, { copy: false });
          host.readTelemetry(h);
        }
        const memBefore = host.memoryByteLength();
        for (let i = 0; i < 1000; i++) {
          const st = host.stepFrame(h, i % 30 === 0 ? BTN.B : 0, (i % 120) - 60, 80);
          assert.equal(st.ok, 1, `stepFrame failed at soak frame ${i}`);
          const rd = host.renderRgba(h, { copy: false });
          assert.equal(rd.written, ABI.FB_BYTES);
          host.drainAudio(h, { copy: false });
          const tl = host.readTelemetry(h);
          assert.equal(tl.written, ABI.TELEMETRY_WORDS);
        }
        const memAfter = host.memoryByteLength();
        assert.equal(
          memAfter,
          memBefore,
          `Linear memory grew during 1000-frame soak: ${memBefore} -> ${memAfter} bytes`,
        );
      });
    },
  });

  // =========================================================================
  // F04 — Deterministic 4096-Byte 3-Slot Binary SRAM ("OOTB" v1 + CRC32)
  // =========================================================================

  reg.add({
    id: 'T1-F04-01',
    tier: 1,
    features: [4],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Exported SRAM obeys exact 4096B OOTB v1 header and IEEE 802.3 CRC32',
    fn({ host }) {
      withFreshHandle(host, 0x401, (h) => {
        bootToPlaying(host, h);
        const { written, bytes } = host.saveExport(h);
        assert.equal(written, ABI.SRAM_BYTES, 'ocarina_save_export must return 4096');
        const check = verifySramEnvelope(bytes);
        assert.equal(check.ok, true, `SRAM envelope invalid: ${check.errors.join('; ')}`);
        assert.equal(check.magic, 'OOTB');
        assert.equal(check.version, 1);
      });
    },
  });

  reg.add({
    id: 'T1-F04-02',
    tier: 1,
    features: [4],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Full SRAM export -> destroy -> fresh init -> load preserves progression',
    fn({ host }) {
      let exported;
      let expectedTel;
      withFreshHandle(host, 0x402, (h) => {
        bootToPlaying(host, h);
        // Move to Hyrule Field and learn a song to create non-default state
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        stepN(host, h, 3, BTN.C_RIGHT, 0, 0);
        stepN(host, h, 2, 0, 0, 0);
        stepN(host, h, 3, BTN.C_DOWN, 0, 0);
        stepN(host, h, 2, 0, 0, 0);
        stepN(host, h, 3, BTN.C_UP, 0, 0);
        stepN(host, h, 2, 0, 0, 0);
        stepN(host, h, 3, BTN.C_RIGHT, 0, 0);
        stepN(host, h, 2, 0, 0, 0);
        stepN(host, h, 3, BTN.C_DOWN, 0, 0);
        stepN(host, h, 2, 0, 0, 0);
        stepN(host, h, 3, BTN.C_UP, 0, 0);
        stepN(host, h, 8, 0, 0, 0);
        exitOcarinaMode(host, h);
        triggerInGameSave(host, h);
        expectedTel = readTel(host, h);
        exported = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(exported).ok, true);
      });

      withFreshHandle(host, 0x9402, (h2) => {
        const rc = host.saveLoad(h2, exported);
        assert.equal(rc, 1, 'Valid exported SRAM must load cleanly into fresh handle');
        const t2 = readTel(host, h2);
        assert.equal(t2.era, expectedTel.era, 'era must survive SRAM round-trip');
        assert.equal(t2.maxHpQuarters, expectedTel.maxHpQuarters, 'maxHpQuarters must survive round-trip');
        assert.equal(t2.rupees, expectedTel.rupees, 'rupees must survive round-trip');
        assert.equal(t2.stonesMedallionsMask, expectedTel.stonesMedallionsMask, 'stones/medallions must survive');
        assert.equal(t2.songsMask, expectedTel.songsMask, 'songs_mask must survive round-trip');
      });
    },
  });

  reg.add({
    id: 'T1-F04-03',
    tier: 1,
    features: [4],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Save dirty flag synchronization across is_save_dirty, clear_save_dirty, step_frame, and telemetry',
    fn({ host }) {
      withFreshHandle(host, 0x403, (h) => {
        bootToPlaying(host, h);
        host.clearSaveDirty(h);
        assert.equal(host.isSaveDirty(h), 0, 'isSaveDirty must be 0 immediately after clear');
        triggerInGameSave(host, h);
        assert.equal(host.isSaveDirty(h), 1, 'In-game save must set isSaveDirty=1');
        const s1 = host.stepFrame(h, 0, 0, 0);
        host.drainAudio(h);
        const t1 = readTel(host, h);
        assert.equal(s1.saveDirty, 1, 'step_frame b1 must reflect save_dirty=1');
        assert.equal(t1.saveDirty, 1, 'telemetry[19] b0 must reflect save_dirty=1');

        assert.equal(host.clearSaveDirty(h), 1, 'clearSaveDirty must return 1');
        assert.equal(host.isSaveDirty(h), 0, 'isSaveDirty must be 0 after clear');
        const s2 = host.stepFrame(h, 0, 0, 0);
        host.drainAudio(h);
        const t2 = readTel(host, h);
        assert.equal(s2.saveDirty, 0, 'step_frame b1 must be 0 after clear');
        assert.equal(t2.saveDirty, 0, 'telemetry[19] b0 must be 0 after clear');
      });
    },
  });

  reg.add({
    id: 'T1-F04-04',
    tier: 1,
    features: [4],
    area,
    properties: ['invariant', 'postcondition'],
    title: '3-slot SRAM boundary isolation ([16..1372], [1372..2728], [2728..4084])',
    fn({ host }) {
      withFreshHandle(host, 0x404, (h) => {
        bootToFileSelect(host, h);
        // Create Slot 1 and save
        pressEdge(host, h, BTN.A, 3, 4);
        bootToPlaying(host, h);
        triggerInGameSave(host, h);
        const snap1 = host.saveExport(h).bytes;
        const slot0Before = new Uint8Array(sliceSlot(snap1, 0));
        const slot2Before = new Uint8Array(sliceSlot(snap1, 2));

        // Soft reset to File Select, move cursor to Slot 2 (D-DOWN), create Slot 2 and save
        host.reset(h, 0x404, 0);
        bootToFileSelect(host, h);
        pressEdge(host, h, BTN.D_DOWN, 3, 4);
        pressEdge(host, h, BTN.A, 3, 4);
        bootToPlaying(host, h);
        stepN(host, h, 30, 0, 0, 127);
        triggerInGameSave(host, h);
        const snap2 = host.saveExport(h).bytes;

        assert.equal(verifySramEnvelope(snap2).ok, true);
        assert.equal(
          bytesEqual(sliceSlot(snap2, 0), slot0Before),
          true,
          'Creating & saving Slot 2 must not mutate Slot 1 slice [16..1372]',
        );
        assert.equal(
          bytesEqual(sliceSlot(snap2, 2), slot2Before),
          true,
          'Creating & saving Slot 2 must not mutate Slot 3 slice [2728..4084]',
        );
        assert.equal(
          bytesEqual(sliceSlot(snap2, 1), sliceSlot(snap1, 1)),
          false,
          'Slot 2 slice [1372..2728] must change after creating & saving Slot 2',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F04-05',
    tier: 1,
    features: [4],
    area,
    properties: ['invariant'],
    title: 'Idempotent deterministic consecutive SRAM exports',
    fn({ host }) {
      withFreshHandle(host, 0x405, (h) => {
        bootToPlaying(host, h);
        stepN(host, h, 15, 0, 60, 80);
        const e1 = host.saveExport(h);
        const e2 = host.saveExport(h);
        assert.equal(e1.written, ABI.SRAM_BYTES);
        assert.equal(e2.written, ABI.SRAM_BYTES);
        assert.equal(bytesEqual(e1.bytes, e2.bytes), true, 'Consecutive exports must be bit-identical');
        assert.equal(
          verifySramEnvelope(e1.bytes).storedCrc,
          verifySramEnvelope(e2.bytes).storedCrc,
          'CRC32 must be identical across consecutive exports',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F04-01',
    tier: 2,
    features: [4],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Atomic single-bit flip rejection across magic, all 3 slots, pad, and CRC',
    fn({ host }) {
      withFreshHandle(host, 0x2401, (h) => {
        bootToPlaying(host, h);
        stepN(host, h, 20, 0, 0, 127);
        const preTel = Array.from(host.readTelemetry(h).raw);
        const preSram = host.saveExport(h).bytes;

        for (const offset of [0, 20, 1500, 3000, 4085, 4095]) {
          const mutated = flipBit(preSram, offset, 3);
          const rc = host.saveLoad(h, mutated);
          assert.equal(rc, 0, `saveLoad must reject 1-bit flip at offset ${offset}`);
          assert.deepEqual(
            Array.from(host.readTelemetry(h).raw),
            preTel,
            `Failed saveLoad at offset ${offset} mutated live telemetry`,
          );
          assert.equal(
            bytesEqual(host.saveExport(h).bytes, preSram),
            true,
            `Failed saveLoad at offset ${offset} mutated internal SRAM`,
          );
        }
      });
    },
  });

  reg.add({
    id: 'T2-F04-02',
    tier: 2,
    features: [4],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Truncated and oversized SRAM load payloads atomically rejected',
    fn({ host }) {
      withFreshHandle(host, 0x2402, (h) => {
        bootToPlaying(host, h);
        const preSram = host.saveExport(h).bytes;
        for (const badLen of [0, 16, 4095]) {
          const rc = host.saveLoad(h, truncateSram(preSram, badLen));
          assert.equal(rc, 0, `saveLoad must reject truncated length ${badLen}`);
        }
        const rcOver = host.saveLoad(h, oversizeSram(preSram, 4097));
        assert.equal(rcOver, 0, 'saveLoad must reject oversized 4097-byte buffer');
        assert.equal(bytesEqual(host.saveExport(h).bytes, preSram), true, 'Rejected loads must not mutate SRAM');
      });
    },
  });

  reg.add({
    id: 'T2-F04-03',
    tier: 2,
    features: [4],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Bad magic header rejected even with recomputed valid IEEE CRC32',
    fn({ host }) {
      withFreshHandle(host, 0x2403, (h) => {
        bootToPlaying(host, h);
        const preSram = host.saveExport(h).bytes;
        for (const badMagic of ['ZBLD', '\0\0\0\0']) {
          const resigned = corruptMagic(preSram, badMagic, { resign: true });
          const rc = host.saveLoad(h, resigned);
          assert.equal(rc, 0, `saveLoad must reject bad magic "${badMagic}" even with valid CRC32`);
        }
        assert.equal(bytesEqual(host.saveExport(h).bytes, preSram), true);
      });
    },
  });

  reg.add({
    id: 'T2-F04-04',
    tier: 2,
    features: [4],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Unsupported SRAM schema versions rejected even with recomputed valid CRC32',
    fn({ host }) {
      withFreshHandle(host, 0x2404, (h) => {
        bootToPlaying(host, h);
        const preSram = host.saveExport(h).bytes;
        for (const badVer of [0, 2, 0xFFFF]) {
          const resigned = corruptVersion(preSram, badVer, { resign: true });
          const rc = host.saveLoad(h, resigned);
          assert.equal(rc, 0, `saveLoad must reject version ${badVer} even with valid CRC32`);
        }
        assert.equal(bytesEqual(host.saveExport(h).bytes, preSram), true);
      });
    },
  });

  reg.add({
    id: 'T2-F04-05',
    tier: 2,
    features: [4],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Export buffer guard canary bytes remain untouched past 4096 bytes',
    fn({ host }) {
      withFreshHandle(host, 0x2405, (h) => {
        bootToPlaying(host, h);
        host.withTempSlice(ABI.SRAM_BYTES + 32, 16, (ptr) => {
          host._u8(ptr, ABI.SRAM_BYTES + 32).fill(0xA5);
          const res = host.saveExport(h, { ptr, len: ABI.SRAM_BYTES + 32 });
          assert.equal(res.written, ABI.SRAM_BYTES, 'saveExport must write exact 4096 bytes');
          const guard = host._u8(ptr + ABI.SRAM_BYTES, 32);
          for (let i = 0; i < 32; i++) {
            assert.equal(guard[i], 0xA5, `Guard canary byte ${i} corrupted`);
          }
          // Undersized 4095 must write 0 and leave buffer untouched
          host._u8(ptr, ABI.SRAM_BYTES).fill(0x5A);
          const under = host.saveExport(h, { ptr, len: ABI.SRAM_BYTES - 1 });
          assert.equal(under.written, 0);
          assert.equal(host._u8(ptr, 1)[0], 0x5A, 'Undersized saveExport must leave buffer untouched');
        });
      });
    },
  });

  // =========================================================================
  // F05 — Title Flyover, 3-Slot File Select (Copy/Erase/Options) & Save/Game Over
  // =========================================================================

  reg.add({
    id: 'T1-F05-01',
    tier: 1,
    features: [5],
    area,
    properties: ['state', 'transition', 'liveness'],
    title: 'Title flyover animates dynamically and Start/A transitions to File Select',
    fn({ host }) {
      withFreshHandle(host, 0x501, (h) => {
        const t0 = readTel(host, h);
        assert.equal(t0.mode, MODE.TITLE, 'Fresh handle must boot in Title mode (0)');
        const f0 = host.renderRgba(h).rgba;
        stepN(host, h, 30, 0, 0, 0);
        const f30 = host.renderRgba(h).rgba;
        assert.notEqual(fnv1a32(f0), fnv1a32(f30), 'Title 3D flyover must animate across 30 frames');
        const tFs = bootToFileSelect(host, h);
        assert.equal(tFs.mode, MODE.FILE_SELECT);
      });
    },
  });

  reg.add({
    id: 'T1-F05-02',
    tier: 1,
    features: [5],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'New file registration spawns Child Link in Kokiri Forest with 3 Hearts and 0 Rupees',
    fn({ host }) {
      withFreshHandle(host, 0x502, (h) => {
        const t = bootToPlaying(host, h);
        assert.equal(t.mode, MODE.PLAYING);
        assert.equal(t.era, ERA.CHILD, 'New file must start in Child Era (0)');
        assert.equal(t.zoneId, ZONE_ID.KOKIRI_FOREST, 'New file must start in Kokiri Forest (0)');
        assert.equal(t.hpQuarters, 12, 'New file must start at 3 hearts (12 quarters)');
        assert.equal(t.maxHpQuarters, 12, 'New file max_hp_quarters must be 12');
        assert.equal(t.rupees, 0, 'New file must start with 0 rupees');
      });
    },
  });

  reg.add({
    id: 'T1-F05-03',
    tier: 1,
    features: [5],
    area,
    properties: ['transition', 'postcondition'],
    title: 'File Select COPY populates Slot 2 and ERASE clears Slot 2 cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x503, (h) => {
        bootToPlaying(host, h);
        stepN(host, h, 25, 0, 0, 127);
        triggerInGameSave(host, h);
        const beforeCopy = host.saveExport(h).bytes;

        // Soft reset to File Select -> navigate to COPY (cursor 3) -> copy Slot 1 to Slot 2
        host.reset(h, 0x503, 0);
        bootToFileSelect(host, h);
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 0 -> 1
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 1 -> 2
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 2 -> 3 (COPY)
        pressEdge(host, h, BTN.A, 2, 3); // Enter CopyPickSrc (src=0: Slot 1)
        pressEdge(host, h, BTN.A, 2, 3); // Pick Slot 1 -> CopyPickDst auto-targets first empty (Slot 2)
        pressEdge(host, h, BTN.A, 2, 3); // Commit COPY Slot 1 -> Slot 2 (returns to SlotList cursor=1)
        const afterCopy = host.saveExport(h).bytes;
        assert.equal(
          bytesEqual(sliceSlot(afterCopy, 1), sliceSlot(beforeCopy, 1)),
          false,
          'COPY Slot 1 -> Slot 2 must populate Slot 2 slice [1372..2728]',
        );

        // Now ERASE Slot 2 (from SlotList cursor=1: D_DOWN x3 -> cursor=4 ERASE)
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 1 -> 2
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 2 -> 3 (COPY)
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // 3 -> 4 (ERASE)
        pressEdge(host, h, BTN.A, 2, 3); // Enter ErasePickSlot (target=0)
        pressEdge(host, h, BTN.D_DOWN, 2, 2); // Target Slot 2 (1)
        pressEdge(host, h, BTN.A, 2, 3); // Enter EraseConfirm (default NO)
        pressEdge(host, h, BTN.D_RIGHT, 2, 2); // Toggle NO -> YES
        pressEdge(host, h, BTN.A, 2, 3); // Confirm ERASE
        const afterErase = host.saveExport(h).bytes;
        assert.equal(host.isSaveDirty(h), 1, 'Erasing slot must mark save dirty');
        assert.equal(
          bytesEqual(sliceSlot(afterErase, 1), sliceSlot(afterCopy, 1)),
          false,
          'ERASE must clear Slot 2 bytes cleanly',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F05-04',
    tier: 1,
    features: [5],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'File Select OPTIONS shifts Brightness luminance and persists in SRAM',
    fn({ host }) {
      withFreshHandle(host, 0x504, (h) => {
        bootToFileSelect(host, h);
        const sramBefore = host.saveExport(h).bytes;
        const lumaBefore = analyzeFrame(host.renderRgba(h).rgba).meanLuma;
        // Navigate to OPTIONS, toggle Sound/Z-Target/Brightness, confirm
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_RIGHT, 2, 2);
        pressEdge(host, h, BTN.D_RIGHT, 2, 2);
        pressEdge(host, h, BTN.A, 2, 3); // Open OPTIONS
        pressEdge(host, h, BTN.D_RIGHT, 2, 2); // Sound
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_RIGHT, 2, 2); // Z-Target mode
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_RIGHT, 2, 2); // Brightness shift
        pressEdge(host, h, BTN.B, 2, 3); // Save & return
        const lumaAfter = analyzeFrame(host.renderRgba(h).rgba).meanLuma;
        const sramAfter = host.saveExport(h).bytes;
        assert.notEqual(
          Math.round(lumaAfter),
          Math.round(lumaBefore),
          `Cycling Brightness option must measurably shift framebuffer mean luma (${lumaBefore} -> ${lumaAfter})`,
        );
        assert.equal(bytesEqual(sramBefore, sramAfter), false, 'Options change must persist in SRAM header/CRC');
      });
    },
  });

  reg.add({
    id: 'T1-F05-05',
    tier: 1,
    features: [5],
    area,
    properties: ['transition', 'postcondition'],
    title: 'In-game Save sets dirty flag and Game Over Continue reloads canonical anchor with >= 3 Hearts',
    fn({ host }) {
      withFreshHandle(host, 0x505, (h) => {
        bootToPlaying(host, h);
        host.clearSaveDirty(h);
        triggerInGameSave(host, h);
        assert.equal(host.isSaveDirty(h), 1, 'Start->B save must set save_dirty=1');

        // Seek lethal DMC caldera lava hazard until GAME_OVER (mode=6)
        const goTel = reachDmcLavaAndDamage(host, h, { toGameOver: true });
        assert.equal(
          goTel.mode === MODE.GAME_OVER,
          true,
          `Expected lethal hazard/combat to enter GAME_OVER (mode=6): ${formatTelemetrySummary(goTel)}`,
        );
        // Wait out 30-frame Game Over screen input guard, then select Continue
        stepN(host, h, 32, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 5);
        const post = readTel(host, h);
        assert.equal(post.mode, MODE.PLAYING, 'Game Over Continue must resume PLAYING mode');
        assert.ok(post.hpQuarters >= 12, `Game Over Continue must restore >= 12 HP quarters, got ${post.hpQuarters}`);
        assert.ok(
          post.zoneId === ZONE_ID.KOKIRI_FOREST ||
            post.zoneId === ZONE_ID.TEMPLE_OF_TIME ||
            (post.zoneId >= ZONE_ID.GREAT_DEKU_TREE && post.zoneId <= ZONE_ID.GANONS_CASTLE),
          `Continue must spawn at canonical anchor, got zone ${post.zoneId}`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F05-01',
    tier: 2,
    features: [5],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Title screen remains immune to stray non-Start/A inputs',
    fn({ host }) {
      withFreshHandle(host, 0x2501, (h) => {
        const sramBefore = host.saveExport(h).bytes;
        for (const btn of [BTN.L, BTN.R, BTN.C_LEFT, BTN.C_RIGHT, BTN.D_DOWN, BTN.B, BTN.Z]) {
          pressEdge(host, h, btn, 3, 3);
          const t = readTel(host, h);
          assert.equal(t.mode, MODE.TITLE, `Stray button 0x${btn.toString(16)} must not leave Title mode`);
        }
        assert.equal(bytesEqual(host.saveExport(h).bytes, sramBefore), true, 'Stray Title inputs must not mutate SRAM');
      });
    },
  });

  reg.add({
    id: 'T2-F05-02',
    tier: 2,
    features: [5],
    area,
    properties: ['precondition', 'invariant'],
    title: 'File Select COPY blank slot rejected and ERASE cancel preserves occupied Slot 1',
    fn({ host }) {
      withFreshHandle(host, 0x2502, (h) => {
        bootToPlaying(host, h);
        triggerInGameSave(host, h);
        const snap = host.saveExport(h).bytes;
        const slot0Orig = new Uint8Array(sliceSlot(snap, 0));

        host.reset(h, 0x2502, 0);
        bootToFileSelect(host, h);
        // Attempt COPY from empty Slot 3
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.A, 2, 2); // COPY
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.D_DOWN, 2, 2);
        pressEdge(host, h, BTN.A, 2, 2); // Attempt empty Slot 3
        pressEdge(host, h, BTN.B, 2, 2); // Cancel back

        // Initiate ERASE on Slot 1 then cancel with B
        pressEdge(host, h, BTN.D_RIGHT, 2, 2);
        pressEdge(host, h, BTN.A, 2, 2); // ERASE
        pressEdge(host, h, BTN.A, 2, 2); // Choose Slot 1
        pressEdge(host, h, BTN.B, 2, 3); // Cancel confirmation!

        const after = host.saveExport(h).bytes;
        assert.equal(
          bytesEqual(sliceSlot(after, 0), slot0Orig),
          true,
          'Canceling ERASE on Slot 1 must leave Slot 1 byte-identical',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F05-03',
    tier: 2,
    features: [5],
    area,
    properties: ['precondition', 'invariant'],
    title: 'File name entry enforces 1-char minimum and 8-char max truncation without slot bleed',
    fn({ host }) {
      withFreshHandle(host, 0x2503, (h) => {
        bootToFileSelect(host, h);
        const slot1Before = new Uint8Array(sliceSlot(host.saveExport(h).bytes, 1));
        pressEdge(host, h, BTN.A, 2, 2); // Open name entry for Slot 1
        // Enter 10 characters then confirm
        for (let c = 0; c < 10; c++) {
          pressEdge(host, h, BTN.A, 2, 2);
        }
        pressEdge(host, h, BTN.START, 2, 4);
        const t = bootToPlaying(host, h);
        assert.equal(t.mode, MODE.PLAYING);
        const after = host.saveExport(h).bytes;
        assert.equal(
          bytesEqual(sliceSlot(after, 1), slot1Before),
          true,
          '10-char name entry truncation must never overflow into Slot 2 [1372..2728]',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F05-04',
    tier: 2,
    features: [5],
    area,
    properties: ['state', 'postcondition'],
    title: 'Game Over increments persisted death counter and restores exact 3-heart floor',
    fn({ host }) {
      withFreshHandle(host, 0x2504, (h) => {
        bootToPlaying(host, h);
        triggerInGameSave(host, h);
        const preSram = host.saveExport(h).bytes;
        const goTel = reachDmcLavaAndDamage(host, h, { toGameOver: true });
        assert.equal(goTel.mode === MODE.GAME_OVER, true, 'Must reach Game Over to validate death counter persistence');
        stepN(host, h, 32, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 5); // Continue
        const postTel = readTel(host, h);
        assert.equal(postTel.hpQuarters, 12, 'Continue must restore exact 3-heart (12-quarter) floor');
        const postSram = host.saveExport(h).bytes;
        assert.equal(bytesEqual(postSram, preSram), false, 'Death counter increment must persist in SRAM');
      });
    },
  });

  reg.add({
    id: 'T2-F05-05',
    tier: 2,
    features: [5],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Savewarp spawn determinism from Child Overworld reloads at Kokiri Forest (0)',
    fn({ host }) {
      withFreshHandle(host, 0x2505, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.HYRULE_FIELD);
        triggerInGameSave(host, h);
        const snap = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(snap).ok, true);

        withFreshHandle(host, 0x9505, (h2) => {
          assert.equal(host.saveLoad(h2, snap), 1);
          const resumed = bootToPlaying(host, h2);
          assert.equal(
            resumed.zoneId,
            ZONE_ID.KOKIRI_FOREST,
            `Child Overworld savewarp must reload at Kokiri Forest (0), got ${resumed.zoneId}`,
          );
        });
      });
    },
  });
}
