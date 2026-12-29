import { ABI } from './constants.mjs';

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) {
    c = (c & 1) !== 0 ? (0xEDB88320 ^ (c >>> 1)) >>> 0 : (c >>> 1) >>> 0;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function getCrc32Table() {
  return CRC32_TABLE;
}

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

export function readU16LE(buf, off) {
  return (buf[off] | (buf[off + 1] << 8)) >>> 0;
}

export function readU32LE(buf, off) {
  return (
    (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0
  );
}

export function writeU16LE(buf, off, val) {
  buf[off] = val & 0xFF;
  buf[off + 1] = (val >>> 8) & 0xFF;
}

export function writeU32LE(buf, off, val) {
  buf[off] = val & 0xFF;
  buf[off + 1] = (val >>> 8) & 0xFF;
  buf[off + 2] = (val >>> 16) & 0xFF;
  buf[off + 3] = (val >>> 24) & 0xFF;
}

export function sealSramEnvelope(buf) {
  if (buf.byteLength !== ABI.SRAM_BYTES) {
    throw new Error(`sealSramEnvelope requires 4096 bytes, got ${buf.byteLength}`);
  }
  const out = new Uint8Array(buf);
  const sum = crc32(out, 0, ABI.SRAM_CRC_OFFSET);
  writeU32LE(out, ABI.SRAM_CRC_OFFSET, sum);
  return out;
}

export function verifySramEnvelope(buf) {
  const errors = [];
  if (!(buf instanceof Uint8Array)) {
    return { ok: false, errors: ['Expected Uint8Array'] };
  }
  if (buf.byteLength !== ABI.SRAM_BYTES) {
    return {
      ok: false,
      errors: [`Expected ${ABI.SRAM_BYTES} bytes, got ${buf.byteLength}`],
    };
  }
  const magic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  const version = readU16LE(buf, 4);
  const globalFlags = readU16LE(buf, 6);
  const activeSlot = buf[8];
  const storedCrc = readU32LE(buf, ABI.SRAM_CRC_OFFSET);
  const computedCrc = crc32(buf, 0, ABI.SRAM_CRC_OFFSET);

  if (magic !== ABI.SRAM_MAGIC) {
    errors.push(`Invalid magic "${magic}" (expected "${ABI.SRAM_MAGIC}")`);
  }
  if (version !== ABI.SRAM_VERSION) {
    errors.push(`Invalid version ${version} (expected ${ABI.SRAM_VERSION})`);
  }
  if (storedCrc !== computedCrc) {
    errors.push(
      `CRC32 mismatch: stored=0x${storedCrc.toString(16).padStart(8, '0')} computed=0x${computedCrc.toString(16).padStart(8, '0')}`,
    );
  }
  return {
    ok: errors.length === 0,
    errors,
    magic,
    version,
    globalFlags,
    activeSlot,
    storedCrc,
    computedCrc,
  };
}

export function flipBit(buf, byteOff, bit = 0) {
  const out = new Uint8Array(buf);
  out[byteOff] ^= 1 << (bit & 7);
  return out;
}

export function corruptMagic(buf, magic = 'ZBLD', { resign = false } = {}) {
  const out = new Uint8Array(buf);
  for (let i = 0; i < 4; i++) {
    out[i] = magic.charCodeAt(i) & 0xFF;
  }
  return resign ? sealSramEnvelope(out) : out;
}

export function corruptVersion(buf, ver = 2, { resign = true } = {}) {
  const out = new Uint8Array(buf);
  writeU16LE(out, 4, ver);
  return resign ? sealSramEnvelope(out) : out;
}

export function corruptCrcOnly(buf) {
  return flipBit(buf, ABI.SRAM_CRC_OFFSET + 3, 0);
}

export function truncateSram(buf, newLen = 4095) {
  return new Uint8Array(buf.subarray(0, newLen));
}

export function oversizeSram(buf, newLen = 4097) {
  const out = new Uint8Array(newLen);
  out.set(buf.subarray(0, Math.min(buf.byteLength, newLen)));
  return out;
}

export function bytesEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sliceSlot(buf, slotIndex) {
  if (slotIndex < 0 || slotIndex >= ABI.SRAM_SLOT_COUNT) {
    throw new RangeError(`slotIndex must be 0..2, got ${slotIndex}`);
  }
  const start = ABI.SRAM_SLOT_OFFSETS[slotIndex];
  const end = ABI.SRAM_SLOT_OFFSETS[slotIndex + 1];
  return buf.subarray(start, end);
}
