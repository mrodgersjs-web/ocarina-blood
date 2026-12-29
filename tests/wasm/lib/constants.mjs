import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '../../..');
export const DEFAULT_WASM_PATH = path.resolve(DEFAULT_PROJECT_ROOT, 'web/ocarina.wasm');

export const MOCK_CUSTOM_SECTION_NAME = 'ocarina_mock_fixture';

export const FORBIDDEN_HOST_PATH_MARKERS = Object.freeze([
  '/home/antigravity',
  '/Users/',
  'C:\\Users\\',
]);

export const RUNTIME_EXPORTS = Object.freeze([
  Object.freeze({ name: 'memory', kind: 'memory' }),
  Object.freeze({ name: 'blood_alloc', kind: 'function' }),
  Object.freeze({ name: 'blood_free', kind: 'function' }),
  Object.freeze({ name: '__blood_last_trap_ptr', kind: 'function' }),
]);

export const OCARINA_EXPORTS = Object.freeze([
  'ocarina_abi_version',
  'ocarina_init',
  'ocarina_reset',
  'ocarina_destroy',
  'ocarina_step_frame',
  'ocarina_framebuffer_width',
  'ocarina_framebuffer_height',
  'ocarina_framebuffer_len',
  'ocarina_render_rgba',
  'ocarina_audio_sample_rate',
  'ocarina_audio_samples_per_frame',
  'ocarina_drain_audio',
  'ocarina_save_max_len',
  'ocarina_save_export',
  'ocarina_save_load',
  'ocarina_is_save_dirty',
  'ocarina_clear_save_dirty',
  'ocarina_read_telemetry',
  'ocarina_root',
]);

export const ABI = Object.freeze({
  VERSION: 1,
  FB_WIDTH: 320,
  FB_HEIGHT: 240,
  FB_PIXELS: 320 * 240,
  FB_BYTES: 320 * 240 * 4,
  AUDIO_RATE: 48000,
  AUDIO_SPF: 800,
  AUDIO_DRAIN_CAP: 3200,
  SRAM_BYTES: 4096,
  SRAM_HEADER_BYTES: 16,
  SRAM_SLOT_BYTES: 1356,
  SRAM_SLOT_COUNT: 3,
  SRAM_SLOT_OFFSETS: Object.freeze([16, 1372, 2728, 4084]),
  SRAM_PAD_OFFSET: 4084,
  SRAM_PAD_BYTES: 8,
  SRAM_CRC_OFFSET: 4092,
  SRAM_MAGIC: 'OOTB',
  SRAM_VERSION: 1,
  TELEMETRY_WORDS: 20,
  ROOT_MAGIC: 0x4F4F5436,
});

export const BTN = Object.freeze({
  NONE: 0x0000,
  A: 0x0001,
  B: 0x0002,
  Z: 0x0004,
  R: 0x0008,
  L: 0x0010,
  START: 0x0020,
  C_UP: 0x0040,
  C_DOWN: 0x0080,
  C_LEFT: 0x0100,
  C_RIGHT: 0x0200,
  D_UP: 0x0400,
  D_DOWN: 0x0800,
  D_LEFT: 0x1000,
  D_RIGHT: 0x2000,
  VALID_MASK: 0x3FFF,
  RESERVED_MASK: 0xFFFFC000 >>> 0,
});

export const STEP_FLAGS = Object.freeze({
  OK: 0x01,
  SAVE_DIRTY: 0x02,
  AUDIO_READY: 0x04,
  OCARINA_ACTIVE: 0x08,
  Z_TARGET_ACTIVE: 0x10,
  HAPTIC_PULSE: 0x20,
});

export const MODE = Object.freeze({
  TITLE: 0,
  FILE_SELECT: 1,
  PLAYING: 2,
  PAUSE: 3,
  DIALOGUE: 4,
  OCARINA: 5,
  GAME_OVER: 6,
  VICTORY: 7,
});

export const ERA = Object.freeze({
  CHILD: 0,
  ADULT: 1,
});

// Authoritative PROJECT.md Contract #4 Canonical N64 Navi Colors
export const Z_TARGET = Object.freeze({
  OFF: 0,
  FREE_SNAP: 1,
  BLUE_NPC: 2,
  YELLOW_ENEMY: 3,
  GREEN_SECRET: 4,
});

// Authoritative PROJECT.md Contract #4 a_context_action (flags b8..11, 0..=12)
export const A_CONTEXT = Object.freeze({
  NONE: 0,
  ROLL: 1,
  ATTACK: 2,
  CHECK: 3,
  SPEAK: 4,
  OPEN: 5,
  CLIMB: 6,
  GRAB: 7,
  DROP: 8,
  THROW: 9,
  SWIM_DIVE: 10,
  MOUNT: 11,
  PUT_AWAY: 12,
  MAX_CODE: 12,
});

// Authoritative PROJECT.md Contract #3 Canonical Zone IDs (0..=32)
export const ZONE_ID = Object.freeze({
  KOKIRI_FOREST: 0,
  LOST_WOODS: 1,
  SACRED_FOREST_MEADOW: 2,
  HYRULE_FIELD: 3,
  LON_LON_RANCH: 4,
  CASTLE_TOWN_MARKET: 5,
  TEMPLE_OF_TIME: 6,
  CASTLE_EXTERIOR: 7,
  KAKARIKO_VILLAGE: 8,
  KAKARIKO_GRAVEYARD: 9,
  DEATH_MOUNTAIN_TRAIL: 10,
  GORON_CITY: 11,
  DEATH_MOUNTAIN_CRATER: 12,
  ZORAS_RIVER: 13,
  ZORAS_DOMAIN: 14,
  ZORAS_FOUNTAIN: 15,
  LAKE_HYLIA: 16,
  GERUDO_VALLEY: 17,
  GERUDOS_FORTRESS: 18,
  HAUNTED_WASTELAND: 19,
  DESERT_COLOSSUS: 20,
  GREAT_DEKU_TREE: 21,
  DODONGOS_CAVERN: 22,
  JABU_JABUS_BELLY: 23,
  ICE_CAVERN: 24,
  BOTTOM_OF_THE_WELL: 25,
  FOREST_TEMPLE: 26,
  FIRE_TEMPLE: 27,
  WATER_TEMPLE: 28,
  SHADOW_TEMPLE: 29,
  SPIRIT_TEMPLE: 30,
  GERUDOS_TRAINING_GROUND: 31,
  GANONS_CASTLE: 32,
  MAX_ZONE_ID: 32,
});

export const FLOWING_CLOCK_ZONES = Object.freeze(new Set([
  ZONE_ID.HYRULE_FIELD,
  ZONE_ID.DEATH_MOUNTAIN_TRAIL,
  ZONE_ID.ZORAS_RIVER,
  ZONE_ID.LAKE_HYLIA,
  ZONE_ID.GERUDO_VALLEY,
  ZONE_ID.DESERT_COLOSSUS,
]));

export const STATIC_CLOCK_ZONES = Object.freeze(new Set([
  ZONE_ID.KOKIRI_FOREST,
  ZONE_ID.LOST_WOODS,
  ZONE_ID.SACRED_FOREST_MEADOW,
  ZONE_ID.LON_LON_RANCH,
  ZONE_ID.CASTLE_TOWN_MARKET,
  ZONE_ID.TEMPLE_OF_TIME,
  ZONE_ID.CASTLE_EXTERIOR,
  ZONE_ID.KAKARIKO_VILLAGE,
  ZONE_ID.KAKARIKO_GRAVEYARD,
  ZONE_ID.GORON_CITY,
  ZONE_ID.DEATH_MOUNTAIN_CRATER,
  ZONE_ID.ZORAS_DOMAIN,
  ZONE_ID.ZORAS_FOUNTAIN,
  ZONE_ID.GERUDOS_FORTRESS,
  ZONE_ID.HAUNTED_WASTELAND,
  ZONE_ID.GREAT_DEKU_TREE,
  ZONE_ID.DODONGOS_CAVERN,
  ZONE_ID.JABU_JABUS_BELLY,
  ZONE_ID.ICE_CAVERN,
  ZONE_ID.BOTTOM_OF_THE_WELL,
  ZONE_ID.FOREST_TEMPLE,
  ZONE_ID.FIRE_TEMPLE,
  ZONE_ID.WATER_TEMPLE,
  ZONE_ID.SHADOW_TEMPLE,
  ZONE_ID.SPIRIT_TEMPLE,
  ZONE_ID.GERUDOS_TRAINING_GROUND,
  ZONE_ID.GANONS_CASTLE,
]));

export const STONE_MEDALLION_BIT = Object.freeze({
  EMERALD: 0,
  RUBY: 1,
  SAPPHIRE: 2,
  LIGHT: 3,
  FOREST: 4,
  FIRE: 5,
  WATER: 6,
  SHADOW: 7,
  SPIRIT: 8,
  VALID_MASK: 0x1FF,
});

// Authoritative PROJECT.md Contract #4 songs_mask (bits 0..=12, mask 0x1FFF)
export const SONG_BIT = Object.freeze({
  LULLABY: 0,
  EPONA: 1,
  SARIA: 2,
  SUN: 3,
  TIME: 4,
  STORMS: 5,
  MINUET: 6,
  BOLERO: 7,
  SERENADE: 8,
  NOCTURNE: 9,
  REQUIEM: 10,
  PRELUDE: 11,
  SCARECROW: 12,
  VALID_MASK: 0x1FFF,
});

// Sounding pitches D5..D6 per PROJECT.md F29 (written treble notation D4..D5)
export const OCARINA_NOTES = Object.freeze({
  D5: Object.freeze({ id: 0, btn: BTN.A, hz: 587.33, written: 'D4', domId: 'btn-oca-d4' }),
  F5: Object.freeze({ id: 1, btn: BTN.C_DOWN, hz: 698.46, written: 'F4', domId: 'btn-oca-f4' }),
  A5: Object.freeze({ id: 2, btn: BTN.C_RIGHT, hz: 880.00, written: 'A4', domId: 'btn-oca-a4' }),
  B5: Object.freeze({ id: 3, btn: BTN.C_LEFT, hz: 987.77, written: 'B4', domId: 'btn-oca-b4' }),
  D6: Object.freeze({ id: 4, btn: BTN.C_UP, hz: 1174.66, written: 'D5', domId: 'btn-oca-d5' }),
});

export const OCARINA_NOTE_LIST = Object.freeze([
  OCARINA_NOTES.D5,
  OCARINA_NOTES.F5,
  OCARINA_NOTES.A5,
  OCARINA_NOTES.B5,
  OCARINA_NOTES.D6,
]);

// Canonical 12 songs keyed by PROJECT.md Contract #4 bit indices 0..11
// Note IDs: 0=A(D5), 1=CD(F5), 2=CR(A5), 3=CL(B5), 4=CU(D6)
export const OCARINA_SONGS = Object.freeze({
  LULLABY: Object.freeze({ bit: SONG_BIT.LULLABY, name: "Zelda's Lullaby", notes: [3, 4, 2, 3, 4, 2], warpZone: null }),
  EPONA: Object.freeze({ bit: SONG_BIT.EPONA, name: "Epona's Song", notes: [4, 3, 2, 4, 3, 2], warpZone: null }),
  SARIA: Object.freeze({ bit: SONG_BIT.SARIA, name: "Saria's Song", notes: [1, 2, 3, 1, 2, 3], warpZone: null }),
  SUN: Object.freeze({ bit: SONG_BIT.SUN, name: "Sun's Song", notes: [2, 1, 4, 2, 1, 4], warpZone: null }),
  TIME: Object.freeze({ bit: SONG_BIT.TIME, name: 'Song of Time', notes: [2, 0, 1, 2, 0, 1], warpZone: null }),
  STORMS: Object.freeze({ bit: SONG_BIT.STORMS, name: 'Song of Storms', notes: [0, 1, 4, 0, 1, 4], warpZone: null }),
  MINUET: Object.freeze({ bit: SONG_BIT.MINUET, name: 'Minuet of Forest', notes: [0, 4, 3, 2, 3, 2], warpZone: ZONE_ID.SACRED_FOREST_MEADOW }),
  BOLERO: Object.freeze({ bit: SONG_BIT.BOLERO, name: 'Bolero of Fire', notes: [1, 0, 1, 0, 2, 1, 2, 1], warpZone: ZONE_ID.DEATH_MOUNTAIN_CRATER }),
  SERENADE: Object.freeze({ bit: SONG_BIT.SERENADE, name: 'Serenade of Water', notes: [0, 1, 2, 2, 3], warpZone: ZONE_ID.LAKE_HYLIA }),
  NOCTURNE: Object.freeze({ bit: SONG_BIT.NOCTURNE, name: 'Nocturne of Shadow', notes: [3, 2, 2, 0, 3, 2, 1], warpZone: ZONE_ID.KAKARIKO_GRAVEYARD }),
  REQUIEM: Object.freeze({ bit: SONG_BIT.REQUIEM, name: 'Requiem of Spirit', notes: [0, 1, 0, 2, 1, 0], warpZone: ZONE_ID.DESERT_COLOSSUS }),
  PRELUDE: Object.freeze({ bit: SONG_BIT.PRELUDE, name: 'Prelude of Light', notes: [4, 2, 4, 2, 3, 4], warpZone: ZONE_ID.TEMPLE_OF_TIME }),
});

export const OCARINA_SONG_LIST = Object.freeze(Object.values(OCARINA_SONGS));

// Authoritative PROJECT.md F32 Boss HP Table
export const BOSS_HP = Object.freeze({
  QUEEN_GOHMA: 10,
  KING_DODONGO: 12,
  BARINADE: 10,
  PHANTOM_GANON_P1: 3,
  PHANTOM_GANON_P2: 24,
  VOLVAGIA: 24,
  MORPHA: 20,
  BONGO_BONGO: 36,
  TWINROVA_P1: 4,
  TWINROVA_P2: 24,
  GANONDORF: 40,
  GANON_P1: 10,
  GANON_P2: 20,
});

// Authoritative PROJECT.md F20..F25 Small Key Budgets
export const DUNGEON_SMALL_KEYS = Object.freeze({
  [ZONE_ID.GREAT_DEKU_TREE]: 0,
  [ZONE_ID.DODONGOS_CAVERN]: 0,
  [ZONE_ID.JABU_JABUS_BELLY]: 0,
  [ZONE_ID.ICE_CAVERN]: 0,
  [ZONE_ID.BOTTOM_OF_THE_WELL]: 3,
  [ZONE_ID.FOREST_TEMPLE]: 5,
  [ZONE_ID.FIRE_TEMPLE]: 8,
  [ZONE_ID.WATER_TEMPLE]: 6,
  [ZONE_ID.SHADOW_TEMPLE]: 5,
  [ZONE_ID.SPIRIT_TEMPLE]: 5,
  [ZONE_ID.GERUDOS_TRAINING_GROUND]: 9,
  [ZONE_ID.GANONS_CASTLE]: 2,
});

export const FORMAL_PROPERTIES = Object.freeze([
  'state',
  'transition',
  'precondition',
  'postcondition',
  'invariant',
  'liveness',
]);

export function decodeStepFlags(raw) {
  const u = raw >>> 0;
  return {
    raw: u,
    ok: (u & STEP_FLAGS.OK) !== 0 ? 1 : 0,
    saveDirty: (u & STEP_FLAGS.SAVE_DIRTY) !== 0 ? 1 : 0,
    audioReady: (u & STEP_FLAGS.AUDIO_READY) !== 0 ? 1 : 0,
    ocarinaActive: (u & STEP_FLAGS.OCARINA_ACTIVE) !== 0 ? 1 : 0,
    zTargetActive: (u & STEP_FLAGS.Z_TARGET_ACTIVE) !== 0 ? 1 : 0,
    hapticPulse: (u & STEP_FLAGS.HAPTIC_PULSE) !== 0 ? 1 : 0,
  };
}

export function decodeTelemetry(u32) {
  const keysWord = u32[12] >>> 0;
  const flags = u32[19] >>> 0;
  const linkXQ8 = u32[4] | 0;
  const linkYQ8 = u32[5] | 0;
  const linkZQ8 = u32[6] | 0;
  return {
    mode: u32[0] >>> 0,
    zoneId: u32[1] >>> 0,
    era: u32[2] >>> 0,
    timeOfDay: u32[3] >>> 0,
    linkXQ8,
    linkYQ8,
    linkZQ8,
    linkX: linkXQ8 / 256.0,
    linkY: linkYQ8 / 256.0,
    linkZ: linkZQ8 / 256.0,
    linkYawU16: u32[7] >>> 0,
    hpQuarters: u32[8] >>> 0,
    maxHpQuarters: u32[9] >>> 0,
    magic: u32[10] >>> 0,
    rupees: u32[11] >>> 0,
    keysRaw: keysWord,
    smallKeys: keysWord & 0xFF,
    hasBossKey: ((keysWord >> 8) & 1) === 1,
    hasDungeonMap: ((keysWord >> 9) & 1) === 1,
    hasCompass: ((keysWord >> 10) & 1) === 1,
    stonesMedallionsMask: u32[13] >>> 0,
    songsMask: u32[14] >>> 0,
    zTargetActive: u32[15] >>> 0,
    ocarinaActive: u32[16] >>> 0,
    activeBossHp: u32[17] >>> 0,
    frameLo: u32[18] >>> 0,
    flagsRaw: flags,
    saveDirty: (flags & 1) === 1 ? 1 : 0,
    onEpona: ((flags >> 1) & 1) === 1,
    lensActive: ((flags >> 2) & 1) === 1,
    shieldUp: ((flags >> 3) & 1) === 1,
    swordSwing: ((flags >> 4) & 1) === 1,
    doubleDefense: ((flags >> 5) & 1) === 1,
    magicTier: (flags >> 6) & 0x3,
    aContextAction: (flags >> 8) & 0xF,
    hapticPulse: ((flags >> 12) & 1) === 1 ? 1 : 0,
    songFlashId: (flags >> 13) & 0x7,
  };
}

export function formatTelemetrySummary(t) {
  return (
    `mode=${t.mode} zone=${t.zoneId} era=${t.era} tod=0x${t.timeOfDay.toString(16)} ` +
    `pos=(${t.linkX.toFixed(2)},${t.linkY.toFixed(2)},${t.linkZ.toFixed(2)}) yaw=${t.linkYawU16} ` +
    `hp=${t.hpQuarters}/${t.maxHpQuarters} mp=${t.magic} r=${t.rupees} keys=0x${t.keysRaw.toString(16)} ` +
    `stones=0x${t.stonesMedallionsMask.toString(16)} songs=0x${t.songsMask.toString(16)} ` +
    `z=${t.zTargetActive} oca=${t.ocarinaActive} bossHp=${t.activeBossHp} f=${t.frameLo} flags=0x${t.flagsRaw.toString(16)}`
  );
}
