# Project: The Legend of Zelda: Ocarina of Time (Clean-Room N64-Style Clone in Blood)

## Overview
A complete, fully playable, clean-room N64-style clone of the original 1998 Nintendo 64 *The Legend of Zelda: Ocarina of Time* (Normal Quest, authentic N64 rules) written 100% in the **Blood programming language (`v0.0.25`)**, featuring a **pure-Blood `320×240` SIMD128 Z-buffered 3D software rasterizer** and **48 kHz 16-voice multi-timbre Ocarina/BGM/3D-SFX synthesizer**, compiled to zero-import freestanding **`wasm32-unknown-unknown` (`--emit cdylib --opt 3`)**, wrapped in a **cross-platform iPhone (iOS Safari) + Android (Chrome) mobile-first N64 Multi-Touch PWA shell** (floating/anchored 360° analog stick, Hold/Toggle Z-Target, color-coded A/B/C/R/L/START cluster, **Auto-Morphing 5-Note Ocarina Pad** + `<dialog>` Song Sheet, iOS/Android Web Audio unlock, Android micro-haptics, `localStorage` + `.osave` persistence), and verified across 3 automated test layers (`blood test` + `pkg/verify`, Node `v22` WASM host, and Python Playwright real **WebKit `iPhone 15 Pro` + Chromium `Pixel 7` Android** E2E suites).

- **Project Root**: `/home/antigravity/ocarina-blood` (strictly isolated from `/home/antigravity/zelda-blood` and `/home/antigravity/mrodgersjs-web/obvious`)
- **Clean-Room IP Guarantee**: Zero ripped Nintendo ROM bytes, zero ripped 3D models/textures, zero ripped audio samples or copyrighted sheet music. All 3D meshes, procedural surface patterns, HUD bitmaps, Ocarina timbre, music compositions, and SFX are 100% original clean-room Blood code.
- **Confirmed Engineering Skills & QA Discipline**:
  - **`DeadInternetStudios/100x-engineer-skill`**: 6-property formal specs (State, Transitions, Preconditions, Postconditions, Invariants, Liveness), mutation checks, Playwright visual proofs, and `/home/antigravity/ocarina-blood/verify/ledger.tsv` (paired with Blood native `blood test` + `pkg/verify`).
  - **`opengamehq/opengame` + `nexu-io/opengame`**: Actively apply installed mobile Safari/Chrome QA, game-feel, audio, capture, and game-gates checklists (located at `/home/antigravity/zelda-blood/.tooling/` once installed by `zelda-blood` M1, without replacing the Blood engine!).
- **Cross-Platform Mobile Delivery**: Published to **GitHub Pages (HTTPS)** under public repo `mrodgersjs-web/ocarina-blood` (`https://mrodgersjs-web.github.io/ocarina-blood/`), strictly relative `./` paths, zero COOP/COEP headers, full PWA installability on both **iPhone (iOS Safari)** and **Android (Chrome)**.

---

## Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│         iPhone (iOS Safari) & Android (Chrome) + Desktop (web/)            │
│  ┌───────────────────┐  ┌─────────────────────────┐  ┌──────────────────┐  │
│  │ Canvas 320×240    │  │ 360° Analog Stick +     │  │ Dual-Path Audio  │  │
│  │ (pixelated 4:3,   │  │ Hold/Toggle Z-Target +  │  │ AudioWorklet /   │  │
│  │ 60Hz ProMotion)   │  │ A/B/C/R/L/START +       │  │ BufferSource +   │  │
│  │                   │  │ Auto-Morph Ocarina Pad  │  │ Android Haptics  │  │
│  └────────▲──────────┘  └────────────┬────────────┘  └────────▲─────────┘  │
│           │ RGBA8888 (307,200 B)     │ u16 btns + (sx, sy)    │ 48kHz f32  │
│           │                          ▼                        │ (800 smp/f)│
│  ┌────────┴───────────────────────────────────────────────────┴─────────┐  │
│  │      wasm-engine.js + persistence.js (localStorage + .osave)         │  │
│  └──────────────────────────▲──────────────────────────┬────────────────┘  │
└─────────────────────────────┼──────────────────────────┼───────────────────┘
                              │ Freestanding WASM32 ABI  │ (0 host imports)
┌─────────────────────────────┴──────────────────────────▼───────────────────┐
│  ocarina_wasm (Blood v0.0.25 cdylib --opt 3, caps: [], ffi: ["ocarina_*"]) │
│  std.hot opaque u64 handle + blood_alloc slice marshaling + ocarina_root   │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  ocarina_core (Pure Blood v0.0.25 library, caps: [], zero Unsafe)          │
│  ├── constants / types / math3d (Vec3, Mat4, Frustum, Collision)           │
│  ├── raster (320×240 SIMD128 Z-buf, Near-Clip, 16px Patterns, Fog, Blit)   │
│  ├── sky_hud (Day/Night Sky, Sun/Moon, N64 HUD, Z-Target Bars, Staff, UI)  │
│  ├── meshes (Clean-room 3D zone/room/Link/Epona/enemy/boss descriptors)    │
│  ├── input / save (4096B "OOTB" v1 IEEE CRC32) / flow (Title/File/Ending)  │
│  ├── player (360° Analog, Roll, Swim/Dive, Climb, Z-Target, Context-A)     │
│  ├── world (21 Overworld Regions Child/Adult, 230s Clock, Lost Woods, NPC) │
│  ├── dungeons (All 12 Dungeons/Temples/Ganon's Castle, Puzzles, Keys, DAG) │
│  ├── items / ocarina (5-Note Flute, Pitch Bend, All 12 Songs + Scarecrow)  │
│  ├── combat / enemies / bosses (All 17+ Bestiary, 8 Minibosses, 10 Bosses) │
│  └── audio (48kHz 16-Voice Wavetable/Flute/Reverb, 16 Tracks, 40 3D SFX)   │
└────────────────────────────────────────────────────────────────────────────┘
```

### Blood `v0.0.25` Architectural Invariants (Mandatory Across All Milestones)
1. **Omit `src` in `package.blood`** (use default root `"."`) so `blood test` auto-discovers `tests/*_tests.blood` cleanly.
2. **Zero top-level mutable globals**: Use `std.hot.try_box_new<Engine>` opaque `u64` handles in `ocarina_wasm` (`try_box_take` + `defer { box_put }`).
3. **1 MiB WASM stack**: NEVER allocate `> 4 KiB` buffers on the stack. Pre-allocate `fb_u32: Vec<u32>` (`307,200` B), `zbuf: Vec<f32>` (`307,200` B), geometry/billboard/alpha pools, and 8192-sample audio reverb buffer on the heap ONCE in `GameState.new(seed)`. Store immutable mesh/font/wavetable ROM tables in `const` `.rodata`.
4. **Zero per-frame heap allocations**: Reuse pools via `.clear()`, hoist `view_of_mut()` slices per pass, index with `u64` (`v[i]`, never `Vec.get(i)`), and verify hot paths via `@budget(max_heap_allocs: 0)` inside native test wrappers ONLY (never on production functions).
5. **128-bit SIMD & `@overflow(wrap)`**: Compile with `--opt 3` (`+simd128`); use `std.simd.f32x4` / `u32x4` / `boolx4` for 4-wide Z-tested scanlines and blits; mark pixel/color/fixed-point/audio-phase helpers `@overflow(wrap)` + `@inline(always)`.
6. **Zero `Unsafe`, zero host imports, zero JS 3D engines**: `caps: []` on `ocarina_core` and `ocarina_wasm`; `WebAssembly.Module.imports(mod).length === 0`; zero Three.js/WebGL substitution.

---

## Code Layout

```
/home/antigravity/ocarina-blood/
├── PROJECT.md                        # Living master spec (Orchestrator owned)
├── TEST_INFRA.md                     # E2E testing plan & infra (E2E Track owned)
├── TEST_READY.md                     # E2E suite completion signal (E2E Track owned)
├── verify/
│   └── ledger.tsv                    # 100x-engineer-skill 12-column verification ledger
├── workspace.blood                   # members: ["ocarina_core", "ocarina_wasm"], toolchain: "0.0.25"
├── scripts/
│   ├── build_wasm.sh                 # --opt 3 build + wasm-validate + Node 0-import/19-export gate (O1)
│   └── serve.sh                      # Local static server with application/wasm MIME (O6)
├── ocarina_core/
│   ├── package.blood                 # caps: [], test_caps: [] (OMIT `src`!)
│   ├── src/
│   │   ├── constants.blood           # Engine, 320×240, physics, 1/16th HP, 48/96 MP, 48kHz constants (O1)
│   │   ├── types.blood               # Shared @derive(Copy, Eq) enums, structs, canonical ZoneId 0..32, GameState (O1)
│   │   ├── math3d.blood              # Vec3, Mat4, bounding-sphere frustum cull, 3D collision queries (O1)
│   │   ├── raster.blood              # Pure-Blood 320×240 SIMD128 Z-buffer, near-clip, 16px patterns, fog, billboards (O1)
│   │   ├── sky_hud.blood             # Day/Night sky/sun/moon, 5×7 font, N64 HUD, Z-target letterbox/reticle, Ocarina staff, Pause UI (O1, expanded O4/O5)
│   │   ├── input.blood               # 16-bit N64 buttons + [-127..127] Y-up stick, edge detect, deadzone (O1)
│   │   ├── save.blood                # 4096-byte "OOTB" v1 3-slot SRAM + std.hash.crc32 (O1)
│   │   ├── flow.blood                # Title flyover, File Select/Copy/Erase/Options, Save/Game Over, Time Skip, Ending (O1)
│   │   ├── game.blood                # Top-level GameState step_frame / render_rgba / drain_audio / telemetry[20] (O1, wired O2–O5)
│   │   ├── player.blood              # 360° analog, auto-jump, roll/bonk, swim/dive/Iron Boots, Hover Boots, climb, grab/push, Z-Target, Context-A, Epona (O2)
│   │   ├── world_data.blood          # All 21 Overworld Regions (Child & Adult), Lost Woods directed graph, 6 Great Fairies, NPCs/Shops/Sidequests (O2)
│   │   ├── world.blood               # Zone transitions, 230s Day/Night clock (flowing vs static), era switching, story event triggers (O2)
│   │   ├── dungeon_data.blood        # All 12 Dungeons/Mini-Dungeons/Temples/Ganon's Castle room graphs, keys, puzzles, items (O3)
│   │   ├── dungeons.blood            # Dungeon doors, Water 3-level switches, Twisted Corridors, Mirror light beams, 6 Sage Barriers, 3:00 Collapse (O3)
│   │   ├── items.blood               # 3 Swords, 3 Shields, Tunics/Boots, 4-Page Pause Subscreen, 24 C-Items, Spells, 4 Bottles (Fairy auto-revive), Upgrades (O4)
│   │   ├── ocarina.blood             # Live 5-Note Ocarina (D/F/A/B/D↑, Z/R, ±2st bend), All 12 Songs + 8-note Scarecrow's Song & world triggers (O4)
│   │   ├── combat.blood              # Weapon damage chart, 1/16th HP, Double Defense, Magic Meter, Shield deflect/burn/absorb, hitstop (O4)
│   │   ├── enemies.blood             # Full Overworld & Dungeon Bestiary (17+ core families & secondary foes) + 8 Minibosses (O4)
│   │   ├── bosses.blood              # All 10 Major Bosses (Gohma..Ganondorf..Ganon P1+P2 Master Sword Final Blow) (O4)
│   │   ├── meshes.blood              # Modular clean-room 3D zone/room/Link/Epona/enemy/boss mesh generators within <=1100 tri/frame budget (O5)
│   │   ├── audio_synth.blood         # 48kHz (800 smp/f) 16-voice wavetable + 31-bit LFSR noise + ADSR + Ocarina flute vibrato + 8192-smp reverb (O5)
│   │   └── audio_scores.blood        # 16 original clean-room music tracks (w/ combat crossfade) + 40 distance-attenuated 3D SFX cues (O5)
│   └── tests/                        # Native `blood test` unit & property test suites (owned per milestone O1–O5)
│       ├── core_raster_tests.blood   # (O1)
│       ├── world_player_tests.blood  # (O2)
│       ├── dungeon_dag_tests.blood   # (O3)
│       ├── ocarina_combat_tests.blood# (O4)
│       └── audio_mesh_tests.blood    # (O5)
├── ocarina_wasm/
│   ├── package.blood                 # caps: [], test_caps: [], deps: [ocarina_core], ffi: Ffi { symbols: ["ocarina_*"] }
│   └── src/abi.blood                 # All 19 ocarina_* exports + std.hot handle + ocarina_root (O1, finalized O5)
├── web/                              # 100% static iPhone Safari + Android Chrome N64 PWA shell (O6; ocarina.wasm built by O1/O5)
│   ├── index.html, styles.css, app.js, wasm-engine.js, input.js, audio.js, audio-worklet.js, persistence.js
│   ├── manifest.webmanifest, sw.js, ocarina.wasm
│   └── icons/{apple-touch-icon-180.png, icon-192.png, icon-512.png, icon-maskable-192.png, icon-maskable-512.png}
└── tests/                            # Opaque-box E2E Testing Track (Ocarina E2E Orchestrator owned; Tier 5 hardened in O7)
    ├── run_e2e.sh                    # Master E2E runner (--tier 1..4|all, --wasm-only, --web-only, --self-check)
    ├── wasm/                         # Node v22 zero-dep WASM host E2E tests (Tiers 1–4 + Tier 5)
    └── e2e/                          # Python Playwright 6-profile WebKit (iPhone 15 Pro) + Chromium (Pixel 7 Android) E2E tests
```

---

## Feature Inventory

Every feature synthesized from `spec_miner_oot_1` (33 groups), `spec_miner_oot_2` (35 groups), and `explorer_oot_3` (Pure-Blood 3D Rasterizer + WASM ABI + Cross-Platform Mobile PWA) is consolidated into **40 complete features** with ZERO unassigned entries.

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Blood `v0.0.25` Workspace & 19-Export Freestanding `ocarina_wasm` ABI | Pure `ocarina_core` + `ocarina_wasm` (`--opt 3`, `caps: []`), zero host imports, `std.hot` opaque handle, `blood_alloc` slices, `ocarina_root`, 16-bit N64 buttons + `[-127..127]` Y-up stick, 20-word telemetry | O1 | oot_3 |
| 2 | Pure-Blood `320×240` SIMD128 Z-Buffered 3D Software Rasterizer | Heap-preallocated `fb_u32` + `zbuf (1/z)`, bounding-sphere frustum cull, stack near-clip (`z>=0.25`), backface cull, `std.simd.f32x4`/`u32x4` 4-wide spans, 16px perspective-correct procedural patterns, directional+hemisphere light, N64 distance fog, sorted translucent pass & 3D billboards | O1 (pipeline), O5 (full meshes) | oot_1, oot_3 |
| 3 | Dynamic Day/Night Sky, Sun/Moon & N64 2D HUD Overlay | 4-keyframe sky/horizon/fog interpolation, sun/moon/stars, 5×7 font, 20-heart quarter meter, 48/96 magic bar, rupees/keys/3:00 timer, blue A-context/green B/yellow C buttons, minimap, Z-target letterbox & Navi reticle, Ocarina staff, boss HP bar | O1 (base), O5 (polish) | oot_2, oot_3 |
| 4 | Deterministic `4096`-Byte 3-Slot Binary SRAM (`"OOTB"` v1 + CRC32) | Fixed 4096B little-endian schema (`16B` header + `3×1356B` slots + `8B` pad + `std.hash.crc32`), atomic load rejecting corrupt/wrong-length/bad-CRC without mutating state, dirty flag | O1 | oot_2, oot_3 |
| 5 | Title Flyover, 3-Slot File Select (Copy/Erase/Options) & Save/Game Over Rules | 3D Hyrule flyover, File Select (Name 1–8 chars, Copy, Erase, Options: Sound 4-mode, Z-Target Switch/Hold, Brightness), Save (`Start→B`), Game Over (`Continue`/`Save&Quit`, +1 death, 3H reload at Link's House / Temple of Time / Dungeon Entry) | O1 | oot_1 |
| 6 | Child Era Arc, Door of Time & Bidirectional Child ↔ Adult Time Travel | Opening cutscene → 3 Spiritual Stones → Castle moat Ocarina of Time + Song of Time → Door of Time → Master Sword 7-Year Time Skip (Light Medallion); bidirectional time travel locked until Forest Temple + Prelude of Light | O1 (state), O2 (triggers) | oot_1 |
| 7 | Adult Era Event Triggers, Light Arrows, Rainbow Bridge & Finale Credits | Nocturne trigger (Forest+Fire+Water entering Kakariko from Hyrule Field), Light Arrows (Shadow+Spirit at Temple of Time), Rainbow Bridge, 3:00 Tower Collapse Escape, Sealing of Ganon, Ending Cutscene & Credits | O1 (flow), O3/O4 (triggers) | oot_1 |
| 8 | 360° Analog Locomotion, Auto-Jump, Ledge Climb & Forward Roll/Bonk | Camera-relative analog walk/run (`12%` deadzone, `<55%` walk / `>=55%` run), slope slide, auto-jump off ledges, ledge hang/climb, forward roll (negates fall damage, shakes trees) + wall bonk recoil | O2 | oot_2 |
| 9 | Swimming, Scale Diving, Iron/Hover Boots, Climbing & Block Grab/Push | Surface swim, Scale dives (`3/6/9 m`), Iron Boots underwater walk + `8s×Hearts` drowning timer (negated by Zora Tunic), Hover Boots `1.5s` air float, ladder/vine climbing, grid block push/pull & lift/throw (Gauntlets/Ruto/pots/Bomb Flowers) | O2 | oot_2 |
| 10 | Follow Camera, First-Person Look (`C-Up`), Z-Targeting & Context-A State Machine | Elastic follow camera, `Z` behind-Link snap, `C-Up` first-person look, Z-Targeting lock-on with **canonical N64 Navi colors (Blue=NPC/Sign, Yellow=Enemy, Green=Secret/Interactable)**, orbital strafe, Side-Hop (`Z+L/R+A`), Backflip (`Z+Down+A`), **Jump Attack (`Z+A` w/ sword)**, 14-tier priority Context-A | O2 | oot_2 |
| 11 | Real-Time `230s` Day/Night Cycle (Flowing vs Static Zones) | Authentic `150s` day / `80s` night clock advancing only in flowing zones (Hyrule Field, Lake Hylia, DMT, Zora's River, Gerudo Valley, Desert Colossus), paused in towns/interiors/dungeons; drawbridge night raise & off-path Stalchildren | O2 | oot_1 |
| 12 | Kokiri Forest, Lost Woods (`R-L-R-L-S-L-R`) & Sacred Forest Meadow | Child/Adult Kokiri (Kokiri Sword, Deku Shield `40R`, Mido gate, Saria's Fairy Ocarina, Adult Deku Tree Sprout); 10-room Lost Woods exact directed graph + Goron/Zora shortcuts; SFM (Child Saria post-Letter, Adult Moblins + Minuet) | O2 | oot_1 |
| 13 | Hyrule Field, Lon Lon Ranch & Epona Horseback Riding | Central 3D hub (Peahats, Night Stalchildren, Adult 10 Big Poes); Lon Lon Ranch (Malon Epona's Song, Super Cuccos, Adult Ingo races & fence jump); Epona summoning, 6 carrots, invulnerable gallop, chasm jump, mounted Bow | O2 | oot_1, oot_2 |
| 14 | Castle Town/Market, Castle Courtyard & Temple of Time | Child Market shops/minigames, Castle stealth (Weird Egg→Cucco→Talon→Zelda's Letter & Lullaby); Adult ruined ReDead Market + Poe Collector + Ganon's Castle lava chasm; Temple of Time sanctuary | O2 | oot_1 |
| 15 | Kakariko Village, Windmill & Graveyard | Cucco Bottle, House of Skulltula (`10/20/30/40/50/100`), DMT Gate (Zelda's Letter), Royal Tomb (Sun's Song), Adult Windmill (Song of Storms) → Child Windmill drains Well, Dampé's Ghost Race (Hookshot) | O2 | oot_1 |
| 16 | Death Mountain Trail, Goron City & Death Mountain Crater | Dodongo's Cavern Bomb Flower entry, Darunia (Goron Bracelet), Adult rolling Goron (Goron Tunic), Crater `8s×Hearts` heat timer, Bolero of Fire, Biggoron summit | O2 | oot_1 |
| 17 | Zora's River, Zora's Domain, Zora's Fountain & Lake Hylia | Waterfall Lullaby, Diving Game (Silver Scale), Ruto's Letter Bottle, King Zora & Jabu-Jabu Fish; Adult Frozen Domain (Blue Fire thaws King Zora → Zora Tunic), Drained→Refilled Lake Hylia + Sunrise Fire Arrows, Scarecrow Bonooru | O2 | oot_1 |
| 18 | Gerudo Valley, Gerudo's Fortress, Haunted Wasteland & Desert Colossus | Broken bridge (Epona/Longshot), 4 Carpenter stealth/fighter rescues (4 Keys → Gerudo Card), River of Sand + Poe Guide (Lens of Truth), Requiem of Spirit | O2 | oot_1 |
| 19 | All 6 Free N64 Great Fairy Fountains & Sidequest Hooks | Magic+Spin (DMT), Din's Fire (Castle), Farore's Wind (Fountain), Double Magic (Crater), Nayru's Love (Colossus), Double Defense (Outside Ganon's Castle); 36 Heart Pieces, 100 Gold Skulltulas, 10 Magic Beans, Mask & Biggoron Trade sequences | O2 (locations), O4 (items/trades) | oot_1, oot_2 |
| 20 | Child Dungeons 1–3 (Deku Tree, Dodongo's Cavern, Jabu-Jabu's Belly) | Complete room graphs, 0 small keys, Slingshot/Bomb Bag/Boomerang, web-burn/2-3-1 Scrubs, Giant Skull bomb eyes, Ruto carry switches & 3 tentacles | O3 | oot_1 |
| 21 | Mini-Dungeons (Ice Cavern, Bottom of the Well, Gerudo's Training Ground) | Ice Cavern (Blue Fire/Red Ice/sliding ice → Iron Boots + Serenade), Bottom of the Well (false walls/pits, 0 required / 3 optional keys → Lens of Truth), GTG (9 keys / 7 min → Ice Arrows) | O3 | oot_1 |
| 22 | Forest Temple (5 Keys) & Fire Temple (8 Keys, 9 Gorons) | Forest: persistent 3D push-block maze, 2 bow-untwisted corridors, 4 Poe Sisters, Fairy Bow; Fire: 9 caged Gorons (8 keys + Boss Key), boulder/fire mazes, Megaton Hammer, no-fall-dmg central pillar drop | O3 | oot_1 |
| 23 | Water Temple (6 N64 Keys — Softlock-Free) | 3 Water Level Triforce crests (Low/Mid/High via Lullaby), hidden Central Pillar floating-block key, Dragon Statue gate, Underground Whirlpool River, Longshot, Dark Link room | O3 | oot_1 |
| 24 | Shadow Temple (5 Keys) & Dual-Era Spirit Temple (5 Keys) | Shadow: Din's Fire entry, Lens false walls/floors, Truth Spinner, Giant Skull, Wind Fan corridor, Ghost Ferry Boat, Hover Boots; Spirit: Child West Wing (Silver Gauntlets) + Adult East Wing (Mirror Shield light puzzles + Goddess face melt) | O3 | oot_1 |
| 25 | Ganon's Castle (6 Sage Barriers, Golden Gauntlets) & Ganon's Tower + 3:00 Collapse | All 6 elemental Barrier Trials (2 Light keys, Golden Gauntlets, anti-softlock arrow/magic pots), 6-floor Tower gauntlet (Dinolfos/Stalfos/Iron Knuckles), 3:00 timed escape w/ Zelda | O3 | oot_1 |
| 26 | Verified Glitchless Solvability DAG & Persistent Multi-Room State | Formally tested acyclic solvability from Kokiri start → Ganon victory (preserving Fire-before-Forest & Spirit-before-Shadow flexibility) + persistent twisted corridors/block maze/water levels | O3 | oot_1 |
| 27 | Swords, Shields, Hearts (1/16th + Double Defense) & Magic Meter (`48`/`96`) | Kokiri (`1`), Master (`2`), Giant's Knife (`4`, breaks after 8 hits → `1`) / Biggoron (`4`), 3-hit combo, Spin/Super Spin, Jump Attack (`2×`), Crouch Stab; Deku (flammable)/Hylian (Child turtle)/Mirror (light+Twinrova, no Octorok reflect); 1/16th HP + Double Defense; 48/96 Magic | O4 | oot_2 |
| 28 | 4-Page Pause Subscreen, 24-Slot Inventory, Goddess Spells & 4 Bottles | Select Item, Equipment, Quest Status, Map pages; Child/Adult age locks; Din's Fire (`6`), Farore's Wind (`6`), Nayru's Love (`12`, 60s); all 18 C-items + 4 Bottles (13 contents incl. Bottled Fairy 100% HP auto-revive!) | O4 | oot_2 |
| 29 | Live 5-Note Playable Ocarina & All 12 Songs + Custom Scarecrow's Song | D Dorian pentatonic (`A=D, CD=F, CR=A, CL=B, CU=D↑` sounded `D5..D6`), `Z` flat, `R` sharp, ±2st stick bend + vibrato; exact recognition & world effects for all 6 Normal Songs + 6 Warp Songs + 8-note Scarecrow's Song | O4 | oot_2 |
| 30 | Overworld & Dungeon Bestiary (17+ Core Families) | Deku Babas/Scrubs, Skulltulas/100 Gold Skulltulas, Keese (Fire/Ice), Stalchildren, Peahats, Octoroks, Dodongos, Lizalfos/Dinolfos, Stalfos (pair revive), Poes/Big Poes, ReDeads/Gibdos (Sun's Song freeze), Wallmasters/Floormasters, Like Likes, Beamos/Armos/Wolfos/Freezard/Bari/Anubis/Bubbles/Moblins | O4 | oot_2 |
| 31 | All 8 Dungeon Minibosses | Lizalfos pairs, Big Octo, White Wolfos, Dead Hand, 4 Poe Sisters (Joelle/Beth/Amy/Meg), Flare Dancer (1-dmg clamp), Dark Link (scales to Max Hearts), Iron Knuckles (`30/40 HP`, armor shatter at half HP) | O4 | oot_1, oot_2 |
| 32 | All 10 Major Bosses (Gohma → Ganondorf → Ganon Final Blow) | Queen Gohma (`10`), King Dodongo (`12`, bomb floor clamp), Barinade (`10`, 3 cycles), Phantom Ganon (`3+24` tennis), Volvagia (`24`), Morpha (`20`), Bongo Bongo (`36`, 21-tap grab/Ice Arrow), Twinrova (`4+24`, 3-element absorb), Ganondorf (`40` tennis + Light Arrow), Ganon (`10+20`, 1-dmg clamp + Master Sword P2 kill lock!) | O4 | oot_1 |
| 33 | Clean-Room 3D Procedural Meshes & World Visual Polish | Modular low-poly 3D meshes (`<= 1,100` visible tris/frame) for Link (Child/Adult + Tunics/Swords/Shields), Epona, all 21 Overworld Regions, all 12 Dungeons/Temples, all Enemies & all 10 Bosses | O5 | oot_1, oot_3 |
| 34 | Clean-Room 48 kHz 16-Voice Blood Audio Synth & Live Ocarina Flute | Zero-alloc 800 smp/frame synth: 8 BGM + 2 Live Ocarina (vibrato + breath envelope) + 6 3D SFX voices, `.rodata` wavetables, 31-bit LFSR noise, ADSR, 8192-sample heap reverb, DC blocker & 12 kHz LPF | O5 | oot_2 |
| 35 | 16 Original Clean-Room Music Tracks & 40 Spatial 3D SFX Cues | Original compositions for Title, File Select, Kokiri, Lost Woods, Hyrule Field Day/Night, Market, Temple of Time, Dungeons, Temples, Enemy-Proximity Combat crossfade, Miniboss, Boss, Ganondorf/Ganon, Fanfares, Credits + 40 3D SFX | O5 | oot_2 |
| 36 | Cross-Platform iPhone Safari & Android Chrome Responsive N64 Viewport | Fixed 60 Hz ProMotion/120Hz-safe timestep loop, `320×240` `4:3` `image-rendering: pixelated`, `100dvh` + `env(safe-area-inset-*)` portrait & landscape non-overlapping layouts tested on `iPhone 15 Pro` (WebKit) & `Pixel 7` + `360×740` (Android Chromium) | O6 | oot_3 |
| 37 | 360° Virtual Analog Stick, Hold/Toggle Z-Target & Multi-Touch N64 Deck | Floating/anchored pointer-captured analog stick (`12%` deadzone, radial unit clamp), Hold & Tap-to-Toggle Z-Target, color-coded A (dynamic context label)/B/C-Left/C-Down/C-Right/C-Up/R/L/START (`>= 44×44` px), Android `contextmenu` suppression, `pointercancel`/`visibilitychange` reset, Keyboard + Web Gamepad API | O6 | oot_3 |
| 38 | Auto-Morphing 5-Note Ocarina Touch Pad & Song Sheet Dialog | Telemetry-driven (`ocarina_active == 1`) tactile 5-note Ocarina pad (`D4/F4/A4/B4/D5` + `Z ♭` + `R ♯` + `B Exit`) inside controller deck (never blocking canvas/staff) + `<dialog>` Song Sheet showing unlocked songs | O6 | oot_3 |
| 39 | Cross-Platform Web Audio Unlock, Dual-Path Streaming & Android Haptics | iOS `navigator.audioSession.type='playback'`, sync first-gesture unlock + `'interrupted'` recovery, `AudioWorklet` (HTTPS) + scheduled `AudioBufferSourceNode` fallback (LAN HTTP), `AnalyserNode`, guarded Android `navigator.vibrate` (buttons + `haptic_pulse` + Stone of Agony!) | O6 | oot_3 |
| 40 | Browser Save Persistence (`.osave`) & Standalone GitHub Pages PWA | `localStorage["ocarina_blood_sram_v1"]` auto-save + corrupt backup + Safari Private Mode resilience, 1-tap `.osave` export/import, `manifest.webmanifest` (`any` + `maskable` icons), `apple-touch-icon-180`, relative `./` `sw.js` zero-COOP/COEP bundle for `https://mrodgersjs-web.github.io/ocarina-blood/` | O6 | oot_3 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| O1 | Workspace, 3D Math, Pure-Blood SIMD128 3D Rasterizer, Flow, 4096B SRAM & 19-Export WASM32 ABI | Create `/home/antigravity/ocarina-blood` Blood workspace (`ocarina_core`, `ocarina_wasm`); verify `wasm-ld`/`wasm-validate` available; implement `constants`, `types` (canonical `ZoneId 0..32`), `math3d`, `raster` (`320×240` SIMD128 Z-buffer, near-clip, 16px patterns, fog, billboards), `sky_hud` (Day/Night sky + N64 HUD + Ocarina staff + Pause UI), `input`, `save` (4096B `"OOTB"` CRC32), `flow` (Title flyover, 3-Slot File Select/Copy/Erase/Options, Game Over/Ending), initial `game` (playable 3D Kokiri/Hyrule starter vista + live audio stub), `ocarina_wasm/src/abi.blood` (all 19 `ocarina_*` exports + `ocarina_root`), `scripts/build_wasm.sh` (`--opt 3`), `verify/ledger.tsv`, and `core_raster_tests.blood` (`@budget(max_heap_allocs: 0)`). | none (uses VM `lld` installed by `zelda-blood` M1 or verifies/installs if absent) | **DONE** (5/5 green Iter 4, `37/37` tests dev/`--release`/`--guard`, `0` lint, `web/ocarina.wasm` `223,879 B` `0` imports `1,523` SIMD128 ops `p99=2.41–2.82ms`, `6/6` `100x` holds, `CLEAN` audit) |
| O2 | Complete 21-Region Overworld (Child & Adult), 3D Locomotion, Z-Targeting, Clock & Epona | Implement `player.blood` (360° analog, auto-jump, ledge climb, roll/bonk, swim/dive, Iron/Hover boots, climb, grab/push, Z-Target with canonical Blue/Yellow/Green Navi + Side-Hop/Backflip/`Z+A` Jump Attack, 14-tier Context-A, Epona), `world_data.blood` & `world.blood` (all 21 regions Child+Adult, 230s flowing/static Day/Night clock, Lost Woods directed graph, 6 free Great Fairies, Hyrule Castle stealth, Kakariko/Windmill/Dampé, Goron/DMC heat timer, Zora/Lake Hylia, Gerudo/Wasteland/Colossus, story triggers & sidequest hooks) + `world_player_tests.blood`. | O1 | IN_PROGRESS (`d41a6b1d4ced0f758cabe1b730430fee`) |
| O3 | All 12 Dungeons, Mini-Dungeons, Temples, Ganon's Castle & Solvability DAG | Implement `dungeon_data.blood` & `dungeons.blood` covering all 3 Child Dungeons, 3 Mini-Dungeons (Ice Cavern, Bottom of the Well, GTG), all 5 Adult Temples (Forest 5k, Fire 8k/9 Gorons, Water 6k softlock-free 3-level, Shadow 5k Lens/Ferry, Spirit 5k dual-era Mirror), Ganon's Castle (6 Sage Barriers + Golden Gauntlets + Tower + 3:00 Collapse Escape), persistent puzzle state, and formal glitchless solvability DAG proofs in `dungeon_dag_tests.blood`. | O2 | PLANNED |
| O4 | Full Combat, Inventory/Subscreen, Playable Ocarina (12 Songs), Bestiary, 8 Minibosses & 10 Bosses | Implement `items.blood`, `ocarina.blood` (live 5-note D Dorian flute + `Z/R`/stick bends + all 12 songs + Scarecrow's Song + triggers), `combat.blood` (3 swords, 3 shields, 1/16th HP, Double Defense, 48/96 Magic, 4 Bottles w/ Fairy auto-revive), `enemies.blood` (17+ families + 8 minibosses), and `bosses.blood` (all 10 bosses incl. Ganondorf Dead Man's Volley + Ganon 1-dmg clamp & Master Sword P2 Final Blow) + `ocarina_combat_tests.blood`. | O3 | PLANNED |
| O5 | Clean-Room 48 kHz 16-Voice Audio Synth, Modular 3D Mesh Library & Final Integration | Implement `meshes.blood` (rich recognizable 3D procedural meshes for Link, Epona, all 21 regions, all 12 dungeons, enemies & all 10 bosses within `<= 1,100` tris/frame), `audio_synth.blood` & `audio_scores.blood` (48 kHz 800 smp/f 16-voice wavetable + live Ocarina flute vibrato + reverb + 16 original music tracks w/ combat crossfade + 40 3D SFX), finalize `game.blood` & `--opt 3` `web/ocarina.wasm` + `audio_mesh_tests.blood` + `@budget(max_heap_allocs: 0)` & frame-time benchmark. | O4 | PLANNED |
| O6 | Cross-Platform iPhone Safari & Android Chrome N64 Multi-Touch PWA Shell | Implement complete static `web/` bundle (`index.html`, `styles.css`, `app.js`, `wasm-engine.js`, `input.js`, `audio.js`, `audio-worklet.js`, `persistence.js`, `manifest.webmanifest`, `sw.js`, `icons/`, `scripts/serve.sh`) with floating/anchored 360° analog stick, Hold/Toggle Z-Target, A/B/C/R/L/START cluster, Auto-Morphing 5-Note Ocarina Pad + Song Sheet `<dialog>`, dual-path audio + iOS `audioSession` + `'interrupted'` recovery, Android `navigator.vibrate` + `contextmenu` guard + `maskable` icons, `localStorage`/`.osave`, Keyboard + Gamepad API. *(Runs in parallel with O2–O5; touches ONLY `web/` and `scripts/serve.sh`.)* | O1 | PLANNED |
| O7 | Final Milestone — E2E Pass (Tiers 1–4) & Tier 5 Adversarial Hardening | Phase 1: Wait for `TEST_READY.md`, run sequential Tier 1 → Tier 2 → Tier 3 → Tier 4 E2E sub-orchestrators across Blood native, Node WASM & Playwright WebKit (`iPhone 15 Pro`) + Chromium (`Pixel 7` Android) until 100% pass. Phase 2: Dedicated Tier 5 white-box adversarial hardening sub-orchestrator (Challenger-initiated) until zero gaps remain. | O5, O6, Ocarina E2E Track (`TEST_READY.md`) | PLANNED |

### Parallel E2E Testing Track (`ocarina-blood`)
| Track | Owner | Scope | Dependencies | Status |
|-------|-------|-------|-------------|--------|
| Ocarina E2E Testing Track | `Ocarina E2E Orchestrator` | Opaque-box, requirement-driven 4-tier E2E test infrastructure (`TEST_INFRA.md`) and full test suites in `tests/` (`tests/wasm/` Node `v22` WASM host + `tests/e2e/` Python Playwright 6-profile `iPhone 15 Pro` WebKit + `Pixel 7` Android Chromium + `360×740` compact + Desktop + `/ocarina-blood/` subpath + 8-mutation `--self-check` + `tests/run_e2e.sh`) covering all 40 features; publishes `TEST_READY.md`. | none (uses locked contracts in `ocarina-blood/PROJECT.md`) | QUEUED_STEP_B (4/4 Explorers + TEST_INFRA + partial tests on disk) |

---

## Interface Contracts (Locked Canonical Tables)

### 1. `ocarina_wasm` ↔ Host WASM32 ABI (`ocarina_wasm/src/abi.blood`)
- **Build**: `blood build ocarina_wasm --emit cdylib --target wasm32-unknown-unknown --opt 3 -o web/ocarina.wasm` (`caps: []`, `ffi: Ffi { symbols: ["ocarina_*"] }`, **0 host imports**).
- **Blood runtime exports**: `memory`, `blood_alloc(bytes, align) -> i32`, `blood_free(ptr, bytes)`, `__blood_last_trap_ptr() -> i32`, optional `__wasm_call_ctors()`.
- **All 19 required `ocarina_*` exports** (all anchored in `ocarina_root`):
  1. `ocarina_abi_version() -> u32` (`1`)
  2. `ocarina_init(seed: u32) -> u64` (opaque `std.hot` handle)
  3. `ocarina_reset(handle: u64, seed: u32, hard: u32) -> u32` (`1`/`0`)
  4. `ocarina_destroy(handle: u64) -> u32` (`1`/`0`)
  5. `ocarina_step_frame(handle: u64, buttons: u32, stick_x: i32, stick_y: i32) -> u32` (returns flags: `b0=ok, b1=save_dirty, b2=audio_ready, b3=ocarina_active, b4=z_target_active, b5=haptic_pulse`)
  6. `ocarina_framebuffer_width() -> u32` (`320`)
  7. `ocarina_framebuffer_height() -> u32` (`240`)
  8. `ocarina_framebuffer_len() -> u32` (`307200`)
  9. `ocarina_render_rgba(handle: u64, mut out_rgba: [u8]) -> u32` (`307200`/`0`)
  10. `ocarina_audio_sample_rate() -> u32` (`48000`)
  11. `ocarina_audio_samples_per_frame() -> u32` (`800`)
  12. `ocarina_drain_audio(handle: u64, mut out_pcm: [f32]) -> u32` (samples written)
  13. `ocarina_save_max_len() -> u32` (`4096`)
  14. `ocarina_save_export(handle: u64, mut out_sram: [u8]) -> u32` (`4096`/`0`)
  15. `ocarina_save_load(handle: u64, sram: [u8]) -> u32` (`1`/`0`)
  16. `ocarina_is_save_dirty(handle: u64) -> u32` (`0`/`1`)
  17. `ocarina_clear_save_dirty(handle: u64) -> u32` (`1`/`0`)
  18. `ocarina_read_telemetry(handle: u64, mut out_u32: [u32]) -> u32` (`20`/`0`)
  19. `ocarina_root(flag: u32) -> u32` (keep-alive anchor for `flag == 0x4F4F_5436u32`)

### 2. Canonical 16-Bit N64 Button Bitmask & Analog Stick
- `0x0001`=A (`D4`), `0x0002`=B (Sword/Exit Ocarina), `0x0004`=Z (Z-Target/Flat), `0x0008`=R (Shield/Sharp), `0x0010`=L (Map/Vibrato), `0x0020`=START, `0x0040`=C-UP (`D5`), `0x0080`=C-DOWN (`F4`), `0x0100`=C-LEFT (`B4`), `0x0200`=C-RIGHT (`A4`), `0x0400`=D-UP, `0x0800`=D-DOWN, `0x1000`=D-LEFT, `0x2000`=D-RIGHT.
- `stick_x`, `stick_y`: signed `[-127..+127]`, `stick_y > 0` = Forward/Up, radial clamp `hypot <= 127`, `12%` deadzone.

### 3. Canonical `zone_id` Table (`telemetry[1]`, `0..=32`)
- **Overworld (`0..=20`)**: `0`=Kokiri Forest, `1`=Lost Woods, `2`=Sacred Forest Meadow, `3`=Hyrule Field, `4`=Lon Lon Ranch, `5`=Castle Town/Market, `6`=Temple of Time, `7`=Hyrule/Ganon's Castle Exterior, `8`=Kakariko Village, `9`=Kakariko Graveyard, `10`=Death Mountain Trail, `11`=Goron City, `12`=Death Mountain Crater, `13`=Zora's River, `14`=Zora's Domain, `15`=Zora's Fountain, `16`=Lake Hylia, `17`=Gerudo Valley, `18`=Gerudo's Fortress, `19`=Haunted Wasteland, `20`=Desert Colossus.
- **Dungeons & Temples (`21..=32`)**: `21`=Great Deku Tree, `22`=Dodongo's Cavern, `23`=Jabu-Jabu's Belly, `24`=Ice Cavern, `25`=Bottom of the Well, `26`=Forest Temple, `27`=Fire Temple, `28`=Water Temple, `29`=Shadow Temple, `30`=Spirit Temple, `31`=Gerudo's Training Ground, `32`=Ganon's Castle / Tower / Ruins.

### 4. Canonical 20-Word Telemetry (`ocarina_read_telemetry`)
- `[0]` `mode` (`0=Title, 1=FileSelect, 2=Playing, 3=PauseSubscreen, 4=DialogueCutscene, 5=OcarinaPlaying, 6=GameOver, 7=VictoryCredits`)
- `[1]` `zone_id` (`0..=32`), `[2]` `era` (`0=Child, 1=Adult`), `[3]` `time_of_day` (`0..=65535`)
- `[4..6]` `link_x_q8, link_y_q8, link_z_q8` (signed `Q24.8` bit-cast `u32`), `[7]` `link_yaw_u16` (`0..=65535`)
- `[8]` `hp_quarters` (`0..=80`), `[9]` `max_hp_quarters` (`12..=80`), `[10]` `magic` (`0..=96`), `[11]` `rupees` (`0..=500`)
- `[12]` `keys` (low byte small keys, `b8=BossKey, b9=Map, b10=Compass`)
- `[13]` `stones_medallions_mask` (`b0=Emerald, b1=Ruby, b2=Sapphire, b3=Light, b4=Forest, b5=Fire, b6=Water, b7=Shadow, b8=Spirit`)
- `[14]` `songs_mask` (`b0=Lullaby, b1=Epona, b2=Saria, b3=Sun, b4=Time, b5=Storms, b6=Minuet, b7=Bolero, b8=Serenade, b9=Nocturne, b10=Requiem, b11=Prelude, b12=Scarecrow`)
- `[15]` `z_target_active` (**Canonical N64 Navi Colors**: `0=Off, 1=FreeSnap, 2=Blue[NPC/Sign], 3=Yellow[Enemy/Boss], 4=Green[Secret/Interactable]`)
- `[16]` `ocarina_active` (`0/1` — drives Web Shell Auto-Morphing `#ocarina-pad`), `[17]` `active_boss_hp`, `[18]` `frame_lo`
- `[19]` `flags` (`b0=save_dirty, b1=on_epona, b2=lens_active, b3=shield_up, b4=sword_swing, b5=double_defense, b6..7=magic_tier, b8..11=a_context_action [0=None,1=Roll,2=Attack,3=Check,4=Speak,5=Open,6=Climb,7=Grab,8=Drop,9=Throw,10=Swim/Dive,11=Mount,12=PutAway], b12=haptic_pulse, b13..15=song_flash_id`)

### 5. Deterministic 4096-Byte SRAM (`"OOTB"` v1) & Web Shell DOM Contract
- **SRAM**: `16B` header (`"OOTB"`, `u16` ver `1`, flags, active slot) + `3 × 1356B` Save Slots + `8B` pad + `4B` IEEE CRC32 (`std.hash.crc32`) at `[4092..4096]`.
- **Web DOM & Hooks (`web/`)**: `#game-canvas` (`320×240`), `#controller-deck` (`data-ocarina-active`), `#stick-zone`/`#stick-puck`, `#btn-z`, `#btn-z-mode`, `#btn-l`, `#btn-r`, `#btn-a` (dynamic label), `#btn-b`, `#btn-start`, `#btn-c-up`/`#btn-c-down`/`#btn-c-left`/`#btn-c-right`, `#ocarina-pad` (`#btn-oca-d4`, `#btn-oca-f4`, `#btn-oca-a4`, `#btn-oca-b4`, `#btn-oca-d5`, `#btn-oca-flat`, `#btn-oca-sharp`, `#btn-oca-exit`), `#btn-song-sheet`, `#song-sheet-dialog`, `#btn-mute`, `#btn-quicksave`, `#btn-save-export`, `#input-save-import`, `#btn-controls-toggle`; `localStorage["ocarina_blood_sram_v1"]` + corrupt backup `"ocarina_blood_sram_corrupt_backup"`; read-only `window.__ocarinaAudioAnalyser` & `window.__ocarinaDebug`.

---

## Authoritative Survey References
- `/home/antigravity/.agents/teamwork/spec_miner_oot_1/handoff.md` — World, Story, Time Travel, All 12 Dungeons, All 10 Bosses, 8 Minibosses, Glitchless DAG & 3D Geometry Budgets
- `/home/antigravity/.agents/teamwork/spec_miner_oot_2/handoff.md` — 3D Locomotion, Z-Targeting, Combat, 4-Page Subscreen, Items, Playable Ocarina & 12 Songs, Bestiary, 4096B SRAM & 48 kHz Synth
- `/home/antigravity/.agents/teamwork/explorer_oot_3/handoff.md` — Pure-Blood SIMD128 320×240 3D Rasterizer, 19-Export `ocarina_*` ABI, Cross-Platform iPhone Safari & Android Chrome N64 PWA & 3-Layer Testing
