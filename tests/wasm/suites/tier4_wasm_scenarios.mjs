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
  STONE_MEDALLION_BIT,
  ZONE_ID,
} from '../lib/constants.mjs';
import {
  detectOcarinaNote,
  sha256Pcm,
  validatePcm,
} from '../lib/audio_dsp.mjs';
import {
  analyzeFrame,
  measureMaxFlashStep,
  measureSteppedFlicker,
  sha256Rgba,
} from '../lib/fb_metrics.mjs';
import {
  flipBit,
  verifySramEnvelope,
} from '../lib/sram_crc32.mjs';
import {
  SessionCheckpointCache,
  assertStepTelemetrySync,
  bootToPlaying,
  completeCastleStealthForZeldasLetter,
  enterOcarinaMode,
  exitOcarinaMode,
  openKakarikoDmtGate,
  openPauseSubscreen,
  closePauseSubscreen,
  playOcarinaNote,
  playOcarinaSong,
  pressEdge,
  readTel,
  seekAContext,
  seekZoneTransition,
  stepN,
  triggerInGameSave,
  unlockGreatDekuTree,
  walkLostWoodsSequence,
  walkToPoint,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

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

function dismissDialogue(host, h) {
  for (let i = 0; i < 40 && readTel(host, h).mode === MODE.DIALOGUE; i++) {
    pressEdge(host, h, BTN.B, 2, 2);
  }
  return readTel(host, h);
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

function interactAt(host, h, pts, opts = {}) {
  walkWaypoints(host, h, pts, {
    tol: 0.55,
    maxFrames: 480,
    stopOnZoneChange: false,
    ...opts,
  });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 3, 6);
  dismissDialogue(host, h);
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

function exitDungeonToOverworld(host, h, hz = 8.0) {
  const startZone = readTel(host, h).zoneId;
  walkRoomPoint(host, h, 0, hz - 0.6, { tol: 0.25, maxFrames: 420, stopOnJump: false, stopOnZoneChange: true });
  for (let i = 0; i < 45 && readTel(host, h).zoneId === startZone; i++) {
    host.stepFrame(h, 0, 0, -127);
    host.drainAudio(h);
  }
  return readTel(host, h);
}

function exitBossRoomToOverworld(host, h, hz = 11.0) {
  const startZone = readTel(host, h).zoneId;
  waitCooldown(host, h, 22);
  walkRoomPoint(host, h, 0, -hz + 0.9, { tol: 0.35, maxFrames: 420, stopOnJump: false, stopOnZoneChange: true });
  for (let i = 0; i < 45 && readTel(host, h).zoneId === startZone; i++) {
    if (i === 2) {
      pressEdge(host, h, BTN.A, 3, 4);
    } else {
      host.stepFrame(h, 0, 0, 127);
      host.drainAudio(h);
    }
  }
  if (readTel(host, h).zoneId === startZone) {
    // Also try approaching center/north if yaw differed
    walkRoomPoint(host, h, 0, -hz + 0.2, { tol: 0.2, maxFrames: 240, stopOnJump: false, stopOnZoneChange: true });
  }
  return readTel(host, h);
}

function exitIceCavernToFountain(host, h) {
  goDoor(host, h, WALL.SOUTH, 9.5, 9.5); // R4 -> R3
  goDoor(host, h, WALL.SOUTH, 9.5, 9.0); // R3 -> R2
  goDoor(host, h, WALL.SOUTH, 9.0, 8.5); // R2 -> R1
  goDoor(host, h, WALL.SOUTH, 9.0, 8.5); // R1 -> R0
  return exitDungeonToOverworld(host, h, 8.0);
}

function equipGearViaPause(host, h, row, col) {
  openPauseSubscreen(host, h);
  pressEdge(host, h, BTN.R, 2, 2);
  for (let r = 0; r < row; r++) pressEdge(host, h, BTN.D_DOWN, 2, 2);
  for (let c = 0; c < col; c++) pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  pressEdge(host, h, BTN.A, 2, 2);
  pressEdge(host, h, BTN.L, 2, 2);
  return closePauseSubscreen(host, h);
}

function equipSlotToC(host, h, slotIdx, cBtn) {
  const row = Math.floor(slotIdx / 6);
  const col = slotIdx % 6;
  openPauseSubscreen(host, h);
  pressEdge(host, h, BTN.R, 2, 2);
  pressEdge(host, h, BTN.L, 2, 2);
  for (let r = 0; r < row; r++) pressEdge(host, h, BTN.D_DOWN, 2, 2);
  for (let c = 0; c < col; c++) pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  pressEdge(host, h, cBtn, 2, 2);
  return closePauseSubscreen(host, h);
}

function waitForDryGround(host, h, maxFrames = 140) {
  let tel = readTel(host, h);
  for (let i = 0; i < maxFrames; i++) {
    if (Math.abs(tel.linkY) < 0.05 && (tel.flagsRaw & 0x200) === 0) return tel;
    host.stepFrame(h, 0, 0, 0);
    host.drainAudio(h);
    tel = readTel(host, h);
  }
  return tel;
}

function playSongInWaterRoom(host, h, hx, notes) {
  walkRoomPoint(host, h, hx - 0.1, 0.0, { tol: 0.45, maxFrames: 420, stopOnJump: false });
  for (let i = 0; i < 40; i++) {
    if (readTel(host, h).linkX >= hx - 0.95) break;
    host.stepFrame(h, 0, 127, 0);
    host.drainAudio(h);
  }
  waitForDryGround(host, h, 140);
  return playSongClean(host, h, notes);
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

function earnMarketRupeesExact(host, h, targetRupees) {
  seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
  for (let cycle = 0; cycle < 20; cycle++) {
    if (readTel(host, h).rupees >= targetRupees) break;
    for (const [px, pz] of [[-4.5, 13.0], [4.5, 13.0]]) {
      if (readTel(host, h).rupees >= targetRupees) break;
      walkWaypoints(host, h, [[0.0, 13.0], [px, pz]], {
        tol: 0.65,
        maxFrames: 360,
        stopOnZoneChange: false,
      });
      stepN(host, h, 2, 0, 0, 0);
      pressEdge(host, h, BTN.A, 2, 2);
      pressEdge(host, h, BTN.A, 2, 2, 0, 127);
      stepN(host, h, 48, 0, 0, 0);
    }
    if (readTel(host, h).rupees >= targetRupees) break;
    seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
    seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
  }
  return readTel(host, h);
}

function clearDekuTreeFromR0(host, h) {
  waitCooldown(host, h, 22);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  openChest(host, h, -3.5, -2.0);
  goDoor(host, h, WALL.WEST, 8.5, 8.5);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.SOUTH, 7.5, 7.5);
  goDoor(host, h, WALL.NORTH, 8.5, 8.5);
  openChest(host, h, 3.0, -2.0);
  triggerSwitch(host, h, 0.0, 0.0, { isFloor: true, settleFrames: 22 });
  if (Math.hypot(readTel(host, h).linkX, readTel(host, h).linkZ) < 1.5) {
    waitCooldown(host, h, 24);
  }
  triggerSwitch(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 9.0, 8.0, { unlock: true });
  triggerSwitch(host, h, 3.0, -2.0);
  goDoor(host, h, WALL.NORTH, 9.5, 8.5, { unlock: true });
  triggerSwitch(host, h, 0.0, 2.0);
  triggerSwitch(host, h, 3.5, 2.0);
  triggerSwitch(host, h, -3.5, 2.0);
  return triggerSwitch(host, h, 0.0, -4.0);
}

function clearDodongoFromR0(host, h) {
  waitCooldown(host, h, 22);
  const sh = { buttons: BTN.R };
  goDoor(host, h, WALL.WEST, 8.0, 8.0, sh);
  walkRoomPoint(host, h, 5.0, 4.5, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  walkRoomPoint(host, h, 5.0, -3.0, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  triggerSwitch(host, h, 0.0, -3.0, sh);
  goDoor(host, h, WALL.NORTH, 9.0, 8.5, sh);
  walkRoomPoint(host, h, 5.0, 4.5, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  walkRoomPoint(host, h, 5.0, -2.0, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  triggerSwitch(host, h, 0.0, -2.0, sh);
  goDoor(host, h, WALL.EAST, 9.0, 8.5, sh);
  walkRoomPoint(host, h, 5.0, 4.5, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  walkRoomPoint(host, h, 5.0, -3.0, { tol: 0.5, stopOnJump: false, buttons: BTN.R });
  openChest(host, h, 0.0, -3.0, sh);
  triggerSwitch(host, h, 3.5, -1.5, sh);
  goDoor(host, h, WALL.NORTH, 9.5, 8.5, sh);
  triggerSwitch(host, h, -3.0, -2.5, sh);
  triggerSwitch(host, h, 3.0, -2.5, sh);
  goDoor(host, h, WALL.EAST, 9.5, 9.0, sh);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0, sh);
  triggerSwitch(host, h, 0.0, 1.5, sh);
  return triggerSwitch(host, h, 0.0, -4.0, sh);
}

function clearJabuFromR0(host, h) {
  waitCooldown(host, h, 22);
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  goDoor(host, h, WALL.CENTER, 8.5, 8.5);
  triggerSwitch(host, h, -2.5, 0.0);
  triggerSwitch(host, h, 2.5, -2.0, { isFloor: true });
  goDoor(host, h, WALL.NORTH, 8.5, 8.5);
  openChest(host, h, -3.5, -2.5);
  triggerSwitch(host, h, -3.0, 1.0);
  triggerSwitch(host, h, 0.0, 1.0);
  triggerSwitch(host, h, 3.0, 1.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0);
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5);
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.0, 9.0);
  return triggerSwitch(host, h, 0.0, -4.0);
}

function clearForestTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  openChest(host, h, 3.5, -2.0);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  goDoor(host, h, WALL.NORTH, 10.5, 10.5);
  triggerSwitch(host, h, 0.0, -1.5);
  openChest(host, h, -3.5, -2.5);
  goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
  goDoor(host, h, WALL.EAST, 10.5, 10.5);
  triggerSwitch(host, h, 0.0, 0.0, { isFloor: true });
  openChest(host, h, -3.5, -2.5);
  goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
  goDoor(host, h, WALL.WEST, 10.5, 10.5, { unlock: true });
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
  triggerSwitch(host, h, 0.0, 1.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  triggerSwitch(host, h, 0.0, -1.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.EAST, 9.5, 9.5);
  triggerSwitch(host, h, 2.5, 1.0);
  triggerSwitch(host, h, -3.0, -1.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  triggerSwitch(host, h, 2.5, 1.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.WEST, 9.5, 9.5, { unlock: true });
  triggerSwitch(host, h, -3.0, -1.0);
  openChest(host, h, 3.5, -3.0);
  goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
  goDoor(host, h, WALL.SOUTH, 10.0, 10.0);
  walkRoomPoint(host, h, 3.5, 5.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, 3.5, -2.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.CENTER, 10.5, 10.5, { unlock: true });
  return triggerSwitch(host, h, 0.0, -4.0);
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

function clearIceCavernFromR0(host, h) {
  waitCooldown(host, h, 22);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.NORTH, 9.0, 8.5);
  triggerSwitch(host, h, -2.0, 1.5);
  triggerSwitch(host, h, 2.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.0, 8.5);
  triggerSwitch(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0);
  triggerSwitch(host, h, 0.0, -1.5);
  return openChest(host, h, 0.0, -3.5);
}

function clearWaterTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  equipGearViaPause(host, h, 3, 0); // Kokiri Boots while navigating
  // Fresh Water Temple starts at HIGH water level (5.5m); enter R1 east rim & play Lullaby to drain to LOW
  goDryRimDoor(host, h, WALL.EAST, 8.0, 8.0);
  playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
  openChest(host, h, -3.5, -2.0);
  openChest(host, h, 3.5, -2.5);
  goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
  goDoor(host, h, WALL.SE, 8.0, 8.0);
  triggerSwitch(host, h, 0.0, 1.0);
  openChest(host, h, -3.0, -2.5);
  openChest(host, h, 3.0, -2.5);
  goDoor(host, h, WALL.SOUTH, 8.5, 8.5);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  triggerSwitch(host, h, 0.0, 1.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.SOUTH, 9.5, 9.0);
  goDoor(host, h, WALL.CENTER, 8.0, 8.0, { unlock: true });
  playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
  equipGearViaPause(host, h, 3, 1); // Iron Boots sink to Key 3
  walkRoomPoint(host, h, 0.0, 0.0, { tol: 0.4, maxFrames: 420, stopOnJump: false });
  stepN(host, h, 50, 0, 0, 0);
  equipGearViaPause(host, h, 3, 0);
  goDryRimDoor(host, h, WALL.SOUTH, 9.0, 9.0);
  goDryRimDoor(host, h, WALL.WEST, 8.0, 8.0, { unlock: true });
  playSongInWaterRoom(host, h, 9.0, OCARINA_SONGS.LULLABY.notes);
  goDryRimDoor(host, h, WALL.SOUTH, 9.0, 9.0);
  goDryRimDoor(host, h, WALL.NW, 8.0, 8.0, { unlock: true });
  triggerSwitch(host, h, 0.0, 1.0);
  openChest(host, h, 0.0, -3.5);
  walkRoomPoint(host, h, 0.0, 6.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  waitForDryGround(host, h, 140);
  playSongClean(host, h, OCARINA_SONGS.TIME.notes);
  goDoor(host, h, WALL.NORTH, 10.5, 10.5);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true });
  openChest(host, h, -3.5, -2.5);
  openChest(host, h, 3.5, -2.5);
  goDoor(host, h, WALL.SOUTH, 9.5, 9.5);
  goDryRimDoor(host, h, WALL.NE, 8.0, 8.0, { unlock: true });
  return triggerSwitch(host, h, 0.0, -4.0);
}

function clearShadowTempleFromR0(host, h) {
  waitCooldown(host, h, 22);
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  triggerSwitch(host, h, -2.0, 1.0, { isFloor: false });
  triggerSwitch(host, h, 1.5, 1.0);
  openChest(host, h, 3.5, -2.5);
  walkRoomPoint(host, h, 3.5, -7.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  goDoor(host, h, WALL.NORTH, 9.5, 9.5);
  openChest(host, h, 3.5, -2.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true });
  walkRoomPoint(host, h, -5.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, -5.5, -2.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  openChest(host, h, -3.5, -2.5);
  triggerSwitch(host, h, 0.0, 1.0);
  openChest(host, h, 3.5, -2.5);
  goDoor(host, h, WALL.NORTH, 10.0, 9.5, { unlock: true });
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 10.0, 9.0, { unlock: true });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  goDoor(host, h, WALL.NORTH, 10.5, 9.5, { unlock: true });
  openChest(host, h, -3.5, -2.5);
  openChest(host, h, 3.5, -2.5);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  triggerSwitch(host, h, 0.0, -2.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5, { unlock: true });
  return triggerSwitch(host, h, 0.0, -4.0);
}

function clearSpiritChildWingFromR0(host, h) {
  waitCooldown(host, h, 22);
  goDoor(host, h, WALL.WEST, 8.0, 8.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true });
  triggerSwitch(host, h, 0.0, 1.0);
  openChest(host, h, 0.0, -3.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.0, { unlock: true });
  triggerSwitch(host, h, 0.0, 1.0);
  return openChest(host, h, 0.0, -3.5);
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

function clearGanonsCastleToVictory(host, h) {
  waitCooldown(host, h, 22);
  for (const [w, hx, hz] of [
    [WALL.NW, 9.5, 9.5],
    [WALL.WEST, 9.5, 9.5],
    [WALL.SW, 9.5, 9.5],
    [WALL.NE, 9.5, 9.5],
    [WALL.SE, 9.5, 9.5],
  ]) {
    goDoor(host, h, w, 8.0, 8.0);
    if (w === WALL.SW) openChest(host, h, -3.5, -2.0);
    if (w === WALL.NE) {
      walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
      walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
    }
    triggerSwitch(host, h, 0.0, -3.5);
    if (w === WALL.NE) {
      walkRoomPoint(host, h, 6.5, -3.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
      walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
    }
    goDoor(host, h, WALL.SOUTH, hx, hz);
  }
  // Light Trial (R5 -> R11 -> R12 -> R0)
  goDoor(host, h, WALL.EAST, 8.0, 8.0);
  openChest(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 9.0, 9.0, { unlock: true });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  openChest(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 8.5, 8.5, { unlock: true });
  triggerSwitch(host, h, 0.0, -3.5);
  goDoor(host, h, WALL.SOUTH, 9.0, 9.0);
  // Tower R7 -> Boss Key -> R8 Ganondorf -> R9 Escape -> R10 Ganon -> VictoryCredits
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  openChest(host, h, 0.0, -2.5);
  goDoor(host, h, WALL.NORTH, 10.0, 10.0, { unlock: true });
  triggerSwitch(host, h, 0.0, -4.0);
  goDoor(host, h, WALL.NORTH, 9.5, 9.5);
  return triggerSwitch(host, h, 0.0, -4.0);
}

function togglePedestalTimeTravel(host, h) {
  walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.7, maxFrames: 420, stopOnZoneChange: false });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 4, 20);
  return dismissDialogue(host, h);
}

function runOpeningAndDeku(host, h) {
  unlockGreatDekuTree(host, h);
  seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
  clearDekuTreeFromR0(host, h);
  const afterGohma = readTel(host, h);
  assert.notEqual(afterGohma.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0);
  assert.ok(afterGohma.maxHpQuarters >= 16);
  exitDungeonToOverworld(host, h, 10.0);
  // Talk to Saria at Kokiri West Bridge (-15.5, 0) for Fairy Ocarina
  interactAt(host, h, [[6.0, -4.0], [0.0, 4.5], [-15.5, 0.0]], { tol: 0.8 });
  return readTel(host, h);
}

function goKakarikoToDmt(host, h) {
  if (readTel(host, h).zoneId !== ZONE_ID.KAKARIKO_VILLAGE) {
    seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
  }
  walkWaypoints(host, h, [[0.0, 0.0], [0.0, -20.0], [0.0, -24.0]], {
    tol: 0.4,
    maxFrames: 600,
    stopOnZoneChange: true,
  });
  if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
    seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  }
  return readTel(host, h);
}

function exitSfmToHyruleField(host, h) {
  seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
  walkLostWoodsSequence(host, h, ['S', 'L', 'L', 'S']);
  if (readTel(host, h).zoneId !== ZONE_ID.HYRULE_FIELD) {
    seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
  }
  return readTel(host, h);
}

function runCastleToDodongoAndFairies(host, h) {
  completeCastleStealthForZeldasLetter(host, h);
  openKakarikoDmtGate(host, h);
  // Anju Bottle #1 (-9.5, 2.0) in Kakariko Village
  interactAt(host, h, [[0.0, 2.0], [-9.5, 2.0]], { tol: 0.8 });
  // Learn Saria's Song from Child Saria in SFM (0, 3.5, -15.5)
  seekZoneTransition(host, h, ZONE_ID.SACRED_FOREST_MEADOW);
  interactAt(host, h, [[0.0, 0.0], [0.0, -15.5]], { tol: 0.8 });
  // Exit SFM -> LW_6 -> S (resets LW_0) -> L-L-S -> Hyrule Field -> Kakariko -> DMT
  exitSfmToHyruleField(host, h);
  goKakarikoToDmt(host, h);
  seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
  playSongClean(host, h, OCARINA_SONGS.SARIA.notes);
  seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  // Clear Dodongo's Cavern entrance boulder at (-10.0, 6.0, -4.0)
  interactAt(host, h, [[0.0, 10.0], [0.0, -4.0], [-10.0, -4.0]], { tol: 0.65 });
  seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
  clearDodongoFromR0(host, h);
  // Exit Dodongo -> DMT summit Great Fairy #0 (Magic 48)
  exitBossRoomToOverworld(host, h, 11.0);
  walkWaypoints(host, h, [[0.0, -4.0], [0.0, -9.2]], { tol: 0.5, maxFrames: 420 });
  if (readTel(host, h).aContextAction !== 6) seekAContext(host, h, 6);
  pressEdge(host, h, BTN.A, 2, 2);
  stepN(host, h, 120, 0, 0, 127);
  walkWaypoints(host, h, [[0.0, -20.0], [8.0, -26.0]], { tol: 1.0, maxFrames: 480 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  // Hyrule Castle Great Fairy #1 (Din's Fire)
  seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
  walkWaypoints(host, h, [[0.0, 6.0], [14.0, 6.0]], { tol: 0.8, maxFrames: 480 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  // Learn Epona's Song from Child Malon at Lon Lon Ranch (0, 3.0)
  seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
  interactAt(host, h, [[0.0, 3.0]], { tol: 0.8 });
  return readTel(host, h);
}

function runJabuToOpenDoorOfTime(host, h) {
  earnMarketRupeesExact(host, h, 20);
  seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
  walkWaypoints(host, h, [[-12.0, -2.0], [22.0, -2.0]], { tol: 1.5, maxFrames: 480 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
  // Diving Game (20R -> Silver Scale)
  interactAt(host, h, [[-12.0, -11.0], [-5.5, -11.0]], { tol: 0.8 });
  // Underwater exit to Lake Hylia -> Silver Scale dive for Ruto's Letter Bottle #3 at (13, -4.5, 8)
  seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
  walkWaypoints(host, h, [[13.0, 8.0]], { tol: 0.7, maxFrames: 1200, stopOnZoneChange: false });
  stepN(host, h, 4, 0, 0, 0);
  pressEdge(host, h, BTN.A, 2, 0);
  stepN(host, h, 100, BTN.A, 0, 0);
  stepN(host, h, 4, BTN.B, 0, 0);
  // Return to Zora's Domain -> King Zora -> Zora's Fountain -> Fish scoop -> Jabu-Jabu
  walkWaypoints(host, h, [[16.0, -18.0]], { tol: 1.5, maxFrames: 1000, stopOnZoneChange: false });
  seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
  interactAt(host, h, [[10.0, -12.0], [8.5, -12.0]], { tol: 0.85 });
  seekZoneTransition(host, h, ZONE_ID.ZORAS_FOUNTAIN);
  interactAt(host, h, [[-12.5, 4.0]], { tol: 0.65 });
  equipSlotToC(host, h, 18, BTN.C_LEFT);
  walkWaypoints(host, h, [[0.0, 12.0], [0.0, 3.0]], { tol: 0.7, maxFrames: 480, stopOnZoneChange: false });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.C_LEFT, 3, 6);
  seekZoneTransition(host, h, ZONE_ID.JABU_JABUS_BELLY);
  clearJabuFromR0(host, h);
  // Exit -> Hyrule Field (Castle Moat triggers Ocarina of Time + Song of Time) -> ToT -> Adult
  exitBossRoomToOverworld(host, h, 10.5);
  seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
  const tod = readTel(host, h).timeOfDay;
  if (tod < 0x4800 || tod >= 0xB800) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
  walkWaypoints(host, h, [[0.0, 0.0], [0.0, -53.5]], { tol: 0.6, maxFrames: 900, stopOnZoneChange: true });
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  return playSongClean(host, h, OCARINA_SONGS.TIME.notes);
}

function runJabuAndBecomeAdult(host, h) {
  runJabuToOpenDoorOfTime(host, h);
  return togglePedestalTimeTravel(host, h);
}

function runAdultHookshotAndForest(host, h) {
  seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
  interactAt(host, h, [[1.0, 7.5]], { tol: 0.85 });
  // Move Adult Mido aside in Lost Woods LW_4 by playing Saria's Song inside Lost Woods
  seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
  seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
  walkLostWoodsSequence(host, h, ['R', 'L', 'R', 'L']);
  playSongClean(host, h, OCARINA_SONGS.SARIA.notes);
  walkLostWoodsSequence(host, h, ['S', 'L', 'R']);
  if (readTel(host, h).zoneId !== ZONE_ID.SACRED_FOREST_MEADOW) {
    seekZoneTransition(host, h, ZONE_ID.SACRED_FOREST_MEADOW);
  }
  seekZoneTransition(host, h, ZONE_ID.FOREST_TEMPLE);
  clearForestTempleFromR0(host, h);
  exitBossRoomToOverworld(host, h, 11.0);
  exitSfmToHyruleField(host, h);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  return readTel(host, h);
}

function runGoronTunicAndFire(host, h) {
  goKakarikoToDmt(host, h);
  seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
  // 3F West (-12,7,0) -> connected 3F->2F ramp (x=[-6,6], z=[12,17]) -> 2F East Rolling Goron (9, 3.5, -4)
  walkWaypoints(host, h, [[-8.0, 14.5], [8.0, 14.5], [9.0, -4.0]], { tol: 0.75, maxFrames: 600, stopOnZoneChange: false });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 3, 6);
  dismissDialogue(host, h);
  equipGearViaPause(host, h, 2, 1); // Goron Tunic
  // Walk down 2F->1F ramp (x=[0,6], z=[6,12]) and east of central pillar to 1F North DMC portal (0,0,-18.5)
  walkWaypoints(host, h, [[8.0, 9.0], [-2.0, 9.0], [3.5, 4.0], [3.5, -8.0], [0.0, -18.5]], {
    tol: 0.45,
    maxFrames: 720,
    stopOnZoneChange: true,
  });
  if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_CRATER) {
    seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
  }
  seekZoneTransition(host, h, ZONE_ID.FIRE_TEMPLE);
  clearFireTempleFromR0(host, h);
  exitBossRoomToOverworld(host, h, 11.0);
  // DMC Great Fairy #3 (-14, 12) via west rim -> Double Magic (96 MP)
  walkWaypoints(host, h, [[0.0, 0.0], [-14.0, 0.0], [-14.0, 12.0]], { tol: 0.9, maxFrames: 480, stopOnZoneChange: false });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  return readTel(host, h);
}

function runIceWaterAndFireArrows(host, h) {
  seekZoneTransition(host, h, ZONE_ID.ZORAS_FOUNTAIN);
  seekZoneTransition(host, h, ZONE_ID.ICE_CAVERN);
  clearIceCavernFromR0(host, h);
  exitIceCavernToFountain(host, h);
  seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
  interactAt(host, h, [[10.0, -12.0], [8.5, -12.0]], { tol: 0.85 });
  equipGearViaPause(host, h, 2, 2); // Zora Tunic
  // Adult Zora's Domain -> Lake Hylia underwater tunnel is frozen; warp via Serenade of Water!
  playSongClean(host, h, OCARINA_SONGS.SERENADE.notes);
  equipGearViaPause(host, h, 3, 1); // Iron Boots to enter submerged Water Temple
  seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
  clearWaterTempleFromR0(host, h);
  exitBossRoomToOverworld(host, h, 11.0);
  // Refilled Lake Hylia dawn pedestal Fire Arrows
  walkWaypoints(host, h, [[0.0, -1.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: false });
  for (let i = 0; i < 6; i++) {
    const tod = readTel(host, h).timeOfDay;
    if (tod >= 0x3E00 && tod <= 0x4E00) break;
    if (tod > 0x4E00 && tod < 0xB000) {
      playSongClean(host, h, OCARINA_SONGS.SUN.notes);
    } else if (tod >= 0xB000) {
      playSongClean(host, h, OCARINA_SONGS.SUN.notes);
    } else {
      stepN(host, h, 120, 0, 0, 0);
    }
  }
  pressEdge(host, h, BTN.A, 3, 4);
  return readTel(host, h);
}

function runWellAndShadow(host, h) {
  // Adult Kakariko entry from Hyrule Field triggers Nocturne (Forest+Fire+Water)
  seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
  walkWaypoints(host, h, [[-18.0, 0.0], [20.0, -20.0], [48.0, -45.0]], { tol: 0.9, maxFrames: 900, stopOnZoneChange: true });
  if (readTel(host, h).zoneId !== ZONE_ID.KAKARIKO_VILLAGE) {
    seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
  }
  // Learn Song of Storms from Adult Guru-Guru (11, -10), routing around Watchtower (-4,-4.5)
  interactAt(host, h, [[0.0, 0.0], [6.0, -6.0], [11.0, -10.0]], { tol: 0.85 });
  // Time Travel -> Child -> Drain Well -> Bottom of the Well R0..R3 (Lens of Truth)
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
  playSongClean(host, h, OCARINA_SONGS.STORMS.notes);
  seekZoneTransition(host, h, ZONE_ID.BOTTOM_OF_THE_WELL);
  waitCooldown(host, h, 22);
  goDoor(host, h, WALL.NORTH, 8.0, 8.0);
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  walkRoomPoint(host, h, 6.5, 5.5, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  walkRoomPoint(host, h, 6.5, -8.0, { tol: 0.4, maxFrames: 300, stopOnJump: false });
  goDoor(host, h, WALL.NORTH, 9.0, 9.0);
  triggerSwitch(host, h, 0.0, -1.5);
  openChest(host, h, 0.0, -3.5);
  // Return to Adult -> Nocturne -> Shadow Temple R0..R8
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
  seekZoneTransition(host, h, ZONE_ID.SHADOW_TEMPLE);
  clearShadowTempleFromR0(host, h);
  return exitBossRoomToOverworld(host, h, 11.0);
}

function rideEponaTo(host, h, tx, tz, maxFrames = 180) {
  let tel = readTel(host, h);
  const startZone = tel.zoneId;
  let camYaw = (tel.linkYawU16 * 2 * Math.PI) / 65536;
  const wrap = (a) => {
    let r = a;
    while (r > Math.PI) r -= 2 * Math.PI;
    while (r <= -Math.PI) r += 2 * Math.PI;
    return r;
  };
  for (let f = 0; f < maxFrames; f++) {
    if (tel.zoneId !== startZone) return tel;
    const rx = tx - tel.linkX;
    const rz = tz - tel.linkZ;
    if (Math.hypot(rx, rz) < 0.8) return tel;
    const wantYaw = Math.atan2(rx, -rz);
    const rel = wrap(wantYaw - camYaw);
    let sx = Math.round(127 * Math.sin(rel));
    let sy = Math.round(127 * Math.cos(rel));
    if (sx === 0 && sy === 0) sy = 127;
    const px = tel.linkX;
    const pz = tel.linkZ;
    const btn = f % 10 === 0 ? BTN.A : 0;
    host.stepFrame(h, btn, sx, sy);
    host.drainAudio(h);
    tel = readTel(host, h);
    const stepDist = Math.hypot(tel.linkX - px, tel.linkZ - pz);
    if (stepDist > 0.04 && stepDist < 2.5) {
      camYaw = wrap(Math.atan2(tel.linkX - px, -(tel.linkZ - pz)) - Math.atan2(sx, sy));
    }
  }
  return tel;
}

function runEponaFortressAndSpirit(host, h) {
  // Earn 60R as Child in Market Guardhouse pots (Adult Market has ReDeads, no pots; Child Wallet caps at 99R)
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  earnMarketRupeesExact(host, h, 60);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  // Pay Adult Ingo 10R (ride) + 50R (Race 1)
  seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
  walkWaypoints(host, h, [[0.0, 0.0], [3.5, -14.5]], { tol: 0.85, maxFrames: 420 });
  for (let i = 0; i < 2; i++) {
    stepN(host, h, 2, 0, 0, 0);
    pressEdge(host, h, BTN.A, 3, 6);
    dismissDialogue(host, h);
  }
  // Return to Child Market for final 50R (Race 2) -> return to Adult Ingo
  seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  earnMarketRupeesExact(host, h, 50);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
  walkWaypoints(host, h, [[0.0, 0.0], [3.5, -14.5]], { tol: 0.85, maxFrames: 420 });
  stepN(host, h, 2, 0, 0, 0);
  pressEdge(host, h, BTN.A, 3, 6);
  dismissDialogue(host, h);
  // Summon Epona, mount, and carrot-gallop south over Lon Lon outer wall (z=12) -> Hyrule Field + epona_unlocked=1
  walkWaypoints(host, h, [[0.0, -5.0]], { tol: 1.0, maxFrames: 360 });
  playSongClean(host, h, OCARINA_SONGS.EPONA.notes);
  seekAContext(host, h, 11);
  pressEdge(host, h, BTN.A, 3, 5);
  rideEponaTo(host, h, 0.0, 18.0, 180);
  if (readTel(host, h).zoneId === ZONE_ID.LON_LON_RANCH) {
    rideEponaTo(host, h, 0.0, -24.5, 180);
  }
  // Gerudo Valley -> mount Epona if not already mounted -> leap broken bridge -> Gerudo's Fortress
  seekZoneTransition(host, h, ZONE_ID.GERUDO_VALLEY);
  if (!readTel(host, h).onEpona) {
    playSongClean(host, h, OCARINA_SONGS.EPONA.notes);
    seekAContext(host, h, 11);
    pressEdge(host, h, BTN.A, 3, 5);
  }
  for (let i = 0; i < 240 && readTel(host, h).zoneId === ZONE_ID.GERUDO_VALLEY; i++) {
    const t = readTel(host, h);
    let diff = (49152 - t.linkYawU16) & 0xFFFF;
    if (diff >= 32768) diff -= 65536;
    const sx = Math.abs(diff) > 1024 ? Math.max(-64, Math.min(64, Math.round(diff / 64))) : 0;
    host.stepFrame(h, i % 15 === 0 ? BTN.A : 0, sx, 127);
    host.drainAudio(h);
  }
  if (readTel(host, h).onEpona) {
    stepN(host, h, 60, 0, 0, -127);
    pressEdge(host, h, BTN.A, 3, 5);
  }
  // Rescue 4 Gerudo Carpenters -> Gerudo Membership Card
  interactAt(host, h, [[-6.0, 2.0]], { tol: 0.85 });
  interactAt(host, h, [[8.5, 8.5]], { tol: 0.85 });
  walkWaypoints(host, h, [[0.0, -3.5]], { tol: 0.5, maxFrames: 360 });
  if (readTel(host, h).aContextAction !== 6) seekAContext(host, h, 6);
  pressEdge(host, h, BTN.A, 2, 2);
  stepN(host, h, 100, 0, 0, 127);
  interactAt(host, h, [[-6.0, -8.5]], { tol: 0.85 });
  interactAt(host, h, [[4.0, -8.5]], { tol: 0.85 });
  // Wasteland -> Desert Colossus -> Spirit Temple Child West -> Adult East
  seekZoneTransition(host, h, ZONE_ID.HAUNTED_WASTELAND);
  // River of Sand quicksand pulls Link back to the Wasteland entrance unless Hover Boots are worn
  equipGearViaPause(host, h, 3, 2);
  seekZoneTransition(host, h, ZONE_ID.DESERT_COLOSSUS);
  equipGearViaPause(host, h, 3, 0);
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
  seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
  clearSpiritChildWingFromR0(host, h);
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
  togglePedestalTimeTravel(host, h);
  playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
  seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
  clearSpiritAdultWingFromR0(host, h);
  return exitBossRoomToOverworld(host, h, 11.0);
}

export function registerTier4WasmTests(reg) {
  const area = 'tier4_wasm_scenarios';
  const ckpt = new SessionCheckpointCache();

  function ensureCkpt(host, h, name, prevName, prevBuilder, stepFn) {
    if (ckpt.has(name)) {
      ckpt.restore(name, host, h);
      return bootToPlaying(host, h);
    }
    if (prevName && prevBuilder) {
      ensureCkpt(host, h, prevName, null, null, prevBuilder);
    } else {
      bootToPlaying(host, h);
    }
    const tel = stepFn(host, h);
    dismissDialogue(host, h);
    triggerInGameSave(host, h);
    ckpt.capture(name, host, h);
    return tel;
  }

  function ensureAfterDodongo(host, h) {
    return ensureCkpt(host, h, 't4_dodongo', null, null, (hh, hdl) => {
      runOpeningAndDeku(hh, hdl);
      return runCastleToDodongoAndFairies(hh, hdl);
    });
  }

  function ensureAdult(host, h) {
    return ensureCkpt(host, h, 't4_adult', 't4_dodongo', ensureAfterDodongo, (hh, hdl) =>
      runJabuAndBecomeAdult(hh, hdl));
  }

  function ensureAfterForest(host, h) {
    return ensureCkpt(host, h, 't4_forest', 't4_adult', ensureAdult, (hh, hdl) =>
      runAdultHookshotAndForest(hh, hdl));
  }

  function ensureAfterFire(host, h) {
    return ensureCkpt(host, h, 't4_fire', 't4_forest', ensureAfterForest, (hh, hdl) =>
      runGoronTunicAndFire(hh, hdl));
  }

  function ensureAfterWater(host, h) {
    return ensureCkpt(host, h, 't4_water', 't4_fire', ensureAfterFire, (hh, hdl) =>
      runIceWaterAndFireArrows(hh, hdl));
  }

  function ensureAfterShadow(host, h) {
    return ensureCkpt(host, h, 't4_shadow', 't4_water', ensureAfterWater, (hh, hdl) =>
      runWellAndShadow(hh, hdl));
  }

  function ensureAfterSpirit(host, h) {
    return ensureCkpt(host, h, 't4_spirit', 't4_shadow', ensureAfterShadow, (hh, hdl) =>
      runEponaFortressAndSpirit(hh, hdl));
  }

  reg.add({
    id: 'T4-W-01',
    tier: 4,
    features: [1, 2, 3, 4, 5, 8, 10, 12, 20, 27, 30, 32, 34, 35],
    area,
    properties: ['state', 'transition', 'postcondition', 'liveness'],
    title: 'Opening Child Quest: Kokiri Prep -> Great Deku Tree -> Gohma -> Saria Fairy Ocarina',
    fn({ host }) {
      withFreshHandle(host, 0x40001, (h) => {
        const t0 = bootToPlaying(host, h);
        assert.equal(t0.zoneId, ZONE_ID.KOKIRI_FOREST);
        runOpeningAndDeku(host, h);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0);
        assert.ok(readTel(host, h).maxHpQuarters >= 16);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        assert.equal(readTel(host, h).ocarinaActive, 1);
        exitOcarinaMode(host, h);
        triggerInGameSave(host, h);
        assert.equal(verifySramEnvelope(host.saveExport(h).bytes).ok, true);
      });
    },
  });

  reg.add({
    id: 'T4-W-02',
    tier: 4,
    features: [6, 11, 12, 14, 15, 16, 20, 29, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Hyrule Castle Stealth -> Lost Woods -> Goron City -> Dodongo Cavern -> Goron Ruby',
    fn({ host }) {
      withFreshHandle(host, 0x40002, (h) => {
        bootToPlaying(host, h);
        runOpeningAndDeku(host, h);
        runCastleToDodongoAndFairies(host, h);
        const t = readTel(host, h);
        assert.equal(t.stonesMedallionsMask & 0x3, 0x3, 'Expected Emerald + Ruby (0x3)');
        assert.notEqual(t.songsMask & (1 << SONG_BIT.LULLABY), 0);
        assert.notEqual(t.songsMask & (1 << SONG_BIT.SARIA), 0);
        triggerInGameSave(host, h);
        ckpt.capture('t4_dodongo', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-03',
    tier: 4,
    features: [6, 9, 17, 19, 20, 28, 29, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Zora Domain -> Lake Hylia -> Jabu-Jabu -> Door of Time -> Master Sword 7-Year Time Skip',
    fn({ host }) {
      withFreshHandle(host, 0x40003, (h) => {
        ensureAfterDodongo(host, h);
        const t = runJabuAndBecomeAdult(host, h);
        assert.equal(t.era, ERA.ADULT);
        assert.equal(t.stonesMedallionsMask & 0x0F, 0x0F, 'Expected 3 Stones + Light Medallion (0x0F)');
        triggerInGameSave(host, h);
        ckpt.capture('t4_adult', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-04',
    tier: 4,
    features: [6, 12, 15, 22, 28, 29, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Early Adult Arc: Dampe Hookshot -> Forest Temple -> Prelude of Light -> Bidirectional Era Return',
    fn({ host }) {
      withFreshHandle(host, 0x40004, (h) => {
        ensureAdult(host, h);
        runAdultHookshotAndForest(host, h);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FOREST), 0);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.PRELUDE), 0);
        triggerInGameSave(host, h);
        ckpt.capture('t4_forest', host, h);
        assert.equal(togglePedestalTimeTravel(host, h).era, ERA.CHILD);
        assert.equal(togglePedestalTimeTravel(host, h).era, ERA.ADULT);
      });
    },
  });

  reg.add({
    id: 'T4-W-05',
    tier: 4,
    features: [9, 16, 19, 22, 27, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Volcanic Arc: Goron Tunic -> Fire Temple (9 Gorons, 8 Keys) -> Volvagia -> Double Magic (96)',
    fn({ host }) {
      withFreshHandle(host, 0x40005, (h) => {
        ensureAfterForest(host, h);
        const t = runGoronTunicAndFire(host, h);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FIRE), 0);
        assert.equal(t.magicTier, 2, 'DMC Great Fairy must unlock Double Magic tier 2 (96 MP)');
        triggerInGameSave(host, h);
        ckpt.capture('t4_fire', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-06',
    tier: 4,
    features: [9, 17, 21, 23, 28, 29, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ice Cavern -> King Zora Thaw -> 6-Key Water Temple -> Refilled Lake Hylia Dawn Fire Arrows',
    fn({ host }) {
      withFreshHandle(host, 0x40006, (h) => {
        ensureAfterFire(host, h);
        const t = runIceWaterAndFireArrows(host, h);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER), 0);
        assert.equal(t.zoneId, ZONE_ID.LAKE_HYLIA);
        triggerInGameSave(host, h);
        ckpt.capture('t4_water', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-07',
    tier: 4,
    features: [7, 9, 15, 21, 24, 28, 29, 30, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Nocturne -> Windmill Paradox -> Bottom of the Well (0 keys) -> Shadow Temple -> Bongo Bongo',
    fn({ host }) {
      withFreshHandle(host, 0x40007, (h) => {
        ensureAfterWater(host, h);
        const t = runWellAndShadow(host, h);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SHADOW), 0);
        triggerInGameSave(host, h);
        ckpt.capture('t4_shadow', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-08',
    tier: 4,
    features: [6, 13, 18, 24, 27, 29, 31, 32],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Epona Ranch Liberation -> Gerudo Fortress (4 Carpenters) -> Wasteland -> Dual-Era Spirit Temple',
    fn({ host }) {
      withFreshHandle(host, 0x40008, (h) => {
        ensureAfterShadow(host, h);
        const t = runEponaFortressAndSpirit(host, h);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SPIRIT), 0);
        triggerInGameSave(host, h);
        ckpt.capture('t4_spirit', host, h);
      });
    },
  });

  reg.add({
    id: 'T4-W-09',
    tier: 4,
    features: [7, 19, 25, 27, 28, 32, 34, 35],
    area,
    properties: ['transition', 'postcondition', 'liveness'],
    title: 'Endgame Finale: Light Arrows -> Rainbow Bridge -> 6 Barriers -> Ganondorf -> 3:00 Collapse -> Ganon Victory',
    fn({ host }) {
      withFreshHandle(host, 0x40009, (h) => {
        ensureAfterSpirit(host, h);
        // Temple of Time grants Light Arrows (Shadow + Spirit Medallions)
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        interactAt(host, h, [[0.0, 3.5]], { tol: 0.9 }); // Rainbow Bridge
        seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
        clearGanonsCastleToVictory(host, h);
        assert.equal(readTel(host, h).mode, MODE.VICTORY, 'Endgame Finale must reach VictoryCredits (mode=7)');
        assert.ok(validatePcm(stepN(host, h, 30, 0, 0, 0).pcm).rms > 0.01);
      });
    },
  });

  reg.add({
    id: 'T4-W-10',
    tier: 4,
    features: [22, 23, 24, 26],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Non-Linear Glitchless Speed-Order Route: Fire before Forest & Spirit before Shadow',
    fn({ host }) {
      withFreshHandle(host, 0x40010, (h) => {
        ensureAfterDodongo(host, h);
        // Collect Zora's Sapphire + Ocarina of Time and open Door of Time first (before pulling Master Sword!)
        runJabuToOpenDoorOfTime(host, h);
        // Clear Child Spirit Temple West Wing for Silver Gauntlets before pulling Master Sword
        playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        clearSpiritChildWingFromR0(host, h);
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        // Pull Master Sword directly at Pedestal of Time (without clearing Forest Temple!)
        togglePedestalTimeTravel(host, h);
        // Fire Temple BEFORE Forest Temple
        runGoronTunicAndFire(host, h);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FIRE), 0);
        assert.equal(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FOREST), 0);
        // Adult Spirit Temple East Wing -> Twinrova BEFORE Shadow Temple
        playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        clearSpiritAdultWingFromR0(host, h);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SPIRIT), 0);
        assert.equal(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SHADOW), 0);
      });
    },
  });

  reg.add({
    id: 'T4-W-11',
    tier: 4,
    features: [1, 4, 5, 26, 29],
    area,
    properties: ['state', 'transition', 'invariant', 'postcondition'],
    title: 'Multi-Session SRAM Continuity: Save -> Export -> Destroy -> Reject Corrupt -> Load Valid -> Resume',
    fn({ host }) {
      let exported;
      let expectedSongs;
      withFreshHandle(host, 0x40011, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        triggerInGameSave(host, h);
        expectedSongs = readTel(host, h).songsMask;
        exported = host.saveExport(h).bytes;
        assert.equal(verifySramEnvelope(exported).ok, true);
      });

      withFreshHandle(host, 0x94011, (h2) => {
        const corrupted = flipBit(exported, 128, 2);
        assert.equal(host.saveLoad(h2, corrupted), 0, 'Corrupted SRAM must be atomically rejected');
        assert.equal(host.saveLoad(h2, exported), 1, 'Valid SRAM must load into fresh handle');
        const t2 = readTel(host, h2);
        assert.equal(t2.songsMask, expectedSongs, 'Multi-session reload must restore exact learned songs');
      });
    },
  });

  reg.add({
    id: 'T4-W-12',
    tier: 4,
    features: [1, 2, 3, 8, 10, 27, 29, 33, 34, 35],
    area,
    properties: ['invariant', 'liveness', 'postcondition'],
    title: '1000-Frame Stress Soak: Bare Perf Tails/Drift, Scene/Flicker/Flash Audit, Audio QA & 4-Persona Fuzzer',
    fn({ host }) {
      // 1. Bare 1,000-frame timing run (ZERO framebuffer readback/hashing inside timed window!)
      withFreshHandle(host, 0x40012, (h) => {
        bootToPlaying(host, h);
        for (let i = 0; i < 60; i++) {
          host.stepFrame(h, 0, 0, 127);
          host.drainAudio(h, { copy: false });
        }
        const memBefore = host.memoryByteLength();
        const fStart = readTel(host, h).frameLo;
        const times = new Array(1000);
        for (let i = 0; i < 1000; i++) {
          const btns = i % 50 === 0 ? BTN.B : (i % 40 < 10 ? BTN.Z : 0);
          const sx = ((i * 7) % 200) - 100;
          const sy = i % 100 < 50 ? 127 : -80;
          const t0 = performance.now();
          const st = host.stepFrame(h, btns, sx, sy);
          const dt = performance.now() - t0;
          times[i] = dt;
          assert.equal(st.ok, 1, `Bare soak frame ${i} failed`);
          if (i % 4 === 3) host.drainAudio(h, { copy: false });
        }
        const fEnd = readTel(host, h).frameLo;
        assert.ok(fEnd - fStart >= 1000, `Engine frame_lo must advance >= 1000 ticks (got ${fEnd - fStart})`);
        assert.equal(host.memoryByteLength(), memBefore, 'Zero WASM linear memory growth allowed during bare soak');

        const meanOf = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
        const firstThird = meanOf(times.slice(0, 333));
        const lastThird = meanOf(times.slice(667, 1000));
        const driftLimit = Math.max(2.0, firstThird * 0.15);
        assert.ok(
          lastThird - firstThird <= driftLimit,
          `Soak frame-time drift ${lastThird.toFixed(2)}ms vs ${firstThird.toFixed(2)}ms exceeded ${driftLimit.toFixed(2)}ms`,
        );

        const sorted = [...times].sort((a, b) => a - b);
        const mean = meanOf(sorted);
        const p95 = sorted[Math.floor(sorted.length * 0.95)];
        const p99 = sorted[Math.floor(sorted.length * 0.99)];
        assert.ok(mean <= 12.0, `Bare soak mean=${mean.toFixed(2)} ms > 12.0 ms`);
        assert.ok(p95 <= 12.0, `Bare soak p95=${p95.toFixed(2)} ms > 12.0 ms`);
        assert.ok(p99 <= 16.67, `Bare soak p99=${p99.toFixed(2)} ms > 16.67 ms`);
      });

      // 2. Stepped-clock Scene Audit, HUD-masked A-B-A Flicker, WCAG Flash Cap & Audio QA-Without-Ears + Determinism
      const runSteppedAudit = () => {
        return withFreshHandle(host, 0x40012a, (h) => {
          bootToPlaying(host, h);
          const frames = [];
          const pcmChunks = [];
          for (let i = 0; i < 12; i++) {
            const st = host.stepFrame(h, i === 4 ? BTN.B : 0, 30, 90);
            assertStepTelemetrySync(host, h, st, readTel(host, h));
            const rd = host.renderRgba(h);
            assert.equal(rd.written, ABI.FB_BYTES);
            frames.push(rd.rgba);
            pcmChunks.push(host.drainAudio(h).pcm);
          }

          const fm = analyzeFrame(frames[frames.length - 1]);
          assert.equal(fm.allOpaque, true);
          assert.ok(fm.meanLuma > 8.0, 'Scene must not be near-black camera-in-solid frame');
          assert.ok(fm.nearWhiteRatio < 0.05, `Daylight clipped white ${(fm.nearWhiteRatio * 100).toFixed(2)}% >= 5%`);
          assert.ok(fm.crushedBlackRatio < 0.85, `Crushed black ${(fm.crushedBlackRatio * 100).toFixed(2)}% >= 85%`);
          assert.ok(fm.hueBinCount >= 2, `Expected >= 2 active hue bins, got ${fm.hueBinCount}`);

          const flicker = measureSteppedFlicker(frames);
          assert.ok(flicker.examinedPixels > 0, 'Flicker detector examined 0 pixels');
          assert.ok(
            flicker.spikeRatio < 0.005,
            `Stepped HUD-masked A-B-A flicker ${(flicker.spikeRatio * 100).toFixed(3)}% >= 0.5%`,
          );

          const maxFlash = measureMaxFlashStep(frames);
          assert.ok(
            maxFlash <= 0.045,
            `Normal gameplay frame-to-frame flash step ${maxFlash.toFixed(4)} exceeded WCAG 0.045 cap`,
          );

          // Concatenated multi-frame PCM DSP audit (seam clicks, clip runs, headroom, phone-speaker band)
          const merged = new Float32Array(pcmChunks.reduce((a, c) => a + c.length, 0));
          let off = 0;
          for (const c of pcmChunks) {
            merged.set(c, off);
            off += c.length;
          }
          const dsp = validatePcm(merged);
          assert.equal(dsp.allFinite, true, 'PCM contained NaN/Inf');
          assert.equal(dsp.headroomClean, true, `PCM headroom violated: peak=${dsp.peakAbs}, clipRun=${dsp.maxClippedRun}`);
          assert.ok(dsp.seamClickMax < 0.35, `800-sample frame seam click ${dsp.seamClickMax.toFixed(3)} >= 0.35`);
          assert.ok(dsp.phoneSpeakerBandEnergy > 0.005, `200Hz-6kHz speaker band too quiet (${dsp.phoneSpeakerBandEnergy})`);

          enterOcarinaMode(host, h);
          const noteRes = playOcarinaNote(host, h, OCARINA_NOTES.A5.btn, 12);
          assert.equal(detectOcarinaNote(noteRes.pcm).bestId, OCARINA_NOTES.A5.id);
          exitOcarinaMode(host, h);
          return { fbHash: sha256Rgba(frames[frames.length - 1]), pcmHash: sha256Pcm(noteRes.pcm) };
        });
      };

      const a = runSteppedAudit();
      const b = runSteppedAudit();
      assert.equal(a.fbHash, b.fbHash, 'Stepped framebuffer audit must be bit-exact deterministic');
      assert.equal(a.pcmHash, b.pcmHash, 'Stepped Ocarina PCM must be bit-exact deterministic');

      // 3. Deterministic 4-Persona Seeded Careless-Player Fuzzer (idle, masher, edge_sweeper, hesitant)
      let rng = 0x5EED1234 >>> 0;
      const nextU32 = () => {
        rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
        return rng;
      };
      const personas = [
        { name: 'idle', frames: 120, next: () => [0, 0, 0] },
        {
          name: 'masher',
          frames: 240,
          next: () => [
            nextU32() & 0x3FFF,
            ((nextU32() % 255) | 0) - 127,
            ((nextU32() % 255) | 0) - 127,
          ],
        },
        {
          name: 'edge_sweeper',
          frames: 240,
          next: (i) => [i % 30 === 0 ? BTN.A : 0, i < 120 ? 127 : -127, i % 120 < 60 ? 127 : -127],
        },
        {
          name: 'hesitant',
          frames: 240,
          next: (i) => {
            const cycle = [BTN.START, 0, BTN.START, 0, BTN.D_UP, 0, BTN.B, 0, BTN.Z, 0];
            return [cycle[i % cycle.length], 0, 0];
          },
        },
      ];
      for (const p of personas) {
        withFreshHandle(host, 0xF022 + p.name.length, (h) => {
          bootToPlaying(host, h);
          const mem0 = host.memoryByteLength();
          for (let i = 0; i < p.frames; i++) {
            const [btns, sx, sy] = p.next(i);
            const st = host.stepFrame(h, btns, sx, sy);
            assert.equal(st.ok, 1, `Persona "${p.name}" failed step_frame at frame ${i}`);
            const { pcm } = host.drainAudio(h);
            const dsp = validatePcm(pcm);
            assert.equal(dsp.allFinite, true, `Persona "${p.name}" emitted NaN/Inf PCM at frame ${i}`);
            assert.equal(dsp.inRange, true, `Persona "${p.name}" out-of-range PCM at frame ${i}`);
            const tel = readTel(host, h);
            assert.ok(tel.zoneId <= ZONE_ID.MAX_ZONE_ID, `Persona "${p.name}" escaped zone bounds: ${tel.zoneId}`);
          }
          assert.equal(host.memoryByteLength(), mem0, `Persona "${p.name}" leaked WASM memory`);
        });
      }
    },
  });
}
