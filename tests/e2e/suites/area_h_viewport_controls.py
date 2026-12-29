"""Area H (Part 1): F36 Responsive Mobile Viewport & 60Hz Loop + F37 360° Analog Stick & Multi-Touch Deck (20 Tests)."""
from __future__ import annotations

import math

from ..browser_harness import (
    ALL_PROFILE_KEYS,
    MOBILE_PROFILE_KEYS,
    MOCK_GAMEPAD_INIT,
    RAF_VIRTUAL_CLOCK_HARNESS,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
)
from ..probes import (
    assert_debug_readonly,
    boot_web_to_playing,
    call_debug,
    dispatch_stick_drag,
    ensure_control_accessible,
    enter_web_ocarina_mode,
    probe_120hz_fixed_step,
    probe_analog_stick_full,
    probe_android_contextmenu_guard,
    probe_canvas_render,
    probe_ghost_finger_immunity,
    probe_layout_and_targets,
    probe_mobile_css_safety,
    probe_multitouch_4finger,
    wait_ready,
)
from . import WebTestContext, WebTestRegistry


def register_area_h_part1(reg: WebTestRegistry) -> None:
    area = "area_h_viewport_controls"

    # =========================================================================
    # F36 — Cross-Platform iPhone Safari & Android Chrome Responsive N64 Viewport
    # =========================================================================

    def t1_f36_01(ctx: WebTestContext) -> None:
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_canvas_render(page)
                assert_debug_readonly(page)
                aud.assert_clean()

    reg.add(
        id="T1-F36-01",
        tier=1,
        features=[36],
        area=area,
        properties=["invariant", "postcondition"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="Canvas 320x240, 4:3 aspect, pixelated rendering, and non-blank 3D output on iPhone & Pixel 7",
        fn=t1_f36_01,
    )

    def t1_f36_02(ctx: WebTestContext) -> None:
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait", "chromium_android_compact"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_layout_and_targets(page, check_targets=True, check_no_blur=True, check_text_clip=True)
                aud.assert_clean()

    reg.add(
        id="T1-F36-02",
        tier=1,
        features=[36],
        area=area,
        properties=["invariant", "state"],
        profile="portrait_all_3",
        title="Portrait 100dvh zero-overflow, zero canvas/control overlap & no iOS backdrop-blur on iPhone, Pixel 7 & 360x740",
        fn=t1_f36_02,
    )

    def t1_f36_03(ctx: WebTestContext) -> None:
        for pk in ("webkit_iphone_landscape", "chromium_android_landscape"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_canvas_render(page)
                probe_layout_and_targets(page, check_targets=True, check_no_blur=True, check_text_clip=True)
                aud.assert_clean()

    reg.add(
        id="T1-F36-03",
        tier=1,
        features=[36],
        area=area,
        properties=["invariant", "state"],
        profile="landscape_both",
        title="Landscape 3-column zero-overlap layout on iPhone 15 Pro (852x393) & Pixel 7 (915x412)",
        fn=t1_f36_03,
    )

    def t1_f36_04(ctx: WebTestContext) -> None:
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait"):
            with ctx.pool.open_page(
                pk,
                ctx.server.base_url,
                allowed_origin=ctx.server.origin_url,
                init_scripts=(RAF_VIRTUAL_CLOCK_HARNESS,),
            ) as (page, aud, _spec, _c):
                probe_120hz_fixed_step(page)
                aud.assert_clean()

    reg.add(
        id="T1-F36-04",
        tier=1,
        features=[36],
        area=area,
        properties=["invariant", "liveness"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="Bare 120 Hz ProMotion virtual rAF clock steps WASM strictly at 60 Hz (58..62 steps/s)",
        fn=t1_f36_04,
    )

    def t1_f36_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_desktop", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=False)
            probe_canvas_render(page)
            # Touch deck hidden by default on desktop pointer:fine
            hidden_default = page.evaluate(
                "() => getComputedStyle(document.getElementById('controller-deck')).display === 'none'"
            )
            assert hidden_default, "Mobile #controller-deck must be hidden by default on Desktop 1280x800"
            ensure_control_accessible(page, "#btn-controls-toggle")
            page.locator("#btn-controls-toggle").click()
            page.wait_for_timeout(60)
            shown = page.evaluate(
                "() => getComputedStyle(document.getElementById('controller-deck')).display !== 'none'"
            )
            assert shown, "#btn-controls-toggle must reveal #controller-deck on Desktop"
            page.locator("#btn-controls-toggle").click()
            page.wait_for_timeout(60)
            hidden_again = page.evaluate(
                "() => getComputedStyle(document.getElementById('controller-deck')).display === 'none'"
            )
            assert hidden_again, "Second #btn-controls-toggle click must re-hide #controller-deck"
            aud.assert_clean()

    reg.add(
        id="T1-F36-05",
        tier=1,
        features=[36],
        area=area,
        properties=["state", "transition"],
        profile="chromium_desktop",
        title="Desktop 1280x800 crisp 4:3 canvas with default-hidden touch deck toggled via #btn-controls-toggle",
        fn=t1_f36_05,
    )

    def t2_f36_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(RAF_VIRTUAL_CLOCK_HARNESS,),
        ) as (page, aud, _spec, _c):
            wait_ready(page)
            page.evaluate("() => window.__rAFClock.pauseAuto()")
            f0 = int(call_debug(page, "getFrameCount"))
            page.evaluate("() => window.__rAFClock.jump(5000)")
            f1 = int(call_debug(page, "getFrameCount"))
            assert 1 <= (f1 - f0) <= 4, f"+5000ms lag spike stepped {f1 - f0} frames (expected <= 4)"
            aud.assert_clean()

    reg.add(
        id="T2-F36-01",
        tier=2,
        features=[36],
        area=area,
        properties=["invariant", "precondition"],
        profile="webkit_iphone_portrait",
        title="rAF +5000 ms tab-sleep lag spike strictly clamped to <= 4 simulation steps",
        fn=t2_f36_01,
    )

    def t2_f36_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(RAF_VIRTUAL_CLOCK_HARNESS,),
        ) as (page, aud, _spec, _c):
            wait_ready(page)
            page.evaluate("() => window.__rAFClock.pauseAuto()")
            page.evaluate(
                """() => {
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                  document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            f0 = int(call_debug(page, "getFrameCount"))
            page.evaluate("() => window.__rAFClock.step(60, 1000 / 60)")
            assert int(call_debug(page, "getFrameCount")) == f0, "Hidden tab must not step frames"
            page.evaluate(
                """() => {
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                  document.dispatchEvent(new Event('visibilitychange'));
                  window.__rAFClock.step(20, 1000 / 60);
                }"""
            )
            assert int(call_debug(page, "getFrameCount")) > f0, "Visible tab must resume stepping"
            aud.assert_clean()

    reg.add(
        id="T2-F36-02",
        tier=2,
        features=[36],
        area=area,
        properties=["transition", "liveness"],
        profile="chromium_android_portrait",
        title="visibilitychange(hidden) halts simulation progression and visible resumes 60 Hz cleanly",
        fn=t2_f36_02,
    )

    def t2_f36_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            for w, h in ((852, 393), (393, 659), (852, 393), (393, 659)):
                page.set_viewport_size({"width": w, "height": h})
                page.wait_for_timeout(50)
                probe_canvas_render(page)
                probe_layout_and_targets(page, check_targets=True)
            aud.assert_clean()

    reg.add(
        id="T2-F36-03",
        tier=2,
        features=[36],
        area=area,
        properties=["transition", "invariant"],
        profile="webkit_iphone_portrait",
        title="Dynamic Portrait <-> Landscape orientation flips preserve 4:3 canvas, 0 overflow, and 0 overlap",
        fn=t2_f36_03,
    )

    def t2_f36_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            reduced_motion="reduce",
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_mobile_css_safety(page)
            rm = page.evaluate("() => window.matchMedia('(prefers-reduced-motion: reduce)').matches")
            assert rm is True, "prefers-reduced-motion emulation expected active"
            probe_canvas_render(page)
            aud.assert_clean()

    reg.add(
        id="T2-F36-04",
        tier=2,
        features=[36],
        area=area,
        properties=["invariant"],
        profile="webkit_iphone_portrait",
        title="Mobile CSS safety (viewport-fit=cover, overscroll-behavior, touch-action, user-select) & prefers-reduced-motion",
        fn=t2_f36_04,
    )

    def t2_f36_05(ctx: WebTestContext) -> None:
        for pk in ALL_PROFILE_KEYS:
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, spec, _c):
                boot_web_to_playing(page, is_touch=spec.has_touch)
                probe_canvas_render(page)
                aud.assert_clean()

    reg.add(
        id="T2-F36-05",
        tier=2,
        features=[36],
        area=area,
        properties=["invariant", "liveness"],
        profile="all_6_profiles",
        title="Zero console.error, zero uncaught pageerror, and zero HTTP errors across all 6 browser profiles",
        fn=t2_f36_05,
    )

    # =========================================================================
    # F37 — 360° Virtual Analog Stick, Hold/Toggle Z-Target & Multi-Touch Deck
    # =========================================================================

    def t1_f37_01(ctx: WebTestContext) -> None:
        for pk in MOBILE_PROFILE_KEYS:
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_layout_and_targets(page, check_targets=True, check_no_blur=True, check_text_clip=True)
                aud.assert_clean()

    reg.add(
        id="T1-F37-01",
        tier=1,
        features=[37],
        area=area,
        properties=["invariant"],
        profile="all_5_mobile_profiles",
        title="WCAG >= 44x44 CSS px hit targets (incl. ::after) and zero sibling/canvas overlap across all 5 mobile profiles",
        fn=t1_f37_01,
    )

    def t1_f37_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_analog_stick_full(page)
            aud.assert_clean()

    reg.add(
        id="T1-F37-02",
        tier=1,
        features=[37],
        area=area,
        properties=["transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="360° Virtual Analog Stick drag polarity (DOM -Y -> N64 +Y), GPU puck transform & real WASM player displacement",
        fn=t1_f37_02,
    )

    def t1_f37_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_multitouch_4finger(page)
            aud.assert_clean()

    reg.add(
        id="T1-F37-03",
        tier=1,
        features=[37],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Simultaneous 4-finger multi-touch (Analog Stick + Z + B + C-Left) delivers combined mask & vector to WASM",
        fn=t1_f37_03,
    )

    def t1_f37_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            initial_mode = str(call_debug(page, "getZMode")).lower()
            assert initial_mode in {"hold", "toggle"}, f"Unexpected initial Z mode: {initial_mode!r}"
            # Switch to toggle if not already
            if initial_mode != "toggle":
                page.locator("#btn-z-mode").tap()
                page.wait_for_timeout(50)
            assert str(call_debug(page, "getZMode")).lower() == "toggle"
            # Tap Z once -> latches 0x0004
            page.locator("#btn-z").tap()
            page.wait_for_timeout(60)
            st1 = call_debug(page, "getInputState")
            assert (st1["buttons"] & 0x0004) == 0x0004, f"Z Toggle first tap did not latch 0x0004: {st1}"
            # Tap Z second time -> clears 0x0004
            page.locator("#btn-z").tap()
            page.wait_for_timeout(60)
            st2 = call_debug(page, "getInputState")
            assert (st2["buttons"] & 0x0004) == 0, f"Z Toggle second tap did not clear 0x0004: {st2}"
            # Verify persistence across page.reload()
            page.reload(wait_until="load")
            wait_ready(page)
            assert str(call_debug(page, "getZMode")).lower() == "toggle", "Z mode did not persist across reload"
            aud.assert_clean()

    reg.add(
        id="T1-F37-04",
        tier=1,
        features=[37],
        area=area,
        properties=["state", "transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Z-Target Hold vs Toggle mode (#btn-z-mode) latches/unlatches 0x0004 and persists across reload",
        fn=t1_f37_04,
    )

    def t1_f37_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_desktop",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(MOCK_GAMEPAD_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=False)
            # Keyboard WASD + Alt stealth (50% magnitude)
            page.keyboard.down("KeyW")
            page.wait_for_timeout(60)
            run_in = call_debug(page, "getInputState")
            assert run_in["stickY"] > 100, f"KeyW must drive stickY > 100, got {run_in}"
            page.keyboard.down("AltLeft")
            page.wait_for_timeout(60)
            walk_in = call_debug(page, "getInputState")
            assert 30 <= walk_in["stickY"] <= 80, f"KeyW + AltLeft stealth must halve stickY (~64), got {walk_in}"
            page.keyboard.up("AltLeft")
            page.keyboard.up("KeyW")
            # Mocked Web Gamepad API
            page.evaluate(
                """() => {
                  window.__mockGamepad.axes = [0.9, -0.9, 0, 0];
                  window.__mockGamepad.buttons[0].pressed = true;
                  window.__mockGamepad.buttons[0].value = 1;
                }"""
            )
            page.wait_for_timeout(90)
            gp_in = call_debug(page, "getInputState")
            assert gp_in["stickX"] > 40 and gp_in["stickY"] > 40, f"Web Gamepad axes not polled: {gp_in}"
            assert (gp_in["buttons"] & 0x0001) != 0, f"Web Gamepad button A not polled: {gp_in}"
            aud.assert_clean()

    reg.add(
        id="T1-F37-05",
        tier=1,
        features=[37],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_desktop",
        title="Desktop Keyboard (WASD + Alt 50% stealth) and Standard Web Gamepad API drive exact N64 inputs",
        fn=t1_f37_05,
    )

    def t2_f37_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            dz = dispatch_stick_drag(page, 0.08, -0.04, release=True)
            assert dz["input"]["stickX"] == 0 and dz["input"]["stickY"] == 0
            far = dispatch_stick_drag(page, 3.0, -3.0, release=True)
            mag = math.hypot(far["input"]["stickX"], far["input"]["stickY"])
            assert mag <= 127.5, f"Drag far outside #stick-zone exceeded radial clamp 127: mag={mag:.1f}"
            aud.assert_clean()

    reg.add(
        id="T2-F37-01",
        tier=2,
        features=[37],
        area=area,
        properties=["precondition", "invariant"],
        profile="chromium_android_portrait",
        title="Analog stick enforces 12% deadzone and radial clamp <= 127 when dragging far outside #stick-zone",
        fn=t2_f37_01,
    )

    def t2_f37_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_ghost_finger_immunity(page)
            aud.assert_clean()

    reg.add(
        id="T2-F37-02",
        tier=2,
        features=[37],
        area=area,
        properties=["invariant", "postcondition"],
        profile="chromium_android_portrait",
        title="Ghost-finger immunity: pointercancel, lostpointercapture, blur & visibilitychange clear stick + buttons",
        fn=t2_f37_02,
    )

    def t2_f37_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_android_contextmenu_guard(page)
            aud.assert_clean()

    reg.add(
        id="T2-F37-03",
        tier=2,
        features=[37],
        area=area,
        properties=["invariant"],
        profile="chromium_android_portrait",
        title="Android Chrome long-press contextmenu prevented on #controller-deck, #btn-b, #btn-r & #stick-zone",
        fn=t2_f37_03,
    )

    def t2_f37_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            # Run with stick -> #btn-a label updates dynamically for ROLL context
            dispatch_stick_drag(page, 0.0, -1.2, release=False)
            page.wait_for_timeout(80)
            label_running = (page.locator("#btn-a").text_content() or "").strip()
            assert len(label_running) > 0, "#btn-a must display non-empty dynamic context label"
            page.evaluate("() => window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1001, bubbles: true }))")
            # Latch Z-Toggle, then enter Ocarina Mode -> Z-Toggle must auto-unlatch!
            if str(call_debug(page, "getZMode")).lower() != "toggle":
                page.locator("#btn-z-mode").tap()
            page.locator("#btn-z").tap()
            page.wait_for_timeout(50)
            assert (call_debug(page, "getInputState")["buttons"] & 0x0004) == 0x0004
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(60)
            assert (call_debug(page, "getInputState")["buttons"] & 0x0004) == 0, (
                "Entering Ocarina Mode must auto-unlatch Z-Toggle so notes are not permanently flattened"
            )
            aud.assert_clean()

    reg.add(
        id="T2-F37-04",
        tier=2,
        features=[37],
        area=area,
        properties=["state", "transition"],
        profile="chromium_android_portrait",
        title="Dynamic #btn-a context label updates with telemetry and Z-Toggle auto-unlatches on Ocarina entry",
        fn=t2_f37_04,
    )

    def t2_f37_05(ctx: WebTestContext) -> None:
        # Deliberately NO SYNTHETIC_POINTER_CAPTURE_BRIDGE shim — tests native NotFoundError guard!
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                page.evaluate(
                    """() => {
                      const z = document.getElementById('stick-zone');
                      const r = z.getBoundingClientRect();
                      z.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, pointerType: 'touch', bubbles: true, clientX: r.left + 20, clientY: r.top + 20 }));
                      z.dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'touch', bubbles: true, clientX: r.left + 20, clientY: r.top + 20 }));
                    }"""
                )
                page.locator("#btn-b").tap()
                aud.assert_clean()

    reg.add(
        id="T2-F37-05",
        tier=2,
        features=[37],
        area=area,
        properties=["invariant", "precondition"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="Unshimmed synthetic PointerEvents & native tap() never throw uncaught setPointerCapture NotFoundError",
        fn=t2_f37_05,
    )
