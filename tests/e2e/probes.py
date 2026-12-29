"""All 11 Opaque-Box Browser Probe Groups + OpenGame §8 Mobile/Scene/Audio/Capture Checks."""
from __future__ import annotations

import base64
import json
import math
import re
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

from playwright.sync_api import Page

from .browser_harness import ProfileSpec
from .sram_png import (
    verify_canvas_png_bytes,
    verify_pwa_icon_png,
    verify_retina_screenshot,
    verify_sram_bytes,
)
from .subpath_server import SubpathServer

# Locked Contract #5 Selectors (PROJECT.md §5)
CORE_MOBILE_CONTROLS = (
    "#stick-zone",
    "#btn-z",
    "#btn-z-mode",
    "#btn-l",
    "#btn-r",
    "#btn-a",
    "#btn-b",
    "#btn-start",
    "#btn-c-up",
    "#btn-c-down",
    "#btn-c-left",
    "#btn-c-right",
    "#btn-mute",
    "#btn-quicksave",
    "#btn-song-sheet",
)

OCARINA_PAD_BUTTONS = (
    "#btn-oca-d4",
    "#btn-oca-f4",
    "#btn-oca-a4",
    "#btn-oca-b4",
    "#btn-oca-d5",
    "#btn-oca-flat",
    "#btn-oca-sharp",
    "#btn-oca-exit",
)

# Helper JS snippet to call method or read property on window.__ocarinaDebug
_CALL_DBG_JS = """
(name) => {
  const d = window.__ocarinaDebug;
  if (!d) throw new Error('window.__ocarinaDebug is missing');
  const v = d[name];
  if (typeof v === 'function') return v.call(d);
  if (v !== undefined) return v;
  throw new Error('window.__ocarinaDebug.' + name + ' is undefined');
}
"""


def call_debug(page: Page, name: str) -> Any:
    return page.evaluate(_CALL_DBG_JS, name)


def wait_ready(page: Page, timeout_ms: int = 8000) -> None:
    page.wait_for_function(
        "() => window.__ocarinaDebug && (typeof window.__ocarinaDebug.isReady === 'function' ? window.__ocarinaDebug.isReady() : !!window.__ocarinaDebug.isReady)",
        timeout=timeout_ms,
    )


def assert_debug_readonly(page: Page) -> None:
    """OpenGame stability: ensure __ocarinaDebug exposes no state-mutating cheat setters."""
    bad = page.evaluate(
        """() => {
          const d = window.__ocarinaDebug;
          if (!d) return ['MISSING'];
          const forbidden = ['setHp', 'setZone', 'setEra', 'grantItem', 'teleport', 'setGodMode', 'cheat', 'setSongs'];
          return Object.keys(d).filter(k => forbidden.includes(k));
        }"""
    )
    assert not bad, f"window.__ocarinaDebug exposes forbidden state-mutating hooks: {bad}"


def ensure_control_accessible(page: Page, selector: str) -> None:
    """Clicks #btn-menu ONLY if target Contract #5 control is inside a collapsed menu drawer."""
    vis = page.evaluate(
        """(sel) => {
          const el = document.querySelector(sel);
          if (!el) return { exists: false, visible: false };
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return { exists: true, visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 };
        }""",
        selector,
    )
    assert vis["exists"], f"Required Contract #5 element missing from DOM: {selector}"
    if not vis["visible"]:
        menu = page.locator("#btn-menu")
        if menu.count() > 0 and menu.first.is_visible():
            menu.first.click()
            page.wait_for_timeout(80)


def tel_get(tel: Any, snake: str, camel: str, idx: int) -> Any:
    """Reads a canonical Contract #4 telemetry field from snake_case dict, camelCase dict, or 20-word list."""
    if isinstance(tel, dict):
        if snake in tel:
            return tel[snake]
        if camel in tel:
            return tel[camel]
        if "words" in tel and isinstance(tel["words"], (list, tuple)) and len(tel["words"]) > idx:
            return tel["words"][idx]
        raise KeyError(f"Telemetry dict missing {snake!r}/{camel!r}: keys={sorted(tel.keys())}")
    return tel[idx]


def boot_web_to_playing(page: Page, *, is_touch: bool = True) -> Dict[str, Any]:
    """Drives Title -> FileSelect (-> Name Entry if empty slot) -> Playing via real user gestures."""
    wait_ready(page)
    file_step = 0
    for step in range(10):
        tel = call_debug(page, "getTelemetry")
        mode = int(tel_get(tel, "mode", "mode", 0))
        if mode == 2:
            return tel
        if mode == 0:
            btn = page.locator("#btn-start")
            if btn.count() > 0 and btn.first.is_visible():
                if is_touch:
                    btn.first.tap()
                else:
                    btn.first.click()
            else:
                page.keyboard.press("Enter" if step % 2 == 0 else "Space")
        else:
            # File Select (mode 1): empty slot requires A (open Name Entry) -> START (confirm) -> A (play);
            # pre-existing slot enters Playing on A immediately.
            sel = "#btn-a" if (file_step % 2 == 0) else "#btn-start"
            btn = page.locator(sel)
            if btn.count() > 0 and btn.first.is_visible():
                if is_touch:
                    btn.first.tap()
                else:
                    btn.first.click()
            else:
                page.keyboard.press("Enter" if (file_step % 2 == 0) else "Space")
            file_step += 1
        page.wait_for_timeout(90)
    tel = call_debug(page, "getTelemetry")
    mode = int(tel_get(tel, "mode", "mode", 0))
    assert mode == 2, f"Failed to reach PLAYING mode (2) through real menu gestures; got mode={mode}"
    return tel


def tap_or_click(page: Page, selector: str, *, is_touch: bool = True) -> None:
    loc = page.locator(selector)
    assert loc.count() > 0, f"Selector not found: {selector}"
    if is_touch:
        loc.first.tap()
    else:
        loc.first.click()


def enter_web_ocarina_mode(page: Page, *, is_touch: bool = True) -> Dict[str, Any]:
    """Enters Ocarina Mode strictly through public UI/keyboard controls (#btn-ocarina D-UP / #btn-c-left / Digit1)."""
    tel = call_debug(page, "getTelemetry")
    if int(tel_get(tel, "ocarina_active", "ocarinaActive", 16)) == 1:
        return tel
    if is_touch:
        for sel in ("#btn-ocarina", "#btn-c-left"):
            btn = page.locator(sel)
            if btn.count() > 0 and btn.first.is_visible():
                btn.first.tap()
                page.wait_for_timeout(100)
                tel = call_debug(page, "getTelemetry")
                if int(tel_get(tel, "ocarina_active", "ocarinaActive", 16)) == 1:
                    return tel
    else:
        for key in ("Digit1", "KeyQ", "ArrowLeft"):
            page.keyboard.press(key)
            page.wait_for_timeout(100)
            tel = call_debug(page, "getTelemetry")
            if int(tel_get(tel, "ocarina_active", "ocarinaActive", 16)) == 1:
                return tel
    tel = call_debug(page, "getTelemetry")
    oca = int(tel_get(tel, "ocarina_active", "ocarinaActive", 16))
    assert oca == 1, f"Failed to enter Ocarina Mode (ocarina_active={oca})"
    return tel


# =============================================================================
# Probe Group 1: Canvas 320x240, 4:3, pixelated, non-blank PIL check
# =============================================================================
def probe_canvas_render(page: Page) -> Dict[str, Any]:
    info = page.evaluate(
        """() => {
          const c = document.getElementById('game-canvas');
          if (!c) return null;
          const r = c.getBoundingClientRect();
          const cs = getComputedStyle(c);
          return {
            width: c.width,
            height: c.height,
            rectW: r.width,
            rectH: r.height,
            imageRendering: cs.imageRendering,
            dataUrl: c.toDataURL('image/png'),
          };
        }"""
    )
    assert info is not None, "#game-canvas missing"
    assert info["width"] == 320 and info["height"] == 240, (
        f"#game-canvas backing buffer must be 320x240, got {info['width']}x{info['height']}"
    )
    assert info["rectW"] >= 240 and info["rectH"] >= 180, (
        f"#game-canvas rendered too small: {info['rectW']:.1f}x{info['rectH']:.1f}"
    )
    aspect = info["rectW"] / info["rectH"]
    assert abs(aspect - (4.0 / 3.0)) <= 0.03, (
        f"#game-canvas CSS aspect ratio {aspect:.4f} violates 4:3 (1.333 +/- 0.03)"
    )
    allowed_ir = {"pixelated", "crisp-edges", "-webkit-optimize-contrast"}
    assert info["imageRendering"] in allowed_ir, (
        f"#game-canvas image-rendering must be pixelated/crisp-edges, got {info['imageRendering']!r}"
    )
    prefix = "data:image/png;base64,"
    assert info["dataUrl"].startswith(prefix), "canvas.toDataURL did not return PNG data URL"
    png_bytes = base64.b64decode(info["dataUrl"][len(prefix) :])
    pil_stats = verify_canvas_png_bytes(png_bytes)
    return {**info, "pil": pil_stats}


# =============================================================================
# Probe Group 2: Responsive 100dvh Layout, >= 44x44 Targets (incl. ::after),
# Zero Overlap, OpenGame iOS backdrop-filter ban, DOM Text-Clip & Zero Residue
# =============================================================================
def probe_layout_and_targets(
    page: Page,
    selectors: tuple[str, ...] = CORE_MOBILE_CONTROLS,
    *,
    check_targets: bool = True,
    check_no_blur: bool = True,
    check_text_clip: bool = True,
) -> Dict[str, Any]:
    res = page.evaluate(
        """({ selectors, checkNoBlur, checkTextClip }) => {
          const doc = document.documentElement;
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const canvas = document.getElementById('game-canvas');
          const cRect = canvas ? canvas.getBoundingClientRect() : null;
          const metaVp = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';

          function intersectArea(a, b, tol = 1.0) {
            const x1 = Math.max(a.left, b.left);
            const y1 = Math.max(a.top, b.top);
            const x2 = Math.min(a.right, b.right);
            const y2 = Math.min(a.bottom, b.bottom);
            const w = x2 - x1 - tol;
            const h = y2 - y1 - tol;
            return (w > 0 && h > 0) ? w * h : 0;
          }

          function effectiveRect(el) {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const after = getComputedStyle(el, '::after');
            let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
            if (after && after.content && after.content !== 'none' && after.position === 'absolute') {
              const bL = parseFloat(cs.borderLeftWidth) || 0;
              const bT = parseFloat(cs.borderTopWidth) || 0;
              const aL = r.left + bL + (parseFloat(after.left) || 0);
              const aT = r.top + bT + (parseFloat(after.top) || 0);
              const aW = parseFloat(after.width) || 0;
              const aH = parseFloat(after.height) || 0;
              if (aW > 0 && aH > 0) {
                left = Math.min(left, aL);
                top = Math.min(top, aT);
                right = Math.max(right, aL + aW);
                bottom = Math.max(bottom, aT + aH);
              }
            }
            return {
              visual: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
              hit: { left, top, right, bottom, width: right - left, height: bottom - top },
            };
          }

          const controls = [];
          const missing = [];
          const smallTargets = [];
          const canvasOverlaps = [];
          const offscreen = [];
          const textClips = [];

          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (!el) { missing.push(sel); continue; }
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const boxes = effectiveRect(el);
            if (boxes.visual.width <= 0 || boxes.visual.height <= 0) continue;
            controls.push({ sel, ...boxes });
            if (boxes.hit.width < 43.5 || boxes.hit.height < 43.5) {
              smallTargets.push(`${sel}(${boxes.hit.width.toFixed(1)}x${boxes.hit.height.toFixed(1)})`);
            }
            if (boxes.visual.left < -1 || boxes.visual.top < -1 || boxes.visual.right > vw + 1 || boxes.visual.bottom > vh + 1) {
              offscreen.push(`${sel}(l=${boxes.visual.left.toFixed(1)},t=${boxes.visual.top.toFixed(1)},r=${boxes.visual.right.toFixed(1)},b=${boxes.visual.bottom.toFixed(1)} vs ${vw}x${vh})`);
            }
            if (cRect && intersectArea(cRect, boxes.visual, 1.0) > 0) {
              canvasOverlaps.push(sel);
            }
            if (checkTextClip && el.textContent && el.textContent.trim().length > 0) {
              if (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2) {
                textClips.push(`${sel}(scroll=${el.scrollWidth}x${el.scrollHeight} > client=${el.clientWidth}x${el.clientHeight})`);
              }
            }
          }

          const siblingOverlaps = [];
          for (let i = 0; i < controls.length; i++) {
            for (let j = i + 1; j < controls.length; j++) {
              const a = controls[i], b = controls[j];
              if (intersectArea(a.visual, b.visual, 1.0) > 0) {
                siblingOverlaps.push(`${a.sel}<->${b.sel}`);
              }
            }
          }

          // OpenGame mobile rule: NO backdrop-filter: blur() over #game-canvas on iOS!
          const blurViolations = [];
          if (checkNoBlur && cRect) {
            for (const el of document.querySelectorAll('*')) {
              const cs = getComputedStyle(el);
              if (cs.display === 'none' || cs.visibility === 'hidden') continue;
              const bf = cs.backdropFilter || 'none';
              const wbf = cs.webkitBackdropFilter || 'none';
              if ((bf !== 'none' && bf.includes('blur')) || (wbf !== 'none' && wbf.includes('blur'))) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && intersectArea(cRect, r, 0) > 0) {
                  blurViolations.push(`${el.tagName}#${el.id || ''}(${bf}/${wbf})`);
                }
              }
            }
          }

          // OpenGame front-end rule: zero starter residue text in visible DOM
          const visibleText = (document.body.innerText || '');
          const residueMatch = visibleText.match(/\\b(TODO|FIXME|lorem ipsum|undefined|NaN)\\b/i);

          return {
            vw, vh,
            scrollWidth: doc.scrollWidth,
            scrollHeight: doc.scrollHeight,
            metaVp,
            examinedCount: controls.length,
            missing,
            smallTargets,
            canvasOverlaps,
            siblingOverlaps,
            offscreen,
            textClips,
            blurViolations,
            starterResidue: residueMatch ? residueMatch[0] : null,
          };
        }""",
        {"selectors": list(selectors), "checkNoBlur": check_no_blur, "checkTextClip": check_text_clip},
    )

    assert res["scrollWidth"] <= res["vw"] + 1, (
        f"Horizontal viewport overflow: scrollWidth={res['scrollWidth']} > innerWidth={res['vw']}"
    )
    assert res["scrollHeight"] <= res["vh"] + 1, (
        f"Vertical 100dvh overflow: scrollHeight={res['scrollHeight']} > innerHeight={res['vh']}"
    )
    assert "viewport-fit=cover" in res["metaVp"], (
        f"<meta name='viewport'> must include viewport-fit=cover, got {res['metaVp']!r}"
    )
    assert not res["blurViolations"], (
        f"Forbidden backdrop-filter blur over #game-canvas (OpenGame iOS FPS guard): {res['blurViolations']}"
    )
    assert res["starterResidue"] is None, (
        f"Starter residue text leaked into visible DOM: {res['starterResidue']!r}"
    )
    if check_targets:
        assert res["examinedCount"] > 0, "Layout probe examined 0 visible controls!"
        assert not res["missing"], f"Missing required controls: {res['missing']}"
        assert not res["smallTargets"], f"Touch targets < 44x44 CSS px: {res['smallTargets']}"
        assert not res["canvasOverlaps"], f"Controls overlapping #game-canvas: {res['canvasOverlaps']}"
        assert not res["siblingOverlaps"], f"Sibling controls overlapping: {res['siblingOverlaps']}"
        assert not res["offscreen"], f"Controls clipped offscreen: {res['offscreen']}"
        assert not res["textClips"], f"Clipped text in HUD/controls: {res['textClips']}"
    return res


def probe_mobile_css_safety(page: Page) -> Dict[str, Any]:
    info = page.evaluate(
        """() => {
          const meta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
          const bodyCs = getComputedStyle(document.body);
          const canvasCs = getComputedStyle(document.getElementById('game-canvas'));
          const deckCs = getComputedStyle(document.getElementById('controller-deck'));
          const stickCs = getComputedStyle(document.getElementById('stick-zone'));
          return {
            meta,
            overscroll: bodyCs.overscrollBehavior || bodyCs.overscrollBehaviorY,
            canvasTouchAction: canvasCs.touchAction,
            deckTouchAction: deckCs.touchAction,
            stickTouchAction: stickCs.touchAction,
            deckUserSelect: deckCs.userSelect || deckCs.webkitUserSelect,
          };
        }"""
    )
    assert "viewport-fit=cover" in info["meta"]
    assert "none" in (info["overscroll"] or ""), f"body overscroll-behavior must be none, got {info['overscroll']!r}"
    assert info["canvasTouchAction"] == "none", f"#game-canvas touch-action must be none, got {info['canvasTouchAction']!r}"
    assert info["deckTouchAction"] == "none", f"#controller-deck touch-action must be none, got {info['deckTouchAction']!r}"
    assert info["stickTouchAction"] == "none", f"#stick-zone touch-action must be none, got {info['stickTouchAction']!r}"
    assert info["deckUserSelect"] == "none", f"#controller-deck user-select must be none, got {info['deckUserSelect']!r}"
    return info


# =============================================================================
# Probe Group 3: 360° Analog Stick Drag + Off-Canvas Release + Cancel Reset
# =============================================================================
def dispatch_stick_drag(page: Page, dx_frac: float, dy_frac: float, *, pointer_id: int = 1001, release: bool = True) -> Dict[str, Any]:
    return page.evaluate(
        """({ dxFrac, dyFrac, pid, doRelease }) => {
          const zone = document.getElementById('stick-zone');
          const puck = document.getElementById('stick-puck');
          const r = zone.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const rad = Math.min(r.width, r.height) / 2;
          const tx = cx + dxFrac * rad;
          const ty = cy + dyFrac * rad;

          zone.dispatchEvent(new PointerEvent('pointerdown', {
            pointerId: pid, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: cx, clientY: cy
          }));
          zone.dispatchEvent(new PointerEvent('pointermove', {
            pointerId: pid, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: tx, clientY: ty
          }));
          const input = window.__ocarinaDebug.getInputState();
          const puckTransform = getComputedStyle(puck).transform;
          if (doRelease) {
            window.dispatchEvent(new PointerEvent('pointerup', {
              pointerId: pid, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: tx, clientY: ty
            }));
          }
          return { input, puckTransform, tx, ty };
        }""",
        {"dxFrac": dx_frac, "dyFrac": dy_frac, "pid": pointer_id, "doRelease": release},
    )


def probe_analog_stick_full(page: Page) -> None:
    # 1. Deadzone (< 12%): (0.06, 0.0) -> exact (0, 0)
    dz = dispatch_stick_drag(page, 0.06, 0.0, release=True)
    assert dz["input"]["stickX"] == 0 and dz["input"]["stickY"] == 0, f"Deadzone failed: {dz['input']}"

    # 2. Cardinal Up (DOM -Y -> N64 +Y > 100!) & verify Link actually moves in telemetry (OpenGame rule!)
    t0 = call_debug(page, "getTelemetry")
    up = dispatch_stick_drag(page, 0.0, -1.2, release=False)
    assert up["input"]["stickY"] > 100, f"Up drag must yield N64 stickY > 100, got {up['input']}"
    assert up["puckTransform"] != "none", "#stick-puck must translate via GPU transform"
    page.wait_for_timeout(140)
    t1 = call_debug(page, "getTelemetry")
    # Release on window far outside #stick-zone (OpenGame off-canvas release check!)
    page.evaluate(
        """() => {
          window.dispatchEvent(new PointerEvent('pointerup', {
            pointerId: 1001, pointerType: 'touch', bubbles: true, cancelable: true, clientX: 5, clientY: 5
          }));
        }"""
    )
    after_up = call_debug(page, "getInputState")
    assert after_up["stickX"] == 0 and after_up["stickY"] == 0, f"Off-canvas pointerup left stuck stick: {after_up}"
    x0, z0 = int(tel_get(t0, "link_x_q8", "linkXQ8", 4)), int(tel_get(t0, "link_z_q8", "linkZQ8", 6))
    x1, z1 = int(tel_get(t1, "link_x_q8", "linkXQ8", 4)), int(tel_get(t1, "link_z_q8", "linkZQ8", 6))
    assert math.hypot(x1 - x0, z1 - z0) > 10, (
        f"Input must move player in WASM telemetry, not just CSS puck! ({x0},{z0}) -> ({x1},{z1})"
    )

    # 3. Down, Left, Right, and 45° Diagonal radial clamp <= 127
    dn = dispatch_stick_drag(page, 0.0, 1.2, release=True)
    assert dn["input"]["stickY"] < -100, f"Down drag must yield stickY < -100, got {dn['input']}"
    rt = dispatch_stick_drag(page, 1.2, 0.0, release=True)
    assert rt["input"]["stickX"] > 100, f"Right drag must yield stickX > 100, got {rt['input']}"
    lt = dispatch_stick_drag(page, -1.2, 0.0, release=True)
    assert lt["input"]["stickX"] < -100, f"Left drag must yield stickX < -100, got {lt['input']}"

    diag = dispatch_stick_drag(page, 1.5, -1.5, release=True)
    mag = math.hypot(diag["input"]["stickX"], diag["input"]["stickY"])
    assert mag <= 127.5, f"Diagonal stick exceeded unit circle clamp (127): {diag['input']} (mag={mag:.1f})"
    assert diag["input"]["stickX"] >= 70 and diag["input"]["stickY"] >= 70, f"Diagonal components too weak: {diag['input']}"

    # 4. Walk band (~35% tilt)
    walk = dispatch_stick_drag(page, 0.35, 0.0, release=True)
    wmag = math.hypot(walk["input"]["stickX"], walk["input"]["stickY"])
    assert 15 <= wmag <= 75, f"Half-tilt walk magnitude out of [15..75]: {wmag:.1f}"


def probe_ghost_finger_immunity(page: Page) -> None:
    """Tests pointercancel, lostpointercapture, window blur, and visibilitychange(hidden) snap-to-zero."""
    for ev_kind in ("pointercancel", "lostpointercapture", "blur", "visibilitychange"):
        held = dispatch_stick_drag(page, 1.2, 0.0, pointer_id=1009, release=False)
        assert held["input"]["stickX"] > 100, f"Precondition failed before {ev_kind}: {held['input']}"
        page.evaluate(
            """(kind) => {
              const zone = document.getElementById('stick-zone');
              const btnB = document.getElementById('btn-b');
              if (btnB) {
                btnB.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1010, pointerType: 'touch', bubbles: true, cancelable: true }));
              }
              if (kind === 'pointercancel') {
                zone.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1009, pointerType: 'touch', bubbles: true }));
                if (btnB) btnB.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1010, pointerType: 'touch', bubbles: true }));
              } else if (kind === 'lostpointercapture') {
                zone.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1009, pointerType: 'touch', bubbles: true }));
                if (btnB) btnB.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1010, pointerType: 'touch', bubbles: true }));
              } else if (kind === 'blur') {
                window.dispatchEvent(new Event('blur'));
              } else if (kind === 'visibilitychange') {
                Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                document.dispatchEvent(new Event('visibilitychange'));
                Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                document.dispatchEvent(new Event('visibilitychange'));
              }
            }""",
            ev_kind,
        )
        after = call_debug(page, "getInputState")
        assert after["stickX"] == 0 and after["stickY"] == 0 and after["buttons"] == 0, (
            f"Ghost finger stuck after {ev_kind}: {after}"
        )


# =============================================================================
# Probe Group 4: 4-Finger Multi-Touch & Android contextmenu Guard
# =============================================================================
def probe_multitouch_4finger(page: Page) -> Dict[str, Any]:
    res = page.evaluate(
        """() => {
          const zone = document.getElementById('stick-zone');
          const r = zone.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const rad = Math.min(r.width, r.height) / 2;
          const btnZ = document.getElementById('btn-z');
          const btnB = document.getElementById('btn-b');
          const btnCL = document.getElementById('btn-c-left');

          zone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1001, pointerType: 'touch', bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
          zone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1001, pointerType: 'touch', bubbles: true, cancelable: true, clientX: cx + rad, clientY: cy - rad }));
          btnZ.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1002, pointerType: 'touch', bubbles: true, cancelable: true }));
          btnB.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1003, pointerType: 'touch', bubbles: true, cancelable: true }));
          btnCL.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1004, pointerType: 'touch', bubbles: true, cancelable: true }));

          const combined = window.__ocarinaDebug.getInputState();

          window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1001, pointerType: 'touch', bubbles: true }));
          btnZ.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1002, pointerType: 'touch', bubbles: true }));
          btnB.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1003, pointerType: 'touch', bubbles: true }));
          btnCL.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1004, pointerType: 'touch', bubbles: true }));
          const released = window.__ocarinaDebug.getInputState();
          return { combined, released };
        }"""
    )
    c = res["combined"]
    # Z=0x0004, B=0x0002, C-Left=0x0100 -> 0x0106
    assert (c["buttons"] & 0x0106) == 0x0106, f"4-finger multi-touch dropped buttons: {c}"
    assert c["stickX"] > 40 and c["stickY"] > 40, f"4-finger multi-touch dropped analog stick: {c}"
    assert res["released"]["buttons"] == 0 and res["released"]["stickX"] == 0 and res["released"]["stickY"] == 0
    # Wait deterministically for >= 2 WASM frames so any 1-frame tap latch is consumed before restoring neutral state:
    # 1) If C-Left (0x0100) had the Ocarina equipped and opened Ocarina mode, exit cleanly via #btn-oca-exit.
    # 2) If engine is in N64 Switch Z-Target mode and Z (0x0004) remained latched after release, tap #btn-z to release.
    fc0 = int(call_debug(page, "getFrameCount"))
    page.wait_for_function("(n) => window.__ocarinaDebug.getFrameCount() >= n", arg=fc0 + 2, timeout=2000)
    tel_post = call_debug(page, "getTelemetry")
    if int(tel_get(tel_post, "ocarina_active", "ocarinaActive", 16)) == 1:
        exit_btn = page.locator("#btn-oca-exit")
        if exit_btn.count() > 0 and exit_btn.first.is_visible():
            exit_btn.first.tap()
            page.wait_for_function(
                "() => { const t = window.__ocarinaDebug.getTelemetry(); return (t.ocarina_active ?? t.ocarinaActive ?? 0) === 0; }",
                timeout=2000,
            )
            fc1 = int(call_debug(page, "getFrameCount"))
            page.wait_for_function("(n) => window.__ocarinaDebug.getFrameCount() >= n", arg=fc1 + 2, timeout=2000)
            tel_post = call_debug(page, "getTelemetry")
    if int(tel_get(tel_post, "z_target_active", "zTargetActive", 15)) > 0:
        z_btn = page.locator("#btn-z")
        if z_btn.count() > 0 and z_btn.first.is_visible():
            z_btn.first.tap()
            page.wait_for_function(
                "() => { const t = window.__ocarinaDebug.getTelemetry(); return (t.z_target_active ?? t.zTargetActive ?? 0) === 0; }",
                timeout=2000,
            )
            fc2 = int(call_debug(page, "getFrameCount"))
            page.wait_for_function("(n) => window.__ocarinaDebug.getFrameCount() >= n", arg=fc2 + 2, timeout=2000)
    return res


def probe_android_contextmenu_guard(page: Page) -> None:
    targets = ["#controller-deck", "#btn-b", "#btn-r", "#stick-zone"]
    results = page.evaluate(
        """(sels) => sels.map(sel => {
          const el = document.querySelector(sel);
          if (!el) return { sel, prevented: false, missing: true };
          const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          return { sel, prevented: ev.defaultPrevented, missing: false };
        })""",
        targets,
    )
    for item in results:
        assert not item["missing"], f"Missing element for contextmenu guard: {item['sel']}"
        assert item["prevented"], f"Android long-press contextmenu NOT prevented on {item['sel']}"


# =============================================================================
# Probe Group 6: Audio AnalyserNode True AC-RMS
# =============================================================================
def probe_audio_ac_rms(page: Page, samples: int = 3) -> float:
    peak_rms = 0.0
    for _ in range(samples):
        val = page.evaluate(
            """() => {
              const an = window.__ocarinaAudioAnalyser;
              if (!an) return -1;
              const buf = new Float32Array(an.fftSize);
              an.getFloatTimeDomainData(buf);
              let sum = 0;
              for (let i = 0; i < buf.length; i++) {
                if (!Number.isFinite(buf[i])) return -2;
                sum += buf[i];
              }
              const mean = sum / buf.length;
              let acc = 0;
              for (let i = 0; i < buf.length; i++) {
                const d = buf[i] - mean;
                acc += d * d;
              }
              return Math.sqrt(acc / buf.length);
            }"""
        )
        assert val != -1, "window.__ocarinaAudioAnalyser missing"
        assert val != -2, "window.__ocarinaAudioAnalyser emitted NaN/Inf sample!"
        if val > peak_rms:
            peak_rms = float(val)
        page.wait_for_timeout(45)
    return peak_rms


# =============================================================================
# Probe Group 8: 120 Hz ProMotion / High-Refresh Bare Virtual Clock Probe
# =============================================================================
def probe_120hz_fixed_step(page: Page) -> Dict[str, Any]:
    wait_ready(page)
    page.evaluate("() => window.__rAFClock.pauseAuto()")
    f0 = int(call_debug(page, "getFrameCount"))
    page.evaluate("() => window.__rAFClock.step(120, 1000 / 120)")
    f1 = int(call_debug(page, "getFrameCount"))
    delta_120hz = f1 - f0
    assert 58 <= delta_120hz <= 62, (
        f"120 Hz ProMotion ran at wrong speed: 120 ticks @ 8.333ms stepped {delta_120hz} frames (expected 58..62)"
    )

    # +5000 ms lag-spike clamp (<= 4 steps)
    page.evaluate("() => window.__rAFClock.jump(5000)")
    f2 = int(call_debug(page, "getFrameCount"))
    delta_spike = f2 - f1
    assert 1 <= delta_spike <= 4, (
        f"+5000 ms lag spike stepped {delta_spike} frames (expected clamped 1..4)"
    )

    # visibilitychange(hidden) pauses stepping
    page.evaluate(
        """() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
        }"""
    )
    f3 = int(call_debug(page, "getFrameCount"))
    page.evaluate("() => window.__rAFClock.step(60, 1000 / 60)")
    f4 = int(call_debug(page, "getFrameCount"))
    assert f4 == f3, f"Simulation kept stepping while tab hidden ({f3} -> {f4})"

    # visibilitychange(visible) resumes cleanly
    page.evaluate(
        """() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          document.dispatchEvent(new Event('visibilitychange'));
          window.__rAFClock.step(30, 1000 / 60);
        }"""
    )
    f5 = int(call_debug(page, "getFrameCount"))
    assert f5 > f4, f"Simulation failed to resume after visibilitychange(visible) ({f4} -> {f5})"
    return {"delta_120hz": delta_120hz, "delta_spike": delta_spike, "resumed_delta": f5 - f4}


# =============================================================================
# Probe Group 10: PWA Manifest, Icons (PIL), Service Worker & Zero eval/CDN
# =============================================================================
def _http_get(url: str) -> tuple[int, str, bytes]:
    with urllib.request.urlopen(url, timeout=5) as resp:
        return resp.status, resp.headers.get("Content-Type", ""), resp.read()


def probe_pwa_manifest_icons_sw(page: Page, server: SubpathServer) -> Dict[str, Any]:
    # Verify manifest link & apple-touch-icon in DOM
    links = page.evaluate(
        """() => ({
          manifestHref: document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '',
          appleIconHref: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') || '',
          appleIconSizes: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('sizes') || '',
        })"""
    )
    assert links["manifestHref"].startswith("./"), f"Manifest href must be relative ./, got {links['manifestHref']!r}"
    assert links["appleIconHref"].startswith("./"), f"apple-touch-icon href must be relative ./, got {links['appleIconHref']!r}"

    # Fetch & validate manifest.webmanifest
    m_url = server.base_url + links["manifestHref"].lstrip("./")
    st, ct, raw = _http_get(m_url)
    assert st == 200 and "manifest+json" in ct, f"Bad manifest HTTP/MIME: {st} {ct}"
    manifest = json.loads(raw.decode("utf-8"))
    assert manifest.get("start_url") == "./", f"manifest start_url must be './', got {manifest.get('start_url')!r}"
    assert manifest.get("scope") == "./", f"manifest scope must be './', got {manifest.get('scope')!r}"
    assert manifest.get("display") in {"standalone", "fullscreen"}, f"Bad manifest display: {manifest.get('display')!r}"

    icons = manifest.get("icons", [])
    found_any = set()
    found_maskable = set()
    for ic in icons:
        src = ic.get("src", "")
        assert src.startswith("./"), f"Manifest icon src must be relative ./, got {src!r}"
        sizes = ic.get("sizes", "")
        purpose = ic.get("purpose", "any")
        dim = int(sizes.split("x")[0])
        ist, ict, ibytes = _http_get(server.base_url + src.lstrip("./"))
        assert ist == 200 and "image/png" in ict, f"Icon fetch failed: {src} -> {ist} {ict}"
        verify_pwa_icon_png(ibytes, dim, label=src)
        if "any" in purpose:
            found_any.add(dim)
        if "maskable" in purpose:
            found_maskable.add(dim)
    assert {192, 512}.issubset(found_any), f"Manifest missing 192/512 'any' icons: {found_any}"
    assert {192, 512}.issubset(found_maskable), f"Manifest missing 192/512 'maskable' icons: {found_maskable}"

    # Verify apple-touch-icon-180.png via PIL
    ast, act, abytes = _http_get(server.base_url + links["appleIconHref"].lstrip("./"))
    assert ast == 200 and "image/png" in act
    verify_pwa_icon_png(abytes, 180, label="apple-touch-icon-180")

    # Fetch & audit sw.js (strictly relative ./ paths, zero eval/new Function)
    sw_st, sw_ct, sw_raw = _http_get(server.base_url + "sw.js")
    assert sw_st == 200 and "javascript" in sw_ct
    sw_txt = sw_raw.decode("utf-8")
    for forbidden in ('"/ocarina.wasm"', '"/index.html"', '"/app.js"', '"/styles.css"', "eval(", "new Function"):
        assert forbidden not in sw_txt, f"sw.js contains forbidden root-absolute path or unsafe eval: {forbidden}"

    # Audit app.js for zero eval/new Function/document.write
    app_st, _, app_raw = _http_get(server.base_url + "app.js")
    assert app_st == 200
    app_txt = app_raw.decode("utf-8")
    for bad_call in ("eval(", "new Function(", "document.write("):
        assert bad_call not in app_txt, f"app.js contains forbidden unsafe call: {bad_call}"

    return {"manifest": manifest, "any_icons": sorted(found_any), "maskable_icons": sorted(found_maskable)}


# =============================================================================
# Probe Group 11: Retina Visual Proof Screenshot Capture + Quarantine Gate
# =============================================================================
def capture_and_verify_retina(
    page: Page,
    spec: ProfileSpec,
    filename: str,
    *,
    artifacts_dir: Optional[Path] = None,
    manifest_entries: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    png_bytes = page.screenshot(type="png")
    stats = verify_retina_screenshot(
        png_bytes, spec.css_width, spec.css_height, spec.dpr, label=filename
    )
    tel = call_debug(page, "getTelemetry")
    frame_count = call_debug(page, "getFrameCount")
    if artifacts_dir is not None:
        artifacts_dir.mkdir(parents=True, exist_ok=True)
        (artifacts_dir / filename).write_bytes(png_bytes)
    entry = {
        "file": filename,
        "profile": spec.key,
        "engine": spec.engine,
        "viewport_css": [spec.css_width, spec.css_height],
        "dpr": spec.dpr,
        "png_px": [stats["width"], stats["height"]],
        "mean_luma": stats["mean_luma"],
        "max_stddev": stats["max_stddev"],
        "unique_colors": stats["unique_colors"],
        "frame_count": frame_count,
        "telemetry": tel,
        "emulated": True,
    }
    if manifest_entries is not None:
        manifest_entries.append(entry)
    return entry
