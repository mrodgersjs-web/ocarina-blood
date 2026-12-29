# Ocarina of Time (`ocarina-blood`) — E2E Testing Infrastructure & 4-Tier Specification (`TEST_INFRA.md`)

- **Owner**: Ocarina E2E Testing Track (`e2e_orch_oot_r1`)
- **Project Root**: `/home/antigravity/ocarina-blood`
- **Authoritative Requirements**:
  - `/home/antigravity/.agents/teamwork/ORIGINAL_REQUEST.md`
  - `/home/antigravity/ocarina-blood/PROJECT.md` (40-Feature Inventory & 5 Locked Interface Contracts)
- **Methodology**: Requirement-driven, **100% opaque-box** 4-Tier E2E Testing + `DeadInternetStudios/100x-engineer-skill` (6 formal properties + mutation red-proofs + Retina visual proofs + `verify/ledger.tsv`) + `opengamehq/opengame` & `nexu-io/opengame` cross-platform mobile Safari/Chrome QA discipline.
- **Target Platforms**: **iPhone (iOS Safari / WebKit `iPhone 15 Pro`)**, **Android (Chrome / Chromium `Pixel 7` & Compact `360×740`)**, and **Desktop (`1280×800`)** — hosted statically at `https://mrodgersjs-web.github.io/ocarina-blood/`.

---

## 1. Verified VM Testing Environment

All runtime tooling was live-verified read-only on this VM (`2026-12-28`):

| Tool / Runtime | Verified Path / Version | Role in E2E Stack |
|---|---|---|
| **Node.js** | `/opt/nvm/current/bin/node` (`v22.23.5`, V8 `12.4`, WASM SIMD128) | Layer 2 zero-dep WASM32 host suite (`tests/wasm/`), `node --check` syntax gate |
| **Python 3** | `/opt/pyenv/shims/python3` (`Python 3.12.16`, pure stdlib — zero `pytest`/`numpy`) | Layer 3 Playwright mobile E2E suite (`tests/e2e/`), `tests/check_coverage.py`, `py_compile` |
| **Playwright** | `1.65.2` (`importlib.metadata.version('playwright')`) | Real headless browser execution across all 6 device profiles |
| **WebKit (iOS)** | `/opt/ms-playwright/webkit-2388/pw_run.sh` (`~0.11 s` launch) | Real WebKit engine emulating `iPhone 15 Pro` Portrait (`393×659`, DPR 3) & Landscape (`852×393`, DPR 3) |
| **Chromium (Android/Desktop)** | `/opt/ms-playwright/chromium-1255/chrome-linux64/chrome` (Chrome 159, `~0.09 s` launch) | Real Chromium engine emulating `Pixel 7` Portrait (`412×839`, DPR 2.625), Landscape (`915×412`, DPR 2.625), Compact Android (`360×740`, DPR 3), and Desktop (`1280×800`, DPR 1) |
| **Pillow (`PIL`)** | `13.0.0` | Retina PNG visual proof dimension/variance auditing (`unique_colors`, `stddev`) & PWA icon PNG verification (`180/192/512`) |
| **Bash** | GNU Bash `5.2.21` | Unified master runner (`tests/run_e2e.sh`) |

### Live-Verified Browser Quirks Engineered Into Layer 3
1. **Chromium 159 Strict Autoplay Policy**: Chrome 159 ignores `--autoplay-policy=user-gesture-required` for Web Audio `AudioContext`; launching Chromium with **`--autoplay-policy=document-user-activation-required`** genuinely enforces `'suspended' → 'running'` on first user gesture (live-verified on `chromium-1255`).
2. **Playwright Device Landscape Overrides**: Built-in `p.devices["iPhone 15 Pro landscape"]` (`734×343`) and `p.devices["Pixel 7 landscape"]` (`863×360`) differ from `PROJECT.md`'s locked `852×393` and `915×412` viewports. Always strip `default_browser_type` from the portrait base preset and explicitly set `viewport` and `screen` to `852×393` (DPR 3) and `915×412` (DPR 2.625).
3. **Pixel 7 Fractional DPR (`2.625`) Rounding**: Retina screenshots measure `1082×2202` (portrait) and `2402×1082` (landscape); assert `abs(actual - round(css * dpr)) <= 1`.
4. **`setPointerCapture` Synthetic Multi-Touch Bridge**: W3C Pointer Events L2 §10.1 throws `NotFoundError` on synthetic JS `PointerEvent`s in both WebKit and Chromium. Layer 3 injects `SYNTHETIC_POINTER_CAPTURE_BRIDGE` strictly for `pointerId >= 1000` in opt-in multi-touch tests while keeping real `locator.tap()` tests 100% unshimmed.

---

## 2. Authoritative Contract Reconciliation (`PROJECT.md` Locks)

All tests enforce `/home/antigravity/ocarina-blood/PROJECT.md` verbatim as single source of truth:

1. **19 `ocarina_*` + 4 Runtime WASM32 Exports, `0` Host Imports**: `memory`, `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`, plus all 19 `ocarina_*` exports (`abi_version=1`, `width=320`, `height=240`, `fb_len=307200`, `sample_rate=48000`, `samples_per_frame=800`, `save_max_len=4096`, `read_telemetry=20`, `root(0x4F4F5436)=0x4F4F5436`). Zero `/home/antigravity` leaked path strings.
2. **Blood `v0.0.25` Slice Wire Convention**: `mut [u8]` passes `(ptr, byte_len)`; `mut [f32]` passes `(ptr, sample_len)`; `mut [u32]` passes `(ptr, word_len)`. Never pass `(0, n > 0)` (which traps `blood_slice_null_ptr`); test undersized slices with a real small `blood_alloc` pointer AND `(0, 0)` empty slice separately. Refresh JS TypedArray views whenever `view.buffer !== memory.buffer`.
3. **16-Bit N64 Button Bitmask & `[-127..+127]` Y-Up Stick**: `0x0001=A, 0x0002=B, 0x0004=Z, 0x0008=R, 0x0010=L, 0x0020=START, 0x0040=C-UP, 0x0080=C-DOWN, 0x0100=C-LEFT, 0x0200=C-RIGHT, 0x0400=D-UP, 0x0800=D-DOWN, 0x1000=D-LEFT, 0x2000=D-RIGHT`; `stick_y > 0` = Forward/Up; `hypot <= 127`; `12%` radial deadzone.
4. **Canonical `zone_id` (`telemetry[1]`)**: `0..=32` (`33` IDs: `0..=20` Overworld, `21..=32` Dungeons/Temples; `32` = Ganon's Castle/Tower/Ruins). Flowing clock zones: `{3, 10, 13, 16, 17, 20}`.
5. **Canonical N64 Navi Colors (`telemetry[15]`)**: `0=Off, 1=FreeSnap, 2=Blue[NPC/Sign], 3=Yellow[Enemy/Boss], 4=Green[Secret/Interactable]`.
6. **`songs_mask` (`telemetry[14]`)**: 13 bits `0..=12` (`0x1FFF`), `b0=Lullaby, b1=Epona, b2=Saria, b3=Sun, b4=Time, b5=Storms, b6=Minuet, b7=Bolero, b8=Serenade, b9=Nocturne, b10=Requiem, b11=Prelude, b12=Scarecrow`.
7. **`a_context_action` (`telemetry[19] b8..11`)**: 13 codes `0..=12` (`0=None..12=PutAway`).
8. **`step_frame` vs `telemetry` Cross-Sync**: Every frame `step.b0 === 1`, `step.b1 === tel[19].b0 === is_save_dirty()`, `step.b3 === tel[16]`, `step.b4 === (tel[15] > 0 ? 1 : 0)`, `step.b5 === ((tel[19] >> 12) & 1)`.
9. **Ocarina DOM IDs vs Sounding Octave**: DOM IDs use written notation `#btn-oca-d4, #btn-oca-f4, #btn-oca-a4, #btn-oca-b4, #btn-oca-d5`; 48 kHz PCM fundamentals sound one octave higher **`D5=587.33, F5=698.46, A5=880.00, B5=987.77, D6=1174.66 Hz`** (`Z = -100c`, `R = +100c`, stick `Y = ±200c`).
10. **Strict Opaque-Box SRAM Envelope**: Assert ONLY locked envelope fields (`len=4096`, `[0..4]="OOTB"`, `[4..6]=u16 LE 1`, slot boundaries `[16/1372/2728/4084]`, `[4084..4092]` pad, `[4092..4096]` IEEE 802.3 CRC32). NEVER forge or patch undocumented offsets inside `[16..4084]`; mutate only live `ocarina_save_export()` snapshots.
11. **Export Extension & Web DOM Contract**: `.osave` download/import (`#btn-save-export`, `#input-save-import`); `localStorage["ocarina_blood_sram_v1"]` & `"ocarina_blood_sram_corrupt_backup"`; read-only `window.__ocarinaAudioAnalyser` & `window.__ocarinaDebug`; all locked Contract #5 IDs (`#game-canvas`, `#controller-deck[data-ocarina-active]`, `#stick-zone`, `#stick-puck`, `#btn-z`, `#btn-z-mode`, `#btn-l`, `#btn-r`, `#btn-a`, `#btn-b`, `#btn-start`, `#btn-c-up/down/left/right`, `#ocarina-pad`, `#btn-oca-*`, `#btn-song-sheet`, `#song-sheet-dialog`, `#btn-mute`, `#btn-quicksave`, `#btn-controls-toggle`).
12. **Boss & Combat Locks**: All 10 major bosses (`Gohma 10, Dodongo 12, Barinade 10, Phantom Ganon 3+24, Volvagia 24, Morpha 20, Bongo Bongo 36, Twinrova 4+24, Ganondorf 40, Ganon 10+20`), Iron Knuckle `30/40 HP`, Jump Attack = `Z+A` (sword drawn).

---

## 3. Directory Layout & Requirement Feature Area Taxonomy

Tests are organized strictly by **8 Requirement Feature Areas (`A`–`H`)** bijecting all 40 features (`F01..F40`) — NEVER mirroring implementation milestones O1–O6:

```text
/home/antigravity/ocarina-blood/tests/
├── run_e2e.sh                              # Unified Master CLI Runner (Layer 2 + Layer 3 + --self-check + fail-loud)
├── check_coverage.py                       # 40-Feature Registry, 6-Property, Anti-Stub & Import-Isolation Auditor
├── wasm/                                   # Layer 2: Node v22 Zero-Dep WASM Host Suite (392 tests: F01..F35 + T3/T4)
│   ├── run_wasm_tests.mjs                  # Production Layer 2 CLI (--tier, --wasm, --strict-real, --list --json, --feature, --filter)
│   ├── self_check_wasm_gen.mjs             # STRICTLY ISOLATED pure-JS 19+4 export WASM32 binary emitter + M1..M8 mutators
│   ├── self_check.mjs                      # STRICTLY ISOLATED Layer 2 --self-check runner (green fixture + M1..M9 red-proofs + deep-world fail-loud proof)
│   ├── lib/
│   │   ├── constants.mjs                   # Locked PROJECT.md Contracts #1..#5 constants & telemetry decoder
│   │   ├── wasm_host.mjs                   # Strict OcarinaWasmHost (0 imports, 19+4 exports, path hygiene, view refresh, trap decode)
│   │   ├── sram_crc32.mjs                  # IEEE 802.3 CRC32 (0xEDB88320) & 4096B "OOTB" v1 verifier/mutators
│   │   ├── fb_metrics.mjs                  # 320×240 RGBA8888 variance, unique colors, SHA-256, 9 HUD/3D ROI analyzers, delta %
│   │   ├── audio_dsp.mjs                   # 48 kHz (800 smp/f) PCM finiteness/DC/RMS, Hann-windowed Goertzel DFT, pitch peak
│   │   ├── world_driver.mjs                # Closed-loop telemetry goal-seeking driver + engine-signed SRAM session checkpoints
│   │   └── test_registry.mjs               # Declarative test registry & unified --list --json serializer
│   └── suites/
│       ├── area_a_abi_sram_flow.mjs        # Area A: F01, F04, F05 (T1: 15, T2: 15)
│       ├── area_b_raster_hud_meshes.mjs    # Area B: F02, F03, F33 (T1: 15, T2: 15)
│       ├── area_c_locomotion_ztarget_epona.mjs # Area C: F08, F09, F10, F13 (T1: 20, T2: 20)
│       ├── area_d_overworld_era_clock.mjs  # Area D: F06, F07, F11, F12, F14..F19 (T1: 50, T2: 50)
│       ├── area_e_dungeons_dag.mjs         # Area E: F20..F26 (T1: 35, T2: 35)
│       ├── area_f_combat_items_ocarina_bosses.mjs # Area F: F27..F32 (T1: 30, T2: 30)
│       ├── area_g_audio_synth_scores.mjs   # Area G: F34, F35 (T1: 10, T2: 10)
│       ├── tier3_wasm_combinations.mjs     # Tier 3 WASM Pairwise Combinations (30 tests: T3-W-01..30)
│       └── tier4_wasm_scenarios.mjs        # Tier 4 WASM End-to-End Scenarios (12 tests: T4-W-01..12)
└── e2e/                                    # Layer 3: Pure Python 3.12 stdlib + Playwright 1.65.2 + PIL (74 tests: F36..F40 + T3/T4)
    ├── __init__.py
    ├── run_e2e_web.py                      # Production Layer 3 CLI (NEVER imports self_check_web_fixture!)
    ├── subpath_server.py                   # Strict /ocarina-blood/ HTTP server (404 outside prefix, explicit MIME, 0 COOP/COEP)
    ├── browser_harness.py                  # 6-profile WebKit/Chromium manager, error/COOP/COEP auditor, 7 opt-in init scripts
    ├── probes.py                           # All 11 Opaque-Box Browser Probe Groups (Contract #5 selectors only)
    ├── sram_png.py                         # Pure-stdlib 4096B "OOTB" CRC32 verifier + PIL Retina/Icon PNG auditor
    ├── ledger.py                           # 12-column verify/ledger.tsv validator & opt-in O7 --record-ledger
    ├── self_check_web_fixture.py           # STRICTLY ISOLATED temp-dir compliant web fixture (wired to real 19-export mock WASM!) + 10 mutations
    └── suites/
        ├── __init__.py                     # Registry loader & filter/execution engine
        ├── area_h_viewport_controls.py     # Area H (Part 1): F36, F37 (T1: 10, T2: 10)
        ├── area_h_ocarina_audio_pwa.py     # Area H (Part 2): F38, F39, F40 (T1: 15, T2: 15)
        ├── tier3_web_combinations.py       # Tier 3 Browser+WASM Pairwise Combinations (14 tests: T3-E-01..14)
        └── tier4_web_scenarios.py          # Tier 4 Cross-Platform Mobile & Desktop Scenarios + 4 Retina PNGs (10 tests: T4-E-01..10)
```

---

## 4. 4-Tier Coverage Summary & Mandatory Thresholds (466 Substantive Tests)

| Tier | Required Floor | Implemented Count | Layer 2 (`tests/wasm/`) | Layer 3 (`tests/e2e/`) | Enforcement Gate |
|---|---:|---:|---:|---:|---|
| **Tier 1 — Feature Coverage** | `>= 200` (`>= 5`/feature × 40) | **`200`** | `175` (`F01..F35`) | `25` (`F36..F40`) | Every `F01..F40` has `>= 5` distinct T1 tests |
| **Tier 2 — Boundary & Corner Cases** | `>= 200` (`>= 5`/feature × 40) | **`200`** | `175` (`F01..F35`) | `25` (`F36..F40`) | Every `F01..F40` has `>= 5` distinct T2 tests |
| **Tier 3 — Cross-Feature Combinations** | `>= 40` | **`44`** | `30` (`T3-W-01..30`) | `14` (`T3-E-01..14`) | Each test covers `>= 2` features; union covers all 40 |
| **Tier 4 — Real-World E2E Scenarios** | `>= 20` | **`22`** | `12` (`T4-W-01..12`) | `10` (`T4-E-01..10`) | Each test covers `>= 3` features + Retina proofs |
| **Grand Total** | **`>= 460`** | **`466`** | **`392`** | **`74`** | Verified programmatically by `tests/check_coverage.py` |

Every test carries 1+ `100x-engineer-skill` formal property tags (`state`, `transition`, `precondition`, `postcondition`, `invariant`, `liveness`), with all 6 properties represented in BOTH Layer 2 and Layer 3.

---

## 5. Layer 3 6-Profile Cross-Platform Mobile Browser Matrix

| # | Profile Key | Engine & Flags | Viewport (CSS px) | DPR | Retina PNG Target (`±1 px`) | Touch / Mobile |
|---|---|---|---:|---:|---|---|
| 1 | `webkit_iphone_portrait` | `webkit` (`iPhone 15 Pro`) | `393×659` | `3` | `1179×1977` | `True / True` |
| 2 | `webkit_iphone_landscape` | `webkit` (`iPhone 15 Pro` base + override) | `852×393` | `3` | `2556×1179` | `True / True` |
| 3 | `chromium_android_portrait` | `chromium` (`Pixel 7`, `--autoplay-policy=document-user-activation-required`) | `412×839` | `2.625` | `1082×2202` | `True / True` |
| 4 | `chromium_android_landscape` | `chromium` (`Pixel 7` base + override, `--autoplay-policy=document-user-activation-required`) | `915×412` | `2.625` | `2402×1082` | `True / True` |
| 5 | `chromium_android_compact` | `chromium` (Pixel 7 UA, compact stress, `--autoplay-policy=document-user-activation-required`) | `360×740` | `3` | `1080×2220` | `True / True` |
| 6 | `chromium_desktop` | `chromium` (`--autoplay-policy=document-user-activation-required`) | `1280×800` | `1` | `1280×800` | `False / False` |

---

## 6. Unified Master Runner (`tests/run_e2e.sh`) & `--self-check` Red-Proof Protocol

### 6.1 CLI Interface
```bash
./tests/run_e2e.sh [--tier 1|2|3|4|all] [--wasm-only | --web-only] \
  [--self-check] [--feature 1..40] [--filter PAT] [--list] [--json] \
  [--project-root DIR] [--artifacts-dir DIR] [--verify-ledger] [--record-ledger] [--help]
```

- **Strict Real-Target Fail-Loud Rule**: Any real run (`--tier 1..4|all`, `--wasm-only`, `--web-only`) strictly targets `<project-root>/web/ocarina.wasm` and `<project-root>/web/index.html`, passes `--strict-real` (which rejects missing files AND rejects any WASM carrying the `"ocarina_mock_fixture"` custom section), and exits with **exit code `2`** and `[FAIL-LOUD]` diagnostic if real artifacts are missing.
- **Zero-Bypass Execution Rule**: Exit code `0` is returned ONLY when `executed > 0 && failed == 0 && skipped == 0`. Every failing test outputs `FAIL <test_id> — <reason>` (`/^FAIL\s+\S/m`).
- **Zero Pollution Rule**: Uses a run-scoped temp directory (`mktemp -d` + `PYTHONPYCACHEPREFIX` + `trap 'rm -rf "$RUN_TMP"' EXIT`) so zero `__pycache__` or temp fixtures are ever left behind in the repository or `/tmp`.

### 6.2 7-Step `--self-check` Pipeline (Isolated Fixture + 19 Negative Mutation Checks!)
1. **Bash Syntax & Permission Check**: `bash -n tests/run_e2e.sh` + `test -x tests/run_e2e.sh`.
2. **Node.js ESM Syntax Check**: `node --check` on every `tests/wasm/**/*.mjs`.
3. **Python Syntax Check**: `py_compile` (with temp `PYTHONPYCACHEPREFIX`) on `tests/check_coverage.py` and every `tests/e2e/**/*.py`.
4. **40-Feature Registry, 6-Property & AST Anti-Stub / Import-Isolation Gate (`tests/check_coverage.py`)**:
   - Invokes both `run_wasm_tests.mjs --list --json` and `run_e2e_web.py --list --json`.
   - Enforces: all 40 features (`>= 5` T1, `>= 5` T2 each), `>= 200` T1, `>= 200` T2, `>= 40` T3 (covering all 40 features), `>= 20` T4, `>= 460` total, unique IDs, all 6 properties in both layers, Python AST + JS source anti-stub checks (rejecting empty/pass-only/tautology/`isSelfCheck` bypasses), and strict import isolation (`self_check_*` NEVER imported by production suites; zero references to `ocarina_core/`, `ocarina_wasm/`, `zelda-blood/`, `obvious/`).
5. **Layer 2 Node `v22` Isolated WASM Self-Check (`tests/wasm/self_check.mjs`)**:
   - Generates genuine 19+4 export pure-JS mock WASM32 binary in `mktemp`.
   - Executes real production WASM tests supported by the mock binary (green baseline across ABI, 320×240 raster, Day/Night sky, 4096B `"OOTB"` CRC32 SRAM, analog locomotion, Z-target, Pause, 5-note Goertzel Ocarina + 12 songs, 48 kHz PCM audio, 1000-frame zero-leak perf).
   - Executes **Deep-World Fail-Loud Proof** (running deep-dungeon/boss tests against the minimal mock WASM and asserting they **FAIL LOUDLY**, proving zero vacuous passes!).
   - Executes **9 Layer 2 Negative Mutation Checks (`L2-M1..M9`)**: injected host import, leaked `/home/antigravity` path, missing export, silent PCM audio, bad SRAM CRC32 accepted, nondeterministic framebuffer, blank framebuffer, wrong Ocarina pitch (`440 Hz` flat), and `--strict-real` rejecting mock & missing binary.
6. **Layer 3 Playwright 6-Profile Isolated Web Self-Check (`tests/e2e/self_check_web_fixture.py`)**:
   - Materializes a compliant Contract #5 static web bundle in `TemporaryDirectory()` powered by the **real 19-export WASM32 binary** from `self_check_wasm_gen.mjs` + PIL-generated `any`/`maskable`/`apple-touch-icon-180` PNGs.
   - Executes **ALL 74 real production Layer 3 Playwright tests** across all 6 browser profiles (WebKit `iPhone 15 Pro` P/L + Chromium `Pixel 7` P/L + `360×740` Compact + Desktop `1280×800`) + 4 Retina visual proof PNG checks (green baseline!).
   - Executes **10 Layer 3 Negative Mutation Checks (`L3-M1..M10`)** proving every regression is caught loudly:
     1. `M1_console_error`: injected console/page error
     2. `M2_small_touch_target`: touch control shrunk `< 44×44` px
     3. `M3_120hz_speed_bug`: raw rAF stepping (`120` steps/s instead of fixed `60 Hz`)
     4. `M4_stuck_analog_pointercancel`: analog stick stuck after `pointercancel`
     5. `M5_root_absolute_wasm_404`: root-absolute `/ocarina.wasm` fetch caught by strict `/ocarina-blood/` 404 server
     6. `M6_silent_audio_bus`: muted/zero audio bus caught by `AnalyserNode` AC-RMS
     7. `M7_corrupt_sram_crc_accepted`: flipped SRAM CRC32 accepted without `corrupt_backup`
     8. `M8_ocarina_pad_missing`: `#ocarina-pad` failing to appear when `ocarina_active == 1`
     9. `M9_overlap_and_blank_canvas`: canvas/control overlap on `360×740` + blank canvas fill
     10. `M10_android_haptics_and_contextmenu`: broken Android `contextmenu` suppression & missing `navigator.vibrate`
7. **Fail-Loud Missing-Artifact Gate**: Invokes `./tests/run_e2e.sh --project-root "$RUN_TMP/empty_root"` under `--wasm-only --tier 1`, `--web-only --tier 1`, and `--tier 1`, asserting ALL THREE exit with code `2` and print `[FAIL-LOUD]`.

---

## 7. O7 Integration & Route Calibration Guarantee

- All 466 behavioral assertions in `tests/wasm/suites/*` and `tests/e2e/suites/*` are **immutable requirements**.
- Navigation heuristics for reaching deep overworld/dungeon rooms in `tests/wasm/lib/world_driver.mjs` are cleanly separated into declarative route hints so Milestone O7 can calibrate 3D waypoint bearings to finalized O2–O4 room layouts WITHOUT ever weakening, skipping, or deleting any behavioral oracle.
- Publication of `/home/antigravity/ocarina-blood/TEST_READY.md` occurs **strictly after** full parallel verification (2 Reviewers = `APPROVE`, 2 Challengers = `PASS`, Forensic Auditor = `CLEAN`).

---

## 8. Applied Local OpenGame QA, Capture, Scene-Audit & Verification Rules

Actively grounded in both locally cloned OpenGame repositories (strictly read-only references; zero implementation files copied or replaced):
- **`opengamehq/opengame`** (`9148a33`, `/home/antigravity/zelda-blood/.tooling/opengamehq/skills/`): `opengame-verification`, `opengame-capture`, `opengame-mobile`, `opengame-quality-bar` (`cheap-tells.md`, `review-prompt.md`, `judges.md`), `opengame-scene-audit`, `opengame-stability`, `opengame-performance` (`measuring.md`), `opengame-retro-3d-stylized` (`check.mjs`), `opengame-retro-cel-shaded` (`proof.mjs`), `opengame-audio` (`qa-without-ears.md`), `opengame-accessibility`, `opengame-front-end`, `opengame-loading`, `opengame-lighting`, `opengame-look`, `opengame-world-physics`, `opengame-game-feel`.
- **`nexu-io/opengame`** (`f4beff7` at `/home/antigravity/zelda-blood/.tooling/nexu-opengame/skills/` & `0c80728` at `/home/antigravity/ocarina-blood/.tooling/nexu-opengame-handbooks/`): `opengame`, `opendesign`, `openmotion-game` (`game-gates.md`, `review-rubric.md`, `game-3c-modules.md`, `game-feel-craft.md`, `game-portrait-minigame.md`, `game-audio.md`, `game-original-remake.md`).

### Concrete Applied Rules Across Layer 2, Layer 3 & Verification Wave
1. **Bare Timing vs Capture Split & Tail-Latency Drift Gates (`opengame-performance`, `opengame-verification`, `opengame-stability`)**:
   - Layer 2 times 1,000 pure `ocarina_step_frame` frames **separate** from framebuffer readback/hashing: `mean <= 12 ms`, `p95 <= 12 ms`, `p99 <= 16.67 ms`, `0` linear memory growth after warmup, and last-third vs first-third frame-time drift `<= max(2 ms, 15%)`.
   - Layer 3 runs 120 Hz fixed-timestep pacing checks in a bare run with zero `page.screenshot()` readback during the timing window.
2. **4-Persona Seeded Careless-Player Fuzzer (`opengame-stability`, `nexu/game-portrait-minigame.md`)**:
   - Deterministic seeded fuzz pass across 4 personas (`idle`, `masher`, `edge_sweeper`, `hesitant`) verifying 0 WASM traps, 0 NaN PCM, bounded memory, and valid `zone_id in 0..32` & finite telemetry.
3. **3D Scene-Audit, Retro Stylized Readability & Photosensitive Flash Cap (`opengame-scene-audit`, `opengame-retro-3d-stylized/check.mjs`, `opengame-retro-cel-shaded/proof.mjs`, `opengame-lighting`, `opengame-accessibility`)**:
   - `tests/wasm/lib/fb_metrics.mjs` computes BT.709 luma (`p50`, `p95`), `crushedBlackRatio` (`max(r,g,b) < 20`), `nearWhiteRatio` (`min(r,g,b) >= 250`, daylight `< 5%`), `meanChroma`, `edgesRatio`, 12-bin hue histogram, camera-in-solid guard (never all-black 3D with HUD drawn), stepped-clock A-B-A motion flicker (`< 0.5%` HUD-masked pixel reversals), and normal-play frame-to-frame mean luma step `<= 0.045` (WCAG flash cap `<= 3 Hz`).
4. **Audio QA-Without-Ears DSP Gates (`opengame-audio/qa-without-ears.md`, `nexu/game-audio.md`)**:
   - `tests/wasm/lib/audio_dsp.mjs` enforces zero NaN/Inf/out-of-range, `|dcOffset| < 0.02`, zero sustained clip runs (`>= 64` consecutive samples at `|s| >= 0.99`), peak headroom `<= 0.98`, cross-frame 800-sample seam continuity (`|s[800]-s[799]| < 0.35`), and audible energy in the phone/laptop speaker band (`200 Hz – 6 kHz`).
   - Layer 3 verifies measured mute attenuation (`AnalyserNode` AC-RMS `< 0.0005`), `'suspended'` + `'interrupted'` recovery, `navigator.audioSession.type = 'playback'` spy, and single-instance non-stacked BGM across in-page restarts.
5. **No `backdrop-filter: blur()` Over Canvas on iOS (`opengame-mobile`, `opengame-front-end`)**:
   - Layer 3 verifies every visible overlay intersecting `#game-canvas` (including Ocarina pad, Song Sheet `<dialog>`, menus) has `backdropFilter === 'none'` and `webkitBackdropFilter === 'none'` (plus negative mutation `M11_ios_backdrop_blur_over_canvas`!).
6. **Capture Manifest, Build SHA-256 Receipt, 1s-After-Play Capture & Quarantine (`opengame-capture`, `opengame-verification`)**:
   - `subpath_server.py` sends `Cache-Control: no-store` and `application/wasm`.
   - Captured Retina PNGs emit companion `capture_manifest.json` stamped with `wasm_sha256`, `index_sha256`, profile, viewport, DPR, live telemetry (`mode`, `zone_id`, `hp`, `ocarina_active`, `frame_count`), luma/variance stats, and `emulated: true`. Cold-load → real Play tap → wait 1s → composited DOM+canvas capture is validated; blank/black (`mean_luma < 2/255`), low-variance, or wrong-mode captures are quarantined & failed automatically.
7. **Peak-Density DOM Text-Clip Audit, Off-Canvas Pointer Release & Injected Fault Matrix (`opengame-front-end`, `opengame-mobile`, `opengame-stability`, `opengame-accessibility`, `nexu/game-3c-modules.md`)**:
   - Checks zero clipped/overflowing text (`scrollWidth <= clientWidth + 1`, `scrollHeight <= clientHeight + 1`) & zero control overlap under peak HUD density, `4:3` canvas aspect ratio, `pointerup` off-canvas/over-overlay + `lostpointercapture`/`touchcancel`/`blur`/`visibilitychange` full input reset, `prefers-reduced-motion: reduce`, keyboard-only menu navigation, zero starter residue (`TODO`/`lorem`/`undefined`/`NaN`), zero `eval`/`new Function`/`document.write`, and injected faults (`SecurityError`/`QuotaExceededError` blocked `localStorage`, 503 WASM fetch error UI, rapid rotation/resize recovery, 2nd run without duplicate rAF/audio loops).
8. **Mandatory Epistemic Honesty & Verification Wave Discipline (`opengame-quality-bar`, `opengame-verification`, `nexu/review-rubric.md`)**:
   - Every test report, Verification Wave handoff, and `TEST_READY.md` MUST explicitly tag:
     * `mobile_execution=EMULATED` (Playwright WebKit `iPhone 15 Pro` & Chromium `Pixel 7` — physical iPhone & Android hardware validation remains an explicit final user sign-off item)
     * `audio_review=MEASURED_ONLY_NO_HUMAN_LISTENER` (DSP + `AnalyserNode` verified; human listening remains separate)
     * `motion_review=STILLS_AND_STEPPED_ONLY`
   - Verification Wave Reviewers grade independently (`OBSERVED PASS` / `OBSERVED FAIL` / `UNVERIFIED` / `N/A`), audit applicable items from the 19 Cheap Tells (`opengame-quality-bar/references/cheap-tells.md`), and perform the 90-second cold-start Stranger Walkthrough.
