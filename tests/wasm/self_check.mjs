#!/usr/bin/env node
/**
 * STRICTLY ISOLATED Layer 2 (--self-check) Verification Harness.
 *
 * 1. Emits a genuine 19+4 export mock WASM32 binary into an isolated mktemp dir
 *    (NEVER inside /home/antigravity/ocarina-blood/web/).
 * 2. Executes real production Layer 2 tests supported by the mock binary
 *    (ABI, 320x240 raster, Day/Night sky, 4096B OOTB CRC32 SRAM, analog locomotion,
 *    Z-target, Pause 4-page, 5-note Goertzel Ocarina + 12 songs, 48kHz audio,
 *    1000-frame soak & determinism) — ALL MUST PASS GREEN.
 * 3. Executes the Deep-World Fail-Loud Proof on T1-F20-01, T1-F23-01, T1-F32-05
 *    against the minimal mock binary — ALL 3 MUST FAIL LOUDLY (zero vacuous pass!).
 * 4. Executes all 9 Layer 2 Negative Mutation Checks (L2-M1..M9) — ALL 9 MUST TURN RED!
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { buildWasmRegistry, runSelectedTests } from './run_wasm_tests.mjs';
import { generateMockWasm } from './self_check_wasm_gen.mjs';
import { OcarinaWasmHost, WasmLoadError, inspectWasmBinary } from './lib/wasm_host.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUN_WASM_CLI = path.resolve(__dirname, 'run_wasm_tests.mjs');

// Real production Layer 2 test IDs genuinely supported by the minimal mock WASM binary
const GREEN_MOCK_SUPPORTED_IDS = [
  // Area A: ABI, SRAM CRC32, Flow
  'T1-F01-01', 'T1-F01-02', 'T1-F01-03', 'T1-F01-04', 'T1-F01-05',
  'T2-F01-01', 'T2-F01-02', 'T2-F01-03', 'T2-F01-04', 'T2-F01-05',
  'T1-F04-01', 'T1-F04-02', 'T1-F04-03', 'T1-F04-05',
  'T2-F04-01', 'T2-F04-02', 'T2-F04-03', 'T2-F04-04', 'T2-F04-05',
  'T1-F05-01', 'T1-F05-02', 'T2-F05-01',
  // Area B: 320x240 Rasterizer, Sky, HUD, Performance
  'T1-F02-01', 'T1-F02-02', 'T1-F02-03', 'T1-F02-04', 'T1-F02-05',
  'T2-F02-01', 'T2-F02-03', 'T2-F02-04', 'T2-F02-05',
  'T1-F03-01', 'T1-F03-03', 'T1-F03-04', 'T1-F03-05',
  'T2-F03-03', 'T2-F03-04', 'T2-F03-05',
  'T1-F33-01', 'T1-F33-04', 'T2-F33-02', 'T2-F33-03', 'T2-F33-04',
  // Area C: Analog Locomotion, Deadzone, Radial Clamp, Z-Target
  'T1-F08-01', 'T1-F08-02', 'T1-F08-03', 'T2-F08-01', 'T2-F08-02',
  'T1-F10-01', 'T1-F10-05', 'T2-F10-03', 'T2-F10-04', 'T2-F10-05',
  // Area D: Flowing vs Static Day/Night Clock, Sun's Song, Pause/Ocarina Clock Freeze
  'T1-F11-01', 'T1-F11-03', 'T1-F11-05', 'T2-F11-02', 'T2-F19-05',
  // Area F: Swords/Shields/Pause 4-Page/Live 5-Note Goertzel Ocarina + All 12 Songs
  'T1-F27-01', 'T1-F27-02', 'T1-F27-04', 'T2-F27-05',
  'T1-F28-01', 'T1-F28-02',
  'T1-F29-01', 'T1-F29-02', 'T1-F29-03', 'T1-F29-04', 'T1-F29-05',
  'T2-F29-01', 'T2-F29-02', 'T2-F29-05',
  // Area G: 48 kHz 800 smp/f Audio Synth, Determinism, Track/Pause Ducking
  'T1-F34-01', 'T1-F34-02', 'T1-F34-03', 'T1-F34-04',
  'T2-F34-01', 'T2-F34-02', 'T2-F34-03', 'T2-F34-04', 'T2-F34-05',
  'T1-F35-01', 'T1-F35-03', 'T1-F35-05', 'T2-F35-01', 'T2-F35-02', 'T2-F35-05',
  // Tier 3 & Tier 4 Mock-Supported End-to-End Proofs
  'T3-W-01', 'T3-W-02', 'T3-W-22', 'T3-W-23', 'T3-W-25', 'T3-W-26', 'T3-W-30',
  'T4-W-11', 'T4-W-12',
];

// Deep-world tests that MUST FAIL LOUDLY against the minimal mock binary (anti-vacuous proof!)
const DEEP_WORLD_MUST_FAIL_IDS = ['T1-F20-01', 'T1-F23-01', 'T1-F32-05'];

function expectInspectError(bytes, expectedCode, label) {
  let caught = null;
  try {
    inspectWasmBinary(bytes, { strictReal: false });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof WasmLoadError, `${label}: expected WasmLoadError, got ${caught}`);
  assert.equal(caught.code, expectedCode, `${label}: expected ${expectedCode}, got ${caught.code}: ${caught.message}`);
  return caught.message;
}

function expectProductionTestFail(reg, wasmBytes, testIds, label) {
  const host = OcarinaWasmHost.fromBytes(wasmBytes, { strictReal: false, label });
  try {
    const tests = testIds.map((id) => {
      const t = reg.get(id);
      assert.ok(t, `Missing test ${id}`);
      return t;
    });
    const rep = runSelectedTests(tests, host);
    assert.ok(
      rep.failed > 0,
      `${label}: expected >= 1 failure among [${testIds.join(', ')}], but ALL PASSED!`,
    );
    return rep.results.filter((r) => r.status === 'FAIL').map((r) => `${r.id}: ${r.reason}`).join(' | ');
  } finally {
    host.dispose();
  }
}

function main() {
  const tStart = performance.now();
  const reg = buildWasmRegistry();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocarina-wasm-selfcheck-'));

  try {
    // 1. Generate clean mock WASM binary in isolated temp dir
    const cleanBytes = generateMockWasm();
    const cleanPath = path.join(tmpDir, 'ocarina_mock.wasm');
    fs.writeFileSync(cleanPath, cleanBytes);
    assert.equal(WebAssembly.validate(cleanBytes), true, 'Clean mock WASM failed WebAssembly.validate');

    // 2. Green Baseline on Mock-Supported Production Tests
    const cleanHost = OcarinaWasmHost.load(cleanPath, { strictReal: false });
    let greenReport;
    try {
      const greenTests = GREEN_MOCK_SUPPORTED_IDS.map((id) => {
        const t = reg.get(id);
        assert.ok(t, `Green self-check ID not found in registry: ${id}`);
        return t;
      });
      greenReport = runSelectedTests(greenTests, cleanHost);
    } finally {
      cleanHost.dispose();
    }

    if (greenReport.failed > 0) {
      for (const r of greenReport.results.filter((x) => x.status === 'FAIL')) {
        console.error(`FAIL ${r.id} — ${r.reason}`);
      }
      throw new Error(`Layer 2 clean mock baseline had ${greenReport.failed} failure(s)!`);
    }
    console.log(
      `[L2-GREEN] ${greenReport.passed}/${greenReport.executed} real production WASM tests PASSED (${greenReport.elapsedMs} ms)`,
    );

    // 3. Deep-World Fail-Loud Proof (anti-vacuous pass check!)
    const deepHost = OcarinaWasmHost.load(cleanPath, { strictReal: false });
    try {
      const deepTests = DEEP_WORLD_MUST_FAIL_IDS.map((id) => reg.get(id));
      const deepReport = runSelectedTests(deepTests, deepHost);
      for (const r of deepReport.results) {
        assert.equal(
          r.status,
          'FAIL',
          `[FAIL-LOUD] Deep-world test ${r.id} unexpectedly PASSED against minimal mock WASM!`,
        );
      }
      console.log(
        `[L2-DEEP-FAIL-LOUD] Verified ${deepReport.failed}/${deepReport.executed} deep-world tests (` +
        `${DEEP_WORLD_MUST_FAIL_IDS.join(', ')}) FAIL LOUDLY against minimal mock`,
      );
    } finally {
      deepHost.dispose();
    }

    // 4. All 9 Layer 2 Negative Mutation Checks (L2-M1..M9)
    const mutations = [
      {
        id: 'L2-M1_injected_host_import',
        run: () => {
          const bytes = generateMockWasm({ injectHostImport: true });
          assert.equal(WebAssembly.validate(bytes), true, 'M1 binary must still pass WebAssembly.validate');
          return expectInspectError(bytes, 'HOST_IMPORTS_FORBIDDEN', 'L2-M1');
        },
      },
      {
        id: 'L2-M2_leaked_host_path',
        run: () => {
          const bytes = generateMockWasm({
            leakPath: '/home/antigravity/ocarina-blood/ocarina_wasm/src/abi.blood',
          });
          assert.equal(WebAssembly.validate(bytes), true, 'M2 binary must still pass WebAssembly.validate');
          return expectInspectError(bytes, 'LEAKED_HOST_PATH', 'L2-M2');
        },
      },
      {
        id: 'L2-M3_missing_required_export',
        run: () => {
          const bytes = generateMockWasm({ omitExport: 'ocarina_read_telemetry' });
          assert.equal(WebAssembly.validate(bytes), true, 'M3 binary must still pass WebAssembly.validate');
          const msg = expectInspectError(bytes, 'MISSING_EXPORTS', 'L2-M3');
          assert.ok(msg.includes('ocarina_read_telemetry'), `M3 error should cite missing export: ${msg}`);
          return msg;
        },
      },
      {
        id: 'L2-M4_silent_audio_pcm',
        run: () => {
          const bytes = generateMockWasm({ silentAudio: true });
          assert.equal(WebAssembly.validate(bytes), true);
          return expectProductionTestFail(reg, bytes, ['T1-F34-03', 'T1-F29-02'], 'L2-M4');
        },
      },
      {
        id: 'L2-M5_corrupt_sram_crc_accepted',
        run: () => {
          const bytes = generateMockWasm({ acceptBadSramCrc: true });
          assert.equal(WebAssembly.validate(bytes), true);
          return expectProductionTestFail(reg, bytes, ['T2-F04-01'], 'L2-M5');
        },
      },
      {
        id: 'L2-M6_nondeterministic_framebuffer',
        run: () => {
          const bytes = generateMockWasm({ nondeterministicFb: true });
          assert.equal(WebAssembly.validate(bytes), true);
          return expectProductionTestFail(reg, bytes, ['T1-F01-05'], 'L2-M6');
        },
      },
      {
        id: 'L2-M7_static_blank_framebuffer',
        run: () => {
          const bytes = generateMockWasm({ blankFb: true });
          assert.equal(WebAssembly.validate(bytes), true);
          return expectProductionTestFail(reg, bytes, ['T1-F02-01', 'T1-F02-02'], 'L2-M7');
        },
      },
      {
        id: 'L2-M8_wrong_ocarina_pitch',
        run: () => {
          const bytes = generateMockWasm({ wrongOcarinaPitch: true });
          assert.equal(WebAssembly.validate(bytes), true);
          return expectProductionTestFail(reg, bytes, ['T1-F29-02'], 'L2-M8');
        },
      },
      {
        id: 'L2-M9_strict_real_rejects_mock_and_missing',
        run: () => {
          const rMock = spawnSync(
            process.execPath,
            [RUN_WASM_CLI, '--tier', '1', '--strict-real', '--wasm', cleanPath],
            { encoding: 'utf-8' },
          );
          assert.equal(rMock.status, 2, `Expected exit 2 rejecting mock under --strict-real, got ${rMock.status}`);
          const mockOut = `${rMock.stdout}\n${rMock.stderr}`;
          assert.ok(
            mockOut.includes('MOCK_BINARY_FORBIDDEN_IN_STRICT_REAL'),
            `Missing MOCK_BINARY_FORBIDDEN_IN_STRICT_REAL diagnostic: ${mockOut}`,
          );

          const missingPath = path.join(tmpDir, 'nonexistent_ocarina.wasm');
          const rMiss = spawnSync(
            process.execPath,
            [RUN_WASM_CLI, '--tier', '1', '--strict-real', '--wasm', missingPath],
            { encoding: 'utf-8' },
          );
          assert.equal(rMiss.status, 2, `Expected exit 2 rejecting missing binary, got ${rMiss.status}`);
          const missOut = `${rMiss.stdout}\n${rMiss.stderr}`;
          assert.ok(missOut.includes('WASM_NOT_FOUND'), `Missing WASM_NOT_FOUND diagnostic: ${missOut}`);
          return 'CLI --strict-real rejected mock (exit=2) & missing binary (exit=2)';
        },
      },
    ];

    for (const mut of mutations) {
      const reason = mut.run();
      console.log(`[L2-RED-PROOF PASS] ${mut.id} -> CAUGHT (${reason.slice(0, 120)})`);
    }

    const elapsed = (performance.now() - tStart).toFixed(1);
    console.log(
      `\nLayer 2 Self-Check COMPLETE: ${greenReport.passed} green + ` +
      `${DEEP_WORLD_MUST_FAIL_IDS.length} deep-world fail-loud + ` +
      `${mutations.length}/9 negative mutations CAUGHT (${elapsed} ms)\n` +
      'Epistemic Tags: mobile_execution=EMULATED audio_review=MEASURED_ONLY_NO_HUMAN_LISTENER motion_review=STILLS_AND_STEPPED_ONLY',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
