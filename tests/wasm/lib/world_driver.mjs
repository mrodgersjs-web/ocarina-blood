import assert from 'node:assert/strict';
import {
  ABI,
  A_CONTEXT,
  BTN,
  MODE,
  OCARINA_NOTE_LIST,
  OCARINA_SONGS,
  SONG_BIT,
  STONE_MEDALLION_BIT,
  Z_TARGET,
  ZONE_ID,
  formatTelemetrySummary,
} from './constants.mjs';
import { concatPcm } from './audio_dsp.mjs';

function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}

/**
 * Closed-loop camera-yaw-compensated waypoint walker using ONLY public
 * opaque-box telemetry (linkX, linkZ, linkYawU16, zoneId) and stick inputs.
 *
 * Recovers effective camera yaw on every unobstructed step via:
 *   camYaw = wrap(atan2(dx, -dz) - atan2(sx, sy))
 * so Link walks in a straight world-space line toward (tx, tz) even while the
 * follow camera rotates. Also works identically on the mock WASM (camYaw === 0).
 */
export function walkToPoint(
  host,
  handle,
  tx,
  tz,
  {
    tol = 0.85,
    maxFrames = 600,
    buttons = 0,
    stopOnZoneChange = true,
    stopOnTeleport = false,
    stopIf = null,
    stickMag = 127,
  } = {},
) {
  let tel = readTel(host, handle);
  const startZone = tel.zoneId;
  let camYaw = (tel.linkYawU16 * 2 * Math.PI) / 65536;
  let stuckFrames = 0;
  let checkX = tel.linkX;
  let checkZ = tel.linkZ;

  for (let f = 0; f < maxFrames; f++) {
    if (stopOnZoneChange && tel.zoneId !== startZone) {
      return { tel, reached: false, zoneChanged: true, teleported: false, matched: false };
    }
    if (stopIf && stopIf(tel)) {
      return { tel, reached: false, zoneChanged: false, teleported: false, matched: true };
    }
    const rx = tx - tel.linkX;
    const rz = tz - tel.linkZ;
    if (Math.hypot(rx, rz) <= tol) {
      return { tel, reached: true, zoneChanged: false, teleported: false, matched: false };
    }

    const wantYaw = Math.atan2(rx, -rz);
    const rel = wrapAngle(wantYaw - camYaw);
    let sx = Math.round(stickMag * Math.sin(rel));
    let sy = Math.round(stickMag * Math.cos(rel));
    if (sx === 0 && sy === 0) sy = stickMag;

    const prevX = tel.linkX;
    const prevZ = tel.linkZ;
    host.stepFrame(handle, buttons, sx, sy);
    host.drainAudio(handle);
    tel = readTel(host, handle);

    if (stopOnZoneChange && tel.zoneId !== startZone) {
      return { tel, reached: false, zoneChanged: true, teleported: false, matched: false };
    }

    const vx = tel.linkX - prevX;
    const vz = tel.linkZ - prevZ;
    const stepDist = Math.hypot(vx, vz);
    if (stopOnTeleport && stepDist > 3.0) {
      return { tel, reached: false, zoneChanged: false, teleported: true, matched: false };
    }
    if (stopIf && stopIf(tel)) {
      return { tel, reached: false, zoneChanged: false, teleported: false, matched: true };
    }

    // Update camera yaw estimate only when Link moved cleanly without wall-clipping
    if (stepDist > 0.025 && stepDist < 1.5) {
      const moveDir = Math.atan2(vx, -vz);
      const stickDir = Math.atan2(sx, sy);
      camYaw = wrapAngle(moveDir - stickDir);
    }

    if (f > 0 && f % 20 === 0) {
      const progressed = Math.hypot(tel.linkX - checkX, tel.linkZ - checkZ);
      checkX = tel.linkX;
      checkZ = tel.linkZ;
      if (progressed < 0.12) {
        stuckFrames += 20;
        if (stuckFrames >= 60) {
          return { tel, reached: false, zoneChanged: false, teleported: false, matched: false };
        }
      } else {
        stuckFrames = 0;
      }
    }
  }
  return { tel, reached: false, zoneChanged: false, teleported: false, matched: false };
}

export function walkWaypoints(host, handle, points, opts = {}) {
  let last = { tel: readTel(host, handle), reached: true, zoneChanged: false, teleported: false, matched: false };
  for (let i = 0; i < points.length; i++) {
    const [tx, tz] = points[i];
    const isLast = i === points.length - 1;
    last = walkToPoint(host, handle, tx, tz, {
      ...opts,
      tol: isLast ? (opts.tol ?? 0.65) : (opts.midTol ?? 1.4),
    });
    if (last.zoneChanged || last.teleported || last.matched) {
      return last;
    }
  }
  return last;
}

/**
 * Walks a directional tunnel sequence inside Lost Woods (zone 1) avoiding the
 * corner pillars and LW_3 center pond: 'L' (-X), 'R' (+X), 'S' (-Z), 'B' (+Z).
 */
export function walkLostWoodsSequence(host, handle, dirs) {
  let tel = readTel(host, handle);
  for (const dir of dirs) {
    let pts;
    if (dir === 'L') {
      pts = [[-6.0, 5.5], [-12.6, 0.0]];
    } else if (dir === 'R') {
      pts = [[6.0, 5.5], [12.6, 0.0]];
    } else if (dir === 'S') {
      pts = [[6.0, 5.5], [6.0, -5.5], [0.0, -12.6]];
    } else {
      pts = [[0.0, 12.6]];
    }
    const res = walkWaypoints(host, handle, pts, {
      tol: 0.4,
      maxFrames: 420,
      stopOnZoneChange: true,
      stopOnTeleport: true,
    });
    tel = res.tel;
    if (res.zoneChanged) return tel;
    if (!res.teleported) {
      // Hold slightly longer in case portal cooldown (20f) was active
      const [fx, fz] = pts[pts.length - 1];
      const hold = walkToPoint(host, handle, fx, fz, {
        tol: 0.05,
        maxFrames: 45,
        stopOnZoneChange: true,
        stopOnTeleport: true,
      });
      tel = hold.tel;
      if (hold.zoneChanged) return tel;
    }
  }
  return tel;
}

/**
 * Declarative overworld & dungeon portal navigation graph (O7 calibration seam).
 * Separating spatial steering waypoints from immutable behavioral oracles lets
 * the driver navigate across all 33 zones via pure opaque-box stick inputs
 * without weakening any requirement assertion.
 */
export const PORTAL_WAYPOINTS = Object.freeze({
  // Zone 0: Kokiri Forest (routes south of Link's House [-12.5,-7.5]x[-6.3,-1.7] when coming from West)
  [`${ZONE_ID.KOKIRI_FOREST}->${ZONE_ID.LOST_WOODS}`]: [[0.0, 4.5], [0.0, -17.5]],
  [`${ZONE_ID.KOKIRI_FOREST}->${ZONE_ID.HYRULE_FIELD}`]: {
    special: 'kokiri_to_field',
  },
  [`${ZONE_ID.KOKIRI_FOREST}->${ZONE_ID.GREAT_DEKU_TREE}`]: [[6.0, -4.0], [12.5, -14.0], [12.5, -17.5]],

  // Zone 1: Lost Woods
  [`${ZONE_ID.LOST_WOODS}->${ZONE_ID.KOKIRI_FOREST}`]: { lwDirs: ['B'] },
  [`${ZONE_ID.LOST_WOODS}->${ZONE_ID.HYRULE_FIELD}`]: { lwDirs: ['L', 'L', 'S'] },
  [`${ZONE_ID.LOST_WOODS}->${ZONE_ID.SACRED_FOREST_MEADOW}`]: { lwDirs: ['R', 'L', 'R', 'L', 'S', 'L', 'R'] },
  // Boulder-gated shortcut (LW_2 Straight -> Goron City); skip as intermediate BFS hop
  [`${ZONE_ID.LOST_WOODS}->${ZONE_ID.GORON_CITY}`]: { lwDirs: ['R', 'L', 'S'], gated: true },

  // Zone 2: Sacred Forest Meadow
  [`${ZONE_ID.SACRED_FOREST_MEADOW}->${ZONE_ID.LOST_WOODS}`]: [[0.0, 8.0], [0.0, 16.8]],
  [`${ZONE_ID.SACRED_FOREST_MEADOW}->${ZONE_ID.FOREST_TEMPLE}`]: [[0.0, -2.0], [0.0, -13.0], [0.0, -20.5]],

  // Zone 3: Hyrule Field (central hub; avoids Ranch mesa [-7,7]x[14,24])
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.KOKIRI_FOREST}`]: [[20.0, 20.0], [50.0, 45.0]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.LON_LON_RANCH}`]: [[0.0, 12.5]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.CASTLE_TOWN_MARKET}`]: [[0.0, 0.0], [0.0, -53.5]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.KAKARIKO_VILLAGE}`]: [[20.0, -20.0], [48.0, -45.0]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.ZORAS_RIVER}`]: [[10.0, 0.0], [53.5, 0.0]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.LAKE_HYLIA}`]: [[-20.0, 20.0], [-40.0, 52.0]],
  [`${ZONE_ID.HYRULE_FIELD}->${ZONE_ID.GERUDO_VALLEY}`]: [[-10.0, 0.0], [-53.5, 0.0]],

  // Zone 4: Lon Lon Ranch
  [`${ZONE_ID.LON_LON_RANCH}->${ZONE_ID.HYRULE_FIELD}`]: [[0.0, -15.0], [0.0, -24.5]],

  // Zone 5: Castle Town / Market (avoids central fountain [-2.2,2.2]^2)
  [`${ZONE_ID.CASTLE_TOWN_MARKET}->${ZONE_ID.HYRULE_FIELD}`]: [[5.0, 10.0], [0.0, 20.5]],
  [`${ZONE_ID.CASTLE_TOWN_MARKET}->${ZONE_ID.CASTLE_EXTERIOR}`]: [[5.0, -10.0], [0.0, -20.5]],
  [`${ZONE_ID.CASTLE_TOWN_MARKET}->${ZONE_ID.TEMPLE_OF_TIME}`]: [[10.0, -9.0], [20.0, -9.0]],

  // Zone 6: Temple of Time
  [`${ZONE_ID.TEMPLE_OF_TIME}->${ZONE_ID.CASTLE_TOWN_MARKET}`]: [[0.0, 14.5]],

  // Zone 7: Hyrule / Ganon's Castle Exterior
  [`${ZONE_ID.CASTLE_EXTERIOR}->${ZONE_ID.CASTLE_TOWN_MARKET}`]: [[0.0, 20.5]],
  [`${ZONE_ID.CASTLE_EXTERIOR}->${ZONE_ID.GANONS_CASTLE}`]: [[0.0, -20.0]],

  // Zone 8: Kakariko Village (avoids watchtower [-5.6,-2.4]x[-6.1,-2.9])
  [`${ZONE_ID.KAKARIKO_VILLAGE}->${ZONE_ID.HYRULE_FIELD}`]: [[0.0, 0.0], [-24.0, 0.0]],
  [`${ZONE_ID.KAKARIKO_VILLAGE}->${ZONE_ID.KAKARIKO_GRAVEYARD}`]: [[0.0, 0.0], [24.0, 0.0]],
  [`${ZONE_ID.KAKARIKO_VILLAGE}->${ZONE_ID.DEATH_MOUNTAIN_TRAIL}`]: [[2.0, -5.0], [0.0, -24.0]],
  [`${ZONE_ID.KAKARIKO_VILLAGE}->${ZONE_ID.BOTTOM_OF_THE_WELL}`]: [[0.0, 5.0], [10.0, 10.0]],

  // Zone 9: Kakariko Graveyard
  [`${ZONE_ID.KAKARIKO_GRAVEYARD}->${ZONE_ID.KAKARIKO_VILLAGE}`]: [[-16.5, 0.0]],
  [`${ZONE_ID.KAKARIKO_GRAVEYARD}->${ZONE_ID.SHADOW_TEMPLE}`]: [[22.0, 0.0]],

  // Zone 10: Death Mountain Trail (ramps z=10->0 [0->6m], z=-10->-20 [6->12m])
  [`${ZONE_ID.DEATH_MOUNTAIN_TRAIL}->${ZONE_ID.KAKARIKO_VILLAGE}`]: [[0.0, 10.0], [0.0, 18.5]],
  [`${ZONE_ID.DEATH_MOUNTAIN_TRAIL}->${ZONE_ID.GORON_CITY}`]: { special: 'dmt_to_goron' },
  [`${ZONE_ID.DEATH_MOUNTAIN_TRAIL}->${ZONE_ID.DODONGOS_CAVERN}`]: { special: 'dmt_to_dodongo' },
  [`${ZONE_ID.DEATH_MOUNTAIN_TRAIL}->${ZONE_ID.DEATH_MOUNTAIN_CRATER}`]: { special: 'dmt_to_dmc' },

  // Zone 11: Goron City (3F West y=7m, 2F East y=3.5m, 1F y=0m)
  [`${ZONE_ID.GORON_CITY}->${ZONE_ID.DEATH_MOUNTAIN_TRAIL}`]: { special: 'goron_to_dmt' },
  [`${ZONE_ID.GORON_CITY}->${ZONE_ID.LOST_WOODS}`]: { special: 'goron_to_lw', gated: true },
  [`${ZONE_ID.GORON_CITY}->${ZONE_ID.DEATH_MOUNTAIN_CRATER}`]: { special: 'goron_to_dmc' },

  // Zone 12: Death Mountain Crater (stays on rim/bridges above lava)
  [`${ZONE_ID.DEATH_MOUNTAIN_CRATER}->${ZONE_ID.DEATH_MOUNTAIN_TRAIL}`]: [[0.0, -17.0], [0.0, -22.0]],
  [`${ZONE_ID.DEATH_MOUNTAIN_CRATER}->${ZONE_ID.GORON_CITY}`]: [[0.0, 0.0], [-22.0, 0.0]],
  [`${ZONE_ID.DEATH_MOUNTAIN_CRATER}->${ZONE_ID.FIRE_TEMPLE}`]: [[0.0, 0.0], [0.0, 6.2]],

  // Zone 13: Zora's River (avoids Child entrance boulder [-18.5,-14.5]x[-2.4,2.4])
  [`${ZONE_ID.ZORAS_RIVER}->${ZONE_ID.HYRULE_FIELD}`]: [[-18.0, -5.0], [-28.0, 0.0]],
  [`${ZONE_ID.ZORAS_RIVER}->${ZONE_ID.ZORAS_DOMAIN}`]: [[-20.0, -5.0], [22.0, -5.0], [28.0, 0.0]],

  // Zone 14: Zora's Domain (avoids center pool [-9.5,9.5]^2)
  [`${ZONE_ID.ZORAS_DOMAIN}->${ZONE_ID.ZORAS_RIVER}`]: [[-18.0, 0.0]],
  [`${ZONE_ID.ZORAS_DOMAIN}->${ZONE_ID.ZORAS_FOUNTAIN}`]: [[-12.0, -12.0], [10.0, -12.0], [16.5, -17.0]],
  [`${ZONE_ID.ZORAS_DOMAIN}->${ZONE_ID.LAKE_HYLIA}`]: [[-12.0, 12.0], [-4.0, 17.5]],

  // Zone 15: Zora's Fountain
  [`${ZONE_ID.ZORAS_FOUNTAIN}->${ZONE_ID.ZORAS_DOMAIN}`]: [[-20.0, 0.0]],
  [`${ZONE_ID.ZORAS_FOUNTAIN}->${ZONE_ID.JABU_JABUS_BELLY}`]: [[0.0, 12.0], [0.0, 2.5]],
  [`${ZONE_ID.ZORAS_FOUNTAIN}->${ZONE_ID.ICE_CAVERN}`]: [[0.0, 0.0], [7.5, -7.5], [18.5, -18.5]],

  // Zone 16: Lake Hylia
  [`${ZONE_ID.LAKE_HYLIA}->${ZONE_ID.HYRULE_FIELD}`]: [[0.0, -33.0], [0.0, -40.0]],
  [`${ZONE_ID.LAKE_HYLIA}->${ZONE_ID.ZORAS_DOMAIN}`]: [[16.0, -22.0], [24.5, -25.5]],
  [`${ZONE_ID.LAKE_HYLIA}->${ZONE_ID.WATER_TEMPLE}`]: [[0.0, 4.0], [0.0, 15.5]],

  // Zone 17: Gerudo Valley
  [`${ZONE_ID.GERUDO_VALLEY}->${ZONE_ID.HYRULE_FIELD}`]: [[22.0, 0.0]],
  [`${ZONE_ID.GERUDO_VALLEY}->${ZONE_ID.GERUDOS_FORTRESS}`]: [[-22.0, 0.0]],

  // Zone 18: Gerudo's Fortress
  [`${ZONE_ID.GERUDOS_FORTRESS}->${ZONE_ID.GERUDO_VALLEY}`]: [[24.0, 0.0]],
  [`${ZONE_ID.GERUDOS_FORTRESS}->${ZONE_ID.HAUNTED_WASTELAND}`]: [[0.0, -24.0]],
  [`${ZONE_ID.GERUDOS_FORTRESS}->${ZONE_ID.GERUDOS_TRAINING_GROUND}`]: [[-12.0, 16.5]],

  // Zone 19: Haunted Wasteland
  [`${ZONE_ID.HAUNTED_WASTELAND}->${ZONE_ID.GERUDOS_FORTRESS}`]: [[30.0, 0.0]],
  [`${ZONE_ID.HAUNTED_WASTELAND}->${ZONE_ID.DESERT_COLOSSUS}`]: [[-30.0, 0.0]],

  // Zone 20: Desert Colossus
  [`${ZONE_ID.DESERT_COLOSSUS}->${ZONE_ID.HAUNTED_WASTELAND}`]: [[29.8, 0.0]],
  [`${ZONE_ID.DESERT_COLOSSUS}->${ZONE_ID.SPIRIT_TEMPLE}`]: [[-19.5, 0.0]],

  // Dungeon vestibules (21..32) -> parent overworld exit at (0, 7.4)
  [`${ZONE_ID.GREAT_DEKU_TREE}->${ZONE_ID.KOKIRI_FOREST}`]: [[0.0, 7.4]],
  [`${ZONE_ID.DODONGOS_CAVERN}->${ZONE_ID.DEATH_MOUNTAIN_TRAIL}`]: [[0.0, 7.4]],
  [`${ZONE_ID.JABU_JABUS_BELLY}->${ZONE_ID.ZORAS_FOUNTAIN}`]: [[0.0, 7.4]],
  [`${ZONE_ID.ICE_CAVERN}->${ZONE_ID.ZORAS_FOUNTAIN}`]: [[0.0, 7.4]],
  [`${ZONE_ID.BOTTOM_OF_THE_WELL}->${ZONE_ID.KAKARIKO_VILLAGE}`]: [[0.0, 7.4]],
  [`${ZONE_ID.FOREST_TEMPLE}->${ZONE_ID.SACRED_FOREST_MEADOW}`]: [[0.0, 7.4]],
  [`${ZONE_ID.FIRE_TEMPLE}->${ZONE_ID.DEATH_MOUNTAIN_CRATER}`]: [[0.0, 7.4]],
  [`${ZONE_ID.WATER_TEMPLE}->${ZONE_ID.LAKE_HYLIA}`]: [[0.0, 7.4]],
  [`${ZONE_ID.SHADOW_TEMPLE}->${ZONE_ID.KAKARIKO_GRAVEYARD}`]: [[0.0, 7.4]],
  [`${ZONE_ID.SPIRIT_TEMPLE}->${ZONE_ID.DESERT_COLOSSUS}`]: [[0.0, 7.4]],
  [`${ZONE_ID.GERUDOS_TRAINING_GROUND}->${ZONE_ID.GERUDOS_FORTRESS}`]: [[0.0, 7.4]],
  [`${ZONE_ID.GANONS_CASTLE}->${ZONE_ID.CASTLE_EXTERIOR}`]: [[0.0, 7.4]],
});

// Keep ROUTE_HINTS exported for backwards compatibility with any external caller
export const ROUTE_HINTS = PORTAL_WAYPOINTS;

// Build adjacency map from PORTAL_WAYPOINTS for multi-hop BFS overworld routing
const PORTAL_ADJ = (() => {
  const adj = new Map();
  for (const [key, spec] of Object.entries(PORTAL_WAYPOINTS)) {
    const [fromStr, toStr] = key.split('->');
    const from = Number(fromStr);
    const to = Number(toStr);
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from).push({ to, gated: Boolean(spec && !Array.isArray(spec) && spec.gated) });
  }
  return adj;
})();

function findZonePath(fromZone, toZone) {
  if (fromZone === toZone) return [fromZone];
  // Direct single-hop portal (including explicit gated shortcuts like 11->1) takes precedence
  if (PORTAL_WAYPOINTS[`${fromZone}->${toZone}`]) {
    return [fromZone, toZone];
  }
  const queue = [[fromZone]];
  const visited = new Set([fromZone]);
  while (queue.length > 0) {
    const p = queue.shift();
    const cur = p[p.length - 1];
    const neighbors = PORTAL_ADJ.get(cur) || [];
    for (const { to: nxt, gated } of neighbors) {
      if (gated || visited.has(nxt)) continue;
      const nextPath = [...p, nxt];
      if (nxt === toZone) return nextPath;
      visited.add(nxt);
      queue.push(nextPath);
    }
  }
  return null;
}

export class SessionCheckpointCache {
  constructor() {
    this._snaps = new Map();
  }

  has(name) {
    return this._snaps.has(name);
  }

  capture(name, host, handle) {
    const { written, bytes } = host.saveExport(handle);
    assert.equal(written, ABI.SRAM_BYTES, `checkpoint "${name}" saveExport returned ${written}`);
    this._snaps.set(name, new Uint8Array(bytes));
    return bytes;
  }

  restore(name, host, handle) {
    const snap = this._snaps.get(name);
    if (!snap) return false;
    const rc = host.saveLoad(handle, snap);
    assert.equal(rc, 1, `checkpoint "${name}" saveLoad failed (rc=${rc})`);
    return true;
  }
}

export function assertStepTelemetrySync(host, handle, stepRes, tel) {
  assert.equal(stepRes.ok, 1, `step_frame ok bit must be 1 (${formatTelemetrySummary(tel)})`);
  const dirtyApi = host.isSaveDirty(handle);
  assert.equal(
    stepRes.saveDirty,
    tel.saveDirty,
    `step.saveDirty (${stepRes.saveDirty}) !== tel[19].b0 (${tel.saveDirty})`,
  );
  assert.equal(
    tel.saveDirty,
    dirtyApi,
    `tel[19].b0 (${tel.saveDirty}) !== is_save_dirty() (${dirtyApi})`,
  );
  assert.equal(
    stepRes.ocarinaActive,
    tel.ocarinaActive,
    `step.ocarinaActive (${stepRes.ocarinaActive}) !== tel[16] (${tel.ocarinaActive})`,
  );
  assert.equal(
    stepRes.zTargetActive,
    tel.zTargetActive > 0 ? 1 : 0,
    `step.zTargetActive (${stepRes.zTargetActive}) !== (tel[15]>0) (${tel.zTargetActive})`,
  );
  assert.equal(
    stepRes.hapticPulse,
    tel.hapticPulse,
    `step.hapticPulse (${stepRes.hapticPulse}) !== tel[19].b12 (${tel.hapticPulse})`,
  );
  assert.ok(tel.zoneId <= ZONE_ID.MAX_ZONE_ID, `zone_id ${tel.zoneId} out of 0..32 range`);
  assert.equal(
    tel.songsMask & ~SONG_BIT.VALID_MASK,
    0,
    `songs_mask 0x${tel.songsMask.toString(16)} has invalid bits outside 0..12`,
  );
  assert.equal(
    tel.stonesMedallionsMask & ~STONE_MEDALLION_BIT.VALID_MASK,
    0,
    `stones_medallions_mask 0x${tel.stonesMedallionsMask.toString(16)} has invalid bits outside 0..8`,
  );
  assert.ok(
    tel.aContextAction <= A_CONTEXT.MAX_CODE,
    `a_context_action ${tel.aContextAction} exceeds max code 12`,
  );
}

export function readTel(host, handle) {
  const { written, decoded } = host.readTelemetry(handle);
  assert.equal(written, ABI.TELEMETRY_WORDS, `read_telemetry returned ${written}, expected 20`);
  return decoded;
}

export function stepN(host, handle, frames, buttons = 0, sx = 0, sy = 0, { drain = true, verifySync = false } = {}) {
  let lastStep = null;
  const pcmChunks = [];
  for (let i = 0; i < frames; i++) {
    lastStep = host.stepFrame(handle, buttons, sx, sy);
    if (drain) {
      const { count, pcm } = host.drainAudio(handle);
      if (count > 0) pcmChunks.push(pcm);
    }
    if (verifySync) {
      const tel = readTel(host, handle);
      assertStepTelemetrySync(host, handle, lastStep, tel);
    }
  }
  return {
    lastStep,
    tel: readTel(host, handle),
    pcm: drain ? concatPcm(pcmChunks) : new Float32Array(0),
  };
}

export function pressEdge(host, handle, buttons, holdFrames = 3, releaseFrames = 3, sx = 0, sy = 0) {
  const held = stepN(host, handle, holdFrames, buttons, sx, sy);
  const rel = stepN(host, handle, releaseFrames, 0, sx, sy);
  return {
    heldStep: held.lastStep,
    heldTel: held.tel,
    tel: rel.tel,
    pcm: concatPcm([held.pcm, rel.pcm]),
  };
}

export function bootToFileSelect(host, handle, { maxFrames = 120 } = {}) {
  let tel = readTel(host, handle);
  let lastBtn = 0;
  for (let i = 0; i < maxFrames && tel.mode === MODE.TITLE; i++) {
    const btn = i % 8 < 2 ? BTN.START : 0;
    lastBtn = btn;
    const step = host.stepFrame(handle, btn, 0, 0);
    host.drainAudio(handle);
    tel = readTel(host, handle);
    assert.equal(step.ok, 1, 'step_frame failed while advancing Title -> FileSelect');
  }
  if (lastBtn !== 0) {
    host.stepFrame(handle, 0, 0, 0);
    host.drainAudio(handle);
    tel = readTel(host, handle);
  }
  assert.equal(
    tel.mode,
    MODE.FILE_SELECT,
    `Failed to reach FILE_SELECT (mode=1) from Title: ${formatTelemetrySummary(tel)}`,
  );
  return tel;
}

export function bootToPlaying(host, handle, { maxFrames = 360 } = {}) {
  let tel = readTel(host, handle);
  let lastBtn = 0;
  for (let i = 0; i < maxFrames && tel.mode !== MODE.PLAYING; i++) {
    let btn = 0;
    if (tel.mode === MODE.TITLE) {
      btn = i % 6 < 2 ? BTN.START : 0;
    } else if (tel.mode === MODE.FILE_SELECT) {
      // START confirms both SlotList (empty -> NameEntry, occupied -> Playing)
      // and NameEntry (commits default name "LINK" -> returns to SlotList)
      btn = i % 6 < 2 ? BTN.START : 0;
    } else if (tel.mode === MODE.DIALOGUE) {
      btn = i % 4 < 2 ? BTN.A : BTN.B;
    } else if (tel.mode === MODE.PAUSE) {
      btn = i % 6 < 2 ? BTN.START : 0;
    } else if (tel.mode === MODE.OCARINA) {
      btn = i % 4 < 2 ? BTN.B : 0;
    } else {
      btn = i % 6 < 2 ? BTN.A : 0;
    }
    lastBtn = btn;
    const step = host.stepFrame(handle, btn, 0, 0);
    host.drainAudio(handle);
    tel = readTel(host, handle);
    assert.equal(step.ok, 1, `step_frame failed during bootToPlaying at iter ${i}`);
  }
  // Release any held confirm button so subsequent rising-edge inputs (START/A/Z) fire cleanly
  if (lastBtn !== 0) {
    host.stepFrame(handle, 0, 0, 0);
    host.drainAudio(handle);
    tel = readTel(host, handle);
  }
  assert.equal(
    tel.mode,
    MODE.PLAYING,
    `Failed to reach PLAYING (mode=2) within ${maxFrames} frames: ${formatTelemetrySummary(tel)}`,
  );
  return tel;
}

/**
 * Configures File Select Options -> Z-Target Mode = HOLD (from N64 default SWITCH),
 * then enters PLAYING mode cleanly. Safe on both real WASM and mock WASM.
 */
export function bootToPlayingHoldZ(host, handle) {
  bootToFileSelect(host, handle);
  // SlotList cursor starts at 0 (Slot 1): D_DOWN x3 -> COPY(3), D_RIGHT x2 -> OPTIONS(5)
  pressEdge(host, handle, BTN.D_DOWN, 2, 2);
  pressEdge(host, handle, BTN.D_DOWN, 2, 2);
  pressEdge(host, handle, BTN.D_DOWN, 2, 2);
  pressEdge(host, handle, BTN.D_RIGHT, 2, 2);
  pressEdge(host, handle, BTN.D_RIGHT, 2, 2);
  pressEdge(host, handle, BTN.A, 2, 2); // Open OPTIONS (or enters Playing directly on minimal mock)
  if (readTel(host, handle).mode === MODE.FILE_SELECT) {
    pressEdge(host, handle, BTN.D_DOWN, 2, 2); // Row 1: Z-Target Mode
    pressEdge(host, handle, BTN.D_RIGHT, 2, 2); // Toggle SWITCH -> HOLD
    pressEdge(host, handle, BTN.B, 2, 2); // Exit OPTIONS back to SlotList (cursor=5)
    pressEdge(host, handle, BTN.D_DOWN, 2, 2); // Wrap cursor 5 -> 0 (Slot 1)
  }
  return bootToPlaying(host, handle);
}

export function enterOcarinaMode(host, handle) {
  let tel = readTel(host, handle);
  if (tel.ocarinaActive === 1 && tel.mode === MODE.OCARINA) {
    return tel;
  }
  const triggers = [BTN.D_UP, BTN.C_LEFT, BTN.C_DOWN, BTN.C_RIGHT];
  for (const btn of triggers) {
    const res = pressEdge(host, handle, btn, 3, 4);
    tel = res.tel;
    if (tel.ocarinaActive === 1 && tel.mode === MODE.OCARINA) {
      return tel;
    }
  }
  assert.fail(
    `Unable to enter Ocarina Mode via D-UP/C-buttons (ocarina_active=${tel.ocarinaActive}, mode=${tel.mode}): ${formatTelemetrySummary(tel)}`,
  );
}

export function exitOcarinaMode(host, handle) {
  const res = pressEdge(host, handle, BTN.B, 3, 4);
  assert.equal(
    res.tel.ocarinaActive,
    0,
    `B press did not clear ocarina_active: ${formatTelemetrySummary(res.tel)}`,
  );
  assert.equal(
    res.tel.mode,
    MODE.PLAYING,
    `B press did not return to PLAYING mode: ${formatTelemetrySummary(res.tel)}`,
  );
  return res.tel;
}

export function playOcarinaNote(
  host,
  handle,
  noteBtn,
  holdFrames = 12,
  { modButtons = 0, sx = 0, sy = 0, gapFrames = 3 } = {},
) {
  // Drain stale audio before note onset
  host.drainAudio(handle);
  stepN(host, handle, gapFrames, modButtons, sx, sy, { drain: true });
  const res = stepN(host, handle, holdFrames, noteBtn | modButtons, sx, sy, { drain: true });
  stepN(host, handle, 2, 0, 0, 0, { drain: true });
  return res;
}

export function playOcarinaSong(
  host,
  handle,
  noteIds,
  { modButtons = 0, sx = 0, sy = 0, holdFrames = 4, gapFrames = 3, settleFrames = 15 } = {},
) {
  const chunks = [];
  for (const nid of noteIds) {
    const note = OCARINA_NOTE_LIST[nid];
    assert.ok(note, `Invalid note ID ${nid}`);
    const r = playOcarinaNote(host, handle, note.btn, holdFrames, {
      modButtons,
      sx,
      sy,
      gapFrames,
    });
    chunks.push(r.pcm);
  }
  const post = stepN(host, handle, settleFrames, 0, 0, 0, { drain: true });
  chunks.push(post.pcm);
  return {
    tel: post.tel,
    pcm: concatPcm(chunks),
  };
}

export function openPauseSubscreen(host, handle) {
  const res = pressEdge(host, handle, BTN.START, 3, 4);
  assert.equal(
    res.tel.mode,
    MODE.PAUSE,
    `START did not enter PAUSE (mode=3): ${formatTelemetrySummary(res.tel)}`,
  );
  return res.tel;
}

export function closePauseSubscreen(host, handle) {
  const res = pressEdge(host, handle, BTN.START, 3, 4);
  assert.equal(
    res.tel.mode,
    MODE.PLAYING,
    `START did not exit PAUSE back to PLAYING (mode=2): ${formatTelemetrySummary(res.tel)}`,
  );
  return res.tel;
}

export function triggerInGameSave(host, handle) {
  openPauseSubscreen(host, handle);
  // Press B to Save (and A to confirm if prompted)
  pressEdge(host, handle, BTN.B, 3, 4);
  let tel = readTel(host, handle);
  if (tel.mode === MODE.PAUSE || tel.mode === MODE.DIALOGUE) {
    pressEdge(host, handle, BTN.A, 3, 4);
    tel = readTel(host, handle);
  }
  if (tel.mode === MODE.PAUSE) {
    closePauseSubscreen(host, handle);
    tel = readTel(host, handle);
  }
  return tel;
}

function stepSingleZoneHop(host, handle, fromZone, nextZone) {
  let tel = readTel(host, handle);
  if (tel.zoneId === nextZone) return tel;

  const key = `${fromZone}->${nextZone}`;
  const spec = PORTAL_WAYPOINTS[key];
  if (!spec) return tel;

  if (spec.special === 'kokiri_to_field') {
    // If Saria's Bridge is open (Adult or Kokiri's Emerald), take direct West exit;
    // otherwise route south of Link's House to center courtyard -> Lost Woods -> L-L-S -> Field.
    if (tel.era === 1 || (tel.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD)) !== 0) {
      const res = walkWaypoints(host, handle, [[0.0, 4.5], [-17.5, 0.0]], {
        tol: 0.4,
        maxFrames: 420,
        stopOnZoneChange: true,
      });
      tel = res.tel;
      if (tel.zoneId === nextZone) return tel;
    }
    const north = walkWaypoints(host, handle, [[0.0, 4.5], [0.0, -17.5]], {
      tol: 0.4,
      maxFrames: 480,
      stopOnZoneChange: true,
    });
    tel = north.tel;
    if (tel.zoneId === nextZone) return tel;
    if (tel.zoneId === ZONE_ID.LOST_WOODS) {
      tel = walkLostWoodsSequence(host, handle, ['L', 'L', 'S']);
    }
    return tel;
  }

  let waypoints = spec;
  if (spec.special === 'dmt_to_goron') {
    if (tel.linkY < 4.5) {
      waypoints = [[0.0, 10.0], [0.0, -4.0], [19.5, -4.0]];
    } else if (tel.linkY >= 10.0) {
      waypoints = [[0.0, -20.0], [0.0, -4.0], [19.5, -4.0]];
    } else {
      waypoints = [[19.5, -4.0]];
    }
  } else if (spec.special === 'dmt_to_dodongo') {
    if (tel.linkY < 4.5) {
      waypoints = [[0.0, 10.0], [0.0, -4.0], [-17.0, -4.0]];
    } else if (tel.linkY >= 10.0) {
      waypoints = [[0.0, -20.0], [0.0, -4.0], [-17.0, -4.0]];
    } else {
      waypoints = [[-17.0, -4.0]];
    }
  } else if (spec.special === 'dmt_to_dmc') {
    if (tel.linkY < 4.5) {
      waypoints = [[0.0, 10.0], [0.0, -4.0], [0.0, -24.0], [0.0, -30.0]];
    } else if (tel.linkY < 10.0) {
      waypoints = [[0.0, -4.0], [0.0, -24.0], [0.0, -30.0]];
    } else {
      waypoints = [[0.0, -30.0]];
    }
  } else if (spec.special === 'goron_to_dmt') {
    if (tel.linkY >= 5.5) {
      waypoints = [[-18.0, 0.0]];
    } else if (tel.linkY >= 2.0) {
      waypoints = [[7.0, 11.2], [5.2, 12.8], [-5.2, 12.8], [-7.0, 11.2], [-12.0, 0.0], [-18.0, 0.0]];
    } else {
      waypoints = [[4.0, 4.0], [0.0, 9.0], [6.5, 9.0], [7.0, 11.2], [5.2, 12.8], [-5.2, 12.8], [-7.0, 11.2], [-12.0, 0.0], [-18.0, 0.0]];
    }
  } else if (spec.special === 'goron_to_lw') {
    if (tel.linkY >= 2.0 && tel.linkY < 5.0) {
      waypoints = [[11.0, 0.0], [18.0, 0.0]];
    } else {
      // Drop/walk to 1F and climb the connected 1F->2F ramp (x=[0,6], z=[6,12]) up to 2F (y=3.5m)
      waypoints = [[-2.0, 9.0], [7.5, 9.0], [11.0, 0.0], [18.0, 0.0]];
    }
  } else if (spec.special === 'goron_to_dmc') {
    if (tel.linkY >= 2.0) {
      waypoints = [[-2.0, 9.0], [4.0, 0.0], [0.0, -18.5]];
    } else {
      waypoints = [[4.0, 0.0], [0.0, -18.5]];
    }
  }

  if (spec.lwDirs) {
    return walkLostWoodsSequence(host, handle, spec.lwDirs);
  }

  const res = walkWaypoints(host, handle, waypoints, {
    tol: 0.4,
    maxFrames: 900,
    stopOnZoneChange: true,
  });
  tel = res.tel;
  if (tel.zoneId === nextZone) return tel;

  // Brief hold at final portal coordinate in case 20f portal_cooldown was active
  const [fx, fz] = waypoints[waypoints.length - 1];
  const hold = walkToPoint(host, handle, fx, fz, {
    tol: 0.05,
    maxFrames: 45,
    stopOnZoneChange: true,
  });
  return hold.tel;
}

export function seekZoneTransition(host, handle, targetZoneId, { maxSteps = 900 } = {}) {
  let tel = readTel(host, handle);
  if (tel.zoneId === targetZoneId) return tel;

  // Wait out any active portal cooldown if we just spawned/transitioned
  // (walking takes >20 frames anyway, except very short hops)

  // 1. Multi-hop BFS over the declarative 33-zone overworld/dungeon portal graph
  const path = findZonePath(tel.zoneId, targetZoneId);
  if (path && path.length >= 2) {
    for (let i = 0; i < path.length - 1; i++) {
      tel = readTel(host, handle);
      if (tel.zoneId === targetZoneId) return tel;
      if (tel.zoneId !== path[i]) break;
      tel = stepSingleZoneHop(host, handle, path[i], path[i + 1]);
      if (tel.zoneId === targetZoneId) return tel;
      if (tel.zoneId !== path[i + 1]) break;
    }
  }

  tel = readTel(host, handle);
  if (tel.zoneId === targetZoneId) return tel;

  // 2. Closed-loop 8-direction radial probe fallback
  const dirs = [
    [0, 127],
    [90, 90],
    [127, 0],
    [90, -90],
    [0, -127],
    [-90, -90],
    [-127, 0],
    [-90, 90],
  ];
  let budget = maxSteps;
  for (const [sx, sy] of dirs) {
    const legFrames = Math.min(Math.floor(maxSteps / dirs.length), budget);
    for (let f = 0; f < legFrames; f++) {
      host.stepFrame(handle, 0, sx, sy);
      host.drainAudio(handle);
      budget--;
      tel = readTel(host, handle);
      if (tel.zoneId === targetZoneId) return tel;
    }
    if (budget <= 0) break;
  }

  assert.fail(
    `Failed to transition from zone ${tel.zoneId} to target zone ${targetZoneId} within ${maxSteps} frames: ${formatTelemetrySummary(tel)}`,
  );
}

// Known zone-local landmark coordinates for opaque-box target & Context-A seeking
const TARGET_HINTS = Object.freeze({
  [`${ZONE_ID.KOKIRI_FOREST}:${Z_TARGET.BLUE_NPC}`]: [[-4.0, -3.5]],
  [`${ZONE_ID.KOKIRI_FOREST}:${Z_TARGET.YELLOW_ENEMY}`]: [[4.5, -5.0]],
  [`${ZONE_ID.KOKIRI_FOREST}:${Z_TARGET.GREEN_SECRET}`]: [[0.0, -7.5]],
  [`${ZONE_ID.HYRULE_FIELD}:${Z_TARGET.YELLOW_ENEMY}`]: [[-11.0, 10.5]],
  [`${ZONE_ID.CASTLE_TOWN_MARKET}:${Z_TARGET.YELLOW_ENEMY}`]: [[-3.5, -4.0]],
  [`${ZONE_ID.SACRED_FOREST_MEADOW}:${Z_TARGET.YELLOW_ENEMY}`]: [[0.0, 3.5]],
});

const CONTEXT_HINTS = Object.freeze({
  [`${ZONE_ID.KOKIRI_FOREST}:${A_CONTEXT.CLIMB}`]: [[-6.0, 2.0], [-10.0, -1.0]],
  [`${ZONE_ID.KOKIRI_FOREST}:${A_CONTEXT.GRAB}`]: [[-11.2, 7.0]],
  [`${ZONE_ID.KOKIRI_FOREST}:${A_CONTEXT.OPEN}`]: [[-14.0, -12.0]],
  [`${ZONE_ID.KOKIRI_FOREST}:${A_CONTEXT.SPEAK}`]: [[-4.5, -4.2]],
  [`${ZONE_ID.LAKE_HYLIA}:${A_CONTEXT.SWIM_DIVE}`]: [[5.0, -15.0]],
  [`${ZONE_ID.ZORAS_DOMAIN}:${A_CONTEXT.SWIM_DIVE}`]: [[0.0, 0.0]],
  [`${ZONE_ID.ZORAS_RIVER}:${A_CONTEXT.SWIM_DIVE}`]: [[0.0, 6.0]],
  [`${ZONE_ID.CASTLE_EXTERIOR}:${A_CONTEXT.SPEAK}`]: [[-6.0, 8.5]],
  [`${ZONE_ID.KAKARIKO_GRAVEYARD}:${A_CONTEXT.GRAB}`]: [[1.0, 4.5]],
});

export function seekTargetKind(host, handle, desiredZTarget, { maxSweeps = 16 } = {}) {
  let tel = readTel(host, handle);
  const hintPts = TARGET_HINTS[`${tel.zoneId}:${desiredZTarget}`];
  if (hintPts) {
    // Clear any existing Switch-mode Z-lock before approaching the new target
    if (tel.zTargetActive !== Z_TARGET.OFF) {
      pressEdge(host, handle, BTN.Z, 2, 2);
    }
    walkWaypoints(host, handle, hintPts, { tol: 1.5, maxFrames: 420, stopOnZoneChange: false });
    const held = stepN(host, handle, 4, BTN.Z, 0, 0);
    if (held.tel.zTargetActive === desiredZTarget) {
      return held.tel;
    }
    stepN(host, handle, 3, 0, 0, 0);
  }

  for (let s = 0; s < maxSweeps; s++) {
    if (readTel(host, handle).zTargetActive !== Z_TARGET.OFF) {
      pressEdge(host, handle, BTN.Z, 2, 2);
    }
    stepN(host, handle, 10, 0, 127, 0);
    const held = stepN(host, handle, 4, BTN.Z, 0, 0);
    if (held.tel.zTargetActive === desiredZTarget) {
      return held.tel;
    }
    stepN(host, handle, 3, 0, 0, 0);
  }
  tel = readTel(host, handle);
  assert.fail(
    `Could not Z-target kind ${desiredZTarget} within ${maxSweeps} sweeps: ${formatTelemetrySummary(tel)}`,
  );
}

export function seekAContext(host, handle, desiredCode, { maxSteps = 240 } = {}) {
  let tel = readTel(host, handle);
  if (tel.aContextAction === desiredCode) return tel;

  const hintPts = CONTEXT_HINTS[`${tel.zoneId}:${desiredCode}`];
  if (hintPts) {
    const res = walkWaypoints(host, handle, hintPts, {
      tol: 0.6,
      maxFrames: 480,
      stopOnZoneChange: false,
      stopIf: (t) => t.aContextAction === desiredCode,
    });
    if (res.tel.aContextAction === desiredCode) return res.tel;
    // Settle stationary for 2 frames (in case running showed ROLL instead of stationary action)
    const settled = stepN(host, handle, 3, 0, 0, 0);
    if (settled.tel.aContextAction === desiredCode) return settled.tel;
  }

  const dirs = [
    [0, 127],
    [127, 0],
    [0, -127],
    [-127, 0],
  ];
  let steps = 0;
  for (const [sx, sy] of dirs) {
    for (let i = 0; i < Math.ceil(maxSteps / dirs.length) && steps < maxSteps; i++) {
      host.stepFrame(handle, 0, sx, sy);
      host.drainAudio(handle);
      steps++;
      tel = readTel(host, handle);
      if (tel.aContextAction === desiredCode) return tel;
    }
  }
  tel = readTel(host, handle);
  assert.fail(
    `Could not observe a_context_action=${desiredCode} within ${maxSteps} frames: ${formatTelemetrySummary(tel)}`,
  );
}

export function withFreshHandle(host, seed, fn) {
  const h = host.init(seed);
  try {
    return fn(h);
  } finally {
    try {
      host.destroy(h);
    } catch {
      // Handle may already have been destroyed inside test
    }
  }
}

/**
 * Opaque-box gameplay helper: earns Rupees in Castle Town Market (zone 5) by
 * lifting and throwing the two Guardhouse pots (5R each) and bouncing through
 * Temple of Time (zone 6) to respawn them. Uses ONLY public controller inputs.
 */
export function earnMarketRupees(host, handle, targetRupees = 40) {
  seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
  for (let cycle = 0; cycle < 12; cycle++) {
    if (readTel(host, handle).rupees >= targetRupees) break;
    for (const [px, pz] of [[-4.5, 13.0], [4.5, 13.0]]) {
      if (readTel(host, handle).rupees >= targetRupees) break;
      walkWaypoints(host, handle, [[0.0, 13.0], [px, pz]], {
        tol: 0.65,
        maxFrames: 360,
        stopOnZoneChange: false,
      });
      stepN(host, handle, 2, 0, 0, 0);
      pressEdge(host, handle, BTN.A, 2, 2); // Lift pot
      pressEdge(host, handle, BTN.A, 2, 2, 0, 127); // Throw pot
      stepN(host, handle, 48, 0, 0, 0); // Let pot land & award 5R
    }
    if (readTel(host, handle).rupees >= targetRupees) break;
    seekZoneTransition(host, handle, ZONE_ID.TEMPLE_OF_TIME);
    seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
  }
  return readTel(host, handle);
}

/**
 * Opaque-box gameplay helper: collects Kokiri Sword chest, earns 40R in Market,
 * buys Deku Shield in Kokiri Shop, and speaks to Mido to unlock Great Deku Tree (21).
 */
export function unlockGreatDekuTree(host, handle) {
  seekZoneTransition(host, handle, ZONE_ID.KOKIRI_FOREST);
  // Open Kokiri Sword chest at (-14.5, -12.5)
  walkWaypoints(host, handle, [[0.0, 4.5], [-6.0, -8.0], [-14.5, -12.5]], {
    tol: 0.6,
    maxFrames: 480,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);

  // Earn 40R for Deku Shield via Market Guardhouse pots
  earnMarketRupees(host, handle, 40);

  // Return to Kokiri Forest (arrives at West entrance (-14, 0, 0)), buy Deku Shield at (-14, 4)
  seekZoneTransition(host, handle, ZONE_ID.KOKIRI_FOREST);
  walkWaypoints(host, handle, [[-14.0, 3.8]], {
    tol: 0.6,
    maxFrames: 300,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);

  // Speak to Mido at (5.0, -15.5) to open Great Deku Tree gate (clear of right column [2.8,4.0]x[-12.1,-10.9])
  walkWaypoints(host, handle, [[-6.0, 4.5], [0.0, 4.5], [5.5, -6.0], [5.5, -15.5]], {
    tol: 0.65,
    maxFrames: 480,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);
  return readTel(host, handle);
}

/**
 * Opaque-box gameplay helper: completes Child Hyrule Castle Courtyard stealth
 * (Malon Weird Egg -> Sun's Song Dawn Cucco -> Wake Talon -> Zelda/Impa)
 * to earn Zelda's Letter and Zelda's Lullaby (songs_mask b0).
 */
export function completeCastleStealthForZeldasLetter(host, handle) {
  seekZoneTransition(host, handle, ZONE_ID.CASTLE_EXTERIOR);
  // 1. Speak to Malon at (-6.0, 8.5) for Weird Egg
  walkWaypoints(host, handle, [[-6.0, 8.5]], {
    tol: 0.65,
    maxFrames: 360,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);

  // 2. Advance to Dawn via Sun's Song so Weird Egg hatches into Cucco
  const tod0 = readTel(host, handle).timeOfDay;
  const sunPlays = tod0 >= 0xC000 || tod0 < 0x4000 ? 1 : 2;
  for (let p = 0; p < sunPlays; p++) {
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.SUN.notes);
    exitOcarinaMode(host, handle);
  }

  // 3. Route around Child Castle gate wall ([-14,-4]x[4.5,6.5]) and wake Talon at (3.0, -5.5)
  walkWaypoints(host, handle, [[0.0, 8.5], [0.0, 2.0], [3.0, -5.5]], {
    tol: 0.65,
    maxFrames: 420,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);

  // 4. Meet Zelda & Impa at (0.0, -14.0) for Zelda's Letter + Zelda's Lullaby
  walkWaypoints(host, handle, [[0.0, -14.0]], {
    tol: 0.65,
    maxFrames: 360,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);
  return readTel(host, handle);
}

/**
 * Opaque-box gameplay helper: obtains Zelda's Letter if needed, then shows it
 * to the Kakariko Village DMT Gate Guard (-3.5, -20.0) to open Kakariko -> DMT (10).
 */
export function openKakarikoDmtGate(host, handle) {
  if ((readTel(host, handle).songsMask & (1 << SONG_BIT.LULLABY)) === 0) {
    completeCastleStealthForZeldasLetter(host, handle);
  }
  seekZoneTransition(host, handle, ZONE_ID.KAKARIKO_VILLAGE);
  walkWaypoints(host, handle, [[2.0, -5.0], [-3.5, -20.0]], {
    tol: 0.7,
    maxFrames: 420,
    stopOnZoneChange: false,
  });
  stepN(host, handle, 2, 0, 0, 0);
  pressEdge(host, handle, BTN.A, 3, 4);
  return readTel(host, handle);
}

/**
 * Opaque-box gameplay helper: travels to Death Mountain Crater (12) and steps
 * into the open caldera lava until hpQuarters <= targetHpQuarters or Game Over.
 */
export function reachDmcLavaAndDamage(
  host,
  handle,
  { targetHpQuarters = 8, toGameOver = false } = {},
) {
  openKakarikoDmtGate(host, handle);
  seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_CRATER);
  for (let dip = 0; dip < 16; dip++) {
    const t = readTel(host, handle);
    if (toGameOver && t.mode === MODE.GAME_OVER) return t;
    if (!toGameOver && t.hpQuarters <= targetHpQuarters) return t;
    const hpBefore = t.hpQuarters;
    walkWaypoints(host, handle, [[5.0, -11.0]], {
      tol: 0.3,
      maxFrames: 180,
      stopOnZoneChange: false,
      stopIf: (cur) => cur.mode === MODE.GAME_OVER || cur.hpQuarters < hpBefore,
    });
    const after = readTel(host, handle);
    if (after.mode === MODE.GAME_OVER) return after;
    if (!toGameOver && after.hpQuarters <= targetHpQuarters) return after;
    // Wait out 30-frame invulnerability timer before next dip
    stepN(host, handle, 32, 0, 0, 0);
  }
  return readTel(host, handle);
}
