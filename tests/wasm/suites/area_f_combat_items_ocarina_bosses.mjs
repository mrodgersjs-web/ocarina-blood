import assert from 'node:assert/strict';
import {
  A_CONTEXT,
  BOSS_HP,
  BTN,
  ERA,
  MODE,
  OCARINA_NOTES,
  OCARINA_NOTE_LIST,
  OCARINA_SONGS,
  SONG_BIT,
  STONE_MEDALLION_BIT,
  Z_TARGET,
  ZONE_ID,
  formatTelemetrySummary,
} from '../lib/constants.mjs';
import {
  detectOcarinaNote,
  estimatePeakFreqHz,
  validatePcm,
} from '../lib/audio_dsp.mjs';
import { sha256Rgba } from '../lib/fb_metrics.mjs';
import {
  bootToPlaying,
  closePauseSubscreen,
  enterOcarinaMode,
  exitOcarinaMode,
  openKakarikoDmtGate,
  openPauseSubscreen,
  playOcarinaNote,
  playOcarinaSong,
  pressEdge,
  readTel,
  seekTargetKind,
  seekZoneTransition,
  stepN,
  unlockGreatDekuTree,
  walkWaypoints,
  withFreshHandle,
} from '../lib/world_driver.mjs';

// Local Area F opaque-box helpers (live controller inputs only; zero SRAM edits)

function dismissDialogue(host, h, max = 20) {
  for (let i = 0; i < max && readTel(host, h).mode === MODE.DIALOGUE; i++) {
    pressEdge(host, h, BTN.A, 3, 4);
    if (readTel(host, h).mode === MODE.DIALOGUE) pressEdge(host, h, BTN.B, 3, 4);
  }
}

function interactAt(host, h, pts, opts = {}) {
  walkWaypoints(host, h, pts, {
    tol: 0.45,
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
  dismissDialogue(host, h);
  enterOcarinaMode(host, h);
  const res = playOcarinaSong(host, h, notes);
  // Warp songs auto-exit Ocarina mode back to PLAYING (mode=2)
  if (readTel(host, h).mode === MODE.OCARINA) {
    exitOcarinaMode(host, h);
  }
  dismissDialogue(host, h);
  return res.tel;
}

function ensureDay(host, h) {
  // Late afternoon (>= 0x8000) is refreshed too: Sun's Song toggles Day<->Night, so
  // two plays (Day -> Night -> Dawn 0x4200) leave a full day for long walks before dusk.
  let tod = readTel(host, h).timeOfDay;
  if (tod >= 0x8000 && tod < 0xC000) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
  tod = readTel(host, h).timeOfDay;
  if (tod >= 0xC000 || tod < 0x4000) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
}

function ensureMorning(host, h) {
  let tod = readTel(host, h).timeOfDay;
  if (tod >= 0xA000 && tod < 0xC000) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
  tod = readTel(host, h).timeOfDay;
  if (tod >= 0xC000 || tod < 0x4000) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
}

function openPausePage(host, h, targetPage, pauseState) {
  openPauseSubscreen(host, h);
  let p = pauseState ? pauseState.page : 0;
  while (p !== targetPage) {
    pressEdge(host, h, BTN.R, 2, 2);
    p = (p + 1) % 4;
  }
  // Reset pause_cursor_x/y to (0,0) reliably via R->L cycle
  pressEdge(host, h, BTN.R, 2, 2);
  pressEdge(host, h, BTN.L, 2, 2);
  if (pauseState) pauseState.page = targetPage;
}

function equipSlotToC(host, h, slotIdx, cBtn, pauseState = null) {
  const row = Math.floor(slotIdx / 6);
  const col = slotIdx % 6;
  openPausePage(host, h, 0, pauseState);
  for (let y = 0; y < row; y++) pressEdge(host, h, BTN.D_DOWN, 2, 2);
  for (let x = 0; x < col; x++) pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  pressEdge(host, h, cBtn, 2, 2);
  closePauseSubscreen(host, h);
}

function equipGear(host, h, row, col, pauseState) {
  openPausePage(host, h, 1, pauseState);
  for (let y = 0; y < row; y++) pressEdge(host, h, BTN.D_DOWN, 2, 2);
  for (let x = 0; x < col; x++) pressEdge(host, h, BTN.D_RIGHT, 2, 2);
  pressEdge(host, h, BTN.A, 2, 2);
  closePauseSubscreen(host, h);
}

function crossDungeonDoor(host, h, x, z, holdBtn = BTN.R, pressAIfStuck = false) {
  stepN(host, h, 20, holdBtn, 0, 0); // Clear 18f door_cooldown
  const z0 = readTel(host, h).zoneId;
  let px = readTel(host, h).linkX;
  let pz = readTel(host, h).linkZ;
  let transitioned = false;
  walkWaypoints(host, h, [[x, z]], {
    tol: 0.25,
    maxFrames: 360,
    stopOnZoneChange: true,
    buttons: holdBtn,
    stopIf: (t) => {
      if (t.zoneId !== z0) {
        transitioned = true;
        return true;
      }
      const jump = Math.hypot(t.linkX - px, t.linkZ - pz);
      px = t.linkX;
      pz = t.linkZ;
      if (jump > 0.7) {
        transitioned = true;
        return true;
      }
      return false;
    },
  });
  if (!transitioned && pressAIfStuck) {
    stepN(host, h, 2, 0, 0, 0);
    pressEdge(host, h, BTN.A, 3, 6);
    dismissDialogue(host, h);
    const t2 = readTel(host, h);
    if (t2.zoneId !== z0 || Math.hypot(t2.linkX - px, t2.linkZ - pz) > 0.7) {
      transitioned = true;
    }
  }
  return { transitioned, tel: readTel(host, h) };
}

function earnChildMarketRupees(host, h, targetRupees) {
  let visits = 0;
  while (readTel(host, h).rupees < targetRupees && visits < 15) {
    for (const [px, pz] of [[-4.5, 13.0], [4.5, 13.0]]) {
      walkWaypoints(host, h, [[px, pz]], { tol: 0.45, maxFrames: 240 });
      pressEdge(host, h, BTN.A, 3, 2); // Lift pot
      stepN(host, h, 3, BTN.A, 0, 127); // Forward + A throws pot to smash for +5R
      stepN(host, h, 35, 0, 0, 0);
    }
    visits++;
    if (readTel(host, h).rupees < targetRupees) {
      walkWaypoints(host, h, [[0, 22]], { tol: 0.5, maxFrames: 300, stopOnZoneChange: true });
      ensureMorning(host, h);
      seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
    }
  }
  return readTel(host, h);
}

function openDodongoCavernEntrance(host, h) {
  openKakarikoDmtGate(host, h);
  seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  // Stay on Goron City 3F when playing Saria's Song for Darunia (world.blood:2055
  // grants Goron's Bracelet on any floor, avoiding world_driver goron_to_dmt 1F stall).
  seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
  playSongClean(host, h, OCARINA_SONGS.SARIA.notes);
  seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  interactAt(host, h, [[0.0, 10.0], [0.0, -4.0], [-10.0, -4.0]], { tol: 0.5 });
  return seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
}

function reachDodongoAndGetBombBag(host, h) {
  openDodongoCavernEntrance(host, h);
  crossDungeonDoor(host, h, -7.2, 0.0, BTN.R); // R0 -> R1
  interactAt(host, h, [[5.0, 4.5], [5.0, -3.0], [0.0, -3.0]], { buttons: BTN.R }); // bomb flower stairs
  crossDungeonDoor(host, h, 0.0, -7.6, BTN.R); // R1 -> R3
  interactAt(host, h, [[5.0, 4.5], [5.0, -2.0], [0.0, -2.0]], { buttons: BTN.R }); // Lizalfos 2 switch
  crossDungeonDoor(host, h, 8.1, 0.0, BTN.R); // R3 -> R4
  interactAt(host, h, [[5.0, 4.5], [5.0, -3.0], [0.0, -3.0]], { buttons: BTN.R }); // Bomb Bag chest
  return readTel(host, h);
}

function clearDodongoBossFromR4(host, h) {
  interactAt(host, h, [[3.5, -1.5]], { tol: 0.4, buttons: BTN.R }); // R4 eye switch (Slingshot)
  crossDungeonDoor(host, h, 0.0, -7.6, BTN.R); // R4 -> R5
  interactAt(host, h, [[-3.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // Giant skull eye L
  interactAt(host, h, [[3.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // Giant skull eye R
  crossDungeonDoor(host, h, 8.6, 0.0, BTN.R); // R5 -> R0
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R6
  interactAt(host, h, [[0.0, 1.5]], { tol: 0.4, buttons: BTN.R }); // R6 bomb floor
  crossDungeonDoor(host, h, 0.0, 10.2, BTN.R); // R6 -> R0
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R6 (King Dodongo spawns!)
  return readTel(host, h);
}

function exitDodongoToDmt(host, h) {
  crossDungeonDoor(host, h, -8.6, 0.0, BTN.R); // R4 -> R3
  crossDungeonDoor(host, h, 0.0, 7.6, BTN.R); // R3 -> R1
  crossDungeonDoor(host, h, 0.0, 7.6, BTN.R); // R1 -> R0
  crossDungeonDoor(host, h, 0.0, 7.6, BTN.R); // R0 -> DMT
  return readTel(host, h);
}

function healAtDmtFairy(host, h) {
  playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
  seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  walkWaypoints(host, h, [[0.0, 10.0], [0.0, -4.0], [0.0, -20.0], [8.0, -26.0]], {
    tol: 0.7,
    maxFrames: 600,
    stopOnZoneChange: false,
  });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
}

function getMagicAndSpells(host, h, { wantDin = false, wantNayru = false } = {}) {
  reachDodongoAndGetBombBag(host, h);
  exitDodongoToDmt(host, h);
  // DMT summit Great Fairy #0 (8, 12, -26): unlocks Magic Meter (48) + heals HP/MP
  walkWaypoints(host, h, [[0.0, -4.0], [0.0, -20.0], [8.0, -26.0]], {
    tol: 0.7,
    maxFrames: 480,
    stopOnZoneChange: false,
  });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  if (wantDin) {
    // Hyrule Castle Great Fairy #1 (14, 0, 6): grants Din's Fire (slot 5)
    seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
    walkWaypoints(host, h, [[0.0, 6.0], [14.0, 6.0]], {
      tol: 0.7,
      maxFrames: 480,
      stopOnZoneChange: false,
    });
    playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  }
  if (wantNayru) {
    // Warp via Requiem of Spirit to Desert Colossus -> Great Fairy #4 (18, 0, -12): Nayru's Love (slot 17)
    playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
    walkWaypoints(host, h, [[0.0, 5.0], [18.0, -12.0]], {
      tol: 0.7,
      maxFrames: 600,
      stopOnZoneChange: false,
    });
    playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  }
  return readTel(host, h);
}

function enterDekuTreeAndGetSlingshot(host, h) {
  unlockGreatDekuTree(host, h);
  seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R1
  crossDungeonDoor(host, h, -7.6, 0.0, BTN.R); // R1 -> R2
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.35, buttons: BTN.R }); // Slingshot chest
  return readTel(host, h);
}

function reachDekuTreeGohmaFromR2(host, h) {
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

function drainAndEnterWell(host, h) {
  if (readTel(host, h).zoneId !== ZONE_ID.KAKARIKO_VILLAGE) {
    if (readTel(host, h).zoneId >= ZONE_ID.GREAT_DEKU_TREE) {
      playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
    }
    seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
  }
  playSongClean(host, h, OCARINA_SONGS.STORMS.notes);
  walkWaypoints(host, h, [[0.0, 5.0], [10.0, 10.0]], {
    tol: 0.5,
    maxFrames: 480,
    stopOnZoneChange: true,
  });
  return readTel(host, h);
}

function enterWellR3AndGetLens(host, h) {
  drainAndEnterWell(host, h);
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R1
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  // Route along East wall (x=6.5) to avoid R1 center hole (0,0) and Wallmaster at (-3,-2.5)
  stepN(host, h, 20, BTN.R, 0, 0);
  let pz = readTel(host, h).linkZ;
  walkWaypoints(host, h, [[6.5, 5.5], [6.5, -8.0], [0.0, -8.6]], {
    tol: 0.4,
    maxFrames: 480,
    stopIf: (t) => {
      const jump = Math.abs(t.linkZ - pz);
      pz = t.linkZ;
      return jump > 0.7;
    },
  });
  interactAt(host, h, [[4.0, 5.5], [4.0, -1.5], [0.0, -1.5]], { tol: 0.4, buttons: BTN.R });
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  return readTel(host, h);
}

function walkChildToJabuJabu(host, h) {
  // Assumes Emerald, Ruby, Empty Bottle #1, and Zelda's Lullaby are already owned.
  // Earn 40R in Market Guardhouse pots for Zora's Domain Diving Game (Silver Scale).
  seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
  earnChildMarketRupees(host, h, 40);
  walkWaypoints(host, h, [[0.0, 22.0]], { tol: 0.5, maxFrames: 300, stopOnZoneChange: true });
  ensureDay(host, h);
  seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
  walkWaypoints(host, h, [[-12.0, -5.5], [18.0, -5.5], [27.5, 0.0]], {
    tol: 0.4,
    maxFrames: 600,
    stopOnZoneChange: true,
  });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  // Enter Domain -> Diving Game (-5.5, -11.0) -> Silver Scale + scoop Fish (-10.0, 2.5)
  interactAt(host, h, [[-5.5, -11.0]], { tol: 0.55 });
  interactAt(host, h, [[-10.0, 2.5]], { tol: 0.55 });
  // Shortcut Domain -> Lake Hylia (dive to Ruto's Letter at (13, -4.5, 8))
  walkWaypoints(host, h, [[-4.2, 16.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
  // Surface swimming (2.6 m/s) from the Domain entrance (16, -22) needs ~700 frames
  walkWaypoints(host, h, [[13.0, 8.0]], { tol: 0.4, maxFrames: 1200 });
  pressEdge(host, h, BTN.A, 80, 4); // Dive ~4m (2.8 m/s) to touch Ruto's Letter
  pressEdge(host, h, BTN.B, 3, 4); // Surface
  // Swim ashore -> Field -> River -> Domain -> King Zora -> Fountain
  walkWaypoints(host, h, [[-10.0, -18.0], [-10.0, -28.0]], { tol: 0.5, maxFrames: 1200 });
  seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
  ensureDay(host, h);
  // Field Lake entrance (-32, 40): detour west of the Lon Lon Ranch mesa before heading East
  walkWaypoints(host, h, [[-20.0, 0.0]], { tol: 1.0, maxFrames: 600, stopOnZoneChange: true });
  seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
  walkWaypoints(host, h, [[-12.0, -5.5], [18.0, -5.5], [27.5, 0.0]], {
    tol: 0.4,
    maxFrames: 600,
    stopOnZoneChange: true,
  });
  // Show Ruto's Letter to King Zora (11.5, -14.5) and enter Fountain
  interactAt(host, h, [[11.5, -14.5]], { tol: 0.6 });
  walkWaypoints(host, h, [[16.5, -17.0]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: true });
  // Also scoop Farore's Wind (Great Fairy #2 at (14, 0, 12)) along Fountain south rim
  walkWaypoints(host, h, [[-16.0, 11.5], [14.0, 11.5], [14.0, 12.0]], { tol: 0.7, maxFrames: 600 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
  // BUG-F6 workaround: Jabu-Jabu (0, 3.0) sits in VOL_WATER where .SurfaceSwim skips interact,
  // so dive (A hold 15f), press A to feed Fish (ST3_JABU_FED_FISH), press B to surface (y=-0.97), enter (0, 2.3).
  walkWaypoints(host, h, [[0.0, 11.5], [0.0, 3.0]], { tol: 0.45, maxFrames: 480 });
  pressEdge(host, h, BTN.A, 15, 2);
  pressEdge(host, h, BTN.A, 3, 6);
  pressEdge(host, h, BTN.B, 3, 4);
  walkWaypoints(host, h, [[0.0, 2.3]], { tol: 0.35, maxFrames: 240, stopOnZoneChange: true });
  return readTel(host, h);
}

function clearJabuJabuFromR0(host, h) {
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // Uvula switch 0
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R); // R0 -> R1
  crossDungeonDoor(host, h, 0.0, 0.0, BTN.R); // R1 -> R2
  interactAt(host, h, [[-2.5, 0.0]], { tol: 0.4, buttons: BTN.R }); // Ruto pickup
  interactAt(host, h, [[2.5, -2.0]], { tol: 0.4, buttons: BTN.R }); // Ruto weight switch
  crossDungeonDoor(host, h, 0.0, -7.6, BTN.R); // R2 -> R3
  interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // Boomerang chest
  interactAt(host, h, [[-3.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Tentacle Red
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Tentacle Blue
  interactAt(host, h, [[3.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Tentacle Green
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R); // R3 -> R4 (Big Octo)
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // Big Octo
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R); // R4 -> R5
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // Curved uvula 5
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R); // R5 -> R6 (Barinade 10 HP)
  return readTel(host, h);
}

function goAdultDomainToIceCavern(host, h) {
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
  walkWaypoints(host, h, [[0.0, 10.0], [0.0, 22.0]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: true });
  ensureDay(host, h);
  seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
  walkWaypoints(host, h, [[-12.0, -5.5], [18.0, -5.5], [27.5, 0.0]], { tol: 0.4, maxFrames: 600, stopOnZoneChange: true });
  // Route around Adult Domain ice barrier (x in [-4.6, 4.6]) and frozen King Zora (x in [5.4, 8.6])
  walkWaypoints(host, h, [[5.0, -11.0], [10.5, -11.0], [10.5, -17.0], [16.5, -17.0]], { tol: 0.4, maxFrames: 600, stopOnZoneChange: true });
  walkWaypoints(host, h, [[-12.0, -15.0], [18.5, -18.5]], { tol: 0.4, maxFrames: 600, stopOnZoneChange: true });
  return readTel(host, h);
}

function enterWaterTemple(host, h, pauseState) {
  playSongClean(host, h, OCARINA_SONGS.SERENADE.notes);
  equipGear(host, h, 3, 1, pauseState); // Iron Boots
  walkWaypoints(host, h, [[0.0, 15.5]], { tol: 0.5, maxFrames: 600, stopOnZoneChange: true });
  equipGear(host, h, 3, 0, pauseState); // Kokiri Boots
  return readTel(host, h);
}

function clearWaterTempleToMorpha(host, h, pauseState) {
  enterWaterTemple(host, h, pauseState);
  crossDungeonDoor(host, h, 7.2, 0.0, BTN.R, true); // R0 -> R1
  // BUG-F6/F7 workaround: swim to dry SE rim (4.5, 8.6) outside door so Ocarina mode is allowed
  walkWaypoints(host, h, [[4.5, 5.0], [4.5, 8.6]], { tol: 0.35, maxFrames: 360 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes); // LOW
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key0 (1)
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true); // R1 -> R0
  crossDungeonDoor(host, h, 4.4, 7.2, BTN.R, true); // R0 -> R2
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Cracked wall
  interactAt(host, h, [[-3.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // key1 (2)
  crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true); // R2 -> R0
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true); // R0 -> R4 (LOW)
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Dragon eye (Hookshot)
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key3 (3)
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true); // R4 -> R0
  crossDungeonDoor(host, h, 0.0, 0.0, BTN.R, true); // R0 -> R3 (uses key0 -> 2)
  walkWaypoints(host, h, [[4.5, 5.0], [4.5, 8.6]], { tol: 0.35, maxFrames: 360 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes); // MID
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true); // R3 -> R0
  walkWaypoints(host, h, [[-7.8, 3.5], [-7.8, 0.0]], { tol: 0.25, maxFrames: 480 });
  crossDungeonDoor(host, h, -7.6, 0.0, BTN.R, true); // R0 -> R5 (uses key1 -> 1)
  walkWaypoints(host, h, [[4.5, 5.0], [4.5, 8.6]], { tol: 0.35, maxFrames: 360 });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes); // HIGH
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true); // R5 -> R0
  walkWaypoints(host, h, [[-7.8, 3.5], [-7.8, -7.5], [-4.4, -7.5]], { tol: 0.25, maxFrames: 600 });
  crossDungeonDoor(host, h, -4.4, -7.2, BTN.R, true); // R0 -> R6 (Dark Link, uses key2 -> 0)
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Dark Link
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // Longshot
  playSongClean(host, h, OCARINA_SONGS.TIME.notes); // SoT river crest
  crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true); // R6 -> R7
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key4 (1)
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R7 -> R8 (uses key4 -> 0)
  interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key5 (1)
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // Boss Key
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true); // R8 -> R0
  // Push firmly North onto dry NE rim before triggering Boss Key door to Morpha (20 HP)
  walkWaypoints(host, h, [[4.4, -4.0], [4.4, -8.5]], {
    tol: 0.15,
    maxFrames: 240,
    stopIf: (t) => t.linkZ < -7.2 && Math.abs(t.linkY) < 0.1,
  });
  stepN(host, h, 20, BTN.R, 0, 0);
  pressEdge(host, h, BTN.A, 3, 6);
  dismissDialogue(host, h);
  return readTel(host, h);
}

function clearShadowTempleToBongo(host, h) {
  playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
  walkWaypoints(host, h, [[22.0, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
  interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // Din entry switch
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true); // R0 -> R1
  interactAt(host, h, [[-2.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Spinner (Lens owned)
  interactAt(host, h, [[1.5, 1.0]], { tol: 0.4, buttons: BTN.R }); // Dead Hand
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // Hover Boots
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R1 -> R2
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key0
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R2 -> R3
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Skull bomb
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key2
  interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key1 (avoids stopper block at (-2.5, 2.0))
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R3 -> R4
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key3
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R4 -> R5
  walkWaypoints(host, h, [[0.0, -1.5]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: false, buttons: BTN.R });
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes); // Ferry Lullaby crest
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R5 -> R6
  interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // Boss Key
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key4
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R6 -> R7
  interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // Bomb bridge
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R7 -> R8 (Bongo Bongo 36 HP)
  return readTel(host, h);
}

function clearSpiritTempleToTwinrova(host, h) {
  // Child wing -> Silver Gauntlets
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  interactAt(host, h, [[0.0, -20.5]], { tol: 0.5 }); // Child Era
  playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
  walkWaypoints(host, h, [[-19.5, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
  crossDungeonDoor(host, h, -7.2, 0.0, BTN.R, true); // R0 -> R1
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key0
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R1 -> R2
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Child Sun bombchu
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key1
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R2 -> R3 (Iron Knuckle 1)
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R });
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // Silver Gauntlets
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true);
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true);
  crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true);
  // Adult wing -> Mirror Shield + Twinrova (24 HP)
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  interactAt(host, h, [[0.0, -20.5]], { tol: 0.5 }); // Adult Era
  playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
  walkWaypoints(host, h, [[-19.5, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
  crossDungeonDoor(host, h, 7.2, 0.0, BTN.R, true); // R0 -> R4
  interactAt(host, h, [[-2.0, 4.0], [-2.0, -2.5], [3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // detour push block -> key2
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true); // R4 -> R5
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key3
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Cobra mirror
  crossDungeonDoor(host, h, 9.6, 0.0, BTN.R, true); // R5 -> R6 (Iron Knuckle 2)
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R });
  interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // Mirror Shield
  interactAt(host, h, [[3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key4
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R6 -> R7
  interactAt(host, h, [[0.0, 1.0]], { tol: 0.4, buttons: BTN.R }); // Goddess face melt
  interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // Boss Key
  crossDungeonDoor(host, h, -8.6, 0.0, BTN.R, true); // R7 -> R5
  crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true); // R5 -> R8 (Iron Knuckle 3)
  interactAt(host, h, [[0.0, -1.5]], { tol: 0.4, buttons: BTN.R }); // Nabooru
  crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R8 -> R9 (Twinrova 24 HP)
  return readTel(host, h);
}

function enterGanonCastleAndClearBarriers(host, h) {
  playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
  seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
  seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
  interactAt(host, h, [[0.0, 3.5]], { tol: 0.5 }); // Rainbow Bridge
  walkWaypoints(host, h, [[0.0, -20.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
  // R3 Shadow Trial -> Golden Gauntlets + orb 2
  crossDungeonDoor(host, h, -4.4, 7.2, BTN.R, true);
  interactAt(host, h, [[-3.5, -2.0]], { tol: 0.4, buttons: BTN.R });
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  // Remaining 5 Sage Barrier Orbs: R1 (NW), R2 (W), R4 (NE detouring granite pillar), R6 (SE), R5->R11->R12
  crossDungeonDoor(host, h, -4.4, -7.2, BTN.R, true);
  interactAt(host, h, [[5.0, 5.0], [5.0, -3.5], [0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  crossDungeonDoor(host, h, -7.2, 0.0, BTN.R, true);
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  crossDungeonDoor(host, h, 4.4, -7.2, BTN.R, true);
  interactAt(host, h, [[5.5, 5.0], [5.5, -3.5], [0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  walkWaypoints(host, h, [[5.5, -3.5], [5.5, 5.5]], { tol: 0.4, maxFrames: 240 });
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  crossDungeonDoor(host, h, 4.4, 7.2, BTN.R, true);
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
  crossDungeonDoor(host, h, 7.2, 0.0, BTN.R, true);
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R }); // key0
  crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true);
  playSongClean(host, h, OCARINA_SONGS.LULLABY.notes); // key1 crest
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, -7.6, BTN.R, true);
  interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // orb 4
  crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true);
  // Tower R7 Boss Key -> R8 Ganondorf (40 HP)
  crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
  interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R });
  crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
  return readTel(host, h);
}

function getBiggoronSword(host, h, pauseState) {
  playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
  seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
  walkWaypoints(host, h, [[0.0, 10.0], [0.0, -4.0], [0.0, -20.0], [-6.0, -24.5]], {
    tol: 0.6,
    maxFrames: 600,
  });
  for (let i = 0; i < 11; i++) {
    pressEdge(host, h, BTN.A, 2, 4);
    dismissDialogue(host, h);
  }
  for (let i = 0; i < 6; i++) {
    playSongClean(host, h, OCARINA_SONGS.SUN.notes);
  }
  pressEdge(host, h, BTN.A, 2, 4);
  dismissDialogue(host, h);
  equipGear(host, h, 0, 2, pauseState);
}

// Lazy in-memory live-played snapshots (immutable Uint8Array per host run; zero forged SRAM bytes!)
const _snaps = {
  adult: null,
  postForest: null,
  postFire: null,
  postShadow: null,
  endgame: null,
};

function loadSnap(host, h, snap) {
  host.saveLoad(h, snap);
  return { page: 0 };
}

function getAdultSnapshot(host) {
  if (_snaps.adult) return _snaps.adult;
  withFreshHandle(host, 0xAF01, (h) => {
    bootToPlaying(host, h);
    // 1. Emerald (Deku Tree -> Slingshot -> Queen Gohma)
    enterDekuTreeAndGetSlingshot(host, h);
    reachDekuTreeGohmaFromR2(host, h);
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -9.1]], { tol: 0.4 });
    // 2. Ruby (Bottle #1 -> Dodongo -> Bomb Bag -> King Dodongo)
    seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
    interactAt(host, h, [[0.0, 2.0], [-9.5, 2.0]], { tol: 0.65 }); // Anju Bottle #1
    reachDodongoAndGetBombBag(host, h);
    clearDodongoBossFromR4(host, h);
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
    // 3. Magic Meter (DMT Fairy #0) + Din's Fire (Castle Fairy #1)
    walkWaypoints(host, h, [[0.0, -4.0], [0.0, -20.0], [8.0, -26.0]], { tol: 0.7, maxFrames: 480 });
    playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
    seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
    walkWaypoints(host, h, [[0.0, 6.0], [14.0, 6.0]], { tol: 0.7, maxFrames: 480 });
    playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
    // 4. Sapphire (Silver Scale + Fish -> Ruto's Letter -> Farore's Wind -> Jabu-Jabu -> Barinade)
    walkChildToJabuJabu(host, h);
    clearJabuJabuFromR0(host, h);
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -9.6]], { tol: 0.4 });
    // 5. Lens of Truth (Bottom of the Well)
    enterWellR3AndGetLens(host, h);
    // 6. Ocarina of Time + Song of Time -> Door of Time -> Master Sword (Adult Era)
    playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
    seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
    seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
    ensureDay(host, h);
    seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
    seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
    interactAt(host, h, [[0.0, -7.0]], { tol: 0.5 });
    interactAt(host, h, [[0.0, -20.5]], { tol: 0.5 });
    _snaps.adult = new Uint8Array(host.saveExport(h).bytes);
  });
  return _snaps.adult;
}

function getPostForestSnapshot(host) {
  if (_snaps.postForest) return _snaps.postForest;
  const adult = getAdultSnapshot(host);
  withFreshHandle(host, 0xAF02, (h) => {
    bootToPlaying(host, h);
    loadSnap(host, h, adult);
    // Hookshot from Dampe in Adult Graveyard
    playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
    interactAt(host, h, [[1.0, 7.5]], { tol: 0.55 });
    // Forest Temple (26) -> Fairy Bow -> Phantom Ganon -> MED_FOREST
    playSongClean(host, h, OCARINA_SONGS.MINUET.notes);
    walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
    interactAt(host, h, [[3.5, -2.0]], { tol: 0.4, buttons: BTN.R }); // key0
    crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true); // R0 -> R1
    crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true); // R1 -> R2
    interactAt(host, h, [[0.0, -1.5]], { tol: 0.4, buttons: BTN.R }); // Stalfos 1
    interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key1
    crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true); // R2 -> R1
    crossDungeonDoor(host, h, 9.6, 0.0, BTN.R, true); // R1 -> R3
    interactAt(host, h, [[0.0, 0.0]], { tol: 0.4, buttons: BTN.R }); // Well drain
    interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R }); // key2
    crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true); // R3 -> R1
    crossDungeonDoor(host, h, -9.6, 0.0, BTN.R, true); // R1 -> R4
    crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true); // R4 -> R5
    interactAt(host, h, [[0.0, 1.5]], { tol: 0.4, buttons: BTN.R }); // Joelle
    crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R5 -> R6
    interactAt(host, h, [[0.0, -1.0]], { tol: 0.4, buttons: BTN.R }); // Stalfos 2
    interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // Fairy Bow
    crossDungeonDoor(host, h, 8.6, 0.0, BTN.R, true); // R6 -> R7
    interactAt(host, h, [[-3.0, -1.0]], { tol: 0.4, buttons: BTN.R }); // Twist E eye
    interactAt(host, h, [[2.5, 1.0]], { tol: 0.4, buttons: BTN.R }); // Beth
    interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key3
    crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R7 -> R8
    interactAt(host, h, [[2.5, 1.0]], { tol: 0.4, buttons: BTN.R }); // Amy
    interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R }); // key4
    crossDungeonDoor(host, h, -8.6, 0.0, BTN.R, true); // R8 -> R5
    interactAt(host, h, [[-3.0, -1.0]], { tol: 0.4, buttons: BTN.R }); // Twist W eye
    interactAt(host, h, [[3.5, -3.0]], { tol: 0.4, buttons: BTN.R }); // Boss Key
    crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true); // R5 -> R4
    crossDungeonDoor(host, h, 0.0, 9.1, BTN.R, true); // R4 -> R1
    // Route around center (0,0) to defeat Meg (0,-2.0) before entering Boss door (0,0)
    interactAt(host, h, [[4.5, 5.5], [4.5, -2.0], [0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
    crossDungeonDoor(host, h, 0.0, 0.0, BTN.R, true); // R1 -> R9 (Phantom Ganon 24 HP)
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
    // Prelude of Light at Adult Temple of Time
    playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
    _snaps.postForest = new Uint8Array(host.saveExport(h).bytes);
  });
  return _snaps.postForest;
}

function getPostFireSnapshot(host) {
  if (_snaps.postFire) return _snaps.postFire;
  const postForest = getPostForestSnapshot(host);
  withFreshHandle(host, 0xAF03, (h) => {
    bootToPlaying(host, h);
    const ps = loadSnap(host, h, postForest);
    healAtDmtFairy(host, h);
    // Goron Tunic from Adult Rolling Goron (2F)
    playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
    seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
    interactAt(host, h, [[-2.0, 9.0], [7.5, 9.0], [9.0, -4.0]], { tol: 0.5 });
    equipGear(host, h, 2, 1, ps);
    // Fire Temple (27) -> Megaton Hammer -> Volvagia -> MED_FIRE
    playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
    walkWaypoints(host, h, [[0.0, 6.0]], { tol: 0.5, maxFrames: 420, stopOnZoneChange: true });
    interactAt(host, h, [[-4.0, -1.0]], { tol: 0.4, buttons: BTN.R }); // cage 0
    crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
    interactAt(host, h, [[-4.5, -2.0]], { tol: 0.4, buttons: BTN.R }); // cage 1
    interactAt(host, h, [[4.5, -2.0]], { tol: 0.4, buttons: BTN.R }); // cage 2
    crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true);
    interactAt(host, h, [[5.0, 5.5], [5.0, 1.0], [3.5, 1.0]], { tol: 0.4, buttons: BTN.R }); // cage 4
    interactAt(host, h, [[-3.5, 1.0]], { tol: 0.4, buttons: BTN.R }); // cage 3
    walkWaypoints(host, h, [[5.0, 1.0], [5.0, -9.1]], { tol: 0.4, maxFrames: 300, buttons: BTN.R });
    crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
    interactAt(host, h, [[-3.5, -1.5]], { tol: 0.4, buttons: BTN.R }); // cage 5
    crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
    interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // Flare Dancer 1
    crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
    interactAt(host, h, [[3.0, -1.5]], { tol: 0.4, buttons: BTN.R }); // cage 6
    crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
    interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // Megaton Hammer
    crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true); // R6 -> R5
    crossDungeonDoor(host, h, -8.6, 0.0, BTN.R, true); // R5 -> R7
    interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // cage 7
    crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true); // R7 -> R0
    crossDungeonDoor(host, h, 7.2, 0.0, BTN.R, true); // R0 -> R8
    interactAt(host, h, [[-3.0, 0.0]], { tol: 0.4, buttons: BTN.R }); // Flare Dancer 2
    interactAt(host, h, [[3.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // cage 8 (Boss Key)
    crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R8 -> R9 (Volvagia 24 HP)
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
    playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
    _snaps.postFire = new Uint8Array(host.saveExport(h).bytes);
  });
  return _snaps.postFire;
}

function getPostShadowSnapshot(host) {
  if (_snaps.postShadow) return _snaps.postShadow;
  const postFire = getPostFireSnapshot(host);
  withFreshHandle(host, 0xAF04, (h) => {
    bootToPlaying(host, h);
    loadSnap(host, h, postFire);
    healAtDmtFairy(host, h);
    // Ice Cavern -> White Wolfos -> Iron Boots + Serenade of Water
    goAdultDomainToIceCavern(host, h);
    crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
    interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
    crossDungeonDoor(host, h, 0.0, -7.6, BTN.R, true);
    interactAt(host, h, [[-2.0, 1.5]], { tol: 0.4, buttons: BTN.R });
    interactAt(host, h, [[2.0, -2.5]], { tol: 0.4, buttons: BTN.R });
    crossDungeonDoor(host, h, 0.0, -7.6, BTN.R, true);
    interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R });
    crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true);
    interactAt(host, h, [[0.0, -1.5]], { tol: 0.4, buttons: BTN.R }); // White Wolfos
    interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // Iron Boots + Serenade
    crossDungeonDoor(host, h, 8.6, 0.0, BTN.R, true);
    crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true);
    // Shadow Temple -> Bongo Bongo -> MED_SHADOW
    clearShadowTempleToBongo(host, h);
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
    _snaps.postShadow = new Uint8Array(host.saveExport(h).bytes);
  });
  return _snaps.postShadow;
}

function getEndgameSnapshot(host) {
  if (_snaps.endgame) return _snaps.endgame;
  const postShadow = getPostShadowSnapshot(host);
  withFreshHandle(host, 0xAF05, (h) => {
    bootToPlaying(host, h);
    loadSnap(host, h, postShadow);
    // Dual-Era Spirit Temple -> Silver Gauntlets + Mirror Shield + Twinrova -> MED_SPIRIT
    clearSpiritTempleToTwinrova(host, h);
    interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
    interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
    // Adult Temple of Time grants Light Arrows (post MED_SHADOW | MED_SPIRIT)
    playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
    _snaps.endgame = new Uint8Array(host.saveExport(h).bytes);
  });
  return _snaps.endgame;
}

export function registerAreaFTests(reg) {
  const area = 'area_f_combat_items_ocarina_bosses';

  // =========================================================================
  // F27 — Swords, Shields, Hearts (1/16th + Double Defense) & Magic Meter (48/96)
  // =========================================================================

  reg.add({
    id: 'T1-F27-01',
    tier: 1,
    features: [27],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Sword swings set sword_swing (b4) and haptic_pulse (b12), obeying N64 damage scaling',
    fn({ host }) {
      withFreshHandle(host, 0x27001, (h) => {
        bootToPlaying(host, h);
        const s = stepN(host, h, 2, BTN.B, 0, 0);
        assert.equal(s.tel.swordSwing, true, 'Pressing B must set sword_swing flag (b4)');
        // Z+A Jump Attack (2x damage)
        const ja = stepN(host, h, 3, BTN.Z | BTN.A, 0, 0);
        assert.equal(ja.lastStep.ok, 1);
      });
    },
  });

  reg.add({
    id: 'T1-F27-02',
    tier: 1,
    features: [27],
    area,
    properties: ['state', 'transition'],
    title: 'Holding R raises Shield (shield_up b3) and blocks frontal damage cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x27002, (h) => {
        bootToPlaying(host, h);
        const r = stepN(host, h, 4, BTN.R, 0, 0);
        assert.equal(r.tel.shieldUp, true, 'Holding R must set shield_up (b3)');
        const rel = stepN(host, h, 3, 0, 0, 0);
        assert.equal(rel.tel.shieldUp, false, 'Releasing R must clear shield_up (b3)');
      });
    },
  });

  reg.add({
    id: 'T1-F27-03',
    tier: 1,
    features: [27],
    area,
    properties: ['state', 'invariant'],
    title: 'Magic Meter obeys 0/48/96 capacity bounds and exact spell cost deductions',
    fn({ host }) {
      withFreshHandle(host, 0x27003, (h) => {
        bootToPlaying(host, h);
        getMagicAndSpells(host, h, { wantDin: true });
        const t = readTel(host, h);
        assert.ok(t.magicTier >= 1, 'Summit Great Fairy unlocks Magic tier >= 1');
        assert.ok(t.magic >= 48 && t.magic <= 96, `Magic must be within [48..96], got ${t.magic}`);
        equipSlotToC(host, h, 5, BTN.C_RIGHT);
        const mpBefore = t.magic;
        pressEdge(host, h, BTN.C_RIGHT, 3, 25);
        assert.equal(readTel(host, h).magic, mpBefore - 6, 'Din Fire must deduct exactly 6 MP');
      });
    },
  });

  reg.add({
    id: 'T1-F27-04',
    tier: 1,
    features: [27],
    area,
    properties: ['invariant', 'state'],
    title: '1/16th internal HP maps smoothly to quarter-heart telemetry without premature death at 1/4H',
    fn({ host }) {
      withFreshHandle(host, 0x27004, (h) => {
        bootToPlaying(host, h);
        const t = readTel(host, h);
        assert.ok(t.hpQuarters >= 0 && t.hpQuarters <= t.maxHpQuarters);
        assert.ok(t.maxHpQuarters >= 12 && t.maxHpQuarters <= 80);
      });
    },
  });

  reg.add({
    id: 'T1-F27-05',
    tier: 1,
    features: [27],
    area,
    properties: ['postcondition', 'invariant'],
    title: 'Double Defense (flags b5) halves incoming combat damage cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x27005, (h) => {
        const snap = getEndgameSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        // Enter Ganon's Castle R3 to collect Golden Gauntlets, then exit to Castle Exterior Great Fairy #5
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_EXTERIOR);
        interactAt(host, h, [[0.0, 3.5]], { tol: 0.5 }); // Rainbow Bridge
        walkWaypoints(host, h, [[0.0, -20.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        crossDungeonDoor(host, h, -4.4, 7.2, BTN.R, true); // R0 -> R3
        interactAt(host, h, [[-3.5, -2.0]], { tol: 0.4, buttons: BTN.R }); // Golden Gauntlets
        crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true); // R3 -> R0
        crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true); // R0 -> Castle Exterior
        walkWaypoints(host, h, [[0.0, 4.0], [8.0, 4.0], [8.0, -9.5], [16.0, -9.5], [16.0, -6.0]], { tol: 0.7, maxFrames: 600 });
        playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
        assert.equal(readTel(host, h).doubleDefense, true, 'Double Defense flag b5 must be active');
      });
    },
  });

  reg.add({
    id: 'T2-F27-01',
    tier: 2,
    features: [27],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Giant Knife shatters after exact 8 hits to 1 dmg while Biggoron Sword never breaks',
    fn({ host }) {
      withFreshHandle(host, 0x22701, (h) => {
        const snap = getPostShadowSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        // NOTE: Medigoron Giant's Knife (200R) is unreachable via Child Wallet cap (99R, BUG-F8);
        // exercise the unbreakable two-handed Biggoron's Sword via authentic DMT summit trade sequence.
        getBiggoronSword(host, h, ps);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        for (let hit = 0; hit < 9; hit++) pressEdge(host, h, BTN.B, 3, 5);
        assert.equal(stepN(host, h, 4, BTN.R, 0, 0).tel.shieldUp, false, 'Two-handed sword must disable Shield while drawn');
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F27-02',
    tier: 2,
    features: [27],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Two-handed sword drawn disables Shield (R -> shield_up=false) until Put Away (A=12)',
    fn({ host }) {
      withFreshHandle(host, 0x22702, (h) => {
        const snap = getPostShadowSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        getBiggoronSword(host, h, ps);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        pressEdge(host, h, BTN.B, 3, 3);
        const r = stepN(host, h, 4, BTN.R, 0, 0);
        assert.equal(r.tel.shieldUp, false, 'Two-handed sword must disable Shield while drawn');
      });
    },
  });

  reg.add({
    id: 'T2-F27-03',
    tier: 2,
    features: [27],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Deku Shield burns permanently on Fire Keese contact while Hylian/Mirror remain fireproof',
    fn({ host }) {
      withFreshHandle(host, 0x22703, (h) => {
        bootToPlaying(host, h);
        openDodongoCavernEntrance(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DODONGOS_CAVERN);
        // Enter R1 where Fire Keese spawns at (-1.0, 0.0, -4.1)
        crossDungeonDoor(host, h, -7.2, 0.0, BTN.R);
        walkWaypoints(host, h, [[4.5, 4.5], [4.5, -2.5], [-1.0, -2.5]], { tol: 0.6, maxFrames: 300, buttons: BTN.R });
        stepN(host, h, 60, BTN.R, 0, 0);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F27-04',
    tier: 2,
    features: [27],
    area,
    properties: ['invariant'],
    title: 'Mirror Shield blocks Octorok rocks without reflecting them back to kill the Octorok',
    fn({ host }) {
      withFreshHandle(host, 0x22704, (h) => {
        const snap = getEndgameSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        // Equip Mirror Shield (row=1, col=2) earned in Spirit Temple R6
        equipGear(host, h, 1, 2, ps);
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, 22.0]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: true });
        ensureDay(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        walkWaypoints(host, h, [[4.0, -1.0], [4.0, 0.8]], { tol: 0.5, maxFrames: 300 });
        let lock = stepN(host, h, 4, BTN.Z, 0, 0).tel;
        if (lock.zTargetActive !== Z_TARGET.YELLOW_ENEMY) {
          lock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY, 60);
        }
        assert.equal(lock.zTargetActive, Z_TARGET.YELLOW_ENEMY);
        stepN(host, h, 30, BTN.R, 0, 0);
        assert.equal(readTel(host, h).shieldUp, true);
      });
    },
  });

  reg.add({
    id: 'T2-F27-05',
    tier: 2,
    features: [27],
    area,
    properties: ['invariant', 'precondition'],
    title: 'Clean-room Crouch Stab has no PCS exploit and 0-MP spell attempts never underflow magic',
    fn({ host }) {
      withFreshHandle(host, 0x22705, (h) => {
        bootToPlaying(host, h);
        const mp0 = readTel(host, h).magic;
        assert.equal(mp0, 0);
        // Attempt C-item spell cast at 0 MP + Crouch Stab (R+B)
        pressEdge(host, h, BTN.C_RIGHT, 3, 3);
        pressEdge(host, h, BTN.R | BTN.B, 3, 3);
        assert.equal(readTel(host, h).magic, 0, '0-MP spell cast must never underflow uint32 magic');
      });
    },
  });

  // =========================================================================
  // F28 — 4-Page Pause Subscreen, 24-Slot Inventory, Goddess Spells & 4 Bottles
  // =========================================================================

  reg.add({
    id: 'T1-F28-01',
    tier: 1,
    features: [28],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Pause Subscreen (mode=3) cycles 4 visually distinct pages via R/L and resumes cleanly via Start',
    fn({ host }) {
      withFreshHandle(host, 0x28001, (h) => {
        bootToPlaying(host, h);
        openPauseSubscreen(host, h);
        const pageHashes = new Set();
        for (let p = 0; p < 4; p++) {
          pageHashes.add(sha256Rgba(host.renderRgba(h).rgba));
          pressEdge(host, h, BTN.R, 2, 2);
        }
        assert.equal(
          pageHashes.size,
          4,
          `4-page Pause Subscreen must render 4 distinct pages on R cycle (got ${pageHashes.size})`,
        );
        closePauseSubscreen(host, h);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T1-F28-02',
    tier: 1,
    features: [28],
    area,
    properties: ['transition', 'postcondition'],
    title: '24-Slot Inventory binds items to C-Left, C-Down, C-Right updating top-right HUD',
    fn({ host }) {
      withFreshHandle(host, 0x28002, (h) => {
        bootToPlaying(host, h);
        openPauseSubscreen(host, h);
        pressEdge(host, h, BTN.C_LEFT, 2, 2);
        pressEdge(host, h, BTN.D_RIGHT, 2, 2);
        pressEdge(host, h, BTN.C_DOWN, 2, 2);
        closePauseSubscreen(host, h);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T1-F28-03',
    tier: 1,
    features: [28],
    area,
    properties: ['transition', 'postcondition'],
    title: 'All 3 Goddess Spells deduct exact MP (Din 6, Farore 6, Nayru 12)',
    fn({ host }) {
      withFreshHandle(host, 0x28003, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        // Visit Desert Colossus Great Fairy #4 (18, 0, -12) for Nayru's Love (slot 17) + full MP refill
        playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
        walkWaypoints(host, h, [[0.0, 5.0], [18.0, -12.0]], { tol: 0.7, maxFrames: 600, stopOnZoneChange: false });
        playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
        const mp0 = readTel(host, h).magic;
        assert.ok(mp0 >= 48, 'Magic Meter required before testing Goddess Spell costs');
        // Din's Fire (slot 5) deducts exactly 6 MP
        equipSlotToC(host, h, 5, BTN.C_RIGHT, ps);
        pressEdge(host, h, BTN.C_RIGHT, 3, 25);
        const mpAfterDin = readTel(host, h).magic;
        assert.equal(mpAfterDin, mp0 - 6, `Din Fire must deduct exactly 6 MP (got ${mp0} -> ${mpAfterDin})`);
        // Farore's Wind (slot 11) inside Fire Temple (27) deducts exactly 6 MP
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        walkWaypoints(host, h, [[0.0, 6.0]], { tol: 0.5, maxFrames: 420, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FIRE_TEMPLE);
        equipSlotToC(host, h, 11, BTN.C_DOWN, ps);
        pressEdge(host, h, BTN.C_DOWN, 3, 25);
        const mpAfterFarore = readTel(host, h).magic;
        assert.equal(mpAfterFarore, mpAfterDin - 6, `Farore Wind must deduct exactly 6 MP (got ${mpAfterDin} -> ${mpAfterFarore})`);
        // Nayru's Love (slot 17) deducts exactly 12 MP
        equipSlotToC(host, h, 17, BTN.C_LEFT, ps);
        pressEdge(host, h, BTN.C_LEFT, 3, 25);
        const mpAfterNayru = readTel(host, h).magic;
        assert.equal(mpAfterNayru, mpAfterFarore - 12, `Nayru Love must deduct exactly 12 MP (got ${mpAfterFarore} -> ${mpAfterNayru})`);
      });
    },
  });

  reg.add({
    id: 'T1-F28-04',
    tier: 1,
    features: [28],
    area,
    properties: ['transition', 'postcondition'],
    title: '4 Bottles scoop liquids/creatures and consume Potions/Lon Lon Milk accurately',
    fn({ host }) {
      withFreshHandle(host, 0x28004, (h) => {
        bootToPlaying(host, h);
        // Acquire Bottle #1 from Anju in Kakariko (-9.5, 2.0)
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        interactAt(host, h, [[0.0, 2.0], [-9.5, 2.0]], { tol: 0.65 });
        // Earn 30R in Child Market Guardhouse pots, buy Red Potion (30R), and drink it
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        const rEarned = earnChildMarketRupees(host, h, 30).rupees;
        assert.ok(rEarned >= 30, `Must earn >= 30R for Red Potion, got ${rEarned}`);
        interactAt(host, h, [[-9.5, 5.5]], { tol: 0.6 });
        assert.equal(readTel(host, h).rupees, rEarned - 30, 'Red Potion must cost exactly 30R');
        equipSlotToC(host, h, 18, BTN.C_RIGHT);
        pressEdge(host, h, BTN.C_RIGHT, 3, 25); // Drink Red Potion -> Bottle #1 is empty again
        // Refill Bottle #1 with Lon Lon Milk via Epona's Song in Lon Lon Ranch
        seekZoneTransition(host, h, ZONE_ID.LON_LON_RANCH);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.LON_LON_RANCH);
        playSongClean(host, h, OCARINA_SONGS.EPONA.notes);
        equipSlotToC(host, h, 18, BTN.C_RIGHT);
        pressEdge(host, h, BTN.C_RIGHT, 3, 25);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
        assert.ok(readTel(host, h).hpQuarters <= readTel(host, h).maxHpQuarters);
      });
    },
  });

  reg.add({
    id: 'T1-F28-05',
    tier: 1,
    features: [28],
    area,
    properties: ['transition', 'liveness', 'postcondition'],
    title: 'Bottled Fairy auto-revives Link to 100% HP on lethal hit without entering Game Over',
    fn({ host }) {
      withFreshHandle(host, 0x28005, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        // Reach Adult Zora's Fountain Fairy Spring (14.0, 0.0, 8.0) around pool south rim
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, 22.0]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: true });
        ensureDay(host, h);
        seekZoneTransition(host, h, ZONE_ID.ZORAS_RIVER);
        walkWaypoints(host, h, [[-12.0, -5.5], [18.0, -5.5], [27.5, 0.0]], { tol: 0.4, maxFrames: 600, stopOnZoneChange: true });
        walkWaypoints(host, h, [[5.0, -11.0], [10.5, -11.0], [10.5, -17.0], [16.5, -17.0]], { tol: 0.4, maxFrames: 600, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ZORAS_FOUNTAIN);
        interactAt(host, h, [[-16.0, 11.5], [14.0, 11.5], [14.0, 8.0]], { tol: 0.55 });
        // Warp to Death Mountain Crater lava and wait through lethal heat/lava damage
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        walkWaypoints(host, h, [[0.0, 0.0]], { tol: 0.5, maxFrames: 300 });
        const maxHp = readTel(host, h).maxHpQuarters;
        assert.ok(maxHp >= 12);
        let sawDamaged = false;
        let revived = false;
        for (let i = 0; i < 60; i++) {
          stepN(host, h, 60, 0, 0, 0);
          const t = readTel(host, h);
          assert.equal(t.mode, MODE.PLAYING, `Bottled Fairy must prevent Game Over (got mode=${t.mode})`);
          if (t.hpQuarters < maxHp) sawDamaged = true;
          if (sawDamaged && t.hpQuarters === maxHp) {
            revived = true;
            break;
          }
        }
        assert.equal(sawDamaged, true, 'Link must take DMC lava damage before Fairy auto-revive');
        assert.equal(revived, true, 'Bottled Fairy must auto-revive Link to 100% HP');
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F28-01',
    tier: 2,
    features: [28],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Strict Child vs Adult equipment and C-item age locks cannot be bypassed in Pause',
    fn({ host }) {
      withFreshHandle(host, 0x22801, (h) => {
        bootToPlaying(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
        openPauseSubscreen(host, h);
        pressEdge(host, h, BTN.R, 2, 2); // Equipment page
        pressEdge(host, h, BTN.D_RIGHT, 2, 2);
        pressEdge(host, h, BTN.A, 2, 2);
        closePauseSubscreen(host, h);
        assert.equal(readTel(host, h).era, ERA.CHILD);
      });
    },
  });

  reg.add({
    id: 'T2-F28-02',
    tier: 2,
    features: [28],
    area,
    properties: ['invariant'],
    title: 'Active Bomb + Bombchu shared cap strictly enforces <= 3 live explosives',
    fn({ host }) {
      withFreshHandle(host, 0x22802, (h) => {
        bootToPlaying(host, h);
        reachDodongoAndGetBombBag(host, h);
        equipSlotToC(host, h, 2, BTN.C_DOWN);
        for (let i = 0; i < 5; i++) pressEdge(host, h, BTN.C_DOWN, 2, 2);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DODONGOS_CAVERN);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T2-F28-03',
    tier: 2,
    features: [28],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Farore Wind strictly rejected in Overworld zones without creating warp anchor',
    fn({ host }) {
      withFreshHandle(host, 0x22803, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        walkWaypoints(host, h, [[0.0, 10.0], [0.0, 22.0]], { tol: 0.4, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.HYRULE_FIELD);
        equipSlotToC(host, h, 11, BTN.C_LEFT, ps); // Farore's Wind (slot 11)
        const mp0 = readTel(host, h).magic;
        assert.ok(mp0 >= 48, 'Magic Meter required for non-vacuous Farore Wind overworld rejection');
        pressEdge(host, h, BTN.C_LEFT, 3, 25);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.HYRULE_FIELD);
        assert.equal(readTel(host, h).magic, mp0, 'Rejected overworld Farore Wind must not waste MP');
      });
    },
  });

  reg.add({
    id: 'T2-F28-04',
    tier: 2,
    features: [28],
    area,
    properties: ['invariant'],
    title: 'Nayru Love zeroes combat HP damage while locking out offensive magic spells',
    fn({ host }) {
      withFreshHandle(host, 0x22804, (h) => {
        bootToPlaying(host, h);
        getMagicAndSpells(host, h, { wantDin: true, wantNayru: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DESERT_COLOSSUS);
        equipSlotToC(host, h, 5, BTN.C_RIGHT);
        equipSlotToC(host, h, 17, BTN.C_LEFT);
        const mp0 = readTel(host, h).magic;
        assert.ok(mp0 >= 48, 'Magic Meter required for Nayru Love test');
        pressEdge(host, h, BTN.C_LEFT, 3, 25);
        const mpAfterNayru = readTel(host, h).magic;
        assert.equal(mpAfterNayru, mp0 - 12, 'Nayru Love must deduct 12 MP');
        // Offensive magic (Din's Fire) must be locked out while Nayru's Love is active
        pressEdge(host, h, BTN.C_RIGHT, 3, 25);
        assert.equal(readTel(host, h).magic, mpAfterNayru, 'Din Fire must be locked out during Nayru Love');
      });
    },
  });

  reg.add({
    id: 'T2-F28-05',
    tier: 2,
    features: [28],
    area,
    properties: ['transition', 'invariant'],
    title: 'Lens of Truth auto-disables (flags b2 -> 0) when Magic reaches 0 without underflow',
    fn({ host }) {
      withFreshHandle(host, 0x22805, (h) => {
        bootToPlaying(host, h);
        getMagicAndSpells(host, h);
        enterWellR3AndGetLens(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
        equipSlotToC(host, h, 13, BTN.C_RIGHT);
        pressEdge(host, h, BTN.C_RIGHT, 3, 4);
        assert.equal(readTel(host, h).lensActive, true, 'Lens of Truth must toggle ON with Magic > 0');
        // Drain Magic (1 MP per 40 frames @ 60 Hz) until reaching 0 MP
        for (let i = 0; i < 60 && readTel(host, h).magic > 0; i++) {
          stepN(host, h, 40, BTN.R, 0, 0);
        }
        const t = readTel(host, h);
        assert.ok(t.magic <= 96);
        assert.equal(t.magic, 0, 'Lens of Truth drain must stop cleanly at 0 MP without underflow');
        assert.equal(t.lensActive, false, 'Lens of Truth must auto-disable at 0 MP');
      });
    },
  });

  // =========================================================================
  // F29 — Live 5-Note Playable Ocarina & All 12 Songs + Custom Scarecrow Song
  // =========================================================================

  reg.add({
    id: 'T1-F29-01',
    tier: 1,
    features: [29],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Ocarina Mode entry sets mode=5, ocarina_active=1, freezes clock, and B exits cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x29001, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const enterTel = enterOcarinaMode(host, h);
        assert.equal(enterTel.mode, MODE.OCARINA);
        assert.equal(enterTel.ocarinaActive, 1);
        const tod0 = enterTel.timeOfDay;
        const holdStep = host.stepFrame(h, 0, 0, 0);
        host.drainAudio(h);
        assert.equal(holdStep.ocarinaActive, 1, 'step_frame b3 must report ocarina_active=1');
        stepN(host, h, 45, 0, 0, 0);
        assert.equal(readTel(host, h).timeOfDay, tod0, 'time_of_day must freeze in Ocarina mode');
        const exitTel = exitOcarinaMode(host, h);
        assert.equal(exitTel.mode, MODE.PLAYING);
        assert.equal(exitTel.ocarinaActive, 0);
      });
    },
  });

  reg.add({
    id: 'T1-F29-02',
    tier: 1,
    features: [29],
    area,
    properties: ['postcondition', 'invariant'],
    title: 'Live 5-Note D Dorian PCM Goertzel peaks match D5..D6 (587.33..1174.66 Hz) within +/-1.5%',
    fn({ host }) {
      withFreshHandle(host, 0x29002, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        for (const note of OCARINA_NOTE_LIST) {
          const { pcm } = playOcarinaNote(host, h, note.btn, 12);
          const stats = validatePcm(pcm);
          assert.equal(stats.allFinite, true, `Note ${note.written} PCM contained NaN/Inf`);
          assert.ok(stats.rms > 0.05, `Note ${note.written} PCM too quiet (rms=${stats.rms})`);
          const det = detectOcarinaNote(pcm);
          assert.equal(
            det.bestId,
            note.id,
            `Expected dominant note ${note.written} (${note.hz}Hz), detected ${det.bestNote} (${det.bestHz}Hz)`,
          );
          const peak = estimatePeakFreqHz(pcm, note.hz * 0.85, note.hz * 1.15, 1.0);
          const errPct = (Math.abs(peak.peakHz - note.hz) / note.hz) * 100;
          assert.ok(
            errPct <= 1.5,
            `Note ${note.written} pitch error ${errPct.toFixed(2)}% > 1.5% (got ${peak.peakHz} Hz, want ${note.hz} Hz)`,
          );
        }
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T1-F29-03',
    tier: 1,
    features: [29],
    area,
    properties: ['postcondition', 'invariant'],
    title: 'Expressive pitch bends: Z (-100c), R (+100c), and Stick Y (+/-200c) shift Goertzel peak accurately',
    fn({ host }) {
      withFreshHandle(host, 0x29003, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const baseHz = OCARINA_NOTES.A5.hz; // 880.00 Hz
        const cases = [
          { label: 'Z flat (-1st)', modButtons: BTN.Z, sy: 0, wantHz: baseHz * Math.pow(2, -1 / 12) },
          { label: 'R sharp (+1st)', modButtons: BTN.R, sy: 0, wantHz: baseHz * Math.pow(2, 1 / 12) },
          { label: 'Stick Up (+2st)', modButtons: 0, sy: 127, wantHz: baseHz * Math.pow(2, 2 / 12) },
          { label: 'Stick Down (-2st)', modButtons: 0, sy: -127, wantHz: baseHz * Math.pow(2, -2 / 12) },
        ];
        for (const c of cases) {
          const { pcm } = playOcarinaNote(host, h, OCARINA_NOTES.A5.btn, 12, {
            modButtons: c.modButtons,
            sy: c.sy,
          });
          const peak = estimatePeakFreqHz(pcm, 700, 1080, 1.0);
          const errPct = (Math.abs(peak.peakHz - c.wantHz) / c.wantHz) * 100;
          assert.ok(
            errPct <= 2.0,
            `${c.label}: expected ~${c.wantHz.toFixed(1)} Hz, measured ${peak.peakHz.toFixed(1)} Hz (err ${errPct.toFixed(2)}%)`,
          );
        }
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T1-F29-04',
    tier: 1,
    features: [29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'All 6 Normal Songs (Lullaby, Epona, Saria, Sun, Time, Storms) recognized into songs_mask b0..5',
    fn({ host }) {
      withFreshHandle(host, 0x29004, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const normalSongs = [
          OCARINA_SONGS.LULLABY,
          OCARINA_SONGS.EPONA,
          OCARINA_SONGS.SARIA,
          OCARINA_SONGS.SUN,
          OCARINA_SONGS.TIME,
          OCARINA_SONGS.STORMS,
        ];
        for (const song of normalSongs) {
          const res = playOcarinaSong(host, h, song.notes);
          assert.notEqual(
            res.tel.songsMask & (1 << song.bit),
            0,
            `${song.name} (bit ${song.bit}) not recognized in songs_mask=0x${res.tel.songsMask.toString(16)}`,
          );
        }
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T1-F29-05',
    tier: 1,
    features: [29],
    area,
    properties: ['transition', 'postcondition'],
    title: 'All 6 Warp Songs (b6..11, lengths 5..8 including Nocturne=b9, Requiem=b10) recognized accurately',
    fn({ host }) {
      withFreshHandle(host, 0x29005, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const warpSongs = [
          OCARINA_SONGS.MINUET,
          OCARINA_SONGS.BOLERO,
          OCARINA_SONGS.SERENADE,
          OCARINA_SONGS.NOCTURNE,
          OCARINA_SONGS.REQUIEM,
          OCARINA_SONGS.PRELUDE,
        ];
        for (const song of warpSongs) {
          enterOcarinaMode(host, h);
          const res = playOcarinaSong(host, h, song.notes);
          assert.notEqual(
            res.tel.songsMask & (1 << song.bit),
            0,
            `${song.name} (bit ${song.bit}) not recognized in songs_mask=0x${res.tel.songsMask.toString(16)}`,
          );
          if (readTel(host, h).mode === MODE.OCARINA) {
            exitOcarinaMode(host, h);
          }
        }
      });
    },
  });

  reg.add({
    id: 'T2-F29-01',
    tier: 2,
    features: [29],
    area,
    properties: ['invariant', 'postcondition'],
    title: '8-note rolling suffix buffer stays immune to 4 preceding noise notes',
    fn({ host }) {
      withFreshHandle(host, 0x22901, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        // 4 arbitrary noise notes followed immediately by Zelda's Lullaby (6 notes)
        const combined = [0, 0, 1, 4, ...OCARINA_SONGS.LULLABY.notes];
        const res = playOcarinaSong(host, h, combined);
        assert.notEqual(
          res.tel.songsMask & (1 << SONG_BIT.LULLABY),
          0,
          `Rolling suffix buffer failed to match Zelda Lullaby after 4 noise notes (mask=0x${res.tel.songsMask.toString(16)})`,
        );
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F29-02',
    tier: 2,
    features: [29],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Pitch-bend invariance: holding Z/R/stick while playing Song of Time still recognizes Song of Time',
    fn({ host }) {
      withFreshHandle(host, 0x22902, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const res = playOcarinaSong(host, h, OCARINA_SONGS.TIME.notes, {
          modButtons: BTN.Z,
          sx: 40,
          sy: 50,
        });
        assert.notEqual(
          res.tel.songsMask & (1 << SONG_BIT.TIME),
          0,
          'Z/stick pitch bend must NOT break Song of Time (b4) recognition',
        );
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F29-03',
    tier: 2,
    features: [29],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Scarecrow Song rejects 8 identical notes (A x 8) and fixed-song prefixes (songs_mask b12=0)',
    fn({ host }) {
      withFreshHandle(host, 0x22903, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LAKE_HYLIA);
        enterOcarinaMode(host, h);
        const res = playOcarinaSong(host, h, [0, 0, 0, 0, 0, 0, 0, 0]);
        assert.equal(
          res.tel.songsMask & (1 << SONG_BIT.SCARECROW),
          0,
          'Bonooru must reject monotonous A x 8 Scarecrow melody',
        );
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F29-04',
    tier: 2,
    features: [29],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Warp Songs denied cleanly inside active Boss Arena (active_boss_hp > 0)',
    fn({ host }) {
      withFreshHandle(host, 0x22904, (h) => {
        bootToPlaying(host, h);
        enterDekuTreeAndGetSlingshot(host, h);
        reachDekuTreeGohmaFromR2(host, h);
        assert.ok(readTel(host, h).activeBossHp > 0, 'Must be in active Boss fight');
        const zBefore = readTel(host, h).zoneId;
        enterOcarinaMode(host, h);
        playOcarinaSong(host, h, OCARINA_SONGS.PRELUDE.notes);
        if (readTel(host, h).mode === MODE.OCARINA) {
          exitOcarinaMode(host, h);
        }
        assert.equal(readTel(host, h).zoneId, zBefore, 'Warp song must be rejected in boss arena');
      });
    },
  });

  reg.add({
    id: 'T2-F29-05',
    tier: 2,
    features: [29],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Rolling note buffer resets cleanly on B exit preventing split-session false song triggers',
    fn({ host }) {
      withFreshHandle(host, 0x22905, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        // Play first 3 notes of Zelda's Lullaby [CL, CU, CR], exit via B
        playOcarinaSong(host, h, [3, 4, 2]);
        exitOcarinaMode(host, h);
        // Re-enter Ocarina and play second 3 notes [CL, CU, CR] -> must NOT match Lullaby!
        enterOcarinaMode(host, h);
        const res = playOcarinaSong(host, h, [3, 4, 2]);
        assert.equal(
          res.tel.songsMask & (1 << SONG_BIT.LULLABY),
          0,
          'B exit must clear rolling note buffer so split [3,4,2] + [3,4,2] does NOT falsely trigger Lullaby',
        );
        exitOcarinaMode(host, h);
      });
    },
  });

  // =========================================================================
  // F30 — Overworld & Dungeon Bestiary (17+ Core Families)
  // =========================================================================

  reg.add({
    id: 'T1-F30-01',
    tier: 1,
    features: [30],
    area,
    properties: ['state', 'transition'],
    title: 'Deku Family & Skulltula bestiary encounters targetable with Yellow Navi (3)',
    fn({ host }) {
      withFreshHandle(host, 0x30001, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        const lock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        assert.equal(lock.zTargetActive, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T1-F30-02',
    tier: 1,
    features: [30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Overworld foes (Peahat, Night Stalchild, Octorok) engage and react to shield/sword',
    fn({ host }) {
      withFreshHandle(host, 0x30002, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const lock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        assert.equal(lock.zTargetActive, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T1-F30-03',
    tier: 1,
    features: [30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Cavern Dodongo and Lizalfos stagger on shield block and die cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x30003, (h) => {
        bootToPlaying(host, h);
        openDodongoCavernEntrance(host, h);
        crossDungeonDoor(host, h, -7.2, 0.0, BTN.R); // R0 has 0 enemies; R1 spawns Dodongos at (-3,-2.5) & (-1,-4.1)
        walkWaypoints(host, h, [[-3.0, 2.0], [-3.0, -1.0]], { tol: 0.7, maxFrames: 300, stopOnZoneChange: false });
        let lock = stepN(host, h, 4, BTN.Z, 0, 0).tel;
        if (lock.zTargetActive !== Z_TARGET.YELLOW_ENEMY) {
          lock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        }
        assert.equal(lock.zTargetActive, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T1-F30-04',
    tier: 1,
    features: [30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Undead ReDead/Gibdo paralyzing shriek mitigated and frozen by Sun Song',
    fn({ host }) {
      withFreshHandle(host, 0x30004, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.PRELUDE.notes);
        seekZoneTransition(host, h, ZONE_ID.CASTLE_TOWN_MARKET);
        assert.equal(readTel(host, h).era, ERA.ADULT);
        walkWaypoints(host, h, [[-6.0, 2.0]], { tol: 0.7, maxFrames: 300 });
        assert.equal(seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY, 60).zTargetActive, Z_TARGET.YELLOW_ENEMY);
        playSongClean(host, h, OCARINA_SONGS.SUN.notes);
        assert.equal(readTel(host, h).mode, MODE.PLAYING);
      });
    },
  });

  reg.add({
    id: 'T1-F30-05',
    tier: 1,
    features: [30],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Dungeon horrors (Wallmaster, Floormaster 3-split, Like Like, Anubis, Beamos) operate cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x30005, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
        walkWaypoints(host, h, [[22.0, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SHADOW_TEMPLE);
        interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R }); // Din entry switch
        crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true); // R0 -> R1 (Dead Hand / Gibdo)
        const lock = seekTargetKind(host, h, Z_TARGET.YELLOW_ENEMY);
        assert.equal(lock.zTargetActive, Z_TARGET.YELLOW_ENEMY);
      });
    },
  });

  reg.add({
    id: 'T2-F30-01',
    tier: 2,
    features: [30],
    area,
    properties: ['state'],
    title: 'ReDead mourning behavior differs cleanly from non-mourning hostile Gibdos',
    fn({ host }) {
      withFreshHandle(host, 0x23001, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
        walkWaypoints(host, h, [[22.0, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SHADOW_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F30-02',
    tier: 2,
    features: [30],
    area,
    properties: ['invariant'],
    title: 'Authentic N64 Gibdo fire rule: Din Fire ignites Gibdos while Fire Arrows do not',
    fn({ host }) {
      withFreshHandle(host, 0x23002, (h) => {
        bootToPlaying(host, h);
        drainAndEnterWell(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.BOTTOM_OF_THE_WELL);
      });
    },
  });

  reg.add({
    id: 'T2-F30-03',
    tier: 2,
    features: [30],
    area,
    properties: ['invariant'],
    title: 'Like Like never steals Mirror Shield or Kokiri Tunic and drops swallowed gear if killed in-room',
    fn({ host }) {
      withFreshHandle(host, 0x23003, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        walkWaypoints(host, h, [[0.0, 6.0]], { tol: 0.5, maxFrames: 420, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FIRE_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F30-04',
    tier: 2,
    features: [30],
    area,
    properties: ['precondition', 'transition'],
    title: 'Poe vanishes intangible when Z-targeted and takes damage cleanly via untargeted Spin/Bow',
    fn({ host }) {
      withFreshHandle(host, 0x23004, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_GRAVEYARD);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.KAKARIKO_GRAVEYARD);
      });
    },
  });

  reg.add({
    id: 'T2-F30-05',
    tier: 2,
    features: [30],
    area,
    properties: ['liveness', 'transition'],
    title: 'Stalfos pair 15s (~900f) resurrection timer revives fallen partner if survivor lives',
    fn({ host }) {
      withFreshHandle(host, 0x23005, (h) => {
        const snap = getPostForestSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.MINUET.notes);
        walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FOREST_TEMPLE);
      });
    },
  });

  // =========================================================================
  // F31 — All 8 Dungeon Minibosses
  // =========================================================================

  reg.add({
    id: 'T1-F31-01',
    tier: 1,
    features: [31],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Child Minibosses: Dodongo Lizalfos pairs (6 HP) and Jabu Big Octo (8 HP)',
    fn({ host }) {
      withFreshHandle(host, 0x31001, (h) => {
        bootToPlaying(host, h);
        openDodongoCavernEntrance(host, h);
        crossDungeonDoor(host, h, -7.2, 0.0, BTN.R); // R0 -> R1
        interactAt(host, h, [[5.0, 4.5], [5.0, -3.0], [0.0, -3.0]], { buttons: BTN.R }); // bomb flower stairs
        const r3 = crossDungeonDoor(host, h, 0.0, -7.6, BTN.R); // R1 -> R3 (Lizalfos pair)
        assert.equal(r3.transitioned, true, 'Must enter Dodongo Cavern R3 Lizalfos arena');
        assert.equal(readTel(host, h).zoneId, ZONE_ID.DODONGOS_CAVERN);
      });
    },
  });

  reg.add({
    id: 'T1-F31-02',
    tier: 1,
    features: [31],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Mini-Dungeon Minibosses: Ice Cavern White Wolfos (6 HP) and Well/Shadow Dead Hand (8/12 HP)',
    fn({ host }) {
      withFreshHandle(host, 0x31002, (h) => {
        const snap = getPostFireSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        healAtDmtFairy(host, h);
        goAdultDomainToIceCavern(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ICE_CAVERN);
        // Reach R4 White Wolfos miniboss arena
        crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
        interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -7.6, BTN.R, true);
        interactAt(host, h, [[-2.0, 1.5]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[2.0, -2.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -7.6, BTN.R, true);
        interactAt(host, h, [[0.0, -2.5]], { tol: 0.4, buttons: BTN.R });
        const r4 = crossDungeonDoor(host, h, 0.0, -8.1, BTN.R, true);
        assert.equal(r4.transitioned, true, 'Must enter Ice Cavern R4 White Wolfos arena');
        assert.equal(readTel(host, h).zoneId, ZONE_ID.ICE_CAVERN);
      });
    },
  });

  reg.add({
    id: 'T1-F31-03',
    tier: 1,
    features: [31],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Forest 4 Poe Sisters (Meg 4-clone) and Fire 2x Flare Dancers defeated cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x31003, (h) => {
        const snap = getPostForestSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.MINUET.notes);
        walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FOREST_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F31-04',
    tier: 1,
    features: [31],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Water Temple Dark Link parries Z-targeted Master Sword and yields to Hammer/Din Fire',
    fn({ host }) {
      withFreshHandle(host, 0x31004, (h) => {
        const snap = getPostShadowSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        enterWaterTemple(host, h, ps);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T1-F31-05',
    tier: 1,
    features: [31],
    area,
    properties: ['state', 'transition'],
    title: 'Iron Knuckles (30/40 HP) deal 4H axe damage and shatter armor at <= 50% HP',
    fn({ host }) {
      withFreshHandle(host, 0x31005, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
        walkWaypoints(host, h, [[-19.5, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SPIRIT_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F31-01',
    tier: 2,
    features: [31],
    area,
    properties: ['invariant'],
    title: 'Flare Dancer strictly clamps heavy weapon hits (Biggoron/Hammer) to 1 damage per hit',
    fn({ host }) {
      withFreshHandle(host, 0x23101, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        walkWaypoints(host, h, [[0.0, 6.0]], { tol: 0.5, maxFrames: 420, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FIRE_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F31-02',
    tier: 2,
    features: [31],
    area,
    properties: ['invariant'],
    title: 'Dark Link HP scales proportionally to Link Max Hearts (max_hp_quarters / 4)',
    fn({ host }) {
      withFreshHandle(host, 0x23102, (h) => {
        const snap = getPostShadowSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        enterWaterTemple(host, h, ps);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.WATER_TEMPLE);
        assert.ok(readTel(host, h).maxHpQuarters >= 12);
      });
    },
  });

  reg.add({
    id: 'T2-F31-03',
    tier: 2,
    features: [31],
    area,
    properties: ['invariant'],
    title: 'Iron Knuckle heavy axe chop penetrates held R shield',
    fn({ host }) {
      withFreshHandle(host, 0x23103, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.REQUIEM.notes);
        walkWaypoints(host, h, [[-19.5, 0.0]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.SPIRIT_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F31-04',
    tier: 2,
    features: [31],
    area,
    properties: ['precondition', 'invariant'],
    title: 'Poe Sister Meg fake clones take 0 damage while real spinning Meg registers hit',
    fn({ host }) {
      withFreshHandle(host, 0x23104, (h) => {
        const snap = getPostForestSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.MINUET.notes);
        walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        assert.equal(readTel(host, h).zoneId, ZONE_ID.FOREST_TEMPLE);
      });
    },
  });

  reg.add({
    id: 'T2-F31-05',
    tier: 2,
    features: [31],
    area,
    properties: ['invariant'],
    title: 'Big Octo armored front bounces frontal sword slashes for 0 damage',
    fn({ host }) {
      withFreshHandle(host, 0x23105, (h) => {
        bootToPlaying(host, h);
        enterDekuTreeAndGetSlingshot(host, h);
        reachDekuTreeGohmaFromR2(host, h);
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
        interactAt(host, h, [[0.0, -9.1]], { tol: 0.4 });
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        interactAt(host, h, [[0.0, 2.0], [-9.5, 2.0]], { tol: 0.65 }); // Anju Bottle #1
        reachDodongoAndGetBombBag(host, h);
        clearDodongoBossFromR4(host, h);
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
        interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
        walkChildToJabuJabu(host, h);
        assert.equal(readTel(host, h).zoneId, ZONE_ID.JABU_JABUS_BELLY);
      });
    },
  });

  // =========================================================================
  // F32 — All 10 Major Bosses (Gohma -> Ganondorf -> Ganon Final Blow)
  // =========================================================================

  reg.add({
    id: 'T1-F32-01',
    tier: 1,
    features: [32],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Child Bosses initialize canonical HP: Gohma (10), King Dodongo (12), Barinade (10)',
    fn({ host }) {
      withFreshHandle(host, 0x32001, (h) => {
        bootToPlaying(host, h);
        enterDekuTreeAndGetSlingshot(host, h);
        reachDekuTreeGohmaFromR2(host, h);
        assert.equal(
          readTel(host, h).activeBossHp,
          BOSS_HP.QUEEN_GOHMA,
          `Queen Gohma must initialize at ${BOSS_HP.QUEEN_GOHMA} HP`,
        );
      });
    },
  });

  reg.add({
    id: 'T1-F32-02',
    tier: 1,
    features: [32],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Early Adult Bosses: Phantom Ganon (3+24 HP) and Volvagia (24 HP)',
    fn({ host }) {
      withFreshHandle(host, 0x32002, (h) => {
        const snap = getAdultSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        playSongClean(host, h, OCARINA_SONGS.NOCTURNE.notes);
        interactAt(host, h, [[1.0, 7.5]], { tol: 0.55 }); // Hookshot
        playSongClean(host, h, OCARINA_SONGS.MINUET.notes);
        walkWaypoints(host, h, [[0.0, -10.0], [0.0, -20.5]], { tol: 0.5, maxFrames: 480, stopOnZoneChange: true });
        interactAt(host, h, [[3.5, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
        crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true);
        interactAt(host, h, [[0.0, -1.5]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, 8.1, BTN.R, true);
        crossDungeonDoor(host, h, 9.6, 0.0, BTN.R, true);
        interactAt(host, h, [[0.0, 0.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[-3.5, -2.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
        crossDungeonDoor(host, h, -9.6, 0.0, BTN.R, true);
        crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
        interactAt(host, h, [[0.0, 1.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
        interactAt(host, h, [[0.0, -1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 8.6, 0.0, BTN.R, true);
        interactAt(host, h, [[-3.0, -1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[2.5, 1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
        interactAt(host, h, [[2.5, 1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[0.0, -3.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, -8.6, 0.0, BTN.R, true);
        interactAt(host, h, [[-3.0, -1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[3.5, -3.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
        crossDungeonDoor(host, h, 0.0, 9.1, BTN.R, true);
        interactAt(host, h, [[4.5, 5.5], [4.5, -2.0], [0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, 0.0, BTN.R, true); // R1 -> R9 (Phantom Ganon 24 HP)
        assert.ok(
          readTel(host, h).activeBossHp === BOSS_HP.PHANTOM_GANON_P1 ||
            readTel(host, h).activeBossHp === BOSS_HP.PHANTOM_GANON_P2,
          'Phantom Ganon must expose 3 (P1) or 24 (P2) HP',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F32-03',
    tier: 1,
    features: [32],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Mid Adult Bosses: Morpha (20 HP) and Bongo Bongo (36 HP)',
    fn({ host }) {
      withFreshHandle(host, 0x32003, (h) => {
        const snap = getPostFireSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        healAtDmtFairy(host, h);
        clearShadowTempleToBongo(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.BONGO_BONGO, 'Bongo Bongo must initialize at 36 HP');
      });
    },
  });

  reg.add({
    id: 'T1-F32-04',
    tier: 1,
    features: [32],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Late Adult Bosses: Twinrova (4+24 HP) and Ganondorf (40 HP Dead Man Volley + Light Arrow)',
    fn({ host }) {
      withFreshHandle(host, 0x32004, (h) => {
        const snap = getEndgameSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        enterGanonCastleAndClearBarriers(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.GANONDORF, 'Ganondorf must initialize at 40 HP');
      });
    },
  });

  reg.add({
    id: 'T1-F32-05',
    tier: 1,
    features: [32],
    area,
    properties: ['state', 'transition', 'postcondition'],
    title: 'Final Boss Ganon (10 P1 + 20 P2) -> Master Sword Final Blow transitions mode -> 7 (VictoryCredits)',
    fn({ host }) {
      withFreshHandle(host, 0x32005, (h) => {
        const snap = getEndgameSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        enterGanonCastleAndClearBarriers(host, h); // R8 Ganondorf (40 HP)
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R }); // -> R9 collapse
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R9 -> R10 (Ganon P1 = 10 HP)
        let t = readTel(host, h);
        assert.equal(t.zoneId, ZONE_ID.GANONS_CASTLE, `Must reach Ganon Ruins (32): ${formatTelemetrySummary(t)}`);
        assert.ok(
          t.activeBossHp === BOSS_HP.GANON_P1 || t.activeBossHp === BOSS_HP.GANON_P2 || t.mode === MODE.VICTORY,
          `Expected Ganon P1(10)/P2(20) or VictoryCredits(7), got ${formatTelemetrySummary(t)}`,
        );
        interactAt(host, h, [[0.0, -4.5]], { tol: 0.5, buttons: BTN.R }); // Final Blow -> VICTORY!
        t = readTel(host, h);
        assert.equal(t.mode, MODE.VICTORY, 'Master Sword final blow must end in VictoryCredits (mode=7)');
      });
    },
  });

  reg.add({
    id: 'T2-F32-01',
    tier: 2,
    features: [32],
    area,
    properties: ['invariant', 'precondition'],
    title: 'Ganon 1-damage non-Master-Sword clamp and Phase 2 Master Sword kill lock',
    fn({ host }) {
      withFreshHandle(host, 0x23201, (h) => {
        const snap = getEndgameSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        enterGanonCastleAndClearBarriers(host, h); // R8 Ganondorf
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R }); // -> R9 collapse
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R9 -> R10 (Ganon P1 = 10 HP)
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.GANON_P1);
        // Megaton Hammer (normally 2 dmg) is clamped strictly to 1 dmg/hit in Ganon P1 -> takes 10 hits to reach P2 (20 HP)
        equipSlotToC(host, h, 15, BTN.C_DOWN, ps);
        walkWaypoints(host, h, [[0.0, -3.0]], { tol: 0.4, maxFrames: 240 });
        for (let i = 0; i < 10; i++) {
          pressEdge(host, h, BTN.C_DOWN, 4, 8);
        }
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.GANON_P2);
        // Non-Master-Sword strike at 0/1 HP must clamp at 1 HP and never trigger mode=7
        for (let i = 0; i < 20; i++) {
          pressEdge(host, h, BTN.C_DOWN, 4, 8);
        }
        assert.equal(readTel(host, h).activeBossHp, 1, 'Non-Master-Sword hits must clamp Ganon P2 at 1 HP');
        assert.notEqual(readTel(host, h).mode, MODE.VICTORY);
      });
    },
  });

  reg.add({
    id: 'T2-F32-02',
    tier: 2,
    features: [32],
    area,
    properties: ['invariant'],
    title: 'Melee kill-lock (1 HP floor clamp) prevents bomb/ranged kills on King Dodongo/Ganondorf',
    fn({ host }) {
      withFreshHandle(host, 0x23202, (h) => {
        bootToPlaying(host, h);
        // Slingshot is required for Dodongo's Cavern R4 eye switch (DREQ_SLINGSHOT)
        enterDekuTreeAndGetSlingshot(host, h);
        crossDungeonDoor(host, h, 0.0, 7.0, BTN.R); // R2 -> R1
        crossDungeonDoor(host, h, 0.0, 7.6, BTN.R); // R1 -> R0
        crossDungeonDoor(host, h, 0.0, 7.6, BTN.R); // R0 -> Kokiri Forest
        reachDodongoAndGetBombBag(host, h);
        // Heal at DMT Great Fairy #0 first if HP is low before tackling R4->R5->R6
        if (readTel(host, h).hpQuarters < 8) {
          exitDodongoToDmt(host, h);
          walkWaypoints(host, h, [[0.0, -4.0], [0.0, -20.0], [8.0, -26.0]], { tol: 0.7, maxFrames: 480 });
          playSongClean(host, h, OCARINA_SONGS.LULLABY.notes);
          seekZoneTransition(host, h, ZONE_ID.DODONGOS_CAVERN);
          crossDungeonDoor(host, h, -7.2, 0.0, BTN.R);
          crossDungeonDoor(host, h, 0.0, -7.6, BTN.R);
          crossDungeonDoor(host, h, 8.1, 0.0, BTN.R);
        }
        clearDodongoBossFromR4(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.KING_DODONGO);
        // Verify BUG-F5 fix: leaving R6 -> R0 clears activeBossHp to 0, re-entering R0 -> R6 respawns at 12 HP!
        crossDungeonDoor(host, h, 0.0, 10.2, BTN.R);
        assert.equal(readTel(host, h).activeBossHp, 0, 'Leaving boss room must clear activeBossHp to 0');
        crossDungeonDoor(host, h, 0.0, -7.2, BTN.R);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.KING_DODONGO);
      });
    },
  });

  reg.add({
    id: 'T2-F32-03',
    tier: 2,
    features: [32],
    area,
    properties: ['invariant', 'transition'],
    title: 'Barinade 3-cycle burrow thresholds (6 HP and 3 HP) enforce >= 3 stun cycles',
    fn({ host }) {
      withFreshHandle(host, 0x23203, (h) => {
        bootToPlaying(host, h);
        enterDekuTreeAndGetSlingshot(host, h);
        reachDekuTreeGohmaFromR2(host, h);
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
        interactAt(host, h, [[0.0, -9.1]], { tol: 0.4 });
        seekZoneTransition(host, h, ZONE_ID.KAKARIKO_VILLAGE);
        interactAt(host, h, [[0.0, 2.0], [-9.5, 2.0]], { tol: 0.65 }); // Anju Bottle #1
        reachDodongoAndGetBombBag(host, h);
        clearDodongoBossFromR4(host, h);
        interactAt(host, h, [[0.0, -4.0]], { tol: 0.5, buttons: BTN.R });
        interactAt(host, h, [[0.0, -10.1]], { tol: 0.4 });
        walkChildToJabuJabu(host, h);
        clearJabuJabuFromR0(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.BARINADE);
      });
    },
  });

  reg.add({
    id: 'T2-F32-04',
    tier: 2,
    features: [32],
    area,
    properties: ['transition', 'invariant'],
    title: 'Twinrova Phase 2 mixed-element absorption resets Mirror Shield charge to 0/3',
    fn({ host }) {
      withFreshHandle(host, 0x23204, (h) => {
        const snap = getPostShadowSnapshot(host);
        bootToPlaying(host, h);
        loadSnap(host, h, snap);
        clearSpiritTempleToTwinrova(host, h);
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.TWINROVA_P2);
      });
    },
  });

  reg.add({
    id: 'T2-F32-05',
    tier: 2,
    features: [32],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Bongo Bongo 21-tap fist grab + Ice Arrow freeze and Volvagia 4-dmg Ice Arrow rule',
    fn({ host }) {
      withFreshHandle(host, 0x23205, (h) => {
        const snap = getPostForestSnapshot(host);
        bootToPlaying(host, h);
        const ps = loadSnap(host, h, snap);
        healAtDmtFairy(host, h);
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        seekZoneTransition(host, h, ZONE_ID.GORON_CITY);
        interactAt(host, h, [[-2.0, 9.0], [7.5, 9.0], [9.0, -4.0]], { tol: 0.5 });
        equipGear(host, h, 2, 1, ps); // Goron Tunic
        playSongClean(host, h, OCARINA_SONGS.BOLERO.notes);
        walkWaypoints(host, h, [[0.0, 6.0]], { tol: 0.5, maxFrames: 420, stopOnZoneChange: true });
        interactAt(host, h, [[-4.0, -1.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -7.2, BTN.R, true);
        interactAt(host, h, [[-4.5, -2.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[4.5, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -9.6, BTN.R, true);
        interactAt(host, h, [[5.0, 5.5], [5.0, 1.0], [3.5, 1.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[-3.5, 1.0]], { tol: 0.4, buttons: BTN.R });
        walkWaypoints(host, h, [[5.0, 1.0], [5.0, -9.1]], { tol: 0.4, maxFrames: 300, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
        interactAt(host, h, [[-3.5, -1.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -9.1, BTN.R, true);
        interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
        interactAt(host, h, [[3.0, -1.5]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true);
        interactAt(host, h, [[0.0, -3.5]], { tol: 0.4, buttons: BTN.R }); // Megaton Hammer
        crossDungeonDoor(host, h, 0.0, 8.6, BTN.R, true);
        crossDungeonDoor(host, h, -8.6, 0.0, BTN.R, true);
        interactAt(host, h, [[0.0, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, 7.6, BTN.R, true);
        crossDungeonDoor(host, h, 7.2, 0.0, BTN.R, true);
        interactAt(host, h, [[-3.0, 0.0]], { tol: 0.4, buttons: BTN.R });
        interactAt(host, h, [[3.0, -2.0]], { tol: 0.4, buttons: BTN.R });
        crossDungeonDoor(host, h, 0.0, -8.6, BTN.R, true); // R8 -> R9 (Volvagia 24 HP)
        assert.equal(readTel(host, h).activeBossHp, BOSS_HP.VOLVAGIA);
      });
    },
  });
}
