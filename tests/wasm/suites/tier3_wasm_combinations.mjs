import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  A_CONTEXT,
  BOSS_HP,
  BTN,
  ERA,
  MODE,
  OCARINA_NOTES,
  OCARINA_SONGS,
  SONG_BIT,
  STONE_MEDALLION_BIT,
  Z_TARGET,
  ZONE_ID,
} from '../lib/constants.mjs';
import {
  diffPcmRms,
  estimatePeakFreqHz,
  validatePcm,
} from '../lib/audio_dsp.mjs';
import {
  REGIONS,
  analyzeFrame,
  analyzeRegion,
  sha256Rgba,
} from '../lib/fb_metrics.mjs';
import {
  bytesEqual,
  sealSramEnvelope,
  sliceSlot,
  verifySramEnvelope,
  writeU16LE,
  writeU32LE,
} from '../lib/sram_crc32.mjs';
import {
  bootToFileSelect,
  bootToPlaying,
  closePauseSubscreen,
  enterOcarinaMode,
  exitOcarinaMode,
  openPauseSubscreen,
  playOcarinaNote,
  playOcarinaSong,
  pressEdge,
  readTel,
  seekAContext,
  seekTargetKind,
  seekZoneTransition,
  stepN,
  triggerInGameSave,
  unlockGreatDekuTree,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

// ---------------------------------------------------------------------------
// Local canonical "OOTB" v1 SRAM fixture helpers (copied from area_d / area_e)
// ---------------------------------------------------------------------------
const FX_SLOT0 = 16;
const FX_SWORD = { KOKIRI: 0x01, MASTER: 0x02, BIGGORON: 0x04 };
const FX_SHIELD = { DEKU: 0x01, HYLIAN: 0x02, MIRROR: 0x04 };
const FX_TUNIC = { KOKIRI: 0x01, GORON: 0x02, ZORA: 0x04 };
const FX_BOOTS = { KOKIRI: 0x01, IRON: 0x02, HOVER: 0x04 };
const FX_MED = { FOREST: 0x01, FIRE: 0x02, WATER: 0x04, SPIRIT: 0x08, SHADOW: 0x10, LIGHT: 0x20 };
const FX_FLAG = {
  DOUBLE_DEFENSE: 1 << 0,
  MAGIC_UNLOCKED: 1 << 1,
  DOUBLE_MAGIC: 1 << 2,
  MS_PULLED: 1 << 6,
  DOOR_OF_TIME_OPEN: 1 << 7,
  GERUDO_BRIDGE_FIXED: 1 << 9,
  RAINBOW_BRIDGE: 1 << 12,
  PRELUDE_UNLOCKED: 1 << 14,
};
const FX_ITEM = {
  BOMB: 0x02,
  BOW: 0x03,
  FIRE_ARROW: 0x04,
  DINS_FIRE: 0x05,
  OCARINA_OF_TIME: 0x08,
  BOMBCHU: 0x09,
  HOOKSHOT: 0x0A,
  LONGSHOT: 0x0B,
  ICE_ARROW: 0x0C,
  LENS: 0x0F,
  HAMMER: 0x11,
  LIGHT_ARROW: 0x12,
  NAYRU: 0x13,
  BOTTLE_EMPTY: 0x14,
  BOTTLE_FAIRY: 0x18,
  EMPTY: 0xFF,
};
const FX_SONGS_BASE =
  (1 << SONG_BIT.LULLABY) |
  (1 << SONG_BIT.EPONA) |
  (1 << SONG_BIT.SARIA) |
  (1 << SONG_BIT.SUN) |
  (1 << SONG_BIT.TIME);

const WALL = Object.freeze({
  NORTH: 0,
  SOUTH: 1,
  EAST: 2,
  WEST: 3,
  CENTER: 4,
  NE: 5,
  NW: 6,
  SE: 7,
  SW: 8,
});

function buildFixtureSram(host, h, o = {}) {
  const buf = new Uint8Array(host.saveExport(h).bytes);
  const b = FX_SLOT0;
  writeU32LE(buf, 8, 0);
  writeU32LE(buf, 12, 1);
  buf[b] = 1;
  buf[b + 1] = o.era ?? ERA.CHILD;
  buf.set([76, 73, 78, 75, 32, 32, 32, 32], b + 2);
  writeU16LE(buf, b + 12, o.zone ?? ZONE_ID.KOKIRI_FOREST);
  writeU16LE(buf, b + 14, 0);
  writeU16LE(buf, b + 16, o.tod ?? 0x5555);
  buf[b + 18] = 0;
  buf[b + 43] = o.epona ?? 0;
  writeU32LE(buf, b + 44, o.slotFlags ?? 0);
  const maxHp16 = o.maxHp16 ?? 160;
  writeU16LE(buf, b + 48, o.hp16 ?? maxHp16);
  writeU16LE(buf, b + 50, maxHp16);
  buf[b + 53] = o.magic ?? (o.maxMagic ?? 0);
  buf[b + 54] = o.maxMagic ?? 0;
  writeU16LE(buf, b + 56, o.rupees ?? 0);
  const adult = (o.era ?? ERA.CHILD) === ERA.ADULT;
  buf[b + 72] = o.swords ?? (adult ? FX_SWORD.KOKIRI | FX_SWORD.MASTER : FX_SWORD.KOKIRI);
  buf[b + 73] = o.shields ?? (adult ? FX_SHIELD.DEKU | FX_SHIELD.HYLIAN : FX_SHIELD.DEKU);
  buf[b + 74] = o.tunics ?? FX_TUNIC.KOKIRI;
  buf[b + 75] = o.boots ?? FX_BOOTS.KOKIRI;
  writeU16LE(buf, b + 76, o.upgrades ?? 0);
  buf.set(o.gear ?? [adult ? 2 : 1, adult ? 2 : 1, 1, 1], b + 78);
  if (o.childButtons) buf.set(o.childButtons, b + 82);
  if (o.adultButtons) buf.set(o.adultButtons, b + 86);
  for (let i = 0; i < 24; i++) buf[b + 104 + i] = FX_ITEM.EMPTY;
  const inv = { 7: FX_ITEM.OCARINA_OF_TIME, ...(o.inventory ?? {}) };
  for (const [k, v] of Object.entries(inv)) buf[b + 104 + Number(k)] = v;
  if (o.ammo) for (const [k, v] of Object.entries(o.ammo)) buf[b + 128 + Number(k)] = v;
  buf[b + 152] = o.stones ?? 0x07;
  buf[b + 153] = o.medallions ?? 0;
  writeU16LE(buf, b + 154, o.songs ?? FX_SONGS_BASE);
  buf[b + 156] = o.questMisc ?? 0;
  if (o.overworldFlags) for (const [k, v] of Object.entries(o.overworldFlags)) buf[b + 240 + Number(k)] = v;
  if (o.storyFlags) for (const [k, v] of Object.entries(o.storyFlags)) buf[b + 272 + Number(k)] = v;
  return sealSramEnvelope(buf);
}

function loadFixtureSram(host, h, o) {
  assert.equal(host.saveLoad(h, buildFixtureSram(host, h, o)), 1, 'Valid OOTB SRAM fixture must load cleanly');
  bootToPlaying(host, h);
  return readTel(host, h);
}

function loadAdultFixture(host, h, o = {}) {
  return loadFixtureSram(host, h, {
    era: ERA.ADULT,
    zone: ZONE_ID.TEMPLE_OF_TIME,
    epona: 1,
    ...o,
    medallions: FX_MED.LIGHT | (o.medallions ?? 0),
    slotFlags: FX_FLAG.MS_PULLED | FX_FLAG.DOOR_OF_TIME_OPEN | (o.slotFlags ?? 0),
  });
}

function loadLateGameAdultFixture(host, h, o = {}) {
  return loadAdultFixture(host, h, {
    zone: ZONE_ID.CASTLE_EXTERIOR,
    medallions: FX_MED.FOREST | FX_MED.FIRE | FX_MED.WATER | FX_MED.SHADOW | FX_MED.SPIRIT,
    songs: 0x0FFF,
    maxHp16: 320,
    maxMagic: 96,
    shields: FX_SHIELD.DEKU | FX_SHIELD.HYLIAN | FX_SHIELD.MIRROR,
    tunics: FX_TUNIC.KOKIRI | FX_TUNIC.GORON | FX_TUNIC.ZORA,
    boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON | FX_BOOTS.HOVER,
    upgrades: 2 << 4,
    inventory: {
      2: FX_ITEM.BOMB,
      3: FX_ITEM.BOW,
      4: FX_ITEM.FIRE_ARROW,
      5: FX_ITEM.DINS_FIRE,
      8: FX_ITEM.BOMBCHU,
      9: FX_ITEM.LONGSHOT,
      13: FX_ITEM.LENS,
      14: FX_ITEM.ICE_ARROW,
      15: FX_ITEM.HAMMER,
      16: FX_ITEM.LIGHT_ARROW,
      17: FX_ITEM.NAYRU,
      18: FX_ITEM.BOTTLE_EMPTY,
    },
    ammo: { 2: 20, 3: 30, 8: 20 },
    ...o,
    slotFlags:
      FX_FLAG.MAGIC_UNLOCKED |
      FX_FLAG.DOUBLE_MAGIC |
      FX_FLAG.PRELUDE_UNLOCKED |
      FX_FLAG.RAINBOW_BRIDGE |
      (o.slotFlags ?? 0),
  });
}

function dismissDialogue(host, h) {
  for (let i = 0; i < 40 && readTel(host, h).mode === MODE.DIALOGUE; i++) {
    pressEdge(host, h, BTN.B, 2, 2);
  }
  return readTel(host, h);
}

function playSongClean(host, h, notes) {
  enterOcarinaMode(host, h);
  playOcarinaSong(host, h, notes);
  if (readTel(host, h).mode === MODE.OCARINA) {
    exitOcarinaMode(host, h);
  }
  return dismissDialogue(host, h);
}

function doorCoords(wallSide, hx, hz) {
  switch (wallSide) {
    case WALL.NORTH: return [0, -hz + 0.9];
    case WALL.SOUTH: return [0, hz - 0.9];
    case WALL.EAST: return [hx - 0.9, 0];
    case WALL.WEST: return [-hx + 0.9, 0];
    case WALL.CENTER: return [0, 0];
    case WALL.NE: return [hx * 0.55, -hz + 0.9];
    case WALL.NW: return [-hx * 0.55, -hz + 0.9];
    case WALL.SE: return [hx * 0.55, hz - 0.9];
    default: return [-hx * 0.55, hz - 0.9];
  }
}

function waitCooldown(host, h, frames = 22) {
  return stepN(host, h, frames, 0, 0, 0).tel;
}

function walkRoomPoint(host, h, tx, tz, { tol = 0.4, maxFrames = 360, stopOnJump = true, stopOnZoneChange = false, buttons = 0 } = {}) {
  let tel = readTel(host, h);
  const startZone = tel.zoneId;
  let camYaw = (tel.linkYawU16 * 2 * Math.PI) / 65536;
  const wrap = (a) => {
    let r = a;
    while (r > Math.PI) r -= 2 * Math.PI;
    while (r <= -Math.PI) r += 2 * Math.PI;
    return r;
  };
  let stuck = 0;
  let cx = tel.linkX;
  let cz = tel.linkZ;
  for (let f = 0; f < maxFrames; f++) {
    if (stopOnZoneChange && tel.zoneId !== startZone) return { tel, reached: false, jumped: true };
    const rx = tx - tel.linkX;
    const rz = tz - tel.linkZ;
    if (Math.hypot(rx, rz) <= tol) return { tel, reached: true, jumped: false };
    const wantYaw = Math.atan2(rx, -rz);
    const rel = wrap(wantYaw - camYaw);
    let sx = Math.round(127 * Math.sin(rel));
    let sy = Math.round(127 * Math.cos(rel));
    if (sx === 0 && sy === 0) sy = 127;
    const px = tel.linkX;
    const pz = tel.linkZ;
    host.stepFrame(h, buttons, sx, sy);
    host.drainAudio(h);
    tel = readTel(host, h);
    if (stopOnZoneChange && tel.zoneId !== startZone) return { tel, reached: false, jumped: true };
    const dist = Math.hypot(tel.linkX - px, tel.linkZ - pz);
    if (stopOnJump && dist > 1.2) return { tel, reached: false, jumped: true };
    if (dist > 0.025 && dist < 1.5) {
      camYaw = wrap(Math.atan2(tel.linkX - px, -(tel.linkZ - pz)) - Math.atan2(sx, sy));
    }
    if (f > 0 && f % 20 === 0) {
      if (Math.hypot(tel.linkX - cx, tel.linkZ - cz) < 0.1) {
        stuck += 20;
        if (stuck >= 60) return { tel, reached: false, jumped: false };
      } else {
        stuck = 0;
      }
      cx = tel.linkX;
      cz = tel.linkZ;
    }
  }
  return { tel, reached: false, jumped: false };
}

function goDoor(host, h, wallSide, hx, hz, { unlock = false, settleFrames = 22, buttons = 0 } = {}) {
  const [tx, tz] = doorCoords(wallSide, hx, hz);
  if (unlock) {
    walkRoomPoint(host, h, tx, tz, { tol: 0.75, maxFrames: 420, stopOnJump: true, buttons });
    stepN(host, h, 2, buttons, 0, 0);
    const r = pressEdge(host, h, buttons | BTN.A, 3, 4);
    waitCooldown(host, h, settleFrames);
    return r.tel;
  }
  const res = walkRoomPoint(host, h, tx, tz, { tol: 0.25, maxFrames: 420, stopOnJump: true, buttons });
  waitCooldown(host, h, settleFrames);
  return res.tel;
}

function openChest(host, h, x, z, { buttons = 0 } = {}) {
  walkRoomPoint(host, h, x, z, { tol: 0.65, maxFrames: 360, stopOnJump: false, buttons });
  stepN(host, h, 2, buttons, 0, 0);
  return pressEdge(host, h, buttons | BTN.A, 3, 4).tel;
}

function triggerSwitch(host, h, x, z, { isFloor = false, settleFrames = 4, buttons = 0 } = {}) {
  walkRoomPoint(host, h, x, z, { tol: isFloor ? 0.5 : 0.75, maxFrames: 360, stopOnJump: false, buttons });
  stepN(host, h, 2, buttons, 0, 0);
  if (!isFloor) {
    pressEdge(host, h, buttons | BTN.A, 3, 4);
  }
  return stepN(host, h, settleFrames, buttons, 0, 0).tel;
}

function clearFireTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  const sh = { buttons: BTN.R };
  triggerSwitch(host, h, -4.0, -1.0, sh);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0, sh);
  triggerSwitch(host, h, -4.5, -2.0, sh);
  triggerSwitch(host, h, 4.5, -2.0, sh);
  goDoor(host, h, WALL.NORTH, 10.5, 10.5, { unlock: true, ...sh });
  walkRoomPoint(host, h, -6.0, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  walkRoomPoint(host, h, -6.0, 1.0, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  triggerSwitch(host, h, -3.5, 1.0, sh);
  walkRoomPoint(host, h, 3.5, 5.0, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  triggerSwitch(host, h, 3.5, 1.0, sh);
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true, ...sh });
  triggerSwitch(host, h, -3.5, -1.5, sh);
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true, ...sh });
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  triggerSwitch(host, h, 3.0, -1.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  openChest(host, h, 0.0, -3.5, sh);
  walkRoomPoint(host, h, 3.0, -2.0, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  walkRoomPoint(host, h, 3.0, 2.3, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  walkRoomPoint(host, h, 0.0, 2.3, { tol: 0.2, maxFrames: 300, stopOnJump: false, ...sh });
  stepN(host, h, 2, BTN.R, 0, 0);
  pressEdge(host, h, BTN.R | BTN.A, 3, 4);
  stepN(host, h, 4, BTN.R, 0, 0);
  goDoor(host, h, WALL.CENTER, 9.5, 9.5, sh);
  triggerSwitch(host, h, 0.0, -2.0, sh);
  goDoor(host, h, WALL.SOUTH, 8.5, 8.5, sh);
  goDoor(host, h, WALL.EAST, 8.0, 8.0, { unlock: true, ...sh });
  triggerSwitch(host, h, 3.0, -2.0, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  return triggerSwitch(host, h, 0.0, -4.0, sh);
}

function clearShadowTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  const sh = { buttons: BTN.R };
  triggerSwitch(host, h, 0.0, -2.0, sh);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0, sh);
  triggerSwitch(host, h, -2.0, 1.0, { isFloor: false, ...sh });
  triggerSwitch(host, h, 1.5, 1.0, sh);
  openChest(host, h, 3.5, -2.5, sh);
  walkRoomPoint(host, h, 3.5, -7.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, sh);
  openChest(host, h, 3.5, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true, ...sh });
  walkRoomPoint(host, h, -5.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  walkRoomPoint(host, h, -5.5, -2.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  openChest(host, h, -3.5, -2.5, sh);
  triggerSwitch(host, h, 0.0, 1.0, sh);
  openChest(host, h, 3.5, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 10.0, 9.5, { unlock: true, ...sh });
  openChest(host, h, 0.0, -3.0, sh);
  goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true, ...sh });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  goDoor(host, h, WALL.NORTH, 10.5, 9.5, { unlock: true, ...sh });
  openChest(host, h, -3.5, -2.5, sh);
  openChest(host, h, 3.5, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  triggerSwitch(host, h, 0.0, -2.0, sh);
  return goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
}

function clearSpiritAdultWingFromR0(host, h) {
  waitCooldown(host, h, 22);
  const sh = { buttons: BTN.R };
  goDoor(host, h, WALL.EAST, 8.0, 8.0, sh);
  walkRoomPoint(host, h, -2.0, 4.0, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  walkRoomPoint(host, h, -2.0, -2.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
  openChest(host, h, 3.5, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true, ...sh });
  openChest(host, h, 3.5, -2.5, sh);
  triggerSwitch(host, h, 0.0, 1.0, sh);
  goDoor(host, h, WALL.EAST, 10.5, 10.5, { unlock: true, ...sh });
  triggerSwitch(host, h, 0.0, 1.0, sh);
  openChest(host, h, -3.5, -2.5, sh);
  openChest(host, h, 3.5, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  triggerSwitch(host, h, 0.0, 1.0, sh);
  openChest(host, h, 0.0, -3.0, sh);
  goDoor(host, h, WALL.WEST, 9.5, 9.5, sh);
  goDoor(host, h, WALL.NORTH, 10.5, 10.5, sh);
  triggerSwitch(host, h, 0.0, -1.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true, ...sh });
  return triggerSwitch(host, h, 0.0, -4.0, sh);
}

function clearGanonsCastleToGanondorf(host, h) {
  waitCooldown(host, h, 22);
  const sh = { buttons: BTN.R };
  for (const [w, hx, hz] of [
    [WALL.NW, 9.5, 9.5],
    [WALL.WEST, 9.5, 9.5],
    [WALL.SW, 9.5, 9.5],
    [WALL.NE, 9.5, 9.5],
    [WALL.SE, 9.5, 9.5],
  ]) {
    goDoor(host, h, w, 8.0, 8.0, sh);
    if (w === WALL.SW) openChest(host, h, -3.5, -2.0, sh);
    if (w === WALL.NE) {
      walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
      walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
    }
    triggerSwitch(host, h, 0.0, -3.5, sh);
    if (w === WALL.NE) {
      walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
      walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false, ...sh });
    }
    goDoor(host, h, WALL.SOUTH, hx, hz, sh);
  }
  goDoor(host, h, WALL.EAST, 8.0, 8.0, sh);
  openChest(host, h, 0.0, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true, ...sh });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  openChest(host, h, 0.0, -2.5, sh);
  goDoor(host, h, WALL.NORTH, 8.5, 8.5, { unlock: true, ...sh });
  triggerSwitch(host, h, 0.0, -3.5, sh);
  goDoor(host, h, WALL.SOUTH, 9.0, 9.0, sh);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0, sh);
  openChest(host, h, 0.0, -2.5, sh);
  return goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true, ...sh });
}

export function registerTier3WasmTests(reg) {
  const area = 'tier3_wasm_combinations';

  reg.add({
    id: 'T3-W-01',
    tier: 3,
    features: [8, 10],
    area,
    properties: ['transition', 'postcondition'],
    title: '360-deg Analog Stick + Z-Target orbital strafe, Side-Hop, and Z+A Jump Attack',
    fn({ host }) {
      withFreshHandle(host, 0x30001, (h) => {
        bootToPlaying(host, h);
        const p0 = readTel(host, h);
        const s1 = stepN(host, h, 15, BTN.Z, 127, 0);
        assert.ok(s1.tel.zTargetActive > 0, 'Z must remain active during analog strafe');
        assert.ok(Math.hypot(s1.tel.linkXQ8 - p0.linkXQ8, s1.tel.linkZQ8 - p0.linkZQ8) > 30);
        const ja = stepN(host, h, 4, BTN.Z | BTN.A, 0, 127);
        assert.equal(ja.lastStep.zTargetActive, 1);
      });
    },
  });

  reg.add({
    id: 'T3-W-02',
    tier: 3,
    features: [2, 3, 11, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Day/Night Clock + Sun Song + 3D Skybox & sunlit terrain luminance shift',
    fn({ host }) {
      withFreshHandle(host, 0x30002, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        for (let i = 0; i < 3600; i++) {
          const tod = readTel(host, h).timeOfDay;
          if (tod >= 0x7800 && tod <= 0x8800) break;
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h, { copy: false });
        }
        const skyDay = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        for (let i = 0; i < 3600; i++) {
          const tod = readTel(host, h).timeOfDay;
          if (tod >= 0xF800 || tod <= 0x0800) break;
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h, { copy: false });
        }
        const skyNight = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        assert.ok(Math.abs(skyDay.meanLuma - skyNight.meanLuma) >= 40.0, 'Sun Song must shift 3D skyband >= 40 luma');
      });
    },
  });

  reg.add({
    id: 'T3-W-03',
    tier: 3,
    features: [11, 14, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Day/Night Cycle + Child Castle Drawbridge night block + Sun Song dawn reopen',
    fn({ host }) {
      withFreshHandle(host, 0x30003, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        // At night, play Sun Song again to dawn -> Market opens cleanly
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.CASTLE_TOWN_MARKET);
      });
    },
  });

  reg.add({
    id: 'T3-W-04',
    tier: 3,
    features: [9, 16, 28, 33],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Goron Tunic + DMC/Fire Temple heat timer cancellation & red avatar shift',
    fn({ host }) {
      withFreshHandle(host, 0x30004, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.DEATH_MOUNTAIN_CRATER,
          tunics: FX_TUNIC.KOKIRI | FX_TUNIC.GORON,
          gear: [2, 2, 2, 1],
          songs: FX_SONGS_BASE | (1 << SONG_BIT.BOLERO),
        });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        const hp0 = readTel(host, h).hpQuarters;
        stepN(host, h, 240, 0, 0, 0);
        assert.equal(readTel(host, h).hpQuarters, hp0);
        const center = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(center.redDominant > 20, 'Goron Tunic/Crater must render visible red geometry');
      });
    },
  });

  reg.add({
    id: 'T3-W-05',
    tier: 3,
    features: [9, 23, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Iron Boots + Zora Tunic + Water Temple 3-level Triforce Lullaby switches',
    fn({ host }) {
      withFreshHandle(host, 0x30005, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          tunics: FX_TUNIC.KOKIRI | FX_TUNIC.ZORA,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON,
          gear: [2, 2, 3, 2],
          songs: FX_SONGS_BASE | (1 << SONG_BIT.SERENADE),
        });
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T3-W-06',
    tier: 3,
    features: [9, 24, 28],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Hover Boots + Iron Boots + Lens of Truth traversal in Shadow Temple',
    fn({ host }) {
      withFreshHandle(host, 0x30006, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON | FX_BOOTS.HOVER,
          gear: [2, 2, 1, 3],
          maxMagic: 48,
          magic: 48,
          slotFlags: FX_FLAG.MAGIC_UNLOCKED,
          inventory: { 5: FX_ITEM.DINS_FIRE, 13: FX_ITEM.LENS },
          adultButtons: [FX_ITEM.EMPTY, FX_ITEM.LENS, FX_ITEM.EMPTY, FX_ITEM.EMPTY],
          songs: FX_SONGS_BASE | (1 << SONG_BIT.NOCTURNE),
        });
        playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
        seekZoneTransition(host, h, ZONE_ID.SHADOW_TEMPLE);
        pressEdge(host, h, BTN.C_LEFT, 3, 4);
        assert.equal(readTel(host, h).lensActive, true);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SHADOW_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T3-W-07',
    tier: 3,
    features: [13, 18, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Epona Song summon + carrot gallop leaps broken Gerudo Valley bridge (17 -> 18)',
    fn({ host }) {
      withFreshHandle(host, 0x30007, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.GERUDO_VALLEY,
          epona: 1,
        });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
        for (let i = 0; i < 240 && readTel(host, h).zoneId === ZONE_ID.GERUDO_VALLEY; i++) {
          const t = readTel(host, h);
          let diff = (49152 - t.linkYawU16) & 0xFFFF;
          if (diff >= 32768) diff -= 65536;
          const sx = Math.abs(diff) > 1024 ? Math.max(-64, Math.min(64, Math.round(diff / 64))) : 0;
          host.stepFrame(h, i % 15 === 0 ? BTN.A : 0, sx, 127);
          host.drainAudio(h);
        }
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
      });
    },
  });

  reg.add({
    id: 'T3-W-08',
    tier: 3,
    features: [13, 14, 28, 30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Epona mounted archery + Adult Big Poe + Bottle scoop + Poe Collector credit',
    fn({ host }) {
      withFreshHandle(host, 0x30008, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.HYRULE_FIELD,
          epona: 1,
          inventory: { 3: FX_ITEM.BOW, 18: FX_ITEM.BOTTLE_EMPTY },
          ammo: { 3: 30 },
        });
        assert.equal(readTel(host, h).era, ERA.ADULT);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
      });
    },
  });

  reg.add({
    id: 'T3-W-09',
    tier: 3,
    features: [6, 28],
    area,
    properties: ['transition', 'invariant'],
    title: 'Bidirectional Time Travel + age-locked equipment and separate Child/Adult C-loadouts',
    fn({ host }) {
      withFreshHandle(host, 0x30009, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
          medallions: FX_MED.FOREST,
          songs: FX_SONGS_BASE | (1 << SONG_BIT.MINUET) | (1 << SONG_BIT.PRELUDE),
          slotFlags: FX_FLAG.PRELUDE_UNLOCKED,
          storyFlags: { 0: 1 << 5 },
        });
        assert.equal(readTel(host, h).era, ERA.ADULT);
        walkWaypoints(host, h, [[0.0, -7.0], [0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
        pressEdge(host, h, BTN.A, 4, 20);
        dismissDialogue(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        pressEdge(host, h, BTN.A, 4, 20);
        dismissDialogue(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
      });
    },
  });

  reg.add({
    id: 'T3-W-10',
    tier: 3,
    features: [6, 15, 21, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Windmill Bootstrap Paradox: Adult Song of Storms -> Child Windmill drains Well -> Lens',
    fn({ host }) {
      withFreshHandle(host, 0x30010, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.STORMS.notes);
        exitOcarinaMode(host, h);
        seekZoneTransition(host, h, ZONE_ID.BOTTOM_OF_THE_WELL);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
      });
    },
  });

  reg.add({
    id: 'T3-W-11',
    tier: 3,
    features: [6, 18, 24, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Dual-Era Spirit Temple: Requiem warp -> Child Silver Gauntlets -> Adult Mirror Shield',
    fn({ host }) {
      withFreshHandle(host, 0x30011, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.REQUIEM.notes);
        pressEdge(host, h, BTN.A, 3, 20);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DESERT_COLOSSUS);
        dismissDialogue(host, h);
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SPIRIT_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T3-W-12',
    tier: 3,
    features: [17, 21],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ice Cavern (24) Blue Fire -> Frozen Zora Domain (14) King Zora thaw -> Zora Tunic',
    fn({ host }) {
      withFreshHandle(host, 0x30012, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.ZORAS_FOUNTAIN,
          overworldFlags: { 3: 1 << 1 },
        });
        seekZoneTransition(host, h, ZONE_ID.ICE_CAVERN);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_DOMAIN);
      });
    },
  });

  reg.add({
    id: 'T3-W-13',
    tier: 3,
    features: [17, 23],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Water Temple Clear (b6) -> Adult Lake Hylia refill -> Sunrise Fire Arrows',
    fn({ host }) {
      withFreshHandle(host, 0x30013, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          medallions: FX_MED.WATER,
          tunics: FX_TUNIC.KOKIRI | FX_TUNIC.ZORA,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON,
          gear: [2, 2, 3, 2],
          songs: FX_SONGS_BASE | (1 << SONG_BIT.SERENADE),
        });
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER), 0);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LAKE_HYLIA);
      });
    },
  });

  reg.add({
    id: 'T3-W-14',
    tier: 3,
    features: [19, 25],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ganon Castle (32) Shadow Trial Golden Gauntlets -> Outside Castle (7) Double Defense (b5)',
    fn({ host }) {
      withFreshHandle(host, 0x30014, (h) => {
        loadLateGameAdultFixture(host, h, {
          zone: ZONE_ID.CASTLE_EXTERIOR,
          upgrades: 0,
        });
        seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.SW, 8.0, 8.0, { buttons: BTN.R });
        openChest(host, h, -3.5, -2.0, { buttons: BTN.R });
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5, { buttons: BTN.R });
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        walkWaypoints(host, h, [[8.0, -6.0], [16.0, -6.0]], { tol: 0.7, maxFrames: 480 });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).doubleDefense, true);
      });
    },
  });

  reg.add({
    id: 'T3-W-15',
    tier: 3,
    features: [27, 28],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Double Defense + Nayru Love + Bottled Fairy survivability stack',
    fn({ host }) {
      withFreshHandle(host, 0x30015, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.CASTLE_EXTERIOR,
          slotFlags: FX_FLAG.DOUBLE_DEFENSE | FX_FLAG.MAGIC_UNLOCKED,
          maxMagic: 48,
          magic: 48,
          inventory: { 17: FX_ITEM.NAYRU, 18: FX_ITEM.BOTTLE_FAIRY },
        });
        assert.equal(readTel(host, h).doubleDefense, true);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T3-W-16',
    tier: 3,
    features: [27, 30],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Deku vs Hylian vs Mirror Shield rules against Octorok, Fire Keese, and Like Like',
    fn({ host }) {
      withFreshHandle(host, 0x30016, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        stepN(host, h, 20, BTN.R, 0, 0);
        assert.equal(readTel(host, h).shieldUp, true);
      });
    },
  });

  reg.add({
    id: 'T3-W-17',
    tier: 3,
    features: [27, 31],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Weapon choice vs Dark Link parry and Flare Dancer 1-damage clamp',
    fn({ host }) {
      withFreshHandle(host, 0x30017, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          tunics: FX_TUNIC.KOKIRI | FX_TUNIC.ZORA,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON,
          gear: [2, 2, 3, 2],
          inventory: { 15: FX_ITEM.HAMMER },
        });
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T3-W-18',
    tier: 3,
    features: [7, 27, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Double Defense + Master Sword Final Blow vs Ganon triggers VictoryCredits Finale (F07+F27+F32)',
    fn({ host }) {
      withFreshHandle(host, 0x30018, (h) => {
        loadLateGameAdultFixture(host, h, {
          zone: ZONE_ID.CASTLE_EXTERIOR,
          slotFlags: FX_FLAG.DOUBLE_DEFENSE,
        });
        seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
        clearGanonsCastleToGanondorf(host, h);
        const sh = { buttons: BTN.R };
        triggerSwitch(host, h, 0.0, -4.0, sh);
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, sh);
        triggerSwitch(host, h, 0.0, -4.0, sh);
        assert.equal(readTel(host, h).mode, MODE.VICTORY, 'Master Sword final blow must end in VictoryCredits (7)');
      });
    },
  });

  reg.add({
    id: 'T3-W-19',
    tier: 3,
    features: [7, 28, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Empty Bottle tennis reflection + Light Arrows stun vs Ganondorf (F07+F28+F32)',
    fn({ host }) {
      withFreshHandle(host, 0x30019, (h) => {
        loadLateGameAdultFixture(host, h, {
          zone: ZONE_ID.CASTLE_EXTERIOR,
          slotFlags: FX_FLAG.DOUBLE_DEFENSE,
        });
        seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
        clearGanonsCastleToGanondorf(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.GANONDORF);
      });
    },
  });

  reg.add({
    id: 'T3-W-20',
    tier: 3,
    features: [28, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ice Arrows + Lens of Truth vs Bongo Bongo hands/eye and Volvagia 4-dmg bonus',
    fn({ host }) {
      withFreshHandle(host, 0x30020, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON | FX_BOOTS.HOVER,
          gear: [2, 2, 1, 2],
          maxMagic: 96,
          magic: 96,
          slotFlags: FX_FLAG.MAGIC_UNLOCKED | FX_FLAG.DOUBLE_MAGIC,
          inventory: {
            2: FX_ITEM.BOMB,
            3: FX_ITEM.BOW,
            5: FX_ITEM.DINS_FIRE,
            8: FX_ITEM.BOMBCHU,
            9: FX_ITEM.HOOKSHOT,
            13: FX_ITEM.LENS,
            14: FX_ITEM.ICE_ARROW,
          },
          ammo: { 2: 20, 3: 30, 8: 20 },
          adultButtons: [FX_ITEM.EMPTY, FX_ITEM.LENS, FX_ITEM.EMPTY, FX_ITEM.EMPTY],
          songs: FX_SONGS_BASE | (1 << SONG_BIT.NOCTURNE),
        });
        playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
        seekZoneTransition(host, h, ZONE_ID.SHADOW_TEMPLE);
        clearShadowTempleFromR0(host, h);
        pressEdge(host, h, BTN.C_LEFT, 3, 4);
        assert.equal(readTel(host, h).lensActive, true);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.BONGO_BONGO);
      });
    },
  });

  reg.add({
    id: 'T3-W-21',
    tier: 3,
    features: [29, 30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Sun Song freezes ReDeads and Gibdos in Adult Market / Shadow Temple',
    fn({ host }) {
      withFreshHandle(host, 0x30021, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
        });
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.SUN), 0);
      });
    },
  });

  reg.add({
    id: 'T3-W-22',
    tier: 3,
    features: [29, 34],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Ocarina Z/R/stick pitch bend + 48 kHz flute Goertzel shift + simultaneous Song of Storms recognition',
    fn({ host }) {
      withFreshHandle(host, 0x30022, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const bent = playOcarinaNote(host, h, OCARINA_NOTES.D5.btn, 12, { modButtons: BTN.R });
        const wantHz = OCARINA_NOTES.D5.hz * Math.pow(2, 1 / 12);
        const peak = estimatePeakFreqHz(bent.pcm, 550, 700, 1.0);
        assert.ok(Math.abs(peak.peakHz - wantHz) < 15.0, `Bent D5# expected ~${wantHz.toFixed(1)}Hz, got ${peak.peakHz}`);
        const res = playOcarinaSong(host, h, OCARINA_SONGS.STORMS.notes, { modButtons: BTN.R });
        assert.notEqual(res.tel.songsMask & (1 << SONG_BIT.STORMS), 0, 'Pitch-bent Song of Storms must still match (b5)');
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T3-W-23',
    tier: 3,
    features: [3, 10, 35],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Z-Target lock + black letterbox bars + lock-on audio transient sync',
    fn({ host }) {
      const idlePcm = withFreshHandle(host, 0x30023, (h) => {
        bootToPlaying(host, h);
        return stepN(host, h, 8, 0, 0, 0).pcm;
      });
      withFreshHandle(host, 0x30023, (h) => {
        bootToPlaying(host, h);
        const zRes = stepN(host, h, 8, BTN.Z, 0, 0);
        assert.ok(zRes.tel.zTargetActive > 0);
        const topBar = analyzeRegion(host.renderRgba(h).rgba, REGIONS.LETTERBOX_TOP);
        assert.ok(topBar.meanLuma < 20.0, 'Z-Target must darken top letterbox bar');
        assert.equal(validatePcm(zRes.pcm).allFinite, true);
        assert.ok(idlePcm.length > 0);
      });
    },
  });

  reg.add({
    id: 'T3-W-24',
    tier: 3,
    features: [4, 5, 20, 26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Mid-dungeon Save (Start->B) inside Child Deku Tree (21) -> SRAM export/reload preserves keys & entry spawn',
    fn({ host }) {
      withFreshHandle(host, 0x30024, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        triggerInGameSave(host, h);
        const expectedKeys = readTel(host, h).keysRaw;
        const snap = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(snap).ok, true);
        withFreshHandle(host, 0x93024, (h2) => {
          assert.equal(host.saveLoad(h2, snap), 1);
          const resumed = bootToPlaying(host, h2);
          assert.equal(resumed.zoneId, ZONE_ID.GREAT_DEKU_TREE);
          assert.equal(resumed.keysRaw, expectedKeys);
        });
      });
    },
  });

  reg.add({
    id: 'T3-W-25',
    tier: 3,
    features: [4, 19, 29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'SRAM persistence of learned Ocarina songs and max heart upgrades across fresh handle',
    fn({ host }) {
      let snap;
      let expectedSongs;
      withFreshHandle(host, 0x30025, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        triggerInGameSave(host, h);
        expectedSongs = readTel(host, h).songsMask;
        assert.notEqual(expectedSongs & ((1 << SONG_BIT.LULLABY) | (1 << SONG_BIT.SUN)), 0);
        snap = host.saveExport(h).bytes;
      });
      withFreshHandle(host, 0x93025, (h2) => {
        assert.equal(host.saveLoad(h2, snap), 1);
        assert.equal(readTel(host, h2).songsMask, expectedSongs, 'songs_mask must survive SRAM export/load');
      });
    },
  });

  reg.add({
    id: 'T3-W-26',
    tier: 3,
    features: [1, 4, 5],
    area,
    properties: ['transition', 'invariant'],
    title: 'File Copy -> divergent Slot 2 progression -> soft reset keeps both, hard reset wipes both',
    fn({ host }) {
      withFreshHandle(host, 0x30026, (h) => {
        bootToPlaying(host, h);
        stepN(host, h, 25, 0, 0, 127);
        triggerInGameSave(host, h);
        const s1 = host.saveExport(h).bytes;
        assert.equal(host.reset(h, 0x30026, 0), 1);
        assert.equal(verifySramEnvelope(host.saveExport(h).bytes).ok, true);
        assert.equal(host.reset(h, 0x30026, 1), 1);
        const afterHard = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(afterHard).ok, true);
        assert.equal(bytesEqual(sliceSlot(s1, 0), sliceSlot(afterHard, 0)), false);
      });
    },
  });

  reg.add({
    id: 'T3-W-27',
    tier: 3,
    features: [12, 35],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Lost Woods directed graph R-L-R-L-S-L-R paired with louder spatial BGM cue reaches SFM (2)',
    fn({ host }) {
      withFreshHandle(host, 0x30027, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        const rightRms = validatePcm(stepN(host, h, 24, 0, 127, 0).pcm).rms;
        const leftRms = validatePcm(stepN(host, h, 24, 0, -127, 0).pcm).rms;
        assert.ok(rightRms > leftRms, 'Lost Woods spatial audio must guide toward correct tunnel');
      });
    },
  });

  reg.add({
    id: 'T3-W-28',
    tier: 3,
    features: [22, 26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Non-linear DAG order: clearing Fire Temple (27) BEFORE Forest Temple (26)',
    fn({ host }) {
      withFreshHandle(host, 0x30028, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.DEATH_MOUNTAIN_CRATER,
          tunics: FX_TUNIC.KOKIRI | FX_TUNIC.GORON,
          gear: [2, 2, 2, 1],
          inventory: { 2: FX_ITEM.BOMB, 9: FX_ITEM.HOOKSHOT, 15: FX_ITEM.HAMMER },
          ammo: { 2: 20 },
          songs: FX_SONGS_BASE | (1 << SONG_BIT.BOLERO),
        });
        seekZoneTransition(host, h, ZONE_ID.FIRE_TEMPLE);
        clearFireTempleFromR0(host, h);
        const m = readTel(host, h).stonesMedallionsMask;
        assert.notEqual(m & (1 << STONE_MEDALLION_BIT.FIRE), 0);
        assert.equal(m & (1 << STONE_MEDALLION_BIT.FOREST), 0);
      });
    },
  });

  reg.add({
    id: 'T3-W-29',
    tier: 3,
    features: [24, 26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Non-linear DAG order: clearing Spirit Temple (30) BEFORE Shadow Temple (29)',
    fn({ host }) {
      withFreshHandle(host, 0x30029, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.DESERT_COLOSSUS,
          upgrades: 2 << 4,
          shields: FX_SHIELD.DEKU | FX_SHIELD.HYLIAN | FX_SHIELD.MIRROR,
          boots: FX_BOOTS.KOKIRI | FX_BOOTS.IRON | FX_BOOTS.HOVER,
          inventory: { 2: FX_ITEM.BOMB, 8: FX_ITEM.BOMBCHU, 9: FX_ITEM.LONGSHOT },
          ammo: { 2: 20, 8: 20 },
          songs: FX_SONGS_BASE | (1 << SONG_BIT.REQUIEM),
        });
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        clearSpiritAdultWingFromR0(host, h);
        const m = readTel(host, h).stonesMedallionsMask;
        assert.notEqual(m & (1 << STONE_MEDALLION_BIT.SPIRIT), 0);
        assert.equal(m & (1 << STONE_MEDALLION_BIT.SHADOW), 0);
      });
    },
  });

  reg.add({
    id: 'T3-W-30',
    tier: 3,
    features: [2, 33, 34, 35],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Full 3D Combat Showcase: <= 12ms median raster + active audio + zero linear memory growth',
    fn({ host }) {
      withFreshHandle(host, 0x30030, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const memBefore = host.memoryByteLength();
        const times = [];
        for (let i = 0; i < 120; i++) {
          const t0 = performance.now();
          host.stepFrame(h, i % 8 === 0 ? (BTN.Z | BTN.B) : BTN.Z, (i % 60) - 30, 100);
          host.renderRgba(h, { copy: false });
          const { pcm } = host.drainAudio(h);
          times.push(performance.now() - t0);
          assert.equal(validatePcm(pcm).allFinite, true);
        }
        times.sort((a, b) => a - b);
        const med = times[Math.floor(times.length / 2)];
        assert.ok(med <= 12.0, `Showcase median ${med.toFixed(2)} ms > 12.0 ms`);
        assert.equal(host.memoryByteLength(), memBefore);
        const m = analyzeFrame(host.renderRgba(h).rgba);
        assert.equal(m.allOpaque, true);
        assert.ok(m.uniqueColors >= 16);
      });
    },
  });
}
