import crypto from 'node:crypto';
import { ABI, OCARINA_NOTE_LIST } from './constants.mjs';

/**
 * Validates 48 kHz f32 PCM stream including OpenGame qa-without-ears.md gates:
 * finiteness, true-peak headroom, zero sustained clip runs (>= 64 samples at |s|>=0.99),
 * DC blocker, cross-frame 800-sample seam click continuity, and phone-speaker band energy.
 */
export function validatePcm(pcm, sampleRate = ABI.AUDIO_RATE) {
  const count = pcm.length;
  let nanCount = 0;
  let infCount = 0;
  let outOfRangeCount = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let peakAbs = 0;
  let maxStepDelta = 0;
  let seamClickMax = 0;
  let curClipRun = 0;
  let maxClippedRun = 0;
  let prev = 0;

  for (let i = 0; i < count; i++) {
    const s = pcm[i];
    if (Number.isNaN(s)) {
      nanCount++;
      curClipRun = 0;
      continue;
    }
    if (!Number.isFinite(s)) {
      infCount++;
      curClipRun = 0;
      continue;
    }
    const a = Math.abs(s);
    if (a > 1.0001) outOfRangeCount++;
    if (a >= 0.99) {
      curClipRun++;
      if (curClipRun > maxClippedRun) maxClippedRun = curClipRun;
    } else {
      curClipRun = 0;
    }
    if (s < min) min = s;
    if (s > max) max = s;
    if (a > peakAbs) peakAbs = a;
    sum += s;
    sumSq += s * s;
    if (i > 0) {
      const d = Math.abs(s - prev);
      if (d > maxStepDelta) maxStepDelta = d;
      if (i % ABI.AUDIO_SPF === 0 && d > seamClickMax) {
        seamClickMax = d;
      }
    }
    prev = s;
  }

  const validCount = count - nanCount - infCount;
  const dcOffset = validCount > 0 ? sum / validCount : 0;
  const rms = validCount > 0 ? Math.sqrt(sumSq / validCount) : 0;
  let acSumSq = 0;
  for (let i = 0; i < count; i++) {
    const s = pcm[i];
    if (Number.isFinite(s)) {
      const d = s - dcOffset;
      acSumSq += d * d;
    }
  }
  const acRms = validCount > 0 ? Math.sqrt(acSumSq / validCount) : 0;

  // Phone/laptop speaker band audibility (200 Hz - 6 kHz) via continuous HPF+LPF bandpass RMS
  let phoneSpeakerBandEnergy = 0;
  if (validCount >= 32) {
    const dt = 1.0 / sampleRate;
    const rcHp = 1.0 / (2 * Math.PI * 200.0);
    const alphaHp = rcHp / (rcHp + dt);
    const rcLp = 1.0 / (2 * Math.PI * 6000.0);
    const alphaLp = dt / (rcLp + dt);
    let prevX = 0;
    let yHp = 0;
    let yLp = 0;
    let bandSumSq = 0;
    for (let i = 0; i < count; i++) {
      const x = Number.isFinite(pcm[i]) ? pcm[i] : 0;
      yHp = alphaHp * (yHp + x - prevX);
      prevX = x;
      yLp = yLp + alphaLp * (yHp - yLp);
      bandSumSq += yLp * yLp;
    }
    phoneSpeakerBandEnergy = Math.sqrt(bandSumSq / validCount);
  }

  return {
    count,
    allFinite: nanCount === 0 && infCount === 0,
    inRange: nanCount === 0 && infCount === 0 && outOfRangeCount === 0,
    headroomClean: peakAbs <= 0.98 && maxClippedRun < 64,
    nanCount,
    infCount,
    outOfRangeCount,
    min: validCount > 0 ? min : 0,
    max: validCount > 0 ? max : 0,
    dcOffset,
    rms,
    acRms,
    peakAbs,
    maxClippedRun,
    maxStepDelta,
    seamClickMax,
    phoneSpeakerBandEnergy,
  };
}

export function sha256Pcm(pcm) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function concatPcm(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function diffPcmRms(pcmA, pcmB) {
  const n = Math.min(pcmA.length, pcmB.length);
  if (n === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = pcmA[i] - pcmB[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / n);
}

export function zeroCrossingFreqHz(pcm, sampleRate = ABI.AUDIO_RATE) {
  if (pcm.length < 4) return 0;
  let mean = 0;
  for (let i = 0; i < pcm.length; i++) mean += pcm[i];
  mean /= pcm.length;

  let crossings = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  let prev = pcm[0] - mean;
  for (let i = 1; i < pcm.length; i++) {
    const cur = pcm[i] - mean;
    if (prev <= 0 && cur > 0) {
      if (firstIdx < 0) firstIdx = i;
      lastIdx = i;
      crossings++;
    }
    prev = cur;
  }
  if (crossings < 2 || lastIdx <= firstIdx) return 0;
  const periods = crossings - 1;
  return (periods * sampleRate) / (lastIdx - firstIdx);
}

export function goertzelMagnitude(pcm, targetHz, sampleRate = ABI.AUDIO_RATE, { hannWindow = true } = {}) {
  const n = pcm.length;
  if (n === 0) return 0;
  const omega = (2 * Math.PI * targetHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  const denom = n > 1 ? n - 1 : 1;

  for (let i = 0; i < n; i++) {
    const w = hannWindow ? 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom)) : 1.0;
    s0 = pcm[i] * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
  const mag = Math.sqrt(power);
  return hannWindow ? (4 * mag) / n : (2 * mag) / n;
}

export function detectOcarinaNote(pcm, sampleRate = ABI.AUDIO_RATE) {
  const energies = OCARINA_NOTE_LIST.map((note) => ({
    note: note.written,
    id: note.id,
    hz: note.hz,
    mag: goertzelMagnitude(pcm, note.hz, sampleRate, { hannWindow: true }),
  }));
  const sorted = [...energies].sort((a, b) => b.mag - a.mag);
  const best = sorted[0];
  const second = sorted[1];
  return {
    bestNote: best.note,
    bestId: best.id,
    bestHz: best.hz,
    bestMag: best.mag,
    secondMag: second.mag,
    dominanceRatio: second.mag > 1e-9 ? best.mag / second.mag : Infinity,
    energies,
  };
}

export function estimatePeakFreqHz(
  pcm,
  minHz = 450,
  maxHz = 1400,
  stepHz = 1.0,
  sampleRate = ABI.AUDIO_RATE,
) {
  let peakHz = minHz;
  let peakMag = -1;
  for (let hz = minHz; hz <= maxHz + 1e-6; hz += stepHz) {
    const mag = goertzelMagnitude(pcm, hz, sampleRate, { hannWindow: true });
    if (mag > peakMag) {
      peakMag = mag;
      peakHz = hz;
    }
  }
  return { peakHz, peakMag };
}

export function spectralCentroidHz(pcm, sampleRate = ABI.AUDIO_RATE) {
  const bins = [110, 146.8, 196, 220, 261.6, 329.6, 392, 440, 523.3, 587.3, 698.5, 880, 1046.5, 1318.5, 1760];
  let weighted = 0;
  let total = 0;
  for (const hz of bins) {
    const m = goertzelMagnitude(pcm, hz, sampleRate, { hannWindow: true });
    weighted += hz * m;
    total += m;
  }
  return total > 1e-9 ? weighted / total : 0;
}
