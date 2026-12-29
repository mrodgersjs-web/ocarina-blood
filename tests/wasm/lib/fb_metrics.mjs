import crypto from 'node:crypto';
import { ABI } from './constants.mjs';

export const REGIONS = Object.freeze({
  SKY_BAND: Object.freeze({ x: 0, y: 0, w: 320, h: 48 }),
  LETTERBOX_TOP: Object.freeze({ x: 0, y: 0, w: 320, h: 18 }),
  LETTERBOX_BOTTOM: Object.freeze({ x: 0, y: 222, w: 320, h: 18 }),
  HUD_HEARTS: Object.freeze({ x: 0, y: 0, w: 120, h: 44 }),
  HUD_BUTTONS: Object.freeze({ x: 200, y: 0, w: 120, h: 64 }),
  HUD_RUPEES: Object.freeze({ x: 0, y: 196, w: 100, h: 44 }),
  HUD_MINIMAP: Object.freeze({ x: 256, y: 188, w: 64, h: 52 }),
  OCARINA_STAFF: Object.freeze({ x: 24, y: 164, w: 272, h: 62 }),
  SCENE_CENTER: Object.freeze({ x: 40, y: 40, w: 240, h: 140 }),
  VIEWPORT_3D: Object.freeze({ x: 0, y: 24, w: 320, h: 192 }),
  TERRAIN_LOWER: Object.freeze({ x: 0, y: 150, w: 320, h: 60 }),
  BOSS_BAR: Object.freeze({ x: 48, y: 200, w: 224, h: 32 }),
});

export function sha256Rgba(rgba) {
  return crypto.createHash('sha256').update(rgba).digest('hex');
}

export function fnv1a32(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.byteLength; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Full 320x240 RGBA8888 analyzer incorporating OpenGame retro-3d-stylized,
 * retro-cel-shaded (proof.mjs), lighting, and scene-audit metrics:
 * BT.709 p50/p95 luma, crushedBlackRatio, nearWhiteRatio, meanChroma,
 * edgesRatio, flatRatio, and 12-bin hue histogram.
 */
export function analyzeFrame(rgba, { capUnique = 4096 } = {}) {
  const n = ABI.FB_PIXELS;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  let sumL2 = 0;
  let sumChroma = 0;
  let opaqueCount = 0;
  let crushedBlackCount = 0;
  let nearWhiteCount = 0;
  let edgeCount = 0;
  let flatCount = 0;
  let pairCount = 0;
  const lumaHist = new Uint32Array(256);
  const hueBins = new Uint32Array(12);
  const unique = new Set();
  let capped = false;

  for (let row = 0; row < ABI.FB_HEIGHT; row++) {
    let prevL = -1;
    for (let col = 0; col < ABI.FB_WIDTH; col++) {
      const i = (row * ABI.FB_WIDTH + col) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const a = rgba[i + 3];
      if (a === 255) opaqueCount++;
      sumR += r;
      sumG += g;
      sumB += b;
      // BT.709 luma
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lBin = Math.min(255, Math.max(0, Math.round(luma)));
      lumaHist[lBin]++;
      sumL += luma;
      sumL2 += luma * luma;

      const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
      if (maxC < 20) crushedBlackCount++;
      if (minC >= 250) nearWhiteCount++;
      const delta = maxC - minC;
      sumChroma += delta / 255.0;
      if (delta >= 20) {
        let hue;
        if (maxC === r) {
          hue = ((g - b) / delta) % 6;
        } else if (maxC === g) {
          hue = (b - r) / delta + 2;
        } else {
          hue = (r - g) / delta + 4;
        }
        hue *= 60;
        if (hue < 0) hue += 360;
        hueBins[Math.min(11, Math.floor(hue / 30))]++;
      }

      if (prevL >= 0) {
        const dl = Math.abs(luma - prevL);
        pairCount++;
        if (dl >= 37) edgeCount++;
        else if (dl < 5) flatCount++;
      }
      prevL = luma;

      if (!capped) {
        unique.add((r << 16) | (g << 8) | b);
        if (unique.size >= capUnique) capped = true;
      }
    }
  }

  // Compute exact p50 and p95 from 256-bin BT.709 luma histogram
  let cum = 0;
  let p50Luma = 0;
  let p95Luma = 0;
  const t50 = n * 0.5;
  const t95 = n * 0.95;
  let got50 = false;
  let got95 = false;
  for (let v = 0; v < 256; v++) {
    cum += lumaHist[v];
    if (!got50 && cum >= t50) {
      p50Luma = v;
      got50 = true;
    }
    if (!got95 && cum >= t95) {
      p95Luma = v;
      got95 = true;
      break;
    }
  }

  let hueBinCount = 0;
  for (let h = 0; h < 12; h++) {
    if (hueBins[h] >= 25) hueBinCount++;
  }

  const meanR = sumR / n;
  const meanG = sumG / n;
  const meanB = sumB / n;
  const meanLuma = sumL / n;
  const varianceLuma = Math.max(0, sumL2 / n - meanLuma * meanLuma);
  const stdevLuma = Math.sqrt(varianceLuma);

  return {
    width: ABI.FB_WIDTH,
    height: ABI.FB_HEIGHT,
    sha256: sha256Rgba(rgba),
    meanR,
    meanG,
    meanB,
    meanLuma,
    p50Luma,
    p95Luma,
    varianceLuma,
    stdevLuma,
    crushedBlackRatio: crushedBlackCount / n,
    nearWhiteRatio: nearWhiteCount / n,
    meanChroma: sumChroma / n,
    edgesRatio: pairCount > 0 ? edgeCount / pairCount : 0,
    flatRatio: pairCount > 0 ? flatCount / pairCount : 0,
    hueBinCount,
    uniqueColors: unique.size,
    uniqueColorsCapped: capped,
    opaqueCount,
    allOpaque: opaqueCount === n,
    opaqueRatio: opaqueCount / n,
    isSolidBlank: unique.size <= 1 || stdevLuma < 0.01,
  };
}

/**
 * OpenGame scene-audit stepped-clock A-B-A motion flicker detector.
 * Masks out screen-fixed HUD corners so reticle/HUD changes never masquerade as 3D z-fighting.
 */
export function measureSteppedFlicker(
  frames,
  maskRects = [
    REGIONS.HUD_HEARTS,
    REGIONS.HUD_BUTTONS,
    REGIONS.HUD_RUPEES,
    REGIONS.HUD_MINIMAP,
  ],
) {
  if (frames.length < 3) {
    return { spikePixels: 0, examinedPixels: 0, spikeRatio: 0 };
  }
  let spikePixels = 0;
  let examinedPixels = 0;

  const isMasked = (x, y) => {
    for (const r of maskRects) {
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true;
    }
    return false;
  };

  for (let t = 2; t < frames.length; t++) {
    const f0 = frames[t - 2];
    const f1 = frames[t - 1];
    const f2 = frames[t];
    for (let y = 0; y < ABI.FB_HEIGHT; y++) {
      for (let x = 0; x < ABI.FB_WIDTH; x++) {
        if (isMasked(x, y)) continue;
        examinedPixels++;
        const o = (y * ABI.FB_WIDTH + x) * 4;
        const d02 = Math.max(
          Math.abs(f2[o] - f0[o]),
          Math.abs(f2[o + 1] - f0[o + 1]),
          Math.abs(f2[o + 2] - f0[o + 2]),
        );
        const d12 = Math.max(
          Math.abs(f2[o] - f1[o]),
          Math.abs(f2[o + 1] - f1[o + 1]),
          Math.abs(f2[o + 2] - f1[o + 2]),
        );
        if (d02 <= 6 && d12 >= 32) {
          spikePixels++;
        }
      }
    }
  }
  return {
    spikePixels,
    examinedPixels,
    spikeRatio: examinedPixels > 0 ? spikePixels / examinedPixels : 0,
  };
}

/**
 * OpenGame accessibility photosensitive flash step detector.
 * Measures max normalized frame-to-frame BT.709 mean luma step (|dL| / 255).
 */
export function measureMaxFlashStep(frames) {
  if (frames.length < 2) return 0;
  const meanLumaOf = (rgba) => {
    let s = 0;
    for (let i = 0; i < rgba.byteLength; i += 4) {
      s += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    }
    return s / ABI.FB_PIXELS;
  };
  let maxStep = 0;
  let prev = meanLumaOf(frames[0]);
  for (let i = 1; i < frames.length; i++) {
    const cur = meanLumaOf(frames[i]);
    const step = Math.abs(cur - prev) / 255.0;
    if (step > maxStep) maxStep = step;
    prev = cur;
  }
  return maxStep;
}

export function analyzeRegion(rgba, rect, { capUnique = 2048 } = {}) {
  const { x, y, w, h } = rect;
  const total = w * h;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  let sumL2 = 0;
  let darkCount = 0;
  let brightCount = 0;
  let redDominant = 0;
  let greenDominant = 0;
  let blueDominant = 0;
  let yellowDominant = 0;
  let whiteCount = 0;
  let adjacentDiffCount = 0;
  const unique = new Set();

  for (let row = y; row < y + h; row++) {
    let prevR = -1;
    let prevG = -1;
    let prevB = -1;
    for (let col = x; col < x + w; col++) {
      const off = (row * ABI.FB_WIDTH + col) * 4;
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumL += luma;
      sumL2 += luma * luma;
      if (r <= 16 && g <= 16 && b <= 16) darkCount++;
      if (luma >= 200) brightCount++;
      if (r >= 140 && r > g + 45 && r > b + 45) redDominant++;
      if (g >= 120 && g > r + 35 && g > b + 35) greenDominant++;
      if (b >= 120 && b > r + 35 && b > g + 25) blueDominant++;
      if (r >= 150 && g >= 140 && b <= 90) yellowDominant++;
      if (r >= 220 && g >= 220 && b >= 220) whiteCount++;
      if (prevR >= 0) {
        if (Math.abs(r - prevR) + Math.abs(g - prevG) + Math.abs(b - prevB) >= 12) {
          adjacentDiffCount++;
        }
      }
      prevR = r;
      prevG = g;
      prevB = b;
      if (unique.size < capUnique) {
        unique.add((r << 16) | (g << 8) | b);
      }
    }
  }

  const meanR = sumR / total;
  const meanG = sumG / total;
  const meanB = sumB / total;
  const meanLuma = sumL / total;
  const stdevLuma = Math.sqrt(Math.max(0, sumL2 / total - meanLuma * meanLuma));

  return {
    total,
    meanR,
    meanG,
    meanB,
    meanLuma,
    stdevLuma,
    uniqueColors: unique.size,
    darkPixelRatio: darkCount / total,
    brightPixelRatio: brightCount / total,
    redDominant,
    greenDominant,
    blueDominant,
    yellowDominant,
    whiteCount,
    adjacentDiffCount,
  };
}

export function frameDelta(rgbaA, rgbaB, channelThreshold = 4, rect = null) {
  let changedPixels = 0;
  let totalPixels = 0;
  let sumAbsDiff = 0;
  let maxAbsDiff = 0;
  let identical = true;

  const x0 = rect ? rect.x : 0;
  const y0 = rect ? rect.y : 0;
  const x1 = rect ? rect.x + rect.w : ABI.FB_WIDTH;
  const y1 = rect ? rect.y + rect.h : ABI.FB_HEIGHT;

  for (let row = y0; row < y1; row++) {
    for (let col = x0; col < x1; col++) {
      const off = (row * ABI.FB_WIDTH + col) * 4;
      const dr = Math.abs(rgbaA[off] - rgbaB[off]);
      const dg = Math.abs(rgbaA[off + 1] - rgbaB[off + 1]);
      const db = Math.abs(rgbaA[off + 2] - rgbaB[off + 2]);
      const da = Math.abs(rgbaA[off + 3] - rgbaB[off + 3]);
      const m = Math.max(dr, dg, db, da);
      if (m > 0) identical = false;
      if (m > maxAbsDiff) maxAbsDiff = m;
      if (dr >= channelThreshold || dg >= channelThreshold || db >= channelThreshold) {
        changedPixels++;
      }
      sumAbsDiff += (dr + dg + db) / 3;
      totalPixels++;
    }
  }

  return {
    changedPixels,
    totalPixels,
    changedPct: (changedPixels / totalPixels) * 100,
    meanAbsDiff: sumAbsDiff / totalPixels,
    maxAbsDiff,
    identical,
  };
}
