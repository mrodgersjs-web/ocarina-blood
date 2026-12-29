"""Tier 3 Layer 3: Browser + WASM Pairwise Combinations (14 Tests: T3-E-01..14)."""
from __future__ import annotations

import tempfile
from pathlib import Path

from ..browser_harness import (
    ANDROID_HAPTICS_SPY,
    AUDIO_SESSION_AND_INTERRUPT_SPY,
    MOCK_GAMEPAD_INIT,
    NON_SECURE_AUDIO_FALLBACK_INIT,
    RAF_VIRTUAL_CLOCK_HARNESS,
    SAFARI_PRIVATE_MODE_INIT,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
)
from ..probes import (
    OCARINA_PAD_BUTTONS,
    boot_web_to_playing,
    call_debug,
    capture_and_verify_retina,
    dispatch_stick_drag,
    ensure_control_accessible,
    enter_web_ocarina_mode,
    probe_120hz_fixed_step,
    probe_android_contextmenu_guard,
    probe_audio_ac_rms,
    probe_canvas_render,
    probe_layout_and_targets,
    probe_multitouch_4finger,
    tel_get,
    wait_ready,
)
from ..sram_png import decode_sram_b64, encode_sram_b64, flip_sram_bit, verify_sram_bytes
from . import WebTestContext, WebTestRegistry


def register_tier3_web(reg: WebTestRegistry) -> None:
    area = "tier3_web_combinations"

    def t3_e_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_multitouch_4finger(page)
            # Verify Z + B triggered real WASM z_target/sword_swing
            tel = page.evaluate(
                """() => {
                  document.getElementById('btn-z').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1050, pointerType: 'touch', bubbles: true }));
                  document.getElementById('btn-b').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1051, pointerType: 'touch', bubbles: true }));
                  return window.__ocarinaDebug.getInputState();
                }"""
            )
            assert (tel["buttons"] & 0x0006) == 0x0006
            fc0 = int(call_debug(page, "getFrameCount"))
            page.wait_for_function("(n) => window.__ocarinaDebug.getFrameCount() >= n", arg=fc0 + 2, timeout=2000)
            w = call_debug(page, "getTelemetry")
            z_act = int(tel_get(w, "z_target_active", "zTargetActive", 15))
            assert z_act > 0, f"Holding #btn-z must activate WASM z_target_active (>0), got {z_act}"
            aud.assert_clean()

    reg.add(
        id="T3-E-01",
        tier=3,
        features=[37, 8, 10],
        area=area,
        properties=["transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="3-Finger Mobile Combat: Stick + Z-Target + Sword B simultaneously drive WASM locomotion & Z-Target",
        fn=t3_e_01,
    )

    def t3_e_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            if str(call_debug(page, "getZMode")).lower() != "toggle":
                page.locator("#btn-z-mode").tap()
            page.locator("#btn-z").tap()
            page.wait_for_timeout(60)
            assert (call_debug(page, "getInputState")["buttons"] & 0x0004) == 0x0004
            dispatch_stick_drag(page, 0.0, -1.2, release=False)
            page.wait_for_timeout(80)
            label = (page.locator("#btn-a").text_content() or "").strip()
            assert len(label) > 0, "Dynamic #btn-a context label must populate while running under Z-Toggle"
            page.evaluate("() => window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1001, bubbles: true }))")
            aud.assert_clean()

    reg.add(
        id="T3-E-02",
        tier=3,
        features=[37, 10, 3],
        area=area,
        properties=["state", "transition"],
        profile="chromium_android_portrait",
        title="Z-Target Toggle Mode + running analog stick dynamically updates #btn-a context label",
        fn=t3_e_02,
    )

    def t3_e_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            assert call_debug(page, "isOcarinaPadVisible")
            for sel in ("#btn-oca-a4", "#btn-oca-d4", "#btn-oca-f4", "#btn-oca-a4", "#btn-oca-d4", "#btn-oca-f4"):
                page.locator(sel).tap()
                page.wait_for_timeout(75)
            rms = probe_audio_ac_rms(page)
            assert rms > 1e-4, f"Ocarina recital AC-RMS too low: {rms}"
            tel = call_debug(page, "getTelemetry")
            songs_mask = int(tel_get(tel, "songs_mask", "songsMask", 14))
            assert (songs_mask & (1 << 4)) != 0, f"Song of Time (bit 4) not recognized: 0x{songs_mask:x}"
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
            aud.assert_clean()

    reg.add(
        id="T3-E-03",
        tier=3,
        features=[38, 29, 39],
        area=area,
        properties=["transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="Auto-Morph Ocarina Pad + live 6-note Song of Time + Web Audio AnalyserNode AC-RMS",
        fn=t3_e_03,
    )

    def t3_e_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_compact", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
            page.locator("#btn-song-sheet").tap()
            page.wait_for_timeout(60)
            assert page.evaluate("() => !!document.getElementById('song-sheet-dialog').open")
            probe_layout_and_targets(page, selectors=(), check_targets=False, check_no_blur=True)
            close_btn = page.locator("#song-sheet-dialog button")
            if close_btn.count() > 0:
                close_btn.first.tap()
            else:
                page.keyboard.press("Escape")
            page.wait_for_timeout(60)
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
            aud.assert_clean()

    reg.add(
        id="T3-E-04",
        tier=3,
        features=[38, 36],
        area=area,
        properties=["invariant", "state"],
        profile="chromium_android_compact",
        title="Compact 360x740 Android peak-density Ocarina Pad + Song Sheet <dialog> zero overflow/overlap",
        fn=t3_e_04,
    )

    def t3_e_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.set_viewport_size({"width": 915, "height": 412})
            page.wait_for_timeout(60)
            probe_canvas_render(page)
            probe_layout_and_targets(page, check_targets=True)
            up = dispatch_stick_drag(page, 0.0, -1.2, release=True)
            assert up["input"]["stickY"] > 100, f"Landscape flip broke analog Up polarity: {up['input']}"
            aud.assert_clean()

    reg.add(
        id="T3-E-05",
        tier=3,
        features=[36, 37],
        area=area,
        properties=["transition", "invariant"],
        profile="chromium_android_landscape",
        title="Pixel 7 Portrait -> Landscape flip preserves 4:3 canvas, 0 overlap & captured 360° analog drag",
        fn=t3_e_05,
    )

    def t3_e_06(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(RAF_VIRTUAL_CLOCK_HARNESS,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_120hz_fixed_step(page)
            page.wait_for_function(
                "() => String(window.__ocarinaDebug.getAudioState()).toLowerCase() === 'running'",
                timeout=1500,
            )
            audio_st = str(call_debug(page, "getAudioState")).lower()
            assert audio_st == "running", f"AudioContext failed to resume after 120Hz visibility flip: {audio_st!r}"
            aud.assert_clean()

    reg.add(
        id="T3-E-06",
        tier=3,
        features=[36, 39],
        area=area,
        properties=["invariant", "liveness"],
        profile="webkit_iphone_portrait",
        title="120 Hz ProMotion virtual rAF fixed-step loop paired with live Web Audio bus",
        fn=t3_e_06,
    )

    def t3_e_07(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(ANDROID_HAPTICS_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_android_contextmenu_guard(page)
            page.locator("#btn-b").tap()
            page.locator("#btn-r").tap()
            page.wait_for_timeout(70)
            calls = page.evaluate("() => window.__hapticsSpy.calls")
            assert len(calls) >= 1, "Android haptics must trigger alongside contextmenu suppression"
            aud.assert_clean()

    reg.add(
        id="T3-E-07",
        tier=3,
        features=[37, 39],
        area=area,
        properties=["invariant", "postcondition"],
        profile="chromium_android_portrait",
        title="Android Pixel 7 multi-touch buttons fire guarded navigator.vibrate while suppressing contextmenu",
        fn=t3_e_07,
    )

    def t3_e_08(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(AUDIO_SESSION_AND_INTERRUPT_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(100)
            # Trigger app switch: hidden + interrupted -> auto-saves dirty SRAM & recovers audio on return tap
            page.evaluate(
                """() => {
                  window.__audioSpy.triggerInterrupt();
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                  document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            page.wait_for_timeout(60)
            b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
            assert b64 is not None, "App switch (visibilitychange hidden) must flush dirty SRAM to localStorage"
            ok, errs, _ = verify_sram_bytes(decode_sram_b64(b64))
            assert ok, f"Auto-saved SRAM on visibilitychange invalid: {errs}"
            page.evaluate(
                """() => {
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                  document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            page.locator("#btn-a").tap()
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioState")).lower() == "running"
            assert probe_audio_ac_rms(page) > 1e-4
            aud.assert_clean()

    reg.add(
        id="T3-E-08",
        tier=3,
        features=[39, 40],
        area=area,
        properties=["transition", "liveness", "postcondition"],
        profile="webkit_iphone_portrait",
        title="iOS visibilitychange(hidden) + interrupted audio auto-saves SRAM & recovers live audio on return tap",
        fn=t3_e_08,
    )

    def t3_e_09(ctx: WebTestContext) -> None:
        with tempfile.TemporaryDirectory(prefix="ocarina_t3e09_") as tmp:
            osave_file = Path(tmp) / "t3e09.osave"
            with ctx.pool.open_page(
                "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
            ) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                enter_web_ocarina_mode(page, is_touch=True)
                for sel in ("#btn-oca-d4", "#btn-oca-f4", "#btn-oca-d5", "#btn-oca-d4", "#btn-oca-f4", "#btn-oca-d5"):
                    page.locator(sel).tap()
                    page.wait_for_timeout(60)
                page.locator("#btn-oca-exit").tap()
                page.wait_for_timeout(60)
                page.locator("#btn-quicksave").tap()
                page.wait_for_timeout(60)
                ensure_control_accessible(page, "#btn-save-export")
                with page.expect_download() as dl_info:
                    page.locator("#btn-save-export").click()
                dl_info.value.save_as(str(osave_file))
                page.evaluate("() => localStorage.clear()")
                page.reload(wait_until="load")
                wait_ready(page)
                ensure_control_accessible(page, "#input-save-import")
                page.locator("#input-save-import").set_input_files(str(osave_file))
                page.wait_for_timeout(100)
                tel = call_debug(page, "getTelemetry")
                songs = int(tel_get(tel, "songs_mask", "songsMask", 14))
                assert (songs & (1 << 5)) != 0, f"Song of Storms (bit 5) missing after .osave import: 0x{songs:x}"
                aud.assert_clean()

    reg.add(
        id="T3-E-09",
        tier=3,
        features=[40, 4, 5],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Live progress -> #btn-quicksave -> .osave export -> wipe localStorage -> .osave import restores telemetry",
        fn=t3_e_09,
    )

    def t3_e_10(ctx: WebTestContext) -> None:
        for pk, fname in (
            ("webkit_iphone_portrait", "t3e10_iphone_p.png"),
            ("chromium_android_portrait", "t3e10_pixel7_p.png"),
        ):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, spec, _c):
                boot_web_to_playing(page, is_touch=True)
                capture_and_verify_retina(page, spec, fname)
                ctx.server.assert_subpath_hygiene()
                aud.assert_clean()

    reg.add(
        id="T3-E-10",
        tier=3,
        features=[40, 36],
        area=area,
        properties=["invariant", "postcondition"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="Strict /ocarina-blood/ subpath mount produces verified non-blank Retina captures on iPhone & Pixel 7",
        fn=t3_e_10,
    )

    def t3_e_11(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            if str(call_debug(page, "getZMode")).lower() != "toggle":
                page.locator("#btn-z-mode").tap()
            page.locator("#btn-z").tap()
            page.wait_for_timeout(50)
            assert (call_debug(page, "getInputState")["buttons"] & 0x0004) == 0x0004
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(70)
            assert (call_debug(page, "getInputState")["buttons"] & 0x0004) == 0
            assert call_debug(page, "isOcarinaPadVisible")
            aud.assert_clean()

    reg.add(
        id="T3-E-11",
        tier=3,
        features=[37, 38],
        area=area,
        properties=["transition", "invariant"],
        profile="chromium_android_portrait",
        title="Active Z-Toggle auto-unlatches cleanly upon entering Ocarina Mode and morphing #ocarina-pad",
        fn=t3_e_11,
    )

    def t3_e_12(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(NON_SECURE_AUDIO_FALLBACK_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            page.locator("#btn-oca-a4").tap()
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioPath")).lower() in {"buffer-source", "fallback"}
            assert probe_audio_ac_rms(page) > 1e-4, "Ocarina notes must play audibly on Path B BufferSource fallback"
            aud.assert_clean()

    reg.add(
        id="T3-E-12",
        tier=3,
        features=[39, 38],
        area=area,
        properties=["liveness", "postcondition"],
        profile="chromium_android_portrait",
        title="Non-secure HTTP Path B AudioBufferSourceNode fallback plays #ocarina-pad recital audibly",
        fn=t3_e_12,
    )

    def t3_e_13(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_desktop",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(MOCK_GAMEPAD_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=False)
            page.keyboard.down("KeyD")
            page.wait_for_timeout(60)
            assert call_debug(page, "getInputState")["stickX"] > 100
            page.keyboard.up("KeyD")
            page.wait_for_timeout(40)
            assert call_debug(page, "getInputState")["stickX"] == 0
            page.evaluate("() => { window.__mockGamepad.axes = [-0.9, 0, 0, 0]; }")
            page.wait_for_timeout(80)
            assert call_debug(page, "getInputState")["stickX"] < -80
            page.evaluate("() => { window.__mockGamepad.axes = [0, 0, 0, 0]; }")
            ensure_control_accessible(page, "#btn-controls-toggle")
            page.locator("#btn-controls-toggle").click()
            page.wait_for_timeout(60)
            assert page.evaluate("() => getComputedStyle(document.getElementById('controller-deck')).display !== 'none'")
            aud.assert_clean()

    reg.add(
        id="T3-E-13",
        tier=3,
        features=[37, 1],
        area=area,
        properties=["transition", "invariant"],
        profile="chromium_desktop",
        title="Desktop Keyboard -> Web Gamepad switchover + #btn-controls-toggle leaves zero stuck input state",
        fn=t3_e_13,
    )

    def t3_e_14(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, _aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(60)
            good = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
        bad = encode_sram_b64(flip_sram_bit(decode_sram_b64(good), 50, 1))

        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            pre_seed_storage={"ocarina_blood_sram_v1": bad},
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            assert page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')") == bad
            # Now inject QuotaExceededError at runtime and confirm quicksave does not crash
            page.evaluate(
                "() => { Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); }; }"
            )
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(60)
            probe_canvas_render(page)
            aud.assert_clean()

    reg.add(
        id="T3-E-14",
        tier=3,
        features=[40, 4],
        area=area,
        properties=["invariant", "liveness"],
        profile="webkit_iphone_portrait",
        title="Corrupt localStorage recovery backup followed by Safari Private Mode QuotaExceededError stays error-free",
        fn=t3_e_14,
    )
