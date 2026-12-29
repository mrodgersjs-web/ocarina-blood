"""Pure-stdlib 4096B 'OOTB' v1 IEEE CRC32 verifier + PIL Retina/Icon PNG & capture manifest auditor."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import struct
import zlib
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image, ImageStat

SRAM_LEN = 4096
SRAM_MAGIC = b"OOTB"
SRAM_VERSION = 1
SRAM_CRC_OFFSET = 4092


def ieee_crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


def verify_sram_bytes(raw: bytes) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    if len(raw) != SRAM_LEN:
        return False, [f"Expected {SRAM_LEN} bytes, got {len(raw)}"], {}
    magic = raw[0:4]
    version = struct.unpack_from("<H", raw, 4)[0]
    stored_crc = struct.unpack_from("<I", raw, SRAM_CRC_OFFSET)[0]
    computed_crc = ieee_crc32(raw[:SRAM_CRC_OFFSET])

    if magic != SRAM_MAGIC:
        errors.append(f"Invalid magic {magic!r} (expected {SRAM_MAGIC!r})")
    if version != SRAM_VERSION:
        errors.append(f"Invalid version {version} (expected {SRAM_VERSION})")
    if stored_crc != computed_crc:
        errors.append(
            f"CRC32 mismatch: stored=0x{stored_crc:08x} computed=0x{computed_crc:08x}"
        )
    meta = {
        "magic": magic.decode("ascii", errors="replace"),
        "version": version,
        "stored_crc": stored_crc,
        "computed_crc": computed_crc,
        "sha256": hashlib.sha256(raw).hexdigest(),
    }
    return len(errors) == 0, errors, meta


def decode_sram_b64(b64_str: str) -> bytes:
    return base64.b64decode(b64_str, validate=True)


def encode_sram_b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def flip_sram_bit(raw: bytes, byte_offset: int, bit: int = 0) -> bytes:
    arr = bytearray(raw)
    arr[byte_offset] ^= 1 << (bit & 7)
    return bytes(arr)


def analyze_png_bytes(png_bytes: bytes) -> Dict[str, Any]:
    with Image.open(io.BytesIO(png_bytes)) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        stat = ImageStat.Stat(rgb)
        max_stddev = max(stat.stddev)
        # BT.709 mean luma
        mean_luma = 0.2126 * stat.mean[0] + 0.7152 * stat.mean[1] + 0.0722 * stat.mean[2]
        # Downsample large Retina captures for fast exact unique color lower bound
        sample = rgb.resize((160, 120)) if (w > 320 or h > 320) else rgb
        colors = sample.getcolors(maxcolors=4096)
        unique_colors = 4096 if colors is None else len(colors)
        return {
            "width": w,
            "height": h,
            "mean_luma": round(mean_luma, 2),
            "max_stddev": round(max_stddev, 2),
            "unique_colors": unique_colors,
        }


def verify_canvas_png_bytes(png_bytes: bytes) -> Dict[str, Any]:
    stats = analyze_png_bytes(png_bytes)
    assert stats["unique_colors"] >= 8, (
        f"Canvas frame appears blank/degenerate: unique_colors={stats['unique_colors']} (< 8)"
    )
    assert stats["max_stddev"] > 4.0, (
        f"Canvas frame variance too low: max_stddev={stats['max_stddev']} (<= 4.0)"
    )
    assert stats["mean_luma"] >= 2.0, (
        f"Canvas frame quarantined as near-black: mean_luma={stats['mean_luma']} (< 2.0)"
    )
    return stats


def verify_retina_screenshot(
    png_bytes: bytes,
    css_w: int,
    css_h: int,
    dpr: float,
    *,
    label: str = "retina",
) -> Dict[str, Any]:
    stats = analyze_png_bytes(png_bytes)
    expected_w = round(css_w * dpr)
    expected_h = round(css_h * dpr)
    assert abs(stats["width"] - expected_w) <= 1, (
        f"{label}: PNG width {stats['width']} != round({css_w}*{dpr})={expected_w} (±1)"
    )
    assert abs(stats["height"] - expected_h) <= 1, (
        f"{label}: PNG height {stats['height']} != round({css_h}*{dpr})={expected_h} (±1)"
    )
    assert stats["unique_colors"] >= 8, (
        f"{label}: Retina screenshot quarantined — unique_colors={stats['unique_colors']} < 8"
    )
    assert stats["max_stddev"] > 4.0, (
        f"{label}: Retina screenshot quarantined — max_stddev={stats['max_stddev']} <= 4.0"
    )
    assert stats["mean_luma"] >= 2.0, (
        f"{label}: Retina screenshot quarantined — near-black mean_luma={stats['mean_luma']} < 2.0"
    )
    return stats


def verify_pwa_icon_png(png_bytes: bytes, expected_size: int, *, label: str = "icon") -> Dict[str, Any]:
    stats = analyze_png_bytes(png_bytes)
    assert stats["width"] == expected_size and stats["height"] == expected_size, (
        f"{label}: expected {expected_size}x{expected_size} PNG, got {stats['width']}x{stats['height']}"
    )
    assert stats["unique_colors"] >= 4 and stats["max_stddev"] > 2.0, (
        f"{label}: PWA icon PNG appears blank/solid ({stats})"
    )
    return stats


def file_sha256(path: Path) -> str:
    if not path.is_file():
        return ""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_capture_manifest(
    artifacts_dir: Path,
    web_dir: Path,
    captures: List[Dict[str, Any]],
) -> Path:
    """Writes OpenGame capture_manifest.json stamped with build SHA-256 receipts & epistemic tags."""
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "schema": "ocarina-capture-manifest-v1",
        "epistemic": {
            "mobile_execution": "EMULATED",
            "audio_review": "MEASURED_ONLY_NO_HUMAN_LISTENER",
            "motion_review": "STILLS_AND_STEPPED_ONLY",
        },
        "build_receipt": {
            "wasm_sha256": file_sha256(web_dir / "ocarina.wasm"),
            "index_sha256": file_sha256(web_dir / "index.html"),
            "manifest_sha256": file_sha256(web_dir / "manifest.webmanifest"),
            "sw_sha256": file_sha256(web_dir / "sw.js"),
        },
        "captures": captures,
    }
    out_path = artifacts_dir / "capture_manifest.json"
    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return out_path
