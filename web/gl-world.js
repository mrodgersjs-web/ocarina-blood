/* Clean-room zone world builder for the WebGL2 renderer.
 * Combines the Blood zone tables (slabs, structs, waters, actors) with hand-authored
 * iconic landmark dressing for every overworld hub and all 12 dungeons.
 */

import { buildZoneActors, addNpc, addEnemy, addProp, addEpona, root } from './gl-characters.js';
import { ZONE_DATA } from './zone-data.js';

export const TITLE_ZONE = 3;
export const DUNGEON_ZONES = new Set([21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]);

function rgbFromU32(u) {
  u = u >>> 0;
  return [((u >> 16) & 255) / 255, ((u >> 8) & 255) / 255, (u & 255) / 255];
}

const PAT_TEX = {
  PAT_GRASS: 'grass', PAT_SAND: 'sand', PAT_STONE: 'stone', PAT_BRICK: 'stone', PAT_WOOD: 'wood',
  PAT_CHECKER: 'marble', PAT_WATER: 'water', PAT_LAVA: 'lava', PAT_ICE: 'ice', PAT_SHADOW: 'stone', PAT_SOLID: 'wood',
};

function groundQuad(b, tex, x0, z0, x1, z1, y, col, uv = 0.14) {
  b.quad(tex, [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], col, { uvScale: uv });
}

function slabQuad(b, pat, x0, z0, x1, z1, y, col, uv = 0.2) {
  const tex = PAT_TEX[pat] || 'stone';
  b.quad(tex, [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], col, { uvScale: uv });
}

// Gabled roof: two sloped faces + two gable triangles
function addGableRoof(b, x, y, z, w, d, rise, roofTex, roofCol, yaw = 0, thatchCol = null) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const hw = w / 2, hd = d / 2;
  const r1 = P(0, rise, hd), r2 = P(0, rise, -hd);
  const bl0 = P(-hw, 0, hd), bl1 = P(hw, 0, hd), bl2 = P(hw, 0, -hd), bl3 = P(-hw, 0, -hd);
  b.quad(roofTex, bl0, bl1, r1, r1, roofCol, { uvScale: 0.45 });
  // proper quads for each slope
  b.quad(roofTex, P(-hw, 0, hd), P(hw, 0, hd), P(hw, rise * 0.1, 0), P(0, rise, 0), roofCol, { uvScale: 0.45 });
  b.quad(roofTex, P(hw, 0, hd), P(hw, 0, -hd), P(0, rise, -hd), P(0, rise, 0), roofCol, { uvScale: 0.45 });
  b.quad(roofTex, P(hw, 0, -hd), P(-hw, 0, -hd), P(-hw, rise * 0.1, 0), P(0, rise, 0), roofCol, { uvScale: 0.45 });
  b.quad(roofTex, P(-hw, 0, -hd), P(-hw, 0, hd), P(0, rise, hd), P(0, rise, 0), roofCol, { uvScale: 0.45 });
  // gable ends
  const gableTex = thatchCol ? 'thatch' : roofTex;
  const gc = thatchCol || roofCol;
  b.tri(gableTex, P(-hw, 0, hd), P(hw, 0, hd), P(0, rise, hd), gc, 0.4);
  b.tri(gableTex, P(hw, 0, -hd), P(-hw, 0, -hd), P(0, rise, -hd), gc, 0.4);
}

function addWindow(b, x, y, z, w, h, yaw, glow = [2.4, 1.7, 0.55]) {
  const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
  b.box('white', x, y, z, w, h, 0.08, glow, { yaw: yaw || 0, uvScale: 0.2 });
  b.box('wood', x, y + h / 2, z, w + 0.12, 0.08, 0.12, [0.45, 0.3, 0.16], { yaw: yaw || 0 });
  b.box('wood', x, y - h / 2, z, w + 0.12, 0.08, 0.12, [0.45, 0.3, 0.16], { yaw: yaw || 0 });
  b.box('wood', x, y, z + 0.01, 0.08, h, 0.12, [0.45, 0.3, 0.16], { yaw: yaw || 0 });
}

function addHut(b, x, y, z, hx, hy, hz, wallTex, wallCol, roofTex, roofCol, opts = {}) {
  const w = hx * 2, d = hz * 2, h = hy * 2;
  const yaw = opts.yaw || 0;
  b.box(wallTex, x, y + h / 2, z, w, h, d, wallCol, { yaw, uvScale: 0.45 });
  // timber corner posts / beams
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const [px, pz] = P(sx * (hx - 0.08), sz * (hz - 0.08));
    b.box('wood', px, y + h / 2, pz, 0.14, h, 0.14, [0.42, 0.28, 0.15], { yaw });
  }
  // horizontal timber band
  b.box('wood', x, y + h * 0.62, z, w + 0.08, 0.14, d + 0.08, [0.42, 0.28, 0.15], { yaw });
  // floor/plinth
  b.box('stone', x, y + 0.12, z, w + 0.3, 0.24, d + 0.3, [0.62, 0.62, 0.6], { yaw });
  // door
  const [dxp, dzp] = P(0, hz + 0.02);
  b.box('wood', dxp, y + 0.62, dzp, Math.min(0.8, w * 0.35), 1.1, 0.08, [0.36, 0.23, 0.12], { yaw });
  b.box('white', dxp, y + 0.72, dzp + 0.03, 0.25, 0.3, 0.04, [2.0, 1.35, 0.5], { yaw });
  // windows on side walls
  for (const side of [-1, 1]) {
    const [wx, wz] = P(side * (hx + 0.01), 0);
    addWindow(b, wx, y + h * 0.55, wz, 0.5, 0.55, yaw + side * Math.PI / 2);
  }
  const [bx, bz] = P(0, -hz - 0.01);
  addWindow(b, bx, y + h * 0.55, bz, 0.55, 0.55, yaw + Math.PI);
  // roof
  const rise = opts.rise || Math.min(hx, hz) * 0.9;
  addGableRoof(b, x, y + h, z, w + 0.7, d + 0.7, rise, roofTex, roofCol, yaw, opts.thatch);
  // chimney
  if (opts.chimney) {
    const [cx, cz] = P(hx * 0.5, -hz * 0.35);
    b.box('stone', cx, y + h + rise * 0.55, cz, 0.45, 1.1, 0.45, [0.55, 0.54, 0.52]);
  }
}

function addTree(b, x, z, radius, height, opts = {}) {
  const y = opts.y || 0;
  const trunkCol = opts.trunk || [0.38, 0.26, 0.16];
  const leafCol = opts.leaf || [0.74, 0.9, 0.72];
  b.cylinder('bark', x, y, z, radius * 0.34, radius * 0.22, height * 0.72, { seg: 12, col: trunkCol, uvScale: 0.5 });
  // gnarled root flares
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + (x * 0.7);
    b.cylinder('bark', x + Math.cos(a) * radius * 0.25, y, z + Math.sin(a) * radius * 0.25, radius * 0.20, radius * 0.06, 0.65, { seg: 7, col: trunkCol });
  }
  // branches
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.6;
    b.cylinder('bark', x + Math.cos(a) * radius * 0.35, y + height * 0.52, z + Math.sin(a) * radius * 0.35, radius * 0.12, radius * 0.04, height * 0.34, { seg: 6, col: trunkCol });
  }
  // layered organic canopy
  const cy = y + height * 0.78;
  const blobs = opts.blobs || [
    [0, 0.0, 0, radius * 1.25, radius * 0.95, radius * 1.25],
    [radius * 0.75, 0.15, 0.2, radius * 0.85, radius * 0.7, radius * 0.85],
    [-radius * 0.68, 0.05, -0.25, radius * 0.85, radius * 0.65, radius * 0.8],
    [0.2, 0.55, -radius * 0.55, radius * 0.75, radius * 0.6, radius * 0.75],
    [-0.25, 0.45, radius * 0.6, radius * 0.75, radius * 0.55, radius * 0.7],
  ];
  for (const bl of blobs) {
    b.sphere('leaf', x + bl[0], cy + bl[1], z + bl[2], bl[3], bl[4], bl[5], { segU: 12, segV: 8, col: leafCol });
  }
}

function addFence(b, x0, z0, x1, z1, y = 0, col = [0.62, 0.44, 0.24]) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const posts = Math.max(1, Math.round(len / 2.0));
  const yaw = Math.atan2(x1 - x0, z1 - z0);
  for (let i = 0; i <= posts; i++) {
    const t = i / posts;
    const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
    b.box('wood', px, y + 0.55, pz, 0.12, 1.1, 0.12, col);
  }
  b.box('wood', (x0 + x1) / 2, y + 0.85, (z0 + z1) / 2, 0.08, 0.12, len, col, { yaw });
  b.box('wood', (x0 + x1) / 2, y + 0.48, (z0 + z1) / 2, 0.08, 0.12, len, col, { yaw });
}

function addSteppingStones(b, x0, z0, x1, z1, n, y, col = [0.72, 0.7, 0.62]) {
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const px = x0 + (x1 - x0) * t + Math.sin(i * 2.1) * 0.25;
    const pz = z0 + (z1 - z0) * t + Math.cos(i * 1.7) * 0.25;
    b.cylinder('stone', px, y - 0.06, pz, 0.45 + (i % 3) * 0.08, 0.40, 0.16, { seg: 10, col });
  }
}

function addTorch(b, x, y, z, scale = 1) {
  b.box('wood', x, y + 0.75 * scale, z, 0.12 * scale, 1.5 * scale, 0.12 * scale, [0.4, 0.26, 0.14]);
  b.box('metal', x, y + 1.52 * scale, z, 0.28 * scale, 0.16 * scale, 0.28 * scale, [0.35, 0.32, 0.28]);
  b.sphere('white', x, y + 1.78 * scale, z, 0.20 * scale, 0.30 * scale, 0.20 * scale, [3.0, 1.6, 0.5], { segU: 10, segV: 7 });
}

function addRock(b, x, y, z, r, col = [0.62, 0.62, 0.6]) {
  b.sphere('stone', x, y + r * 0.55, z, r, r * 0.78, r * 0.9, { segU: 12, segV: 8, col });
  b.sphere('stone', x + r * 0.55, y + r * 0.32, z + r * 0.2, r * 0.6, r * 0.5, r * 0.55, { segU: 10, segV: 7, col });
  b.sphere('stone', x - r * 0.4, y + r * 0.28, z - r * 0.3, r * 0.55, r * 0.45, r * 0.5, { segU: 10, segV: 7, col });
}

function addArch(b, x, y, z, hx, hy, hz, col, opts = {}) {
  const yaw = opts.yaw || 0;
  const h = hy * 2;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  for (const side of [-1, 1]) {
    const [px, pz] = P(side * (hx - 0.5), 0);
    b.box(opts.tex || 'stone', px, y + h / 2, pz, 1.0, h, hz * 2, col, { yaw });
    b.box(opts.tex || 'stone', px, y + 0.35, pz, 1.3, 0.7, hz * 2 + 0.15, col, { yaw });
    b.box(opts.tex || 'stone', px, y + h - 0.35, pz, 1.3, 0.7, hz * 2 + 0.15, col, { yaw });
  }
  b.box(opts.tex || 'stone', x, y + h + 0.35, z, hx * 2 + 0.8, 0.8, hz * 2 + 0.3, col, { yaw });
  // curved arch fill above opening
  const segs = 6;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const lx = (t - 0.5) * 2 * (hx - 0.7);
    const ly = Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.5) * 2, 2) * 0.9)) * 0.6;
    const [px, pz] = P(lx, 0);
    b.box(opts.tex || 'stone', px, y + h - 0.1 + ly, pz, 0.9, 0.5, hz * 2 + 0.2, col, { yaw });
  }
  if (opts.torches) {
    for (const side of [-1, 1]) {
      const [px, pz] = P(side * (hx + 0.3), 0);
      addTorch(b, px, y + 0.9, pz, 0.8);
    }
  }
}

function addTreehouse(b, x, y, z, opts = {}) {
  const w = opts.w || 3.4, d = opts.d || 3.2, lift = opts.lift || 2.4;
  const yaw = opts.yaw || 0;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  // big supporting trunk
  b.cylinder('bark', x, y, z, 0.85, 0.55, lift + 0.5, { seg: 14, col: [0.40, 0.28, 0.17] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    b.cylinder('bark', x + Math.cos(a) * 0.5, y, z + Math.sin(a) * 0.5, 0.35, 0.12, 0.9, { seg: 7, col: [0.38, 0.26, 0.15] });
  }
  // deck platform
  b.box('wood', x, y + lift, z, w + 0.8, 0.22, d + 0.8, [0.62, 0.44, 0.24], { yaw });
  // posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const [px, pz] = P(sx * (w / 2), sz * (d / 2));
    b.box('wood', px, y + lift + 0.65, pz, 0.14, 1.3, 0.14, [0.5, 0.35, 0.19], { yaw });
  }
  // house body
  b.box('wood', x, y + lift + 1.5, z, w, 2.3, d, [0.66, 0.47, 0.27], { yaw, uvScale: 0.5 });
  // thatch roof
  addGableRoof(b, x, y + lift + 2.65, z, w + 0.8, d + 0.8, 1.4, 'thatch', [0.85, 0.66, 0.34], yaw, [0.72, 0.52, 0.26]);
  // glowing windows
  const [wx1, wz1] = P(w / 2 + 0.02, 0);
  addWindow(b, wx1, y + lift + 1.55, wz1, 0.6, 0.62, yaw + Math.PI / 2);
  const [wx2, wz2] = P(0, d / 2 + 0.02);
  addWindow(b, wx2, y + lift + 1.55, wz2, 0.7, 0.62, yaw);
  const [dxp, dzp] = P(0, d / 2 + 0.03);
  b.box('wood', dxp, y + lift + 1.12, dzp, 0.72, 1.6, 0.09, [0.35, 0.22, 0.12], { yaw });
  // ladder up the trunk
  const ladYaw = yaw + Math.PI / 2;
  for (const side of [-1, 1]) {
    b.box('wood', x + side * 0.28 * Math.cos(yaw) + 0.0, y + lift / 2, z - side * 0.0 - 0.55, 0.08, lift + 0.2, 0.08, [0.55, 0.38, 0.2]);
  }
  for (let i = 0; i < 9; i++) {
    b.box('wood', x, y + 0.3 + i * (lift / 9), z - 0.55, 0.62, 0.07, 0.07, [0.6, 0.42, 0.22]);
  }
  // balcony rail
  const railY = y + lift + 0.35;
  b.box('wood', x, railY + 0.35, z + (d / 2 + 0.4) * c, w + 0.8, 0.1, 0.09, [0.55, 0.38, 0.2], { yaw });
  for (let i = 0; i < 5; i++) {
    const [px, pz] = P(-(w / 2) + i * (w / 4), d / 2 + 0.4);
    b.box('wood', px, y + lift + 0.55, pz, 0.1, 0.5, 0.1, [0.5, 0.35, 0.18], { yaw });
  }
  // hanging lantern
  const [lx, lz] = P(w / 2 + 0.5, d / 2 + 0.4);
  b.box('wood', lx, y + lift + 1.9, lz, 0.05, 0.6, 0.05, [0.35, 0.25, 0.14]);
  b.sphere('white', lx, y + lift + 1.62, lz, 0.16, 0.20, 0.16, [2.6, 1.7, 0.6], { segU: 8, segV: 6 });
}

function addDekuTree(b, x, y, z, scale = 1) {
  const s = scale;
  // colossal gnarled trunk with mossy ridges
  b.cylinder('bark', x, y, z, 3.4 * s, 2.2 * s, 11 * s, { seg: 22, col: [0.42, 0.32, 0.2], uvScale: 0.35 });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    b.cylinder('bark', x + Math.cos(a) * 2.5 * s, y, z + Math.sin(a) * 2.5 * s, 1.0 * s, 0.4 * s, 3.4 * s, { seg: 8, col: [0.36, 0.27, 0.17] });
    b.sphere('leaf', x + Math.cos(a) * 3.2 * s, y + 2.2 * s, z + Math.sin(a) * 3.2 * s, 1.1 * s, 0.8 * s, 1.1 * s, { segU: 10, segV: 7, col: [0.45, 0.72, 0.4] });
  }
  // great rocky face carved in front (toward +Z)
  const fy = y + 6.2 * s, fz = z + 2.35 * s;
  b.sphere('bark', x, fy, fz, 1.5 * s, 1.7 * s, 0.7 * s, { segU: 14, segV: 9, col: [0.48, 0.36, 0.23] });
  for (const side of [-1, 1]) {
    b.sphere('white', x + side * 0.62 * s, fy + 0.25 * s, fz + 0.55 * s, 0.28 * s, 0.34 * s, 0.18 * s, [0.25, 0.9, 0.35], { segU: 10, segV: 7 });
  }
  // brow + nose + mouth cavity (hollow doorway)
  b.box('bark', x, fy + 0.75 * s, fz + 0.5 * s, 2.2 * s, 0.45 * s, 0.4 * s, [0.35, 0.26, 0.16]);
  b.box('bark', x, fy - 0.15 * s, fz + 0.62 * s, 0.42 * s, 1.1 * s, 0.4 * s, [0.45, 0.33, 0.2]);
  b.box('bark', x, fy - 0.95 * s, fz + 0.6 * s, 1.25 * s, 0.9 * s, 0.35 * s, [0.14, 0.1, 0.08]);
  // canopy crown
  b.sphere('leaf', x, y + 13.5 * s, z, 5.8 * s, 3.4 * s, 5.8 * s, { segU: 16, segV: 10, col: [0.62, 0.88, 0.56] });
  b.sphere('leaf', x + 3.4 * s, y + 12.2 * s, z - 1.2 * s, 3.6 * s, 2.6 * s, 3.6 * s, { segU: 14, segV: 9, col: [0.56, 0.82, 0.5] });
  b.sphere('leaf', x - 3.2 * s, y + 12.4 * s, z + 1.4 * s, 3.8 * s, 2.7 * s, 3.8 * s, { segU: 14, segV: 9, col: [0.66, 0.9, 0.6] });
  // moss curtains
  for (let i = 0; i < 5; i++) {
    const a = -0.9 + i * 0.45;
    b.cylinder('leaf', x + Math.sin(a) * 2.9 * s, y + 4.6 * s, z + Math.cos(a) * 2.9 * s, 0.4 * s, 0.1, 1.9 * s, { seg: 7, col: [0.4, 0.7, 0.34] });
  }
  // glowing heart mark
  b.sphere('white', x, fy + 1.05 * s, fz + 0.66 * s, 0.16 * s, 0.16 * s, 0.06 * s, [2.2, 1.8, 0.5], { segU: 8, segV: 6 });
}

function addWindmill(b, x, y, z, h) {
  b.cylinder('stone', x, y, z, 2.3, 1.9, h, { seg: 16, col: [0.72, 0.73, 0.76], uvScale: 0.3 });
  b.cylinder('roof', x, y + h, z, 2.2, 0.1, 2.6, { seg: 14, col: [0.62, 0.26, 0.2] });
  // four iconic sails
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.5;
    const cx = x + Math.cos(a) * 2.8, cz = z + Math.sin(a) * 2.8;
    b.box('white', cx, y + h - 1.2, cz, 3.6, 2.0, 0.08, [0.98, 0.94, 0.84], { yaw: a });
    b.box('wood', cx, y + h - 1.2, cz, 3.8, 0.12, 0.14, [0.45, 0.3, 0.16], { yaw: a });
    b.box('wood', cx, y + h - 1.2, cz, 0.12, 2.2, 0.14, [0.45, 0.3, 0.16], { yaw: a });
  }
  b.cylinder('metal', x, y + h - 1.25, z, 0.32, 0.32, 0.3, { seg: 8, col: [0.5, 0.48, 0.45], yaw: 0 });
  for (let i = 0; i < 3; i++) addWindow(b, x + Math.cos(i * 2.1 + 0.4) * 2.2, y + 3 + i * 2.5, z + Math.sin(i * 2.1 + 0.4) * 2.2, 0.55, 0.65, i * 2.1 + 0.4 + Math.PI / 2);
}

function addCastleSpire(b, x, y, z, w, h, col) {
  b.box('stone', x, y + h / 2, z, w, h, w, col ?? [0.86, 0.86, 0.84], { uvScale: 0.22 });
  // battlements
  for (let i = -1; i <= 1; i++) b.box('stone', x + i * w * 0.34, y + h + 0.35, z + w / 2, w * 0.22, 0.7, 0.35, col ?? [0.86, 0.86, 0.84]);
  b.cylinder('roof', x, y + h, z, w * 0.52, 0.05, w * 1.3, { seg: 12, col: [0.42, 0.2, 0.22] });
  for (let i = 0; i < 3; i++) addWindow(b, x, y + 2.5 + i * (h / 4), z + w / 2 + 0.02, w * 0.22, w * 0.3, 0);
}

function addColossus(b, x, y, z, h, yaw = 0, col = [0.72, 0.64, 0.5]) {
  const s = h / 8;
  const t = root(x, y, z, yaw);
  // seated giant torso + legs
  t.box(b, 0, 3.4 * s, 0, 4.0 * s, 4.8 * s, 2.6 * s, col);
  t.box(b, -2.3 * s, 1.0 * s, 0.8 * s, 1.8 * s, 2.0 * s, 4.6 * s, col);
  t.box(b, 2.3 * s, 1.0 * s, 0.8 * s, 1.8 * s, 2.0 * s, 4.6 * s, col);
  t.cyl(b, 0, 5.6 * s, 0, 1.4 * s, 1.3 * s, 1.4 * s, col, { seg: 14 });
  t.sph(b, 0, 7.4 * s, 0, 1.5 * s, 1.7 * s, 1.5 * s, col, { segU: 16, segV: 10 });
  // crown / headdress
  t.box(b, 0, 8.8 * s, 0, 1.2 * s, 0.8 * s, 1.0 * s, hx2(col, 1.1));
  // arms forward
  for (const side of [-1, 1]) {
    t.box(b, side * 3.0 * s, 4.6 * s, 1.2 * s, 1.3 * s, 3.4 * s, 1.4 * s, col);
    t.sph(b, side * 3.0 * s, 3.2 * s, 2.4 * s, 0.9 * s, 1.0 * s, 0.9 * s, col);
    // glowing eyes
    t.sph(b, side * 0.45 * s, 7.5 * s, 1.45 * s, 0.22 * s, 0.26 * s, 0.12 * s, [2.2, 1.2, 0.3]);
  }
  // entrance mouth
  t.box(b, 0, 1.4 * s, 3.2 * s, 2.0 * s, 2.2 * s, 0.7 * s, [0.1, 0.08, 0.06]);
}

function hx2(col, m) { return [col[0] * m, col[1] * m, col[2] * m]; }

function addWaterfall(b, x, y, z, w, h, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const p0 = [x - (w / 2) * c, y + h, z + (w / 2) * s];
  const p1 = [x + (w / 2) * c, y + h, z - (w / 2) * s];
  const p2 = [x + (w / 2) * c, y, z - (w / 2) * s];
  const p3 = [x - (w / 2) * c, y, z + (w / 2) * s];
  b.quad('water', p0, p1, p2, p3, [0.75, 0.9, 1.0], { uvScale: 0.35 });
  // foaming base
  b.sphere('water', x, y + 0.15, z, w * 0.55, 0.35, 0.5, { segU: 12, segV: 7, col: [0.85, 0.95, 1.0] });
}

function addBridge(b, x0, z0, x1, z1, y, w = 3.2, col = [0.6, 0.42, 0.23]) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const yaw = Math.atan2(x1 - x0, z1 - z0);
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  b.box('wood', mx, y, mz, w, 0.18, len, col, { yaw, uvScale: 0.5 });
  for (let i = 0; i <= Math.round(len / 2.4); i++) {
    const t = i / Math.max(1, Math.round(len / 2.4));
    const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
    for (const side of [-1, 1]) {
      const ox = Math.cos(yaw) * side * (w / 2), oz = -Math.sin(yaw) * side * (w / 2);
      b.box('wood', px + ox, y + 0.6, pz + oz, 0.12, 1.2, 0.12, col);
    }
  }
  for (const side of [-1, 1]) {
    const ox = Math.cos(yaw) * side * (w / 2), oz = -Math.sin(yaw) * side * (w / 2);
    b.box('wood', mx + ox, y + 0.95, mz + oz, 0.1, 0.1, len, col, { yaw });
  }
}

function addAltar(b, x, y, z, r, col) {
  b.cylinder('stone', x, y, z, r, r * 0.85, 0.45, { seg: 14, col: col || [0.78, 0.78, 0.74] });
  b.cylinder('marble', x, y + 0.45, z, r * 0.72, r * 0.66, 0.22, { seg: 14, col: [0.9, 0.88, 0.84] });
  b.cylinder('white', x, y + 0.67, z, r * 0.45, r * 0.45, 0.05, { seg: 12, col: [0.6, 1.7, 2.4] });
}

function addPillar(b, x, y, z, h, r, col, tex = 'stone') {
  b.cylinder(tex, x, y, z, r, r * 0.92, h, { seg: 14, col, uvScale: 0.4 });
  b.cylinder(tex, x, y, z, r * 1.35, r * 1.35, 0.35, { seg: 14, col });
  b.cylinder(tex, x, y + h - 0.35, z, r * 1.25, r * 1.35, 0.35, { seg: 14, col });
}

function condOk(cond, era) {
  if (cond === 'COND_LAKE_DRAINED') return era === 1;
  if (cond === 'COND_LAKE_FULL') return era === 0;
  if (cond === 'COND_DOOR_OF_TIME_CLOSED') return era === 0;
  if (cond === 'COND_DOOR_OF_TIME_OPEN') return era === 1;
  if (cond === 'COND_MIDO_BLOCK_DEKU') return era === 0;
  if (cond === 'COND_CHILD_DRAWBRIDGE_RAISED') return false;
  if (cond === 'COND_GERUDO_BRIDGE_BROKEN') return era === 1;
  if (cond === 'COND_ZORA_RIVER_BOULDER_INTACT') return false;
  if (cond === 'COND_DW') return false;
  return true;
}

function eraOk(em, era) {
  const want = era === 1 ? 2 : 1;
  const mask = em === 'ERA_MASK_BOTH' ? 3 : em === 'ERA_MASK_CHILD' ? 1 : 2;
  return (mask & want) !== 0;
}

function addStruct(b, s, zoneId, era) {
  const x = s.cx_dm / 10, y = s.by_dm / 10, z = s.cz_dm / 10;
  const hx = Math.abs(s.hx_dm) / 10, hy = Math.abs(s.hy_dm) / 10, hz = Math.abs(s.hz_dm) / 10;
  const col = rgbFromU32(s.rgba);
  const pat = s.pat || 'PAT_STONE';
  const shape = s.shape_kind || 'SHAPE_BOX';
  if (s.cond_id === 'COND_DOOR_OF_TIME_CLOSED') {
    // ornate carved marble Door-of-Time wall with glowing blue seal
    const w2 = hx, hh = hy * 2;
    for (const side of [-1, 1]) {
      b.box('marble', x + side * (w2 * 0.62), y + hh / 2, z, w2 * 0.76, hh, hz * 2, [0.82, 0.78, 0.7], { uvScale: 0.3 });
    }
    b.box('marble', x, y + hh - 0.6, z, w2 * 2, 1.2, hz * 2 + 0.6, [0.84, 0.8, 0.72], { uvScale: 0.3 });
    b.box('marble', x, y + 0.45, z, w2 * 2, 0.9, hz * 2 + 0.6, [0.8, 0.76, 0.68], { uvScale: 0.3 });
    b.box('white', x, y + hh / 2, z + hz + 0.08, w2 * 0.46, hh - 1.6, 0.08, [0.5, 1.7, 2.5], { uvScale: 0.3 });
    b.box('stained', x, y + hh / 2 + 0.2, z + hz + 0.12, w2 * 0.52, hh - 1.2, 0.06, [1.0, 1.0, 1.0], { uvScale: 0.35 });
    for (const side of [-1, 1]) {
      addPillar(b, x + side * (w2 * 0.42), y, z + hz + 0.2, hh - 0.4, 0.55, [0.86, 0.82, 0.74], 'marble');
    }
    return;
  }
  if (shape === 'SHAPE_TREE') {
    addTree(b, x, z, Math.max(1.6, hx * 1.2), Math.max(4.5, hy * 1.9), { y, trunk: [0.36, 0.25, 0.15], leaf: [0.62, 0.84, 0.6] });
    return;
  }
  if (shape === 'SHAPE_HUT') {
    const rtex = zoneId === 0 || zoneId === 2 || zoneId === 1 ? 'thatch' : 'roof';
    const roofCol = rtex === 'thatch' ? [0.85, 0.67, 0.34] : [0.66, 0.27, 0.22];
    const wallTex = pat === 'PAT_BRICK' || pat === 'PAT_STONE' ? 'stone' : 'wood';
    const wallCol = pat === 'PAT_BRICK' ? [0.78, 0.72, 0.62] : pat === 'PAT_WOOD' ? [0.62, 0.45, 0.27] : col;
    addHut(b, x, y, z, hx, hy, hz, wallTex, wallCol, rtex, roofCol, { thatch: rtex === 'thatch' ? roofCol : null, chimney: zoneId === 5 || zoneId === 8 });
    return;
  }
  if (shape === 'SHAPE_ARCH') {
    addArch(b, x, y, z, hx, hy, hz, pat === 'PAT_BRICK' ? [0.76, 0.74, 0.72] : col, { tex: pat === 'PAT_WOOD' ? 'wood' : 'stone', torches: s.solid === 0 });
    return;
  }
  if (shape === 'SHAPE_BOULDER') {
    const r = Math.max(1.2, Math.min(hx, hz) * 1.6);
    addRock(b, x, y, z, r, pat === 'PAT_BRICK' ? [0.55, 0.5, 0.55] : col);
    if (hy > 2) addRock(b, x + r * 0.4, y + r * 0.5, z - r * 0.3, r * 0.9, col);
    return;
  }
  if (shape === 'SHAPE_WATERFALL') {
    addWaterfall(b, x, y, z, hx * 2.4, hy * 2.2, 0);
    return;
  }
  if (shape === 'SHAPE_COLOSSUS') {
    addColossus(b, x, y, z, hy * 2.4, 0, [0.74, 0.64, 0.5]);
    return;
  }
  if (shape === 'SHAPE_WINDMILL') {
    addWindmill(b, x, y, z, hy * 2);
    return;
  }
  if (shape === 'SHAPE_CASTLE_SPIRE') {
    addCastleSpire(b, x, y, z, hx * 1.4, hy * 2, era === 1 ? [0.22, 0.19, 0.26] : col);
    return;
  }
  if (shape === 'SHAPE_TENT') {
    b.cylinder('thatch', x, y, z, hx * 1.8, 0.1, hy * 2.2, { seg: 4, col: [0.82, 0.66, 0.4], yaw: Math.PI / 4 });
    return;
  }
  if (shape === 'SHAPE_BRIDGE_DECK') {
    addBridge(b, x - hx, z, x + hx, z, y, hz * 2, [0.58, 0.4, 0.22]);
    return;
  }
  if (shape === 'SHAPE_ALTAR') {
    addAltar(b, x, y, z, Math.min(hx, hz) * 1.25, col);
    return;
  }
  if (pat === 'PAT_GRASS') {
    b.box('leaf', x, y + hy, z, hx * 2, hy * 2, hz * 2, col, { uvScale: 0.5 });
  } else if (pat === 'PAT_WOOD') {
    b.box('wood', x, y + hy, z, hx * 2, hy * 2, hz * 2, col, { uvScale: 0.5 });
  } else {
    b.box('stone', x, y + hy, z, hx * 2, hy * 2, hz * 2, [col[0] * 1.05, col[1] * 1.05, col[2] * 1.05], { uvScale: 0.4 });
  }
}

// ================================================================ KOKIRI FOREST
function decorateKokiri(b, world) {
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2;
    const r = 19.5 + Math.sin(i * 2.7) * 1.6;
    const tx = Math.cos(a) * r, tz = Math.sin(a) * r + 1.5;
    if (tz < -15 && Math.abs(tx - 12.5) < 5) continue;
    if (tz > 12 && Math.abs(tx + 12) < 5) continue;
    addTree(b, tx, tz, 3.4 + (i % 3) * 0.5, 12 + (i % 4) * 1.6, { y: 0, trunk: [0.36, 0.26, 0.16], leaf: [0.64, 0.88, 0.58] });
  }
  for (const [tx, tz, r, h] of [[-9, -9, 2.4, 9], [9.5, -8, 2.2, 8.5], [14.5, 6, 2.5, 9], [-16, 12.5, 2.4, 8.5], [-6, 14, 2.1, 8]]) {
    addTree(b, tx, tz, r, h, { y: 0, trunk: [0.34, 0.24, 0.15], leaf: [0.6, 0.86, 0.55] });
  }
  const dirt = [0.92, 0.82, 0.66];
  slabQuad(b, 'PAT_SAND', -1.7, -14.5, 1.7, 3.0, 0.02, dirt, 0.35);
  slabQuad(b, 'PAT_SAND', -1.4, -19.8, 2.4, -14.5, 0.02, dirt, 0.35);
  slabQuad(b, 'PAT_SAND', -2.2, 3.0, 1.2, 7.2, 0.02, dirt, 0.35);
  slabQuad(b, 'PAT_SAND', -14.5, 2.4, -1.7, 4.2, 0.02, dirt, 0.35);
  slabQuad(b, 'PAT_SAND', 5.5, -16.2, 14.2, -13.0, 0.02, dirt, 0.35);
  slabQuad(b, 'PAT_SAND', 4.5, 1.0, 7.6, 8.5, 0.02, dirt, 0.35);
  addTreehouse(b, -14.2, 0, -3.6, { w: 3.4, d: 3.2, lift: 2.5, yaw: 0.35 });
  addTreehouse(b, -12.6, 0, 9.8, { w: 3.0, d: 2.9, lift: 2.2, yaw: -0.3 });
  addTreehouse(b, -17.4, 0, 5.6, { w: 2.8, d: 2.6, lift: 1.9, yaw: 0.5 });
  for (const [sx, sz, h] of [[-6.2, -10.2, 0.55], [-7.6, -8.8, 0.85], [-4.8, -9.0, 0.42]]) {
    b.cylinder('wood', sx, 0, sz, 0.34, 0.3, h, { seg: 10, col: [0.55, 0.38, 0.2] });
  }
  addFence(b, -8.6, -11.4, -3.6, -11.4, 0, [0.58, 0.4, 0.22]);
  addFence(b, -8.6, -11.4, -8.6, -7.6, 0, [0.58, 0.4, 0.22]);
  addFence(b, 3.2, -15.6, 4.4, -15.6, 0, [0.6, 0.42, 0.22]);
  addFence(b, 6.0, -15.6, 8.2, -15.6, 0, [0.6, 0.42, 0.22]);
  b.box('wood', 4.4, 1.1, -15.6, 0.16, 2.2, 0.16, [0.52, 0.36, 0.2]);
  b.box('wood', 5.0, 1.7, -15.6, 1.0, 0.6, 0.14, [0.6, 0.44, 0.25]);
  world.waters.push({ minX: 7.2, maxX: 10.6, minZ: -3.5, maxZ: 11.5, y: -0.12, kind: 'water', tint: [0.25, 0.62, 0.78], tile: 0.35 });
  addSteppingStones(b, 8.6, -2.5, 8.9, 10.5, 6, -0.02, [0.66, 0.68, 0.6]);
  for (let i = 0; i < 16; i++) {
    const a = i * 2.37;
    const r = 6 + (i % 5) * 2.2;
    const fc = i % 3 === 0 ? [2.2, 1.1, 1.4] : i % 3 === 1 ? [2.4, 2.2, 0.8] : [1.2, 1.4, 2.6];
    b.sphere('white', Math.cos(a) * r, 0.14, Math.sin(a) * r + 2, 0.10, 0.08, 0.10, fc, { segU: 7, segV: 5 });
  }
  b.box('wood', -3.4, 0.75, 3.4, 0.12, 1.5, 0.12, [0.52, 0.36, 0.2]);
  b.box('wood', -3.4, 1.45, 3.4, 0.9, 0.5, 0.14, [0.6, 0.44, 0.25]);
  addArch(b, 11.3, 0, -14.4, 2.0, 1.25, 1.3, [0.42, 0.3, 0.19], { tex: 'bark', torches: true });
  b.cylinder('bark', 11.3, 0, -14.4, 2.6, 2.2, 0.35, { seg: 14, col: [0.36, 0.27, 0.17] });
  addDekuTree(b, 12.8, 0, -22.0, 0.82);
  world.particles.push({ count: 130, cx: 0, cy: 1.4, cz: 1.5, rx: 15, ry: 3.2, rz: 15, color: [2.4, 1.9, 0.55], size: 0.16, rise: 0.5, wander: 1.3, speed: 1.0 });
  world.particles.push({ count: 40, cx: 8.8, cy: 0.5, cz: 4, rx: 2.2, ry: 0.8, rz: 8, color: [1.2, 1.8, 2.4], size: 0.10, wander: 0.4, speed: 1.4 });
  world.fogDensity = 0.0045;
  world.fogStart = 26;
}

// ================================================================ HYRULE FIELD / TITLE
function decorateField(b, world, era) {
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const r = 70 + (i % 3) * 6;
    const rad = 14 + (i % 4) * 3;
    b.sphere('grass', Math.cos(a) * r, -rad * 0.55, Math.sin(a) * r, rad, rad * 0.85, rad, { segU: 14, segV: 8, col: i % 2 ? [0.58, 0.82, 0.44] : [0.5, 0.76, 0.4] });
    const r2 = 104 + (i % 3) * 9;
    const mh = 28 + (i % 5) * 7;
    b.cylinder('stone', Math.cos(a + 0.13) * r2, -2, Math.sin(a + 0.13) * r2, 24, 2, mh, { seg: 10, col: i % 3 === 0 ? [0.72, 0.78, 0.86] : [0.52, 0.65, 0.62] });
  }
  const vx = 42, vz = -82;
  b.cylinder('stone', vx, 0, vz, 34, 6, 46, { seg: 16, col: [0.36, 0.3, 0.3] });
  b.cylinder('stone', vx, 44, vz, 8, 9, 3, { seg: 14, col: [0.5, 0.3, 0.22] });
  b.cylinder('lava', vx, 45.5, vz, 6.5, 6.5, 0.5, { seg: 14, col: [1.8, 0.6, 0.12] });
  b.cylinder('stone', vx + 5, 40, vz - 8, 6, 2, 18, { seg: 8, col: [0.4, 0.34, 0.32] });
  world.particles.push({ count: 60, cx: vx, cy: 48, cz: vz, rx: 5, ry: 18, rz: 5, color: [0.42, 0.4, 0.44], size: 0.9, rise: 1.0, wander: 0.8, speed: 0.8 });
  world.particles.push({ count: 22, cx: vx, cy: 46, cz: vz, rx: 4, ry: 5, rz: 4, color: [2.4, 0.9, 0.25], size: 0.35, rise: 1.0, wander: 0.5, speed: 1.6 });
  // Hyrule Castle skyline (north)
  const castleCol = era === 1 ? [0.22, 0.18, 0.27] : [0.9, 0.9, 0.88];
  addCastleSpire(b, -14, 0, -64, 6, 18, castleCol);
  addCastleSpire(b, 0, 0, -66, 9, 26, castleCol);
  addCastleSpire(b, 14, 0, -64, 6, 18, castleCol);
  addCastleSpire(b, -24, 0, -58, 4.5, 12, castleCol);
  addCastleSpire(b, 24, 0, -58, 4.5, 12, castleCol);
  b.box('stone', 0, 5, -70, 52, 10, 4, castleCol);
  // Castle Town wall + drawbridge + moat
  b.box('stone', -20, 3.4, -46, 16, 6.8, 2.4, [0.8, 0.78, 0.74]);
  b.box('stone', 20, 3.4, -46, 16, 6.8, 2.4, [0.8, 0.78, 0.74]);
  addBridge(b, 0, -48, 0, -44, 0.25, 5.0, [0.52, 0.36, 0.2]);
  addArch(b, 0, 0, -46, 4.2, 3.6, 1.6, [0.82, 0.8, 0.76], { tex: 'stone', torches: true });
  // Lon Lon Ranch raised mesa, barn, silo, corral
  b.cylinder('grass', 0, -0.2, 22, 14, 13, 0.75, { seg: 24, col: [0.56, 0.82, 0.46] });
  addHut(b, -5.5, 0.55, 20.5, 4.2, 2.6, 3.4, 'wood', [0.66, 0.48, 0.28], 'roof', [0.68, 0.28, 0.22], { thatch: null });
  b.cylinder('stone', 7.5, 0.55, 18.5, 1.9, 1.7, 8.5, { seg: 14, col: [0.72, 0.7, 0.66] });
  b.cylinder('roof', 7.5, 9.05, 18.5, 2.0, 0.1, 2.0, { seg: 14, col: [0.55, 0.26, 0.2] });
  addFence(b, -10, 30, 10, 30, 0.75, [0.56, 0.38, 0.22]);
  addFence(b, -10, 13, -10, 30, 0.75, [0.56, 0.38, 0.22]);
  addFence(b, 10, 13, 10, 30, 0.75, [0.56, 0.38, 0.22]);
  // small ranch pond + cows silhouettes
  for (const [cx, cz] of [[-6, 25], [4, 26]]) {
    b.sphere('white', cx, 1.15, cz, 0.7, 0.55, 1.2, [0.92, 0.9, 0.86], { segU: 12, segV: 8 });
    b.sphere('white', cx, 1.45, cz + 1.15, 0.32, 0.34, 0.45, [0.92, 0.9, 0.86], { segU: 10, segV: 7 });
    for (const sxx of [-0.5, 0.5]) for (const szz of [-0.75, 0.75]) b.cylinder('white', cx + sxx, 0.75, cz + szz, 0.14, 0.12, 0.75, { seg: 6, col: [0.9, 0.88, 0.84] });
  }
  // Kokiri bridge over a sparkling creek (south-east road)
  world.waters.push({ minX: 12, maxX: 30, minZ: 34.5, maxZ: 38.5, y: -0.1, kind: 'water', tint: [0.25, 0.6, 0.75], tile: 0.3 });
  addBridge(b, 18, 33.5, 18, 39.5, 0.25, 4.2, [0.58, 0.4, 0.22]);
  // Kakariko foothills stairs on east
  for (let i = 0; i < 5; i++) b.box('stone', 24 + i * 0.9, 0.2 + i * 0.42, -18, 1.2, 0.42, 8, [0.68, 0.66, 0.62]);
  // Lake Hylia cliff canyon hint (south-west)
  world.waters.push({ minX: -42, maxX: -28, minZ: 30, maxZ: 44, y: -0.2, kind: 'water', tint: [0.28, 0.64, 0.78], tile: 0.3 });
  for (const [rx, rz] of [[-45, 26], [-25, 46], [-47, 46]]) addRock(b, rx, 0, rz, 4.2, [0.58, 0.56, 0.52]);
  // Gerudo gorge hint (west): red sandstone walls
  for (let i = 0; i < 4; i++) b.box('stone', -46 + i * 3, 4.5, 4 + i * 2, 4.5, 9 + i * 1.5, 12, [0.7, 0.42, 0.3]);
  // Zora waterfall hint (north-west)
  addRock(b, -38, 0, -28, 5.0, [0.55, 0.58, 0.6]);
  addWaterfall(b, -38, 0.4, -25, 4.5, 8.0, 0);
  // scattered trees & flower fields
  const rng = (n) => (Math.sin(n * 12.9898) * 43758.5453) % 1;
  for (let i = 0; i < 26; i++) {
    const a = (i * 1.7 + 0.4) % 6.2831853;
    const r = 24 + ((i * 7) % 22);
    const tx = Math.cos(a) * r, tz = Math.sin(a) * r;
    if (Math.abs(tx) < 14 && Math.abs(tz - 20) < 14) continue;
    if (tx > -12 && tx < 12 && tz < -38) continue;
    // keep the central vista corridor (south-east toward the castle) open for the title shot
    if (tx > -22 && tx < 30 && tz > -38) continue;
    addTree(b, tx, tz, 2.3 + (i % 3) * 0.4, 6.5 + (i % 4) * 1.2, { y: 0, trunk: [0.4, 0.28, 0.17], leaf: [0.6, 0.84, 0.54] });
  }
  for (let i = 0; i < 40; i++) {
    const x = ((i * 17) % 90) - 45, z = ((i * 29) % 90) - 45;
    b.sphere('white', x, 0.15, z, 0.12, 0.09, 0.12, i % 3 === 0 ? [2.2, 2.2, 0.8] : i % 3 === 1 ? [2.4, 1.0, 1.4] : [1.0, 1.4, 2.4], { segU: 6, segV: 4 });
  }
  world.particles.push({ count: 70, cx: 0, cy: 2.0, cz: 0, rx: 40, ry: 3.0, rz: 40, color: [1.6, 1.5, 0.9], size: 0.13, wander: 1.2, speed: 1.0 });
  world.fogDensity = 0.003;
  world.fogStart = 45;
}

// ================================================================ HUB DECORATORS
function decorateMarket(b, world, era) {
  const ruin = era === 1;
  // cobblestone square + Central fountain
  addAltar(b, 0, 0, 0, 3.2, ruin ? [0.42, 0.4, 0.48] : [0.82, 0.82, 0.8]);
  if (!ruin) {
    b.cylinder('marble', 0, 0.68, 0, 0.6, 0.45, 2.2, { seg: 12, col: [0.9, 0.9, 0.88] });
    b.sphere('marble', 0, 3.0, 0, 0.45, 0.55, 0.45, { segU: 12, segV: 8, col: [0.9, 0.9, 0.88] });
    world.waters.push({ minX: -2.6, maxX: 2.6, minZ: -2.6, maxZ: 2.6, y: 0.42, kind: 'water', tint: [0.32, 0.66, 0.8], tile: 0.4 });
  } else {
    addRock(b, -2.5, 0, 2.4, 1.5, [0.45, 0.42, 0.5]);
    addRock(b, 3.0, 0, -2.2, 1.2, [0.45, 0.42, 0.5]);
  }
  // Bazaar stalls with striped awnings
  const stallCols = [[0.82, 0.28, 0.26], [0.25, 0.5, 0.82], [0.82, 0.66, 0.25], [0.32, 0.68, 0.38]];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const r = 9.5 + (i % 2) * 2.0;
    const sx = Math.cos(a) * r, sz = Math.sin(a) * r;
    const col = stallCols[i % stallCols.length];
    b.box('wood', sx, 0.7, sz, 2.4, 1.0, 1.6, [0.55, 0.4, 0.25], { yaw: a + Math.PI / 2 });
    b.box('thatch', sx, 2.3, sz, 2.8, 0.16, 2.2, col, { yaw: a + Math.PI / 2 });
    for (const side of [-1, 1]) b.box('wood', sx + Math.cos(a + Math.PI / 2) * side * 1.1, 1.5, sz - Math.sin(a + Math.PI / 2) * side * 1.1, 0.1, 2.0, 0.1, [0.5, 0.34, 0.2]);
    b.sphere('white', sx, 1.75, sz, 0.22, 0.25, 0.22, [2.2, 1.4, 0.55], { segU: 8, segV: 6 });
  }
  // medieval townhouses facing the square
  const houseSpots = [[-17.5, -7, 1.2], [-17.5, 8, 1.2], [16.5, -9, -1.4], [16.5, 9, -1.4], [-8, -18, 0.1], [8, -18, -0.1], [-9, 18, 3.1], [9, 18, 3.1]];
  for (const [hx0, hz0, yaw] of houseSpots) {
    addHut(b, hx0, 0, hz0, 4.2, 3.2, 3.6, 'stone', ruin ? [0.38, 0.36, 0.42] : [0.82, 0.78, 0.7], 'roof', ruin ? [0.28, 0.24, 0.3] : [0.62, 0.26, 0.22], { yaw, thatch: null, chimney: true, rise: 2.6 });
  }
  b.box('stone', 0, 3.0, -24, 26, 6.0, 2.2, [0.8, 0.76, 0.7]);
  addArch(b, 0, 0, -21.5, 4.0, 3.4, 1.6, [0.82, 0.8, 0.74], { tex: 'stone', torches: true });
  for (const [tx, tz] of [[-6, -10], [6, -10], [-6, 10], [6, 10]]) addTorch(b, tx, 0, tz, 1.0);
  for (let i = 0; i < 4; i++) b.box('white', -8 + i * 5.2, 6.0, -22.9, 1.4, 3.0, 0.1, i % 2 ? [1.6, 0.3, 0.35] : [0.3, 0.45, 1.8]);
  if (ruin) {
    addEnemy(b, 'redead', -4, 0, 4, 0.4, 0);
    addEnemy(b, 'redead', 4.5, 0, -3, -0.6, 0);
    world.particles.push({ count: 45, cx: 0, cy: 2.2, cz: 0, rx: 18, ry: 4, rz: 18, color: [0.5, 0.5, 0.6], size: 0.3, wander: 1.4, speed: 0.8 });
  } else {
    world.particles.push({ count: 30, cx: 0, cy: 2.5, cz: 0, rx: 16, ry: 3, rz: 16, color: [1.5, 1.3, 0.9], size: 0.12, wander: 1.0, speed: 1.2 });
  }
  world.fogDensity = ruin ? 0.014 : 0.006;
  world.fogStart = 22;
}

function decorateTemple(b, world, era) {
  // grand interior nave: marble floor (already ground), 6 tall columns + side stained glass walls
  const wallCol = [0.82, 0.8, 0.76];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      addPillar(b, sx * 9.6, 0, -20 + i * 5.4, 9.0, 0.75, wallCol, 'marble');
    }
    // wall with tall stained glass panels
    b.box('stone', sx * 12.6, 4.5, -4, 1.0, 9.0, 32, [0.74, 0.72, 0.68], { uvScale: 0.35 });
    for (let i = 0; i < 5; i++) {
      b.box('stained', sx * 11.9, 4.8, -18 + i * 6.4, 0.18, 5.2, 3.4, [1.2, 1.2, 1.2], { uvScale: 0.4 });
      b.box('stone', sx * 11.7, 7.6, -18 + i * 6.4, 0.35, 0.5, 4.0, [0.6, 0.58, 0.55]);
      b.box('stone', sx * 11.7, 2.0, -18 + i * 6.4, 0.35, 0.5, 4.0, [0.6, 0.58, 0.55]);
    }
  }
  // inner colonnade framing the nave
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      addPillar(b, sx * 5.2, 0, -16 + i * 8.0, 8.2, 0.5, [0.88, 0.84, 0.76], 'marble');
    }
  }
  // back wall with giant stained-glass window + rose motif
  b.box('stone', 0, 6, -25, 26, 12, 1.2, [0.62, 0.58, 0.54], { uvScale: 0.3 });
  b.box('stained', 0, 6.4, -24.35, 9.5, 7.5, 0.2, [1.6, 1.5, 1.4], { uvScale: 0.5 });
  for (let i = 0; i < 5; i++) addTorch(b, -6 + i * 3, 0, -21.5, 0.9);
  for (let i = 0; i < 4; i++) addTorch(b, -6 + i * 4, 0, 8, 0.9);
  // organ pipes on the south wall
  for (let i = 0; i < 9; i++) b.cylinder('metal', -3.2 + i * 0.8, 2.8, 12.8, 0.18, 0.18, 2.4 + Math.abs(i - 4) * 0.35, { seg: 8, col: [0.62, 0.56, 0.38] });
  // ceiling beams
  for (let i = 0; i < 4; i++) b.box('wood', 0, 9.8, -18 + i * 8, 22, 0.4, 0.6, [0.42, 0.28, 0.16]);
  // warm light shafts (glowing translucent rods approximated with bright cylinders)
  world.particles.push({ count: 45, cx: 0, cy: 4.0, cz: -6, rx: 8, ry: 4.5, rz: 14, color: [1.9, 1.6, 0.9], size: 0.14, wander: 0.5, speed: 0.7 });
  world.fogDensity = 0.008;
  world.fogStart = 24;
}

function decorateCastleExterior(b, world, era) {
  const dark = era === 1;
  const wallCol = dark ? [0.24, 0.2, 0.28] : [0.88, 0.86, 0.82];
  addCastleSpire(b, 0, 0, -26, 10, 20, wallCol);
  addCastleSpire(b, -12, 0, -24, 6, 14, wallCol);
  addCastleSpire(b, 12, 0, -24, 6, 14, wallCol);
  b.box('stone', 0, 4.5, -18, 30, 9, 3, wallCol, { uvScale: 0.3 });
  addArch(b, 0, 0, -15.5, 4.5, 4.0, 1.8, wallCol, { tex: 'stone', torches: !dark });
  if (dark) {
    addEnemy(b, 'ganondorf', 0, 0, -8, 0.2, 0);
    addTorch(b, -8, 0, -10, 1.3);
    addTorch(b, 8, 0, -10, 1.3);
    world.particles.push({ count: 80, cx: 0, cy: 3, cz: -12, rx: 20, ry: 6, rz: 14, color: [2.4, 0.9, 0.25], size: 0.25, rise: 0.7, wander: 1.2, speed: 1.0 });
  } else {
    addTree(b, -14, 14, 3.0, 10, { leaf: [0.6, 0.84, 0.55] });
    addTree(b, 14, 14, 3.0, 10, { leaf: [0.6, 0.84, 0.55] });
  }
  world.fogDensity = dark ? 0.020 : 0.010;
  world.fogStart = 16;
}

function decorateKakariko(b, world, era) {
  // houses + well + watchtower
  addHut(b, -14, 0, -8, 4.0, 2.8, 3.4, 'stone', [0.78, 0.76, 0.7], 'roof', [0.64, 0.27, 0.22], { thatch: null, chimney: true });
  addHut(b, -16, 0, 9, 3.8, 2.6, 3.4, 'wood', [0.66, 0.48, 0.28], 'roof', [0.64, 0.27, 0.22], { thatch: null });
  addHut(b, 13, 0, -14, 4.2, 2.8, 3.6, 'stone', [0.78, 0.76, 0.7], 'roof', [0.62, 0.25, 0.2], { thatch: null, chimney: true });
  addHut(b, 15, 0, 6, 3.8, 2.6, 3.4, 'wood', [0.64, 0.46, 0.27], 'roof', [0.66, 0.28, 0.22], { thatch: null });
  // well
  b.cylinder('stone', -3, 0, 5, 1.4, 1.3, 0.9, { seg: 14, col: [0.68, 0.66, 0.62] });
  b.cylinder('water', -3, 0.2, 5, 1.2, 1.2, 0.05, { seg: 14, col: [0.3, 0.5, 0.7] });
  for (const side of [-1, 1]) b.box('wood', -3 + side * 1.2, 1.8, 5, 0.16, 2.4, 0.16, [0.5, 0.35, 0.2]);
  b.box('wood', -3, 3.0, 5, 2.8, 0.2, 0.2, [0.5, 0.35, 0.2]);
  b.cylinder('roof', -3, 3.1, 5, 1.8, 0.1, 1.2, { seg: 4, col: [0.6, 0.3, 0.2], yaw: Math.PI / 4 });
  // graveyard path stairs + torches
  for (let i = 0; i < 6; i++) b.box('stone', -20 + i * 0.8, 0.18 + i * 0.14, -14 - i * 0.4, 1.1, 0.25, 3.2, [0.62, 0.6, 0.56]);
  for (const [tx, tz] of [[-5, -12], [5, -12], [0, 10]]) addTorch(b, tx, 0, tz, 1.0);
  for (let i = 0; i < 6; i++) addTree(b, -22 + i * 9, 20 - (i % 2) * 3, 2.2, 7.5, { leaf: [0.56, 0.8, 0.5] });
  world.particles.push({ count: 25, cx: 0, cy: 2, cz: 0, rx: 20, ry: 3, rz: 20, color: [1.4, 1.2, 0.8], size: 0.1, wander: 1.0, speed: 1.0 });
  world.fogDensity = 0.006;
  world.fogStart = 28;
}

function decorateGraveyard(b, world, era) {
  for (let i = 0; i < 12; i++) {
    const x = -14 + (i % 4) * 4.2, z = 4 + Math.floor(i / 4) * 3.2;
    b.box('stone', x, 0.45, z, 0.9, 0.9, 0.18, [0.62, 0.62, 0.66], { uvScale: 0.4 });
    b.cylinder('stone', x, 0.9, z, 0.45, 0.45, 0.05, { seg: 8, col: [0.62, 0.62, 0.66] });
  }
  addArch(b, 5, 0, -10.5, 3.2, 2.2, 1.2, [0.66, 0.66, 0.7], { tex: 'stone', torches: true });
  for (const [tx, tz] of [[-8, -6], [8, -6], [-8, 9]]) addTorch(b, tx, 0, tz, 1.0);
  for (let i = 0; i < 4; i++) addTree(b, -18 + i * 11, -12, 2.6, 8, { leaf: [0.5, 0.68, 0.48], trunk: [0.28, 0.2, 0.13] });
  world.particles.push({ count: 40, cx: 0, cy: 2, cz: 0, rx: 18, ry: 3, rz: 14, color: [0.8, 1.1, 1.4], size: 0.16, rise: 0.4, wander: 1.2, speed: 1.1 });
  world.fogDensity = 0.018;
  world.fogStart = 12;
}

function decorateDeathMountain(b, world, era) {
  // volcanic rock ridges + smoke + lava veins
  for (let i = 0; i < 8; i++) {
    addRock(b, -18 + (i % 4) * 12, 0, -25 + Math.floor(i / 4) * 30, 4.5 + (i % 3), [0.4, 0.34, 0.32]);
  }
  b.cylinder('stone', 0, 0, -48, 20, 5, 30, { seg: 14, col: [0.3, 0.25, 0.25] });
  b.cylinder('lava', 0, 29, -48, 7, 7, 0.6, { seg: 14, col: [2.0, 0.65, 0.15] });
  for (let i = 0; i < 4; i++) addTorch(b, -6 + i * 4, 6, -8, 0.9);
  for (let i = 0; i < 5; i++) b.cylinder('lava', -6 + i * 3, 0.05, -20, 0.6, 0.5, 0.06, { seg: 10, col: [2.0, 0.7, 0.2] });
  world.particles.push({ count: 80, cx: 0, cy: 10, cz: -40, rx: 14, ry: 18, rz: 14, color: [0.42, 0.38, 0.36], size: 0.8, rise: 1.0, wander: 1.0, speed: 0.8 });
  world.particles.push({ count: 35, cx: 0, cy: 3, cz: -15, rx: 18, ry: 5, rz: 16, color: [2.2, 0.8, 0.2], size: 0.22, rise: 0.9, wander: 1.5, speed: 1.2 });
  world.fogDensity = 0.008;
  world.fogStart = 24;
}

function decorateGoronCity(b, world, era) {
  // tiered cavern: rock shell + giant vase + lava pit + torches
  b.cylinder('stone', 0, 0, 0, 22, 18, 0.35, { seg: 20, col: [0.38, 0.34, 0.32] });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.cylinder('stone', Math.cos(a) * 24, 0, Math.sin(a) * 24, 2.8, 2.2, 13, { seg: 8, col: [0.42, 0.38, 0.34] });
  }
  b.cylinder('stone', 0, 0, 0, 2.4, 1.8, 3.2, { seg: 14, col: [0.62, 0.44, 0.28] });
  b.cylinder('lava', 0, 0.02, -14, 3.2, 3.0, 0.06, { seg: 14, col: [2.0, 0.7, 0.2] });
  for (let i = 0; i < 6; i++) addTorch(b, Math.cos(i * 1.05) * 12, 0, Math.sin(i * 1.05) * 12, 1.2);
  for (const [gx, gz] of [[-5, 5], [5, 4], [-7, -4], [7, -5]]) addNpc(b, 'goron', gx, 0, gz, gx * 0.3, 0);
  world.particles.push({ count: 40, cx: 0, cy: 3, cz: 0, rx: 14, ry: 4, rz: 14, color: [1.8, 0.7, 0.2], size: 0.18, rise: 0.7, wander: 1.0, speed: 1.2 });
  world.fogDensity = 0.022;
  world.fogStart = 13;
}

function decorateCrater(b, world, era) {
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.cylinder('stone', Math.cos(a) * 16, 0, Math.sin(a) * 16, 4.2, 2.2, 9 + (i % 3) * 2, { seg: 9, col: [0.35, 0.28, 0.27] });
  }
  addArch(b, 0, 0.2, 5.5, 4.0, 2.6, 1.4, [0.4, 0.34, 0.36], { tex: 'stone', torches: true });
  world.particles.push({ count: 60, cx: 0, cy: 3, cz: 0, rx: 18, ry: 6, rz: 18, color: [2.4, 0.9, 0.25], size: 0.2, rise: 1.0, wander: 1.6, speed: 1.4 });
  world.fogDensity = 0.011;
  world.fogStart = 18;
}

function decorateLostWoods(b, world, era) {
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    addTree(b, Math.cos(a) * 19.5, Math.sin(a) * 19.5, 3.4, 13 + (i % 3), { leaf: [0.5, 0.72, 0.46], trunk: [0.3, 0.22, 0.14] });
  }
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    addArch(b, Math.cos(a) * 15.0, 0, Math.sin(a) * 15.0, 1.8, 1.5, 1.2, [0.36, 0.26, 0.16], { tex: 'bark', torches: a === Math.PI / 2 || a === 0 });
  }
  addTree(b, 0, 0, 1.8, 7, { leaf: [0.46, 0.7, 0.44] });
  world.particles.push({ count: 70, cx: 0, cy: 1.5, cz: 0, rx: 12, ry: 3, rz: 12, color: [1.9, 1.7, 0.6], size: 0.14, rise: 0.4, wander: 1.2, speed: 1.0 });
  world.fogDensity = 0.018;
  world.fogStart = 12;
}

function decorateSfm(b, world, era) {
  addArch(b, 0, 3.5, -20.5, 4.2, 2.6, 1.4, [0.74, 0.72, 0.68], { tex: 'stone', torches: true });
  addTree(b, -12, 9, 2.8, 9, { leaf: [0.56, 0.8, 0.5] });
  addTree(b, 13, 4, 2.6, 8.5, { leaf: [0.56, 0.8, 0.5] });
  world.particles.push({ count: 60, cx: 0, cy: 2, cz: 0, rx: 14, ry: 3.5, rz: 16, color: [1.8, 1.6, 0.6], size: 0.13, rise: 0.5, wander: 1.2, speed: 1.0 });
  world.fogDensity = 0.010;
  world.fogStart = 20;
}

function decorateRanch(b, world, era) {
  // raised corral fence + Epona + barns + silo
  addFence(b, -12, 14, 12, 14, 0, [0.56, 0.38, 0.22]);
  addFence(b, -12, -12, -12, 14, 0, [0.56, 0.38, 0.22]);
  addFence(b, 12, -12, 12, 14, 0, [0.56, 0.38, 0.22]);
  addEpona(b, { px: 4, py: 0, pz: 4, yaw: 1.2, time: 0, speed: 0, tel: {} }, false);
  addEpona(b, { px: -5, py: 0, pz: 0, yaw: 2.6, time: 0, speed: 0, tel: {} }, false);
  world.particles.push({ count: 25, cx: 0, cy: 1.8, cz: 0, rx: 16, ry: 2, rz: 16, color: [1.4, 1.2, 0.8], size: 0.1, wander: 1.0, speed: 1.0 });
  world.fogDensity = 0.012;
  world.fogStart = 22;
}

function decorateZoraRiver(b, world, era) {
  for (let i = 0; i < 6; i++) addRock(b, -18 + i * 7, 0, -14 - (i % 2) * 4, 3.0 + (i % 3) * 0.6, [0.5, 0.56, 0.58]);
  addWaterfall(b, 17, 0.3, 9, 6.0, 10, 0);
  for (let i = 0; i < 7; i++) addTree(b, -24 + i * 7, -22, 2.4, 8, { leaf: [0.52, 0.78, 0.5] });
  world.particles.push({ count: 40, cx: 0, cy: 1, cz: 7, rx: 20, ry: 1.2, rz: 6, color: [1.2, 1.7, 2.2], size: 0.12, wander: 1.2, speed: 1.4 });
  world.fogDensity = 0.012;
  world.fogStart = 18;
}

function decorateZoraDomain(b, world, era) {
  const frozen = era === 1;
  // towering waterfall grotto behind the pool
  for (let i = 0; i < 10; i++) {
    const a = Math.PI + (i / 9) * Math.PI;
    b.cylinder('stone', Math.cos(a) * 16, 0, Math.sin(a) * 16 - 2, 3.6, 2.2, 14 + (i % 3) * 3, { seg: 9, col: frozen ? [0.72, 0.82, 0.92] : [0.5, 0.62, 0.72] });
  }
  if (!frozen) {
    addWaterfall(b, 0, 0.1, -13.4, 8.4, 16, 0);
    addWaterfall(b, -5.2, 1.2, -14.8, 3.2, 11, 0);
    addWaterfall(b, 5.4, 0.6, -15.0, 3.4, 12, 0);
    world.particles.push({ count: 70, cx: 0, cy: 1.2, cz: -11, rx: 6, ry: 2.4, rz: 2.4, color: [1.5, 2.0, 2.6], size: 0.22, rise: 0.5, wander: 1.3, speed: 1.4 });
  } else {
    // frozen icicles + ice crystals
    for (let i = 0; i < 9; i++) {
      const x = -6 + i * 1.5, z = -13.6 + Math.sin(i) * 0.8;
      b.cylinder('ice', x, 0.2, z, 0.65, 0.05, 5 + (i % 4) * 2.2, { seg: 7, col: [0.82, 0.94, 1.0] });
    }
    b.box('ice', 0, 0.08, 0, 18, 0.16, 18, [0.86, 0.95, 1.0], { uvScale: 0.2 });
  }
  for (let i = 0; i < 5; i++) addTorch(b, -8 + i * 4, 0, 8.5, 1.0);
  // crystalline blue pillars
  for (const [px, pz] of [[-9, -4], [9, -4], [-9, 5], [9, 5]]) addPillar(b, px, 0, pz, 6.5, 0.6, frozen ? [0.72, 0.9, 1.0] : [0.64, 0.8, 0.92], 'stone');
  world.particles.push({ count: 30, cx: 0, cy: 1, cz: 0, rx: 8, ry: 2, rz: 8, color: frozen ? [1.4, 1.8, 2.4] : [1.0, 1.8, 2.4], size: 0.14, wander: 1.1, speed: 1.2 });
  world.fogDensity = 0.0045;
  world.fogStart = 26;
}

function decorateZoraFountain(b, world, era) {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.cylinder('stone', Math.cos(a) * 17, 0, Math.sin(a) * 17, 3.6, 2.2, 11 + (i % 3) * 2, { seg: 9, col: [0.52, 0.62, 0.72] });
  }
  addWaterfall(b, 0, 0.1, -15.0, 7.5, 14, 0);
  addProp(b, 'warp', -6, 0, 11, 0, 0);
  world.particles.push({ count: 50, cx: 0, cy: 1.2, cz: -10, rx: 5, ry: 2, rz: 2, color: [1.4, 1.9, 2.5], size: 0.2, rise: 0.5, wander: 1.2, speed: 1.3 });
  world.fogDensity = 0.014;
  world.fogStart = 14;
}

function decorateLakeHylia(b, world, era) {
  // lakeside island, lab, dock, trees, cliffs, waterfall
  addAltar(b, 0, 0.4, 2, 3.0, [0.78, 0.8, 0.78]);
  addProp(b, 'warp', 0, 0.45, 2, 0, 0);
  addBridge(b, 0, -8, 0, -26, 0.42, 3.4, [0.56, 0.38, 0.22]);
  addHut(b, -25.5, 0, -24.5, 3.6, 2.6, 3.2, 'wood', [0.62, 0.46, 0.28], 'roof', [0.36, 0.5, 0.72], { thatch: null });
  for (let i = 0; i < 4; i++) addPillar(b, -10 + i * 6.6, 0.4, 2.4, 3.0, 0.4, [0.78, 0.8, 0.78], 'marble');
  for (let i = 0; i < 10; i++) addTree(b, -32 + (i % 5) * 16, 36 + Math.floor(i / 5) * 6, 2.4, 8, { y: 0, leaf: [0.56, 0.8, 0.5] });
  for (const [rx, rz] of [[-38, 6], [38, 10], [-34, -30], [36, -28]]) addRock(b, rx, 0, rz, 5.0, [0.56, 0.58, 0.56]);
  addWaterfall(b, 38, 0.2, 0, 5.0, 9, Math.PI / 2);
  world.particles.push({ count: 50, cx: 0, cy: 1.0, cz: 8, rx: 26, ry: 1.2, rz: 22, color: [1.3, 1.8, 2.3], size: 0.14, wander: 1.3, speed: 1.2 });
  world.fogDensity = 0.008;
  world.fogStart = 28;
}

function decorateGerudo(b, world, era) {
  // red sandstone canyon walls, bridge, waterfall into gorge, palm trees
  const sand = [0.82, 0.52, 0.32];
  for (let i = 0; i < 8; i++) {
    const z = -16 + i * 4.4;
    b.box('stone', -15 - (i % 2) * 2, 5.5, z, 5.5, 11 + (i % 3) * 3, 6, sand, { uvScale: 0.3 });
    b.box('stone', 15 + (i % 2) * 2, 5.5, z, 5.5, 11 + (i % 3) * 3, 6, sand, { uvScale: 0.3 });
  }
  addBridge(b, -7, 0, 7, 0, 0.3, 4.0, [0.58, 0.4, 0.22]);
  addWaterfall(b, 0, -8.5, -13, 5.0, 12, 0);
  for (let i = 0; i < 4; i++) addTorch(b, i < 2 ? -9 : 9, 0, i % 2 ? -6 : 6, 1.0);
  // palm trees
  for (const [px, pz] of [[12, 12], [-13, 14], [20, -10], [-20, -12]]) {
    b.cylinder('bark', px, 0, pz, 0.30, 0.18, 5.2, { seg: 8, col: [0.5, 0.38, 0.24] });
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      b.box('leaf', px + Math.cos(a) * 1.4, 5.4, pz + Math.sin(a) * 1.4, 2.6, 0.08, 0.5, [0.36, 0.66, 0.36], { yaw: -a });
    }
  }
  world.particles.push({ count: 40, cx: 0, cy: 2, cz: 0, rx: 18, ry: 3, rz: 14, color: [1.9, 1.3, 0.7], size: 0.14, wander: 1.3, speed: 1.2 });
  world.fogDensity = 0.011;
  world.fogStart = 18;
}

function decorateFortress(b, world, era) {
  const sand = [0.8, 0.62, 0.44];
  addCastleSpire(b, -12, 0, -15, 8, 14, sand);
  addCastleSpire(b, 12, 0, -15, 8, 14, sand);
  b.box('stone', 0, 4, -17, 30, 8, 3.4, sand, { uvScale: 0.3 });
  b.box('stone', -12, 3.5, 4, 4, 7, 18, sand);
  b.box('stone', 12, 3.5, 4, 4, 7, 18, sand);
  for (let i = 0; i < 4; i++) addTorch(b, -9 + i * 6, 0, -10, 1.1);
  for (let i = 0; i < 3; i++) b.box('white', -5 + i * 5, 6.2, -15.2, 1.4, 3.2, 0.1, i % 2 ? [1.6, 0.3, 0.35] : [0.35, 0.45, 1.8]);
  world.particles.push({ count: 30, cx: 0, cy: 2, cz: 0, rx: 18, ry: 3, rz: 16, color: [1.8, 1.3, 0.8], size: 0.12, wander: 1.2, speed: 1.0 });
  world.fogDensity = 0.006;
  world.fogStart = 28;
}

function decorateWasteland(b, world, era) {
  for (let i = 0; i < 7; i++) addRock(b, -20 + i * 7, 0, -10 + (i % 3) * 8, 3.2, [0.78, 0.6, 0.44]);
  addArch(b, 0, 0, -6, 3.0, 2.4, 1.4, [0.74, 0.58, 0.42], { tex: 'stone' });
  world.particles.push({ count: 110, cx: 0, cy: 2, cz: 0, rx: 26, ry: 5, rz: 14, color: [1.9, 1.5, 0.9], size: 0.45, wander: 3.0, speed: 1.6 });
  world.fogDensity = 0.018;
  world.fogStart = 15;
}

function decorateDesert(b, world, era) {
  // dunes + giant Spirit Temple colossus + oasis + palms
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.sphere('sand', Math.cos(a) * 36, -3, Math.sin(a) * 36, 14, 8, 14, { segU: 12, segV: 8, col: [0.9, 0.74, 0.46] });
  }
  addColossus(b, 0, 0, -24, 14, 0, [0.74, 0.62, 0.46]);
  addColossus(b, 14, 0, -20, 8, -0.3, [0.7, 0.58, 0.42]);
  for (const [px, pz] of [[14, 12], [16, 16], [-14, 14], [20, 8]]) {
    b.cylinder('bark', px, 0, pz, 0.30, 0.18, 5.6, { seg: 8, col: [0.5, 0.38, 0.24] });
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      b.box('leaf', px + Math.cos(a) * 1.5, 5.8, pz + Math.sin(a) * 1.5, 2.8, 0.08, 0.55, [0.36, 0.66, 0.36], { yaw: -a });
    }
  }
  addProp(b, 'warp', 0, 0, 6, 0, 0);
  world.particles.push({ count: 50, cx: 0, cy: 2, cz: 0, rx: 20, ry: 4, rz: 20, color: [1.8, 1.5, 1.0], size: 0.16, wander: 1.6, speed: 1.0 });
  world.fogDensity = 0.012;
  world.fogStart = 22;
}

// ================================================================ 12 DUNGEONS
const DUNGEON_THEMES = {
  21: { name: 'Deku Tree', floor: 'wood', wall: 'bark', wallCol: [0.4, 0.3, 0.2], glow: [0.45, 1.9, 0.8], accent: [0.45, 0.7, 0.4], boss: 'gohma', bossCol: [0.45, 1.9, 0.8] },
  22: { name: 'Dodongo', floor: 'stone', wall: 'stone', wallCol: [0.42, 0.32, 0.3], glow: [2.2, 0.7, 0.2], accent: [2.2, 0.7, 0.2], boss: 'dodongo', bossCol: [2.2, 0.7, 0.2] },
  23: { name: 'Jabu-Jabu', floor: 'marble', wall: 'stone', wallCol: [0.36, 0.45, 0.66], glow: [0.5, 1.8, 2.6], accent: [0.5, 1.8, 2.6], boss: 'keese', bossCol: [0.5, 1.8, 2.6] },
  24: { name: 'Ice Cavern', floor: 'ice', wall: 'ice', wallCol: [0.74, 0.88, 1.0], glow: [1.0, 1.9, 2.6], accent: [1.0, 1.9, 2.6], boss: 'keese', bossCol: [1.0, 1.9, 2.6] },
  25: { name: 'Bottom of the Well', floor: 'stone', wall: 'stone', wallCol: [0.3, 0.28, 0.34], glow: [1.6, 0.35, 0.5], accent: [1.6, 0.35, 0.5], boss: 'stalfos', bossCol: [1.6, 0.35, 0.5] },
  26: { name: 'Forest Temple', floor: 'stone', wall: 'stone', wallCol: [0.36, 0.44, 0.34], glow: [0.5, 1.8, 0.7], accent: [0.5, 1.8, 0.7], boss: 'stalfos', bossCol: [0.5, 1.8, 0.7] },
  27: { name: 'Fire Temple', floor: 'stone', wall: 'stone', wallCol: [0.44, 0.3, 0.28], glow: [2.4, 0.8, 0.2], accent: [2.4, 0.8, 0.2], boss: 'lizalfos', bossCol: [2.4, 0.8, 0.2] },
  28: { name: 'Water Temple', floor: 'marble', wall: 'stone', wallCol: [0.34, 0.48, 0.62], glow: [0.5, 1.4, 2.4], accent: [0.5, 1.4, 2.4], boss: 'dark_link', bossCol: [0.5, 1.4, 2.4] },
  29: { name: 'Shadow Temple', floor: 'stone', wall: 'stone', wallCol: [0.26, 0.22, 0.28], glow: [1.8, 0.4, 0.6], accent: [1.8, 0.4, 0.6], boss: 'stalfos', bossCol: [1.8, 0.4, 0.6] },
  30: { name: 'Spirit Temple', floor: 'sand', wall: 'stone', wallCol: [0.76, 0.62, 0.46], glow: [2.2, 1.2, 0.4], accent: [2.2, 1.2, 0.4], boss: 'iron_knuckle', bossCol: [2.2, 1.2, 0.4] },
  31: { name: 'Training Ground', floor: 'stone', wall: 'stone', wallCol: [0.68, 0.56, 0.42], glow: [2.0, 1.2, 0.4], accent: [2.0, 1.2, 0.4], boss: 'lizalfos', bossCol: [2.0, 1.2, 0.4] },
  32: { name: "Ganon's Castle", floor: 'stone', wall: 'stone', wallCol: [0.24, 0.2, 0.28], glow: [2.4, 0.6, 0.4], accent: [2.4, 0.6, 0.4], boss: 'ganondorf', bossCol: [2.4, 0.6, 0.4] },
};

function decorateDungeon(b, world, zoneId, era) {
  const th = DUNGEON_THEMES[zoneId] || DUNGEON_THEMES[21];
  const half = 13.5;
  const ceil = 7.4;
  // floor + surrounding walls + vault ceiling
  b.quad(th.floor, [-half, 0, -half], [-half, 0, half], [half, 0, half], [half, 0, -half], [0.84, 0.82, 0.8], { uvScale: 0.25 });
  b.quad(th.floor, [-half, ceil, half], [-half, ceil, -half], [half, ceil, -half], [half, ceil, half], [0.2, 0.18, 0.16], { uvScale: 0.18 });
  for (const [cx, cz, sx, sz] of [[0, -half, half * 2, 0.6], [0, half, half * 2, 0.6], [-half, 0, 0.6, half * 2], [half, 0, 0.6, half * 2]]) {
    b.box(th.wall === 'bark' ? 'bark' : th.wall, cx, ceil / 2, cz, sx, ceil, sz, th.wallCol, { uvScale: 0.3 });
  }
  // architectural colonnade + torches
  for (const [px, pz] of [[-7.5, -5.5], [7.5, -5.5], [-7.5, 5.5], [7.5, 5.5], [-5.0, 0], [5.0, 0]]) {
    addPillar(b, px, 0, pz, 6.6, 0.62, th.wallCol, th.wall === 'ice' ? 'ice' : 'stone');
    addTorch(b, px + (px < 0 ? 0.9 : -0.9), 0.6, pz, 1.0);
  }
  addTorch(b, -11.6, 0.8, -10.6, 1.1);
  addTorch(b, 11.6, 0.8, -10.6, 1.1);
  // glowing floor emblem / central altar
  b.cylinder('white', 0, 0.03, 0, 2.6, 2.6, 0.05, { seg: 20, col: th.accent });
  addAltar(b, 0, 0, 0, 2.2, [0.82, 0.8, 0.76]);
  // themed centerpiece
  if (zoneId === 21) {
    addTree(b, 0, -8, 2.6, 9, { leaf: [0.42, 0.7, 0.36], trunk: [0.36, 0.26, 0.17] });
    for (let i = 0; i < 6; i++) b.cylinder('bark', -8 + i * 3.2, 0, 8.6, 0.5, 0.2, 3.4 + (i % 2), { seg: 7, col: [0.34, 0.25, 0.16] });
  } else if (zoneId === 22) {
    for (let i = 0; i < 2; i++) b.cylinder('lava', -4 + i * 8, 0.04, 5, 2.4, 2.0, 0.06, { seg: 14, col: [2.0, 0.7, 0.2] });
    b.sphere('stone', 0, 1.4, -8, 4.2, 3.4, 2.4, { segU: 14, segV: 9, col: [0.66, 0.6, 0.52] });
    for (const side of [-1, 1]) b.sphere('white', side * 1.5, 1.8, -6.1, 0.45, 0.55, 0.2, [2.2, 1.4, 0.5], { segU: 8, segV: 6 });
  } else if (zoneId === 24) {
    for (let i = 0; i < 8; i++) b.cylinder('ice', -7 + i * 2, 0, -7.5 + (i % 3) * 0.8, 0.7, 0.05, 4.5 + (i % 4) * 1.6, { seg: 7, col: [0.84, 0.95, 1.0] });
  } else if (zoneId === 27) {
    b.cylinder('lava', 0, 0.03, -6, 5.0, 4.4, 0.06, { seg: 16, col: [2.2, 0.7, 0.2] });
    for (const side of [-1, 1]) b.box('metal', side * 4, 2.6, -6, 0.12, 5.0, 0.12, [0.35, 0.32, 0.3]);
  } else if (zoneId === 28) {
    world.waters.push({ minX: -8, maxX: 8, minZ: 2, maxZ: 9, y: 0.05, kind: 'water', tint: [0.26, 0.58, 0.82], tile: 0.35 });
    for (const [px, pz] of [[-4.5, 5.5], [4.5, 5.5]]) addPillar(b, px, 0, pz, 5.5, 0.55, [0.66, 0.78, 0.86], 'marble');
  } else if (zoneId === 29) {
    for (let i = 0; i < 6; i++) b.sphere('white', -7 + i * 2.6, 1.2 + (i % 2) * 1.4, -8.5, 0.42, 0.5, 0.4, [0.78, 0.76, 0.7], { segU: 8, segV: 6 });
  } else if (zoneId === 30) {
    addColossus(b, 0, 0, -8.5, 8.5, 0, [0.76, 0.62, 0.46]);
  } else if (zoneId === 32) {
    b.cylinder('lava', 0, 0.03, -5, 6.0, 5.2, 0.06, { seg: 18, col: [2.4, 0.6, 0.4] });
    addCastleSpire(b, 0, 0, -8, 3.4, 7, [0.26, 0.22, 0.3]);
  }
  // boss silhouette at far end (weak-point readability)
  addEnemy(b, th.boss, 0, 0.4, -9.0, Math.PI, 0);
  // enemies + props from the zone actors table
  world.particles.push({ count: 45, cx: 0, cy: 2.0, cz: 0, rx: 9, ry: 3, rz: 9, color: [th.glow[0], th.glow[1], th.glow[2]], size: 0.16, rise: 0.5, wander: 1.0, speed: 1.1 });
  world.fogDensity = 0.012;
  world.fogStart = 12;
  world.dungeonGlow = th.glow;
}

// ================================================================ MAIN
export function buildZoneWorld(builder, zoneId, era, data) {
  const b = builder;
  const world = { waters: [], particles: [], fogDensity: 0.016, fogStart: 14 };
  const meta = data.meta[zoneId] || data.meta[0];
  const isDungeon = zoneId >= 21 && zoneId <= 32;
  if (isDungeon) {
    decorateDungeon(b, world, zoneId, era);
    buildZoneActors(b, zoneId, era, data, 0);
    return world;
  }
  const minX = meta.min_x_dm / 10, maxX = meta.max_x_dm / 10;
  const minZ = meta.min_z_dm / 10, maxZ = meta.max_z_dm / 10;
  const FLOOR_OVERRIDE = {
    5: { tex: 'cobble', col: [0.72, 0.74, 0.78] },
    6: { tex: 'marble', col: [0.84, 0.8, 0.72] },
    9: { tex: 'stone', col: [0.38, 0.42, 0.38] },
    10: { tex: 'stone', col: [0.44, 0.38, 0.36] },
    12: { tex: 'stone', col: [0.34, 0.28, 0.3] },
    16: { tex: 'grass', col: [0.4, 0.68, 0.42] },
    17: { tex: 'sand', col: [0.82, 0.6, 0.42] },
    18: { tex: 'sand', col: [0.8, 0.62, 0.44] },
    19: { tex: 'sand', col: [0.84, 0.7, 0.46] },
    20: { tex: 'sand', col: [0.87, 0.73, 0.48] },
  };
  const ov = FLOOR_OVERRIDE[zoneId];
  const floorCol = ov ? ov.col : rgbFromU32(meta.floor_rgba);
  const floorTex = ov ? ov.tex : (PAT_TEX[meta.floor_pat] || 'grass');
  const pad = zoneId === 3 ? 44 : (zoneId === 5 || zoneId === 8 || zoneId === 4 || zoneId === 16 || zoneId === 20 || zoneId === 17 || zoneId === 18 ? 18 : 14);
  groundQuad(b, floorTex, minX - pad, minZ - pad, maxX + pad, maxZ + pad, 0, [floorCol[0] * 1.02, floorCol[1] * 1.02, floorCol[2] * 1.02], floorTex === 'grass' ? 0.11 : 0.18);
  // slabs: dirt roads, terraces, temporary platforms
  for (const s of data.slabs || []) {
    if (s.zone_id !== zoneId) continue;
    if (s.era_mask === 'ERA_MASK_ADULT' && era !== 1) continue;
    if (s.era_mask === 'ERA_MASK_CHILD' && era !== 0) continue;
    if (!condOk(s.cond_id, era)) continue;
    const x0 = s.min_x_dm / 10, x1 = s.max_x_dm / 10, z0 = s.min_z_dm / 10, z1 = s.max_z_dm / 10;
    const y = s.y0_dm / 10 + 0.035;
    const col = rgbFromU32(s.rgba);
    slabQuad(b, s.pat, x0, z0, x1, z1, y, col, s.pat === 'PAT_SAND' ? 0.3 : 0.25);
    // thicken raised terraces
    if (y > 0.6) b.box(PAT_TEX[s.pat] || 'stone', (x0 + x1) / 2, y - 0.4, (z0 + z1) / 2, x1 - x0, 0.8, z1 - z0, col, { uvScale: 0.3 });
  }
  // waters / lava from Blood zone tables
  for (const w of data.waters || []) {
    if (w.zone_id !== zoneId) continue;
    if (w.era_mask === 'ERA_MASK_ADULT' && era !== 1) continue;
    if (w.era_mask === 'ERA_MASK_CHILD' && era !== 0) continue;
    if (!condOk(w.cond_id, era)) continue;
    const lava = w.kind === 'VOL_LAVA';
    const wcol = rgbFromU32(w.rgba);
    let wy = w.surf_y_dm / 10;
    if (wy > -0.6 && wy < 0.12) wy = 0.22;
    world.waters.push({
      minX: w.min_x_dm / 10, maxX: w.max_x_dm / 10, minZ: w.min_z_dm / 10, maxZ: w.max_z_dm / 10,
      y: wy,
      kind: lava ? 'lava' : 'water',
      tint: lava ? [1.0, 0.45, 0.1] : (w.kind === 'VOL_QUICKSAND' ? [0.72, 0.58, 0.34] : [0.16, 0.5, 0.76]),
      tile: 0.3,
    });
  }
  // structures table
  for (const s of data.structs || []) {
    if (s.zone_id !== zoneId) continue;
    if (!eraOk(s.era_mask, era)) continue;
    if (!condOk(s.cond_id, era)) continue;
    addStruct(b, s, zoneId, era);
  }
  // actors table (NPCs, enemies, chests, gods)
  buildZoneActors(b, zoneId, era, data, 0);
  // hand-authored hub landmarks
  switch (zoneId) {
    case 0: decorateKokiri(b, world); break;
    case 1: decorateLostWoods(b, world, era); break;
    case 2: decorateSfm(b, world, era); break;
    case 3: decorateField(b, world, era); break;
    case 4: decorateRanch(b, world, era); break;
    case 5: decorateMarket(b, world, era); break;
    case 6: decorateTemple(b, world, era); break;
    case 7: decorateCastleExterior(b, world, era); break;
    case 8: decorateKakariko(b, world, era); break;
    case 9: decorateGraveyard(b, world, era); break;
    case 10: decorateDeathMountain(b, world, era); break;
    case 11: decorateGoronCity(b, world, era); break;
    case 12: decorateCrater(b, world, era); break;
    case 13: decorateZoraRiver(b, world, era); break;
    case 14: decorateZoraDomain(b, world, era); break;
    case 15: decorateZoraFountain(b, world, era); break;
    case 16: decorateLakeHylia(b, world, era); break;
    case 17: decorateGerudo(b, world, era); break;
    case 18: decorateFortress(b, world, era); break;
    case 19: decorateWasteland(b, world, era); break;
    case 20: decorateDesert(b, world, era); break;
    default: break;
  }
  return world;
}
