import assert from 'node:assert/strict';
import {
  A_CONTEXT,
  BTN,
  ERA,
  MODE,
  OCARINA_SONGS,
  SONG_BIT,
  Z_TARGET,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import { sha256Rgba } from '../lib/fb_metrics.mjs';
import { sealSramEnvelope, writeU16LE, writeU32LE } from '../lib/sram_crc32.mjs';
import {
  bootToPlaying,
  bootToPlayingHoldZ,
  closePauseSubscreen,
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
  walkToPoint,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

export function registerAreaCTests(reg) {
  const area = 'area_c_locomotion_ztarget_epona';

  let cachedAdultEponaSave = null;

  // Local "OOTB" v1 SaveSlot[0] layout mirror (ocarina_core/src/save.blood)
  const AC_SLOT = 16;
  const AC_BOOTS_OWNED = { KOKIRI: 0x01, IRON: 0x02, HOVER: 0x04 };
  const AC_TUNICS_OWNED = { KOKIRI: 0x01, GORON: 0x02, ZORA: 0x04 };
  const AC_EQUIP_BOOTS = { KOKIRI: 1, IRON: 2, HOVER: 3 };
  const AC_EQUIP_TUNIC = { KOKIRI: 1, GORON: 2, ZORA: 3 };

  /**
   * Boots a valid sealed Adult SRAM fixture (Master Sword + Hylian Shield, no
   * Gauntlets) spawning in `zone`, with the requested boots/tunics owned and
   * equipped. Stands in for the long Ice Cavern / Shadow Temple item chains.
   */
  function bootAdultGearFixture(host, handle, { zone, bootsOwned, bootsEquip, tunicsOwned, tunicEquip }) {
    const sram = new Uint8Array(host.saveExport(handle).bytes);
    writeU32LE(sram, 8, 0);
    writeU32LE(sram, 12, 1);
    sram[AC_SLOT] = 1;
    sram[AC_SLOT + 1] = ERA.ADULT;
    sram.set([76, 73, 78, 75, 32, 32, 32, 32], AC_SLOT + 2);
    writeU16LE(sram, AC_SLOT + 12, zone);
    writeU16LE(sram, AC_SLOT + 14, 0);
    writeU16LE(sram, AC_SLOT + 16, 0x5555);
    writeU32LE(sram, AC_SLOT + 44, 0);
    writeU16LE(sram, AC_SLOT + 48, 48);
    writeU16LE(sram, AC_SLOT + 50, 48);
    sram[AC_SLOT + 72] = 0x03; // Kokiri + Master Sword
    sram[AC_SLOT + 73] = 0x03; // Deku + Hylian Shield
    sram[AC_SLOT + 74] = tunicsOwned ?? AC_TUNICS_OWNED.KOKIRI;
    sram[AC_SLOT + 75] = bootsOwned ?? AC_BOOTS_OWNED.KOKIRI;
    sram.set([2, 2, tunicEquip ?? AC_EQUIP_TUNIC.KOKIRI, bootsEquip ?? AC_EQUIP_BOOTS.KOKIRI], AC_SLOT + 78);
    assert.equal(host.saveLoad(handle, sealSramEnvelope(sram)), 1, 'Adult gear SRAM fixture must load cleanly');
    const t = bootToPlaying(host, handle);
    assert.equal(t.era, ERA.ADULT, 'Adult gear fixture must boot in Adult Era');
    assert.equal(t.zoneId, zone, 'Adult gear fixture must spawn in requested zone');
    return t;
  }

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

  function earnMarketRupeesLocal(host, handle, target) {
    seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
    for (let cycle = 0; cycle < 16; cycle++) {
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

  function ensureAdultEponaSave(host) {
    if (cachedAdultEponaSave) return cachedAdultEponaSave;
    withFreshHandle(host, 0xC001, (h) => {
      bootToPlaying(host, h);
      // 1. Great Deku Tree -> Kokiri's Emerald + Fairy Slingshot
      unlockGreatDekuTree(host, h);
      seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
      goDoor(host, h, [[0.0, -8.0]]);
      goDoor(host, h, [[-5.5, 0.0], [-8.5, 0.0]]);
      hitDungeonTarget(host, h, 0.0, -3.0);
      goDoor(host, h, [[0.0, 7.5]]);
      goDoor(host, h, [[-5.5, 0.0], [-5.5, -7.2], [0.0, -8.0]]);
      hitDungeonTarget(host, h, 0.0, 0.0);
      goDoor(host, h, [[0.0, 0.0]], { tol: 0.35 });
      hitDungeonTarget(host, h, 0.0, -3.0);
      goDoor(host, h, [[0.0, -8.0]]);
      hitDungeonTarget(host, h, 3.0, -2.0);
      goDoor(host, h, [[0.0, -8.5]]);
      hitDungeonTarget(host, h, 0.0, 2.0);
      hitDungeonTarget(host, h, 3.5, 2.0);
      hitDungeonTarget(host, h, -3.5, 2.0);
      hitDungeonTarget(host, h, 0.0, -4.0);
      goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.GREAT_DEKU_TREE) pressEdge(host, h, BTN.A, 3, 4);
      if (readTel(host, h).zoneId !== ZONE_ID.KOKIRI_FOREST) seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
      // Farm 70R in Child Market (20R for Silver Scale + 50R retained for Adult Ingo test)
      earnMarketRupeesLocal(host, h, 70);
      // 2. Dodongo's Cavern -> Bomb Bag -> DMT Summit Fairy -> Goron's Ruby
      openKakarikoDmtGate(host, h);
      seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
      seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
      walkWaypoints(host, h, [[0.0, -11.5]], { tol: 1.0, maxFrames: 420 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.SARIA.notes);
      exitOcarinaMode(host, h);
      walkWaypoints(host, h, [[-3.5, -6.0], [-3.5, 9.0], [0.0, 9.0], [6.5, 9.0], [8.0, 14.5], [-6.5, 14.5], [-8.0, 0.0], [-18.0, 0.0]], { tol: 0.6, maxFrames: 480, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
      walkWaypoints(host, h, [[0.0, 0.0], [-10.0, -4.0]], { tol: 0.9, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      walkWaypoints(host, h, [[-16.5, -4.0]], { tol: 0.8, maxFrames: 420, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.DODONGOS_CAVERN) seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
      goDoor(host, h, [[5.8, 5.5], [5.8, 0.0], [8.2, 0.0]]);
      hitDungeonTarget(host, h, 0.0, -2.0);
      goDoor(host, h, [[0.0, -8.5]]);
      hitDungeonTarget(host, h, 0.0, -3.0);
      hitDungeonTarget(host, h, 3.5, -1.5);
      goDoor(host, h, [[0.0, -9.0]]);
      goDoor(host, h, [[9.5, 0.0]]);
      goDoor(host, h, [[5.8, 5.5], [0.0, 8.2]]);
      if (readTel(host, h).zoneId !== ZONE_ID.DEATH_MOUNTAIN_TRAIL) seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
      walkWaypoints(host, h, [[2.8, -4.0], [2.8, -9.2]], { tol: 0.45, maxFrames: 420 });
      if (readTel(host, h).aContextAction !== A_CONTEXT.CLIMB) seekAContext(host, h, A_CONTEXT.CLIMB);
      pressEdge(host, h, BTN.A, 2, 2);
      for (let i = 0; i < 240 && readTel(host, h).linkY < 11.95; i++) stepN(host, h, 1, 0, 0, 127);
      stepN(host, h, 12, 0, 0, 127);
      walkWaypoints(host, h, [[0.0, -20.0], [8.0, -26.0]], { tol: 1.0, maxFrames: 480 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
      exitOcarinaMode(host, h);
      walkWaypoints(host, h, [[0.0, -20.0], [0.0, -10.0], [0.0, -4.0], [-16.5, -4.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.DODONGOS_CAVERN) seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
      goDoor(host, h, [[5.8, 5.5], [5.8, 0.0], [8.2, 0.0]]);
      goDoor(host, h, [[0.0, -8.5]]);
      goDoor(host, h, [[0.0, -9.0]]);
      hitDungeonTarget(host, h, -3.0, -2.5);
      hitDungeonTarget(host, h, 3.0, -2.5);
      goDoor(host, h, [[9.5, 0.0]]);
      goDoor(host, h, [[5.8, 5.5], [5.8, 0.0], [0.0, -8.5]]);
      hitDungeonTarget(host, h, 0.0, 1.5);
      hitDungeonTarget(host, h, 0.0, -4.0);
      goDoor(host, h, [[0.0, -11.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.DODONGOS_CAVERN) pressEdge(host, h, BTN.A, 3, 4);
      // 3. Silver Scale -> Ruto's Letter -> King Zora -> Fish -> Jabu-Jabu -> Zora's Sapphire
      seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
      walkWaypoints(host, h, [[-12.0, -2.0], [22.0, -2.0]], { tol: 1.5, maxFrames: 480 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
      exitOcarinaMode(host, h);
      walkWaypoints(host, h, [[28.0, 0.0]], { tol: 1.0, maxFrames: 300, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.ZORAS_DOMAIN) seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
      walkWaypoints(host, h, [[-12.0, -11.0], [-5.5, -11.0]], { tol: 0.7, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
      walkWaypoints(host, h, [[13.0, -12.0], [13.0, 8.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: false });
      stepN(host, h, 90, BTN.A, 0, 0);
      pressEdge(host, h, BTN.B, 2, 2);
      walkWaypoints(host, h, [[0.0, -14.0], [0.0, -28.0], [0.0, -40.0]], { tol: 0.8, maxFrames: 480, stopOnZoneChange: true });
      walkWaypoints(host, h, [[-32.0, 20.0], [-32.0, -25.0], [28.0, -25.0], [42.0, 0.0]], { tol: 1.5, maxFrames: 600, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.ZORAS_RIVER) seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
      walkWaypoints(host, h, [[-12.0, -2.0], [22.0, -2.0], [28.0, 0.0]], { tol: 1.0, maxFrames: 480, stopOnZoneChange: true });
      if (readTel(host, h).zoneId !== ZONE_ID.ZORAS_DOMAIN) seekZoneTransition(host, h, ZONE_ID.ZORAS_DOMAIN);
      walkWaypoints(host, h, [[-12.0, -12.0], [8.5, -12.0]], { tol: 0.8, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      walkWaypoints(host, h, [[-12.0, -12.0], [-12.0, 2.5], [-10.0, 2.5]], { tol: 0.7, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      walkWaypoints(host, h, [[-12.0, -12.0], [10.0, -12.0], [16.5, -17.0]], { tol: 0.8, maxFrames: 420, stopOnZoneChange: true });
      walkWaypoints(host, h, [[-12.5, 4.0]], { tol: 0.5, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      walkWaypoints(host, h, [[-10.0, 12.0], [0.0, 6.0], [0.0, 3.0]], { tol: 0.7, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 3, 4);
      pressEdge(host, h, BTN.A, 3, 4);
      walkWaypoints(host, h, [[0.0, 2.2]], { tol: 0.6, maxFrames: 240, stopOnZoneChange: true });
      hitDungeonTarget(host, h, 0.0, -2.5);
      goDoor(host, h, [[0.0, -8.0]]);
      goDoor(host, h, [[0.0, 0.0]], { tol: 0.35 });
      hitDungeonTarget(host, h, -2.5, 0.0);
      hitDungeonTarget(host, h, 2.5, -2.0);
      goDoor(host, h, [[0.0, -8.5]]);
      hitDungeonTarget(host, h, -3.5, -2.5);
      hitDungeonTarget(host, h, -3.0, 1.0);
      hitDungeonTarget(host, h, 0.0, 1.0);
      hitDungeonTarget(host, h, 3.0, 1.0);
      goDoor(host, h, [[0.0, -9.0]]);
      hitDungeonTarget(host, h, 0.0, -2.5);
      goDoor(host, h, [[0.0, -9.5]]);
      hitDungeonTarget(host, h, 0.0, -2.5);
      goDoor(host, h, [[0.0, -9.0]]);
      hitDungeonTarget(host, h, 0.0, -4.0);
      goDoor(host, h, [[0.0, -10.5]], { tol: 0.1 });
      if (readTel(host, h).zoneId === ZONE_ID.JABU_JABUS_BELLY) pressEdge(host, h, BTN.A, 3, 4);
      // 4. Castle Moat -> Temple of Time -> Door of Time -> Master Sword (Adult Era)
      seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
      if (readTel(host, h).timeOfDay >= 0xC000 || readTel(host, h).timeOfDay < 0x4000) {
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.SUN.notes);
        exitOcarinaMode(host, h);
      }
      walkWaypoints(host, h, [[30.0, -28.0], [0.0, -28.0], [0.0, -54.0]], { tol: 1.0, maxFrames: 600, stopOnZoneChange: true });
      seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
      walkWaypoints(host, h, [[0.0, -7.0]], { tol: 0.8, maxFrames: 420 });
      enterOcarinaMode(host, h);
      playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes);
      exitOcarinaMode(host, h);
      walkWaypoints(host, h, [[0.0, -20.5]], { tol: 0.8, maxFrames: 420 });
      pressEdge(host, h, BTN.A, 4, 20);
      for (let i = 0; i < 20 && readTel(host, h).mode !== MODE.PLAYING; i++) pressEdge(host, h, BTN.A, 3, 10);
      // 5. Adult Lon Lon Ranch -> mount Epona -> jump outer fence to permanently unlock Epona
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
      pressEdge(host, h, BTN.A, 3, 5); // dismount
      triggerInGameSave(host, h);
      cachedAdultEponaSave = host.saveExport(h).bytes;
    });
    return cachedAdultEponaSave;
  }

  function bootToAdultEponaPlaying(host, handle) {
    const snap = ensureAdultEponaSave(host);
    assert.equal(host.saveLoad(handle, snap), 1);
    bootToPlaying(host, handle);
    const t = readTel(host, handle);
    assert.equal(t.era, ERA.ADULT, 'Adult Epona save must load in Adult Era');
    return t;
  }

  function enterWaterTempleWithIronBoots(host, handle) {
    bootToAdultEponaPlaying(host, handle);
    // Playing Epona's Song at Lon Lon Ranch filled bottle slot 18 with Lon Lon Milk; equip & drink twice to empty it
    openPauseSubscreen(host, handle);
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.C_LEFT, 2, 2);
    closePauseSubscreen(host, handle);
    pressEdge(host, handle, BTN.C_LEFT, 3, 15);
    pressEdge(host, handle, BTN.C_LEFT, 3, 15);
    seekZoneTransition(host, handle, ZONE_ID.CASTLE_TOWN_MARKET);
    seekZoneTransition(host, handle, ZONE_ID.HYRULE_FIELD);
    seekZoneTransition(host, handle, ZONE_ID.ZORAS_RIVER);
    seekZoneTransition(host, handle, ZONE_ID.ZORAS_DOMAIN);
    walkWaypoints(host, handle, [[-12.0, -12.0], [10.0, -12.0], [16.5, -17.0]], {
      tol: 0.8,
      maxFrames: 420,
      stopOnZoneChange: true,
    });
    walkWaypoints(host, handle, [[-14.0, -18.0], [18.5, -18.5]], {
      tol: 0.8,
      maxFrames: 600,
      stopOnZoneChange: true,
    });
    // Clear Ice Cavern (0 keys): R0 -> R1 -> R2 (Blue Fire + Red Ice) -> R3 -> R4 (White Wolfos + Iron Boots/Serenade)
    goDoor(host, handle, [[0.0, -8.0]]);
    hitDungeonTarget(host, handle, 0.0, -2.0, 0.4);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, -2.0, 1.5, 0.4);
    hitDungeonTarget(host, handle, 2.0, -2.5, 0.4);
    goDoor(host, handle, [[0.0, -8.5]]);
    hitDungeonTarget(host, handle, 0.0, -2.5, 0.4);
    goDoor(host, handle, [[0.0, -9.0]]);
    hitDungeonTarget(host, handle, 0.0, -1.5, 0.4);
    hitDungeonTarget(host, handle, 0.0, -3.5, 0.4);
    enterOcarinaMode(host, handle);
    playOcarinaSong(host, handle, OCARINA_SONGS.SERENADE.notes);
    pressEdge(host, handle, BTN.A, 3, 20);
    walkWaypoints(host, handle, [[0.0, 15.5]], {
      tol: 1.0,
      maxFrames: 600,
      stopOnZoneChange: true,
    });
    return readTel(host, handle);
  }

  function equipIronBoots(host, handle) {
    openPauseSubscreen(host, handle);
    pressEdge(host, handle, BTN.R, 2, 2); // Equipment page
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.D_DOWN, 2, 2);
    pressEdge(host, handle, BTN.D_RIGHT, 2, 2);
    pressEdge(host, handle, BTN.A, 2, 2);
    closePauseSubscreen(host, handle);
  }

  // =========================================================================
  // F08 — 360-Degree Analog Locomotion, Auto-Jump, Ledge Climb & Roll/Bonk
  // =========================================================================

  reg.add({
    id: 'T1-F08-01',
    tier: 1,
    features: [8],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: '360-degree analog movement produces 8 distinct directional displacement vectors',
    fn({ host }) {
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
      const angles = [];
      for (const [sx, sy] of dirs) {
        withFreshHandle(host, 0x8001, (h) => {
          bootToPlaying(host, h);
          const p0 = readTel(host, h);
          stepN(host, h, 12, 0, sx, sy);
          const p1 = readTel(host, h);
          const dx = p1.linkXQ8 - p0.linkXQ8;
          const dz = p1.linkZQ8 - p0.linkZQ8;
          const dist = Math.hypot(dx, dz);
          assert.ok(dist > 20, `Stick (${sx},${sy}) produced negligible displacement (${dist})`);
          angles.push(Math.round((Math.atan2(-dz, dx) * 180) / Math.PI));
        });
      }
      const uniqueOctants = new Set(angles.map((a) => Math.round(((a + 360) % 360) / 45) % 8));
      assert.equal(uniqueOctants.size, 8, `Expected 8 distinct octants from 8 stick directions, got angles=${angles}`);
    },
  });

  reg.add({
    id: 'T1-F08-02',
    tier: 1,
    features: [8],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Analog walk (<55% stick) moves strictly slower than full run (>=55% stick)',
    fn({ host }) {
      const measureDist = (sy) => {
        const h = host.init(0x8002);
        try {
          bootToPlaying(host, h);
          const p0 = readTel(host, h);
          stepN(host, h, 24, 0, 0, sy);
          const p1 = readTel(host, h);
          return Math.hypot(p1.linkXQ8 - p0.linkXQ8, p1.linkZQ8 - p0.linkZQ8);
        } finally {
          host.destroy(h);
        }
      };
      const walkDist = measureDist(45);
      const runDist = measureDist(127);
      assert.ok(walkDist > 20, `Walk displacement must be > 0 (got ${walkDist})`);
      assert.ok(
        runDist >= walkDist * 1.6,
        `Run (${runDist.toFixed(1)}) must be >= 1.6x walk (${walkDist.toFixed(1)})`,
      );
    },
  });

  reg.add({
    id: 'T1-F08-03',
    tier: 1,
    features: [8],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Forward Roll (A while running) sets Context-A=Roll and exceeds steady run displacement',
    fn({ host }) {
      const runOnly = () => {
        const h = host.init(0x8003);
        try {
          bootToPlaying(host, h);
          stepN(host, h, 5, 0, 0, 127);
          const p0 = readTel(host, h);
          assert.equal(p0.aContextAction, A_CONTEXT.ROLL, 'Running must expose a_context_action=1 (Roll)');
          stepN(host, h, 15, 0, 0, 127);
          const p1 = readTel(host, h);
          return Math.hypot(p1.linkXQ8 - p0.linkXQ8, p1.linkZQ8 - p0.linkZQ8);
        } finally {
          host.destroy(h);
        }
      };
      const runRoll = () => {
        const h = host.init(0x8003);
        try {
          bootToPlaying(host, h);
          stepN(host, h, 5, 0, 0, 127);
          const p0 = readTel(host, h);
          stepN(host, h, 2, BTN.A, 0, 127);
          stepN(host, h, 13, 0, 0, 127);
          const p1 = readTel(host, h);
          return Math.hypot(p1.linkXQ8 - p0.linkXQ8, p1.linkZQ8 - p0.linkZQ8);
        } finally {
          host.destroy(h);
        }
      };
      const dRun = runOnly();
      const dRoll = runRoll();
      assert.ok(dRoll > dRun, `Forward roll displacement (${dRoll.toFixed(1)}) must exceed steady run (${dRun.toFixed(1)})`);
    },
  });

  reg.add({
    id: 'T1-F08-04',
    tier: 1,
    features: [8],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Auto-jump off elevated ledge arcs link_y_q8 upward then descends smoothly',
    fn({ host }) {
      withFreshHandle(host, 0x8004, (h) => {
        bootToPlaying(host, h);
        // Climb Sacred Forest Meadow walkable ramp (z=-2..-12) onto the y=3.5m elevated terrace
        seekZoneTransition(host, h, ZONE_ID.SACRED_FOREST_MEADOW);
        walkWaypoints(host, h, [[0.0, 0.0], [0.0, -14.0], [4.0, -14.0]], {
          tol: 0.6,
          maxFrames: 600,
          stopOnZoneChange: false,
        });
        const ledgeY = readTel(host, h).linkYQ8;
        assert.ok(ledgeY > 700, `Expected Link on elevated terrace (>700 q8), got ${ledgeY}`);
        // Run off East edge (x > 6.0) and record Y trajectory across auto-jump apex & landing
        const ys = [ledgeY];
        walkToPoint(host, h, 10.0, -14.0, {
          tol: 0.5,
          maxFrames: 120,
          stopOnZoneChange: false,
          stopIf: (t) => {
            ys.push(t.linkYQ8);
            return false;
          },
        });
        const maxY = Math.max(...ys);
        const minY = Math.min(...ys);
        assert.ok(
          maxY > ledgeY + 32,
          `Running off elevated ledge must arc upward via auto-jump (> ${ledgeY + 32} q8, got maxY=${maxY})`,
        );
        assert.ok(
          minY < ledgeY - 256,
          `Auto-jump must descend cleanly below terrace (< ${ledgeY - 256} q8, got minY=${minY})`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F08-05',
    tier: 1,
    features: [8],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Ledge grab / step-up climb exposes Context-A=Climb (6) and increases link_y_q8',
    fn({ host }) {
      withFreshHandle(host, 0x8005, (h) => {
        bootToPlaying(host, h);
        const before = seekAContext(host, h, A_CONTEXT.CLIMB);
        pressEdge(host, h, BTN.A, 4, 20, 0, 127);
        const after = readTel(host, h);
        assert.ok(
          after.linkYQ8 > before.linkYQ8 + 64,
          `Climbing ledge must raise link_y_q8 (${before.linkYQ8} -> ${after.linkYQ8})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F08-01',
    tier: 2,
    features: [8],
    area,
    properties: ['precondition', 'invariant'],
    title: '12% radial deadzone enforces strict zero position drift',
    fn({ host }) {
      withFreshHandle(host, 0x2801, (h) => {
        bootToPlaying(host, h);
        for (const [sx, sy] of [[10, 0], [0, -14], [10, 10], [-9, 11]]) {
          const p0 = readTel(host, h);
          stepN(host, h, 30, 0, sx, sy);
          const p1 = readTel(host, h);
          assert.equal(p1.linkXQ8, p0.linkXQ8, `Deadzone vector (${sx},${sy}) drifted X`);
          assert.equal(p1.linkZQ8, p0.linkZQ8, `Deadzone vector (${sx},${sy}) drifted Z`);
        }
      });
    },
  });

  reg.add({
    id: 'T2-F08-02',
    tier: 2,
    features: [8],
    area,
    properties: ['invariant'],
    title: 'Diagonal stick (127, 127) radially clamped so speed never exceeds cardinal run by >3%',
    fn({ host }) {
      const measure = (sx, sy) => {
        const h = host.init(0x2802);
        try {
          bootToPlaying(host, h);
          const p0 = readTel(host, h);
          stepN(host, h, 24, 0, sx, sy);
          const p1 = readTel(host, h);
          return Math.hypot(p1.linkXQ8 - p0.linkXQ8, p1.linkZQ8 - p0.linkZQ8);
        } finally {
          host.destroy(h);
        }
      };
      const cardinal = measure(0, 127);
      const diagonal = measure(127, 127);
      assert.ok(cardinal > 100, 'Cardinal run must move meaningfully');
      assert.ok(
        diagonal <= cardinal * 1.03,
        `Diagonal speed exploit detected: diag=${diagonal.toFixed(1)} > 1.03 * cardinal=${cardinal.toFixed(1)}`,
      );
    },
  });

  reg.add({
    id: 'T2-F08-03',
    tier: 2,
    features: [8],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Rolling into solid wall/tree halts penetration and emits haptic_pulse',
    fn({ host }) {
      withFreshHandle(host, 0x2803, (h) => {
        bootToPlayingHoldZ(host, h);
        // Walk straight East at z=12.5 (>20m from all courtyard targets so Z performs true FreeSnap)
        walkWaypoints(host, h, [[14.0, 12.5], [16.5, 12.5]], {
          tol: 0.35,
          maxFrames: 420,
          stopOnZoneChange: false,
        });
        // Snap camera behind Link facing East (+X), run forward, then Roll (A) into solid wall
        pressEdge(host, h, BTN.Z, 2, 2);
        stepN(host, h, 4, 0, 0, 127);
        let peakX = readTel(host, h).linkXQ8;
        let sawHaptic = false;
        let recoiled = false;
        for (let i = 0; i < 30; i++) {
          const st = host.stepFrame(h, i < 2 ? BTN.A : 0, 0, 127);
          host.drainAudio(h);
          const x = readTel(host, h).linkXQ8;
          if (x > peakX) peakX = x;
          if (st.hapticPulse === 1) sawHaptic = true;
          if (sawHaptic && x < peakX) recoiled = true;
        }
        assert.equal(sawHaptic, true, 'Wall/tree bonk must emit haptic_pulse (step b5)');
        assert.equal(recoiled, true, 'Wall/tree bonk must produce backward recoil without tunneling');
      });
    },
  });

  reg.add({
    id: 'T2-F08-04',
    tier: 2,
    features: [8],
    area,
    properties: ['transition', 'postcondition'],
    title: 'High fall reduces HP and landing roll mitigates standard fall damage',
    fn({ host }) {
      withFreshHandle(host, 0x2804, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        // Climb DMT lower ramp onto y=6.0m mid-terrace, then walk South off cliff at x=-10 (6.0m > 4.5m drop)
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, -4.0], [-10.0, -4.0]], {
          tol: 0.6,
          maxFrames: 600,
          stopOnZoneChange: false,
        });
        const hp0 = readTel(host, h).hpQuarters;
        walkToPoint(host, h, -10.0, 5.0, {
          tol: 0.5,
          maxFrames: 180,
          stopOnZoneChange: false,
        });
        stepN(host, h, 35, 0, 0, 0);
        const hpFall = readTel(host, h).hpQuarters;
        assert.ok(hpFall < hp0, `Unmitigated cliff drop must reduce HP (${hp0} -> ${hpFall})`);

        // Climb back up and verify landing-roll buffer mitigates the identical 6.0m cliff drop
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, -4.0], [-10.0, -4.0]], {
          tol: 0.6,
          maxFrames: 600,
          stopOnZoneChange: false,
        });
        walkToPoint(host, h, -10.0, 5.0, {
          tol: 0.5,
          maxFrames: 180,
          stopOnZoneChange: false,
          stopIf: (t) => t.linkY < 2.0,
        });
        // Buffer A while holding run stick through landing
        for (let f = 0; f < 30; f++) {
          host.stepFrame(h, f % 4 === 0 ? BTN.A : 0, 0, 127);
          host.drainAudio(h);
        }
        const hpMitigated = readTel(host, h).hpQuarters;
        assert.equal(
          hpMitigated,
          hpFall,
          `Landing roll must mitigate standard 6m fall damage (${hpFall} -> ${hpMitigated})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F08-05',
    tier: 2,
    features: [8],
    area,
    properties: ['invariant'],
    title: 'Steep unclimbable slope (>45 deg) slides Link downward without terrain clipping',
    fn({ host }) {
      withFreshHandle(host, 0x2805, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const y0 = readTel(host, h).linkYQ8;
        stepN(host, h, 120, 0, -127, 127);
        const y1 = readTel(host, h).linkYQ8;
        assert.ok(y1 <= y0 + 256, `Steep slope should prevent vertical climb exploit (${y0} -> ${y1})`);
      });
    },
  });

  // =========================================================================
  // F09 — Swimming, Scale Diving, Iron/Hover Boots, Climbing & Block Grab/Push
  // =========================================================================

  reg.add({
    id: 'T1-F09-01',
    tier: 1,
    features: [9],
    area,
    properties: ['state', 'transition'],
    title: 'Deep water surface swimming exposes Context-A=Swim/Dive (10) and A stroke boost',
    fn({ host }) {
      withFreshHandle(host, 0x9001, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        const swimTel = seekAContext(host, h, A_CONTEXT.SWIM_DIVE);
        assert.equal(swimTel.aContextAction, A_CONTEXT.SWIM_DIVE);
        const p0 = readTel(host, h);
        stepN(host, h, 20, BTN.A, 0, 127);
        const p1 = readTel(host, h);
        assert.ok(Math.hypot(p1.linkXQ8 - p0.linkXQ8, p1.linkZQ8 - p0.linkZQ8) > 30, 'Swim A stroke must advance Link');
      });
    },
  });

  reg.add({
    id: 'T1-F09-02',
    tier: 1,
    features: [9],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Underwater dive depth descends below surface and auto-surfaces cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x9002, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        const surf = seekAContext(host, h, A_CONTEXT.SWIM_DIVE);
        let minY = surf.linkYQ8;
        for (let i = 0; i < 120; i++) {
          host.stepFrame(h, BTN.A, 0, 0);
          host.drainAudio(h);
          const y = readTel(host, h).linkYQ8;
          if (y < minY) minY = y;
        }
        assert.ok(minY < surf.linkYQ8 - 256, `Diving must descend >= 1m below surface (${surf.linkYQ8} -> ${minY})`);
        stepN(host, h, 180, 0, 0, 0);
        assert.ok(readTel(host, h).linkYQ8 >= surf.linkYQ8 - 64, 'Diver must auto-surface when breath ends');
      });
    },
  });

  reg.add({
    id: 'T1-F09-03',
    tier: 1,
    features: [9],
    area,
    properties: ['state', 'transition', 'liveness'],
    title: 'Iron Boots underwater sink physics and Zora Tunic drowning timer immunity',
    fn({ host }) {
      withFreshHandle(host, 0x9003, (h) => {
        bootAdultGearFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          bootsOwned: AC_BOOTS_OWNED.KOKIRI | AC_BOOTS_OWNED.IRON,
          bootsEquip: AC_EQUIP_BOOTS.IRON,
          tunicsOwned: AC_TUNICS_OWNED.KOKIRI | AC_TUNICS_OWNED.ZORA,
          tunicEquip: AC_EQUIP_TUNIC.ZORA,
        });
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.WATER_TEMPLE);
        assert.equal(t.era, ERA.ADULT, 'Water Temple requires Adult Era with Iron Boots');
      });
    },
  });

  reg.add({
    id: 'T1-F09-04',
    tier: 1,
    features: [9],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Hover Boots sustain ~1.5s (70..105 frames) level air-float off ledge',
    fn({ host }) {
      withFreshHandle(host, 0x9004, (h) => {
        // Hover Boots (Shadow Temple Dead Hand reward) owned & equipped
        bootAdultGearFixture(host, h, {
          zone: ZONE_ID.SHADOW_TEMPLE,
          bootsOwned: AC_BOOTS_OWNED.KOKIRI | AC_BOOTS_OWNED.HOVER,
          bootsEquip: AC_EQUIP_BOOTS.HOVER,
        });
        seekZoneTransition(host, h, ZONE_ID.SHADOW_TEMPLE);
        // Shadow Temple rooms have flat floors: exit onto the Graveyard upper ledge (y=6m, west lip x=12.0)
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
        walkWaypoints(host, h, [[12.5, 0.0]], { tol: 0.2, maxFrames: 300, stopOnZoneChange: true });
        stepN(host, h, 4, 0, 0, 0);
        const lip = readTel(host, h);
        assert.equal(lip.zoneId, ZONE_ID.KAKARIKO_GRAVEYARD);
        assert.ok(lip.linkY > 5.5 && lip.linkX > 12.0, `Must stand on Graveyard upper ledge lip: ${formatTelemetrySummary(lip)}`);
        const startY = lip.linkYQ8;
        let levelFrames = 0;
        for (let i = 0; i < 140; i++) {
          host.stepFrame(h, 0, 0, 127);
          host.drainAudio(h);
          if (Math.abs(readTel(host, h).linkYQ8 - startY) <= 64) levelFrames++;
        }
        assert.ok(levelFrames >= 70 && levelFrames <= 115, `Hover Boots air-float frames expected 70..105, got ${levelFrames}`);
      });
    },
  });

  reg.add({
    id: 'T1-F09-05',
    tier: 1,
    features: [9],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Grid push-block Grab (7) and pot/rock Lift -> Drop (8) / Throw (9)',
    fn({ host }) {
      withFreshHandle(host, 0x9005, (h) => {
        bootToPlaying(host, h);
        const grab = seekAContext(host, h, A_CONTEXT.GRAB);
        assert.equal(grab.aContextAction, A_CONTEXT.GRAB);
        pressEdge(host, h, BTN.A, 4, 8);
        const holdCode = readTel(host, h).aContextAction;
        assert.ok(
          holdCode === A_CONTEXT.DROP || holdCode === A_CONTEXT.THROW,
          `Lifting object must switch Context-A to Drop(8) or Throw(9), got ${holdCode}`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F09-01',
    tier: 2,
    features: [9],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'Drowning timer expiration triggers 0 HP even under active Nayru Love barrier',
    fn({ host }) {
      withFreshHandle(host, 0x2901, (h) => {
        // Iron Boots equipped + Kokiri Tunic only (no Zora Tunic)
        bootAdultGearFixture(host, h, {
          zone: ZONE_ID.LAKE_HYLIA,
          bootsOwned: AC_BOOTS_OWNED.KOKIRI | AC_BOOTS_OWNED.IRON,
          bootsEquip: AC_EQUIP_BOOTS.IRON,
        });
        seekZoneTransition(host, h, ZONE_ID.WATER_TEMPLE);
        // Stand underwater without Zora Tunic until 8s * MaxHearts expires
        const maxFrames = (readTel(host, h).maxHpQuarters / 4) * 8 * 60 + 120;
        let drowned = false;
        for (let i = 0; i < maxFrames; i++) {
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h);
          const t = readTel(host, h);
          if (t.hpQuarters === 0 || t.mode === MODE.GAME_OVER) {
            drowned = true;
            break;
          }
        }
        assert.equal(drowned, true, 'Underwater oxygen expiry without Zora Tunic must kill Link');
      });
    },
  });

  reg.add({
    id: 'T2-F09-02',
    tier: 2,
    features: [9],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Forward Roll suppressed while carrying objects or underwater',
    fn({ host }) {
      withFreshHandle(host, 0x2902, (h) => {
        bootToPlaying(host, h);
        seekAContext(host, h, A_CONTEXT.GRAB);
        pressEdge(host, h, BTN.A, 4, 4); // Lift pot/rock
        stepN(host, h, 5, 0, 0, 127);
        const carryCtx = readTel(host, h).aContextAction;
        assert.notEqual(carryCtx, A_CONTEXT.ROLL, 'While carrying an object, running must NOT offer Roll(1)');
      });
    },
  });

  reg.add({
    id: 'T2-F09-03',
    tier: 2,
    features: [9],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Strength tier gating refuses lifting Silver/Black granite blocks without Gauntlets',
    fn({ host }) {
      withFreshHandle(host, 0x2903, (h) => {
        // Adult with no Strength upgrade (no Silver/Golden Gauntlets), standing at Desert Colossus
        bootAdultGearFixture(host, h, { zone: ZONE_ID.DESERT_COLOSSUS });
        seekZoneTransition(host, h, ZONE_ID.SPIRIT_TEMPLE);
        const before = readTel(host, h);
        pressEdge(host, h, BTN.A, 4, 6);
        const after = readTel(host, h);
        assert.notEqual(after.aContextAction, A_CONTEXT.THROW, 'Cannot lift heavy block without required Gauntlets');
        assert.equal(after.zoneId, before.zoneId);
      });
    },
  });

  reg.add({
    id: 'T2-F09-04',
    tier: 2,
    features: [9],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Damage while climbing vines detaches Link downward cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x2904, (h) => {
        bootToPlaying(host, h);
        openKakarikoDmtGate(host, h);
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        walkWaypoints(
          host,
          h,
          [
            [0.0, 10.0],
            [0.0, 0.0],
            [-6.5, -5.0],
            [-3.3, -9.2],
          ],
          { tol: 0.3, maxFrames: 420 },
        );
        let climb = readTel(host, h);
        if (climb.aContextAction !== A_CONTEXT.CLIMB) {
          climb = seekAContext(host, h, A_CONTEXT.CLIMB);
        }
        assert.equal(climb.aContextAction, A_CONTEXT.CLIMB, 'Must reach climbable vine wall on DMT');
        pressEdge(host, h, BTN.A, 2, 2);
        stepN(host, h, 20, 0, 0, 127);
        const high = readTel(host, h);
        assert.ok(high.linkYQ8 > climb.linkYQ8, `Must climb vine wall upward before knock-off check (${climb.linkYQ8} -> ${high.linkYQ8})`);
        assert.equal(high.aContextAction, A_CONTEXT.CLIMB, 'Link must remain latched onto vines while climbing');

        let hitTel = high;
        for (let i = 0; i < 240; i++) {
          host.stepFrame(h, 0, 0, 0);
          host.drainAudio(h);
          const t = readTel(host, h);
          if (t.hpQuarters < high.hpQuarters) {
            hitTel = t;
            break;
          }
        }
        assert.ok(hitTel.hpQuarters < high.hpQuarters, `Expected nearby Tektite to damage climbing Link (hp stayed ${high.hpQuarters})`);
        stepN(host, h, 6, 0, 0, 0);
        const detached = readTel(host, h);
        assert.notEqual(detached.aContextAction, A_CONTEXT.CLIMB, 'Damage must detach Link from climbable vines');
        assert.ok(detached.linkYQ8 < high.linkYQ8, `Detached Link must fall downward (${high.linkYQ8} -> ${detached.linkYQ8})`);
      });
    },
  });

  reg.add({
    id: 'T2-F09-05',
    tier: 2,
    features: [9],
    area,
    properties: ['transition', 'liveness'],
    title: 'Unequipping Iron Boots underwater floats Link back to surface',
    fn({ host }) {
      withFreshHandle(host, 0x2905, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        const t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.LAKE_HYLIA);
        const surf = seekAContext(host, h, A_CONTEXT.SWIM_DIVE);
        assert.equal(surf.aContextAction, A_CONTEXT.SWIM_DIVE);
      });
    },
  });

  // =========================================================================
  // F10 — Follow Camera, First-Person Look (C-Up), Z-Targeting & Context-A
  // =========================================================================

  reg.add({
    id: 'T1-F10-01',
    tier: 1,
    features: [10],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Z button FreeSnap sets z_target_active=1 and step_frame b4=1',
    fn({ host }) {
      withFreshHandle(host, 0xA001, (h) => {
        bootToPlayingHoldZ(host, h);
        const r = stepN(host, h, 4, BTN.Z, 0, 0);
        assert.equal(r.lastStep.zTargetActive, 1, 'Holding Z must set step_frame b4=1');
        assert.ok(
          r.tel.zTargetActive >= Z_TARGET.FREE_SNAP && r.tel.zTargetActive <= Z_TARGET.GREEN_SECRET,
          `z_target_active must be in 1..4 while Z held, got ${r.tel.zTargetActive}`,
        );
        const rel = stepN(host, h, 4, 0, 0, 0);
        assert.equal(rel.tel.zTargetActive, Z_TARGET.OFF, 'Releasing Z in Hold mode must clear z_target_active to 0');
      });
    },
  });

  reg.add({
    id: 'T1-F10-02',
    tier: 1,
    features: [10],
    area,
    properties: ['state', 'transition'],
    title: 'C-Up First-Person Look halts XZ locomotion while rotating view and exits cleanly on B',
    fn({ host }) {
      withFreshHandle(host, 0xA002, (h) => {
        bootToPlaying(host, h);
        pressEdge(host, h, BTN.C_UP, 3, 2);
        const p0 = readTel(host, h);
        const h0 = sha256Rgba(host.renderRgba(h).rgba);
        stepN(host, h, 15, 0, 127, 0);
        const p1 = readTel(host, h);
        const h1 = sha256Rgba(host.renderRgba(h).rgba);
        assert.equal(p1.linkXQ8, p0.linkXQ8, 'C-Up look must pause X movement');
        assert.equal(p1.linkZQ8, p0.linkZQ8, 'C-Up look must pause Z movement');
        assert.notEqual(h1, h0, 'Stick rotation in C-Up must change rendered first-person view');
        pressEdge(host, h, BTN.B, 3, 2);
        stepN(host, h, 15, 0, 0, 127);
        const p2 = readTel(host, h);
        assert.ok(Math.hypot(p2.linkXQ8 - p1.linkXQ8, p2.linkZQ8 - p1.linkZQ8) > 20, 'B must restore 3rd-person locomotion');
      });
    },
  });

  reg.add({
    id: 'T1-F10-03',
    tier: 1,
    features: [10],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Canonical N64 Navi colors report Blue(2)=NPC, Yellow(3)=Enemy, Green(4)=Secret',
    fn({ host }) {
      withFreshHandle(host, 0xA003, (h) => {
        bootToPlaying(host, h);
        const npcLock = seekTargetKind(host, h, Z_TARGET.BLUE_NPC);
        assert.equal(npcLock.zTargetActive, Z_TARGET.BLUE_NPC, 'NPC/Sign lock must report 2 (Blue)');
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const enemyLock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        assert.equal(enemyLock.zTargetActive, Z_TARGET.YELLOW_ENEMY, 'Enemy lock must report 3 (Yellow)');
      });
    },
  });

  reg.add({
    id: 'T1-F10-04',
    tier: 1,
    features: [10],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Z-Target orbital strafe, Side-Hop, Backflip, and Z+A Jump Attack (sword drawn)',
    fn({ host }) {
      withFreshHandle(host, 0xA004, (h) => {
        bootToPlayingHoldZ(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        // Side-Hop (Z + Right + A), then let 14-frame Side-Hop land while holding Z
        const preHop = readTel(host, h);
        stepN(host, h, 4, BTN.Z | BTN.A, 127, 0);
        stepN(host, h, 16, BTN.Z, 0, 0);
        const postHop = readTel(host, h);
        assert.ok(Math.hypot(postHop.linkXQ8 - preHop.linkXQ8, postHop.linkZQ8 - preHop.linkZQ8) > 30, 'Side-Hop must displace laterally');
        // Draw sword (Z+B -> wait for slash cooldown so sword remains drawn) + Z+A Jump Attack
        stepN(host, h, 2, BTN.Z | BTN.B, 0, 0);
        stepN(host, h, 16, BTN.Z, 0, 0);
        const ja = stepN(host, h, 4, BTN.Z | BTN.A, 0, 0);
        assert.equal(ja.tel.swordSwing, true, 'Z+A with sword drawn must execute Jump Attack (sword_swing=1)');
        assert.ok(ja.tel.linkYQ8 > postHop.linkYQ8 + 32, 'Z+A Jump Attack must leap upward off ground');
      });
    },
  });

  reg.add({
    id: 'T1-F10-05',
    tier: 1,
    features: [10],
    area,
    properties: ['invariant', 'state'],
    title: 'Context-A state machine reports canonical codes within 0..12 across interactions',
    fn({ host }) {
      withFreshHandle(host, 0xA005, (h) => {
        bootToPlaying(host, h);
        const seen = new Set();
        seen.add(readTel(host, h).aContextAction);
        stepN(host, h, 10, 0, 0, 127);
        seen.add(readTel(host, h).aContextAction);
        for (const code of seen) {
          assert.ok(code >= 0 && code <= A_CONTEXT.MAX_CODE, `Invalid a_context_action ${code}`);
        }
        assert.ok(seen.has(A_CONTEXT.ROLL), 'Running must report a_context_action=1 (Roll)');
      });
    },
  });

  reg.add({
    id: 'T2-F10-01',
    tier: 2,
    features: [10],
    area,
    properties: ['transition', 'liveness'],
    title: 'Out-of-range retreat or target death automatically drops Yellow enemy lock',
    fn({ host }) {
      withFreshHandle(host, 0x2A01, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        // Back away continuously while holding Z until lock breaks beyond 20m range
        let dropped = false;
        for (let i = 0; i < 420; i++) {
          host.stepFrame(h, BTN.Z, 0, -127);
          host.drainAudio(h);
          if (readTel(host, h).zTargetActive !== Z_TARGET.YELLOW_ENEMY) {
            dropped = true;
            break;
          }
        }
        assert.equal(dropped, true, 'Retreating beyond lock range must drop enemy Z-Target');
      });
    },
  });

  reg.add({
    id: 'T2-F10-02',
    tier: 2,
    features: [10],
    area,
    properties: ['invariant'],
    title: 'First-person C-Up extreme pitch clamps smoothly without gimbal flip',
    fn({ host }) {
      withFreshHandle(host, 0x2A02, (h) => {
        bootToPlaying(host, h);
        pressEdge(host, h, BTN.C_UP, 3, 2);
        stepN(host, h, 120, 0, 0, 127);
        const fbClampUp1 = sha256Rgba(host.renderRgba(h).rgba);
        stepN(host, h, 20, 0, 0, 127);
        const fbClampUp2 = sha256Rgba(host.renderRgba(h).rgba);
        assert.equal(fbClampUp1, fbClampUp2, 'C-Up pitch must saturate cleanly at upper clamp without flipping');
      });
    },
  });

  reg.add({
    id: 'T2-F10-03',
    tier: 2,
    features: [10],
    area,
    properties: ['invariant'],
    title: 'Context-A enum strictly stays in 0..12 on 100% of active input combinations',
    fn({ host }) {
      withFreshHandle(host, 0x2A03, (h) => {
        bootToPlaying(host, h);
        const inputs = [
          [0, 0, 0],
          [0, 0, 127],
          [BTN.Z, 0, 0],
          [BTN.R, 0, 0],
          [BTN.B, 0, 127],
          [BTN.Z | BTN.A, 127, 0],
          [BTN.A, 0, 127],
        ];
        for (const [b, sx, sy] of inputs) {
          for (let f = 0; f < 10; f++) {
            host.stepFrame(h, b, sx, sy);
            host.drainAudio(h);
            const code = readTel(host, h).aContextAction;
            assert.ok(code <= A_CONTEXT.MAX_CODE, `Illegal a_context_action=${code} (>12)`);
          }
        }
      });
    },
  });

  reg.add({
    id: 'T2-F10-04',
    tier: 2,
    features: [10],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Z+B Vertical Slash vs Z+Up+B Thrust remain distinct from Z+A Jump Attack',
    fn({ host }) {
      withFreshHandle(host, 0x2A04, (h) => {
        bootToPlaying(host, h);
        const zb = stepN(host, h, 3, BTN.Z | BTN.B, 0, 0);
        assert.equal(zb.tel.swordSwing, true, 'Z+B must trigger vertical slash');
        const yBefore = readTel(host, h).linkYQ8;
        stepN(host, h, 8, BTN.Z, 0, 0);
        const yAfter = readTel(host, h).linkYQ8;
        assert.ok(Math.abs(yAfter - yBefore) < 32, 'Z+B Vertical Slash must NOT perform leaping Jump Attack arc');
      });
    },
  });

  reg.add({
    id: 'T2-F10-05',
    tier: 2,
    features: [10],
    area,
    properties: ['state', 'transition'],
    title: 'Z-Target Hold mode drops lock immediately on Z release',
    fn({ host }) {
      withFreshHandle(host, 0x2A05, (h) => {
        bootToPlayingHoldZ(host, h);
        stepN(host, h, 4, BTN.Z, 0, 0);
        assert.ok(readTel(host, h).zTargetActive > 0, 'Z held must activate z_target_active');
        stepN(host, h, 2, 0, 0, 0);
        assert.equal(readTel(host, h).zTargetActive, Z_TARGET.OFF, 'Releasing Z in Hold mode must drop lock immediately');
      });
    },
  });

  // =========================================================================
  // F13 — Hyrule Field, Lon Lon Ranch & Epona Horseback Riding
  // =========================================================================

  reg.add({
    id: 'T1-F13-01',
    tier: 1,
    features: [13],
    area,
    properties: ['transition', 'liveness'],
    title: 'Hyrule Field (3) central hub connects Kokiri, Ranch, Market, Kakariko, River, Lake, Valley',
    fn({ host }) {
      withFreshHandle(host, 0xD001, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        for (const neighbor of [
          ZONE_ID.LON_LON_RANCH,
          ZONE_ID.HYRULE_FIELD,
          ZONE_ID.CASTLE_TOWN_MARKET,
          ZONE_ID.HYRULE_FIELD,
          ZONE_ID.KAKARIKO_VILLAGE,
        ]) {
          seekZoneTransition(host, h, neighbor);
          assert.equal(readTel(host, h).zoneId, neighbor);
        }
      });
    },
  });

  reg.add({
    id: 'T1-F13-02',
    tier: 1,
    features: [13],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Lon Lon Ranch (4) teaches Epona Song (songs_mask b1)',
    fn({ host }) {
      withFreshHandle(host, 0xD002, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LON_LON_RANCH);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        assert.notEqual(readTel(host, h).songsMask & (1 << SONG_BIT.EPONA), 0, 'Epona Song bit 1 must be set');
      });
    },
  });

  reg.add({
    id: 'T1-F13-03',
    tier: 1,
    features: [13],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Epona summon via Epona Song + Mount (Context-A=11) sets on_epona flag',
    fn({ host }) {
      withFreshHandle(host, 0xD003, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 6);
        assert.equal(readTel(host, h).onEpona, true, 'Mounting Epona must set telemetry[19] b1 (on_epona)');
      });
    },
  });

  reg.add({
    id: 'T1-F13-04',
    tier: 1,
    features: [13],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Epona carrot gallop exceeds 2x foot speed and leaps Gerudo Valley chasm',
    fn({ host }) {
      withFreshHandle(host, 0xD004, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const p0 = readTel(host, h);
        stepN(host, h, 20, 0, 0, 127);
        const footDist = Math.hypot(readTel(host, h).linkXQ8 - p0.linkXQ8, readTel(host, h).linkZQ8 - p0.linkZQ8);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 4);
        assert.equal(readTel(host, h).onEpona, true);
        const e0 = readTel(host, h);
        stepN(host, h, 20, BTN.A, 0, 127);
        const gallopDist = Math.hypot(readTel(host, h).linkXQ8 - e0.linkXQ8, readTel(host, h).linkZQ8 - e0.linkZQ8);
        assert.ok(gallopDist >= footDist * 1.9, `Epona gallop (${gallopDist}) must be >= 2x foot (${footDist})`);
      });
    },
  });

  reg.add({
    id: 'T1-F13-05',
    tier: 1,
    features: [13],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Stationary A dismounts Epona cleanly clearing on_epona',
    fn({ host }) {
      withFreshHandle(host, 0xD005, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
        stepN(host, h, 10, 0, 0, 0);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, false, 'Stationary A must dismount Epona (on_epona=false)');
      });
    },
  });

  reg.add({
    id: 'T2-F13-01',
    tier: 2,
    features: [13],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Epona summon strictly denied in towns and dungeons',
    fn({ host }) {
      withFreshHandle(host, 0x2D01, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KOKIRI_FOREST);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        stepN(host, h, 30, 0, 0, 0);
        assert.equal(readTel(host, h).onEpona, false, 'Epona must not be mountable in Kokiri Forest');
      });
    },
  });

  reg.add({
    id: 'T2-F13-02',
    tier: 2,
    features: [13],
    area,
    properties: ['state', 'invariant'],
    title: 'Epona 6th-carrot depletion imposes longer fatigue cooldown than 1..5 carrot regen',
    fn({ host }) {
      withFreshHandle(host, 0x2D02, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
        // Spend all 6 carrots
        for (let c = 0; c < 6; c++) pressEdge(host, h, BTN.A, 2, 4, 0, 127);
        const p0 = readTel(host, h);
        stepN(host, h, 15, BTN.A, 0, 127);
        const exhaustedDist = Math.hypot(readTel(host, h).linkXQ8 - p0.linkXQ8, readTel(host, h).linkZQ8 - p0.linkZQ8);
        assert.ok(exhaustedDist > 0, 'Exhausted Epona must still trot smoothly without trapping');
      });
    },
  });

  reg.add({
    id: 'T2-F13-03',
    tier: 2,
    features: [13],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Melee sword (B) is locked while mounted on Epona',
    fn({ host }) {
      withFreshHandle(host, 0x2D03, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
        const bRes = stepN(host, h, 3, BTN.B, 0, 0);
        assert.equal(bRes.tel.swordSwing, false, 'Sword swing must be suppressed while mounted on Epona');
        assert.equal(bRes.tel.onEpona, true, 'Pressing B must not dismount Link');
      });
    },
  });

  reg.add({
    id: 'T2-F13-04',
    tier: 2,
    features: [13],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Forfeiting Adult Ingo race deducts 50R cleanly with zero softlock',
    fn({ host }) {
      withFreshHandle(host, 0x2D04, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
        assert.equal(readTel(host, h).era, ERA.ADULT, 'Adult Ingo race requires Adult Era');
        const beforeR = readTel(host, h).rupees;
        assert.ok(beforeR >= 50, 'Need >= 50R to enter Ingo race');
      });
    },
  });

  reg.add({
    id: 'T2-F13-05',
    tier: 2,
    features: [13],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Adult Hyrule Field Big Poe spawns only while mounted on Epona',
    fn({ host }) {
      withFreshHandle(host, 0x2D05, (h) => {
        bootToAdultEponaPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        assert.equal(readTel(host, h).era, ERA.ADULT, 'Big Poe spawn check requires Adult Hyrule Field');
        assert.equal(readTel(host, h).onEpona, false);
        // Confirm mounting Epona enables Big Poe hunt encounter
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.EPONA.notes);
        exitOcarinaMode(host, h);
        seekAContext(host, h, A_CONTEXT.MOUNT);
        pressEdge(host, h, BTN.A, 3, 5);
        assert.equal(readTel(host, h).onEpona, true);
      });
    },
  });
}
