/* Sculpted procedural characters, NPCs, enemies and Epona built from smooth primitives.
 * All meshes are emitted into the 'white' bucket with vertex colors so the world shader
 * provides sun lighting, shadows, fog and bloom on luminous elements.
 */

function hx(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function root(x, y, z, yaw) {
  const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
  return {
    box(b, lx, ly, lz, sx, sy, sz, col, opts = {}) {
      const rx = lx * c + lz * s, rz = -lx * s + lz * c;
      b.box('white', x + rx, y + ly, z + rz, sx, sy, sz, col, { yaw: (opts.yaw || 0) + yaw, uvScale: 0.25 });
    },
    cyl(b, lx, ly, lz, r0, r1, h, col, opts = {}) {
      const rx = lx * c + lz * s, rz = -lx * s + lz * c;
      b.cylinder('white', x + rx, y + ly, z + rz, r0, r1, h, { ...opts, col });
    },
    sph(b, lx, ly, lz, rx, ry, rz, col, opts = {}) {
      const ax = lx * c + lz * s, az = -lx * s + lz * c;
      b.sphere('white', x + ax, y + ly, z + az, rx, ry, rz, { ...opts, col });
    },
    cone(b, lx, ly, lz, r, h, col) {
      const ax = lx * c + lz * s, az = -lx * s + lz * c;
      b.cylinder('white', x + ax, y + ly, z + az, r, 0.01, h, { seg: 10, col });
    },
  };
}

const SKIN = hx('#f0c09a');
const SKIN_DARK = hx('#b57a4e');
const GREEN = hx('#2f9a46');
const GREEN_DARK = hx('#1b6b31');
const CREAM = hx('#e8dcc0');
const BROWN = hx('#6b4524');
const BROWN_LIGHT = hx('#8f5f34');
const BLONDE = hx('#e8c04e');
const SILVER = hx('#c9d4e0');
const GOLD = hx('#e2b447');
const DARK = hx('#17141c');

// ---------------------------------------------------------------- Link
export function addLink(b, st) {
  const adult = (st.tel && st.tel.era === 1);
  const sc = adult ? 1.32 : 1.0;
  const { px, py, pz, yaw, time } = st;
  const t = root(px, py, pz, yaw);
  const speed = st.speed || 0;
  const moving = speed > 0.8;
  const phase = time * (moving ? 9.0 : 1.7);
  const swing = st.tel && st.tel.sword_swing ? 1 : 0;
  const shield = st.tel && st.tel.shield_up ? 1 : 0;
  const bob = moving ? Math.abs(Math.sin(phase)) * 0.045 * sc : Math.sin(phase) * 0.015 * sc;
  const legSwing = moving ? Math.sin(phase) * 0.17 * sc : 0;
  const armSwing = moving ? Math.sin(phase + Math.PI) * 0.16 * sc : 0;
  const y0 = bob;

  // ---- legs / boots (rounded articulated) ----
  for (const side of [-1, 1]) {
    const zOff = side === 1 ? legSwing : -legSwing;
    // thigh + shin tights
    t.cyl(b, side * 0.115 * sc, 0.20 * sc + y0 * 0.3, zOff * 0.55, 0.075 * sc, 0.085 * sc, 0.24 * sc, CREAM, { seg: 10 });
    t.sph(b, side * 0.115 * sc, 0.19 * sc + y0 * 0.3, zOff * 0.55, 0.085 * sc, 0.08 * sc, 0.08 * sc, CREAM, { segU: 10, segV: 6 });
    // boots (brown leather shaft + rounded toe + lighter sole)
    t.cyl(b, side * 0.115 * sc, 0.06 * sc + Math.max(0, zOff) * 0.35, zOff * 0.9, 0.080 * sc, 0.090 * sc, 0.17 * sc, BROWN, { seg: 10 });
    t.sph(b, side * 0.115 * sc, 0.072 * sc + Math.max(0, zOff) * 0.35, zOff * 0.9 + 0.075 * sc, 0.092 * sc, 0.062 * sc, 0.115 * sc, BROWN_LIGHT, { segU: 10, segV: 6 });
    t.box(b, side * 0.115 * sc, 0.02 * sc, zOff * 0.9 + 0.03 * sc, 0.175 * sc, 0.035 * sc, 0.29 * sc, hx('#3a2412'));
    // cuff
    t.cyl(b, side * 0.115 * sc, 0.215 * sc, zOff * 0.65, 0.093 * sc, 0.090 * sc, 0.045 * sc, hx('#8a5c30'), { seg: 10 });
  }

  // ---- tunic: flared skirt + fitted torso + belt ----
  t.cyl(b, 0, 0.26 * sc + y0 * 0.5, 0, 0.29 * sc, 0.23 * sc, 0.30 * sc, GREEN, { seg: 16 });
  t.cyl(b, 0, 0.24 * sc + y0 * 0.5, 0, 0.295 * sc, 0.285 * sc, 0.055 * sc, GREEN_DARK, { seg: 16 });
  t.sph(b, 0, 0.60 * sc + y0 * 0.6, 0, 0.215 * sc, 0.24 * sc, 0.175 * sc, GREEN, { segU: 14, segV: 9 });
  t.cyl(b, 0, 0.50 * sc + y0 * 0.6, 0, 0.225 * sc, 0.215 * sc, 0.13 * sc, GREEN, { seg: 16 });
  // belt + buckle + pouch
  t.cyl(b, 0, 0.535 * sc + y0 * 0.6, 0, 0.232 * sc, 0.228 * sc, 0.075 * sc, BROWN, { seg: 16 });
  t.box(b, 0.02 * sc, 0.57 * sc + y0 * 0.6, 0.225 * sc, 0.095 * sc, 0.085 * sc, 0.035 * sc, GOLD);
  t.cyl(b, -0.22 * sc, 0.40 * sc, -0.05 * sc, 0.06 * sc, 0.05 * sc, 0.10 * sc, hx('#6d4726'), { seg: 8 });
  // collar + undershirt neck
  t.cyl(b, 0, 0.74 * sc + y0 * 0.6, 0, 0.13 * sc, 0.09 * sc, 0.055 * sc, CREAM, { seg: 12 });
  t.cyl(b, 0, 0.78 * sc + y0 * 0.6, 0, 0.065 * sc, 0.06 * sc, 0.055 * sc, SKIN, { seg: 10 });

  // ---- arms: shoulder, upper sleeve, elbow, gauntlet, hand ----
  for (const side of [-1, 1]) {
    const sh = (side === 1 && swing) ? 1.25 : (side === -1 && shield ? 0.8 : 0);
    const swingA = side === 1 ? (swing ? Math.sin(time * 18) * 1.0 : armSwing) : (shield ? 0.55 : armSwing * 0.7);
    const armX = side * 0.285 * sc;
    const armZ = 0.05 * sc + (side === 1 ? swingA * 0.28 * sc : swingA * 0.12 * sc);
    t.sph(b, armX, 0.66 * sc + y0 * 0.6, armZ, 0.105 * sc, 0.11 * sc, 0.105 * sc, GREEN, { segU: 11, segV: 7 });
    t.cyl(b, armX + side * 0.03 * sc, 0.49 * sc + sh * 0.02 * sc, armZ + swingA * 0.12 * sc, 0.085 * sc, 0.072 * sc, 0.18 * sc, GREEN, { seg: 10 });
    t.sph(b, armX + side * 0.04 * sc, 0.47 * sc, armZ + swingA * 0.16 * sc, 0.075 * sc, 0.075 * sc, 0.075 * sc, GREEN_DARK, { segU: 9, segV: 6 });
    // brown leather gauntlet
    t.cyl(b, armX + side * 0.045 * sc, 0.30 * sc + swingA * 0.08 * sc, armZ + swingA * 0.30 * sc, 0.080 * sc, 0.075 * sc, 0.17 * sc, BROWN, { seg: 10 });
    t.cyl(b, armX + side * 0.045 * sc, 0.455 * sc + swingA * 0.06 * sc, armZ + swingA * 0.24 * sc, 0.088 * sc, 0.080 * sc, 0.045 * sc, hx('#9a6a3c'), { seg: 10 });
    // hand + knuckles
    t.sph(b, armX + side * 0.05 * sc, 0.26 * sc + swingA * 0.12 * sc, armZ + swingA * 0.38 * sc, 0.065 * sc, 0.07 * sc, 0.065 * sc, SKIN, { segU: 10, segV: 7 });
  }

  // ---- sculpted head, face, hair, ears ----
  const headY = 0.99 * sc + y0 * 0.7;
  const tilt = Math.sin(time * 1.3) * 0.015 * sc;
  t.sph(b, 0, headY + tilt, 0.01 * sc, 0.16 * sc, 0.175 * sc, 0.155 * sc, SKIN, { segU: 16, segV: 11 });
  // cheek/jaw taper
  t.sph(b, 0, headY - 0.07 * sc + tilt, 0.03 * sc, 0.115 * sc, 0.09 * sc, 0.115 * sc, SKIN, { segU: 12, segV: 8 });
  // nose + brow
  t.sph(b, 0, headY + 0.005 * sc, 0.16 * sc, 0.025 * sc, 0.032 * sc, 0.028 * sc, hx('#eab68e'), { segU: 8, segV: 5 });
  // eyes: white sclera + blue iris + pupil highlight
  for (const side of [-1, 1]) {
    t.sph(b, side * 0.062 * sc, headY + 0.022 * sc, 0.133 * sc, 0.034 * sc, 0.040 * sc, 0.020 * sc, hx('#f8f4ea'), { segU: 10, segV: 6 });
    t.sph(b, side * 0.062 * sc, headY + 0.022 * sc, 0.151 * sc, 0.020 * sc, 0.024 * sc, 0.014 * sc, hx('#2456a6'), { segU: 9, segV: 6 });
    t.sph(b, side * 0.062 * sc, headY + 0.028 * sc, 0.163 * sc, 0.008 * sc, 0.009 * sc, 0.006 * sc, hx('#0f1a30'), { segU: 6, segV: 4 });
    // brows
    t.box(b, side * 0.062 * sc, headY + 0.072 * sc, 0.142 * sc, 0.055 * sc, 0.014 * sc, 0.02 * sc, hx('#c79a3e'));
    // pointed Hylian ears
    t.cyl(b, side * 0.165 * sc, headY + 0.01 * sc, 0.0, 0.048 * sc, 0.008, 0.11 * sc, SKIN, { seg: 8 });
  }
  // mouth
  t.box(b, 0, headY - 0.055 * sc, 0.155 * sc, 0.045 * sc, 0.012 * sc, 0.012 * sc, hx('#a4594a'));
  // golden hair: crown cap, fringe bangs, long side locks
  t.sph(b, 0, headY + 0.075 * sc + tilt, -0.02 * sc, 0.172 * sc, 0.135 * sc, 0.165 * sc, BLONDE, { segU: 14, segV: 8 });
  for (const side of [-1, 1]) {
    t.box(b, side * 0.148 * sc, headY - 0.05 * sc, 0.045 * sc, 0.060 * sc, 0.22 * sc, 0.085 * sc, BLONDE);
    t.sph(b, side * 0.10 * sc, headY + 0.095 * sc, 0.115 * sc, 0.065 * sc, 0.08 * sc, 0.075 * sc, BLONDE, { segU: 9, segV: 6 });
  }
  t.sph(b, 0, headY + 0.105 * sc, 0.12 * sc, 0.085 * sc, 0.075 * sc, 0.07 * sc, BLONDE, { segU: 10, segV: 7 });

  // ---- pointed cap with trailing sway ----
  const capSway = Math.sin(time * 3.1) * 0.085 + (moving ? Math.sin(phase * 0.5) * 0.06 : 0);
  t.cyl(b, 0, headY + 0.13 * sc + tilt, -0.01 * sc, 0.175 * sc, 0.13 * sc, 0.10 * sc, GREEN, { seg: 18 });
  t.cyl(b, 0, headY + 0.14 * sc + tilt, -0.01 * sc, 0.178 * sc, 0.175 * sc, 0.03 * sc, GREEN_DARK, { seg: 18 });
  t.cyl(b, capSway * 0.55, headY + 0.23 * sc, -0.045 * sc, 0.125 * sc, 0.07 * sc, 0.15 * sc, GREEN, { seg: 14 });
  t.cyl(b, capSway * 1.15, headY + 0.36 * sc, -0.12 * sc, 0.07 * sc, 0.04 * sc, 0.19 * sc, GREEN_DARK, { seg: 12 });
  t.cyl(b, capSway * 2.0, headY + 0.48 * sc, -0.25 * sc, 0.04 * sc, 0.008, 0.24 * sc, GREEN_DARK, { seg: 10 });

  // ---- Hylian shield on back (visible from the behind camera) ----
  if (shield) {
    // raised Hylian shield held in front-left
    t.box(b, -0.34 * sc, 0.52 * sc, 0.26 * sc, 0.42 * sc, 0.50 * sc, 0.06 * sc, hx('#2450a6'), { yaw: 0.35 });
    t.box(b, -0.34 * sc, 0.52 * sc, 0.29 * sc, 0.46 * sc, 0.08 * sc, 0.07 * sc, GOLD, { yaw: 0.35 });
    t.box(b, -0.34 * sc, 0.80 * sc, 0.29 * sc, 0.46 * sc, 0.08 * sc, 0.07 * sc, GOLD, { yaw: 0.35 });
    t.box(b, -0.34 * sc, 0.28 * sc, 0.29 * sc, 0.30 * sc, 0.07 * sc, 0.07 * sc, GOLD, { yaw: 0.35 });
  } else {
    // Hylian shield strapped across the back (vertical plate, gold trim, Triforce crest)
    t.box(b, 0.02 * sc, 0.54 * sc, -0.29 * sc, 0.50 * sc, 0.56 * sc, 0.06 * sc, hx('#2450a6'));
    t.box(b, 0.02 * sc, 0.81 * sc, -0.27 * sc, 0.54 * sc, 0.07 * sc, 0.08 * sc, GOLD);
    t.box(b, 0.02 * sc, 0.27 * sc, -0.27 * sc, 0.54 * sc, 0.07 * sc, 0.08 * sc, GOLD);
    t.box(b, -0.24 * sc, 0.54 * sc, -0.27 * sc, 0.07 * sc, 0.56 * sc, 0.08 * sc, GOLD);
    t.box(b, 0.28 * sc, 0.54 * sc, -0.27 * sc, 0.07 * sc, 0.56 * sc, 0.08 * sc, GOLD);
    t.box(b, 0.02 * sc, 0.55 * sc, -0.325 * sc, 0.34 * sc, 0.38 * sc, 0.03 * sc, hx('#1f4a98'));
    // Triforce triangle crest (three glowing gold wedges)
    for (let k = 0; k < 3; k++) {
      const a = -Math.PI / 2 + k * (Math.PI * 2 / 3) + Math.PI / 2;
      t.box(b, 0.02 * sc + Math.cos(a) * 0.10 * sc, 0.55 * sc + Math.sin(a) * 0.10 * sc, -0.345 * sc, 0.10 * sc, 0.10 * sc, 0.02 * sc, [1.6, 1.3, 0.45], { yaw: 0.78 });
    }
    t.box(b, 0.02 * sc, 0.36 * sc, -0.35 * sc, 0.12 * sc, 0.14 * sc, 0.02 * sc, hx('#d33c3c'));
  }

  // ---- scabbard + sheathed Master Sword diagonally across the back ----
  t.cyl(b, -0.20 * sc, 0.32 * sc, -0.20 * sc, 0.035 * sc, 0.03 * sc, 0.55 * sc, hx('#3a2a1c'), { seg: 8 });
  // blade rise above the right shoulder
  t.cyl(b, 0.18 * sc, 0.82 * sc, -0.26 * sc, 0.04 * sc, 0.03 * sc, 0.46 * sc, SILVER, { seg: 8 });
  t.box(b, 0.18 * sc, 0.80 * sc, -0.27 * sc, 0.28 * sc, 0.055 * sc, 0.055 * sc, GOLD, { yaw: 0.5 });
  t.cyl(b, 0.18 * sc, 0.84 * sc, -0.26 * sc, 0.035 * sc, 0.03 * sc, 0.12 * sc, hx('#2c2a7a'), { seg: 8 });

  // ---- drawn sword swing animation ----
  if (swing) {
    const ang = Math.sin(time * 16) * 1.15;
    const bx = 0.34 * sc + Math.sin(ang) * 0.22 * sc;
    const by = 0.76 * sc + Math.cos(ang) * 0.14 * sc;
    const bz = 0.20 * sc + Math.cos(ang) * 0.40 * sc;
    t.box(b, bx, by, bz, 0.075 * sc, 0.055 * sc, 0.90 * sc, SILVER, { yaw: ang });
    t.box(b, bx - Math.sin(ang) * 0.5 * sc, by - 0.5 * sc, bz - Math.cos(ang) * 0.5 * sc, 0.08 * sc, 0.05 * sc, 0.38 * sc, SILVER, { yaw: ang });
    t.box(b, 0.34 * sc + Math.sin(ang) * 0.12 * sc, 0.76 * sc, 0.16 * sc + Math.cos(ang) * 0.22 * sc, 0.20 * sc, 0.06 * sc, 0.08 * sc, GOLD, { yaw: ang });
  }
}

// ---------------------------------------------------------------- Navi
export function addNavi(b, st) {
  const { px, py, pz, yaw, time, tel } = st;
  const target = tel && tel.z_target_active ? tel.z_target_active : 0;
  let col = [2.6, 2.4, 1.2];
  if (target === 2) col = [1.2, 2.4, 3.0];
  else if (target === 3) col = [2.8, 2.2, 0.8];
  else if (target === 4) col = [1.2, 2.8, 1.4];
  const orbitR = 0.85;
  const ox = px + Math.cos(time * 1.7) * orbitR;
  const oy = py + 1.55 + Math.sin(time * 2.3) * 0.16;
  const oz = pz + Math.sin(time * 1.7) * orbitR - 0.35;
  b.sphere('white', ox, oy, oz, 0.085, 0.085, 0.085, col, { segU: 10, segV: 7 });
  // wings (two translucent-looking bright triangles each side)
  for (const side of [-1, 1]) {
    for (let w = 0; w < 2; w++) {
      const flap = Math.sin(time * 14 + w * 1.4) * 0.10;
      const bx = ox + side * 0.05, by = oy + 0.02, bz = oz;
      const tipx = ox + side * (0.30 + w * 0.12);
      const tipy = oy + 0.20 + flap - w * 0.06;
      b.tri('white', [bx, by, bz], [tipx, tipy, bz + 0.06], [tipx, tipy - 0.10, bz - 0.04], [col[0] * 0.55, col[1] * 0.6, col[2] * 0.65]);
    }
  }
  // trailing sparkles
  for (let i = 1; i <= 4; i++) {
    const tt = time - i * 0.09;
    const tx = px + Math.cos(tt * 1.7) * orbitR;
    const ty = py + 1.55 + Math.sin(tt * 2.3) * 0.16;
    const tz = pz + Math.sin(tt * 1.7) * orbitR - 0.35;
    const k = 1 - i * 0.18;
    b.sphere('white', tx, ty, tz, 0.03 * k, 0.03 * k, 0.03 * k, [col[0] * 0.7 * k, col[1] * 0.7 * k, col[2] * 0.7 * k], { segU: 6, segV: 4 });
  }
}

// ---------------------------------------------------------------- Epona
export function addEpona(b, st, seat = true) {
  const { px, py, pz, yaw, time } = st;
  const t = root(px, py, pz, yaw);
  const speed = st.speed || 0;
  const gallop = speed > 1.5 ? 1 : 0;
  const ph = time * (gallop ? 12 : 2.0);
  const CHEST = hx('#8c4b26');
  const DARKM = hx('#2d1a0e');
  const SADDLE = hx('#5b3b1e');
  const bodyY = 0.95;
  t.sph(b, 0, bodyY, 0, 0.42, 0.40, 0.95, CHEST, { segU: 14, segV: 9 });
  t.sph(b, 0, bodyY + 0.08, 0.58, 0.34, 0.38, 0.42, CHEST, { segU: 12, segV: 8 });
  // neck + head
  t.cyl(b, 0, 1.18, 0.72, 0.20, 0.15, 0.46, CHEST, { seg: 10 });
  t.sph(b, 0, 1.60, 0.86, 0.16, 0.18, 0.26, CHEST, { segU: 10, segV: 8 });
  t.sph(b, 0, 1.54, 1.08, 0.11, 0.11, 0.14, CHEST, { segU: 8, segV: 6 });
  for (const side of [-1, 1]) {
    t.cyl(b, side * 0.09, 1.76, 0.74, 0.04, 0.01, 0.14, CHEST, { seg: 6 });
    t.sph(b, side * 0.09, 1.62, 0.98, 0.025, 0.03, 0.025, DARK);
  }
  // mane
  for (let i = 0; i < 6; i++) {
    t.box(b, 0, 1.22 + i * 0.09, 0.68 - i * 0.05, 0.07, 0.15, 0.12, DARKM, { yaw: 0 });
  }
  // tail
  for (let i = 0; i < 4; i++) {
    t.box(b, 0, 0.98 - i * 0.10 + Math.sin(ph) * 0.03, -0.92 - i * 0.07, 0.10 - i * 0.015, 0.22, 0.10, DARKM);
  }
  // saddle
  t.box(b, 0, bodyY + 0.38, -0.05, 0.62, 0.11, 0.62, SADDLE);
  t.box(b, 0, bodyY + 0.45, -0.05, 0.44, 0.06, 0.42, hx('#d9c07a'));
  // legs
  for (const sz of [-0.62, 0.56]) {
    for (const side of [-1, 1]) {
      const swing = gallop ? Math.sin(ph + (sz < 0 ? Math.PI : 0) + (side > 0 ? 0.6 : 0)) * 0.35 : 0;
      const lx = side * 0.30;
      t.cyl(b, lx, 0.42, sz + swing * 0.5, 0.095, 0.11, 0.48, CHEST, { seg: 8 });
      t.cyl(b, lx, 0.08, sz + swing * 0.9, 0.055, 0.075, 0.36, CHEST, { seg: 8 });
      t.cyl(b, lx, 0.0, sz + swing * 0.9, 0.085, 0.07, 0.09, DARKM, { seg: 8 });
    }
  }
  if (seat) {
    // seated Link on the saddle
    const ls = { px, py: py + bodyY + 0.30, pz: pz - 0.02, yaw, time, tel: st.tel, speed: 0 };
    addLink(b, ls);
  }
}

// ---------------------------------------------------------------- Humanoid helper
function addHumanoid(b, x, y, z, yaw, time, o) {
  const t = root(x, y, z, yaw);
  const s = o.height || 1.0;
  const skin = o.skin || SKIN;
  const hair = o.hair || BROWN;
  const tunic = o.tunic || GREEN;
  const pants = o.pants || CREAM;
  const boots = o.boots || BROWN;
  const sway = Math.sin(time * 1.9 + x) * 0.02;
  const legs = o.legs !== false;
  if (legs) {
    for (const side of [-1, 1]) {
      t.box(b, side * 0.11 * s, 0.05 * s, 0, 0.13 * s, 0.11 * s, 0.2 * s, boots);
      t.box(b, side * 0.11 * s, 0.19 * s, 0, 0.10 * s, 0.19 * s, 0.12 * s, pants);
    }
  }
  if (o.dress) {
    t.cyl(b, 0, 0.05 * s, 0, 0.34 * s, 0.22 * s, 0.78 * s, o.tunic || hx('#e9e2f4'), { seg: 14 });
  } else if (o.round) {
    t.sph(b, 0, 0.62 * s, 0, 0.36 * s, 0.40 * s, 0.32 * s, o.tunic || hx('#8a6a45'), { segU: 14, segV: 9 });
  } else {
    t.cyl(b, 0, 0.28 * s, 0, 0.23 * s, 0.20 * s, 0.28 * s, tunic, { seg: 12 });
    t.cyl(b, 0, 0.54 * s, 0, 0.19 * s, 0.18 * s, 0.22 * s, tunic, { seg: 12 });
    if (o.belt) t.cyl(b, 0, 0.52 * s, 0, 0.20 * s, 0.20 * s, 0.055 * s, o.belt, { seg: 12 });
  }
  // arms
  for (const side of [-1, 1]) {
    const ax = side * 0.25 * s;
    t.cyl(b, ax, 0.42 * s, 0.02 * s, 0.06 * s, 0.055 * s, 0.28 * s, o.sleeve || tunic, { seg: 8 });
    t.sph(b, ax, 0.40 * s, 0.03 * s, 0.055 * s, 0.055 * s, 0.055 * s, skin);
  }
  // head
  const hy = 0.86 * s + sway;
  t.sph(b, 0, hy, 0, 0.15 * s, 0.17 * s, 0.145 * s, skin, { segU: 13, segV: 9 });
  // eyes
  for (const side of [-1, 1]) {
    t.sph(b, side * 0.055 * s, hy + 0.015 * s, 0.132 * s, 0.022 * s, 0.026 * s, 0.015 * s, o.eyes || DARK);
  }
  // hair
  if (o.longHair) {
    t.sph(b, 0, hy + 0.07 * s, -0.02 * s, 0.17 * s, 0.14 * s, 0.17 * s, hair, { segU: 12, segV: 7 });
    t.box(b, 0, hy - 0.22 * s, -0.13 * s, 0.30 * s, 0.55 * s, 0.12 * s, hair);
    for (const side of [-1, 1]) t.box(b, side * 0.15 * s, hy - 0.10 * s, 0.04 * s, 0.07 * s, 0.42 * s, 0.12 * s, hair);
  } else if (o.hat === 'leaf') {
    t.sph(b, 0, hy + 0.07 * s, -0.02 * s, 0.165 * s, 0.13 * s, 0.16 * s, hair, { segU: 12, segV: 7 });
    t.cyl(b, 0, hy + 0.12 * s, -0.01 * s, 0.18 * s, 0.09 * s, 0.10 * s, o.hatColor || hx('#3d9a4e'), { seg: 12 });
    t.cyl(b, Math.sin(time * 2 + x) * 0.04, hy + 0.22 * s, -0.06 * s, 0.09 * s, 0.01, 0.20 * s, o.hatColor || hx('#2f7a3d'), { seg: 10 });
  } else {
    t.sph(b, 0, hy + 0.075 * s, -0.02 * s, 0.165 * s, 0.125 * s, 0.16 * s, hair, { segU: 12, segV: 7 });
    t.box(b, 0, hy - 0.02 * s, 0.13 * s, 0.21 * s, 0.06 * s, 0.04 * s, hair);
  }
  if (o.hat === 'band') {
    t.cyl(b, 0, hy + 0.05 * s, 0, 0.165 * s, 0.165 * s, 0.045 * s, o.band || GOLD, { seg: 12 });
  } else if (o.hat === 'robe') {
    t.cyl(b, 0, hy + 0.09 * s, 0, 0.20 * s, 0.12 * s, 0.16 * s, o.tunic || hx('#3a4a7a'), { seg: 12 });
  } else if (o.hat === 'crown') {
    t.cyl(b, 0, hy + 0.15 * s, 0, 0.11 * s, 0.09 * s, 0.05 * s, GOLD, { seg: 10 });
  }
  if (o.earFin) {
    for (const side of [-1, 1]) t.cyl(b, side * 0.13 * s, hy + 0.01 * s, 0, 0.05 * s, 0.01, 0.16 * s, o.tunic || hx('#3d7fd0'), { seg: 6 });
  }
  if (o.earPoint) {
    for (const side of [-1, 1]) t.cyl(b, side * 0.15 * s, hy + 0.01 * s, 0, 0.04 * s, 0.008, 0.09 * s, skin, { seg: 6 });
  }
  if (o.beard) {
    t.sph(b, 0, hy - 0.10 * s, 0.10 * s, 0.12 * s, 0.14 * s, 0.09 * s, o.beard, { segU: 10, segV: 6 });
  }
}

export function addNpc(b, kind, x, y, z, yaw, time, opts = {}) {
  switch (kind) {
    case 'saria':
      addHumanoid(b, x, y, z, yaw, time, { height: 0.95, hair: hx('#68d654'), tunic: hx('#e6d26a'), pants: hx('#c9e2a0'), boots: hx('#6f8b3a'), hat: 'leaf', hatColor: hx('#4fae42'), earPoint: true, belt: hx('#8d6b2e') });
      break;
    case 'mido':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.22, hair: hx('#6b4b25'), tunic: hx('#a4573a'), pants: hx('#d5b97a'), boots: BROWN, hat: 'band', band: hx('#e5c34f'), earPoint: true, belt: hx('#5b3b1e') });
      break;
    case 'malon':
      addHumanoid(b, x, y, z, yaw, time, { height: 0.95, hair: hx('#e07a2e'), tunic: hx('#3f78b8'), dress: true, sleeve: hx('#e9ecf2'), skin: SKIN, longHair: true });
      t_dress_apron(b, x, y, z, yaw, 0.95);
      break;
    case 'zelda':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.0, hair: hx('#e9d077'), tunic: hx('#f2e9f5'), dress: true, longHair: true, skin: SKIN, hat: 'crown' });
      break;
    case 'impa':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.08, hair: hx('#cfd6de'), tunic: hx('#2d4a86'), dress: true, longHair: true, skin: hx('#d2a57e'), hat: 'band', band: hx('#e2383a'), eyes: hx('#e2383a') });
      break;
    case 'goron':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.25, round: true, tunic: hx('#8a6a45'), skin: hx('#a17446'), hair: hx('#efe7d0'), beard: hx('#f3ecd8'), pants: hx('#6a4d2c'), boots: hx('#5a3d1e'), sleeve: hx('#a17446'), legs: false });
      for (const side of [-1, 1]) {
        const t = root(x, y, z, yaw);
        t.box(b, side * 0.26, 0.14, 0, 0.20, 0.22, 0.24, hx('#6a4d2c'));
        t.cyl(b, side * 0.34, 0.55, 0.06, 0.12, 0.12, 0.30, hx('#a17446'), { seg: 8 });
      }
      break;
    case 'zora':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.12, skin: hx('#4f95e2'), hair: hx('#2d6fd0'), tunic: hx('#3d7fd0'), pants: hx('#255a9a'), boots: hx('#1d4a82'), sleeve: hx('#3d7fd0'), earFin: true, belt: hx('#cfe9ff'), hat: 'band', band: hx('#e8e2ff') });
      t_white_belly(b, x, y, z, 1.12);
      break;
    case 'gerudo':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.05, skin: hx('#c98950'), hair: hx('#b83228'), tunic: hx('#7a3488'), dress: true, longHair: true, sleeve: hx('#d8b6d8'), belt: GOLD });
      break;
    case 'guard':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.08, skin: SKIN, hair: hx('#4b3a22'), tunic: hx('#4a4f8a'), pants: hx('#e6e4ef'), boots: BROWN, sleeve: hx('#4a4f8a'), hat: 'robe', belt: hx('#c9a64b') });
      break;
    case 'shopkeeper':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.0, tunic: opts.color || hx('#7a5a8a'), dress: true, hat: 'robe', hair: hx('#5a4630'), skin: SKIN });
      break;
    case 'kokiri':
    default:
      addHumanoid(b, x, y, z, yaw, time, {
        height: 0.9, hair: hx(opts.hair || '#7b5232'), tunic: hx(opts.color || '#3aa05a'), pants: CREAM, boots: BROWN,
        sleeve: hx(opts.color || '#3aa05a'), hat: 'leaf', hatColor: hx(opts.hat || '#2f8a45'), earPoint: true, belt: hx('#7a5a2c'),
      });
      break;
  }
}

function t_dress_apron(b, x, y, z, yaw, s) {
  const t = root(x, y, z, yaw);
  t.box(b, 0, 0.42 * s, 0.20 * s, 0.30 * s, 0.50 * s, 0.04 * s, hx('#f3f1e8'));
}
function t_white_belly(b, x, y, z, s) {
  const t = root(x, y, z, yawDefault);
  t.box(b, 0, 0.48 * s, 0.14 * s, 0.26 * s, 0.42 * s, 0.08 * s, hx('#e8f4ff'));
}
let yawDefault = 0;

// ---------------------------------------------------------------- Enemies & Bosses
export function addEnemy(b, kind, x, y, z, yaw, time, opts = {}) {
  const t = root(x, y, z, yaw);
  const ph = time * 3.0 + x * 0.7;
  switch (kind) {
    case 'deku_baba': {
      const STEM = hx('#3f8a3c'), HEAD = hx('#57b24a'), JAW = hx('#e6e0b0');
      t.cyl(b, 0, 0, 0, 0.13, 0.10, 0.85 + Math.sin(ph) * 0.05, STEM, { seg: 8 });
      b.sphere('white', x + Math.sin(yaw) * 0.05, y + 1.0 + Math.sin(ph) * 0.05, z + Math.cos(yaw) * 0.05, 0.24, 0.26, 0.24, HEAD, { segU: 12, segV: 8 });
      const hx2 = x + Math.sin(yaw) * 0.22, hz2 = z + Math.cos(yaw) * 0.22;
      for (const side of [-1, 1]) {
        b.cone('white', hx2 + side * 0.14, y + 0.76, hz2, 0.11, 0.26, JAW);
        b.sphere('white', hx2 + side * 0.10, y + 1.08, hz2 + 0.06, 0.05, 0.06, 0.05, hx('#e83535'));
        for (let k = -1; k <= 1; k++) b.cone('white', hx2 + side * 0.10, y + 0.80 + k * 0.07, hz2 + 0.05, 0.025, 0.09, JAW);
      }
      break;
    }
    case 'gohma': {
      const SHELL = hx('#3d7a4a'), EYE = hx('#f5e663');
      b.sphere('white', x, y + 1.6, z, 0.75, 0.65, 1.0, SHELL, { segU: 16, segV: 10 });
      b.sphere('white', x + Math.sin(yaw) * 0.85, y + 1.7, z + Math.cos(yaw) * 0.85, 0.30, 0.30, 0.24, EYE, { segU: 14, segV: 9 });
      b.sphere('white', x + Math.sin(yaw) * 1.10, y + 1.7, z + Math.cos(yaw) * 1.10, 0.12, 0.15, 0.08, hx('#c81f2e'), { segU: 10, segV: 7 });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const sx = x + Math.cos(a) * 0.55, sz = z + Math.sin(a) * 0.55;
        b.cylinder('white', sx, y, sz, 0.09, 0.05, 1.25 + Math.sin(ph + i) * 0.1, SHELL, { seg: 6 });
      }
      break;
    }
    case 'skulltula': {
      const BODY = hx('#2a2433'), BONE = hx('#e6e0cc');
      b.sphere('white', x, y + 0.45, z, 0.35, 0.28, 0.42, BODY, { segU: 12, segV: 8 });
      b.sphere('white', x, y + 0.62, z, 0.22, 0.20, 0.24, BONE, { segU: 10, segV: 7 });
      for (const side of [-1, 1]) b.sphere('white', x + side * 0.09, y + 0.66, z + 0.14, 0.04, 0.05, 0.04, hx('#e63838'));
      for (let i = 0; i < 4; i++) {
        for (const side of [-1, 1]) {
          const a = 0.5 + i * 0.45;
          b.cylinder('white', x + side * 0.30, y + 0.22, z + (i - 1.5) * 0.16, 0.035, 0.03, 0.45, BODY, { seg: 5 });
          b.box('white', x + side * 0.52, y + 0.12, z + (i - 1.5) * 0.24, 0.42, 0.05, 0.06, BODY, { yaw: side * a });
        }
      }
      break;
    }
    case 'stalfos': {
      const BONE = hx('#e2dcc4'); const ARM = hx('#6b5b4a');
      t.box(b, 0, 0.52, 0, 0.38, 0.42, 0.22, hx('#d5cfb8'));
      for (let i = 0; i < 3; i++) t.box(b, 0, 0.40 + i * 0.10, 0.12, 0.34, 0.05, 0.08, BONE);
      t.sph(b, 0, 1.02, 0, 0.18, 0.20, 0.17, BONE, { segU: 12, segV: 8 });
      for (const side of [-1, 1]) {
        t.sph(b, side * 0.07, 1.05, 0.14, 0.045, 0.05, 0.035, DARK);
        t.cyl(b, side * 0.24, 0.42, 0, 0.045, 0.04, 0.42, BONE, { seg: 6 });
        t.cyl(b, side * 0.13, 0.0, 0, 0.055, 0.06, 0.52, BONE, { seg: 6 });
        t.box(b, side * 0.14, 0.0, 0.04, 0.14, 0.06, 0.22, ARM);
      }
      // rusted sword
      t.box(b, 0.32 * Math.cos(Math.sin(ph) * 0.6), 0.78 + Math.sin(ph) * 0.05, 0.34, 0.06, 0.05, 0.72, hx('#b9c2c6'));
      break;
    }
    case 'lizalfos': {
      const SCALE = hx('#3f9a58'), BELLY = hx('#e0d08a'), CREST = hx('#c83432');
      t.sph(b, 0, 0.65, 0, 0.30, 0.42, 0.28, SCALE, { segU: 12, segV: 8 });
      t.sph(b, 0, 0.70, 0.16, 0.22, 0.34, 0.12, BELLY, { segU: 10, segV: 6 });
      t.sph(b, 0, 1.14, 0.06, 0.19, 0.18, 0.27, SCALE, { segU: 12, segV: 8 });
      for (let i = 0; i < 4; i++) t.box(b, 0, 1.36 - i * 0.04, 0.02 - i * 0.08, 0.06, 0.16 - i * 0.03, 0.12, CREST, { yaw: 0 });
      for (const side of [-1, 1]) {
        t.sph(b, side * 0.09, 1.19, 0.22, 0.035, 0.04, 0.03, hx('#f2e25a'));
        t.cyl(b, side * 0.26, 0.3, 0.04, 0.06, 0.05, 0.42, SCALE, { seg: 6 });
        t.cyl(b, side * 0.14, 0.0, 0.02, 0.06, 0.07, 0.34, SCALE, { seg: 6 });
        t.cone(b, side * 0.12, 0.98, 0.18, 0.02, 0.10, hx('#f2f0e2'));
      }
      t.cyl(b, 0, 0.18, -0.30, 0.12, 0.04, 0.55 + Math.sin(ph) * 0.06, SCALE, { seg: 7 });
      break;
    }
    case 'keese': {
      const C = hx('#3c3048'), W = hx('#5b4568');
      const fy = y + 1.5 + Math.sin(ph * 2) * 0.2;
      b.sphere('white', x, fy, z, 0.18, 0.14, 0.22, C, { segU: 10, segV: 7 });
      for (const side of [-1, 1]) {
        const flap = Math.sin(ph * 4) * 0.35;
        b.tri('white', [x + side * 0.12, fy, z], [x + side * 0.75, fy + 0.15 + flap, z - 0.2], [x + side * 0.65, fy - 0.12 + flap, z + 0.25], W);
        b.sphere('white', x + side * 0.06, fy + 0.02, z + 0.14, 0.03, 0.03, 0.02, hx('#ffd84a'));
      }
      break;
    }
    case 'dodongo': {
      const ROCK = hx('#8a5a3a'), PLATE = hx('#b56c34'), MOUTH = hx('#f0d54a');
      t.sph(b, 0, 0.85, 0, 0.62, 0.55, 1.0, ROCK, { segU: 16, segV: 10 });
      t.sph(b, 0, 1.05, 0.92, 0.40, 0.42, 0.48, ROCK, { segU: 12, segV: 8 });
      for (let i = 0; i < 5; i++) t.cone(b, 0, 1.30, -0.6 + i * 0.32, 0.12, 0.24, PLATE);
      for (const side of [-1, 1]) {
        t.sph(b, side * 0.22, 1.14, 1.18, 0.05, 0.06, 0.05, hx('#ffdf5a'));
        t.box(b, side * 0.26, 0.86, 1.22, 0.16, 0.12, 0.30, MOUTH);
        t.box(b, side * 0.42, 0.25, 0.62, 0.20, 0.20, 0.20, ROCK);
        t.box(b, side * 0.42, 0.25, -0.55, 0.20, 0.20, 0.20, ROCK);
        t.cyl(b, side * 0.44, 0.18, 0.30, 0.14, 0.06, 0.40, hx('#6d452a'), { seg: 7 });
      }
      break;
    }
    case 'iron_knuckle': {
      const ARM = hx('#6d737c'), ARM2 = hx('#4b5058'), TRIM = hx('#b99a4c'), EYE = hx('#ff3535');
      t.box(b, 0, 0.75, 0, 0.72, 0.80, 0.46, ARM);
      t.cyl(b, 0, 1.15, 0, 0.30, 0.34, 0.22, ARM2, { seg: 10 });
      t.sph(b, 0, 1.58, 0, 0.20, 0.21, 0.20, ARM2, { segU: 12, segV: 8 });
      t.box(b, 0, 1.42, 0, 0.44, 0.12, 0.40, TRIM);
      for (const side of [-1, 1]) {
        t.sph(b, side * 0.08, 1.60, 0.18, 0.03, 0.04, 0.03, EYE);
        t.sph(b, side * 0.44, 1.22, 0.06, 0.22, 0.20, 0.22, ARM, { segU: 10, segV: 7 });
        t.cyl(b, side * 0.26, 0.0, 0, 0.12, 0.14, 0.55, ARM2, { seg: 8 });
        t.box(b, side * 0.26, 0.0, 0.04, 0.18, 0.10, 0.30, ARM2);
      }
      // axe
      t.box(b, 0.58, 1.5, 0.36, 0.06, 1.4, 0.06, hx('#c9b27a'));
      t.box(b, 0.58, 2.15, 0.44, 0.42, 0.34, 0.08, ARM2);
      break;
    }
    case 'dark_link':
      addHumanoid(b, x, y, z, yaw, time, { height: 1.05, skin: hx('#2a2230'), hair: hx('#161018'), tunic: hx('#1a1622'), pants: hx('#211a2a'), boots: hx('#0d0a10'), eyes: hx('#ff3030'), hat: 'leaf', hatColor: hx('#141018'), belt: hx('#4a3a56') });
      t_shadow_aura(b, x, y, z);
      break;
    case 'ganondorf': {
      const SKIN2 = hx('#4d6a45'), ARM = hx('#2a2436'), CAPE = hx('#3a1a54'), HAIR = hx('#a02c21'), GLOW = [2.0, 1.4, 0.3];
      t.box(b, 0, 1.0, 0, 1.0, 1.6, 0.55, ARM);
      t.cyl(b, 0, 1.75, 0, 0.50, 0.34, 0.35, hx('#3b3146'), { seg: 10 });
      t.box(b, 0, 1.8, 0, 0.95, 0.25, 0.70, GOLD);
      t.sph(b, 0, 2.35, 0.05, 0.25, 0.28, 0.25, SKIN2, { segU: 14, segV: 9 });
      t.cone(b, 0, 2.52, 0.02, 0.22, 0.22, HAIR);
      for (const side of [-1, 1]) {
        t.sph(b, side * 0.10, 2.40, 0.26, 0.05, 0.06, 0.04, GLOW);
        t.sph(b, side * 0.58, 1.55, 0.1, 0.28, 0.28, 0.28, ARM, { segU: 10, segV: 7 });
        t.cyl(b, side * 0.33, 0.0, 0, 0.15, 0.18, 0.9, ARM, { seg: 8 });
        t.box(b, side * 0.34, 0.0, 0.05, 0.22, 0.12, 0.38, hx('#2a2436'));
      }
      t.box(b, 0, 1.3, -0.5, 1.4, 2.2, 0.16, CAPE);
      break;
    }
    case 'redead': {
      t.sphere('white', x, y + 0.95, z, 0.25, 0.30, 0.24, hx('#5a5560'), { segU: 12, segV: 8 });
      t.box('white', x, y + 0.55, z, 0.42, 0.62, 0.28, hx('#4a4652'));
      for (const side of [-1, 1]) {
        t.sphere('white', x + side * 0.09, y + 1.0, z + 0.21, 0.05, 0.06, 0.04, hx('#ff4040'));
        t.box('white', x + side * 0.31, y + 0.6 + Math.sin(ph + side) * 0.1, z + 0.18, 0.12, 0.42, 0.12, hx('#5a5560'));
      }
      break;
    }
    case 'peahat': {
      const C = hx('#c9a94e'), SP = hx('#e8d77a');
      const fy = y + 1.2 + Math.sin(ph * 2) * 0.15;
      b.sphere('white', x, fy, z, 0.55, 0.4, 0.55, C, { segU: 14, segV: 8 });
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + time * 1.3;
        b.box('white', x + Math.cos(a) * 0.62, fy + 0.05, z + Math.sin(a) * 0.62, 0.14, 0.08, 0.50, SP, { yaw: a });
      }
      b.sphere('white', x, fy + 0.25, z, 0.20, 0.16, 0.20, hx('#6b8a3c'), { segU: 10, segV: 6 });
      break;
    }
    case 'moblin': {
      addHumanoid(b, x, y, z, yaw, time, { height: 1.15, skin: hx('#b06a4a'), hair: hx('#3a2a1e'), tunic: hx('#5a3b2e'), pants: hx('#3e2a22'), boots: hx('#2c1c14'), sleeve: hx('#5a3b2e'), belt: GOLD });
      const t2 = root(x, y, z, yaw);
      t2.sph(b, 0, 1.0, 0.18, 0.10, 0.08, 0.11, hx('#d98a6a'));
      t2.sph(b, 0, 1.03, 0.26, 0.05, 0.04, 0.05, hx('#5a3020'));
      t2.box(b, 0.34, 0.95, 0.3, 0.05, 1.8, 0.05, hx('#c8b48a'));
      break;
    }
    case 'poe': {
      const C = hx('#c9b2e8');
      b.sphere('white', x, y + 1.4, z, 0.42, 0.42, 0.42, hx('#3a2e52'), { segU: 12, segV: 8 });
      b.sphere('white', x, y + 1.42, z + 0.28, 0.22, 0.24, 0.18, hx('#e9d6ff'), { segU: 10, segV: 7 });
      b.cylinder('white', x - 0.55, y + 1.1, z, 0.18, 0.14, 0.3, C, { seg: 8 });
      b.sphere('white', x - 0.55, y + 1.5 + Math.sin(ph) * 0.1, z, 0.16, 0.20, 0.16, [1.8, 1.1, 0.5], { segU: 10, segV: 7 });
      break;
    }
    case 'great_fairy': {
      const fy = y + 2.0 + Math.sin(time * 2) * 0.3;
      const C = [2.6, 1.6, 3.0];
      b.sphere('white', x, fy, z, 0.35, 0.35, 0.35, C, { segU: 12, segV: 8 });
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const fl = Math.sin(time * 8 + k) * 0.2;
          b.tri('white', [x + side * 0.2, fy, z], [x + side * (1.1 + k * 0.25), fy + 0.5 + fl - k * 0.25, z + 0.2], [x + side * (1.0 + k * 0.2), fy - 0.3 + fl - k * 0.2, z - 0.2], [C[0] * 0.6, C[1] * 0.55, C[2] * 0.65]);
        }
      }
      break;
    }
    default:
      addEnemy(b, 'deku_baba', x, y, z, yaw, time);
  }
}

function t_shadow_aura(b, x, y, z) {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    b.sphere('white', x + Math.cos(a) * 0.45, y + 0.3 + i * 0.25, z + Math.sin(a) * 0.45, 0.05, 0.08, 0.05, [0.08, 0.06, 0.12], { segU: 6, segV: 4 });
  }
}

// ---------------------------------------------------------------- Props
export function addProp(b, kind, x, y, z, yaw, time) {
  const t = root(x, y, z, yaw);
  switch (kind) {
    case 'chest':
      t.box(b, 0, 0.28, 0, 0.62, 0.42, 0.46, hx('#8a5a2e'));
      t.box(b, 0, 0.51, 0, 0.68, 0.14, 0.50, hx('#a85f30'));
      t.box(b, 0, 0.50, 0.24, 0.68, 0.07, 0.04, GOLD);
      t.box(b, 0, 0.40, 0.24, 0.10, 0.12, 0.05, GOLD);
      break;
    case 'gossip':
      t.cyl(b, 0, 0, 0, 0.34, 0.28, 0.32, hx('#8b93a0'), { seg: 10 });
      t.sph(b, 0, 0.48, 0, 0.30, 0.28, 0.30, hx('#6d7784'), { segU: 12, segV: 8 });
      t.sph(b, 0, 0.5, 0.26, 0.07, 0.08, 0.04, [1.6, 1.8, 2.4], { segU: 8, segV: 6 });
      break;
    case 'soil':
      t.cyl(b, 0, 0, 0, 0.42, 0.30, 0.14, hx('#6d4a26'), { seg: 12 });
      t.cone(b, 0, 0.12, 0, 0.30, 0.16, hx('#7d5a2e'));
      break;
    case 'warp':
      t.cyl(b, 0, 0, 0, 0.52, 0.52, 0.06, hx('#284a8a'), { seg: 16 });
      t.cyl(b, 0, 0.05, 0, 0.34, 0.34, 0.06, [0.6, 1.4, 2.4], { seg: 14 });
      break;
    case 'door_time':
      t.box(b, 0, 0.5, 0, 1.1, 1.0, 0.22, hx('#3a86d8'));
      t.box(b, 0, 0.9, 0.12, 1.2, 0.18, 0.22, GOLD);
      t.sph(b, 0, 0.62, 0.24, 0.22, 0.22, 0.08, [0.8, 1.8, 2.6], { segU: 10, segV: 6 });
      break;
    case 'pedestal':
      t.cyl(b, 0, 0, 0, 0.42, 0.34, 0.36, hx('#c9d2da'), { seg: 12 });
      t.box(b, 0, 0.42, 0, 0.64, 0.12, 0.64, hx('#d9e2ea'));
      t.box(b, 0, 1.15, 0, 0.07, 1.25, 0.03, [1.8, 1.9, 2.2]);
      t.box(b, 0, 1.82, 0, 0.18, 0.06, 0.06, GOLD);
      t.box(b, 0, 1.15, 0, 0.26, 0.05, 0.06, hx('#2a5ab5'));
      break;
    case 'heart':
      const fy = y + 1.1 + Math.sin(time * 2) * 0.15;
      b.sphere('white', x, fy, z, 0.24, 0.26, 0.2, [2.2, 0.3, 0.5], { segU: 12, segV: 8 });
      break;
    case 'skulltula_gold':
      addEnemy(b, 'skulltula', x, y, z, yaw, time);
      b.sphere('white', x, y + 1.05, z, 0.20, 0.18, 0.2, [2.0, 1.5, 0.3]);
      break;
    case 'poe_spot':
      addEnemy(b, 'poe', x, y, z, yaw, time);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------- Zone actors
function npcForActor(zone, objId) {
  if (zone === 0) {
    if (objId === 2) return 'shopkeeper';
    if (objId === 3) return 'mido';
    if (objId === 4) return 'saria';
    return 'kokiri';
  }
  if (zone === 2) return objId === 10 ? 'saria' : 'kokiri';
  if (zone === 4) return objId === 20 ? 'malon' : objId === 22 ? 'guard' : 'shopkeeper';
  if (zone === 5) return objId === 28 ? 'shopkeeper' : 'shopkeeper';
  if (zone === 7) return objId === 35 ? 'malon' : objId === 36 ? 'guard' : objId === 37 ? 'zelda' : 'impa';
  if (zone === 8) return objId === 44 ? 'guard' : objId === 45 ? 'shopkeeper' : 'gerudo';
  if (zone === 9) return 'shopkeeper';
  if (zone === 10 || zone === 11 || zone === 12) return 'goron';
  if (zone === 13 || zone === 14 || zone === 15) return 'zora';
  if (zone === 16) return 'shopkeeper';
  if (zone === 17 || zone === 18 || zone === 19 || zone === 20) return 'gerudo';
  if (zone >= 21 && zone <= 32) return 'shopkeeper';
  return 'kokiri';
}

function enemyForZoneActor(zone, objId) {
  if (zone === 2) return 'moblin';
  if (zone === 3) return 'peahat';
  if (zone === 5) return 'redead';
  if (zone === 10) return 'lizalfos';
  if (zone === 12) return 'lizalfos';
  if (zone === 16) return 'keese';
  if (zone === 17 || zone === 18) return 'gerudo_guard';
  const map = {
    21: 'deku_baba', 22: 'dodongo', 23: 'keese', 24: 'keese', 25: 'stalfos',
    26: 'stalfos', 27: 'lizalfos', 28: 'dark_link', 29: 'stalfos',
    30: 'iron_knuckle', 31: 'lizalfos', 32: 'ganondorf',
  };
  return map[zone] || 'deku_baba';
}

const ACTOR_PALETTE = ['#3aa05a', '#4fa6c8', '#c9553c', '#d6a648', '#8a68c0', '#d97aa8', '#5fbf7a'];
const ACTOR_HAIR = ['#7b5232', '#d6c26a', '#a34b2a', '#3a2a1e', '#c98a4a', '#495a7a'];

export function buildZoneActors(b, zoneId, era, data, time) {
  const actors = (data.actors || []).filter((a) => a.zone_id === zoneId);
  const eraMask = era === 1 ? 2 : 1;
  let idx = 0;
  for (const a of actors) {
    const em = a.era_mask === 'ERA_MASK_BOTH' ? 3 : a.era_mask === 'ERA_MASK_CHILD' ? 1 : 2;
    if ((em & eraMask) === 0) continue;
    const x = a.x_dm / 10;
    const y = a.y_dm / 10;
    const z = a.z_dm / 10;
    const yaw = (idx * 1.73) % 6.2831853;
    const kind = a.obj_kind;
    if (kind === 'OBJ_ENEMY_TARGET') {
      const ek = enemyForZoneActor(zoneId, a.obj_id);
      if (ek === 'gerudo_guard') {
        addNpc(b, 'gerudo', x, y, z, yaw, time, {});
        const t = root(x, y, z, yaw);
        t.box(b, 0.38, 0.95, 0.2, 0.05, 1.9, 0.05, hx('#c8b48a'));
      } else addEnemy(b, ek, x, y, z, yaw, time);
    } else if (kind === 'OBJ_SHOP_ITEM' || kind === 'OBJ_STORY_TRIGGER') {
      const nk = npcForActor(zoneId, a.obj_id);
      const col = ACTOR_PALETTE[(a.obj_id + idx) % ACTOR_PALETTE.length];
      const hair = ACTOR_HAIR[(a.obj_id * 3 + idx) % ACTOR_HAIR.length];
      addNpc(b, nk, x, y, z, yaw, time, { color: col, hair });
    } else if (kind === 'OBJ_GREAT_FAIRY') {
      addEnemy(b, 'great_fairy', x, y, z, yaw, time);
    } else if (kind === 'OBJ_CHEST_ITEM') {
      addProp(b, 'chest', x, y, z, yaw, time);
    } else if (kind === 'OBJ_GOSSIP_STONE') {
      addProp(b, 'gossip', x, y, z, yaw, time);
    } else if (kind === 'OBJ_SOFT_SOIL') {
      addProp(b, 'soil', x, y, z, yaw, time);
    } else if (kind === 'OBJ_WARP_PAD') {
      addProp(b, 'warp', x, y, z, yaw, time);
    } else if (kind === 'OBJ_DOOR_OF_TIME') {
      addProp(b, 'door_time', x, y, z, yaw, time);
    } else if (kind === 'OBJ_PEDESTAL_TIME') {
      addProp(b, 'pedestal', x, y, z, yaw, time);
    } else if (kind === 'OBJ_HEART_PIECE') {
      addProp(b, 'heart', x, y, z, yaw, time);
    } else if (kind === 'OBJ_GOLD_SKULLTULA') {
      addProp(b, 'skulltula_gold', x, y, z, yaw, time);
    } else if (kind === 'OBJ_BIG_POE_SPOT') {
      addProp(b, 'poe_spot', x, y, z, yaw, time);
    }
    idx++;
  }
}

// ---------------------------------------------------------------- Animated ambient actors (idle / bob / patrol)
export function buildAmbientActors(b, zoneId, era, time) {
  const T = time;
  if (zoneId === 0) {
    const kids = [
      [-5.2, 6.2, '#3aa05a', '#7b5232'], [3.4, -3.6, '#4fa6c8', '#d6c26a'], [6.2, 2.4, '#d6553c', '#a34b2a'],
      [-7.2, 2.2, '#d6a648', '#495a7a'], [4.6, 8.4, '#8a68c0', '#7b5232'], [-2.6, 9.6, '#5fbf7a', '#c98a4a'],
    ];
    for (let i = 0; i < kids.length; i++) {
      const [bx, bz, col, hair] = kids[i];
      const a = T * (0.45 + i * 0.07) + i * 1.7;
      const x = bx + Math.cos(a) * 1.25;
      const z = bz + Math.sin(a) * 1.05;
      const yaw = Math.atan2(Math.cos(a), -Math.sin(a) * 0.8);
      const bob = Math.abs(Math.sin(T * 5.5 + i * 0.9)) * 0.035;
      addNpc(b, 'kokiri', x, bob, z, yaw, T, { color: col, hair });
    }
    // Saria strolling the south-west meadow
    const sx = -8.2 + Math.cos(T * 0.35) * 1.8, sz = 11.2 + Math.sin(T * 0.30) * 1.3;
    addNpc(b, 'saria', sx, Math.abs(Math.sin(T * 4.2)) * 0.03, sz, Math.atan2(Math.cos(T * 0.35), -Math.sin(T * 0.30)), T);
    // Mido pacing his guard post at the north gate
    const mz = -13.6 + Math.sin(T * 0.75) * 0.9;
    addNpc(b, 'mido', 4.9, Math.abs(Math.sin(T * 5.0)) * 0.02, mz, Math.sin(T * 0.75) > 0 ? 0 : Math.PI, T);
    // two animated Deku Babas near the perimeter trail
    addEnemy(b, 'deku_baba', -10.4, 0, -12.2, 0.5, T);
    addEnemy(b, 'deku_baba', 9.4, 0, 8.4, 2.3, T);
  } else if (zoneId === 3) {
    // Peahats orbiting the meadows
    for (const [bx, bz, r, sp] of [[-13, 13, 4.2, 0.45], [21, -21, 5.0, 0.38], [-32, -14, 4.0, 0.50]]) {
      const a = T * sp;
      addEnemy(b, 'peahat', bx + Math.cos(a) * r, 0.1 + Math.sin(T * 2 + bx) * 0.2, bz + Math.sin(a) * r, a, T);
    }
    // Keese flock circling over the road
    for (let i = 0; i < 3; i++) {
      const a = T * 0.7 + i * 2.1;
      addEnemy(b, 'keese', 6 + Math.cos(a) * 4.6, 0.2 + Math.sin(T * 3 + i) * 0.5, 8 + Math.sin(a) * 4.2, a, T);
    }
    if (era === 1) {
      addEnemy(b, 'poe', -17 + Math.sin(T * 0.4) * 3.0, 0.0, -12 + Math.cos(T * 0.4) * 2.0, 0, T);
    } else {
      // Lon Lon cow / cucco-like critter bobbing on the pasture
      addProp(b, 'heart', 14.0 + Math.sin(T * 0.6) * 1.2, 0.0, 16.0 + Math.cos(T * 0.6) * 1.0, 0, T);
    }
  } else if (zoneId === 5) {
    // Townsfolk strolling the market square on a circular promenade
    const folk = [['shopkeeper', '#7a5a8a', 8.8, 0.35], ['shopkeeper', '#3a78b8', 10.6, 0.30], ['guard', '#4a4f8a', 7.4, 0.40], ['shopkeeper', '#b06a4a', 11.2, 0.28]];
    for (let i = 0; i < folk.length; i++) {
      const [kind, col, r, sp] = folk[i];
      const a = T * sp + i * 1.57;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const yaw = Math.atan2(Math.cos(a), -Math.sin(a));
      const bob = Math.abs(Math.sin(T * 6 + i)) * 0.03;
      addNpc(b, kind, x, bob, z, Math.atan2(-Math.sin(a) * r * sp, Math.cos(a) * r * sp), T, { color: col });
    }
    if (era === 1) {
      addEnemy(b, 'redead', -5 + Math.sin(T * 0.3) * 1.2, 0, 6 + Math.cos(T * 0.3) * 0.8, T * 0.3, T);
      addEnemy(b, 'redead', 6 + Math.cos(T * 0.25) * 1.0, 0, -7 + Math.sin(T * 0.25) * 0.9, T * 0.25, T);
    } else {
      addNpc(b, 'malon', -4 + Math.sin(T * 0.5) * 0.8, Math.abs(Math.sin(T * 4)) * 0.03, -7, T * 0.5, T);
    }
  } else if (zoneId === 4) {
    // Lon Lon Ranch: Epona trotting the corral + Malon near the barn
    const a = T * 0.35;
    addEpona(b, { px: Math.cos(a) * 6.0, py: 0, pz: 22 + Math.sin(a) * 4.2, yaw: Math.atan2(-Math.sin(a), Math.cos(a) * 0.7), time: T, speed: 2.2, tel: {} }, false);
    addNpc(b, 'malon', -3 + Math.sin(T * 0.4) * 1.0, Math.abs(Math.sin(T * 4)) * 0.03, 19.5, T * 0.4, T);
  } else if (zoneId === 8) {
    for (let i = 0; i < 3; i++) {
      const a = T * (0.3 + i * 0.06) + i * 2.4;
      addNpc(b, 'shopkeeper', Math.cos(a) * (7 + i * 1.5), Math.abs(Math.sin(T * 5 + i)) * 0.03, Math.sin(a) * (7 + i * 1.5), a + Math.PI / 2, T, { color: ['#d6a648', '#4fa6c8', '#b06a4a'][i] });
    }
    addEnemy(b, 'peahat', 6 + Math.cos(T * 0.4) * 3, 1.5, -6 + Math.sin(T * 0.4) * 3, T, T);
  } else if (zoneId === 14) {
    for (let i = 0; i < 2; i++) {
      const a = T * (0.35 + i * 0.1) + i * 2.8;
      addNpc(b, 'zora', Math.cos(a) * 5.2, 0.05 + Math.sin(T * 2 + i) * 0.08, Math.sin(a) * 5.2, a, T);
    }
  } else if (zoneId === 2) {
    addNpc(b, 'saria', Math.sin(T * 0.4) * 1.4, 3.5 + Math.abs(Math.sin(T * 4)) * 0.02, -14.5, T * 0.4, T);
  } else if (zoneId === 13) {
    addEnemy(b, 'deku_baba', 6, 0, -6, 0.4, T);
    addEnemy(b, 'keese', -8, 1.0, 4, 1.0, T);
  } else if (zoneId === 10) {
    addNpc(b, 'goron', 3 + Math.sin(T * 0.4) * 1.2, 6, -3, T * 0.4, T);
    addEnemy(b, 'lizalfos', -7 + Math.sin(T * 0.5) * 1.4, 6, -5, T * 0.5, T);
  } else if (zoneId === 11) {
    addNpc(b, 'goron', -6 + Math.cos(T * 0.35) * 1.4, 0, 4 + Math.sin(T * 0.35) * 1.2, T * 0.35, T);
  } else if (zoneId === 16) {
    addEnemy(b, 'keese', 8 + Math.cos(T * 0.6) * 5, 2.0 + Math.sin(T * 2.2) * 0.5, 6 + Math.sin(T * 0.6) * 4, T, T);
  }
}

// ---------------------------------------------------------------- Dynamic actors
export function buildCharacters(builder, st) {
  const tel = st.tel || {};
  if (st.title) {
    addEpona(builder, { ...st, speed: 3.0 }, true);
    return;
  }
  if (tel.on_epona) {
    addEpona(builder, st, true);
  } else {
    addLink(builder, st);
  }
  addNavi(builder, st);
}
