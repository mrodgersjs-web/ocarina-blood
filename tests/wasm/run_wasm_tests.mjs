#!/usr/bin/env node
/**
 * Production Layer 2 (Node v22 Zero-Dep WASM Host) E2E Runner.
 *
 * STRICTLY OPAQUE-BOX & FAIL-LOUD:
 * - NEVER imports any self_check_* module.
 * - Defaults to `--strict-real` targeting `<project-root>/web/ocarina.wasm`.
 * - Rejects missing/empty WASM binaries AND rejects any binary carrying the
 *   "ocarina_mock_fixture" custom section under `--strict-real` (exit code 2).
 * - Exits 0 ONLY when executed > 0 && failed === 0 && skipped === 0.
 */
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PROJECT_ROOT } from './lib/constants.mjs';
import { TestRegistry } from './lib/test_registry.mjs';
import { OcarinaWasmHost, WasmLoadError } from './lib/wasm_host.mjs';
import { SessionCheckpointCache } from './lib/world_driver.mjs';

import { registerAreaATests } from './suites/area_a_abi_sram_flow.mjs';
import { registerAreaBTests } from './suites/area_b_raster_hud_meshes.mjs';
import { registerAreaCTests } from './suites/area_c_locomotion_ztarget_epona.mjs';
import { registerAreaDTests } from './suites/area_d_overworld_era_clock.mjs';
import { registerAreaETests } from './suites/area_e_dungeons_dag.mjs';
import { registerAreaFTests } from './suites/area_f_combat_items_ocarina_bosses.mjs';
import { registerAreaGTests } from './suites/area_g_audio_synth_scores.mjs';
import { registerTier3WasmTests } from './suites/tier3_wasm_combinations.mjs';
import { registerTier4WasmTests } from './suites/tier4_wasm_scenarios.mjs';

export function buildWasmRegistry() {
  const reg = new TestRegistry();
  registerAreaATests(reg);
  registerAreaBTests(reg);
  registerAreaCTests(reg);
  registerAreaDTests(reg);
  registerAreaETests(reg);
  registerAreaFTests(reg);
  registerAreaGTests(reg);
  registerTier3WasmTests(reg);
  registerTier4WasmTests(reg);
  return reg;
}

export function parseCliArgs(argv) {
  const opts = {
    tier: 'all',
    wasmPath: null,
    projectRoot: DEFAULT_PROJECT_ROOT,
    strictReal: true,
    list: false,
    json: false,
    feature: null,
    filter: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      opts.help = true;
    } else if (a === '--tier') {
      opts.tier = argv[++i] || '';
      if (!['1', '2', '3', '4', 'all'].includes(opts.tier)) {
        throw new Error(`Invalid --tier "${opts.tier}" (expected 1|2|3|4|all)`);
      }
    } else if (a === '--wasm') {
      opts.wasmPath = argv[++i] || '';
    } else if (a === '--project-root') {
      opts.projectRoot = path.resolve(argv[++i] || '');
    } else if (a === '--strict-real') {
      opts.strictReal = true;
    } else if (a === '--list') {
      opts.list = true;
    } else if (a === '--list-json') {
      opts.list = true;
      opts.json = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--feature') {
      const f = Number(argv[++i]);
      if (!Number.isInteger(f) || f < 1 || f > 40) {
        throw new Error(`Invalid --feature "${f}" (expected integer 1..40)`);
      }
      opts.feature = f;
    } else if (a === '--filter') {
      opts.filter = argv[++i] || '';
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!opts.wasmPath) {
    opts.wasmPath = path.resolve(opts.projectRoot, 'web/ocarina.wasm');
  } else {
    opts.wasmPath = path.resolve(opts.wasmPath);
  }
  return opts;
}

export function runSelectedTests(tests, host) {
  const checkpoints = new SessionCheckpointCache();
  const results = [];
  let passed = 0;
  let failed = 0;
  const startAll = performance.now();

  for (const t of tests) {
    const t0 = performance.now();
    try {
      t.fn({ host, checkpoints });
      const ms = +(performance.now() - t0).toFixed(2);
      passed++;
      results.push({ id: t.id, tier: t.tier, status: 'PASS', ms });
    } catch (err) {
      const ms = +(performance.now() - t0).toFixed(2);
      failed++;
      const reason = err && err.message ? err.message.split('\n')[0] : String(err);
      results.push({ id: t.id, tier: t.tier, status: 'FAIL', ms, reason });
    }
  }
  return {
    layer: 'wasm',
    executed: tests.length,
    passed,
    failed,
    skipped: 0,
    elapsedMs: +(performance.now() - startAll).toFixed(2),
    results,
  };
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[FAIL-LOUD] CLI Error: ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      'Usage: node tests/wasm/run_wasm_tests.mjs [--tier 1|2|3|4|all] [--wasm PATH]\n' +
      '       [--project-root DIR] [--strict-real] [--feature 1..40] [--filter PAT]\n' +
      '       [--list] [--list-json] [--json] [--help]',
    );
    process.exitCode = 0;
    return;
  }

  const reg = buildWasmRegistry();
  const selected = reg.filter({
    tier: opts.tier,
    feature: opts.feature,
    pattern: opts.filter,
  });

  if (opts.list) {
    const summary = reg.summary(selected);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    } else {
      console.log(`Layer 2 (WASM) Registered Tests: ${summary.total}`);
      for (const t of summary.tests) {
        console.log(`  [${t.id}] T${t.tier} F${t.features.join(',')} (${t.area}) — ${t.title}`);
      }
    }
    process.exitCode = 0;
    return;
  }

  if (selected.length === 0) {
    console.error('[FAIL-LOUD] Zero Layer 2 WASM tests matched filter criteria.');
    process.exitCode = 2;
    return;
  }

  let host;
  try {
    host = OcarinaWasmHost.load(opts.wasmPath, { strictReal: opts.strictReal });
  } catch (err) {
    const code = err instanceof WasmLoadError ? err.code : 'LOAD_ERROR';
    console.error(`[FAIL-LOUD] (${code}) ${err.message}`);
    process.exitCode = 2;
    return;
  }

  let report;
  try {
    report = runSelectedTests(selected, host);
  } finally {
    host.dispose();
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const r of report.results) {
      if (r.status === 'PASS') {
        console.log(`PASS ${r.id} (${r.ms} ms)`);
      } else {
        console.log(`FAIL ${r.id} — ${r.reason}`);
      }
    }
    console.log(
      `\nLayer 2 WASM Summary: executed=${report.executed} passed=${report.passed} ` +
      `failed=${report.failed} skipped=${report.skipped} (${report.elapsedMs} ms)\n` +
      'Epistemic Tags: mobile_execution=EMULATED audio_review=MEASURED_ONLY_NO_HUMAN_LISTENER motion_review=STILLS_AND_STEPPED_ONLY',
    );
  }

  process.exitCode = report.executed > 0 && report.failed === 0 && report.skipped === 0 ? 0 : 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
