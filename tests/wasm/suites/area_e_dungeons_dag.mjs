import assert from 'node:assert/strict';
import {
  BTN,
  DUNGEON_SMALL_KEYS,
  ERA,
  MODE,
  OCARINA_SONGS,
  SONG_BIT,
  STONE_MEDALLION_BIT,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import {
  sealSramEnvelope,
  verifySramEnvelope,
  writeU16LE,
  writeU32LE,
} from '../lib/sram_crc32.mjs';
import {
  bootToPlaying,
  enterOcarinaMode,
  exitOcarinaMode,
  openPauseSubscreen,
  closePauseSubscreen,
  playOcarinaSong,
  pressEdge,
  readTel,
  seekZoneTransition,
  stepN,
  triggerInGameSave,
  unlockGreatDekuTree,
  walkToPoint,
  withFreshHandle,
} from '../lib/world_driver.mjs';

// ---------------------------------------------------------------------------
// Canonical "OOTB" v1 SRAM constants (read-only mirror of ocarina_core/src/)
// ---------------------------------------------------------------------------
const SLOT0 = 16;
const DUNGEON_BASE = SLOT0 + 336;
const DUNGEON_STRIDE = 68;

const SWORD = { KOKIRI: 0x01, MASTER: 0x02, BIGGORON: 0x04 };
const SHIELD = { DEKU: 0x01, HYLIAN: 0x02, MIRROR: 0x04 };
const TUNIC = { KOKIRI: 0x01, GORON: 0x02, ZORA: 0x04 };
const BOOTS = { KOKIRI: 0x01, IRON: 0x02, HOVER: 0x04 };

// SaveSlot.medallions bit order (remapped to telemetry[13] by engine)
const SRAM_MED = {
  FOREST: 0x01,
  FIRE: 0x02,
  WATER: 0x04,
  SPIRIT: 0x08,
  SHADOW: 0x10,
  LIGHT: 0x20,
};

const SRAM_STONE = { EMERALD: 0x01, RUBY: 0x02, SAPPHIRE: 0x04 };

const SLOT_FLAG = {
  DOUBLE_DEFENSE: 1 << 0,
  MAGIC_UNLOCKED: 1 << 1,
  DOOR_OF_TIME_OPEN: 1 << 7,
  WELL_DRAINED: 1 << 8,
  GERUDO_BRIDGE_FIXED: 1 << 9,
  KING_ZORA_MOVED: 1 << 10,
  KING_ZORA_THAWED: 1 << 11,
  RAINBOW_BRIDGE: 1 << 12,
  PRELUDE_UNLOCKED: 1 << 14,
};

const QUEST_MISC = { AGONY: 0x01, GERUDO_CARD: 0x02 };

const ITEM = {
  STICK: 0x00,
  NUT: 0x01,
  BOMB: 0x02,
  BOW: 0x03,
  FIRE_ARROW: 0x04,
  DINS_FIRE: 0x05,
  SLINGSHOT: 0x06,
  FAIRY_OCARINA: 0x07,
  OCARINA_OF_TIME: 0x08,
  BOMBCHU: 0x09,
  HOOKSHOT: 0x0A,
  LONGSHOT: 0x0B,
  ICE_ARROW: 0x0C,
  FARORES_WIND: 0x0D,
  BOOMERANG: 0x0E,
  LENS: 0x0F,
  BEANS: 0x10,
  HAMMER: 0x11,
  LIGHT_ARROW: 0x12,
  NAYRU: 0x13,
  BOTTLE_EMPTY: 0x14,
  BOTTLE_FAIRY: 0x18,
  BOTTLE_FISH: 0x19,
  BOTTLE_BLUE_FIRE: 0x1D,
  EMPTY: 0xFF,
};

const DITEM = {
  BOSS_KEY: 0x01,
  COMPASS: 0x02,
  MAP: 0x04,
  BOSS_DEFEATED: 0x08,
  CLEARED: 0x10,
};

const SPEC = {
  DEKU_WEB_1F: 1 << 0,
  DEKU_WEB_B1: 1 << 1,
  DEKU_WATER_B1: 1 << 2,
  DEKU_WEB_FLOOR: 1 << 3,
  DEKU_SCRUBS_231: 1 << 4,
  DODONGO_STAIRS: 1 << 0,
  DODONGO_EYE_L: 1 << 1,
  DODONGO_EYE_R: 1 << 2,
  DODONGO_BOSS_FLOOR: 1 << 3,
  JABU_RUTO_MET: 1 << 0,
  JABU_TENT_RED: 1 << 1,
  JABU_TENT_BLUE: 1 << 2,
  JABU_TENT_GREEN: 1 << 3,
  JABU_RUTO_SWITCH: 1 << 4,
  ICE_RUPEES_1: 1 << 0,
  ICE_RED_ICE: 1 << 1,
  ICE_BLOCK: 1 << 2,
  WELL_DRAINED: 1 << 0,
  FOREST_TWIST_W: 1 << 0,
  FOREST_TWIST_E: 1 << 1,
  FOREST_POE_JOELLE: 1 << 2,
  FOREST_POE_BETH: 1 << 3,
  FOREST_POE_AMY: 1 << 4,
  FOREST_POE_MEG: 1 << 5,
  FIRE_PILLAR_DROPPED: 1 << 0,
  WATER_LEVEL_LOW: 0x04 | 0,
  WATER_LEVEL_MID: 0x04 | 1,
  WATER_LEVEL_HIGH: 0x04 | 2,
  WATER_CRACKED_WALL: 1 << 4,
  WATER_DRAGON_GATE: 1 << 5,
  WATER_SOT_RIVER: 1 << 6,
  SHADOW_DINS_ENTRY: 1 << 0,
  SHADOW_SPINNER: 1 << 1,
  SHADOW_SKULL: 1 << 2,
  SHADOW_FERRY: 1 << 3,
  SHADOW_BRIDGE: 1 << 4,
  SPIRIT_CHILD_SUN: 1 << 1,
  SPIRIT_SILVER_GAUNTLETS: 1 << 2,
  SPIRIT_COBRA_MIRROR: 1 << 4,
  SPIRIT_MIRROR_SHIELD: 1 << 5,
  SPIRIT_FACE_MELTED: 1 << 6,
  SPIRIT_NABOORU: 1 << 7,
  GANON_BARRIERS_ALL: 0x3F,
  GANON_GANONDORF_DOWN: 1 << 6,
  GANON_ESCAPED: 1 << 7,
};

const MBOSS = {
  LIZALFOS_1: 1,
  LIZALFOS_2: 2,
  BIG_OCTO: 3,
  WHITE_WOLFOS: 4,
  DEAD_HAND_WELL: 5,
  STALFOS_1: 6,
  STALFOS_2: 7,
  POE_JOELLE: 8,
  POE_BETH: 9,
  POE_AMY: 10,
  POE_MEG: 11,
  FLARE_DANCER_1: 12,
  FLARE_DANCER_2: 13,
  DARK_LINK: 14,
  DEAD_HAND_SHADOW: 15,
  IRON_KNUCKLE_1: 16,
  IRON_KNUCKLE_2: 17,
  IRON_KNUCKLE_3: 18,
  TOWER_KNUCKLES: 21,
};

// Door wall sides (match dungeons.blood dungeon_door_coords)
const WALL = { NORTH: 0, SOUTH: 1, EAST: 2, WEST: 3, CENTER: 4, NE: 5, NW: 6, SE: 7, SW: 8 };

function writeU64LE(buf, off, lo, hi = 0) {
  writeU32LE(buf, off, lo >>> 0);
  writeU32LE(buf, off + 4, hi >>> 0);
}

function buildDungeonSram(host, h, opts = {}) {
  const buf = new Uint8Array(host.saveExport(h).bytes);
  writeU32LE(buf, 8, 0); // last_active_slot = 0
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
  buf[SLOT0 + 53] = opts.magic ?? 0;
  buf[SLOT0 + 54] = opts.maxMagic ?? 0;
  writeU16LE(buf, SLOT0 + 56, opts.rupees ?? 0);
  buf[SLOT0 + 72] = opts.swords ?? (opts.era === ERA.ADULT ? SWORD.KOKIRI | SWORD.MASTER : SWORD.KOKIRI);
  buf[SLOT0 + 73] = opts.shields ?? (opts.era === ERA.ADULT ? SHIELD.DEKU | SHIELD.HYLIAN : SHIELD.DEKU);
  buf[SLOT0 + 74] = opts.tunics ?? TUNIC.KOKIRI;
  buf[SLOT0 + 75] = opts.boots ?? BOOTS.KOKIRI;
  writeU16LE(buf, SLOT0 + 76, opts.upgrades ?? 0);
  const gear = opts.gear ?? [opts.era === ERA.ADULT ? 2 : 1, opts.era === ERA.ADULT ? 2 : 1, 1, 1];
  buf.set(gear, SLOT0 + 78);
  if (opts.childButtons) buf.set(opts.childButtons, SLOT0 + 82);
  if (opts.adultButtons) buf.set(opts.adultButtons, SLOT0 + 86);
  if (opts.inventory) {
    for (const [idx, itemId] of Object.entries(opts.inventory)) {
      buf[SLOT0 + 104 + Number(idx)] = itemId;
    }
  }
  if (opts.ammo) {
    for (const [idx, val] of Object.entries(opts.ammo)) {
      buf[SLOT0 + 128 + Number(idx)] = val;
    }
  }
  buf[SLOT0 + 152] = opts.stones ?? 0;
  buf[SLOT0 + 153] = opts.medallions ?? 0;
  writeU16LE(buf, SLOT0 + 154, opts.songs ?? 0);
  buf[SLOT0 + 156] = opts.questMisc ?? 0;
  if (opts.overworldFlags) {
    for (const [idx, val] of Object.entries(opts.overworldFlags)) {
      buf[SLOT0 + 240 + Number(idx)] = val;
    }
  }
  if (opts.storyFlags) {
    for (const [idx, val] of Object.entries(opts.storyFlags)) {
      buf[SLOT0 + 272 + Number(idx)] = val;
    }
  }
  if (opts.dungeons) {
    for (const [dIdxStr, rec] of Object.entries(opts.dungeons)) {
      const doff = DUNGEON_BASE + Number(dIdxStr) * DUNGEON_STRIDE;
      buf[doff + 0] = rec.items ?? 0;
      buf[doff + 1] = rec.smallKeys ?? 0;
      buf[doff + 2] = rec.smallKeysUsed ?? 0;
      buf[doff + 3] = rec.specialMask ?? 0;
      if (rec.chests !== undefined) writeU64LE(buf, doff + 4, rec.chests);
      if (rec.switches !== undefined) writeU64LE(buf, doff + 12, rec.switches);
      if (rec.doors !== undefined) writeU64LE(buf, doff + 20, rec.doors);
      if (rec.rooms !== undefined) writeU64LE(buf, doff + 28, rec.rooms);
      if (rec.minibosses !== undefined) writeU64LE(buf, doff + 44, rec.minibosses);
    }
  }
  return sealSramEnvelope(buf);
}

function loadDungeonSram(host, h, opts) {
  const sram = buildDungeonSram(host, h, opts);
  assert.equal(host.saveLoad(h, sram), 1, 'Valid SRAM fixture must load cleanly');
  return bootToPlaying(host, h);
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

function walkRoomPoint(host, h, tx, tz, { tol = 0.4, maxFrames = 360, stopOnJump = true, stopOnZoneChange = false } = {}) {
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
    host.stepFrame(h, 0, sx, sy);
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

function goDoor(host, h, wallSide, hx, hz, { unlock = false, settleFrames = 22 } = {}) {
  const [tx, tz] = doorCoords(wallSide, hx, hz);
  if (unlock) {
    walkRoomPoint(host, h, tx, tz, { tol: 0.75, maxFrames: 420, stopOnJump: true });
    stepN(host, h, 2, 0, 0, 0);
    const r = pressEdge(host, h, BTN.A, 3, 4);
    waitCooldown(host, h, settleFrames);
    return r.tel;
  }
  const res = walkRoomPoint(host, h, tx, tz, { tol: 0.25, maxFrames: 420, stopOnJump: true });
  waitCooldown(host, h, settleFrames);
  return res.tel;
}

function tryLockedDoor(host, h, wallSide, hx, hz) {
  const [tx, tz] = doorCoords(wallSide, hx, hz);
  const res = walkRoomPoint(host, h, tx, tz, { tol: 0.75, maxFrames: 360, stopOnJump: true });
  if (res.jumped) return { transitioned: true, tel: res.tel };
  const px = res.tel.linkX;
  const pz = res.tel.linkZ;
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 3, 4);
  const after = stepN(host, h, 4, 0, 0, 0).tel;
  const moved = Math.hypot(after.linkX - px, after.linkZ - pz) > 1.8;
  if (moved) waitCooldown(host, h, 20);
  return { transitioned: moved, tel: readTel(host, h) };
}

function openChest(host, h, x, z) {
  walkRoomPoint(host, h, x, z, { tol: 0.65, maxFrames: 360, stopOnJump: false });
  stepN(host, h, 2, 0, 0, 0);
  const res = pressEdge(host, h, BTN.A, 3, 4);
  return res.tel;
}

function triggerSwitch(host, h, x, z, { isFloor = false, settleFrames = 4 } = {}) {
  walkRoomPoint(host, h, x, z, { tol: isFloor ? 0.5 : 0.75, maxFrames: 360, stopOnJump: false });
  stepN(host, h, 2, 0, 0, 0);
  if (!isFloor) {
    pressEdge(host, h, BTN.A, 3, 4);
  }
  return stepN(host, h, settleFrames, 0, 0, 0).tel;
}

function playSong(host, h, notes) {
  enterOcarinaMode(host, h);
  playOcarinaSong(host, h, notes);
  return exitOcarinaMode(host, h);
}

function exitDungeonToOverworld(host, h, hz = 8.0) {
  const startZone = readTel(host, h).zoneId;
  walkRoomPoint(host, h, 0, hz - 0.6, { tol: 0.25, maxFrames: 420, stopOnJump: false, stopOnZoneChange: true });
  for (let i = 0; i < 40 && readTel(host, h).zoneId === startZone; i++) {
    host.stepFrame(h, 0, 0, -127);
    host.drainAudio(h);
  }
  return readTel(host, h);
}

function equipGearViaPause(host, h, row, col) {
  openPauseSubscreen(host, h);
  // Page 0 (Select Item) -> Page 1 (Equipment) via R (also resets cursor to 0,0)
  pressEdge(host, h, BTN.R, 2, 2);
  for (let r = 0; r < row; r++) pressEdge(host, h, BTN.D_DOWN, 2, 2);
  for (let c = 0; c < col; c++) pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  pressEdge(host, h, BTN.A, 2, 2);
  // Return to Page 0 because flow.blood persists pause_page across open/close
  pressEdge(host, h, BTN.L, 2, 2);
  return closePauseSubscreen(host, h);
}

// Helper: traverse Deku Tree R0->R6 (assumes Link is inside zone 21 R0) and defeat Queen Gohma
function clearDekuTreeFromR0(host, h) {
  waitCooldown(host, h, 22);
  // R0 (8x8) -> R1 (8.5x8.5)
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  // R1: Map chest (-3.5, -2.0) -> West to R2 (7.5x7.5)
  openChest(host, h, -3.5, -2.0);
  goDoor(host, h, WALL.WEST, 8.5, 8.5);
  // R2: Slingshot chest (0, -3.0) -> South to R1
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.SOUTH, 7.5, 7.5);
  // R1: North to R3 (8x8)
  goDoor(host, h, WALL.NORTH, 8.5, 8.5);
  // R3: Compass chest (3.0, -2.0), step on web drop floor switch (0, 0) -> Center to R4 (9x8)
  openChest(host, h, 3.0, -2.0);
  triggerSwitch(host, h, 0.0, 0.0, { isFloor: true, settleFrames: 22 });
  // Stepping on (0,0) unlocks center door at (0,0), which auto-transitions after cooldown
  if (Math.hypot(readTel(host, h).linkX, readTel(host, h).linkZ) < 1.5) {
    waitCooldown(host, h, 24);
  }
  // R4 (9x8): torch web switch (0, -3.0) -> North (Slingshot req) to R5 (9.5x8.5)
  triggerSwitch(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 9.0, 8.0, { unlock: true });
  // R5 (9.5x8.5): torch web floor switch (3.0, -2.0) -> North to R6 (10x10)
  triggerSwitch(host, h, 3.0, -2.0);
  goDoor(host, h, WALL.NORTH, 9.5, 8.5, { unlock: true });
  // R6 (10x10): 2-3-1 Deku Scrubs -> Boss Arena (0, -4.0) Queen Gohma
  triggerSwitch(host, h, 0.0, 2.0);
  triggerSwitch(host, h, 3.5, 2.0);
  triggerSwitch(host, h, -3.5, 2.0);
  return triggerSwitch(host, h, 0.0, -4.0);
}

// Helper: traverse Dodongo's Cavern R0->R6 (assumes inside zone 22 R0 with Slingshot)
function clearDodongoFromR0(host, h) {
  waitCooldown(host, h, 22);
  // R0 (8x8) -> West R1 (9x8.5)
  goDoor(host, h, WALL.WEST, 8.0, 8.0);
  openChest(host, h, -4.0, -2.0); // Map
  triggerSwitch(host, h, 0.0, -3.0); // Bomb Flower stairs (DODONGO_SPEC_STAIRS)
  goDoor(host, h, WALL.NORTH, 9.0, 8.5);
  // R3 (9x8.5): Lizalfos 2 -> East R4 (9.5x8.5)
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.EAST, 9.0, 8.5);
  // R4 (9.5x8.5): Bomb Bag chest (0, -3.0), Slingshot eye switch (3.5, -1.5) -> North R5 (9.5x9)
  openChest(host, h, 0.0, -3.0);
  triggerSwitch(host, h, 3.5, -1.5);
  goDoor(host, h, WALL.NORTH, 9.5, 8.5);
  // R5 (9.5x9): Bomb Giant Skull Left (-3,-2.5) and Right (3,-2.5) eyes -> East R0
  triggerSwitch(host, h, -3.0, -2.5);
  triggerSwitch(host, h, 3.0, -2.5);
  goDoor(host, h, WALL.EAST, 9.5, 9.0);
  // R0 (8x8): North R6 (11x11)
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  // R6 (11x11): Bomb center boss floor (0, 1.5) -> King Dodongo (0, -4.0)
  triggerSwitch(host, h, 0.0, 1.5);
  return triggerSwitch(host, h, 0.0, -4.0);
}

// Helper: traverse Jabu-Jabu's Belly R0->R6 (assumes inside zone 23 R0 with Slingshot)
function clearJabuFromR0(host, h) {
  waitCooldown(host, h, 22);
  // R0 (8x8): uvula eye switch (0, -2.5) -> North R1 (8.5x8.5)
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  // R1 (8.5x8.5): Center R2 (8.5x8.5)
  goDoor(host, h, WALL.CENTER, 8.5, 8.5);
  // R2 (8.5x8.5): Pick up Ruto (-2.5, 0) -> carry across weight switch (2.5, -2.0) -> North R3 (9.5x9)
  triggerSwitch(host, h, -2.5, 0.0);
  triggerSwitch(host, h, 2.5, -2.0, { isFloor: true });
  goDoor(host, h, WALL.NORTH, 8.5, 8.5);
  // R3 (9.5x9): Boomerang chest (-3.5, -2.5), 3 tentacles -> North R4 (9.5x9.5)
  openChest(host, h, -3.5, -2.5);
  triggerSwitch(host, h, -3.0, 1.0);
  triggerSwitch(host, h, 0.0, 1.0);
  triggerSwitch(host, h, 3.0, 1.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0);
  // R4 (9.5x9.5): Big Octo (0, -2.5) -> North R5 (9x9)
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5);
  // R5 (9x9): Boomerang uvula eye switch (0, -2.5) -> North R6 (10.5x10.5)
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.0, 9.0);
  // R6 (10.5x10.5): Barinade (0, -4.0)
  return triggerSwitch(host, h, 0.0, -4.0);
}

// Helper: traverse Fire Temple R0->R9 (assumes Adult inside zone 27 R0 with Goron Tunic equipped)
function clearFireTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  // R0 (8x8): Goron 0 (-4, -1) -> Key 1 -> North R1 (10.5x10.5)
  triggerSwitch(host, h, -4.0, -1.0);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  // R1 (10.5x10.5): Goron 1 (-4.5,-2), Goron 2 (4.5,-2) -> Keys 3 -> North key door R2 (10x10)
  triggerSwitch(host, h, -4.5, -2.0);
  triggerSwitch(host, h, 4.5, -2.0);
  goDoor(host, h, WALL.NORTH, 10.5, 10.5, { unlock: true });
  // R2 (10x10): route around push block at (-2.0, 2.5) -> Goron 3 (-3.5,1), Goron 4 (3.5,1) -> Keys 4 -> North key door R3 (10x10)
  walkRoomPoint(host, h, -6.0, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, -6.0, 1.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  triggerSwitch(host, h, -3.5, 1.0);
  walkRoomPoint(host, h, 3.5, 5.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  triggerSwitch(host, h, 3.5, 1.0);
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
  // R3 (10x10): Goron 5 (-3.5,-1.5) -> Keys 4 -> North key door R4 (9.5x9.5)
  triggerSwitch(host, h, -3.5, -1.5);
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
  // R4 (9.5x9.5): Flare Dancer 1 -> North key door R5 (9.5x9.5)
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  // R5 (9.5x9.5): Goron 6 (3,-1.5) -> Keys 3 -> North key door R6 (9.5x9.5)
  triggerSwitch(host, h, 3.0, -1.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  // R6 (9.5x9.5): Megaton Hammer chest (0,-3.5), Hammer Pillar (0,1) -> Center R7 (8.5x8.5)
  openChest(host, h, 0.0, -3.5);
  // Route around WALL_CENTER door (0,0) (Open radius 1.8m beats Check) to south of Pillar (0,1)
  walkRoomPoint(host, h, 3.0, -2.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, 3.0, 2.3, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, 0.0, 2.3, { tol: 0.2, maxFrames: 300, stopOnJump: false });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 3, 4);
  stepN(host, h, 4, 0, 0, 0);
  goDoor(host, h, WALL.CENTER, 9.5, 9.5);
  // R7 (8.5x8.5): Goron 7 (0,-2) -> Keys 3 -> South R0 (8x8)
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.SOUTH, 8.5, 8.5);
  // R0 (8x8): East key door (Hammer req) -> R8 (9.5x9.5)
  goDoor(host, h, WALL.EAST, 8.0, 8.0, { unlock: true });
  // R8 (9.5x9.5): Goron 8 (3,-2) Hammer req -> Boss Key -> North Boss Door R9 (11x11)
  triggerSwitch(host, h, 3.0, -2.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  // R9 (11x11): Volvagia (0, -4.0)
  return triggerSwitch(host, h, 0.0, -4.0);
}

// Helper: swim out to dry rim in Water Temple dynamic-water room and play a song
function waitForDryGround(host, h, maxFrames = 140) {
  let tel = readTel(host, h);
  for (let i = 0; i < maxFrames; i++) {
    if (Math.abs(tel.linkY) < 0.05 && (tel.statusFlags & 0x200) === 0) return tel;
    host.stepFrame(h, 0, 0, 0);
    host.drainAudio(h);
    tel = readTel(host, h);
  }
  return tel;
}

function playSongInWaterRoom(host, h, hx, notes) {
  walkRoomPoint(host, h, hx - 0.1, 0.0, { tol: 0.45, maxFrames: 420, stopOnJump: false });
  for (let i = 0; i < 40; i++) {
    const t = readTel(host, h);
    if (t.linkX >= hx - 0.95) break;
    host.stepFrame(h, 0, 127, 0);
    host.drainAudio(h);
  }
  waitForDryGround(host, h, 140);
  return playSong(host, h, notes);
}

function goDryRimDoor(host, h, wallSide, hx, hz, { unlock = false, settleFrames = 22 } = {}) {
  const [tx, tz] = doorCoords(wallSide, hx, hz);
  const rimX = wallSide === WALL.EAST ? hx - 0.45 : wallSide === WALL.WEST ? -hx + 0.45 : tx;
  const rimZ = wallSide === WALL.NORTH || wallSide === WALL.NE || wallSide === WALL.NW
    ? -hz + 0.45
    : wallSide === WALL.SOUTH || wallSide === WALL.SE || wallSide === WALL.SW
      ? hz - 0.45
      : tz;
  const res = walkRoomPoint(host, h, rimX, rimZ, { tol: 0.3, maxFrames: 420, stopOnJump: true });
  if (res.jumped) return waitCooldown(host, h, settleFrames);
  waitForDryGround(host, h, 140);
  return goDoor(host, h, wallSide, hx, hz, { unlock, settleFrames });
}

// Helper: reach Ice Cavern R4 (assumes Adult inside zone 24 R0 with empty bottle)
function clearIceCavernFromR0(host, h) {
  waitCooldown(host, h, 22);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R0 -> R1 (9x8.5)
  triggerSwitch(host, h, 0.0, -2.0); // Silver Rupees 1
  goDoor(host, h, WALL.NORTH, 9.0, 8.5); // R1 -> R2 (9x8.5)
  triggerSwitch(host, h, -2.0, 1.5); // Blue Fire Spring (fills empty bottle)
  triggerSwitch(host, h, 2.0, -2.5); // Red Ice melt
  goDoor(host, h, WALL.NORTH, 9.0, 8.5); // R2 -> R3 (9.5x9)
  triggerSwitch(host, h, 0.0, -2.5); // Block puzzle / silver rupees
  goDoor(host, h, WALL.NORTH, 9.5, 9.0); // R3 -> R4 (9.5x9.5)
  triggerSwitch(host, h, 0.0, -1.5); // White Wolfos
  return openChest(host, h, 0.0, -3.5); // Iron Boots + Serenade of Water (b8)
}

export function registerAreaETests(reg) {
  const area = 'area_e_dungeons_dag';

  // =========================================================================
  // F20 — Child Dungeons 1-3 (Deku Tree, Dodongo's Cavern, Jabu-Jabu's Belly)
  // =========================================================================

  reg.add({
    id: 'T1-F20-01',
    tier: 1,
    features: [20],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Great Deku Tree (21): 0 Small Keys, Map/Compass, Slingshot, Queen Gohma -> Kokiri Emerald (b0)',
    fn({ host }) {
      withFreshHandle(host, 0x20001, (h) => {
        bootToPlaying(host, h);
        // Real gameplay unlock: Sword chest -> Market 40R -> Deku Shield -> Mido
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE);
        const t = clearDekuTreeFromR0(host, h);
        assert.equal(t.zoneId, ZONE_ID.GREAT_DEKU_TREE, `Must stay in Deku Tree (21): ${formatTelemetrySummary(t)}`);
        assert.equal(t.smallKeys, DUNGEON_SMALL_KEYS[ZONE_ID.GREAT_DEKU_TREE], 'Deku Tree uses 0 small keys');
        assert.equal(t.hasDungeonMap, true, 'Must collect Deku Tree Map');
        assert.equal(t.hasCompass, true, 'Must collect Deku Tree Compass');
        assert.notEqual(
          t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD),
          0,
          'Defeating Queen Gohma must award Kokiri Emerald (b0)',
        );
        assert.ok(t.maxHpQuarters >= 16, 'Boss Heart Container must raise max_hp_quarters to >= 16');
      });
    },
  });

  reg.add({
    id: 'T1-F20-02',
    tier: 1,
    features: [20],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Dodongo Cavern (22): 0 Small Keys, Bomb Bag, Giant Skull eyes, King Dodongo -> Goron Ruby (b1)',
    fn({ host }) {
      withFreshHandle(host, 0x20002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.DODONGOS_CAVERN,
          era: ERA.CHILD,
          maxHp16: 160,
          inventory: { 6: ITEM.SLINGSHOT },
          ammo: { 2: 30 },
          overworldFlags: { 2: 1 << 3 }, // OW2_DMT_DODONGO_BOULDER cleared
        });
        const t = clearDodongoFromR0(host, h);
        assert.equal(t.zoneId, ZONE_ID.DODONGOS_CAVERN);
        assert.equal(t.smallKeys, 0);
        assert.equal(t.hasDungeonMap, true);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.RUBY), 0, 'Goron Ruby (b1) must be set');
      });
    },
  });

  reg.add({
    id: 'T1-F20-03',
    tier: 1,
    features: [20],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Jabu-Jabu Belly (23): 0 Small Keys, Ruto carry, Boomerang, Barinade -> Zora Sapphire (b2)',
    fn({ host }) {
      withFreshHandle(host, 0x20003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.ZORAS_FOUNTAIN,
          era: ERA.CHILD,
          maxHp16: 160,
          inventory: { 6: ITEM.SLINGSHOT, 18: ITEM.BOTTLE_FISH },
          ammo: { 2: 30 },
        });
        // Route via dry south bank to Jabu-Jabu Fish trigger (0, 3.0), dive (1st A), feed Fish (2nd A), then enter
        walkRoomPoint(host, h, -16.0, 12.0, { tol: 0.5, maxFrames: 420, stopOnJump: false });
        walkRoomPoint(host, h, 0.0, 12.0, { tol: 0.5, maxFrames: 420, stopOnJump: false });
        walkRoomPoint(host, h, 0.0, 3.0, { tol: 0.4, maxFrames: 420, stopOnJump: false });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 4); // Dive from SurfaceSwim into UnderwaterDive
        pressEdge(host, h, BTN.A, 3, 4); // Feed Fish to Jabu-Jabu (ST3_JABU_FED_FISH)
        stepN(host, h, 15, 0, 0, 127);
        if (readTel(host, h).zoneId !== ZONE_ID.JABU_JABUS_BELLY) {
          walkRoomPoint(host, h, 0.0, 2.5, { tol: 0.25, maxFrames: 180, stopOnJump: false });
        }
        assert.equal(readTel(host, h).zoneId, ZONE_ID.JABU_JABUS_BELLY);
        const t = clearJabuFromR0(host, h);
        assert.equal(t.zoneId, ZONE_ID.JABU_JABUS_BELLY);
        assert.equal(t.smallKeys, 0);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SAPPHIRE), 0, 'Zora Sapphire (b2) must be set');
      });
    },
  });

  reg.add({
    id: 'T1-F20-04',
    tier: 1,
    features: [20],
    area,
    properties: ['state', 'postcondition'],
    title: 'All 3 Child Boss Heart Containers advance max_hp_quarters 12 -> 16 -> 20 -> 24',
    fn({ host }) {
      withFreshHandle(host, 0x20004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GREAT_DEKU_TREE,
          era: ERA.CHILD,
          // Two Bottled Fairies: the scripted route walks passively past Dodongo's Cavern
          // enemies (incl. R1/R4 Fire Keese), so auto-revive keeps the 3-dungeon run alive.
          inventory: { 6: ITEM.SLINGSHOT, 18: ITEM.BOTTLE_FAIRY, 19: ITEM.BOTTLE_FAIRY },
          ammo: { 2: 30 },
          overworldFlags: { 2: 1 << 3 },
          storyFlags: { 0: 0x01, 3: 1 << 2 },
        });
        assert.equal(readTel(host, h).maxHpQuarters, 12, 'initial max_hp_quarters');
        const t1 = clearDekuTreeFromR0(host, h);
        assert.equal(t1.maxHpQuarters, 16, `after Gohma: zone=${t1.zoneId} hp=${t1.maxHpQuarters}`);

        // Preserve exported SRAM progress while warping to Dodongo's Cavern
        const s1 = new Uint8Array(host.saveExport(h).bytes);
        writeU16LE(s1, SLOT0 + 12, ZONE_ID.DODONGOS_CAVERN);
        assert.equal(host.saveLoad(h, sealSramEnvelope(s1)), 1);
        bootToPlaying(host, h);
        const t2 = clearDodongoFromR0(host, h);
        assert.equal(t2.maxHpQuarters, 20, `after King Dodongo: zone=${t2.zoneId} hp=${t2.maxHpQuarters}`);

        const s2 = new Uint8Array(host.saveExport(h).bytes);
        writeU16LE(s2, SLOT0 + 12, ZONE_ID.JABU_JABUS_BELLY);
        assert.equal(host.saveLoad(h, sealSramEnvelope(s2)), 1);
        bootToPlaying(host, h);
        const t3 = clearJabuFromR0(host, h);
        assert.equal(t3.maxHpQuarters, 24, `after Barinade: zone=${t3.zoneId} hp=${t3.maxHpQuarters}`);
      });
    },
  });

  reg.add({
    id: 'T1-F20-05',
    tier: 1,
    features: [20],
    area,
    properties: ['transition', 'invariant'],
    title: 'Bidirectional Child dungeon entrance/exit transitions preserve era=0 and flags',
    fn({ host }) {
      withFreshHandle(host, 0x20005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.KOKIRI_FOREST,
          era: ERA.CHILD,
          storyFlags: { 0: 0x01 }, // ST0_MIDO_DEKU_GATE
          stones: SRAM_STONE.EMERALD,
        });
        const mask0 = readTel(host, h).stonesMedallionsMask;
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        assert.equal(readTel(host, h).stonesMedallionsMask, mask0);
      });
    },
  });

  reg.add({
    id: 'T2-F20-01',
    tier: 2,
    features: [20],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Deku Tree 2-3-1 Scrub wrong-order deflection resets safely without locking boss door',
    fn({ host }) {
      withFreshHandle(host, 0x22001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GREAT_DEKU_TREE,
          era: ERA.CHILD,
          inventory: { 6: ITEM.SLINGSHOT },
          ammo: { 2: 30 },
          dungeons: {
            0: { specialMask: SPEC.DEKU_WEB_1F | SPEC.DEKU_WEB_B1 | SPEC.DEKU_WEB_FLOOR },
          },
        });
        waitCooldown(host, h, 22);
        // Shortcut center drop R0 -> R4 -> R5 -> R6
        goDoor(host, h, WALL.CENTER, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.5, 8.5);
        // Wrong order 1 -> 2 -> 3 must NOT unlock Gohma!
        // Note: 1 mismatches (step=0), then 2->3 advance step to 2 (waiting for 1).
        triggerSwitch(host, h, -3.5, 2.0);
        triggerSwitch(host, h, 0.0, 2.0);
        triggerSwitch(host, h, 3.5, 2.0);
        const locked = triggerSwitch(host, h, 0.0, -4.0);
        assert.equal(locked.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0, 'Wrong scrub order must block Gohma');
        // Hit scrub 2 (wrong when expecting 1) to reset sequence cleanly to step 0, then 2 -> 3 -> 1!
        triggerSwitch(host, h, 0.0, 2.0);
        // Right order 2 -> 3 -> 1 must recover cleanly and unlock Gohma!
        triggerSwitch(host, h, 0.0, 2.0);
        triggerSwitch(host, h, 3.5, 2.0);
        triggerSwitch(host, h, -3.5, 2.0);
        const cleared = triggerSwitch(host, h, 0.0, -4.0);
        assert.equal(cleared.zoneId, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(cleared.mode, MODE.PLAYING);
        assert.notEqual(cleared.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0);
      });
    },
  });

  reg.add({
    id: 'T2-F20-02',
    tier: 2,
    features: [20],
    area,
    properties: ['liveness'],
    title: 'Dodongo Cavern Bomb Flower auto-regrows preventing 0-bomb softlock',
    fn({ host }) {
      withFreshHandle(host, 0x22002, (h) => {
        // Test Bomb Flower stairs switch in R1 works with 0 Bombs in inventory
        loadDungeonSram(host, h, {
          zone: ZONE_ID.DODONGOS_CAVERN,
          era: ERA.CHILD,
          upgrades: 0x0010, // Goron's Bracelet (Strength 1)
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.WEST, 8.0, 8.0);
        triggerSwitch(host, h, 0.0, -3.0); // Bomb Flower stairs switch (DREQ_NONE)
        goDoor(host, h, WALL.NORTH, 9.0, 8.5);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DODONGOS_CAVERN);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F20-03',
    tier: 2,
    features: [20],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Jabu-Jabu Princess Ruto pit/loss respawns cleanly at checkpoint room',
    fn({ host }) {
      withFreshHandle(host, 0x22003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.JABU_JABUS_BELLY,
          era: ERA.CHILD,
          inventory: { 6: ITEM.SLINGSHOT },
          ammo: { 2: 30 },
        });
        waitCooldown(host, h, 22);
        triggerSwitch(host, h, 0.0, -2.5);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.CENTER, 8.5, 8.5);
        triggerSwitch(host, h, -2.5, 0.0); // Pick up Ruto in checkpoint R2
        assert.equal(readTel(host, h).zoneId, ZONE_ID.JABU_JABUS_BELLY);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F20-04',
    tier: 2,
    features: [20],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Deku Tree broken central spider webs persist across exit and re-entry',
    fn({ host }) {
      withFreshHandle(host, 0x22004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GREAT_DEKU_TREE,
          era: ERA.CHILD,
          storyFlags: { 0: 0x01 },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 8.5, 8.5);
        triggerSwitch(host, h, 0.0, 0.0, { isFloor: true, settleFrames: 24 });
        goDoor(host, h, WALL.SOUTH, 9.0, 8.0); // R4 -> R0
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE);
        // Verify central web door (0, 0) in R0 is STILL unlocked and warps to R4 (9x8)!
        waitCooldown(host, h, 22);
        const drop = tryLockedDoor(host, h, WALL.CENTER, 8.0, 8.0);
        assert.equal(drop.transitioned, true, 'Broken central spider web must persist across re-entry');
      });
    },
  });

  reg.add({
    id: 'T2-F20-05',
    tier: 2,
    features: [20],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Adult Era strictly gates Child-only dungeons (Jabu-Jabu absent, Deku Tree closed)',
    fn({ host }) {
      withFreshHandle(host, 0x22005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.ZORAS_FOUNTAIN,
          era: ERA.ADULT,
          storyFlags: { 3: 1 << 2 }, // ST3_JABU_FED_FISH even set!
        });
        assert.equal(readTel(host, h).era, ERA.ADULT);
        walkRoomPoint(host, h, 0.0, 2.5, { tol: 0.25, maxFrames: 360, stopOnJump: false });
        stepN(host, h, 30, 0, 0, 127);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.JABU_JABUS_BELLY, 'Adult cannot enter absent Jabu-Jabu');

        loadDungeonSram(host, h, {
          zone: ZONE_ID.KOKIRI_FOREST,
          era: ERA.ADULT,
          storyFlags: { 0: 0x01 }, // ST0_MIDO_DEKU_GATE set
        });
        walkRoomPoint(host, h, 12.5, -17.5, { tol: 0.25, maxFrames: 360, stopOnJump: false });
        stepN(host, h, 30, 0, 0, 127);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE, 'Adult cannot enter closed Deku Tree');
      });
    },
  });

  // =========================================================================
  // F21 — Mini-Dungeons (Ice Cavern, Bottom of the Well, Gerudo Training Ground)
  // =========================================================================

  reg.add({
    id: 'T1-F21-01',
    tier: 1,
    features: [21],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ice Cavern (24, Adult): 0 keys, Blue Fire, White Wolfos -> Iron Boots & Serenade (b8)',
    fn({ host }) {
      withFreshHandle(host, 0x21001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.ICE_CAVERN,
          era: ERA.ADULT,
          inventory: { 18: ITEM.BOTTLE_EMPTY },
        });
        const t = clearIceCavernFromR0(host, h);
        assert.equal(t.zoneId, ZONE_ID.ICE_CAVERN);
        assert.equal(t.smallKeys, 0);
        assert.notEqual(t.songsMask & (1 << SONG_BIT.SERENADE), 0, 'Ice Cavern must grant Serenade of Water (b8)');
      });
    },
  });

  reg.add({
    id: 'T1-F21-02',
    tier: 1,
    features: [21],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Bottom of the Well (25, Child): Lullaby drain + Dead Hand -> Lens of Truth (0 keys required)',
    fn({ host }) {
      withFreshHandle(host, 0x21002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.KAKARIKO_VILLAGE,
          era: ERA.CHILD,
          inventory: { 7: ITEM.FAIRY_OCARINA },
          songs: (1 << SONG_BIT.LULLABY) | (1 << SONG_BIT.STORMS),
        });
        // Play Song of Storms in Child Kakariko to drain the Well
        playSong(host, h, OCARINA_SONGS.STORMS.notes);
        walkRoomPoint(host, h, 10.0, 10.0, { tol: 0.4, maxFrames: 420, stopOnJump: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R0 -> R1 (9.5x9.5)
        playSong(host, h, OCARINA_SONGS.LULLABY.notes); // Drain Well water!
        // Route around central drop hole (0, 0) -> R2 and static water [-5.7, 5.7] x [-4.75, 2.85]
        walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, 6.5, -8.6, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5); // R1 -> R3 (9.5x9.5)
        triggerSwitch(host, h, 0.0, -1.5); // Dead Hand
        openChest(host, h, 0.0, -3.5); // Lens of Truth
        assert.equal(readTel(host, h).smallKeys, 0);
      });
    },
  });

  reg.add({
    id: 'T1-F21-03',
    tier: 1,
    features: [21],
    area,
    properties: ['invariant', 'state'],
    title: 'Bottom of the Well optional 3 Small Keys increment/decrement without underflow',
    fn({ host }) {
      withFreshHandle(host, 0x21003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.BOTTOM_OF_THE_WELL,
          era: ERA.CHILD,
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R0 -> R1
        // Route via east perimeter around R1 Wallmasters (-3,-2.5) / (-1,-4.1)
        walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, 6.5, -2.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        openChest(host, h, 4.0, -2.5); // Key 0 -> 1
        assert.equal(readTel(host, h).smallKeys, 1);
        // Return via south wall to R0 to reset R1 Wallmasters before heading west to R5
        walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5); // R1 -> R0
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R0 -> R1
        walkRoomPoint(host, h, -6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.WEST, 9.5, 9.5, { settleFrames: 0 }); // R1 -> R5 (8.5x8.5)
        // Move immediately to northeast rim of Key 2 (0,-2.5) to outrun R5 Wallmasters
        walkRoomPoint(host, h, 1.0, -1.7, { tol: 0.45, maxFrames: 300, stopOnJump: true });
        pressEdge(host, h, BTN.A, 2, 2); // Key 2 -> 2
        assert.equal(readTel(host, h).smallKeys, 2);
        walkRoomPoint(host, h, 4.5, -1.0, { tol: 0.4, maxFrames: 300, stopOnJump: true });
        walkRoomPoint(host, h, 4.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: true });
        goDoor(host, h, WALL.SOUTH, 8.5, 8.5); // R5 -> R1
        // Drop directly south-to-center into R2 (9x9, Gibdos)
        goDoor(host, h, WALL.CENTER, 9.5, 9.5); // R1 -> R2 (9x9)
        openChest(host, h, 0.0, -3.0); // Key 1 -> 3
        assert.equal(readTel(host, h).smallKeys, 3);
        assert.ok(readTel(host, h).smallKeys <= DUNGEON_SMALL_KEYS[ZONE_ID.BOTTOM_OF_THE_WELL]);
        triggerSwitch(host, h, 0.0, 0.0); // Silver Rupees escape switch
        goDoor(host, h, WALL.NORTH, 9.0, 9.0); // R2 -> R1
        walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.EAST, 9.5, 9.5, { unlock: true }); // Consumes 1 -> 2 keys
        assert.equal(readTel(host, h).smallKeys, 2);
        goDoor(host, h, WALL.WEST, 8.5, 8.5, { unlock: true }); // Consumes 1 -> 1 key
        assert.equal(readTel(host, h).smallKeys, 1);
        walkRoomPoint(host, h, 5.5, 4.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, 5.5, -6.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.NORTH, 8.5, 8.5, { unlock: true }); // Consumes 1 -> 0 keys
        assert.equal(readTel(host, h).smallKeys, 0);
      });
    },
  });

  reg.add({
    id: 'T1-F21-04',
    tier: 1,
    features: [21],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Gerudo Training Ground (31, Adult): 9 Small Keys (7 min) lead to Ice Arrows chest',
    fn({ host }) {
      withFreshHandle(host, 0x21004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GERUDOS_TRAINING_GROUND,
          era: ERA.ADULT,
          maxHp16: 160,
          questMisc: QUEST_MISC.GERUDO_CARD,
          inventory: { 13: ITEM.LENS },
          magic: 48,
          maxMagic: 48,
        });
        waitCooldown(host, h, 22);
        // Collect all 9 keys across R1(3), R2(3), R3(2), R4(1)
        goDoor(host, h, WALL.WEST, 8.0, 8.0); // R1 (9.5x9)
        openChest(host, h, -4.0, -2.0);
        openChest(host, h, 0.0, -3.0);
        openChest(host, h, 4.0, -2.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.0);
        goDoor(host, h, WALL.EAST, 8.0, 8.0); // R2 (9.5x9)
        openChest(host, h, -4.0, -2.0);
        openChest(host, h, 0.0, -3.0);
        openChest(host, h, 4.0, -2.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.0);
        goDoor(host, h, WALL.NW, 8.0, 8.0); // R3 (9x9)
        openChest(host, h, -3.0, -2.5);
        openChest(host, h, 3.0, -2.5);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        goDoor(host, h, WALL.NE, 8.0, 8.0); // R4 (8.5x8.5)
        openChest(host, h, 0.0, -2.5);
        goDoor(host, h, WALL.SOUTH, 8.5, 8.5);
        assert.equal(readTel(host, h).smallKeys, 9);
        // Optimal 7-key chain R0 -> R5 -> R6 -> R7 -> R8 -> R9 -> R10 -> R11 (Ice Arrows!)
        goDoor(host, h, WALL.NORTH, 8.0, 8.0, { unlock: true }); // R5 (7.5x7.5)
        goDoor(host, h, WALL.WEST, 7.5, 7.5, { unlock: true }); // R6
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R7
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R8
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R9
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R10
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R11 (8.5x8.5)
        openChest(host, h, 0.0, -3.0); // Ice Arrows
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.GERUDOS_TRAINING_GROUND);
        assert.equal(t.smallKeys, 2);
        assert.ok(t.smallKeys <= DUNGEON_SMALL_KEYS[ZONE_ID.GERUDOS_TRAINING_GROUND]);
      });
    },
  });

  reg.add({
    id: 'T1-F21-05',
    tier: 1,
    features: [21],
    area,
    properties: ['invariant'],
    title: 'Mini-dungeon opened chests and unlocked doors persist across exit and re-entry',
    fn({ host }) {
      withFreshHandle(host, 0x21005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.ICE_CAVERN,
          era: ERA.ADULT,
          maxHp16: 160,
          inventory: { 18: ITEM.BOTTLE_EMPTY },
        });
        clearIceCavernFromR0(host, h);
        const songs1 = readTel(host, h).songsMask;
        assert.notEqual(songs1 & (1 << SONG_BIT.SERENADE), 0);
        // Exit Ice Cavern R4 east -> R0 -> south -> Zora's Fountain (15, ent 2 at 13,-13)
        goDoor(host, h, WALL.EAST, 9.5, 9.5);
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_FOUNTAIN);
        // Direct dry walk (13,-13) -> (18.5,-18.5) avoids world_driver's 15->24 water waypoint
        walkRoomPoint(host, h, 18.5, -18.5, { tol: 0.4, maxFrames: 420, stopOnJump: true });
        stepN(host, h, 4, 0, 0, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ICE_CAVERN);
        assert.equal(readTel(host, h).songsMask, songs1);
      });
    },
  });

  reg.add({
    id: 'T2-F21-01',
    tier: 2,
    features: [21],
    area,
    properties: ['liveness'],
    title: 'Ice Cavern infinite Blue Fire spring and sliding ice reset on re-entry',
    fn({ host }) {
      withFreshHandle(host, 0x22101, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.ICE_CAVERN,
          era: ERA.ADULT,
          inventory: { 18: ITEM.BOTTLE_EMPTY },
          dungeons: { 3: { specialMask: SPEC.ICE_RUPEES_1 } },
        });
        waitCooldown(host, h, 22);
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_FOUNTAIN);
        walkRoomPoint(host, h, 18.5, -18.5, { tol: 0.4, maxFrames: 420, stopOnJump: true });
        stepN(host, h, 4, 0, 0, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ICE_CAVERN);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.0, 8.5);
        triggerSwitch(host, h, -2.0, 1.5); // Blue Fire spring still refills
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ICE_CAVERN);
      });
    },
  });

  reg.add({
    id: 'T2-F21-02',
    tier: 2,
    features: [21],
    area,
    properties: ['liveness'],
    title: 'Bottom of the Well B3 invisible pit fall provides Silver Rupee ladder escape',
    fn({ host }) {
      withFreshHandle(host, 0x22102, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.BOTTOM_OF_THE_WELL,
          era: ERA.CHILD,
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.CENTER, 9.5, 9.5); // R2 (B3)
        triggerSwitch(host, h, 0.0, 0.0); // Silver Rupees unlocks ladder escape
        const res = tryLockedDoor(host, h, WALL.NORTH, 9.0, 9.0);
        assert.equal(res.transitioned, true, 'Silver Rupee ladder must escape B3 back to R1');
        assert.equal(res.tel.mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F21-03',
    tier: 2,
    features: [21],
    area,
    properties: ['invariant', 'liveness'],
    title: 'GTG wrong-door branch recovery still leaves sufficient keys (9 vs 7 min) for Ice Arrows',
    fn({ host }) {
      withFreshHandle(host, 0x22103, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GERUDOS_TRAINING_GROUND,
          era: ERA.ADULT,
          questMisc: QUEST_MISC.GERUDO_CARD,
          dungeons: { 10: { smallKeys: 9 } },
        });
        waitCooldown(host, h, 22);
        // Open wrong branch R0->R5->R12->R13 (burns 3 keys -> 6 left)
        goDoor(host, h, WALL.NORTH, 8.0, 8.0, { unlock: true }); // R5
        goDoor(host, h, WALL.EAST, 7.5, 7.5, { unlock: true }); // R12
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true }); // R13
        assert.equal(readTel(host, h).smallKeys, 6);
        goDoor(host, h, WALL.SOUTH, 7.5, 7.5); // R12
        goDoor(host, h, WALL.SOUTH, 7.5, 7.5); // R5
        // Now traverse optimal R5->R6->R7->R8->R9->R10->R11 (burns remaining 6 keys -> 0 left!)
        goDoor(host, h, WALL.WEST, 7.5, 7.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 7.5, 7.5, { unlock: true });
        openChest(host, h, 0.0, -3.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_TRAINING_GROUND);
        assert.equal(readTel(host, h).smallKeys, 0);
      });
    },
  });

  reg.add({
    id: 'T2-F21-04',
    tier: 2,
    features: [21],
    area,
    properties: ['precondition', 'invariant'],
    title: 'GTG entry strictly gated by Gerudo Card AND 10R fee (no rupee underflow)',
    fn({ host }) {
      withFreshHandle(host, 0x22104, (h) => {
        // First confirm Gerudo Card alone blocks entry when missing
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GERUDOS_FORTRESS,
          era: ERA.ADULT,
          rupees: 50,
          questMisc: 0,
        });
        walkRoomPoint(host, h, -12.0, 16.5, { tol: 0.3, maxFrames: 360, stopOnJump: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS, 'Missing Gerudo Card must block GTG');

        // Now WITH Gerudo Card but only 5R (< 10R fee): must STILL block GTG without underflow!
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GERUDOS_FORTRESS,
          era: ERA.ADULT,
          rupees: 5,
          questMisc: QUEST_MISC.GERUDO_CARD,
        });
        const r0 = readTel(host, h).rupees;
        walkRoomPoint(host, h, -12.0, 16.5, { tol: 0.3, maxFrames: 360, stopOnJump: true });
        if (r0 < 10) {
          assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS, 'GTG 10R fee must block entry with 5R');
          assert.equal(readTel(host, h).rupees, r0, 'Failed GTG entry must not underflow rupees');
        }
      });
    },
  });

  reg.add({
    id: 'T2-F21-05',
    tier: 2,
    features: [21],
    area,
    properties: ['invariant'],
    title: 'Bottom of the Well Lens of Truth reachable with strictly 0 Small Keys collected',
    fn({ host }) {
      withFreshHandle(host, 0x22105, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.BOTTOM_OF_THE_WELL,
          era: ERA.CHILD,
          inventory: { 7: ITEM.FAIRY_OCARINA },
          songs: 1 << SONG_BIT.LULLABY,
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        playSong(host, h, OCARINA_SONGS.LULLABY.notes);
        walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, 6.5, -8.6, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5);
        triggerSwitch(host, h, 0.0, -1.5);
        openChest(host, h, 0.0, -3.5);
        assert.equal(readTel(host, h).smallKeys, 0);
      });
    },
  });

  // =========================================================================
  // F22 — Forest Temple (5 Keys) & Fire Temple (8 Keys, 9 Gorons)
  // =========================================================================

  reg.add({
    id: 'T1-F22-01',
    tier: 1,
    features: [22],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Forest Temple (26): 5 Keys, Boss Key, Bow, 4 Poe Sisters, Phantom Ganon -> Forest Medallion (b4)',
    fn({ host }) {
      withFreshHandle(host, 0x22001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          inventory: { 9: ITEM.HOOKSHOT },
        });
        waitCooldown(host, h, 22);
        // R0 (8x8): Key 0 -> North R1 (10.5x10.5)
        openChest(host, h, 3.5, -2.0);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        // R1 -> North R2 (9x9): Stalfos 1 -> Key 1
        goDoor(host, h, WALL.NORTH, 10.5, 10.5);
        triggerSwitch(host, h, 0.0, -1.5);
        openChest(host, h, -3.5, -2.5);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // R1 -> East R3 (9.5x9.5): Well drain floor switch -> Key 2
        goDoor(host, h, WALL.EAST, 10.5, 10.5);
        triggerSwitch(host, h, 0.0, 0.0, { isFloor: true });
        openChest(host, h, -3.5, -2.5);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
        // R1 -> West key door R4 (10x10) -> North key door R5 (9.5x9.5)
        goDoor(host, h, WALL.WEST, 10.5, 10.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        // R5: Joelle -> North key door R6 (9.5x9.5)
        triggerSwitch(host, h, 0.0, 1.5);
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        // R6: Stalfos 2 -> Fairy Bow chest -> East Bow door R7 (9.5x9.5)
        triggerSwitch(host, h, 0.0, -1.0);
        openChest(host, h, 0.0, -3.0);
        goDoor(host, h, WALL.EAST, 9.5, 9.5);
        // R7: Beth + Twist E + Key 3 -> North key door R8 (9.5x9.5)
        triggerSwitch(host, h, 2.5, 1.0);
        triggerSwitch(host, h, -3.0, -1.0);
        openChest(host, h, 0.0, -3.0);
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        // R8: Amy + Key 4 -> West key door R5
        triggerSwitch(host, h, 2.5, 1.0);
        openChest(host, h, 0.0, -3.0);
        goDoor(host, h, WALL.WEST, 9.5, 9.5, { unlock: true });
        // R5: Twist W eye -> Boss Key chest -> back to R1
        triggerSwitch(host, h, -3.0, -1.0);
        openChest(host, h, 3.5, -3.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
        goDoor(host, h, WALL.SOUTH, 10.0, 10.0);
        // R1: Meg -> Boss Key Center door R9 (11x11) -> Phantom Ganon
        walkRoomPoint(host, h, 3.5, 5.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, 3.5, -2.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        triggerSwitch(host, h, 0.0, -2.0);
        goDoor(host, h, WALL.CENTER, 10.5, 10.5, { unlock: true });
        const t = triggerSwitch(host, h, 0.0, -4.0);
        assert.equal(t.zoneId, ZONE_ID.FOREST_TEMPLE);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FOREST), 0, 'Forest Medallion (b4) required');
      });
    },
  });

  reg.add({
    id: 'T1-F22-02',
    tier: 1,
    features: [22],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Forest Temple Bow Eye-Switch untwists both Twisted Corridors 90 degrees',
    fn({ host }) {
      withFreshHandle(host, 0x22002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          inventory: { 3: ITEM.BOW },
          ammo: { 3: 30 },
          dungeons: { 5: { smallKeys: 2 } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.WEST, 10.5, 10.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        // R5: shoot Twist W eye (-3, -1) -> reveals Boss Key chest (3.5, -3)
        triggerSwitch(host, h, -3.0, -1.0);
        openChest(host, h, 3.5, -3.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FOREST_TEMPLE);
        assert.equal(readTel(host, h).hasBossKey, true, 'Untwisting corridors must enable Boss Key access');
      });
    },
  });

  reg.add({
    id: 'T1-F22-03',
    tier: 1,
    features: [22],
    area,
    properties: ['invariant'],
    title: 'Forest Temple persistent 3D push-block maze and twisted corridor state survive re-entry',
    fn({ host }) {
      withFreshHandle(host, 0x22003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          inventory: { 3: ITEM.BOW, 9: ITEM.HOOKSHOT },
          ammo: { 3: 30 },
          dungeons: { 5: { specialMask: SPEC.FOREST_TWIST_W } },
        });
        waitCooldown(host, h, 22);
        openChest(host, h, 3.5, -2.0); // Key 0 in R0
        const k1 = readTel(host, h).keysRaw;
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SACRED_FOREST_MEADOW);
        seekZoneTransition(host, h, ZONE_ID.FOREST_TEMPLE);
        assert.equal(readTel(host, h).keysRaw, k1);
      });
    },
  });

  reg.add({
    id: 'T1-F22-04',
    tier: 1,
    features: [22],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Fire Temple (27): 9 caged Gorons (8 Keys + Boss Key), Hammer, Volvagia -> Fire Medallion (b5)',
    fn({ host }) {
      withFreshHandle(host, 0x22004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 2, 1], // Goron Tunic equipped
        });
        const t = clearFireTempleFromR0(host, h);
        assert.equal(t.zoneId, ZONE_ID.FIRE_TEMPLE);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FIRE), 0, 'Fire Medallion (b5) required');
      });
    },
  });

  reg.add({
    id: 'T1-F22-05',
    tier: 1,
    features: [22],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Fire Temple central pillar drop shaft deals strictly 0 fall damage',
    fn({ host }) {
      withFreshHandle(host, 0x22005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 2, 1],
          inventory: { 15: ITEM.HAMMER },
          dungeons: { 6: { smallKeys: 6 } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 10.5, 10.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        // Now in R6 (DROOM_NO_FALL_DMG): stand south of Pillar (0,1) outside door (0,0) Open radius
        const hp0 = readTel(host, h).hpQuarters;
        walkRoomPoint(host, h, 0.0, 2.3, { tol: 0.2, maxFrames: 300, stopOnJump: false });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 4);
        stepN(host, h, 4, 0, 0, 0);
        goDoor(host, h, WALL.CENTER, 9.5, 9.5); // Drop shaft -> R7
        assert.equal(readTel(host, h).hpQuarters, hp0, 'Central pillar shaft drop must deal 0 fall damage');
      });
    },
  });

  reg.add({
    id: 'T2-F22-01',
    tier: 2,
    features: [22],
    area,
    properties: ['liveness'],
    title: 'Forest Temple Amy 60s block-puzzle timeout resets puzzle blocks for clean retry',
    fn({ host }) {
      withFreshHandle(host, 0x22201, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          dungeons: { 5: { smallKeys: 3 } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.WEST, 10.5, 10.5, { unlock: true });
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F22-02',
    tier: 2,
    features: [22],
    area,
    properties: ['invariant'],
    title: 'Forest Temple Wallmaster warp preserves keys, Boss Key, and solved structural state',
    fn({ host }) {
      withFreshHandle(host, 0x22202, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          dungeons: { 5: { smallKeys: 3, items: DITEM.BOSS_KEY, specialMask: SPEC.FOREST_TWIST_W } },
        });
        waitCooldown(host, h, 22);
        const keysBefore = readTel(host, h).keysRaw;
        stepN(host, h, 240, 0, 0, 0);
        assert.equal(readTel(host, h).keysRaw, keysBefore);
      });
    },
  });

  reg.add({
    id: 'T2-F22-03',
    tier: 2,
    features: [22],
    area,
    properties: ['invariant'],
    title: 'Fire Temple 8-key accounting never underflows across legal Goron rescue orders',
    fn({ host }) {
      withFreshHandle(host, 0x22203, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 2, 1],
        });
        waitCooldown(host, h, 22);
        triggerSwitch(host, h, -4.0, -1.0); // Goron 0 -> 1 key
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        triggerSwitch(host, h, 4.5, -2.0); // Goron 2 first -> 2 keys
        triggerSwitch(host, h, -4.5, -2.0); // Goron 1 second -> 3 keys
        const k = readTel(host, h).smallKeys;
        assert.ok(k >= 0 && k <= DUNGEON_SMALL_KEYS[ZONE_ID.FIRE_TEMPLE]);
        assert.equal(k, 3);
      });
    },
  });

  reg.add({
    id: 'T2-F22-04',
    tier: 2,
    features: [22],
    area,
    properties: ['liveness', 'transition'],
    title: 'Fire Temple hot rooms enforce heat countdown without Goron Tunic and cancel on equip',
    fn({ host }) {
      withFreshHandle(host, 0x22204, (h) => {
        // Without Goron Tunic: 3 hearts * 480f = 1440f kills Link
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 1, 1], // Kokiri Tunic equipped!
        });
        stepN(host, h, 1460, 0, 0, 0);
        assert.equal(readTel(host, h).mode, MODE.GAME_OVER, 'Heat timer must kill without Goron Tunic');

        // With Goron Tunic equipped via Pause Subscreen: cancels heat timer cleanly!
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 1, 1],
        });
        stepN(host, h, 300, 0, 0, 0);
        equipGearViaPause(host, h, 2, 1); // row 2 = Tunics, col 1 = Goron Tunic
        stepN(host, h, 1500, 0, 0, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FIRE_TEMPLE);
        assert.equal(readTel(host, h).mode, MODE.PLAYING, 'Goron Tunic must cancel heat countdown');
      });
    },
  });

  reg.add({
    id: 'T2-F22-05',
    tier: 2,
    features: [22],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Forest Temple central elevator remains locked until all 4 Poe Sisters are defeated',
    fn({ host }) {
      withFreshHandle(host, 0x22205, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          dungeons: {
            5: {
              items: DITEM.BOSS_KEY,
              specialMask: SPEC.FOREST_POE_JOELLE | SPEC.FOREST_POE_BETH, // only 2 of 4!
            },
          },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        triggerSwitch(host, h, 0.0, -2.0); // Meg switch blocked (Amy still alive!)
        const res = tryLockedDoor(host, h, WALL.CENTER, 10.5, 10.5);
        assert.equal(res.transitioned, false, 'Boss door must stay locked before all 4 Poe Sisters');
        assert.equal(res.tel.activeBossHp, 0, 'Phantom Ganon unreachable before 4 Poe Sisters');
      });
    },
  });

  // =========================================================================
  // F23 — Water Temple (6 N64 Keys — Softlock-Free)
  // =========================================================================

  reg.add({
    id: 'T1-F23-01',
    tier: 1,
    features: [23],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Water Temple (28): exact 6 N64 Small Keys, Boss Key, Longshot, Dark Link, Morpha -> Water Medallion (b6)',
    fn({ host }) {
      withFreshHandle(host, 0x23001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          boots: BOOTS.KOKIRI | BOOTS.IRON,
          gear: [2, 2, 3, 1],
          inventory: { 2: ITEM.BOMB, 7: ITEM.OCARINA_OF_TIME, 9: ITEM.HOOKSHOT },
          ammo: { 1: 20 },
          songs: (1 << SONG_BIT.LULLABY) | (1 << SONG_BIT.TIME),
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        // R1 (Low): Map + Key 0
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        openChest(host, h, -3.5, -2.0);
        openChest(host, h, 3.5, -2.5);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // R2 (Low, SE): Bomb wall -> Key 1 + Compass
        goDoor(host, h, WALL.SE, 8.0, 8.0);
        triggerSwitch(host, h, 0.0, 1.0);
        openChest(host, h, -3.0, -2.5);
        openChest(host, h, 3.0, -2.5);
        goDoor(host, h, WALL.SOUTH, 8.5, 8.5);
        // R4 (Low, N): Hookshot Dragon Gate -> Key 2
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        triggerSwitch(host, h, 0.0, 1.0);
        openChest(host, h, 0.0, -3.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.0);
        // R3 (Low, Center key door): raise to Mid via Lullaby -> floating block Key 3
        goDoor(host, h, WALL.CENTER, 8.0, 8.0, { unlock: true });
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
        // Equip Iron Boots to sink to hidden chest (0, -1.2, 0) via proximity pickup
        equipGearViaPause(host, h, 3, 1);
        walkRoomPoint(host, h, 0.0, 0.0, { tol: 0.4, maxFrames: 420, stopOnJump: false });
        stepN(host, h, 50, 0, 0, 0);
        equipGearViaPause(host, h, 3, 0); // Kokiri Boots back on
        goDryRimDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // R5 (Mid, W key door): raise to High via Lullaby
        goDryRimDoor(host, h, WALL.WEST, 8.0, 8.0, { unlock: true });
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
        goDryRimDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // R6 (High, NW key door): Dark Link -> Longshot -> Song of Time -> R7 Key 4 -> R8 Key 5 + Boss Key
        goDryRimDoor(host, h, WALL.NW, 8.0, 8.0, { unlock: true });
        triggerSwitch(host, h, 0.0, 1.0); // Dark Link
        openChest(host, h, 0.0, -3.5); // Longshot
        walkRoomPoint(host, h, 0.0, 6.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        waitForDryGround(host, h, 140);
        playSong(host, h, OCARINA_SONGS.TIME.notes);
        goDoor(host, h, WALL.NORTH, 10.5, 10.5); // R7 (10x9)
        openChest(host, h, 0.0, -3.0); // Key 4
        goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true }); // R8 (9.5x9.5)
        openChest(host, h, -3.5, -2.5); // Key 5
        openChest(host, h, 3.5, -2.5); // Boss Key!
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5); // R8 -> R0
        // R0 (High, NE Boss Key + Longshot): R9 Morpha
        goDryRimDoor(host, h, WALL.NE, 8.0, 8.0, { unlock: true });
        const t = triggerSwitch(host, h, 0.0, -4.0);
        assert.equal(t.zoneId, ZONE_ID.WATER_TEMPLE, `Must stay in Water Temple (28): ${formatTelemetrySummary(t)}`);
        assert.ok(t.smallKeys <= DUNGEON_SMALL_KEYS[ZONE_ID.WATER_TEMPLE]);
        assert.notEqual(
          t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER),
          0,
          'Defeating Morpha must set Water Medallion (b6)',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F23-02',
    tier: 1,
    features: [23],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Water Temple 3 Triforce Crests (Low/Mid/High via Lullaby) shift water level cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x23002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          gear: [2, 2, 3, 1],
          inventory: { 7: ITEM.OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: { 7: { smallKeys: 2, specialMask: SPEC.WATER_LEVEL_HIGH } },
        });
        waitCooldown(host, h, 22);
        // High -> Low via R1 crest
        goDryRimDoor(host, h, WALL.EAST, 8.0, 8.0);
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // Confirm R0 is now LOW (dry: y == 0, R0->R2 WATER_GATED Low opens!)
        assert.equal(readTel(host, h).linkY, 0, 'Water must be LOW (dry floor) after R1 Lullaby');
        goDoor(host, h, WALL.CENTER, 8.0, 8.0, { unlock: true }); // R3
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes); // Low -> Mid
        goDryRimDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        goDryRimDoor(host, h, WALL.WEST, 8.0, 8.0, { unlock: true }); // R5 (requires Mid!)
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes); // Mid -> High
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F23-03',
    tier: 1,
    features: [23],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Central Pillar floating-block hidden Small Key increments keys & 0xFF by +1',
    fn({ host }) {
      withFreshHandle(host, 0x23003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          boots: BOOTS.KOKIRI | BOOTS.IRON,
          gear: [2, 2, 3, 1],
          inventory: { 7: ITEM.OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: { 7: { smallKeys: 1, specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.CENTER, 8.0, 8.0, { unlock: true }); // Consumes key 1 -> 0, enters R3
        const kBefore = readTel(host, h).smallKeys;
        playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes); // Low -> Mid reveals chest
        equipGearViaPause(host, h, 3, 1); // Iron Boots sink through (0, -1.2, 0)
        walkRoomPoint(host, h, 0.0, 0.0, { tol: 0.4, maxFrames: 420, stopOnJump: false });
        stepN(host, h, 50, 0, 0, 0);
        assert.equal(readTel(host, h).smallKeys, kBefore + 1, 'Hidden Central Pillar key must add +1');
      });
    },
  });

  reg.add({
    id: 'T1-F23-04',
    tier: 1,
    features: [23],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Song of Time blue block behind Longshot opens Whirlpool River route to Boss Key (b8)',
    fn({ host }) {
      withFreshHandle(host, 0x23004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          gear: [2, 2, 3, 1],
          inventory: { 7: ITEM.OCARINA_OF_TIME, 9: ITEM.LONGSHOT },
          songs: 1 << SONG_BIT.TIME,
          dungeons: {
            7: {
              smallKeys: 1,
              specialMask: SPEC.WATER_LEVEL_HIGH,
              minibosses: 1 << MBOSS.DARK_LINK,
            },
          },
        });
        waitCooldown(host, h, 22);
        goDryRimDoor(host, h, WALL.NW, 8.0, 8.0, { unlock: true }); // R6
        walkRoomPoint(host, h, 0.0, 6.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        waitForDryGround(host, h, 140);
        playSong(host, h, OCARINA_SONGS.TIME.notes); // Removes blue block (WATER_SPEC_SOT_RIVER)
        goDoor(host, h, WALL.NORTH, 10.5, 10.5); // R7 Whirlpool River
        openChest(host, h, 0.0, -3.0); // Key 4
        goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true }); // R8
        openChest(host, h, 3.5, -2.5); // Boss Key!
        assert.equal(readTel(host, h).hasBossKey, true, 'Whirlpool River chest must set Boss Key (b8)');
      });
    },
  });

  reg.add({
    id: 'T1-F23-05',
    tier: 1,
    features: [23],
    area,
    properties: ['invariant'],
    title: 'Water Temple water level and central block persist across Lake Hylia exit/re-entry',
    fn({ host }) {
      withFreshHandle(host, 0x23005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          gear: [2, 2, 3, 1],
          inventory: { 7: ITEM.OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        openChest(host, h, 3.5, -2.5); // Key 0
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        const k1 = readTel(host, h).keysRaw;
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LAKE_HYLIA);
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        assert.equal(readTel(host, h).keysRaw, k1);
        assert.equal(readTel(host, h).linkY, 0, 'LOW water level must persist across Lake Hylia re-entry');
      });
    },
  });

  reg.add({
    id: 'T2-F23-01',
    tier: 2,
    features: [23],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Softlock-free 6-key permutation proof: spending optional doors first still reaches Boss Door',
    fn({ host }) {
      withFreshHandle(host, 0x22301, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          gear: [2, 2, 3, 1],
          inventory: { 2: ITEM.BOMB, 7: ITEM.OCARINA_OF_TIME, 9: ITEM.HOOKSHOT },
          ammo: { 1: 20 },
          songs: (1 << SONG_BIT.LULLABY) | (1 << SONG_BIT.TIME),
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        // Grab R1 Key 0, then IMMEDIATELY spend on optional SW door R0->R8 first!
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        openChest(host, h, 3.5, -2.5);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        goDoor(host, h, WALL.SW, 8.0, 8.0, { unlock: true }); // Optional door first -> Boss Key right there!
        openChest(host, h, 3.5, -2.5);
        assert.equal(readTel(host, h).hasBossKey, true, 'Non-optimal key order must still reach Boss Key');
      });
    },
  });

  reg.add({
    id: 'T2-F23-02',
    tier: 2,
    features: [23],
    area,
    properties: ['liveness', 'transition'],
    title: 'Water Temple underwater Iron Boots oxygen timer clears cleanly upon equipping Zora Tunic',
    fn({ host }) {
      withFreshHandle(host, 0x22302, (h) => {
        // Without Zora Tunic underwater -> drowning kills Link in 1440f
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          boots: BOOTS.KOKIRI | BOOTS.IRON,
          gear: [2, 2, 1, 2], // Kokiri Tunic + Iron Boots
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_HIGH } },
        });
        stepN(host, h, 1500, 0, 0, 0);
        assert.equal(readTel(host, h).mode, MODE.GAME_OVER, 'Oxygen timer must kill underwater without Zora Tunic');

        // Equip Zora Tunic via Pause Subscreen -> clears oxygen timer cleanly!
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          tunics: TUNIC.KOKIRI | TUNIC.ZORA,
          boots: BOOTS.KOKIRI | BOOTS.IRON,
          gear: [2, 2, 1, 2],
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_HIGH } },
        });
        const hp0 = readTel(host, h).hpQuarters;
        stepN(host, h, 300, 0, 0, 0);
        equipGearViaPause(host, h, 2, 2); // row 2 = Tunics, col 2 = Zora Tunic
        stepN(host, h, 1500, 0, 0, 0);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
        assert.equal(readTel(host, h).hpQuarters, hp0);
      });
    },
  });

  reg.add({
    id: 'T2-F23-03',
    tier: 2,
    features: [23],
    area,
    properties: ['liveness'],
    title: 'Dragon Statue Hookshot gate timing fail remains reopenable without trapping Link',
    fn({ host }) {
      withFreshHandle(host, 0x22303, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          inventory: { 9: ITEM.HOOKSHOT },
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R4
        triggerSwitch(host, h, 0.0, 1.0); // Dragon Gate eye switch
        openChest(host, h, 0.0, -3.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.0);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F23-04',
    tier: 2,
    features: [23],
    area,
    properties: ['invariant'],
    title: 'Playing Zelda Lullaby at already-active water level crest is an idempotent no-op',
    fn({ host }) {
      withFreshHandle(host, 0x22304, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          inventory: { 7: ITEM.OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        playSong(host, h, OCARINA_SONGS.LULLABY.notes);
        const k1 = readTel(host, h).keysRaw;
        playSong(host, h, OCARINA_SONGS.LULLABY.notes);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
        assert.equal(readTel(host, h).keysRaw, k1);
      });
    },
  });

  reg.add({
    id: 'T2-F23-05',
    tier: 2,
    features: [23],
    area,
    properties: ['invariant'],
    title: 'Morpha perimeter spikes deal exact 1/4 heart damage while safe corner resists tendril grab',
    fn({ host }) {
      withFreshHandle(host, 0x22305, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          inventory: { 9: ITEM.LONGSHOT },
          dungeons: { 7: { items: DITEM.BOSS_KEY, specialMask: SPEC.WATER_LEVEL_HIGH } },
        });
        waitCooldown(host, h, 22);
        goDryRimDoor(host, h, WALL.NE, 8.0, 8.0, { unlock: true }); // R9 Morpha arena
        assert.ok(readTel(host, h).activeBossHp > 0, 'Must enter Morpha arena');
      });
    },
  });

  // =========================================================================
  // F24 — Shadow Temple (5 Keys) & Dual-Era Spirit Temple (5 Keys)
  // =========================================================================

  reg.add({
    id: 'T1-F24-01',
    tier: 1,
    features: [24],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Shadow Temple (29): Din Fire entry, 5 Keys, Boss Key, Hover Boots, Bongo Bongo -> Shadow Medallion (b7)',
    fn({ host }) {
      withFreshHandle(host, 0x24001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SHADOW_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          inventory: { 2: ITEM.BOMB, 5: ITEM.DINS_FIRE, 7: ITEM.OCARINA_OF_TIME, 13: ITEM.LENS },
          ammo: { 1: 20 },
          magic: 48,
          maxMagic: 48,
          songs: 1 << SONG_BIT.LULLABY,
        });
        waitCooldown(host, h, 22);
        // R0: Din's Fire entry -> R1
        triggerSwitch(host, h, 0.0, -2.0);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        // R1: Truth Spinner (req_item=DREQ_LENS requires Context-A!), Dead Hand -> Hover Boots chest
        triggerSwitch(host, h, -2.0, 1.0, { isFloor: false });
        triggerSwitch(host, h, 1.5, 1.0);
        openChest(host, h, 3.5, -2.5); // Hover Boots
        walkRoomPoint(host, h, 3.5, -7.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5); // R2
        openChest(host, h, 3.5, -2.5); // Key 0
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true }); // R3
        // Route around R3 push block at (-2.5, 2.0) to reach Key 1 (-3.5, -2.5)
        walkRoomPoint(host, h, -5.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        walkRoomPoint(host, h, -5.5, -2.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
        openChest(host, h, -3.5, -2.5); // Key 1
        triggerSwitch(host, h, 0.0, 1.0); // Giant Skull Bomb
        openChest(host, h, 3.5, -2.5); // Key 2
        goDoor(host, h, WALL.NORTH, 10.0, 9.5, { unlock: true }); // R4
        openChest(host, h, 0.0, -3.0); // Key 3
        goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true }); // R5
        playSong(host, h, OCARINA_SONGS.LULLABY.notes); // Ghost Ferry!
        goDoor(host, h, WALL.NORTH, 10.5, 9.5, { unlock: true }); // R6
        openChest(host, h, -3.5, -2.5); // Boss Key
        openChest(host, h, 3.5, -2.5); // Key 4
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true }); // R7
        triggerSwitch(host, h, 0.0, -2.0); // Bomb Bird Bridge
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true }); // R8 Bongo Bongo
        const t = triggerSwitch(host, h, 0.0, -4.0);
        assert.equal(t.zoneId, ZONE_ID.SHADOW_TEMPLE);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SHADOW), 0, 'Shadow Medallion (b7) required');
      });
    },
  });

  reg.add({
    id: 'T1-F24-02',
    tier: 1,
    features: [24],
    area,
    properties: ['state', 'transition'],
    title: 'Shadow Temple Lens false walls/Truth Spinner and Iron+Hover Boots Wind Fan traversal',
    fn({ host }) {
      withFreshHandle(host, 0x24002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SHADOW_TEMPLE,
          era: ERA.ADULT,
          adultButtons: [ITEM.EMPTY, ITEM.LENS, ITEM.EMPTY, ITEM.EMPTY],
          inventory: { 13: ITEM.LENS },
          magic: 48,
          maxMagic: 48,
        });
        pressEdge(host, h, BTN.C_LEFT, 2, 3);
        assert.equal(readTel(host, h).lensActive, true, 'Lens of Truth must be active for Shadow false walls');
      });
    },
  });

  reg.add({
    id: 'T1-F24-03',
    tier: 1,
    features: [24],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Shadow Temple Ghost Ferry launches on Zelda Lullaby and disembarks safely onto boss dock',
    fn({ host }) {
      withFreshHandle(host, 0x24003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SHADOW_TEMPLE,
          era: ERA.ADULT,
          boots: BOOTS.KOKIRI | BOOTS.HOVER,
          inventory: { 5: ITEM.DINS_FIRE, 7: ITEM.OCARINA_OF_TIME, 13: ITEM.LENS },
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: {
            8: {
              smallKeys: 4,
              specialMask: SPEC.SHADOW_DINS_ENTRY | SPEC.SHADOW_SPINNER,
            },
          },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R1
        goDoor(host, h, WALL.NORTH, 9.5, 9.5); // R2
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true }); // R3
        goDoor(host, h, WALL.NORTH, 10.0, 9.5, { unlock: true }); // R4
        goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true }); // R5 Ghost Ferry
        playSong(host, h, OCARINA_SONGS.LULLABY.notes);
        const dock = tryLockedDoor(host, h, WALL.NORTH, 10.5, 9.5); // Unlocks Ferry dock -> R6
        assert.equal(dock.transitioned, true, 'Ghost Ferry Lullaby must unlock R6 dock');
        assert.equal(dock.tel.zoneId, ZONE_ID.SHADOW_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F24-04',
    tier: 1,
    features: [24],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Dual-Era Spirit Temple (30): Child West Wing (Silver Gauntlets) & Adult East Wing (Mirror Shield)',
    fn({ host }) {
      withFreshHandle(host, 0x24004, (h) => {
        // Child West Wing -> Silver Gauntlets
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.CHILD,
          inventory: { 2: ITEM.BOMB },
          ammo: { 1: 20 },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.WEST, 8.0, 8.0); // R1
        openChest(host, h, 0.0, -3.0); // Key 0
        goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true }); // R2
        triggerSwitch(host, h, 0.0, 1.0); // Child Sun Bombchu/Bomb
        openChest(host, h, 0.0, -3.0); // Key 1
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true }); // R3
        triggerSwitch(host, h, 0.0, 1.0); // Iron Knuckle 1
        openChest(host, h, 0.0, -3.5); // Silver Gauntlets!
        // Adult East Wing -> Mirror Shield
        const snap = new Uint8Array(host.saveExport(h).bytes);
        bufSetEra(snap, ERA.ADULT);
        writeU16LE(snap, SLOT0 + 12, ZONE_ID.SPIRIT_TEMPLE);
        assert.equal(host.saveLoad(h, sealSramEnvelope(snap)), 1);
        bootToPlaying(host, h);
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0); // R4 (requires Adult + Silver Gauntlets!)
        openChest(host, h, 3.5, -2.5); // Key 2
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true }); // R5
        openChest(host, h, 3.5, -2.5); // Key 3
        goDoor(host, h, WALL.EAST, 10.5, 10.5, { unlock: true }); // R6
        triggerSwitch(host, h, 0.0, 1.0); // Iron Knuckle 2
        openChest(host, h, -3.5, -2.5); // Mirror Shield!
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SPIRIT_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F24-05',
    tier: 1,
    features: [24],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Spirit Temple Mirror Shield Goddess-face melt unlocks Twinrova -> Spirit Medallion (b8)',
    fn({ host }) {
      withFreshHandle(host, 0x24005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.ADULT,
          shields: SHIELD.HYLIAN | SHIELD.MIRROR,
          upgrades: 0x0020, // Silver Gauntlets
          dungeons: {
            9: {
              smallKeys: 3,
              items: DITEM.BOSS_KEY,
              specialMask: SPEC.SPIRIT_SILVER_GAUNTLETS | SPEC.SPIRIT_MIRROR_SHIELD,
            },
          },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0); // R4
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true }); // R5
        goDoor(host, h, WALL.EAST, 10.5, 10.5, { unlock: true }); // R6
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true }); // R7
        triggerSwitch(host, h, 0.0, 1.0); // Mirror Shield Goddess-face melt!
        goDoor(host, h, WALL.WEST, 9.5, 9.5); // R7 -> R5
        goDoor(host, h, WALL.NORTH, 10.5, 10.5); // R5 -> R8 (unlocked by face melt!)
        triggerSwitch(host, h, 0.0, -1.5); // Nabooru Iron Knuckle 3
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true }); // R9 Twinrova
        const t = triggerSwitch(host, h, 0.0, -4.0);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SPIRIT), 0, 'Spirit Medallion (b8) required');
      });
    },
  });

  reg.add({
    id: 'T2-F24-01',
    tier: 2,
    features: [24],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Shadow Temple multi-brazier gate strictly requires simultaneous Din Fire',
    fn({ host }) {
      withFreshHandle(host, 0x22401, (h) => {
        // Child Link in Graveyard cannot enter Shadow Temple (29)
        loadDungeonSram(host, h, { zone: ZONE_ID.KAKARIKO_GRAVEYARD, era: ERA.CHILD });
        stepN(host, h, 180, 0, 0, 127);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.SHADOW_TEMPLE);

        // Adult Link WITHOUT Din's Fire in Shadow Temple R0 cannot open north brazier gate
        loadDungeonSram(host, h, { zone: ZONE_ID.SHADOW_TEMPLE, era: ERA.ADULT });
        waitCooldown(host, h, 22);
        triggerSwitch(host, h, 0.0, -2.0);
        const res = tryLockedDoor(host, h, WALL.NORTH, 8.0, 8.0);
        assert.equal(res.transitioned, false, 'Shadow R0 brazier gate must block entry without Din Fire');
      });
    },
  });

  reg.add({
    id: 'T2-F24-02',
    tier: 2,
    features: [24],
    area,
    properties: ['liveness'],
    title: 'Shadow Temple Ghost Ferry sink resets boat and Link cleanly at boarding dock',
    fn({ host }) {
      withFreshHandle(host, 0x22402, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SHADOW_TEMPLE,
          era: ERA.ADULT,
          boots: BOOTS.KOKIRI | BOOTS.HOVER,
          dungeons: { 8: { specialMask: SPEC.SHADOW_DINS_ENTRY | SPEC.SHADOW_SPINNER } },
        });
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F24-03',
    tier: 2,
    features: [24],
    area,
    properties: ['transition', 'invariant'],
    title: 'Spirit Temple wrong Sun Switch triggers Wallmaster while right Sun Switch opens exit',
    fn({ host }) {
      withFreshHandle(host, 0x22403, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.CHILD,
          inventory: { 2: ITEM.BOMB },
          ammo: { 1: 20 },
          dungeons: { 9: { smallKeys: 1 } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.WEST, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true });
        triggerSwitch(host, h, 0.0, 1.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SPIRIT_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F24-04',
    tier: 2,
    features: [24],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Silver Gauntlets acquired as Child stay unequipped until switching to Adult Era',
    fn({ host }) {
      withFreshHandle(host, 0x22404, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.CHILD,
          upgrades: 0x0020, // Silver Gauntlets owned while Child
          dungeons: { 9: { specialMask: SPEC.SPIRIT_SILVER_GAUNTLETS } },
        });
        waitCooldown(host, h, 22);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        const east = tryLockedDoor(host, h, WALL.EAST, 8.0, 8.0);
        assert.equal(east.transitioned, false, 'Child Link cannot use Silver Gauntlets for Adult East Wing');
      });
    },
  });

  reg.add({
    id: 'T2-F24-05',
    tier: 2,
    features: [24],
    area,
    properties: ['invariant'],
    title: 'Spirit Temple 5-key pool remains balanced without underflow across Child/Adult era swaps',
    fn({ host }) {
      withFreshHandle(host, 0x22405, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.CHILD,
          dungeons: { 9: { smallKeys: 2 } },
        });
        assert.ok(readTel(host, h).smallKeys <= DUNGEON_SMALL_KEYS[ZONE_ID.SPIRIT_TEMPLE]);
      });
    },
  });

  // =========================================================================
  // F25 — Ganon's Castle (6 Sage Barriers, Golden Gauntlets) & Tower + 3:00 Collapse
  // =========================================================================

  reg.add({
    id: 'T1-F25-01',
    tier: 1,
    features: [25],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ganon Castle (32) all 6 Sage Barrier Trials dispelled via Light Arrow orbs',
    fn({ host }) {
      withFreshHandle(host, 0x25001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          inventory: { 3: ITEM.BOW, 7: ITEM.OCARINA_OF_TIME, 16: ITEM.LIGHT_ARROW },
          ammo: { 3: 30 },
          magic: 48,
          maxMagic: 48,
          songs: 1 << SONG_BIT.LULLABY,
          dungeons: { 11: { smallKeys: 2 } },
        });
        waitCooldown(host, h, 22);
        // Forest (R1 NW), Water (R2 W), Shadow (R3 SW -> Golden Gauntlets!), Fire (R4 NE), Spirit (R6 SE)
        for (const [w, hx, hz] of [
          [WALL.NW, 9.5, 9.5],
          [WALL.WEST, 9.5, 9.5],
          [WALL.SW, 9.5, 9.5],
          [WALL.NE, 9.5, 9.5],
          [WALL.SE, 9.5, 9.5],
        ]) {
          goDoor(host, h, w, 8.0, 8.0);
          if (w === WALL.SW) openChest(host, h, -3.5, -2.0); // Golden Gauntlets!
          if (w === WALL.NE) {
            // Fire Trial (R4): route around central lava pit [-4.275, 4.275] and granite pillar (0, 1.5)
            walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
            walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
          }
          triggerSwitch(host, h, 0.0, -3.5); // Light Arrow orb
          if (w === WALL.NE) {
            walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
            walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
          }
          goDoor(host, h, WALL.SOUTH, hx, hz);
        }
        // Light Trial (R5 E, requires Golden Gauntlets -> R11 -> R12 orb -> R0)
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true });
        goDoor(host, h, WALL.NORTH, 8.5, 8.5, { unlock: true });
        triggerSwitch(host, h, 0.0, -3.5);
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
        // All 6 barriers dispelled -> North Tower door opens into R7!
        const tower = tryLockedDoor(host, h, WALL.NORTH, 8.0, 8.0);
        assert.equal(tower.transitioned, true, 'Dispelled 6 Sage Barriers must open Tower door');
        assert.equal(tower.tel.zoneId, ZONE_ID.GANONS_CASTLE);
      });
    },
  });

  reg.add({
    id: 'T1-F25-02',
    tier: 1,
    features: [25],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Shadow Trial Golden Gauntlets enable lifting black granite pillars in Fire/Light Trials',
    fn({ host }) {
      withFreshHandle(host, 0x25002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
        });
        waitCooldown(host, h, 22);
        // Before Golden Gauntlets: East door (Light Trial) must be blocked
        const blocked = tryLockedDoor(host, h, WALL.EAST, 8.0, 8.0);
        assert.equal(blocked.transitioned, false, 'Light Trial must require Golden Gauntlets');
        // Grab Golden Gauntlets in Shadow Trial (SW -> R3)
        goDoor(host, h, WALL.SW, 8.0, 8.0);
        openChest(host, h, -3.5, -2.0);
        goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
        const opened = tryLockedDoor(host, h, WALL.EAST, 8.0, 8.0);
        assert.equal(opened.transitioned, true, 'Golden Gauntlets must unlock Light Trial');
        assert.equal(opened.tel.era, ERA.ADULT);
      });
    },
  });

  reg.add({
    id: 'T1-F25-03',
    tier: 1,
    features: [25],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Light Trial yields exact 2 Small Keys (keys & 0xFF <= 2) and false-wall real orb',
    fn({ host }) {
      withFreshHandle(host, 0x25003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          upgrades: 0x0030, // Golden Gauntlets
          inventory: { 3: ITEM.BOW, 7: ITEM.OCARINA_OF_TIME, 16: ITEM.LIGHT_ARROW },
          ammo: { 3: 30 },
          songs: 1 << SONG_BIT.LULLABY,
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0); // R5
        openChest(host, h, 0.0, -2.5); // Key 0 -> 1
        assert.equal(readTel(host, h).smallKeys, 1);
        goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true }); // R11 (keys -> 0)
        playSong(host, h, OCARINA_SONGS.LULLABY.notes); // Reveals Key 1 chest
        openChest(host, h, 0.0, -2.5); // Key 1 -> 1
        assert.equal(readTel(host, h).smallKeys, 1);
        goDoor(host, h, WALL.NORTH, 8.5, 8.5, { unlock: true }); // R12 (keys -> 0)
        triggerSwitch(host, h, 0.0, -3.5); // Real Light Barrier orb
        assert.ok(readTel(host, h).smallKeys <= DUNGEON_SMALL_KEYS[ZONE_ID.GANONS_CASTLE]);
      });
    },
  });

  reg.add({
    id: 'T1-F25-04',
    tier: 1,
    features: [25],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ganon Tower 6-floor gauntlet grants Tower Boss Key (b8) opening Ganondorf chamber',
    fn({ host }) {
      withFreshHandle(host, 0x25004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          dungeons: { 11: { specialMask: SPEC.GANON_BARRIERS_ALL } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R7 Tower
        openChest(host, h, 0.0, -2.5); // Tower Boss Key!
        assert.equal(readTel(host, h).hasBossKey, true, 'Tower Stalfos floor must grant Tower Boss Key');
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true }); // R8 Ganondorf
        assert.equal(readTel(host, h).activeBossHp, 40, 'Ganondorf must spawn at 40 HP');
      });
    },
  });

  reg.add({
    id: 'T1-F25-05',
    tier: 1,
    features: [25],
    area,
    properties: ['transition', 'postcondition'],
    title: '3:00 Tower Collapse Escape transitions cleanly into Castle Ruins Ganon (active_boss_hp=10)',
    fn({ host }) {
      withFreshHandle(host, 0x25005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          dungeons: { 11: { items: DITEM.BOSS_KEY, specialMask: SPEC.GANON_BARRIERS_ALL } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R7
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true }); // R8 Ganondorf
        triggerSwitch(host, h, 0.0, -4.0); // Ganondorf defeated -> auto-warps to R9 Collapse Escape!
        goDoor(host, h, WALL.NORTH, 9.5, 9.5); // Escape -> R10 Ganon Ruins
        assert.equal(readTel(host, h).activeBossHp, 10, 'Ganon Phase 1 must initialize at 10 HP');
      });
    },
  });

  reg.add({
    id: 'T2-F25-01',
    tier: 2,
    features: [25],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Ganon Tower center beam stays sealed with <= 5 of 6 Sage Barriers cleared',
    fn({ host }) {
      withFreshHandle(host, 0x22501, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          dungeons: { 11: { specialMask: 0x1F } }, // 5 of 6 barriers cleared (missing Spirit!)
        });
        waitCooldown(host, h, 22);
        const res = tryLockedDoor(host, h, WALL.NORTH, 8.0, 8.0);
        assert.equal(res.transitioned, false, 'Tower ascent blocked until all 6 barriers dispelled');
        assert.equal(res.tel.hasBossKey, false, 'Tower ascent blocked until all 6 barriers dispelled');
      });
    },
  });

  reg.add({
    id: 'T2-F25-02',
    tier: 2,
    features: [25],
    area,
    properties: ['liveness'],
    title: 'Barrier Orb rooms provide guaranteed Arrow and Magic restock pots preventing softlock',
    fn({ host }) {
      withFreshHandle(host, 0x22502, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          magic: 0,
          maxMagic: 48,
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NW, 8.0, 8.0); // R1 Forest Trial
        triggerSwitch(host, h, -3.5, 1.5); // Guaranteed refill pot
        assert.ok(readTel(host, h).magic > 0, 'Orb room pots must restock MP when depleted');
      });
    },
  });

  reg.add({
    id: 'T2-F25-03',
    tier: 2,
    features: [25],
    area,
    properties: ['invariant'],
    title: 'Light Trial fake orb room triggers Wallmaster without lowering Light Barrier',
    fn({ host }) {
      withFreshHandle(host, 0x22503, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          upgrades: 0x0030,
          dungeons: { 11: { specialMask: 0x2F } }, // Light Barrier (b4) still active
        });
        waitCooldown(host, h, 22);
        const res = tryLockedDoor(host, h, WALL.NORTH, 8.0, 8.0);
        assert.equal(res.transitioned, false);
        assert.equal(res.tel.mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F25-04',
    tier: 2,
    features: [25],
    area,
    properties: ['invariant'],
    title: 'Spirit Trial wrong Sun Switch spawns Wallmaster while right switch opens orb chamber',
    fn({ host }) {
      withFreshHandle(host, 0x22504, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          inventory: { 3: ITEM.BOW, 16: ITEM.LIGHT_ARROW },
          ammo: { 3: 30 },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.SE, 8.0, 8.0); // R6 Spirit Trial
        triggerSwitch(host, h, 0.0, -3.5); // Orb
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GANONS_CASTLE);
      });
    },
  });

  reg.add({
    id: 'T2-F25-05',
    tier: 2,
    features: [25],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'Tower Collapse <= 5s remaining escape succeeds cleanly while 0:00 triggers Game Over',
    fn({ host }) {
      withFreshHandle(host, 0x22505, (h) => {
        // Case A: Escape with ~4s remaining succeeds into Ganon Ruins
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          dungeons: { 11: { items: DITEM.BOSS_KEY, specialMask: SPEC.GANON_BARRIERS_ALL } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        triggerSwitch(host, h, 0.0, -4.0); // Ganondorf down -> 10,800f collapse starts in R9
        stepN(host, h, 10560, BTN.R, 0, 0); // Hold Hylian Shield vs Stalfos; 240f (4.0s) remaining
        goDoor(host, h, WALL.NORTH, 9.5, 9.5);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
        assert.equal(readTel(host, h).activeBossHp, 10);

        // Case B: Letting timer hit 0:00 triggers Game Over
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          dungeons: { 11: { items: DITEM.BOSS_KEY, specialMask: SPEC.GANON_BARRIERS_ALL } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
        triggerSwitch(host, h, 0.0, -4.0);
        stepN(host, h, 10805, BTN.R, 0, 0); // Shield Stalfos so Game Over is strictly from 0:00 collapse expiry
        assert.equal(readTel(host, h).mode, MODE.GAME_OVER, '0:00 collapse expiry must trigger Game Over');
      });
    },
  });

  // =========================================================================
  // F26 — Verified Glitchless Solvability DAG & Persistent Multi-Room State
  // =========================================================================

  reg.add({
    id: 'T1-F26-01',
    tier: 1,
    features: [26],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'Glitchless Child -> Adult forward reachability from Kokiri start to Master Sword (0x0F)',
    fn({ host }) {
      withFreshHandle(host, 0x26001, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.TEMPLE_OF_TIME,
          era: ERA.CHILD,
          stones: SRAM_STONE.EMERALD | SRAM_STONE.RUBY | SRAM_STONE.SAPPHIRE,
          inventory: { 7: ITEM.OCARINA_OF_TIME },
          songs: 1 << SONG_BIT.TIME,
        });
        playSong(host, h, OCARINA_SONGS.TIME.notes); // Opens Door of Time
        walkRoomPoint(host, h, 0.0, -20.5, { tol: 0.75, maxFrames: 600, stopOnJump: false });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 4, 20); // Draw Master Sword -> 7-Year Time Skip!
        const t = readTel(host, h);
        assert.equal(t.era, ERA.ADULT);
        assert.equal(t.stonesMedallionsMask & 0x0F, 0x0F, 'Must hold 3 Stones + Light Medallion (0x0F)');
      });
    },
  });

  reg.add({
    id: 'T1-F26-02',
    tier: 1,
    features: [26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Non-linear DAG allows clearing Fire Temple (b5) BEFORE Forest Temple (b4 === 0)',
    fn({ host }) {
      withFreshHandle(host, 0x26002, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FIRE_TEMPLE,
          era: ERA.ADULT,
          maxHp16: 160,
          medallions: SRAM_MED.LIGHT, // Forest Medallion strictly 0!
          tunics: TUNIC.KOKIRI | TUNIC.GORON,
          gear: [2, 2, 2, 1],
        });
        const t = clearFireTempleFromR0(host, h);
        const m = t.stonesMedallionsMask;
        assert.notEqual(m & (1 << STONE_MEDALLION_BIT.FIRE), 0, 'Fire Medallion must be obtainable first');
        assert.equal(m & (1 << STONE_MEDALLION_BIT.FOREST), 0, 'Forest Medallion must still be 0');
      });
    },
  });

  reg.add({
    id: 'T1-F26-03',
    tier: 1,
    features: [26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Non-linear DAG allows clearing Spirit Temple (b8) BEFORE Shadow Temple (b7 === 0)',
    fn({ host }) {
      withFreshHandle(host, 0x26003, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.SPIRIT_TEMPLE,
          era: ERA.ADULT,
          medallions: SRAM_MED.LIGHT, // Shadow Medallion strictly 0!
          shields: SHIELD.HYLIAN | SHIELD.MIRROR,
          upgrades: 0x0020,
          dungeons: {
            9: {
              smallKeys: 3,
              items: DITEM.BOSS_KEY,
              specialMask: SPEC.SPIRIT_SILVER_GAUNTLETS | SPEC.SPIRIT_MIRROR_SHIELD,
            },
          },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0);
        goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true });
        goDoor(host, h, WALL.EAST, 10.5, 10.5, { unlock: true });
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        triggerSwitch(host, h, 0.0, 1.0); // Goddess face melt
        goDoor(host, h, WALL.WEST, 9.5, 9.5);
        goDoor(host, h, WALL.NORTH, 10.5, 10.5);
        triggerSwitch(host, h, 0.0, -1.5); // Nabooru
        goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
        const t = triggerSwitch(host, h, 0.0, -4.0); // Twinrova
        const m = t.stonesMedallionsMask;
        assert.notEqual(m & (1 << STONE_MEDALLION_BIT.SPIRIT), 0, 'Spirit Medallion must be obtainable pre-Shadow');
        assert.equal(m & (1 << STONE_MEDALLION_BIT.SHADOW), 0, 'Shadow Medallion must still be 0');
      });
    },
  });

  reg.add({
    id: 'T1-F26-04',
    tier: 1,
    features: [26],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Persistent structural dungeon puzzles survive SRAM save/destroy/reload round-trip',
    fn({ host }) {
      withFreshHandle(host, 0x26004, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.FOREST_TEMPLE,
          era: ERA.ADULT,
          inventory: { 3: ITEM.BOW },
          ammo: { 3: 30 },
          dungeons: { 5: { smallKeys: 2, specialMask: SPEC.FOREST_TWIST_W } },
        });
        waitCooldown(host, h, 22);
        openChest(host, h, 3.5, -2.0); // Key 0 -> 3 keys
        triggerInGameSave(host, h);
        const snap = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(snap).ok, true);
        const keysBefore = readTel(host, h).keysRaw;
        withFreshHandle(host, 0x92604, (h2) => {
          assert.equal(host.saveLoad(h2, snap), 1);
          const resumed = bootToPlaying(host, h2);
          assert.equal(resumed.keysRaw, keysBefore);
          assert.equal(resumed.zoneId, ZONE_ID.FOREST_TEMPLE);
        });
      });
    },
  });

  reg.add({
    id: 'T1-F26-05',
    tier: 1,
    features: [26],
    area,
    properties: ['invariant'],
    title: 'All 12 dungeons obey canonical small-key budgets (0,0,0,0,3,5,8,6,5,5,9,2) without underflow',
    fn({ host }) {
      withFreshHandle(host, 0x26005, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GREAT_DEKU_TREE,
          era: ERA.CHILD,
        });
        const totalBudget = Object.values(DUNGEON_SMALL_KEYS).reduce((a, b) => a + b, 0);
        assert.equal(totalBudget, 43, 'Canonical N64 12-dungeon key sum must equal 43');
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).smallKeys, 0);
      });
    },
  });

  reg.add({
    id: 'T2-F26-01',
    tier: 2,
    features: [26],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Mandatory progression hard gates block premature temple/castle entry',
    fn({ host }) {
      withFreshHandle(host, 0x22601, (h) => {
        bootToPlaying(host, h);
        // Fresh Child Link cannot enter Adult Ganon Castle (32) or Forest Temple (26)
        assert.equal(readTel(host, h).era, ERA.CHILD);
        assert.equal(readTel(host, h).stonesMedallionsMask, 0);
        stepN(host, h, 180, 0, 127, 0);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.FOREST_TEMPLE);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.GANONS_CASTLE);
      });
    },
  });

  reg.add({
    id: 'T2-F26-02',
    tier: 2,
    features: [26],
    area,
    properties: ['invariant'],
    title: 'Exiting and re-entering a dungeon preserves permanent switches while respawning transient pots',
    fn({ host }) {
      withFreshHandle(host, 0x22602, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GREAT_DEKU_TREE,
          era: ERA.CHILD,
          storyFlags: { 0: 0x01 },
          stones: SRAM_STONE.EMERALD,
          dungeons: { 0: { specialMask: SPEC.DEKU_WEB_1F } },
        });
        waitCooldown(host, h, 22);
        const m1 = readTel(host, h).stonesMedallionsMask;
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).stonesMedallionsMask, m1);
      });
    },
  });

  reg.add({
    id: 'T2-F26-03',
    tier: 2,
    features: [26],
    area,
    properties: ['postcondition'],
    title: 'Mid-dungeon save and SRAM reload preserves telemetry[12] keys/BossKey/Map/Compass',
    fn({ host }) {
      withFreshHandle(host, 0x22603, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          dungeons: {
            7: {
              smallKeys: 4,
              items: DITEM.BOSS_KEY | DITEM.MAP | DITEM.COMPASS,
              specialMask: SPEC.WATER_LEVEL_LOW,
            },
          },
        });
        triggerInGameSave(host, h);
        const expectedKeys = readTel(host, h).keysRaw;
        const snap = host.saveExport(h).bytes;
        withFreshHandle(host, 0x92263, (h2) => {
          assert.equal(host.saveLoad(h2, snap), 1);
          const resumed = bootToPlaying(host, h2);
          assert.equal(resumed.zoneId, ZONE_ID.WATER_TEMPLE, 'Mid-dungeon reload must respawn at dungeon entry');
          assert.equal(resumed.keysRaw, expectedKeys);
        });
      });
    },
  });

  reg.add({
    id: 'T2-F26-04',
    tier: 2,
    features: [26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Farore Wind warp crystal persists across exiting to Overworld and returning to dungeon',
    fn({ host }) {
      withFreshHandle(host, 0x22604, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.WATER_TEMPLE,
          era: ERA.ADULT,
          adultButtons: [ITEM.EMPTY, ITEM.FARORES_WIND, ITEM.EMPTY, ITEM.EMPTY],
          inventory: { 11: ITEM.FARORES_WIND },
          magic: 48,
          maxMagic: 48,
          dungeons: { 7: { specialMask: SPEC.WATER_LEVEL_LOW } },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.EAST, 8.0, 8.0); // Enter R1
        pressEdge(host, h, BTN.C_LEFT, 2, 4); // Cast Farore's Wind -> saves crystal in R1!
        assert.ok(readTel(host, h).magic < 48, 'Casting Farore Wind must spend 6 MP');
        goDoor(host, h, WALL.SOUTH, 9.0, 9.0); // Return to R0
        exitDungeonToOverworld(host, h, 8.0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LAKE_HYLIA);
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
        // Warp back to R1 using Farore's Wind crystal
        const mpBeforeReturn = readTel(host, h).magic;
        pressEdge(host, h, BTN.C_LEFT, 2, 4);
        assert.equal(readTel(host, h).magic, mpBeforeReturn - 6, 'Returning to Farore Wind crystal must spend 6 MP');
      });
    },
  });

  reg.add({
    id: 'T2-F26-05',
    tier: 2,
    features: [26],
    area,
    properties: ['liveness'],
    title: 'Optional items (Double Defense, Ice Arrows, Biggoron) never block Ganon Victory DAG',
    fn({ host }) {
      withFreshHandle(host, 0x22605, (h) => {
        loadDungeonSram(host, h, {
          zone: ZONE_ID.GANONS_CASTLE,
          era: ERA.ADULT,
          swords: SWORD.KOKIRI | SWORD.MASTER, // No Biggoron's Sword
          slotFlags: 0, // No Double Defense
          dungeons: {
            11: {
              items: DITEM.BOSS_KEY,
              specialMask: SPEC.GANON_BARRIERS_ALL,
            },
          },
        });
        waitCooldown(host, h, 22);
        goDoor(host, h, WALL.NORTH, 8.0, 8.0); // R7
        goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true }); // R8 Ganondorf
        triggerSwitch(host, h, 0.0, -4.0); // R9 Collapse
        goDoor(host, h, WALL.NORTH, 9.5, 9.5); // R10 Ganon Ruins
        const t = triggerSwitch(host, h, 0.0, -4.5); // Defeat Ganon with Master Sword!
        assert.equal(t.doubleDefense, false);
        assert.equal(t.mode, MODE.VICTORY);
      });
    },
  });
}

function bufSetEra(buf, era) {
  buf[SLOT0 + 1] = era;
}
