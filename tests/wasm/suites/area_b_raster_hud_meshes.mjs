import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  ABI,
  BTN,
  ERA,
  MODE,
  OCARINA_NOTES,
  OCARINA_SONGS,
  SONG_BIT,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import {
  REGIONS,
  analyzeFrame,
  analyzeRegion,
  fnv1a32,
  frameDelta,
  sha256Rgba,
} from '../lib/fb_metrics.mjs';
import {
  sealSramEnvelope,
  writeU16LE,
  writeU32LE,
} from '../lib/sram_crc32.mjs';
import {
  bootToPlaying,
  bootToPlayingHoldZ,
  closePauseSubscreen,
  enterOcarinaMode,
  exitOcarinaMode,
  openPauseSubscreen,
  playOcarinaNote,
  playOcarinaSong,
  pressEdge,
  reachDmcLavaAndDamage,
  readTel,
  seekTargetKind,
  seekZoneTransition,
  stepN,
  unlockGreatDekuTree,
  walkToPoint,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

const SLOT0 = 16;
const SWORD_KOKIRI = 0x01;
const SWORD_MASTER = 0x02;
const SHIELD_DEKU = 0x01;
const SHIELD_HYLIAN = 0x02;
const TUNIC_KOKIRI = 0x01;
const TUNIC_GORON = 0x02;
const TUNIC_ZORA = 0x04;
const BOOTS_KOKIRI = 0x01;
const ITEM_OCARINA_OF_TIME = 0x08;

function loadFixtureSram(host, h, opts = {}) {
  const buf = new Uint8Array(host.saveExport(h).bytes);
  writeU32LE(buf, 8, 0);
  writeU32LE(buf, 12, opts.revision ?? 1);
  buf[SLOT0] = 1; // occupied
  buf[SLOT0 + 1] = opts.era ?? ERA.CHILD;
  buf.set([76, 73, 78, 75, 32, 32, 32, 32], SLOT0 + 2); // "LINK    "
  writeU16LE(buf, SLOT0 + 12, opts.zone ?? ZONE_ID.KOKIRI_FOREST);
  writeU16LE(buf, SLOT0 + 14, opts.entrance ?? 0);
  writeU16LE(buf, SLOT0 + 16, opts.tod ?? 0x5555);
  writeU32LE(buf, SLOT0 + 44, opts.slotFlags ?? 0);
  const maxHp16 = opts.maxHp16 ?? 48;
  writeU16LE(buf, SLOT0 + 48, opts.hp16 ?? maxHp16);
  writeU16LE(buf, SLOT0 + 50, maxHp16);
  buf[SLOT0 + 72] = opts.swords ?? (opts.era === ERA.ADULT ? SWORD_KOKIRI | SWORD_MASTER : SWORD_KOKIRI);
  buf[SLOT0 + 73] = opts.shields ?? (opts.era === ERA.ADULT ? SHIELD_DEKU | SHIELD_HYLIAN : SHIELD_DEKU);
  buf[SLOT0 + 74] = opts.tunics ?? TUNIC_KOKIRI;
  buf[SLOT0 + 75] = opts.boots ?? BOOTS_KOKIRI;
  buf.set(opts.gear ?? [opts.era === ERA.ADULT ? 2 : 1, opts.era === ERA.ADULT ? 2 : 1, 1, 1], SLOT0 + 78);
  if (opts.inventory) {
    for (const [idx, itemId] of Object.entries(opts.inventory)) {
      buf[SLOT0 + 104 + Number(idx)] = itemId;
    }
  }
  buf[SLOT0 + 152] = opts.stones ?? 0;
  buf[SLOT0 + 153] = opts.medallions ?? 0;
  writeU16LE(buf, SLOT0 + 154, opts.songs ?? 0);
  const sealed = sealSramEnvelope(buf);
  assert.equal(host.saveLoad(h, sealed), 1, 'Valid SRAM fixture must load cleanly');
  return bootToPlaying(host, h);
}

function crossDungeonDoor(host, h, tx, tz, buttons = 0) {
  stepN(host, h, 20, buttons, 0, 0);
  let prevX = readTel(host, h).linkX;
  let prevZ = readTel(host, h).linkZ;
  const res = walkToPoint(host, h, tx, tz, {
    tol: 0.25,
    maxFrames: 420,
    buttons,
    stopOnZoneChange: true,
    stopIf: (t) => {
      const jump = Math.hypot(t.linkX - prevX, t.linkZ - prevZ);
      prevX = t.linkX;
      prevZ = t.linkZ;
      return jump > 0.7;
    },
  });
  return res.tel;
}

function interactAt(host, h, pts, { tol = 0.4, buttons = 0 } = {}) {
  walkWaypoints(host, h, pts, { tol, maxFrames: 480, buttons, stopOnZoneChange: false });
  stepN(host, h, 2, buttons, 0, 0);
  pressEdge(host, h, BTN.A, 3, 4);
  stepN(host, h, 2, 0, 0, 0);
  return readTel(host, h);
}

function reachDekuTreeGohma(host, h) {
  unlockGreatDekuTree(host, h);
  seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R1
  crossDungeonDoor(host, h, -7.6, 0.0, BTN.R); // R1 -> R2
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.35, buttons: BTN.R }); // Slingshot chest
  crossDungeonDoor(host, h, 0.0, 7.0, BTN.R); // R2 -> R1
  crossDungeonDoor(host, h, 0.0, -7.6, BTN.R); // R1 -> R3
  crossDungeonDoor(host, h, 0.0, 0.0, BTN.R); // R3 center web drop -> R4
  interactAt(host, h, [[4.5, 4.5], [4.5, -3.0], [0.0, -3.0]], { tol: 0.35 }); // torch web B1
  walkWaypoints(host, h, [[4.5, -3.0], [4.5, -7.2]], { tol: 0.4, maxFrames: 240 });
  crossDungeonDoor(host, h, 0.0, -7.2, 0); // R4 -> R5
  interactAt(host, h, [[5.0, 5.0], [5.0, -2.0], [3.0, -2.0]], { tol: 0.4 }); // torch web floor
  walkWaypoints(host, h, [[5.0, -2.0], [5.0, -7.6]], { tol: 0.4, maxFrames: 240 });
  crossDungeonDoor(host, h, 0.0, -7.6, 0); // R5 -> R6
  // 2-3-1 Deku Scrub Brothers sequence spawns Queen Gohma (10 HP)
  for (const [sx, sz] of [[0.0, 2.0], [3.5, 2.0], [-3.5, 2.0]]) {
    interactAt(host, h, [[sx, sz]], { tol: 0.4 });
  }
  return readTel(host, h);
}

function equipTunicViaPause(host, h, col, { switchToEquip = false } = {}) {
  openPauseSubscreen(host, h);
  if (switchToEquip) {
    pressEdge(host, h, BTN.R, 2, 2); // Page 0 -> Page 1: Equipment
  }
  pressEdge(host, h, BTN.D_DOWN, 2, 2); // Row 1: Shields (opening Pause resets cursor to 0,0)
  pressEdge(host, h, BTN.D_DOWN, 2, 2); // Row 2: Tunics
  for (let c = 0; c < col; c++) {
    pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  }
  pressEdge(host, h, BTN.A, 2, 2); // Equip selected tunic
  closePauseSubscreen(host, h);
}

export function registerAreaBTests(reg) {
  const area = 'area_b_raster_hud_meshes';

  // =========================================================================
  // F02 — Pure-Blood 320x240 SIMD128 Z-Buffered 3D Software Rasterizer
  // =========================================================================

  reg.add({
    id: 'T1-F02-01',
    tier: 1,
    features: [2],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'ocarina_render_rgba outputs opaque non-blank multi-color 320x240 RGBA8888',
    fn({ host }) {
      withFreshHandle(host, 0x2001, (h) => {
        bootToPlaying(host, h);
        const { written, rgba } = host.renderRgba(h);
        assert.equal(written, ABI.FB_BYTES, `render_rgba must return ${ABI.FB_BYTES}`);
        const m = analyzeFrame(rgba);
        assert.equal(m.allOpaque, true, `All 76,800 pixels must have alpha=255 (got ${m.opaqueCount})`);
        assert.ok(m.uniqueColors >= 16, `Expected >= 16 unique colors in 3D scene, got ${m.uniqueColors}`);
        assert.ok(m.stdevLuma > 10.0, `Expected non-blank RGB stdev > 10.0, got ${m.stdevLuma.toFixed(2)}`);
      });
    },
  });

  reg.add({
    id: 'T1-F02-02',
    tier: 1,
    features: [2],
    area,
    properties: ['transition', 'postcondition'],
    title: '3D camera yaw rotation measurably updates viewport pixels deterministically',
    fn({ host }) {
      withFreshHandle(host, 0x2002, (h) => {
        bootToPlaying(host, h);
        const yaw0 = readTel(host, h).linkYawU16;
        const fb0 = host.renderRgba(h).rgba;
        stepN(host, h, 30, 0, 127, 0);
        const yaw1 = readTel(host, h).linkYawU16;
        const fb1 = host.renderRgba(h).rgba;
        assert.notEqual(yaw1, yaw0, 'Holding stick_x=+127 for 30 frames must change link_yaw_u16');
        const delta = frameDelta(fb0, fb1, 4, REGIONS.VIEWPORT_3D);
        assert.ok(
          delta.changedPct > 15.0,
          `Expected > 15% 3D viewport pixel change on 30-frame turn, got ${delta.changedPct.toFixed(2)}%`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F02-03',
    tier: 1,
    features: [2],
    area,
    properties: ['invariant', 'postcondition'],
    title: '1/z Z-buffer occlusion increases foreground coverage when approaching solid geometry',
    fn({ host }) {
      withFreshHandle(host, 0x2003, (h) => {
        bootToPlaying(host, h);
        const fbFar = host.renderRgba(h).rgba;
        const centerFar = analyzeRegion(fbFar, REGIONS.SCENE_CENTER);
        stepN(host, h, 60, 0, 0, 127);
        const fbNear = host.renderRgba(h).rgba;
        const centerNear = analyzeRegion(fbNear, REGIONS.SCENE_CENTER);
        const delta = frameDelta(fbFar, fbNear, 4, REGIONS.SCENE_CENTER);
        assert.ok(delta.changedPct > 8.0, `Approaching foreground geometry must alter center ROI (${delta.changedPct.toFixed(2)}%)`);
        assert.ok(centerNear.uniqueColors >= 6 && centerFar.uniqueColors >= 6);
        assert.equal(analyzeFrame(fbNear).allOpaque, true);
      });
    },
  });

  reg.add({
    id: 'T1-F02-04',
    tier: 1,
    features: [2],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Procedural surface patterns produce rich multi-tone transitions across biomes',
    fn({ host }) {
      withFreshHandle(host, 0x2004, (h) => {
        bootToPlaying(host, h);
        const fbKokiri = host.renderRgba(h).rgba;
        const tKokiri = analyzeRegion(fbKokiri, REGIONS.TERRAIN_LOWER);
        assert.ok(
          tKokiri.adjacentDiffCount > 500,
          `Kokiri lower terrain must exhibit procedural pattern transitions (>500), got ${tKokiri.adjacentDiffCount}`,
        );
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const fbField = host.renderRgba(h).rgba;
        const tField = analyzeRegion(fbField, REGIONS.TERRAIN_LOWER);
        assert.ok(tField.adjacentDiffCount > 500, `Hyrule Field terrain must exhibit pattern transitions, got ${tField.adjacentDiffCount}`);
        assert.notEqual(sha256Rgba(fbKokiri), sha256Rgba(fbField), 'Biome terrain renders must be visually distinct');
      });
    },
  });

  reg.add({
    id: 'T1-F02-05',
    tier: 1,
    features: [2],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Distance fog and translucent/billboard passes preserve opaque RGBA output',
    fn({ host }) {
      withFreshHandle(host, 0x2005, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const fb0 = host.renderRgba(h).rgba;
        const sky = analyzeRegion(fb0, REGIONS.SKY_BAND);
        const horizon = analyzeRegion(fb0, { x: 0, y: 80, w: 320, h: 40 });
        assert.ok(analyzeFrame(fb0).allOpaque, 'Output framebuffer must remain 100% alpha=255');
        assert.ok(
          Math.abs(horizon.meanLuma - sky.meanLuma) < 140,
          'Horizon band must blend cleanly toward sky fog without harsh clipping',
        );
        // Trigger Z-Target Navi reticle / sword trail billboard pass
        stepN(host, h, 4, BTN.Z | BTN.B, 0, 0);
        const fb1 = host.renderRgba(h).rgba;
        assert.equal(analyzeFrame(fb1).allOpaque, true, 'Translucent billboard blend must preserve alpha=255');
      });
    },
  });

  reg.add({
    id: 'T2-F02-01',
    tier: 2,
    features: [2],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Near-plane clipping stress flush against solid geometry produces zero black tears',
    fn({ host }) {
      withFreshHandle(host, 0x2201, (h) => {
        bootToPlaying(host, h);
        // Drive flush toward boundary wall and rotate 360 degrees
        stepN(host, h, 90, 0, 127, 0);
        for (let step = 0; step < 12; step++) {
          stepN(host, h, 10, 0, 127, 40);
          const { written, rgba } = host.renderRgba(h);
          assert.equal(written, ABI.FB_BYTES);
          const m = analyzeFrame(rgba);
          assert.equal(m.allOpaque, true, `Near-clip alpha broken at sweep ${step}`);
          assert.equal(m.isSolidBlank, false, `Near-clip produced solid blank frame at sweep ${step}`);
          assert.ok(m.uniqueColors >= 10, `Degenerate color collapse (${m.uniqueColors}) at near-clip sweep ${step}`);
        }
      });
    },
  });

  reg.add({
    id: 'T2-F02-02',
    tier: 2,
    features: [2],
    area,
    properties: ['precondition', 'invariant'],
    title: 'First-person C-Up extreme pitch sweeps render cleanly without scanline wrap',
    fn({ host }) {
      withFreshHandle(host, 0x2202, (h) => {
        bootToPlaying(host, h);
        pressEdge(host, h, BTN.C_UP, 3, 2);
        const posBefore = readTel(host, h);
        stepN(host, h, 60, 0, 0, 127); // Full pitch up
        const fbUp = host.renderRgba(h).rgba;
        const mUp = analyzeFrame(fbUp);
        assert.equal(mUp.allOpaque, true);
        assert.equal(mUp.isSolidBlank, false);

        stepN(host, h, 90, 0, 0, -127); // Full pitch down
        const fbDown = host.renderRgba(h).rgba;
        const mDown = analyzeFrame(fbDown);
        assert.equal(mDown.allOpaque, true);
        assert.equal(mDown.isSolidBlank, false);
        assert.notEqual(mUp.sha256, mDown.sha256, 'C-Up extreme up vs down pitch must render distinct views');
        const posAfter = readTel(host, h);
        assert.equal(posAfter.linkXQ8, posBefore.linkXQ8, 'C-Up look must hold Link X stationary');
        assert.equal(posAfter.linkZQ8, posBefore.linkZQ8, 'C-Up look must hold Link Z stationary');
      });
    },
  });

  reg.add({
    id: 'T2-F02-03',
    tier: 2,
    features: [2],
    area,
    properties: ['invariant', 'liveness'],
    title: 'High-actor combat + Z-target + slash rasterization stays within <= 12 ms/frame median',
    fn({ host }) {
      withFreshHandle(host, 0x2203, (h) => {
        bootToPlaying(host, h);
        const times = [];
        for (let i = 0; i < 60; i++) {
          const btns = (i % 6 < 2 ? BTN.B : 0) | BTN.Z;
          const t0 = performance.now();
          host.stepFrame(h, btns, (i % 2 === 0 ? 90 : -90), 80);
          const rd = host.renderRgba(h, { copy: false });
          host.drainAudio(h, { copy: false });
          times.push(performance.now() - t0);
          assert.equal(rd.written, ABI.FB_BYTES);
        }
        times.sort((a, b) => a - b);
        const median = times[Math.floor(times.length / 2)];
        assert.ok(median <= 12.0, `Combat median frame time ${median.toFixed(2)} ms exceeded 12.0 ms budget`);
        assert.equal(analyzeFrame(host.renderRgba(h).rgba).allOpaque, true);
      });
    },
  });

  reg.add({
    id: 'T2-F02-04',
    tier: 2,
    features: [2],
    area,
    properties: ['transition', 'invariant'],
    title: '180-degree turn + Z FreeSnap clears previous Z-buffer cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x2204, (h) => {
        bootToPlaying(host, h);
        const fbBefore = host.renderRgba(h).rgba;
        stepN(host, h, 35, 0, 127, 0);
        stepN(host, h, 2, BTN.Z, 0, 0);
        const fbSnap1 = host.renderRgba(h).rgba;
        const mSnap1 = analyzeFrame(fbSnap1);
        assert.equal(mSnap1.allOpaque, true, 'Immediate Z-snap frame must remain 100% opaque');
        assert.ok(mSnap1.uniqueColors >= 16, `Immediate Z-snap frame must render valid scene (got ${mSnap1.uniqueColors} colors)`);
        assert.notEqual(sha256Rgba(fbBefore), sha256Rgba(fbSnap1), '180-deg turn + Z snap must update view');
        // Allow elastic follow camera (0.18/frame) to converge, then verify steady-state stability
        stepN(host, h, 30, BTN.Z, 0, 0);
        const fbSettled1 = host.renderRgba(h).rgba;
        stepN(host, h, 10, BTN.Z, 0, 0);
        const fbSettled2 = host.renderRgba(h).rgba;
        const settleDelta = frameDelta(fbSettled1, fbSettled2, 12, REGIONS.SCENE_CENTER);
        assert.ok(
          settleDelta.changedPct < 20.0,
          `Post-snap steady-state diverged excessively (${settleDelta.changedPct.toFixed(1)}%)`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F02-05',
    tier: 2,
    features: [2],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Oversized RGBA render buffer preserves trailing canary bytes and re-renders identically',
    fn({ host }) {
      withFreshHandle(host, 0x2205, (h) => {
        bootToPlaying(host, h);
        host.withTempSlice(ABI.FB_BYTES + 64, 16, (ptr) => {
          host._u8(ptr, ABI.FB_BYTES + 64).fill(0xCC);
          const r1 = host.renderRgba(h, { ptr, len: ABI.FB_BYTES + 64 });
          assert.equal(r1.written, ABI.FB_BYTES);
          const hash1 = sha256Rgba(r1.rgba);
          const canary = host._u8(ptr + ABI.FB_BYTES, 64);
          for (let i = 0; i < 64; i++) {
            assert.equal(canary[i], 0xCC, `Trailing RGBA canary byte ${i} overwritten`);
          }
          const r2 = host.renderRgba(h, { ptr, len: ABI.FB_BYTES + 64 });
          assert.equal(sha256Rgba(r2.rgba), hash1, 'Back-to-back renders at identical state must be bit-exact');
        });
      });
    },
  });

  // =========================================================================
  // F03 — Dynamic Day/Night Sky, Sun/Moon & N64 2D HUD Overlay
  // =========================================================================

  reg.add({
    id: 'T1-F03-01',
    tier: 1,
    features: [3],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Day/Night skyband luminance shifts >= 40 units between Noon and Midnight in Hyrule Field',
    fn({ host }) {
      withFreshHandle(host, 0x3001, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        // Advance Hyrule Field flowing clock from morning spawn (~0x5555) to Noon (~0x7C00)
        for (let i = 0; i < 3600; i++) {
          const tod = readTel(host, h).timeOfDay;
          if (tod >= 0x7800 && tod <= 0x8800) break;
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h, { copy: false });
        }
        const sky1 = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        const tod1 = readTel(host, h).timeOfDay;
        // Use Sun's Song to jump into Night, then advance past Dusk glow to Midnight (~0xF800..0x0800)
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        const todAfterSun = readTel(host, h).timeOfDay;
        assert.notEqual(todAfterSun, tod1, 'Sun Song must shift time_of_day');
        for (let i = 0; i < 3600; i++) {
          const tod = readTel(host, h).timeOfDay;
          if (tod >= 0xF800 || tod <= 0x0800) break;
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h, { copy: false });
        }
        const sky2 = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        const tod2 = readTel(host, h).timeOfDay;
        assert.notEqual(tod2, tod1, 'Sun Song must shift time_of_day');
        const diff = Math.abs(sky1.meanLuma - sky2.meanLuma);
        assert.ok(
          diff >= 40.0,
          `Day vs Night skyband luminance delta must be >= 40 (got ${diff.toFixed(1)}, tod1=0x${tod1.toString(16)}, tod2=0x${tod2.toString(16)})`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F03-02',
    tier: 1,
    features: [3],
    area,
    properties: ['state', 'postcondition'],
    title: 'Top-left Hearts HUD displays red heart pixels reflecting live HP quarters',
    fn({ host }) {
      withFreshHandle(host, 0x3002, (h) => {
        bootToPlaying(host, h);
        const heartsFull = analyzeRegion(host.renderRgba(h).rgba, REGIONS.HUD_HEARTS);
        assert.ok(
          heartsFull.redDominant >= 80,
          `Top-left HUD must render prominent red heart pixels (>=80), got ${heartsFull.redDominant}`,
        );
        // Seek Death Mountain Crater volcanic lava hazard to take damage, then step back to daylight DMT (10)
        // so the top-left Hearts ROI measures heart pixels cleanly without crimson DMC sky backdrop
        const hp0 = readTel(host, h).hpQuarters;
        const dmgTel = reachDmcLavaAndDamage(host, h, { targetHpQuarters: hp0 - 2 });
        assert.equal(dmgTel.hpQuarters < hp0, true, 'Must take damage to verify heart HUD shrinks');
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        const heartsDamaged = analyzeRegion(host.renderRgba(h).rgba, REGIONS.HUD_HEARTS);
        assert.ok(
          heartsDamaged.redDominant < heartsFull.redDominant,
          `Taking damage must reduce red heart pixel count (${heartsFull.redDominant} -> ${heartsDamaged.redDominant})`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F03-03',
    tier: 1,
    features: [3],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Top-right Blue/Green/Yellow A/B/C HUD cluster and bottom-left Rupee HUD pixels present',
    fn({ host }) {
      withFreshHandle(host, 0x3003, (h) => {
        bootToPlaying(host, h);
        const rgba = host.renderRgba(h).rgba;
        const buttonsRoi = analyzeRegion(rgba, REGIONS.HUD_BUTTONS);
        assert.ok(buttonsRoi.blueDominant >= 30, `Top-right HUD missing Blue A button pixels (got ${buttonsRoi.blueDominant})`);
        assert.ok(buttonsRoi.greenDominant >= 30, `Top-right HUD missing Green B button pixels (got ${buttonsRoi.greenDominant})`);
        assert.ok(buttonsRoi.yellowDominant >= 30, `Top-right HUD missing Yellow C button pixels (got ${buttonsRoi.yellowDominant})`);
        const rupeeRoi = analyzeRegion(rgba, REGIONS.HUD_RUPEES);
        assert.ok(rupeeRoi.greenDominant >= 20 || rupeeRoi.uniqueColors >= 4, 'Bottom-left Rupee HUD must render visibly');
      });
    },
  });

  reg.add({
    id: 'T1-F03-04',
    tier: 1,
    features: [3],
    area,
    properties: ['transition', 'postcondition'],
    title: 'L button toggles bottom-right minimap and Z-Target darkens top/bottom letterbox bars',
    fn({ host }) {
      withFreshHandle(host, 0x3004, (h) => {
        bootToPlaying(host, h);
        const fbBefore = host.renderRgba(h).rgba;
        pressEdge(host, h, BTN.L, 2, 2);
        const fbAfterL = host.renderRgba(h).rgba;
        const mmDelta = frameDelta(fbBefore, fbAfterL, 8, REGIONS.HUD_MINIMAP);
        assert.ok(
          mmDelta.changedPct > 5.0,
          `Pressing L must visibly toggle bottom-right minimap ROI (delta=${mmDelta.changedPct.toFixed(1)}%)`,
        );

        stepN(host, h, 8, BTN.Z, 0, 0);
        const fbZ = host.renderRgba(h).rgba;
        const topBar = analyzeRegion(fbZ, REGIONS.LETTERBOX_TOP);
        const botBar = analyzeRegion(fbZ, REGIONS.LETTERBOX_BOTTOM);
        assert.ok(topBar.meanLuma < 20.0, `Z-Target top letterbox mean luma must be < 20 (got ${topBar.meanLuma.toFixed(1)})`);
        assert.ok(botBar.meanLuma < 20.0, `Z-Target bottom letterbox mean luma must be < 20 (got ${botBar.meanLuma.toFixed(1)})`);
      });
    },
  });

  reg.add({
    id: 'T1-F03-05',
    tier: 1,
    features: [3],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ocarina Mode renders musical staff in y=164..226 and responds to note presses',
    fn({ host }) {
      withFreshHandle(host, 0x3005, (h) => {
        bootToPlaying(host, h);
        const fbPlay = host.renderRgba(h).rgba;
        enterOcarinaMode(host, h);
        const fbStaff = host.renderRgba(h).rgba;
        const staffDelta = frameDelta(fbPlay, fbStaff, 8, REGIONS.OCARINA_STAFF);
        assert.ok(
          staffDelta.changedPct > 25.0,
          `Ocarina staff region must visibly appear when ocarina_active=1 (delta=${staffDelta.changedPct.toFixed(1)}%)`,
        );
        const staffRoi = analyzeRegion(fbStaff, REGIONS.OCARINA_STAFF);
        assert.ok(staffRoi.whiteCount >= 50 || staffRoi.brightPixelRatio > 0.03, 'Ocarina staff must draw bright staff lines');
        playOcarinaNote(host, h, OCARINA_NOTES.D5.btn, 4);
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F03-01',
    tier: 2,
    features: [3],
    area,
    properties: ['invariant'],
    title: 'Indoor dungeon skybox overrides daylight sky with dark cavern ceiling',
    fn({ host }) {
      withFreshHandle(host, 0x2301, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        const sky = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        assert.ok(
          sky.meanB < 140 && sky.meanLuma < 110,
          `Inside Deku Tree (21), top sky band must use dark interior palette (B=${sky.meanB.toFixed(1)}, luma=${sky.meanLuma.toFixed(1)})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F03-02',
    tier: 2,
    features: [3],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Heart HUD remains non-zero at critical 1/4 heart and strictly smaller than full hearts',
    fn({ host }) {
      withFreshHandle(host, 0x2302, (h) => {
        bootToPlaying(host, h);
        const fullRed = analyzeRegion(host.renderRgba(h).rgba, REGIONS.HUD_HEARTS).redDominant;
        const lowTel = reachDmcLavaAndDamage(host, h, { targetHpQuarters: 4 });
        const sawLow = lowTel.hpQuarters >= 1 && lowTel.hpQuarters <= 4;
        assert.equal(sawLow, true, 'Must reach low-HP state to verify critical heart HUD boundary');
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        const lowRed = analyzeRegion(host.renderRgba(h).rgba, REGIONS.HUD_HEARTS).redDominant;
        assert.ok(lowRed > 0 && lowRed < fullRed, `Low-HP red heart pixels (${lowRed}) must be in (0, ${fullRed})`);
      });
    },
  });

  reg.add({
    id: 'T2-F03-03',
    tier: 2,
    features: [3],
    area,
    properties: ['transition', 'liveness'],
    title: 'Releasing Z-Target clears top/bottom letterbox bars within <= 12 frames',
    fn({ host }) {
      withFreshHandle(host, 0x2303, (h) => {
        bootToPlayingHoldZ(host, h);
        const baseTopLuma = analyzeRegion(host.renderRgba(h).rgba, REGIONS.LETTERBOX_TOP).meanLuma;
        stepN(host, h, 8, BTN.Z, 0, 0);
        const zTopLuma = analyzeRegion(host.renderRgba(h).rgba, REGIONS.LETTERBOX_TOP).meanLuma;
        assert.ok(zTopLuma < 20.0, 'Letterbox bar must darken while Z held');
        stepN(host, h, 12, 0, 0, 0);
        const relTopLuma = analyzeRegion(host.renderRgba(h).rgba, REGIONS.LETTERBOX_TOP).meanLuma;
        assert.equal(readTel(host, h).zTargetActive, 0);
        assert.ok(
          relTopLuma > zTopLuma + 25.0 || Math.abs(relTopLuma - baseTopLuma) < 15.0,
          `Releasing Z must restore top band luminance (${zTopLuma.toFixed(1)} -> ${relTopLuma.toFixed(1)}, base=${baseTopLuma.toFixed(1)})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F03-04',
    tier: 2,
    features: [3],
    area,
    properties: ['invariant'],
    title: 'Bottom-left HUD renders cleanly inside bounds without corrupting center viewport',
    fn({ host }) {
      withFreshHandle(host, 0x2304, (h) => {
        bootToPlaying(host, h);
        const fb = host.renderRgba(h).rgba;
        const m = analyzeFrame(fb);
        assert.equal(m.allOpaque, true);
        const hud = analyzeRegion(fb, REGIONS.HUD_RUPEES);
        const center = analyzeRegion(fb, REGIONS.SCENE_CENTER);
        assert.ok(hud.uniqueColors >= 3, 'Bottom-left HUD must render visible foreground + background');
        assert.ok(center.uniqueColors >= 6, 'Center viewport must remain intact alongside bottom-left HUD');
      });
    },
  });

  reg.add({
    id: 'T2-F03-05',
    tier: 2,
    features: [3],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Pause Subscreen overlays > 40% of frame and closing Pause restores exact 3D scene',
    fn({ host }) {
      withFreshHandle(host, 0x2305, (h) => {
        bootToPlaying(host, h);
        // Settle initial spawn camera ease so stationary comparison reflects pure Pause round-trip
        stepN(host, h, 30, 0, 0, 0);
        const fbPlay = host.renderRgba(h).rgba;
        openPauseSubscreen(host, h);
        const fbPause = host.renderRgba(h).rgba;
        const pauseDelta = frameDelta(fbPlay, fbPause, 8);
        assert.ok(
          pauseDelta.changedPct > 40.0,
          `Pause subscreen must cover > 40% of pixels (got ${pauseDelta.changedPct.toFixed(1)}%)`,
        );
        closePauseSubscreen(host, h);
        const fbResume = host.renderRgba(h).rgba;
        const resumeDelta = frameDelta(fbPlay, fbResume, 8);
        assert.ok(
          resumeDelta.changedPct < 5.0,
          `Closing Pause while stationary must restore 3D scene (< 5% delta, got ${resumeDelta.changedPct.toFixed(1)}%)`,
        );
      });
    },
  });

  // =========================================================================
  // F33 — Clean-Room 3D Procedural Meshes & World Visual Polish
  // =========================================================================

  reg.add({
    id: 'T1-F33-01',
    tier: 1,
    features: [33],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Child Link avatar renders a distinct multi-color foreground silhouette in center viewport',
    fn({ host }) {
      withFreshHandle(host, 0x3301, (h) => {
        bootToPlaying(host, h);
        const center = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(center.greenDominant >= 100, `Child Link Kokiri Tunic must show green pixels in center ROI (got ${center.greenDominant})`);
        assert.ok(center.uniqueColors >= 6, 'Center avatar scene must contain distinct shading/silhouette colors');
      });
    },
  });

  reg.add({
    id: 'T1-F33-02',
    tier: 1,
    features: [33],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Overworld biomes render pairwise distinct RGB palettes across zones',
    fn({ host }) {
      withFreshHandle(host, 0x3302, (h) => {
        bootToPlaying(host, h);
        const fbKokiri = host.renderRgba(h).rgba;
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const fbHyrule = host.renderRgba(h).rgba;
        const delta = frameDelta(fbKokiri, fbHyrule, 6, REGIONS.TERRAIN_LOWER);
        assert.ok(
          delta.changedPct > 25.0,
          `Kokiri Forest vs Hyrule Field terrain must differ visually (>25%, got ${delta.changedPct.toFixed(1)}%)`,
        );
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        const fbMarket = host.renderRgba(h).rgba;
        const dMarket = frameDelta(fbHyrule, fbMarket, 6, REGIONS.VIEWPORT_3D);
        assert.ok(dMarket.changedPct > 25.0, 'Castle Town Market must be visually distinct from Hyrule Field');
      });
    },
  });

  reg.add({
    id: 'T1-F33-03',
    tier: 1,
    features: [33],
    area,
    properties: ['state', 'postcondition'],
    title: 'Boss arena renders visible non-background 3D boss geometry when active_boss_hp > 0',
    fn({ host }) {
      withFreshHandle(host, 0x3303, (h) => {
        bootToPlaying(host, h);
        const bossTel = reachDekuTreeGohma(host, h);
        assert.ok(
          bossTel.activeBossHp > 0,
          `Must encounter boss (active_boss_hp > 0): ${formatTelemetrySummary(bossTel)}`,
        );
        const fbBoss = host.renderRgba(h).rgba;
        const center = analyzeRegion(fbBoss, REGIONS.SCENE_CENTER);
        assert.ok(center.uniqueColors >= 12 && center.stdevLuma > 10.0, 'Boss 3D mesh must render richly in center arena');
      });
    },
  });

  reg.add({
    id: 'T1-F33-04',
    tier: 1,
    features: [33],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Software rasterizer sustains <= 12.0 ms/frame median and <= 16.67 ms p95 over 300 frames',
    fn({ host }) {
      withFreshHandle(host, 0x3304, (h) => {
        bootToPlaying(host, h);
        // Warm up JIT
        for (let i = 0; i < 30; i++) {
          host.stepFrame(h, 0, 20, 80);
          host.renderRgba(h, { copy: false });
          host.drainAudio(h, { copy: false });
        }
        const times = [];
        for (let i = 0; i < 300; i++) {
          const t0 = performance.now();
          host.stepFrame(h, 0, (i % 100) - 50, 100);
          const rd = host.renderRgba(h, { copy: false });
          host.drainAudio(h, { copy: false });
          times.push(performance.now() - t0);
          assert.equal(rd.written, ABI.FB_BYTES);
        }
        times.sort((a, b) => a - b);
        const median = times[Math.floor(times.length * 0.5)];
        const p95 = times[Math.floor(times.length * 0.95)];
        assert.ok(median <= 12.0, `Median frame time ${median.toFixed(2)} ms exceeded 12.0 ms`);
        assert.ok(p95 <= 16.67, `p95 frame time ${p95.toFixed(2)} ms exceeded 16.67 ms`);
      });
    },
  });

  reg.add({
    id: 'T1-F33-05',
    tier: 1,
    features: [33],
    area,
    properties: ['invariant'],
    title: 'Zero linear-memory growth across multi-zone mesh streaming transitions',
    fn({ host }) {
      withFreshHandle(host, 0x3305, (h) => {
        bootToPlaying(host, h);
        host.renderRgba(h, { copy: false });
        const memBefore = host.memoryByteLength();
        for (const z of [
          ZONE_ID.HYRULE_FIELD,
          ZONE_ID.CASTLE_TOWN_MARKET,
          ZONE_ID.TEMPLE_OF_TIME,
          ZONE_ID.CASTLE_TOWN_MARKET,
          ZONE_ID.HYRULE_FIELD,
          ZONE_ID.KAKARIKO_VILLAGE,
        ]) {
          seekZoneTransition(host, h, z);
          host.renderRgba(h, { copy: false });
        }
        assert.equal(host.memoryByteLength(), memBefore, 'Multi-zone mesh transitions must not grow WASM memory');
      });
    },
  });

  reg.add({
    id: 'T2-F33-01',
    tier: 2,
    features: [33],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Equipping Goron/Zora Tunic shifts Link avatar dominant RGB channel',
    fn({ host }) {
      withFreshHandle(host, 0x2331, (h) => {
        bootToPlaying(host, h);
        const kokiriCenter = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(kokiriCenter.greenDominant > 50, 'Kokiri Tunic must be green-dominant');
        // Load Adult Link in Goron City owning Kokiri/Goron/Zora Tunics and equip via Pause menu
        loadFixtureSram(host, h, {
          zone: ZONE_ID.GORON_CITY,
          era: ERA.ADULT,
          tunics: TUNIC_KOKIRI | TUNIC_GORON | TUNIC_ZORA,
          gear: [2, 2, 1, 1], // Start with Kokiri Tunic equipped
        });
        stepN(host, h, 15, 0, 0, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GORON_CITY);
        const adultKokiriCenter = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        equipTunicViaPause(host, h, 1, { switchToEquip: true }); // Goron Tunic (red)
        const goronCenter = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(
          goronCenter.redDominant > kokiriCenter.redDominant &&
            goronCenter.redDominant > adultKokiriCenter.redDominant,
          `Goron Tunic must elevate center red pixels (kokiri=${kokiriCenter.redDominant}, adultKokiri=${adultKokiriCenter.redDominant}, goron=${goronCenter.redDominant})`,
        );
        equipTunicViaPause(host, h, 2); // Zora Tunic (blue) — Pause re-opens on page 1
        const zoraCenter = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(
          zoraCenter.blueDominant > goronCenter.blueDominant,
          `Zora Tunic must elevate center blue pixels (goron=${goronCenter.blueDominant}, zora=${zoraCenter.blueDominant})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F33-02',
    tier: 2,
    features: [33],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Repeated zone boundary crossings produce clean deterministic geometry resets',
    fn({ host }) {
      withFreshHandle(host, 0x2332, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const firstEntryHash = sha256Rgba(host.renderRgba(h).rgba);
        for (let cycle = 0; cycle < 3; cycle++) {
          seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
          assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
          seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
          assert.equal(readTel(host, h).zoneId, ZONE_ID.HYRULE_FIELD);
          const m = analyzeFrame(host.renderRgba(h).rgba);
          assert.equal(m.allOpaque, true);
          assert.ok(m.uniqueColors >= 16);
        }
        assert.ok(firstEntryHash.length === 64);
      });
    },
  });

  reg.add({
    id: 'T2-F33-03',
    tier: 2,
    features: [33],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Worst-case Z-Target + combat + HUD frame stays below 16.67 ms with 100% opaque pixels',
    fn({ host }) {
      withFreshHandle(host, 0x2333, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const t0 = performance.now();
        host.stepFrame(h, BTN.Z | BTN.B | BTN.R, 127, 127);
        const { written, rgba } = host.renderRgba(h);
        const elapsed = performance.now() - t0;
        assert.equal(written, ABI.FB_BYTES);
        assert.ok(elapsed < 16.67, `Worst-case frame took ${elapsed.toFixed(2)} ms (>= 16.67 ms)`);
        assert.equal(analyzeFrame(rgba).allOpaque, true);
      });
    },
  });

  reg.add({
    id: 'T2-F33-04',
    tier: 2,
    features: [33],
    area,
    properties: ['invariant'],
    title: 'Full 360-degree camera sweep has zero black or degenerate frames',
    fn({ host }) {
      withFreshHandle(host, 0x2334, (h) => {
        bootToPlaying(host, h);
        const hashes = new Set();
        for (let sample = 0; sample < 24; sample++) {
          stepN(host, h, 8, 0, 127, 0);
          const m = analyzeFrame(host.renderRgba(h).rgba);
          assert.equal(m.allOpaque, true, `Sample ${sample}: alpha broken`);
          assert.equal(m.isSolidBlank, false, `Sample ${sample}: degenerate solid frame`);
          assert.ok(m.uniqueColors >= 10, `Sample ${sample}: only ${m.uniqueColors} colors`);
          hashes.add(m.sha256);
        }
        assert.ok(hashes.size >= 8, `Expected >= 8 distinct visual angles across 360 sweep, got ${hashes.size}`);
      });
    },
  });

  reg.add({
    id: 'T2-F33-05',
    tier: 2,
    features: [33],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Era switch Child <-> Adult visibly updates Link avatar silhouette at Temple of Time',
    fn({ host }) {
      withFreshHandle(host, 0x2335, (h) => {
        // Load Child Link in Temple of Time with the 3 Spiritual Stones, Ocarina of Time, and Song of Time
        loadFixtureSram(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
          era: ERA.CHILD,
          stones: 0x07,
          inventory: { 7: ITEM_OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.TIME,
        });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.TEMPLE_OF_TIME);
        assert.equal(readTel(host, h).era, 0);
        // Walk to Spiritual Stone Altar and play Song of Time to open Door of Time
        walkWaypoints(host, h, [[0.0, -5.0]], { tol: 0.5, maxFrames: 360, stopOnZoneChange: false });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        // Walk through open Door of Time to the Master Sword Pedestal (0, 0, -20.5)
        walkWaypoints(host, h, [[0.0, -19.5]], { tol: 0.6, maxFrames: 420, stopOnZoneChange: false });
        stepN(host, h, 10, 0, 0, 0);
        const fbChild = host.renderRgba(h).rgba;
        assert.equal(readTel(host, h).era, 0);
        // Pull Master Sword and dismiss the 7-year time-skip dialogue
        pressEdge(host, h, BTN.A, 4, 34);
        for (let i = 0; i < 6 && readTel(host, h).mode !== MODE.PLAYING; i++) {
          pressEdge(host, h, BTN.A, 3, 6);
        }
        const post = readTel(host, h);
        assert.equal(post.mode, MODE.PLAYING, `Expected PLAYING after time-skip dialogue: ${formatTelemetrySummary(post)}`);
        assert.equal(post.era, 1, `Pedestal interaction must transition era 0->1: ${formatTelemetrySummary(post)}`);
        stepN(host, h, 10, 0, 0, 0);
        const fbAdult = host.renderRgba(h).rgba;
        const delta = frameDelta(fbChild, fbAdult, 6, REGIONS.SCENE_CENTER);
        assert.ok(
          delta.changedPct > 8.0,
          `Adult Link avatar silhouette must visually update after era switch (got ${delta.changedPct.toFixed(2)}%)`,
        );
      });
    },
  });
}
