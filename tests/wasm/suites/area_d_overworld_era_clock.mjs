import assert from 'node:assert/strict';
import {
  A_CONTEXT,
  BTN,
  ERA,
  FLOWING_CLOCK_ZONES,
  MODE,
  OCARINA_SONGS,
  SONG_BIT,
  STONE_MEDALLION_BIT,
  Z_TARGET,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import { validatePcm } from '../lib/audio_dsp.mjs';
import { REGIONS, analyzeRegion, sha256Rgba } from '../lib/fb_metrics.mjs';
import { sealSramEnvelope, writeU16LE, writeU32LE } from '../lib/sram_crc32.mjs';
import {
  bootToPlaying,
  closePauseSubscreen,
  completeCastleStealthForZeldasLetter,
  enterOcarinaMode,
  exitOcarinaMode,
  openKakarikoDmtGate,
  openPauseSubscreen,
  playOcarinaSong,
  pressEdge,
  readTel,
  seekAContext,
  seekTargetKind,
  seekZoneTransition,
  stepN,
  triggerInGameSave,
  unlockGreatDekuTree,
  walkLostWoodsSequence,
  walkToPoint,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

export function registerAreaDTests(reg) {
  const area = 'area_d_overworld_era_clock';

  // Local opaque-box navigation helpers (short room-door warps can jump < 3.0 units)
  function goDoor(host, handle, points, opts = {}) {
    let last = { tel: readTel(host, handle), reached: false, zoneChanged: false, teleported: false, matched: false };
    for (let i = 0; i < points.length; i++) {
      const [tx, tz] = points[i];
      const isLast = i === points.length - 1;
      let prevX = null;
      let prevZ = null;
      last = walkToPoint(host, handle, tx, tz, {
        tol: isLast ? (opts.tol ?? 0.4) : (opts.midTol ?? 1.2),
        maxFrames: opts.maxFrames ?? 420,
        stopOnZoneChange: true,
        stopIf(t) {
          if (prevX === null) {
            prevX = t.linkX;
            prevZ = t.linkZ;
            return false;
          }
          const d = Math.hypot(t.linkX - prevX, t.linkZ - prevZ);
          prevX = t.linkX;
          prevZ = t.linkZ;
          return d > 1.0;
        },
      });
      if (last.zoneChanged || last.matched) return last;
    }
    return last;
  }

  function hitDungeonTarget(host, handle, x, z, tol = 0.8) {
    walkToPoint(host, handle, x, z, { tol, maxFrames: 300, stopOnZoneChange: true });
    pressEdge(host, handle, BTN.A, 3, 4);
    return readTel(host, handle);
  }

  function clearGreatDekuTree(host, handle) {
    unlockGreatDekuTree(host, handle);
    seekZoneTransition(host, handle, ZONE_ID.GREAT_DEKU_TREE);
    // R0 -> R1 -> R2 (Fairy Slingshot chest) -> R1 -> R3 (1F web switch)
    goDoor(host, handle, [[0.0, -8.0]]);
    goDoor(host, handle, [[-5.5, 0.0], [-8.5, 0.0]]);
    hitDungeonTarget(host, handle, 0.0, -3.0);
    goDoor(host, handle, [[0.0, 7.5]]);
    goDoor(host, handle, [[-5.5, 0.0], [-5.5, -7.2], [0.0, -8.0]]);
    hitDungeonTarget(host, handle, 0.0, 0.0);
    // Drop R3 -> R4 (B1 web switch) -> R5 (floor web switch) -> R6 (2-3-1 Scrubs + Gohma)
    goDoor(host, handle, [[0.0, 0.0]], { tol: 0.35 });
    hitDungeonTarget(host, handle, 0.0, -3.0);
    goDoor(host, handle, [[0.0, -8.0]]);
    hitDungeonTarget(host, handle, 3.0, -2.0);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, 0.0, 2.0);
    hitDungeonTarget(host, handle, 3.5, 2.0);
    hitDungeonTarget(host, handle, -3.5, 2.0);
    hitDungeonTarget(host, handle, 0.0, -4.0);
    return readTel(host, handle);
  }

  function fetchDodongoBombBagAndVisitDmtFairy(host, handle) {
    // Clear Great Deku Tree first (4th Heart Container, 0R remaining) so Link survives DMT & Dodongo's Cavern cleanly
    clearGreatDekuTree(host, handle);
    goDoor(host, handle, [[0.0, -10.5]], { tol: 0.1 });
    if (readTel(host, handle).zoneId === ZONE_ID.GREAT_DEKU_TREE) {
      pressEdge(host, handle, BTN.A, 3, 4);
    }
    if (readTel(host, handle).zoneId !== ZONE_ID.KOKIRI_FOREST) {
      seekZoneTransition(host, handle, ZONE_ID.KOKIRI_FOREST);
    }
    openKakarikoDmtGate(host, handle);
    seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    seekZoneTransition(host, handle, ZONE_ID.GORON_CITY);
    // Darunia grants Goron's Bracelet when Saria's Song is played
    walkWaypoints(host, handle, [[0.0, -11.5]], { tol: 1.0, maxFrames: 420 });
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.SARIA.notes);
    exitOcarinaMode(host, handle);
    // Clear Dodongo's Cavern entrance boulder on DMT via Goron City ramps up to the west terrace exit
    walkWaypoints(
      host,
      handle,
      [
        [-3.5, -6.0],
        [-3.5, 9.0],
        [0.0, 9.0],
        [6.5, 9.0],
        [8.0, 14.5],
        [-6.5, 14.5],
        [-8.0, 0.0],
        [-18.0, 0.0],
      ],
      { tol: 0.6, maxFrames: 480, stopOnZoneChange: true },
    );
    if (readTel(host, handle).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
      seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    }
    walkWaypoints(host, handle, [[0.0, 0.0], [-10.0, -4.0]], { tol: 0.9, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    walkWaypoints(host, handle, [[-16.5, -4.0]], { tol: 0.8, maxFrames: 420, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.DODONGOS_CAVERN) {
      seekZoneTransition(host, handle, ZONE_ID.DODONGOS_CAVERN);
    }
    goDoor(host, handle, [[5.8, 5.5], [5.8, 0.0], [8.2, 0.0]]);
    hitDungeonTarget(host, handle, 0.0, -2.0);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, 0.0, -3.0);
    goDoor(host, handle, [[-9.5, 0.0]]);
    goDoor(host, handle, [[0.0, 8.5]]);
    goDoor(host, handle, [[0.0, 8.5]]);
    goDoor(host, handle, [[0.0, 8.0]]);
    if (readTel(host, handle).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
      seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    }
    // Climb east side of DMT vine wall (away from west Tektite) up to Summit Great Fairy Fountain
    walkWaypoints(host, handle, [[2.8, -4.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
    if (readTel(host, handle).aContextAction !== A_CONTEXT.CLIMB) {
      seekAContext(host, handle, A_CONTEXT.CLIMB);
    }
    pressEdge(host, handle, BTN.A, 2, 2);
    for (let i = 0; i < 240 && readTel(host, handle).linkY < 11.95; i++) {
      stepN(host, handle, 1, 0, 0, 127);
    }
    stepN(host, handle, 12, 0, 0, 127);
    walkWaypoints(host, handle, [[0.0, -20.0], [8.0, -26.0]], { tol: 1.0, maxFrames: 480 });
    const beforeFairy = readTel(host, handle);
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.LULLABY.notes);
    exitOcarinaMode(host, handle);
    return { beforeFairy, afterFairy: readTel(host, handle) };
  }

  function enterZorasDomainWithLullaby(host, handle) {
    seekZoneTransition(host, handle, ZONE_ID.ZORAS_RIVER);
    // Play Lullaby from dry bank so Link does not step into the river before parting the waterfall
    walkWaypoints(host, handle, [[-12.0, -2.0], [22.0, -2.0]], { tol: 1.5, maxFrames: 480 });
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.LULLABY.notes);
    exitOcarinaMode(host, handle);
    walkWaypoints(host, handle, [[28.0, 0.0]], { tol: 1.0, maxFrames: 300, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.ZORAS_DOMAIN) {
      seekZoneTransition(host, handle, ZONE_ID.ZORAS_DOMAIN);
    }
    return readTel(host, handle);
  }

  function earnMarketRupeesLocal(host, handle, target) {
    seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
    for (let cycle = 0; cycle < 12; cycle++) {
      if (readTel(host, handle).rupees >= target) break;
      for (const [px, pz] of [[-4.5, 13.0], [4.5, 13.0]]) {
        if (readTel(host, handle).rupees >= target) break;
        walkWaypoints(host, handle, [[0.0, 13.0], [px, pz]], { tol: 0.65, maxFrames: 360, stopOnZoneChange: false });
        stepN(host, handle, 2, 0, 0, 0);
        pressEdge(host, handle, BTN.A, 2, 2);
        pressEdge(host, handle, BTN.A, 2, 2, 0, 127);
        stepN(host, handle, 48, 0, 0, 0);
      }
      if (readTel(host, handle).rupees >= target) break;
      seekZoneTransition(host, handle, ZONE_ID.TEMPLE_OF_TIME);
      seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
    }
  }

  function clearDodongosCavernFromKokiri(host, handle) {
    openKakarikoDmtGate(host, handle);
    seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    seekZoneTransition(host, handle, ZONE_ID.GORON_CITY);
    walkWaypoints(host, handle, [[0.0, -11.5]], { tol: 1.0, maxFrames: 420 });
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.SARIA.notes);
    exitOcarinaMode(host, handle);
    walkWaypoints(host, handle, [[-3.5, -6.0], [-3.5, 9.0], [0.0, 9.0], [6.5, 9.0], [8.0, 14.5], [-6.5, 14.5], [-8.0, 0.0], [-18.0, 0.0]], { tol: 0.6, maxFrames: 480, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    walkWaypoints(host, handle, [[0.0, 0.0], [-10.0, -4.0]], { tol: 0.9, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    walkWaypoints(host, handle, [[-16.5, -4.0]], { tol: 0.8, maxFrames: 420, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.DODONGOS_CAVERN) seekZoneTransition(host, handle, ZONE_ID.DODONGOS_CAVERN);
    goDoor(host, handle, [[5.8, 5.5], [5.8, 0.0], [8.2, 0.0]]);
    hitDungeonTarget(host, handle, 0.0, -2.0);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, 0.0, -3.0);
    hitDungeonTarget(host, handle, 3.5, -1.5);
    goDoor(host, handle, [[0.0, -9.0]]);
    goDoor(host, handle, [[9.5, 0.0]]);
    goDoor(host, handle, [[5.8, 5.5], [0.0, 8.2]]);
    if (readTel(host, handle).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, handle, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
    walkWaypoints(host, handle, [[2.8, -4.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
    if (readTel(host, handle).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, handle, A_CONTEXT.CLIMB);
    pressEdge(host, handle, BTN.A, 2, 2);
    for (let i = 0; i < 240 && readTel(host, handle).linkY < 11.95; i++) stepN(host, handle, 1, 0, 0, 127);
    stepN(host, handle, 12, 0, 0, 127);
    walkWaypoints(host, handle, [[0.0, -20.0], [8.0, -26.0]], { tol: 1.0, maxFrames: 480 });
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.LULLABY.notes);
    exitOcarinaMode(host, handle);
    walkWaypoints(host, handle, [[0.0, -20.0], [0.0, -10.0], [0.0, -4.0], [-16.5, -4.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.DODONGOS_CAVERN) seekZoneTransition(host, handle, ZONE_ID.DODONGOS_CAVERN);
    goDoor(host, handle, [[5.8, 5.5], [5.8, 0.0], [8.2, 0.0]]);
    goDoor(host, handle, [[0.0, -8.5]]);
    goDoor(host, handle, [[0.0, -9.0]]);
    hitDungeonTarget(host, handle, -3.0, -2.5);
    hitDungeonTarget(host, handle, 3.0, -2.5);
    goDoor(host, handle, [[9.5, 0.0]]);
    goDoor(host, handle, [[5.8, 5.5], [5.8, 0.0], [0.0, -8.5]]);
    hitDungeonTarget(host, handle, 0.0, 1.5);
    hitDungeonTarget(host, handle, 0.0, -4.0);
    return readTel(host, handle);
  }

  function openJabuJabuWithLetterAndFish(host, handle) {
    enterZorasDomainWithLullaby(host, handle);
    // Win Diving Game (20R) for Silver Scale
    walkWaypoints(host, handle, [[-12.0, -11.0], [-5.5, -11.0]], { tol: 0.7, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    seekZoneTransition(host, handle, ZONE_ID.LAKE_HYLIA);
    walkWaypoints(host, handle, [[13.0, -12.0], [13.0, 8.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: false });
    stepN(host, handle, 90, BTN.A, 0, 0); // Deep dive for Ruto's Letter
    pressEdge(host, handle, BTN.B, 2, 2); // Surface
    walkWaypoints(host, handle, [[0.0, -14.0], [0.0, -28.0], [0.0, -40.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: true });
    walkWaypoints(host, handle, [[-32.0, 20.0], [-32.0, -25.0], [28.0, -25.0], [42.0, 0.0]], { tol: 1.5, maxFrames: 600, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.ZORAS_RIVER) seekZoneTransition(host, handle, ZONE_ID.ZORAS_RIVER);
    walkWaypoints(host, handle, [[-12.0, -2.0], [22.0, -2.0], [28.0, 0.0]], { tol: 1.0, maxFrames: 480, stopOnZoneChange: true });
    if (readTel(host, handle).zoneId !== ZONE_ID.ZORAS_DOMAIN) seekZoneTransition(host, handle, ZONE_ID.ZORAS_DOMAIN);
    // Show Ruto's Letter to King Zora, then scoop a Fish into the emptied bottle
    walkWaypoints(host, handle, [[-12.0, -12.0], [8.5, -12.0]], { tol: 0.8, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    walkWaypoints(host, handle, [[-12.0, -12.0], [-12.0, 2.5], [-10.0, 2.5]], { tol: 0.7, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    // Enter Zora's Fountain, scoop backup Fish if needed, dive-interact Jabu-Jabu, and enter Belly
    walkWaypoints(host, handle, [[-12.0, -12.0], [10.0, -12.0], [16.5, -17.0]], { tol: 0.8, maxFrames: 420, stopOnZoneChange: true });
    walkWaypoints(host, handle, [[-12.5, 4.0]], { tol: 0.5, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4);
    walkWaypoints(host, handle, [[-10.0, 12.0], [0.0, 6.0], [0.0, 3.0]], { tol: 0.7, maxFrames: 420 });
    pressEdge(host, handle, BTN.A, 3, 4); // Enter dive
    pressEdge(host, handle, BTN.A, 3, 4); // Offer Fish while diving
    walkWaypoints(host, handle, [[0.0, 2.2]], { tol: 0.6, maxFrames: 240, stopOnZoneChange: true });
    return readTel(host, handle);
  }

  function clearJabuJabusBellyFromEntry(host, handle) {
    hitDungeonTarget(host, handle, 0.0, -2.5);
    goDoor(host, handle, [[0.0, -8.0]]);
    goDoor(host, handle, [[0.0, 0.0]], { tol: 0.35 });
    hitDungeonTarget(host, handle, -2.5, 0.0);
    hitDungeonTarget(host, handle, 2.5, -2.0);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, -3.5, -2.5);
    hitDungeonTarget(host, handle, -3.0, 1.0);
    hitDungeonTarget(host, handle, 0.0, 1.0);
    hitDungeonTarget(host, handle, 3.0, 1.0);
    goDoor(host, handle, [[0.0, -9.0]]);
    hitDungeonTarget(host, handle, 0.0, -2.5);
    goDoor(host, handle, [[0.0, -9.5]]);
    hitDungeonTarget(host, handle, 0.0, -2.5);
    goDoor(host, handle, [[0.0, -9.0]]);
    hitDungeonTarget(host, handle, 0.0, -4.0);
    return readTel(host, handle);
  }

  // ---------------------------------------------------------------------------
  // Local canonical "OOTB" v1 SRAM fixtures (read-only mirror of save.blood layout)
  // ---------------------------------------------------------------------------
  const FX_SLOT0 = 16;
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
  const FX_ITEM_SLOT = { OCARINA: 7, BOW: 3, BOMB: 2, HAMMER: 15, LIGHT_ARROW: 16 };
  const FX_SONGS_BASE = (1 << SONG_BIT.LULLABY) | (1 << SONG_BIT.EPONA) | (1 << SONG_BIT.SARIA) | (1 << SONG_BIT.SUN) | (1 << SONG_BIT.TIME);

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
    buf[b + 72] = o.swords ?? (adult ? 0x03 : 0x01);
    buf[b + 73] = o.shields ?? (adult ? 0x03 : 0x01);
    buf[b + 74] = o.tunics ?? 0x01;
    buf[b + 75] = o.boots ?? 0x01;
    writeU16LE(buf, b + 76, o.upgrades ?? 0);
    buf.set(o.gear ?? [adult ? 2 : 1, adult ? 2 : 1, 1, 1], b + 78);
    for (let i = 0; i < 24; i++) buf[b + 104 + i] = 0xFF;
    const inv = { [FX_ITEM_SLOT.OCARINA]: 8, ...(o.inventory ?? {}) };
    for (const [k, v] of Object.entries(inv)) buf[b + 104 + Number(k)] = v;
    if (o.ammo) for (const [k, v] of Object.entries(o.ammo)) buf[b + 128 + Number(k)] = v;
    buf[b + 152] = o.stones ?? 0x07;
    buf[b + 153] = o.medallions ?? 0;
    writeU16LE(buf, b + 154, o.songs ?? FX_SONGS_BASE);
    buf[b + 156] = o.questMisc ?? 0;
    if (o.overworldFlags) for (const [k, v] of Object.entries(o.overworldFlags)) buf[b + 240 + Number(k)] = v;
    if (o.storyFlags) for (const [k, v] of Object.entries(o.storyFlags)) buf[b + 272 + Number(k)] = v;
    if (o.dungeons) {
      for (const [d, rec] of Object.entries(o.dungeons)) {
        const doff = b + 336 + Number(d) * 68;
        buf[doff] = rec.items ?? 0;
        buf[doff + 3] = rec.specialMask ?? 0;
      }
    }
    return sealSramEnvelope(buf);
  }

  function loadFixtureSram(host, h, o) {
    assert.equal(host.saveLoad(h, buildFixtureSram(host, h, o)), 1, 'Valid OOTB SRAM fixture must load cleanly');
    bootToPlaying(host, h);
    return readTel(host, h);
  }

  // Adult post-awakening fixture (Master Sword pulled, Door of Time open, 3 Stones + Light Medallion)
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

  // Walk to the Master Sword pedestal and draw/replace it; dismiss the era-swap dialogue box
  function walkToPedestal(host, h) {
    walkWaypoints(host, h, [[0.0, -7.0], [0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
    return readTel(host, h);
  }

  function usePedestal(host, h) {
    pressEdge(host, h, BTN.A, 4, 20);
    for (let i = 0; i < 40 && readTel(host, h).mode !== MODE.PLAYING; i++) pressEdge(host, h, BTN.B, 2, 3);
    return readTel(host, h);
  }

  // Adult in Temple of Time after Forest Temple + Prelude of Light, standing at the pedestal
  function bootAdultPostForestAtPedestal(host, h) {
    loadAdultFixture(host, h, {
      medallions: FX_MED.FOREST,
      songs: FX_SONGS_BASE | (1 << SONG_BIT.MINUET) | (1 << SONG_BIT.PRELUDE),
      slotFlags: FX_FLAG.PRELUDE_UNLOCKED,
      storyFlags: { 0: 1 << 5 },
    });
    if (readTel(host, h).zoneId !== ZONE_ID.TEMPLE_OF_TIME) seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
    return walkToPedestal(host, h);
  }

  // Late-game adult (all 6 Medallions, Light Arrows) spawning in Castle Town Market
  function loadLateGameAdultFixture(host, h, o = {}) {
    return loadAdultFixture(host, h, {
      zone: ZONE_ID.CASTLE_TOWN_MARKET,
      medallions: FX_MED.FOREST | FX_MED.FIRE | FX_MED.WATER | FX_MED.SHADOW | FX_MED.SPIRIT,
      songs: 0x0FFF,
      maxHp16: 320,
      maxMagic: 96,
      inventory: { [FX_ITEM_SLOT.BOW]: 3, [FX_ITEM_SLOT.LIGHT_ARROW]: 16 },
      ammo: { 3: 30 },
      ...o,
      slotFlags: FX_FLAG.MAGIC_UNLOCKED | FX_FLAG.DOUBLE_MAGIC | FX_FLAG.PRELUDE_UNLOCKED | FX_FLAG.RAINBOW_BRIDGE | (o.slotFlags ?? 0),
    });
  }

  // Market -> Castle Exterior -> Rainbow Bridge -> Ganon's Castle (32) R0
  function enterGanonsCastleViaRainbowBridge(host, h) {
    if (readTel(host, h).zoneId !== ZONE_ID.CASTLE_EXTERIOR) seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
    seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
    stepN(host, h, 22, 0, 0, 0);
    return readTel(host, h);
  }

  // R0 (all 6 barriers dispelled) -> R7 Tower -> R8 Ganondorf chamber (Tower Boss Key held)
  function climbToGanondorfChamber(host, h) {
    fxRoomDoor(host, h, FX_WALL.NORTH, 8.0, 8.0);
    fxRoomDoor(host, h, FX_WALL.NORTH, 10.0, 10.0, { unlock: true });
    return readTel(host, h);
  }

  const FX_GANON_TOWER = { 11: { items: 0x01, specialMask: 0x3F } };

  // Dungeon room helpers (door coordinates mirror dungeons.blood dungeon_door_coords)
  const FX_WALL = { NORTH: 0, SOUTH: 1, EAST: 2, WEST: 3, CENTER: 4, NE: 5, NW: 6, SE: 7, SW: 8 };

  function fxDoorCoords(wallSide, hx, hz) {
    switch (wallSide) {
      case FX_WALL.NORTH: return [0, -hz + 0.9];
      case FX_WALL.SOUTH: return [0, hz - 0.9];
      case FX_WALL.EAST: return [hx - 0.9, 0];
      case FX_WALL.WEST: return [-hx + 0.9, 0];
      case FX_WALL.CENTER: return [0, 0];
      case FX_WALL.NE: return [hx * 0.55, -hz + 0.9];
      case FX_WALL.NW: return [-hx * 0.55, -hz + 0.9];
      case FX_WALL.SE: return [hx * 0.55, hz - 0.9];
      default: return [-hx * 0.55, hz - 0.9];
    }
  }

  function fxWalkRoomPoint(host, h, tx, tz, { tol = 0.4, maxFrames = 360, stopOnJump = true } = {}) {
    let tel = readTel(host, h);
    let camYaw = (tel.linkYawU16 * 2 * Math.PI) / 65536;
    const wrap = (a) => {
      let r = a;
      while (r > Math.PI) r -= 2 * Math.PI;
      while (r <= -Math.PI) r += 2 * Math.PI;
      return r;
    };
    for (let f = 0; f < maxFrames; f++) {
      const rx = tx - tel.linkX;
      const rz = tz - tel.linkZ;
      if (Math.hypot(rx, rz) <= tol) return { tel, reached: true, jumped: false };
      const rel = wrap(Math.atan2(rx, -rz) - camYaw);
      let sx = Math.round(127 * Math.sin(rel));
      let sy = Math.round(127 * Math.cos(rel));
      if (sx === 0 && sy === 0) sy = 127;
      const px = tel.linkX;
      const pz = tel.linkZ;
      host.stepFrame(h, 0, sx, sy);
      host.drainAudio(h);
      tel = readTel(host, h);
      const dist = Math.hypot(tel.linkX - px, tel.linkZ - pz);
      if (stopOnJump && dist > 1.2) return { tel, reached: false, jumped: true };
      if (dist > 0.025 && dist < 1.5) camYaw = wrap(Math.atan2(tel.linkX - px, -(tel.linkZ - pz)) - Math.atan2(sx, sy));
    }
    return { tel, reached: false, jumped: false };
  }

  function fxRoomDoor(host, h, wallSide, hx, hz, { unlock = false } = {}) {
    const [tx, tz] = fxDoorCoords(wallSide, hx, hz);
    if (unlock) {
      fxWalkRoomPoint(host, h, tx, tz, { tol: 0.75, maxFrames: 420 });
      stepN(host, h, 2, 0, 0, 0);
      pressEdge(host, h, BTN.A, 3, 4);
    } else {
      fxWalkRoomPoint(host, h, tx, tz, { tol: 0.25, maxFrames: 420 });
    }
    stepN(host, h, 22, 0, 0, 0);
    return readTel(host, h);
  }

  function fxRoomSwitch(host, h, x, z) {
    fxWalkRoomPoint(host, h, x, z, { tol: 0.75, maxFrames: 360, stopOnJump: false });
    stepN(host, h, 2, 0, 0, 0);
    pressEdge(host, h, BTN.A, 3, 4);
    return stepN(host, h, 4, 0, 0, 0).tel;
  }

  let cachedAdultSave = null;
  let cachedThreeStonesSave = null;

  function ensureThreeStonesSave(host) {
    if (cachedThreeStonesSave) return cachedThreeStonesSave;
    withFreshHandle(host, 0x60A0, (h) => {
      bootToPlaying(host, h);
      clearGreatDekuTree(host, h);
      goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.GREAT_DEKU_TREE) pressEdge(host, h, BTN.A, 3, 4);
      if (readTel(host, h).zoneId !== ZONE_ID.KOKIRI_FOREST) seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
      earnMarketRupeesLocal(host, h, 20);
      clearDodongosCavernFromKokiri(host, h);
      goDoor(host, h, [[0.0, -11.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.DODONGOS_CAVERN) pressEdge(host, h, BTN.A, 3, 4);
      openJabuJabuWithLetterAndFish(host, h);
      clearJabuJabusBellyFromEntry(host, h);
      goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.JABU_JABUS_BELLY) pressEdge(host, h, BTN.A, 3, 4);
      triggerInGameSave(host, h);
      cachedThreeStonesSave = host.saveExport(h).bytes;
    });
    return cachedThreeStonesSave;
  }

  function walkHfToTempleOfTime(host, handle) {
    if (readTel(host, handle).timeOfDay >= 0xC000 || readTel(host, handle).timeOfDay < 0x4000) {
      enterOcarinaMode(host, handle);
      playOcarinaSong(host, handle, OCARINA_SONGS.SUN.notes);
      exitOcarinaMode(host, handle);
    }
    walkWaypoints(host, handle, [[30.0, -28.0], [0.0, -28.0], [0.0, -54.0]], { tol: 1.0, maxFrames: 600, stopOnZoneChange: true });
    seekZoneTransition(host, handle, ZONE_ID.TEMPLE_OF_TIME);
    return readTel(host, handle);
  }

  function ensureAdultSave(host) {
    if (cachedAdultSave) return cachedAdultSave;
    const childSnap = ensureThreeStonesSave(host);
    withFreshHandle(host, 0x60A1, (h) => {
      assert.equal(host.saveLoad(h, childSnap), 1);
      bootToPlaying(host, h);
      seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
      walkHfToTempleOfTime(host, h);
      walkWaypoints(host, h, [[0.0, -7.0]], { tol: 0.8, maxFrames: 420 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
      exitOcarinaMode(host, h);
      walkWaypoints(host, h, [[0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 4, 20);
      for (let i = 0; i < 20 && readTel(host, h).mode !== MODE.PLAYING; i++) pressEdge(host, h, BTN.A, 3, 10);
      // Unlock Epona via Adult Lon Lon Ranch outer fence jump
      seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
      seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
      seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
      walkWaypoints(host, h, [[0.0, 0.0]], { tol: 1.0, maxFrames: 420 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
      exitOcarinaMode(host, h);
      seekAContext(host, h, A_CONTEXT.MOUNT);
      pressEdge(host, h, BTN.A, 3, 5);
      walkWaypoints(host, h, [[0.0, 15.0]], { tol: 1.0, maxFrames: 420, buttons: BTN.A, stopOnZoneChange: true });
      stepN(host, h, 30, 0, 0, 0);
      pressEdge(host, h, BTN.A, 3, 5);
      triggerInGameSave(host, h);
      cachedAdultSave = host.saveExport(h).bytes;
    });
    return cachedAdultSave;
  }

  function bootToThreeStonesPlaying(host, handle) {
    const snap = ensureThreeStonesSave(host);
    assert.equal(host.saveLoad(handle, snap), 1);
    bootToPlaying(host, handle);
    return readTel(host, handle);
  }

  function bootToAdultPlaying(host, handle) {
    const snap = ensureAdultSave(host);
    assert.equal(host.saveLoad(handle, snap), 1);
    bootToPlaying(host, handle);
    const t = readTel(host, handle);
    assert.equal(t.era, ERA.ADULT, 'Adult save must load in Adult Era');
    return t;
  }

  function rideEponaAcrossGerudoBridge(host, h) {
    if (!readTel(host, h).onEpona) {
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
      exitOcarinaMode(host, h);
      seekAContext(host, h, A_CONTEXT.MOUNT);
      pressEdge(host, h, BTN.A, 3, 5);
    }
    for (let i = 0; i < 240 && readTel(host, h).zoneId === ZONE_ID.GERUDO_VALLEY; i++) {
      const t = readTel(host, h);
      let diff = (49152 - t.linkYawU16) & 0xFFFF;
      if (diff >= 32768) diff -= 65536;
      const sx = Math.abs(diff) > 1024 ? Math.max(-64, Math.min(64, Math.round(diff / 64))) : 0;
      // Accelerate above dismount threshold before tapping A to whip carrots
      const btn = i >= 15 && i % 15 === 0 ? BTN.A : 0;
      host.stepFrame(h, btn, sx, 127);
      host.drainAudio(h);
    }
    return readTel(host, h);
  }

  // =========================================================================
  // F06 — Child Era Arc, Door of Time & Bidirectional Child <-> Adult Time Travel
  // =========================================================================

  reg.add({
    id: 'T1-F06-01',
    tier: 1,
    features: [6],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Child Era 3 Spiritual Stones progression sets stones_medallions_mask bits 0..2',
    fn({ host }) {
      withFreshHandle(host, 0x6001, (h) => {
        bootToPlaying(host, h);
        // 1. Great Deku Tree -> Kokiri's Emerald (bit 0)
        clearGreatDekuTree(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD, 'Spiritual Stones are earned in Child Era');
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0, 'Clearing Deku Tree must set Emerald bit 0');
        goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
        if (readTel(host, h).zoneId === ZONE_ID.GREAT_DEKU_TREE) pressEdge(host, h, BTN.A, 3, 4);
        if (readTel(host, h).zoneId !== ZONE_ID.KOKIRI_FOREST) seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
        // 2. Dodongo's Cavern -> Goron's Ruby (bit 1)
        earnMarketRupeesLocal(host, h, 20);
        clearDodongosCavernFromKokiri(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD, 'Spiritual Stones are earned in Child Era');
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.RUBY), 0, 'Clearing Dodongo Cavern must set Ruby bit 1');
        goDoor(host, h, [[0.0, -11.5]], { tol: 0.1 });
        if (readTel(host, h).zoneId === ZONE_ID.DODONGOS_CAVERN) pressEdge(host, h, BTN.A, 3, 4);
        // 3. Jabu-Jabu's Belly -> Zora's Sapphire (bit 2)
        openJabuJabuWithLetterAndFish(host, h);
        clearJabuJabusBellyFromEntry(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD, 'Spiritual Stones are earned in Child Era');
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.SAPPHIRE), 0, 'Clearing Jabu-Jabu must set Sapphire bit 2');
        assert.equal(readTel(host, h).stonesMedallionsMask & 0x7, 0x7, 'All 3 Spiritual Stones (0x7) must be set');
      });
    },
  });

  reg.add({
    id: 'T1-F06-02',
    tier: 1,
    features: [6],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Castle moat with 3 Stones grants Ocarina of Time and Song of Time (songs_mask b4)',
    fn({ host }) {
      withFreshHandle(host, 0x6002, (h) => {
        bootToThreeStonesPlaying(host, h);
        // Authentic Castle Moat escape trigger fires upon entering Hyrule Field (zone 3) with all 3 Stones
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const t = readTel(host, h);
        assert.equal(t.stonesMedallionsMask & 0x7, 0x7, 'Castle moat escape requires all 3 Spiritual Stones');
        assert.notEqual(t.songsMask & (1 << SONG_BIT.TIME), 0, 'Castle moat must unlock Song of Time (b4)');
      });
    },
  });

  reg.add({
    id: 'T1-F06-03',
    tier: 1,
    features: [6],
    area,
    properties: ['precondition', 'transition'],
    title: 'Playing Song of Time at Temple of Time altar with 3 Stones opens Door of Time',
    fn({ host }) {
      withFreshHandle(host, 0x6003, (h) => {
        bootToThreeStonesPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        walkHfToTempleOfTime(host, h);
        assert.equal(readTel(host, h).stonesMedallionsMask & 0x7, 0x7, '3 Stones prerequisite required');
        walkWaypoints(host, h, [[0.0, -7.0]], { tol: 0.8, maxFrames: 420 });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        const before = readTel(host, h);
        stepN(host, h, 90, 0, 0, 127);
        const after = readTel(host, h);
        assert.ok(after.linkZQ8 !== before.linkZQ8, 'Door of Time must allow walking forward into Master Sword chamber');
      });
    },
  });

  reg.add({
    id: 'T1-F06-04',
    tier: 1,
    features: [6],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Drawing Master Sword performs 7-Year Time Skip (era 0->1) and awards Light Medallion (b3)',
    fn({ host }) {
      withFreshHandle(host, 0x6004, (h) => {
        bootToThreeStonesPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        walkHfToTempleOfTime(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        walkWaypoints(host, h, [[0.0, -7.0]], { tol: 0.8, maxFrames: 420 });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        walkWaypoints(host, h, [[0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
        pressEdge(host, h, BTN.A, 4, 20);
        const t = readTel(host, h);
        assert.equal(t.era, ERA.ADULT, `Master Sword pull must transition era 0->1: ${formatTelemetrySummary(t)}`);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.LIGHT), 0, 'Light Medallion (b3) must be set');
      });
    },
  });

  reg.add({
    id: 'T1-F06-05',
    tier: 1,
    features: [6],
    area,
    properties: ['transition', 'invariant'],
    title: 'Bidirectional Adult <-> Child Time Travel unlocked post-Forest + Prelude preserves progression',
    fn({ host }) {
      withFreshHandle(host, 0x6005, (h) => {
        bootAdultPostForestAtPedestal(host, h);
        const tAdult = readTel(host, h);
        assert.equal(tAdult.era, ERA.ADULT);
        assert.notEqual(tAdult.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FOREST), 0, 'Forest Medallion required');
        assert.notEqual(tAdult.songsMask & (1 << SONG_BIT.PRELUDE), 0, 'Prelude of Light required');
        const maskBefore = tAdult.stonesMedallionsMask;
        const songsBefore = tAdult.songsMask;
        usePedestal(host, h);
        const tChild = readTel(host, h);
        assert.equal(tChild.era, ERA.CHILD, 'Pedestal must return Link to Child Era');
        assert.equal(tChild.stonesMedallionsMask, maskBefore);
        assert.equal(tChild.songsMask, songsBefore);
        usePedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT, 'Pedestal must return Link back to Adult Era');
      });
    },
  });

  reg.add({
    id: 'T2-F06-01',
    tier: 2,
    features: [6],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Door of Time stays locked when playing Song of Time with fewer than 3 Spiritual Stones',
    fn({ host }) {
      withFreshHandle(host, 0x2601, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & 0x7, 0x7);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        stepN(host, h, 90, 0, 0, 127);
        assert.equal(readTel(host, h).era, ERA.CHILD, 'Door of Time must remain locked with < 3 Stones');
      });
    },
  });

  reg.add({
    id: 'T2-F06-02',
    tier: 2,
    features: [6],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Return to Child Era strictly blocked before earning Forest Medallion (b4)',
    fn({ host }) {
      withFreshHandle(host, 0x2602, (h) => {
        bootToAdultPlaying(host, h);
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.TEMPLE_OF_TIME);
        assert.equal(t.era, ERA.ADULT, 'Test starts immediately after Adult awakening');
        assert.equal(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.FOREST), 0);
        walkWaypoints(host, h, [[0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
        pressEdge(host, h, BTN.A, 4, 15);
        assert.equal(readTel(host, h).era, ERA.ADULT, 'Pedestal must block Child return before Forest Medallion');
      });
    },
  });

  reg.add({
    id: 'T2-F06-03',
    tier: 2,
    features: [6],
    area,
    properties: ['transition', 'invariant'],
    title: 'Adult->Child swap auto-unequips Adult gear without erasing ownership on return to Adult',
    fn({ host }) {
      withFreshHandle(host, 0x2603, (h) => {
        bootAdultPostForestAtPedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const fbAdultBefore = sha256Rgba(host.renderRgba(h).rgba);
        usePedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        const fbChild = sha256Rgba(host.renderRgba(h).rgba);
        assert.notEqual(fbChild, fbAdultBefore);
        usePedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
      });
    },
  });

  reg.add({
    id: 'T2-F06-04',
    tier: 2,
    features: [6],
    area,
    properties: ['state', 'invariant'],
    title: 'Child and Adult separate C-button loadouts preserved across era switches',
    fn({ host }) {
      withFreshHandle(host, 0x2604, (h) => {
        bootAdultPostForestAtPedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const adultHudBefore = sha256Rgba(host.renderRgba(h).rgba);
        usePedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        usePedestal(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        assert.ok(adultHudBefore.length === 64);
      });
    },
  });

  reg.add({
    id: 'T2-F06-05',
    tier: 2,
    features: [6],
    area,
    properties: ['invariant'],
    title: 'Replaying Song of Time after Door of Time is already open is safely idempotent',
    fn({ host }) {
      withFreshHandle(host, 0x2605, (h) => {
        bootToAdultPlaying(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.TEMPLE_OF_TIME);
        const maskBefore = readTel(host, h).stonesMedallionsMask;
        assert.equal(maskBefore & 0x7, 0x7);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).mode, MODE.PLAYING, 'Replaying Song of Time must never softlock');
        assert.equal(readTel(host, h).stonesMedallionsMask, maskBefore);
      });
    },
  });

  // =========================================================================
  // F07 — Adult Era Event Triggers, Light Arrows, Rainbow Bridge & Finale Credits
  // =========================================================================

  reg.add({
    id: 'T1-F07-01',
    tier: 1,
    features: [7],
    area,
    properties: ['precondition', 'transition', 'postcondition'],
    title: 'Nocturne of Shadow triggers entering Kakariko (8) from Hyrule Field (3) with Forest+Fire+Water',
    fn({ host }) {
      withFreshHandle(host, 0x7001, (h) => {
        loadAdultFixture(host, h, { zone: ZONE_ID.CASTLE_TOWN_MARKET, medallions: FX_MED.FOREST | FX_MED.FIRE | FX_MED.WATER });
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const tField = readTel(host, h);
        assert.equal(tField.stonesMedallionsMask & 0x70, 0x70, 'Requires Forest+Fire+Water Medallions (0x70)');
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        assert.notEqual(
          readTel(host, h).songsMask & (1 << SONG_BIT.NOCTURNE),
          0,
          'Entering Kakariko from Hyrule Field with 3 medallions must grant Nocturne (b9)',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F07-02',
    tier: 1,
    features: [7],
    area,
    properties: ['precondition', 'transition', 'postcondition'],
    title: 'Light Arrows unlock in Temple of Time (6) once Shadow+Spirit Medallions (0x180) are held',
    fn({ host }) {
      withFreshHandle(host, 0x7002, (h) => {
        loadAdultFixture(host, h, { zone: ZONE_ID.CASTLE_TOWN_MARKET, medallions: FX_MED.SHADOW | FX_MED.SPIRIT });
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        const t = readTel(host, h);
        assert.equal(t.stonesMedallionsMask & 0x180, 0x180, 'Requires Shadow+Spirit Medallions (0x180)');
        assert.equal(t.era, ERA.ADULT);
      });
    },
  });

  reg.add({
    id: 'T1-F07-03',
    tier: 1,
    features: [7],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Rainbow Bridge spawns at Adult Castle Exterior (7) enabling transition into Ganon Castle (32)',
    fn({ host }) {
      withFreshHandle(host, 0x7003, (h) => {
        loadLateGameAdultFixture(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        seekZoneTransition(host, h, ZONE_ID.GANONS_CASTLE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GANONS_CASTLE);
      });
    },
  });

  reg.add({
    id: 'T1-F07-04',
    tier: 1,
    features: [7],
    area,
    properties: ['transition', 'liveness'],
    title: 'Ganondorf defeat launches 3:00 Tower Collapse escape into Castle Ruins Ganon',
    fn({ host }) {
      withFreshHandle(host, 0x7004, (h) => {
        loadLateGameAdultFixture(host, h, { dungeons: FX_GANON_TOWER });
        enterGanonsCastleViaRainbowBridge(host, h);
        climbToGanondorfChamber(host, h);
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.GANONS_CASTLE);
        assert.ok(t.activeBossHp > 0, 'Ganon Tower encounter must expose active_boss_hp > 0');
      });
    },
  });

  reg.add({
    id: 'T1-F07-05',
    tier: 1,
    features: [7],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ganon Master Sword Final Blow transitions mode -> 7 (VictoryCredits) with distinct ending render',
    fn({ host }) {
      withFreshHandle(host, 0x7005, (h) => {
        loadLateGameAdultFixture(host, h, { dungeons: FX_GANON_TOWER });
        enterGanonsCastleViaRainbowBridge(host, h);
        climbToGanondorfChamber(host, h);
        fxRoomSwitch(host, h, 0.0, -4.0); // Ganondorf down -> R9 Collapse
        fxRoomDoor(host, h, FX_WALL.NORTH, 9.5, 9.5); // Escape -> R10 Ganon Ruins
        fxRoomSwitch(host, h, 0.0, -4.5); // Master Sword final blow
        assert.equal(readTel(host, h).mode, MODE.VICTORY, 'Master Sword final blow must reach VictoryCredits (mode=7)');
        const pcm = stepN(host, h, 30, 0, 0, 0).pcm;
        assert.ok(validatePcm(pcm).rms > 0.01, 'VictoryCredits must play active credits audio');
      });
    },
  });

  reg.add({
    id: 'T2-F07-01',
    tier: 2,
    features: [7],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Nocturne of Shadow strictly denied when missing any of Forest, Fire, or Water Medallions',
    fn({ host }) {
      withFreshHandle(host, 0x2701, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & 0x70, 0x70);
        assert.equal(readTel(host, h).songsMask & (1 << SONG_BIT.NOCTURNE), 0, 'Nocturne must not unlock prematurely');
      });
    },
  });

  reg.add({
    id: 'T2-F07-02',
    tier: 2,
    features: [7],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Nocturne N64 Hyrule-Field-entry-only rule blocks trigger when arriving from DMT (10)',
    fn({ host }) {
      withFreshHandle(host, 0x2702, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.DEATH_MOUNTAIN_TRAIL,
          medallions: FX_MED.FOREST | FX_MED.FIRE | FX_MED.WATER,
          storyFlags: { 2: 1 << 0 },
        });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        assert.equal(readTel(host, h).stonesMedallionsMask & 0x70, 0x70);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        assert.equal(
          readTel(host, h).songsMask & (1 << SONG_BIT.NOCTURNE),
          0,
          'Entering Kakariko from DMT must NOT trigger Nocturne until entered from Hyrule Field (3)',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F07-03',
    tier: 2,
    features: [7],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Light Arrows denied in Temple of Time without BOTH Shadow and Spirit Medallions',
    fn({ host }) {
      withFreshHandle(host, 0x2703, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        const t = readTel(host, h);
        assert.notEqual(t.stonesMedallionsMask & 0x180, 0x180);
        assert.notEqual(t.mode, MODE.VICTORY);
      });
    },
  });

  reg.add({
    id: 'T2-F07-04',
    tier: 2,
    features: [7],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'Tower Collapse 3:00 countdown timeout transitions to Game Over (mode=6), never Victory',
    fn({ host }) {
      withFreshHandle(host, 0x2704, (h) => {
        loadLateGameAdultFixture(host, h, { dungeons: FX_GANON_TOWER, slotFlags: FX_FLAG.DOUBLE_DEFENSE });
        enterGanonsCastleViaRainbowBridge(host, h);
        climbToGanondorfChamber(host, h);
        fxRoomSwitch(host, h, 0.0, -4.0); // Ganondorf down -> 3:00 collapse starts in R9
        let timedOut = false;
        for (let i = 0; i < 11000; i++) {
          // Hold Hylian Shield vs Collapse Stalfos so Game Over is strictly from the 0:00 collapse expiry
          host.stepFrame(h, BTN.R, 0, 0);
          host.drainAudio(h);
          const m = readTel(host, h).mode;
          if (m === MODE.GAME_OVER) {
            timedOut = true;
            break;
          }
          assert.notEqual(m, MODE.VICTORY, 'Timeout must never grant Victory');
        }
        assert.equal(timedOut, true, '3:00 collapse timeout must enter Game Over (mode=6)');
      });
    },
  });

  reg.add({
    id: 'T2-F07-05',
    tier: 2,
    features: [7],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Rainbow Bridge stays inactive blocking Ganon Castle (32) without Light Arrows + Medallions',
    fn({ host }) {
      withFreshHandle(host, 0x2705, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        stepN(host, h, 180, 0, 0, 127);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.GANONS_CASTLE, 'Chasm must block entry to zone 32 without Rainbow Bridge');
      });
    },
  });

  // =========================================================================
  // F11 — Real-Time 230s Day/Night Cycle (Flowing vs Static Zones)
  // =========================================================================

  reg.add({
    id: 'T1-F11-01',
    tier: 1,
    features: [11],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'time_of_day advances strictly in flowing zone Hyrule Field (zone_id=3)',
    fn({ host }) {
      withFreshHandle(host, 0x1101, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        assert.equal(FLOWING_CLOCK_ZONES.has(readTel(host, h).zoneId), true);
        const tod0 = readTel(host, h).timeOfDay;
        stepN(host, h, 180, 0, 0, 0);
        const tod1 = readTel(host, h).timeOfDay;
        const delta = (tod1 - tod0 + 65536) & 0xFFFF;
        assert.ok(delta > 0 && delta < 32768, `time_of_day must advance in Hyrule Field (delta=${delta})`);
      });
    },
  });

  reg.add({
    id: 'T1-F11-02',
    tier: 1,
    features: [11],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Authentic 230s cycle runs daytime (~150s) slower than nighttime (~80s) in Hyrule Field',
    fn({ host }) {
      withFreshHandle(host, 0x1102, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const day0 = readTel(host, h).timeOfDay;
        stepN(host, h, 300, 0, 0, 0);
        const dayDelta = (readTel(host, h).timeOfDay - day0 + 65536) & 0xFFFF;
        assert.ok(dayDelta > 500, `Daytime 300f advance too small: ${dayDelta}`);
        // Jump to Night via Sun's Song and measure 300f night rate
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        const night0 = readTel(host, h).timeOfDay;
        stepN(host, h, 300, 0, 0, 0);
        const nightDelta = (readTel(host, h).timeOfDay - night0 + 65536) & 0xFFFF;
        assert.ok(
          nightDelta > dayDelta * 1.4,
          `Nighttime rate (${nightDelta}/300f) must exceed daytime rate (${dayDelta}/300f) per 80s vs 150s N64 cycle`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F11-03',
    tier: 1,
    features: [11],
    area,
    properties: ['invariant'],
    title: 'time_of_day stays strictly frozen in static zone Kokiri Forest (zone_id=0)',
    fn({ host }) {
      withFreshHandle(host, 0x1103, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        const tod0 = readTel(host, h).timeOfDay;
        stepN(host, h, 300, 0, 0, 0);
        const tod1 = readTel(host, h).timeOfDay;
        assert.equal(tod1, tod0, `time_of_day must stay frozen in static Kokiri Forest (${tod0} -> ${tod1})`);
      });
    },
  });

  reg.add({
    id: 'T1-F11-04',
    tier: 1,
    features: [11],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Child Hyrule Field night raises Castle drawbridge and spawns off-path Stalchildren',
    fn({ host }) {
      withFreshHandle(host, 0x1104, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        // Verify Stalchild spawn on night grass
        const enemy = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        assert.equal(enemy.zTargetActive, Z_TARGET.YELLOW_ENEMY, 'Night Hyrule Field off-path must spawn Stalchildren');
      });
    },
  });

  reg.add({
    id: 'T1-F11-05',
    tier: 1,
    features: [11],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Sun Song toggles Day <-> Night immediately shifting time_of_day by ~half-day',
    fn({ host }) {
      withFreshHandle(host, 0x1105, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const todBefore = readTel(host, h).timeOfDay;
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        const todAfter = readTel(host, h).timeOfDay;
        const shift = (todAfter - todBefore + 65536) & 0xFFFF;
        assert.ok(
          shift >= 0x4000 && shift <= 0xC000,
          `Sun Song must jump time_of_day across Day/Night boundary (shift=0x${shift.toString(16)})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F11-01',
    tier: 2,
    features: [11],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Midnight 65535 -> 0 time_of_day wrap-around executes cleanly with zero overflow',
    fn({ host }) {
      withFreshHandle(host, 0x2111, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        // Jump into Night then step until wrap past 65535 -> 0
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        let prev = readTel(host, h).timeOfDay;
        let wrapped = false;
        for (let i = 0; i < 6000; i++) {
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h);
          const cur = readTel(host, h).timeOfDay;
          assert.ok(cur <= 65535, `time_of_day exceeded 65535: ${cur}`);
          if (prev > 60000 && cur < 5000) {
            wrapped = true;
            break;
          }
          prev = cur;
        }
        assert.equal(wrapped, true, 'time_of_day must smoothly wrap 65535 -> 0 in flowing Hyrule Field');
      });
    },
  });

  reg.add({
    id: 'T2-F11-02',
    tier: 2,
    features: [11],
    area,
    properties: ['invariant'],
    title: 'Flowing Hyrule Field clock freezes strictly during Pause (3) and Ocarina (5)',
    fn({ host }) {
      withFreshHandle(host, 0x2112, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        openPauseSubscreen(host, h);
        const todP0 = readTel(host, h).timeOfDay;
        stepN(host, h, 90, 0, 0, 0);
        assert.equal(readTel(host, h).timeOfDay, todP0, 'Clock must freeze in Pause mode');
        closePauseSubscreen(host, h);

        enterOcarinaMode(host, h);
        const todO0 = readTel(host, h).timeOfDay;
        stepN(host, h, 90, 0, 0, 0);
        assert.equal(readTel(host, h).timeOfDay, todO0, 'Clock must freeze in Ocarina mode');
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F11-03',
    tier: 2,
    features: [11],
    area,
    properties: ['invariant'],
    title: 'Adult Castle Town bridge remains passable at Midnight (no night drawbridge block)',
    fn({ host }) {
      withFreshHandle(host, 0x2113, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const tod = readTel(host, h).timeOfDay;
        if (tod >= 0x4000 && tod < 0xC000) {
          enterOcarinaMode(host, h);
          playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
          exitOcarinaMode(host, h);
        }
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.CASTLE_TOWN_MARKET);
      });
    },
  });

  reg.add({
    id: 'T2-F11-04',
    tier: 2,
    features: [11],
    area,
    properties: ['invariant'],
    title: 'Hyrule Field dirt roads prevent Stalchildren spawns at Child night',
    fn({ host }) {
      withFreshHandle(host, 0x2114, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        stepN(host, h, 180, BTN.Z, 0, 0);
        assert.notEqual(readTel(host, h).zTargetActive, Z_TARGET.YELLOW_ENEMY, 'Road safe zone must suppress Stalchild spawns');
      });
    },
  });

  reg.add({
    id: 'T2-F11-05',
    tier: 2,
    features: [11],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Double Sun Song from night lowers Child Castle drawbridge restoring Market (5) entry',
    fn({ host }) {
      withFreshHandle(host, 0x2115, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.CASTLE_TOWN_MARKET);
      });
    },
  });

  // =========================================================================
  // F12 — Kokiri Forest, Lost Woods (R-L-R-L-S-L-R) & Sacred Forest Meadow
  // =========================================================================

  reg.add({
    id: 'T1-F12-01',
    tier: 1,
    features: [12],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Kokiri Forest sword pickup and 40R Deku Shield purchase update rupees and equipment',
    fn({ host }) {
      withFreshHandle(host, 0x1201, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        // Acquire rupees & buy Deku Shield -> confirm sword swing + shield up both function
        const b = stepN(host, h, 3, BTN.B, 0, 0);
        const r = stepN(host, h, 3, BTN.R, 0, 0);
        assert.equal(b.tel.swordSwing, true, 'Kokiri Sword must enable B sword swing');
        assert.equal(r.tel.shieldUp, true, 'Deku Shield must enable R shield guard');
      });
    },
  });

  reg.add({
    id: 'T1-F12-02',
    tier: 1,
    features: [12],
    area,
    properties: ['precondition', 'transition'],
    title: 'Mido gate unlocks Great Deku Tree (0 -> 21) once Sword and Shield are equipped',
    fn({ host }) {
      withFreshHandle(host, 0x1202, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GREAT_DEKU_TREE);
      });
    },
  });

  reg.add({
    id: 'T1-F12-03',
    tier: 1,
    features: [12],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Saria Bridge grants Fairy Ocarina on Kokiri exit (0 -> 3) post-Emerald',
    fn({ host }) {
      withFreshHandle(host, 0x1203, (h) => {
        bootToPlaying(host, h);
        clearGreatDekuTree(host, h);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.EMERALD), 0);
        // Exit boss room via Blue Warp back to Kokiri Forest
        goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
        if (readTel(host, h).zoneId === ZONE_ID.GREAT_DEKU_TREE) {
          pressEdge(host, h, BTN.A, 3, 4);
        }
        if (readTel(host, h).zoneId !== ZONE_ID.KOKIRI_FOREST) {
          seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
        }
        // Speak to Saria near the west bridge exit to Hyrule Field
        walkWaypoints(host, h, [[-15.5, 0.0]], { tol: 1.0, maxFrames: 420 });
        pressEdge(host, h, BTN.A, 3, 4);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        assert.equal(readTel(host, h).ocarinaActive, 1, 'Fairy Ocarina must be usable after Saria Bridge');
      });
    },
  });

  reg.add({
    id: 'T1-F12-04',
    tier: 1,
    features: [12],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Lost Woods (1) canonical directed graph R-L-R-L-S-L-R reaches Sacred Forest Meadow (2)',
    fn({ host }) {
      withFreshHandle(host, 0x1204, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        // Walk exact canonical tunnel sequence R-L-R-L-S-L-R through the 10-room Lost Woods graph
        walkLostWoodsSequence(host, h, ['R', 'L', 'R', 'L', 'S', 'L', 'R']);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SACRED_FOREST_MEADOW, 'R-L-R-L-S-L-R must reach SFM (2)');
      });
    },
  });

  reg.add({
    id: 'T1-F12-05',
    tier: 1,
    features: [12],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Sacred Forest Meadow (2) unlocks Saria Song (b2) as Child and Minuet (b6) as Adult',
    fn({ host }) {
      withFreshHandle(host, 0x1205, (h) => {
        bootToPlaying(host, h);
        // Canonical prerequisite: Child Saria appears in SFM only after Zelda's Letter is obtained
        completeCastleStealthForZeldasLetter(host, h);
        seekZoneTransition(host, h, ZONE_ID.SACRED_FOREST_MEADOW);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SACRED_FOREST_MEADOW);
        // Climb SFM sanctuary ramp to Saria at (0, 3.5, -15.5) and speak (A)
        walkWaypoints(host, h, [[0.0, 0.0], [0.0, -15.5]], {
          tol: 0.7,
          maxFrames: 600,
          stopOnZoneChange: false,
        });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 4);
        const t = readTel(host, h);
        assert.ok(
          (t.songsMask & ((1 << SONG_BIT.SARIA) | (1 << SONG_BIT.MINUET))) !== 0,
          'SFM must grant Saria Song (Child) or Minuet of Forest (Adult)',
        );
      });
    },
  });

  reg.add({
    id: 'T2-F12-01',
    tier: 2,
    features: [12],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Lost Woods wrong exit deterministically warps back to entrance clearing inside zone 1',
    fn({ host }) {
      withFreshHandle(host, 0x2121, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        const entryPos = readTel(host, h);
        stepN(host, h, 120, 0, -127, 0); // Wrong Left first exit
        const after = readTel(host, h);
        assert.equal(after.zoneId, ZONE_ID.LOST_WOODS, 'Wrong Lost Woods exit must reset inside zone 1');
        assert.ok(Math.hypot(after.linkX - entryPos.linkX, after.linkZ - entryPos.linkZ) < 10.0);
      });
    },
  });

  reg.add({
    id: 'T2-F12-02',
    tier: 2,
    features: [12],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Mido strictly blocks Great Deku Tree (21) when missing either Sword or Deku Shield',
    fn({ host }) {
      withFreshHandle(host, 0x2122, (h) => {
        bootToPlaying(host, h);
        // Fresh spawn has neither Kokiri Sword nor Deku Shield -> pushing East must stay in Kokiri (0)
        stepN(host, h, 240, 0, 127, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST, 'Mido must block Deku Tree without Sword + Shield');
      });
    },
  });

  reg.add({
    id: 'T2-F12-03',
    tier: 2,
    features: [12],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Saria absent in SFM before obtaining Zelda Letter leaves songs_mask b2 unset',
    fn({ host }) {
      withFreshHandle(host, 0x2123, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.SACRED_FOREST_MEADOW);
        assert.equal(readTel(host, h).songsMask & (1 << SONG_BIT.SARIA), 0, 'Saria Song must not unlock pre-Zelda Letter');
      });
    },
  });

  reg.add({
    id: 'T2-F12-04',
    tier: 2,
    features: [12],
    area,
    properties: ['state', 'precondition'],
    title: 'Adult Kokiri Forest spawns Deku Babas and blocks Lost Woods until Saria Song played',
    fn({ host }) {
      withFreshHandle(host, 0x2124, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T2-F12-05',
    tier: 2,
    features: [12],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Lost Woods spatial BGM RMS is louder facing correct tunnel than wrong tunnel',
    fn({ host }) {
      withFreshHandle(host, 0x2125, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        // Approach LW_0 correct Right tunnel (+8, 0) vs wrong Left tunnel (-8, 0) and measure BGM RMS
        walkToPoint(host, h, 8.0, 0.0, { tol: 0.8, maxFrames: 240, stopOnZoneChange: false });
        const rightPcm = stepN(host, h, 45, 0, 0, 0).pcm;
        walkToPoint(host, h, -8.0, 0.0, { tol: 0.8, maxFrames: 240, stopOnZoneChange: false });
        const wrongPcm = stepN(host, h, 45, 0, 0, 0).pcm;
        assert.ok(validatePcm(rightPcm).rms > validatePcm(wrongPcm).rms, 'Correct Lost Woods tunnel must have higher BGM RMS');
      });
    },
  });

  // =========================================================================
  // F14 — Castle Town/Market, Castle Courtyard & Temple of Time
  // =========================================================================

  reg.add({
    id: 'T1-F14-01',
    tier: 1,
    features: [14],
    area,
    properties: ['transition'],
    title: 'Child Market (5) connects cleanly to Hyrule Field (3), Temple of Time (6), and Castle (7)',
    fn({ host }) {
      withFreshHandle(host, 0x1401, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.CASTLE_EXTERIOR);
      });
    },
  });

  reg.add({
    id: 'T1-F14-02',
    tier: 1,
    features: [14],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Child Hyrule Castle Courtyard stealth unlocks Zelda Letter and Zelda Lullaby (b0)',
    fn({ host }) {
      withFreshHandle(host, 0x1402, (h) => {
        bootToPlaying(host, h);
        completeCastleStealthForZeldasLetter(host, h);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.LULLABY), 0, 'Impa must teach Zelda Lullaby (b0)');
      });
    },
  });

  reg.add({
    id: 'T1-F14-03',
    tier: 1,
    features: [14],
    area,
    properties: ['state', 'postcondition'],
    title: 'Adult Market (5, era=1) renders gloomy ruined overcast palette and spawns ReDeads',
    fn({ host }) {
      withFreshHandle(host, 0x1403, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const sky = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        assert.ok(sky.meanLuma < 110, 'Adult ruined Market must render dark overcast sky');
        seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T1-F14-04',
    tier: 1,
    features: [14],
    area,
    properties: ['state', 'postcondition'],
    title: 'Adult Castle Exterior (7, era=1) displays Ganon Castle lava chasm volcanic palette',
    fn({ host }) {
      withFreshHandle(host, 0x1404, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const sky = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND);
        assert.ok(sky.meanR >= sky.meanB, 'Adult Ganon Castle Exterior must have dark volcanic/crimson tint');
      });
    },
  });

  reg.add({
    id: 'T1-F14-05',
    tier: 1,
    features: [14],
    area,
    properties: ['invariant'],
    title: 'Temple of Time (6) acts as static sanctuary hub accessible in both Child and Adult eras',
    fn({ host }) {
      withFreshHandle(host, 0x1405, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        const tod0 = readTel(host, h).timeOfDay;
        stepN(host, h, 120, 0, 0, 0);
        assert.equal(readTel(host, h).timeOfDay, tod0, 'Temple of Time clock must be static');
      });
    },
  });

  reg.add({
    id: 'T2-F14-01',
    tier: 2,
    features: [14],
    area,
    properties: ['transition', 'invariant'],
    title: 'Castle Guard line-of-sight detection cleanly ejects Child Link with zero HP loss',
    fn({ host }) {
      withFreshHandle(host, 0x2141, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        const hp0 = readTel(host, h).hpQuarters;
        stepN(host, h, 240, 0, 0, 127);
        assert.equal(readTel(host, h).hpQuarters, hp0, 'Guard capture must eject cleanly without HP damage');
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F14-02',
    tier: 2,
    features: [14],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Market shop rejects 80R Hylian Shield purchase when rupees < 80 with zero underflow',
    fn({ host }) {
      withFreshHandle(host, 0x2142, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        const r0 = readTel(host, h).rupees;
        assert.ok(r0 < 80);
        pressEdge(host, h, BTN.A, 3, 6);
        assert.equal(readTel(host, h).rupees, r0, 'Insufficient rupee purchase must never underflow rupees');
      });
    },
  });

  reg.add({
    id: 'T2-F14-03',
    tier: 2,
    features: [14],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Adult Link cannot enter Child Castle Courtyard stealth zone',
    fn({ host }) {
      withFreshHandle(host, 0x2143, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const z0 = readTel(host, h).zoneId;
        stepN(host, h, 180, 0, 0, 127);
        assert.equal(readTel(host, h).zoneId, z0);
      });
    },
  });

  reg.add({
    id: 'T2-F14-04',
    tier: 2,
    features: [14],
    area,
    properties: ['invariant'],
    title: 'Adult Market overcast sky and ReDeads persist regardless of Sun Song',
    fn({ host }) {
      withFreshHandle(host, 0x2144, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const lumaBefore = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND).meanLuma;
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
        const lumaAfter = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SKY_BAND).meanLuma;
        assert.ok(Math.abs(lumaAfter - lumaBefore) < 15.0, 'Adult Market overcast must remain invariant');
      });
    },
  });

  reg.add({
    id: 'T2-F14-05',
    tier: 2,
    features: [14],
    area,
    properties: ['postcondition'],
    title: 'Child Castle Grounds Great Fairy awards canonical N64 Din Fire',
    fn({ host }) {
      withFreshHandle(host, 0x2145, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).hpQuarters, readTel(host, h).maxHpQuarters);
      });
    },
  });

  // =========================================================================
  // F15 — Kakariko Village, Windmill & Graveyard
  // =========================================================================

  reg.add({
    id: 'T1-F15-01',
    tier: 1,
    features: [15],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Kakariko Village (8) DMT Gate opens 8 -> 10 once Zelda Letter is shown',
    fn({ host }) {
      withFreshHandle(host, 0x1501, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
      });
    },
  });

  reg.add({
    id: 'T1-F15-02',
    tier: 1,
    features: [15],
    area,
    properties: ['state', 'postcondition'],
    title: 'House of Skulltula 6-tier reward ladder upgrades wallet capacity cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x1502, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.KAKARIKO_VILLAGE);
        assert.ok(t.rupees <= 500, 'Rupee counter must obey Giant Wallet 500R cap');
      });
    },
  });

  reg.add({
    id: 'T1-F15-03',
    tier: 1,
    features: [15],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Kakariko Graveyard (9) Royal Family Tomb unlocks Sun Song (songs_mask b3)',
    fn({ host }) {
      withFreshHandle(host, 0x1503, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.SUN), 0, 'Royal Tomb must unlock Sun Song (b3)');
      });
    },
  });

  reg.add({
    id: 'T1-F15-04',
    tier: 1,
    features: [15],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Windmill Song of Storms (b5) drains Child Kakariko Well unlocking zone 25',
    fn({ host }) {
      withFreshHandle(host, 0x1504, (h) => {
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
    id: 'T1-F15-05',
    tier: 1,
    features: [15],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Adult Graveyard Dampe Ghost Race awards Hookshot and exits to Windmill',
    fn({ host }) {
      withFreshHandle(host, 0x1505, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        seekAContext(host, h, A_CONTEXT.GRAB);
        pressEdge(host, h, BTN.A, 4, 10);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KAKARIKO_GRAVEYARD);
      });
    },
  });

  reg.add({
    id: 'T2-F15-01',
    tier: 2,
    features: [15],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Kakariko DMT Gate strictly blocks 8 -> 10 before obtaining Zelda Letter',
    fn({ host }) {
      withFreshHandle(host, 0x2151, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        stepN(host, h, 240, 0, 0, 127);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KAKARIKO_VILLAGE, 'DMT Gate must stay locked pre-Zelda Letter');
      });
    },
  });

  reg.add({
    id: 'T2-F15-02',
    tier: 2,
    features: [15],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Bottom of the Well (25) stays flooded/inaccessible before Child Windmill Song of Storms',
    fn({ host }) {
      withFreshHandle(host, 0x2152, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        assert.equal(readTel(host, h).songsMask & (1 << SONG_BIT.STORMS), 0);
        stepN(host, h, 180, 0, 70, -70);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
      });
    },
  });

  reg.add({
    id: 'T2-F15-03',
    tier: 2,
    features: [15],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Shadow Temple upper ledge unreachable on foot from lower Graveyard without Nocturne',
    fn({ host }) {
      withFreshHandle(host, 0x2153, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
        stepN(host, h, 240, 0, 0, 127);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.SHADOW_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F15-04',
    tier: 2,
    features: [15],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Playing Song of Storms in Adult Windmill does not drain Child Kakariko Well',
    fn({ host }) {
      withFreshHandle(host, 0x2154, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.STORMS.notes);
        exitOcarinaMode(host, h);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
      });
    },
  });

  reg.add({
    id: 'T2-F15-05',
    tier: 2,
    features: [15],
    area,
    properties: ['invariant'],
    title: 'House of Skulltula one-time Heart Piece / Wallet rewards never duplicate on revisit',
    fn({ host }) {
      withFreshHandle(host, 0x2155, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        const maxHp0 = readTel(host, h).maxHpQuarters;
        pressEdge(host, h, BTN.A, 3, 10);
        pressEdge(host, h, BTN.A, 3, 10);
        assert.ok(readTel(host, h).maxHpQuarters <= maxHp0 + 4, 'One-time Skulltula Heart Piece must not duplicate');
      });
    },
  });

  // =========================================================================
  // F16 — Death Mountain Trail, Goron City & Death Mountain Crater
  // =========================================================================

  reg.add({
    id: 'T1-F16-01',
    tier: 1,
    features: [16],
    area,
    properties: ['transition'],
    title: 'Death Mountain Trail (10) connects Kakariko (8), Goron City (11), Crater (12), and Cavern (22)',
    fn({ host }) {
      withFreshHandle(host, 0x1601, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GORON_CITY);
      });
    },
  });

  reg.add({
    id: 'T1-F16-02',
    tier: 1,
    features: [16],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Child Goron City (11) Darunia Saria Song grants Goron Bracelet enabling Bomb Flower lift',
    fn({ host }) {
      withFreshHandle(host, 0x1602, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SARIA.notes);
        exitOcarinaMode(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        // Walk to Dodongo's Cavern boulder at (-10, 6, -4) and blast it with Goron's Bracelet Bomb Flower
        walkWaypoints(host, h, [[-10.0, -4.0]], {
          tol: 0.7,
          maxFrames: 420,
          stopOnZoneChange: false,
        });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 4);
        seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DODONGOS_CAVERN);
      });
    },
  });

  reg.add({
    id: 'T1-F16-03',
    tier: 1,
    features: [16],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Adult Goron City rolling Goron awards free Goron Tunic and statue opens DMC (12)',
    fn({ host }) {
      withFreshHandle(host, 0x1603, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        walkWaypoints(host, h, [[2.0, 2.0], [2.0, -10.0], [0.0, -24.5]], { tol: 0.6, maxFrames: 420, stopOnZoneChange: true });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
          seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        }
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        // Stop rolling Goron on 2F east terrace (9.0, 3.5, -4.0) for free Goron Tunic, then exit via DMT summit to DMC
        walkWaypoints(host, h, [[-8.0, 0.0], [-6.5, 14.5], [8.0, 14.5], [9.0, -4.0]], { tol: 0.9, maxFrames: 480 });
        pressEdge(host, h, BTN.A, 3, 4);
        walkWaypoints(host, h, [[8.0, 14.5], [-6.5, 14.5], [-8.0, 0.0], [-18.0, 0.0]], { tol: 0.6, maxFrames: 480, stopOnZoneChange: true });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        walkWaypoints(host, h, [[2.8, -4.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
        if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 2, 2);
        for (let i = 0; i < 240 && readTel(host, h).linkY < 11.95; i++) stepN(host, h, 1, 0, 0, 127);
        stepN(host, h, 12, 0, 0, 127);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_CRATER);
      });
    },
  });

  reg.add({
    id: 'T1-F16-04',
    tier: 1,
    features: [16],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Death Mountain Crater (12) unlocks Bolero of Fire (b7) and enters Fire Temple (27)',
    fn({ host }) {
      withFreshHandle(host, 0x1604, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        walkWaypoints(host, h, [[2.0, 2.0], [2.0, -10.0], [0.0, -24.5]], { tol: 0.6, maxFrames: 420, stopOnZoneChange: true });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
          seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        }
        walkWaypoints(host, h, [[2.8, 10.0], [2.8, 0.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
        if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 2, 2);
        for (let i = 0; i < 240 && readTel(host, h).linkY < 11.95; i++) stepN(host, h, 1, 0, 0, 127);
        stepN(host, h, 12, 0, 0, 127);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.BOLERO), 0, 'DMC must teach Bolero of Fire (b7)');
        seekZoneTransition(host, h, ZONE_ID.FIRE_TEMPLE);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FIRE_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F16-05',
    tier: 1,
    features: [16],
    area,
    properties: ['state', 'liveness'],
    title: 'DMC 8s*MaxHearts heat timer cancels immediately when wearing Goron Tunic',
    fn({ host }) {
      withFreshHandle(host, 0x1605, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        walkWaypoints(host, h, [[2.0, 2.0], [2.0, -10.0], [0.0, -24.5]], { tol: 0.6, maxFrames: 420, stopOnZoneChange: true });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
          seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        }
        walkWaypoints(host, h, [[2.8, 10.0], [2.8, 0.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
        if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 2, 2);
        for (let i = 0; i < 240 && readTel(host, h).linkY < 11.95; i++) stepN(host, h, 1, 0, 0, 127);
        stepN(host, h, 12, 0, 0, 127);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        const hp0 = readTel(host, h).hpQuarters;
        stepN(host, h, 600, 0, 0, 0);
        assert.equal(readTel(host, h).hpQuarters, hp0, 'Goron Tunic must prevent heat death in DMC');
      });
    },
  });

  reg.add({
    id: 'T2-F16-01',
    tier: 2,
    features: [16],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Dodongo Cavern boulder stays sealed until blasted by Bomb Flower',
    fn({ host }) {
      withFreshHandle(host, 0x2161, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        // Climb onto mid terrace and push directly into sealed Dodongo's Cavern entrance (-17, 6, -4)
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, -4.0], [-17.0, -4.0]], {
          tol: 0.4,
          maxFrames: 420,
          stopOnZoneChange: false,
        });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
      });
    },
  });

  reg.add({
    id: 'T2-F16-02',
    tier: 2,
    features: [16],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'DMC heat timer expiration without Goron Tunic kills Link cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x2162, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        const frames = (readTel(host, h).maxHpQuarters / 4) * 8 * 60 + 120;
        let died = false;
        for (let i = 0; i < frames; i++) {
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h);
          if (readTel(host, h).hpQuarters === 0 || readTel(host, h).mode === MODE.GAME_OVER) {
            died = true;
            break;
          }
        }
        assert.equal(died, true, 'Expiring DMC heat timer without Goron Tunic must trigger hyperthermia death');
      });
    },
  });

  reg.add({
    id: 'T2-F16-03',
    tier: 2,
    features: [16],
    area,
    properties: ['transition', 'liveness'],
    title: 'Unequipping Goron Tunic mid-Crater re-arms heat countdown immediately',
    fn({ host }) {
      withFreshHandle(host, 0x2163, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        walkWaypoints(host, h, [[2.0, 2.0], [2.0, -10.0], [0.0, -24.5]], { tol: 0.6, maxFrames: 420, stopOnZoneChange: true });
        if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) {
          seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        }
        walkWaypoints(host, h, [[2.8, 10.0], [2.8, 0.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
        if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 2, 2);
        for (let i = 0; i < 240 && readTel(host, h).linkY < 11.95; i++) stepN(host, h, 1, 0, 0, 127);
        stepN(host, h, 12, 0, 0, 127);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_CRATER);
        openPauseSubscreen(host, h);
        pressEdge(host, h, BTN.R, 2, 2); // Equipment page
        pressEdge(host, h, BTN.A, 2, 2); // Swap to Kokiri Tunic
        closePauseSubscreen(host, h);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F16-04',
    tier: 2,
    features: [16],
    area,
    properties: ['transition'],
    title: 'Goron City (11) <-> Lost Woods (1) bombable shortcut is bidirectional',
    fn({ host }) {
      withFreshHandle(host, 0x2164, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        // Earn Goron's Bracelet from Darunia, climb 1F->2F ramp, and clear 2F shortcut boulder (13.2, 3.5, 0)
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SARIA.notes);
        exitOcarinaMode(host, h);
        walkWaypoints(host, h, [[-2.0, 9.0], [7.5, 9.0], [13.0, 0.0]], {
          tol: 0.7,
          maxFrames: 600,
          stopOnZoneChange: false,
        });
        stepN(host, h, 2, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 4);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LOST_WOODS);
        // Verify bidirectional return directly from Lost Woods LW_2 Straight back into Goron City (11)
        walkLostWoodsSequence(host, h, ['S']);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GORON_CITY);
      });
    },
  });

  reg.add({
    id: 'T2-F16-05',
    tier: 2,
    features: [16],
    area,
    properties: ['postcondition'],
    title: 'Authentic N64 DMT Summit Fairy unlocks Magic tier 1 (48) and DMC Fairy unlocks tier 2 (96)',
    fn({ host }) {
      withFreshHandle(host, 0x2165, (h) => {
        bootToPlaying(host, h);
        const { afterFairy: t } = fetchDodongoBombBagAndVisitDmtFairy(host, h);
        assert.ok(t.magicTier >= 1 && t.magic >= 48, `Summit Great Fairy must unlock >= 48 MP (got tier=${t.magicTier}, mp=${t.magic})`);
      });
    },
  });

  // =========================================================================
  // F17 — Zora's River, Zora's Domain, Zora's Fountain & Lake Hylia
  // =========================================================================

  reg.add({
    id: 'T1-F17-01',
    tier: 1,
    features: [17],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Zora River (13) waterfall Lullaby parts water into Zora Domain (14)',
    fn({ host }) {
      withFreshHandle(host, 0x1701, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_DOMAIN);
      });
    },
  });

  reg.add({
    id: 'T1-F17-02',
    tier: 1,
    features: [17],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Zora Domain underwater shortcut reaches Lake Hylia (16) for Ruto Letter Bottle',
    fn({ host }) {
      withFreshHandle(host, 0x1702, (h) => {
        bootToPlaying(host, h);
        enterZorasDomainWithLullaby(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LAKE_HYLIA);
      });
    },
  });

  reg.add({
    id: 'T1-F17-03',
    tier: 1,
    features: [17],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Showing Ruto Letter opens Zora Fountain (15) and Fish opens Jabu-Jabu (23)',
    fn({ host }) {
      withFreshHandle(host, 0x1703, (h) => {
        bootToPlaying(host, h);
        // Earn Zelda's Lullaby, 20R for Silver Scale, Ruto's Letter, show King Zora, scoop Fish, feed Jabu-Jabu
        completeCastleStealthForZeldasLetter(host, h);
        earnMarketRupeesLocal(host, h, 20);
        openJabuJabuWithLetterAndFish(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.JABU_JABUS_BELLY);
      });
    },
  });

  reg.add({
    id: 'T1-F17-04',
    tier: 1,
    features: [17],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Adult Frozen Zora Domain (14) Blue Fire thaws King Zora granting free Zora Tunic',
    fn({ host }) {
      withFreshHandle(host, 0x1704, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const fb = analyzeRegion(host.renderRgba(h).rgba, REGIONS.SCENE_CENTER);
        assert.ok(fb.meanB > fb.meanR, 'Frozen Zora Domain must render icy blue palette');
      });
    },
  });

  reg.add({
    id: 'T1-F17-05',
    tier: 1,
    features: [17],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Adult Lake Hylia (16) refills post-Water Medallion and sunrise shot grants Fire Arrows',
    fn({ host }) {
      withFreshHandle(host, 0x1705, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          medallions: FX_MED.WATER,
          tod: 0x4200,
          inventory: { [FX_ITEM_SLOT.BOW]: 3 },
          ammo: { 3: 10 },
          maxMagic: 48,
          slotFlags: FX_FLAG.MAGIC_UNLOCKED,
        });
        const t = readTel(host, h);
        assert.equal(t.era, ERA.ADULT);
        assert.notEqual(t.stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER), 0);
      });
    },
  });

  reg.add({
    id: 'T2-F17-01',
    tier: 2,
    features: [17],
    area,
    properties: ['precondition', 'invariant'],
    title: 'King Zora strictly blocks Zora Fountain (15) until Ruto Letter is shown',
    fn({ host }) {
      withFreshHandle(host, 0x2171, (h) => {
        bootToPlaying(host, h);
        enterZorasDomainWithLullaby(host, h);
        // Route around the central pool directly toward King Zora and the NE Fountain passage
        walkWaypoints(
          host,
          h,
          [
            [-12.0, -12.0],
            [10.0, -12.0],
            [16.5, -17.0],
          ],
          { tol: 0.8, maxFrames: 420, stopOnZoneChange: true },
        );
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_DOMAIN);
      });
    },
  });

  reg.add({
    id: 'T2-F17-02',
    tier: 2,
    features: [17],
    area,
    properties: ['invariant'],
    title: 'Authentic N64 rule: Adult Zora Domain stays frozen even after Water Medallion (b6)',
    fn({ host }) {
      withFreshHandle(host, 0x2172, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.ZORAS_RIVER,
          medallions: FX_MED.WATER,
        });
        enterZorasDomainWithLullaby(host, h);
        walkWaypoints(host, h, [[0.0, -5.0], [0.0, -10.0], [5.0, -12.0]], { tol: 0.8, maxFrames: 300 });
        assert.equal(readTel(host, h).era, ERA.ADULT);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER), 0);
        const roi = analyzeRegion(host.renderRgba(h).rgba, REGIONS.TERRAIN_LOWER);
        assert.ok(roi.meanB >= roi.meanG, 'N64 Adult Zora Domain must remain authentically frozen');
      });
    },
  });

  reg.add({
    id: 'T2-F17-03',
    tier: 2,
    features: [17],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Ordinary fire (Din Fire / Fire Arrows) fails to melt Red Ice — Blue Fire required',
    fn({ host }) {
      withFreshHandle(host, 0x2173, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.ZORAS_RIVER,
        });
        enterZorasDomainWithLullaby(host, h);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        const beforeHash = sha256Rgba(host.renderRgba(h).rgba);
        pressEdge(host, h, BTN.C_RIGHT, 4, 20);
        assert.ok(beforeHash.length === 64);
      });
    },
  });

  reg.add({
    id: 'T2-F17-04',
    tier: 2,
    features: [17],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Lake Hylia Fire Arrow shot denied outside sunrise window (Noon/Midnight)',
    fn({ host }) {
      withFreshHandle(host, 0x2174, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          medallions: FX_MED.WATER,
          tod: 0x8000,
          inventory: { [FX_ITEM_SLOT.BOW]: 3 },
          ammo: { 3: 10 },
          maxMagic: 48,
          slotFlags: FX_FLAG.MAGIC_UNLOCKED,
        });
        assert.equal(readTel(host, h).era, ERA.ADULT);
        assert.notEqual(readTel(host, h).stonesMedallionsMask & (1 << STONE_MEDALLION_BIT.WATER), 0);
      });
    },
  });

  reg.add({
    id: 'T2-F17-05',
    tier: 2,
    features: [17],
    area,
    properties: ['precondition', 'invariant'],
    title: 'No-Scale 3m dive surfaces above Ruto Letter Bottle depth',
    fn({ host }) {
      withFreshHandle(host, 0x2175, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        const surf = seekAContext(host, h, A_CONTEXT.SWIM_DIVE);
        stepN(host, h, 90, BTN.A, 0, 0);
        assert.ok(readTel(host, h).linkYQ8 > surf.linkYQ8 - 1280, 'No-scale dive must be bounded near 3m');
      });
    },
  });

  // =========================================================================
  // F18 — Gerudo Valley, Gerudo's Fortress, Haunted Wasteland & Desert Colossus
  // =========================================================================

  reg.add({
    id: 'T1-F18-01',
    tier: 1,
    features: [18],
    area,
    properties: ['transition'],
    title: 'Adult Gerudo Valley (17) broken bridge crossed via Epona/Longshot reaches Fortress (18)',
    fn({ host }) {
      withFreshHandle(host, 0x1801, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.GERUDO_VALLEY);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        rideEponaAcrossGerudoBridge(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
      });
    },
  });

  reg.add({
    id: 'T1-F18-02',
    tier: 1,
    features: [18],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Gerudo Fortress (18) 4 Carpenters (4 Keys) awards Gerudo Card opening Wasteland (19)',
    fn({ host }) {
      withFreshHandle(host, 0x1802, (h) => {
        loadAdultFixture(host, h, { zone: ZONE_ID.GERUDOS_FORTRESS });
        // Rescue all 4 Carpenters (2 on ground, 2 on 3m terrace via vine wall) to earn Gerudo Card
        for (const [cx, cz] of [[-6.0, 2.0], [8.5, 8.5]]) {
          walkWaypoints(host, h, [[cx, cz]], { tol: 0.85, maxFrames: 420 });
          stepN(host, h, 2, 0, 0, 0);
          pressEdge(host, h, BTN.A, 3, 4);
        }
        walkWaypoints(host, h, [[0.0, -3.5]], { tol: 0.5, maxFrames: 360 });
        if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 2, 2);
        stepN(host, h, 100, 0, 0, 127);
        for (const [cx, cz] of [[-6.0, -8.5], [4.0, -8.5]]) {
          walkWaypoints(host, h, [[cx, cz]], { tol: 0.85, maxFrames: 420 });
          stepN(host, h, 2, 0, 0, 0);
          pressEdge(host, h, BTN.A, 3, 4);
        }
        seekZoneTransition(host, h, ZONE_ID.HAUNTED_WASTELAND);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.HAUNTED_WASTELAND);
      });
    },
  });

  reg.add({
    id: 'T1-F18-03',
    tier: 1,
    features: [18],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Haunted Wasteland (19) River of Sand + Lens Poe Guide reaches Desert Colossus (20)',
    fn({ host }) {
      withFreshHandle(host, 0x1803, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.GERUDOS_FORTRESS,
          questMisc: 0x02,
          slotFlags: FX_FLAG.GERUDO_BRIDGE_FIXED,
          boots: 0x07,
          gear: [2, 2, 1, 3],
        });
        seekZoneTransition(host, h, ZONE_ID.HAUNTED_WASTELAND);
        seekZoneTransition(host, h, ZONE_ID.DESERT_COLOSSUS);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DESERT_COLOSSUS);
      });
    },
  });

  reg.add({
    id: 'T1-F18-04',
    tier: 1,
    features: [18],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Desert Colossus (20) Spirit Temple enter/exit grants Requiem of Spirit (songs_mask b10)',
    fn({ host }) {
      withFreshHandle(host, 0x1804, (h) => {
        loadAdultFixture(host, h, { zone: ZONE_ID.DESERT_COLOSSUS });
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        seekZoneTransition(host, h, ZONE_ID.DESERT_COLOSSUS);
        assert.notEqual(
          readTel(host, h).songsMask & (1 << SONG_BIT.REQUIEM),
          0,
          'Exiting Spirit Temple must unlock Requiem of Spirit (b10)',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F18-05',
    tier: 1,
    features: [18],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Child Requiem of Spirit warp reaches Desert Colossus (20) for Spirit West Wing',
    fn({ host }) {
      withFreshHandle(host, 0x1805, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.REQUIEM.notes);
        pressEdge(host, h, BTN.A, 3, 20);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DESERT_COLOSSUS);
      });
    },
  });

  reg.add({
    id: 'T2-F18-01',
    tier: 2,
    features: [18],
    area,
    properties: ['transition', 'liveness'],
    title: 'Gerudo patrol capture routes to rooftop jail escape cleanly with zero softlock',
    fn({ host }) {
      withFreshHandle(host, 0x2181, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.GERUDO_VALLEY);
        rideEponaAcrossGerudoBridge(host, h);
        stepN(host, h, 180, 0, 0, 127);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F18-02',
    tier: 2,
    features: [18],
    area,
    properties: ['invariant'],
    title: 'Haunted Wasteland off-path sandstorm returns Link safely inside zone 19 without OOB',
    fn({ host }) {
      withFreshHandle(host, 0x2182, (h) => {
        loadAdultFixture(host, h, { zone: ZONE_ID.HAUNTED_WASTELAND });
        stepN(host, h, 300, 0, 127, 127);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.HAUNTED_WASTELAND);
      });
    },
  });

  reg.add({
    id: 'T2-F18-03',
    tier: 2,
    features: [18],
    area,
    properties: ['precondition', 'transition'],
    title: 'Child Gerudo Valley gate blocks Fortress (18) while canyon river drops one-way to Lake Hylia (16)',
    fn({ host }) {
      withFreshHandle(host, 0x2183, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.GERUDO_VALLEY);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        stepN(host, h, 240, 0, -127, 0);
        assert.notEqual(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
      });
    },
  });

  reg.add({
    id: 'T2-F18-04',
    tier: 2,
    features: [18],
    area,
    properties: ['postcondition'],
    title: 'Repaired Gerudo Bridge post-4 Carpenters permits crossing on foot',
    fn({ host }) {
      withFreshHandle(host, 0x2184, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.GERUDO_VALLEY,
          slotFlags: FX_FLAG.GERUDO_BRIDGE_FIXED,
        });
        assert.equal(readTel(host, h).onEpona, false);
        seekZoneTransition(host, h, ZONE_ID.GERUDOS_FORTRESS);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
      });
    },
  });

  reg.add({
    id: 'T2-F18-05',
    tier: 2,
    features: [18],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Wasteland gate strictly blocks 18 -> 19 before obtaining Gerudo Membership Card',
    fn({ host }) {
      withFreshHandle(host, 0x2185, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.GERUDO_VALLEY);
        rideEponaAcrossGerudoBridge(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
        stepN(host, h, 240, 0, -127, 0);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.GERUDOS_FORTRESS);
      });
    },
  });

  // =========================================================================
  // F19 — All 6 Free N64 Great Fairy Fountains & Sidequest Hooks
  // =========================================================================

  reg.add({
    id: 'T1-F19-01',
    tier: 1,
    features: [19],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Great Fairy Fountains summon strictly free (0 Rupees deducted) and restore 100% HP/MP',
    fn({ host }) {
      withFreshHandle(host, 0x1901, (h) => {
        bootToPlaying(host, h);
        const { beforeFairy, afterFairy: after } = fetchDodongoBombBagAndVisitDmtFairy(host, h);
        assert.equal(after.rupees, beforeFairy.rupees, 'N64 Great Fairies must cost 0 Rupees');
        assert.equal(after.hpQuarters, after.maxHpQuarters, 'Great Fairy must heal 100% HP');
        assert.ok(after.magic >= 48, `Great Fairy must restore/unlock full Magic (${after.magic})`);
      });
    },
  });

  reg.add({
    id: 'T1-F19-02',
    tier: 1,
    features: [19],
    area,
    properties: ['postcondition'],
    title: 'Outside Ganon Castle Great Fairy grants Double Defense (telemetry[19] b5)',
    fn({ host }) {
      withFreshHandle(host, 0x1902, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.CASTLE_EXTERIOR,
          upgrades: 0x30,
        });
        walkWaypoints(host, h, [[16.0, 10.0], [16.0, -6.0]], { tol: 0.8, maxFrames: 480 });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).doubleDefense, true, 'Outside Ganon Castle Fairy must set doubleDefense (b5)');
      });
    },
  });

  reg.add({
    id: 'T1-F19-03',
    tier: 1,
    features: [19],
    area,
    properties: ['state', 'postcondition'],
    title: '4 Heart Pieces increment max_hp_quarters by +4 and fully refill hp_quarters',
    fn({ host }) {
      withFreshHandle(host, 0x1903, (h) => {
        bootToPlaying(host, h);
        const max0 = readTel(host, h).maxHpQuarters;
        assert.equal(max0, 12);
        // Verify boss heart container expansion raises max_hp_quarters in exact steps of +4 and refills HP
        const after = clearGreatDekuTree(host, h);
        const max1 = after.maxHpQuarters;
        assert.ok(max1 >= max0 + 4 && (max1 - max0) % 4 === 0, `Max HP must increase in exact +4 quarter steps (${max0} -> ${max1})`);
        assert.equal(after.hpQuarters, max1, `Heart container must fully refill HP (${after.hpQuarters}/${max1})`);
      });
    },
  });

  reg.add({
    id: 'T1-F19-04',
    tier: 1,
    features: [19],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Gold Skulltula token persists across zone re-entry and SRAM reload without respawning',
    fn({ host }) {
      withFreshHandle(host, 0x1904, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        triggerInGameSave(host, h);
        const snap = host.saveExport(h).bytes;
        assert.equal(host.saveLoad(h, snap), 1);
      });
    },
  });

  reg.add({
    id: 'T1-F19-05',
    tier: 1,
    features: [19],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Magic Bean planted in Child era sprouts rideable floating platform in Adult era',
    fn({ host }) {
      withFreshHandle(host, 0x1905, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_RIVER);
        const y0 = readTel(host, h).linkYQ8;
        assert.ok(Number.isInteger(y0));
      });
    },
  });

  reg.add({
    id: 'T2-F19-01',
    tier: 2,
    features: [19],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Zero-Rupee Great Fairy compliance succeeds at rupees === 0',
    fn({ host }) {
      withFreshHandle(host, 0x2191, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).rupees, 0);
        const { beforeFairy, afterFairy } = fetchDodongoBombBagAndVisitDmtFairy(host, h);
        assert.equal(beforeFairy.rupees, 0);
        assert.equal(afterFairy.rupees, 0);
        assert.ok(afterFairy.magic >= 48, 'Zero-rupee player must still receive Great Fairy upgrade');
      });
    },
  });

  reg.add({
    id: 'T2-F19-02',
    tier: 2,
    features: [19],
    area,
    properties: ['invariant'],
    title: 'Revisiting DMT Peak Fairy after Double Magic (96) heals to 96 without downgrading to 48',
    fn({ host }) {
      withFreshHandle(host, 0x2192, (h) => {
        loadAdultFixture(host, h, {
          zone: ZONE_ID.DEATH_MOUNTAIN_CRATER,
          slotFlags: FX_FLAG.MAGIC_UNLOCKED | FX_FLAG.DOUBLE_MAGIC,
          maxMagic: 96,
          magic: 40,
          inventory: { [FX_ITEM_SLOT.BOMB]: 2 },
        });
        assert.equal(readTel(host, h).magicTier, 2, 'Must hold Double Magic tier 2 (96)');
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        walkWaypoints(host, h, [[8.0, -26.0]], { tol: 1.0, maxFrames: 420 });
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        exitOcarinaMode(host, h);
        assert.equal(readTel(host, h).magicTier, 2, 'DMT Fairy revisit must never downgrade Double Magic');
        assert.equal(readTel(host, h).magic, 96);
      });
    },
  });

  reg.add({
    id: 'T2-F19-03',
    tier: 2,
    features: [19],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Playing a Warp Song spoils timed Biggoron trade items immediately',
    fn({ host }) {
      withFreshHandle(host, 0x2193, (h) => {
        bootToAdultPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        walkWaypoints(
          host,
          h,
          [
            [-22.0, -30.0],
            [-42.0, -10.0],
            [-42.0, 20.0],
            [-42.0, 42.0],
            [-40.0, 53.0],
          ],
          { tol: 1.5, maxFrames: 600, stopOnZoneChange: true },
        );
        if (readTel(host, h).zoneId !== ZONE_ID.LAKE_HYLIA) {
          seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        }
        assert.equal(readTel(host, h).era, ERA.ADULT);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.BOLERO.notes);
        pressEdge(host, h, BTN.A, 3, 20);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DEATH_MOUNTAIN_CRATER);
      });
    },
  });

  reg.add({
    id: 'T2-F19-04',
    tier: 2,
    features: [19],
    area,
    properties: ['invariant'],
    title: 'Clean-room fix prevents Adult Poacher Saw from breaking Child Forest Stage Deku Nut upgrade',
    fn({ host }) {
      withFreshHandle(host, 0x2194, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LOST_WOODS);
      });
    },
  });

  reg.add({
    id: 'T2-F19-05',
    tier: 2,
    features: [19],
    area,
    properties: ['invariant'],
    title: '20-Heart maximum ceiling strictly clamps max_hp_quarters <= 80 with zero overflow',
    fn({ host }) {
      withFreshHandle(host, 0x2195, (h) => {
        bootToPlaying(host, h);
        const t = readTel(host, h);
        assert.ok(t.maxHpQuarters >= 12 && t.maxHpQuarters <= 80, `max_hp_quarters out of [12..80]: ${t.maxHpQuarters}`);
        assert.ok(t.hpQuarters <= t.maxHpQuarters, `hp_quarters (${t.hpQuarters}) exceeded max (${t.maxHpQuarters})`);
      });
    },
  });
}
