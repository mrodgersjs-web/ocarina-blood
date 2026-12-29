/* Procedural clean-room texture generator for the WebGL2 renderer.
 * Every texture is painted into an offscreen canvas, then uploaded with mipmaps
 * and anisotropic filtering — no external image assets are loaded.
 */

import { mulberry32 } from './gl-math.js';

const TEX_SIZE = 256;

function periodicNoise(x, y, fx, fy, seed) {
  // Sum of a few periodic sines -> seamlessly tileable value field in [0,1].
  let v = 0;
  const phases = [0.7, 2.3, 4.1, 5.9];
  for (let i = 0; i < 4; i++) {
    v += Math.sin((x * fx + phases[i]) + Math.sin(y * fy + phases[(i + 1) % 4]) * 1.7) * 0.25;
  }
  return v * 0.5 + 0.5;
}

function paintGrass(ctx, S, rand) {
  ctx.fillStyle = '#3f8f3a';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const x = rand() * S, y = rand() * S;
    const shade = rand();
    ctx.fillStyle = shade < 0.45 ? '#2f7a30' : shade < 0.8 ? '#59a642' : '#86c955';
    ctx.globalAlpha = 0.35 + rand() * 0.4;
    const h = 3 + rand() * 6;
    ctx.fillRect(x, y, 1.4, h);
    if (y + h > S) ctx.fillRect(x, y - S, 1.4, h);
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 180; i++) {
    const x = rand() * S, y = rand() * S;
    ctx.fillStyle = rand() < 0.5 ? '#e6e26a' : '#f4f0b0';
    ctx.beginPath(); ctx.arc(x, y, 1.1, 0, Math.PI * 2); ctx.fill();
  }
}

function paintDirt(ctx, S, rand) {
  ctx.fillStyle = '#8a6236';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 3200; i++) {
    const x = rand() * S, y = rand() * S;
    ctx.fillStyle = rand() < 0.5 ? '#6f4b28' : '#a57745';
    ctx.globalAlpha = 0.3 + rand() * 0.35;
    ctx.fillRect(x, y, 2 + rand() * 3, 1 + rand() * 2);
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rand() < 0.5 ? '#b8b2a4' : '#5a4630';
    ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 1 + rand() * 2.2, 0, Math.PI * 2); ctx.fill();
  }
}

function paintStone(ctx, S, rand) {
  ctx.fillStyle = '#7d838a';
  ctx.fillRect(0, 0, S, S);
  const rows = 4;
  for (let r = 0; r < rows; r++) {
    const y = (r * S) / rows;
    const offset = (r % 2) * (S / 4);
    for (let c = 0; c < 4; c++) {
      const x = (c * S) / 4 + offset;
      const v = rand();
      ctx.fillStyle = v < 0.5 ? '#8b9198' : '#6d747c';
      ctx.fillRect(x + 1, y + 1, S / 4 - 2, S / rows - 2);
      ctx.fillRect(x + 1 - S, y + 1, S / 4 - 2, S / rows - 2);
    }
  }
  ctx.strokeStyle = '#4c525a';
  ctx.lineWidth = 2;
  for (let r = 0; r <= rows; r++) {
    ctx.beginPath(); ctx.moveTo(0, (r * S) / rows); ctx.lineTo(S, (r * S) / rows); ctx.stroke();
  }
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rand() < 0.5 ? '#9aa1a8' : '#5f666e';
    ctx.globalAlpha = 0.25;
    ctx.fillRect(rand() * S, rand() * S, 2, 2);
  }
  ctx.globalAlpha = 1;
  // moss flecks
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = '#5a8b4a';
    ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 1 + rand() * 2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function paintCobble(ctx, S, rand) {
  ctx.fillStyle = '#5e6468';
  ctx.fillRect(0, 0, S, S);
  const n = 7;
  const cell = S / n;
  for (let gy = 0; gy < n; gy++) {
    for (let gx = 0; gx < n + 1; gx++) {
      const cx = gx * cell + (gy % 2) * cell * 0.5;
      const cy = gy * cell;
      const rr = cell * (0.38 + rand() * 0.08);
      const base = 95 + Math.floor(rand() * 45);
      ctx.fillStyle = `rgb(${base},${base - 2},${base - 6})`;
      ctx.beginPath(); ctx.ellipse(cx, cy, rr, rr * 0.72, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath(); ctx.ellipse(cx - rr * 0.25, cy - rr * 0.28, rr * 0.4, rr * 0.25, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function paintWood(ctx, S, rand) {
  ctx.fillStyle = '#9a6d40';
  ctx.fillRect(0, 0, S, S);
  const planks = 6;
  for (let i = 0; i < planks; i++) {
    const y = (i * S) / planks;
    const base = 120 + Math.floor(rand() * 50);
    ctx.fillStyle = `rgb(${base},${Math.floor(base * 0.68)},${Math.floor(base * 0.42)})`;
    ctx.fillRect(0, y + 1, S, S / planks - 2);
    ctx.strokeStyle = 'rgba(45,28,14,0.55)';
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 7; k++) {
      const yy = y + 5 + rand() * (S / planks - 10);
      ctx.beginPath(); ctx.moveTo(0, yy);
      for (let x = 0; x <= S; x += 16) ctx.lineTo(x, yy + Math.sin(x * 0.05 + k) * 2.2);
      ctx.stroke();
    }
    ctx.fillStyle = '#3c2513';
    ctx.fillRect(0, y, S, 2);
  }
  for (let i = 0; i < 5; i++) {
    const cy = (i + 0.5) * S / planks;
    ctx.fillStyle = 'rgba(60,35,18,0.6)';
    ctx.beginPath(); ctx.ellipse(rand() * S, cy, 8, 4, 0, 0, Math.PI * 2); ctx.fill();
  }
}

function paintBark(ctx, S, rand) {
  ctx.fillStyle = '#5a3f26';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) {
    const x = rand() * S;
    ctx.fillStyle = rand() < 0.5 ? '#3c2817' : '#6f5134';
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= S; y += 16) ctx.lineTo(x + Math.sin(y * 0.08 + i) * 7, y);
    ctx.lineWidth = 6 + rand() * 8;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 250; i++) {
    ctx.fillStyle = rand() < 0.4 ? '#7f9e55' : '#2d1e10';
    ctx.globalAlpha = 0.4;
    ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 2 + rand() * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function paintThatch(ctx, S, rand) {
  ctx.fillStyle = '#b08a45';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = rand() * S, y = rand() * S;
    ctx.strokeStyle = rand() < 0.5 ? '#d4b05c' : '#8d6a30';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 4, y + 10 + rand() * 14); ctx.stroke();
    if (y > S - 24) { ctx.beginPath(); ctx.moveTo(x, y - S); ctx.lineTo(x + 4, y - S + 12); ctx.stroke(); }
  }
  ctx.fillStyle = 'rgba(70,48,18,0.45)';
  for (let i = 0; i < 6; i++) ctx.fillRect(0, i * S / 6, S, 3);
}

function paintRoof(ctx, S, rand) {
  ctx.fillStyle = '#8a3d2f';
  ctx.fillRect(0, 0, S, S);
  const rows = 8, cols = 8;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c * S) / cols + (r % 2) * (S / cols / 2);
      const y = (r * S) / rows;
      const v = rand();
      ctx.fillStyle = v < 0.5 ? '#a04a38' : '#7a3226';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + S / cols, y);
      ctx.lineTo(x + S / cols, y + S / rows - 2);
      ctx.arc(x + S / cols / 2, y + S / rows, S / cols / 2 - 1, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(x + S / cols / 2, y, 2, 2);
    }
  }
}

function paintMarble(ctx, S, rand) {
  ctx.fillStyle = '#dcd5c4';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = `rgba(${120 + Math.floor(rand() * 40)},${110 + Math.floor(rand() * 40)},${95 + Math.floor(rand() * 40)},0.4)`;
    ctx.lineWidth = 1 + rand() * 2;
    ctx.beginPath();
    let x = rand() * S, y = rand() * S;
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rand() - 0.5) * 50; y += (rand() - 0.5) * 50;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(140,130,110,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, S, S);
  ctx.beginPath(); ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S); ctx.stroke();
}

function paintStainedGlass(ctx, S, rand) {
  const colors = ['#c22a3a', '#2a58c8', '#e8b53a', '#3a9a5a', '#7a3ea1', '#28b6c8', '#e47a2a'];
  ctx.fillStyle = '#141018';
  ctx.fillRect(0, 0, S, S);
  const cols = 6, rows = 8;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c * S) / cols + 2, y = (r * S) / rows + 2;
      const w = S / cols - 4, h = S / rows - 4;
      const col = colors[(r * 3 + c * 5 + Math.floor(rand() * 3)) % colors.length];
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.55 + rand() * 0.4;
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w / 2, y + h);
      ctx.lineTo(x, y + h / 2);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // central triforce-like diamond motif
  ctx.fillStyle = '#f6d64a';
  const cx = S / 2, cy = S / 2;
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + k * (Math.PI * 2 / 3);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34);
    ctx.lineTo(cx + Math.cos(a + Math.PI * 0.66) * 34, cy + Math.sin(a + Math.PI * 0.66) * 34);
    ctx.lineTo(cx, cy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#18121c'; ctx.lineWidth = 4;
  for (let c = 0; c <= cols; c++) { ctx.beginPath(); ctx.moveTo((c * S) / cols, 0); ctx.lineTo((c * S) / cols, S); ctx.stroke(); }
  for (let r = 0; r <= rows; r++) { ctx.beginPath(); ctx.moveTo(0, (r * S) / rows); ctx.lineTo(S, (r * S) / rows); ctx.stroke(); }
}

function paintLeaf(ctx, S, rand) {
  ctx.fillStyle = '#2f7a30';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = rand() * S, y = rand() * S;
    ctx.fillStyle = rand() < 0.4 ? '#4aa83e' : rand() < 0.7 ? '#1f5c28' : '#7ac255';
    ctx.globalAlpha = 0.5;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rand() * Math.PI);
    ctx.beginPath(); ctx.ellipse(0, 0, 6 + rand() * 6, 2.5 + rand() * 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function paintLava(ctx, S, rand) {
  ctx.fillStyle = '#1a0a08';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 1600; i++) {
    const x = rand() * S, y = rand() * S;
    const v = periodicNoise(x, y, 0.08, 0.08, 3);
    if (v > 0.42) {
      ctx.fillStyle = v > 0.7 ? '#ffb02e' : v > 0.55 ? '#e85218' : '#9c1c0c';
      ctx.globalAlpha = 0.5;
      ctx.fillRect(x, y, 4, 4);
    }
  }
  ctx.globalAlpha = 1;
}

function paintIce(ctx, S, rand) {
  ctx.fillStyle = '#cfeaff';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = `rgba(${100 + Math.floor(rand() * 60)},${160 + Math.floor(rand() * 50)},230,0.6)`;
    ctx.lineWidth = 1 + rand() * 2;
    ctx.beginPath();
    let x = rand() * S, y = rand() * S;
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) { x += (rand() - 0.5) * 70; y += (rand() - 0.5) * 70; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let i = 0; i < 40; i++) { ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 1.5, 0, Math.PI * 2); ctx.fill(); }
}

function paintSand(ctx, S, rand) {
  ctx.fillStyle = '#d6b871';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = rand() < 0.5 ? '#c4a45f' : '#e8cf8c';
    ctx.globalAlpha = 0.3;
    ctx.fillRect(rand() * S, rand() * S, 2, 1);
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 12; i++) {
    const y = rand() * S;
    ctx.strokeStyle = 'rgba(160,130,70,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x <= S; x += 8) ctx.lineTo(x, y + Math.sin(x * 0.06 + i) * 4);
    ctx.stroke();
  }
}

function paintMetal(ctx, S, rand) {
  ctx.fillStyle = '#8d949c';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 120; i++) {
    const y = rand() * S;
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(40,44,50,0.25)';
    ctx.fillRect(0, y, S, 1 + rand() * 2);
  }
  ctx.fillStyle = '#6c737c';
  for (let i = 0; i < 80; i++) ctx.beginPath(), ctx.arc(rand() * S, rand() * S, 1.2, 0, Math.PI * 2), ctx.fill();
}

function paintWater(ctx, S) {
  // Normal map generated from a sum of periodic wave heights.
  const img = ctx.createImageData(S, S);
  const h = new Float32Array(S * S);
  const waves = [
    [3, 1, 0.0, 0.30], [1, 3, 1.3, 0.22], [5, 2, 2.7, 0.14],
    [2, 5, 4.1, 0.12], [7, 3, 0.6, 0.08], [4, 7, 3.3, 0.07],
  ];
  const TAU = Math.PI * 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (const [fx, fy, ph, amp] of waves) {
        v += Math.sin((x / S) * fx * TAU + (y / S) * fy * TAU + ph) * amp;
      }
      v += Math.sin((x / S) * 11 * TAU + (y / S) * 6 * TAU) * 0.05;
      h[y * S + x] = v;
    }
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const hl = h[y * S + ((x + S - 1) % S)];
      const hr = h[y * S + ((x + 1) % S)];
      const hu = h[((y + S - 1) % S) * S + x];
      const hd = h[((y + 1) % S) * S + x];
      const nx = (hl - hr) * 2.2;
      const ny = (hu - hd) * 2.2;
      const nz = 1.0;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * S + x) * 4;
      img.data[i] = Math.round(((nx / l) * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round(((ny / l) * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round(((nz / l) * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function paintWhite(ctx, S) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
}

export const TEXTURE_PAINTERS = {
  grass: paintGrass,
  dirt: paintDirt,
  stone: paintStone,
  cobble: paintCobble,
  wood: paintWood,
  bark: paintBark,
  thatch: paintThatch,
  roof: paintRoof,
  marble: paintMarble,
  stained: paintStainedGlass,
  leaf: paintLeaf,
  lava: paintLava,
  ice: paintIce,
  sand: paintSand,
  metal: paintMetal,
  water: paintWater,
  white: paintWhite,
};

export function createProceduralTextures(gl) {
  const textures = {};
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = aniso ? gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
  let seed = 0x5151;
  for (const [name, painter] of Object.entries(TEXTURE_PAINTERS)) {
    const canvas = document.createElement('canvas');
    canvas.width = TEX_SIZE;
    canvas.height = TEX_SIZE;
    const ctx = canvas.getContext('2d');
    painter(ctx, TEX_SIZE, mulberry32(seed++ * 7919));
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
    textures[name] = tex;
  }
  return textures;
}
