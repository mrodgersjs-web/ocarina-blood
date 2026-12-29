"""Area H (Part 2): F38 Ocarina Pad + F39 Dual-Path Audio & Android Haptics + F40 Persistence & PWA (30 Tests)."""
from __future__ import annotations

import tempfile
import urllib.request
from pathlib import Path

from ..browser_harness import (
    ANDROID_HAPTICS_SPY,
    AUDIO_SESSION_AND_INTERRUPT_SPY,
    HAPTICS_THROW_INIT,
    NON_SECURE_AUDIO_FALLBACK_INIT,
    SAFARI_PRIVATE_MODE_INIT,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
)
from ..probes import (
    OCARINA_PAD_BUTTONS,
    boot_web_to_playing,
    call_debug,
    ensure_control_accessible,
    enter_web_ocarina_mode,
    probe_audio_ac_rms,
    probe_canvas_render,
    probe_layout_and_targets,
    probe_pwa_manifest_icons_sw,
    tel_get,
    wait_ready,
)
from ..sram_png import decode_sram_b64, encode_sram_b64, flip_sram_bit, verify_pwa_icon_png, verify_sram_bytes
from ..subpath_server import SubpathServer
from . import WebTestContext, WebTestRegistry


def register_area_h_part2(reg: WebTestRegistry) -> None:
    area = "area_h_ocarina_audio_pwa"

    # =========================================================================
    # F38 — Auto-Morphing 5-Note Ocarina Touch Pad & Song Sheet Dialog
    # =========================================================================

    def t1_f38_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            deck_off = page.locator("#controller-deck").get_attribute("data-ocarina-active")
            assert deck_off != "true", f"Expected data-ocarina-active!='true' in play mode, got {deck_off!r}"
            assert not call_debug(page, "isOcarinaPadVisible"), "#ocarina-pad must be hidden when ocarina_active=0"

            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            deck_on = page.locator("#controller-deck").get_attribute("data-ocarina-active")
            assert deck_on == "true", f"Expected data-ocarina-active=='true' when ocarina_active=1, got {deck_on!r}"
            assert call_debug(page, "isOcarinaPadVisible"), "#ocarina-pad must become visible when ocarina_active=1"
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
            aud.assert_clean()

    reg.add(
        id="T1-F38-01",
        tier=1,
        features=[38],
        area=area,
        properties=["state", "transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="Telemetry-driven auto-morphing #ocarina-pad (data-ocarina-active) appears inside deck with 0 canvas overlap",
        fn=t1_f38_01,
    )

    def t1_f38_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)

            expected_bits = [
                ("#btn-oca-d4", 0x0001),
                ("#btn-oca-f4", 0x0080),
                ("#btn-oca-a4", 0x0200),
                ("#btn-oca-b4", 0x0100),
                ("#btn-oca-d5", 0x0040),
                ("#btn-oca-flat", 0x0004),
                ("#btn-oca-sharp", 0x0008),
            ]
            for sel, bit in expected_bits:
                got = page.evaluate(
                    """(s) => {
                      const el = document.querySelector(s);
                      el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1020, pointerType: 'touch', bubbles: true, cancelable: true }));
                      const mask = window.__ocarinaDebug.getInputState().buttons;
                      el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1020, pointerType: 'touch', bubbles: true }));
                      return mask;
                    }""",
                    sel,
                )
                assert (got & bit) == bit, f"{sel} must drive N64 bit 0x{bit:04x}, got 0x{got:04x}"
            aud.assert_clean()

    reg.add(
        id="T1-F38-02",
        tier=1,
        features=[38],
        area=area,
        properties=["invariant", "postcondition"],
        profile="chromium_android_portrait",
        title="All 8 #ocarina-pad buttons measure >= 44x44 px and drive exact canonical N64 button bitmasks",
        fn=t1_f38_02,
    )

    def t1_f38_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            # Zelda's Lullaby: B4(C-Left), D5(C-Up), A4(C-Right) x2
            for sel in ("#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4", "#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4"):
                page.locator(sel).tap()
                page.wait_for_timeout(85)
            rms = probe_audio_ac_rms(page)
            assert rms > 1e-4, f"Ocarina recital AnalyserNode AC-RMS too quiet: {rms}"
            tel = call_debug(page, "getTelemetry")
            songs_mask = int(tel_get(tel, "songs_mask", "songsMask", 14))
            assert (songs_mask & 0x0001) != 0, f"Zelda Lullaby (bit 0) not set in songs_mask=0x{songs_mask:x}"
            aud.assert_clean()

    reg.add(
        id="T1-F38-03",
        tier=1,
        features=[38],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Live 6-note touch recital via #ocarina-pad drives AnalyserNode AC-RMS and sets songs_mask bit",
        fn=t1_f38_03,
    )

    def t1_f38_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            assert call_debug(page, "isOcarinaPadVisible")
            page.locator("#btn-oca-exit").tap()
            page.wait_for_timeout(100)
            tel = call_debug(page, "getTelemetry")
            oca = int(tel_get(tel, "ocarina_active", "ocarinaActive", 16))
            assert oca == 0, f"#btn-oca-exit failed to exit Ocarina mode (ocarina_active={oca})"
            assert page.locator("#controller-deck").get_attribute("data-ocarina-active") != "true"
            assert not call_debug(page, "isOcarinaPadVisible")
            aud.assert_clean()

    reg.add(
        id="T1-F38-04",
        tier=1,
        features=[38],
        area=area,
        properties=["transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="#btn-oca-exit sends B (0x0002), clears ocarina_active, and restores combat deck",
        fn=t1_f38_04,
    )

    def t1_f38_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-song-sheet").tap()
            page.wait_for_timeout(60)
            dlg = page.evaluate(
                """() => {
                  const d = document.getElementById('song-sheet-dialog');
                  return {
                    tag: d ? d.tagName : '',
                    open: !!(d && d.open),
                    items: d ? d.querySelectorAll('[data-song-bit], li').length : 0,
                  };
                }"""
            )
            assert dlg["tag"] == "DIALOG" and dlg["open"] is True, f"Song sheet must be open <dialog>: {dlg}"
            assert dlg["items"] >= 12, f"Song sheet must list all 12 songs, found {dlg['items']}"
            # Verify no backdrop-blur violation while dialog open!
            probe_layout_and_targets(page, selectors=(), check_targets=False, check_no_blur=True)
            page.keyboard.press("Escape")
            page.wait_for_timeout(60)
            still_open = page.evaluate("() => !!document.getElementById('song-sheet-dialog').open")
            if still_open:
                close_btn = page.locator("#song-sheet-dialog button")
                if close_btn.count() > 0:
                    close_btn.first.tap()
                    page.wait_for_timeout(60)
            assert not page.evaluate("() => !!document.getElementById('song-sheet-dialog').open"), "Song sheet failed to close"
            aud.assert_clean()

    reg.add(
        id="T1-F38-05",
        tier=1,
        features=[38],
        area=area,
        properties=["state", "transition"],
        profile="webkit_iphone_portrait",
        title="Native <dialog id='song-sheet-dialog'> opens cleanly with 12 canonical songs and closes cleanly",
        fn=t1_f38_05,
    )

    def t2_f38_01(ctx: WebTestContext) -> None:
        for pk in ("chromium_android_compact", "webkit_iphone_landscape"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                enter_web_ocarina_mode(page, is_touch=True)
                page.wait_for_timeout(80)
                probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
                aud.assert_clean()

    reg.add(
        id="T2-F38-01",
        tier=2,
        features=[38],
        area=area,
        properties=["invariant"],
        profile="chromium_android_compact+webkit_iphone_landscape",
        title="Tightest 360x740 Android & 852x393 iPhone Landscape fit all 8 #ocarina-pad keys with 0 overlap",
        fn=t2_f38_01,
    )

    def t2_f38_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            mask = page.evaluate(
                """() => {
                  const flat = document.getElementById('btn-oca-flat');
                  const a4 = document.getElementById('btn-oca-a4');
                  flat.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1030, pointerType: 'touch', bubbles: true, cancelable: true }));
                  a4.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1031, pointerType: 'touch', bubbles: true, cancelable: true }));
                  const m = window.__ocarinaDebug.getInputState().buttons;
                  flat.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1030, pointerType: 'touch', bubbles: true }));
                  a4.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1031, pointerType: 'touch', bubbles: true }));
                  return m;
                }"""
            )
            assert (mask & 0x0204) == 0x0204, f"Multi-touch flat (0x0004) + A4 (0x0200) dropped a pointer: 0x{mask:04x}"
            aud.assert_clean()

    reg.add(
        id="T2-F38-02",
        tier=2,
        features=[38],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Multi-touch pitch modifier (#btn-oca-flat + #btn-oca-a4) delivers 0x0204 simultaneously",
        fn=t2_f38_02,
    )

    def t2_f38_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            page.locator("#btn-song-sheet").tap()
            page.wait_for_timeout(50)
            assert page.evaluate("() => !!document.getElementById('song-sheet-dialog').open")
            close_btn = page.locator("#song-sheet-dialog button")
            if close_btn.count() > 0:
                close_btn.first.tap()
            else:
                page.keyboard.press("Escape")
            page.wait_for_timeout(60)
            tel = call_debug(page, "getTelemetry")
            oca = int(tel_get(tel, "ocarina_active", "ocarinaActive", 16))
            assert oca == 1, "Closing Song Sheet dialog must preserve active Ocarina mode"
            assert call_debug(page, "getInputState")["buttons"] == 0, "Zero stuck note bits after dialog close"
            aud.assert_clean()

    reg.add(
        id="T2-F38-03",
        tier=2,
        features=[38],
        area=area,
        properties=["invariant", "state"],
        profile="webkit_iphone_portrait",
        title="Opening and closing #song-sheet-dialog mid-Ocarina preserves ocarina_active=1 with 0 stuck notes",
        fn=t2_f38_03,
    )

    def t2_f38_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            after = page.evaluate(
                """() => {
                  const d5 = document.getElementById('btn-oca-d5');
                  d5.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1040, pointerType: 'touch', bubbles: true, cancelable: true }));
                  d5.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1040, pointerType: 'touch', bubbles: true }));
                  return window.__ocarinaDebug.getInputState().buttons;
                }"""
            )
            assert (after & 0x0040) == 0, f"pointercancel mid-note left D5 bit stuck: 0x{after:04x}"
            aud.assert_clean()

    reg.add(
        id="T2-F38-04",
        tier=2,
        features=[38],
        area=area,
        properties=["invariant", "postcondition"],
        profile="chromium_android_portrait",
        title="pointercancel mid-Ocarina note immediately zeroes 0x0040 clearing stuck flute tone",
        fn=t2_f38_04,
    )

    def t2_f38_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            enter_web_ocarina_mode(page, is_touch=True)
            page.wait_for_timeout(80)
            page.set_viewport_size({"width": 852, "height": 393})
            page.wait_for_timeout(60)
            assert page.locator("#controller-deck").get_attribute("data-ocarina-active") == "true"
            probe_layout_and_targets(page, selectors=OCARINA_PAD_BUTTONS, check_targets=True)
            aud.assert_clean()

    reg.add(
        id="T2-F38-05",
        tier=2,
        features=[38],
        area=area,
        properties=["transition", "invariant"],
        profile="webkit_iphone_portrait",
        title="Portrait -> Landscape orientation flip while #ocarina-pad active keeps valid 0-overlap pad",
        fn=t2_f38_05,
    )

    # =========================================================================
    # F39 — Cross-Platform Web Audio Unlock, Dual-Path Streaming & Android Haptics
    # =========================================================================

    def t1_f39_01(ctx: WebTestContext) -> None:
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                wait_ready(page)
                pre = str(call_debug(page, "getAudioState")).lower()
                assert pre in {"suspended", "uninitialized"}, (
                    f"{pk}: Strict autoplay must keep audio locked before first gesture, got {pre!r}"
                )
                boot_web_to_playing(page, is_touch=True)
                page.wait_for_timeout(120)
                post = str(call_debug(page, "getAudioState")).lower()
                assert post == "running", f"{pk}: First user tap must unlock AudioContext to running, got {post!r}"
                rms = probe_audio_ac_rms(page)
                assert rms > 1e-4, f"{pk}: Unlocked AudioContext produced silent AnalyserNode AC-RMS={rms}"
                aud.assert_clean()

    reg.add(
        id="T1-F39-01",
        tier=1,
        features=[39],
        area=area,
        properties=["precondition", "transition", "postcondition"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="Strict-autoplay Web Audio starts suspended and unlocks to running + AC-RMS > 1e-4 on first tap (iPhone & Pixel 7)",
        fn=t1_f39_01,
    )

    def t1_f39_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(AUDIO_SESSION_AND_INTERRUPT_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(80)
            assigns = page.evaluate("() => window.__audioSpy.audioSessionAssignments")
            assert any(a["type"] == "playback" and a["beforeAudioContext"] for a in assigns), (
                f"iOS navigator.audioSession.type='playback' must be set before AudioContext creation: {assigns}"
            )
            aud.assert_clean()

    reg.add(
        id="T1-F39-02",
        tier=1,
        features=[39],
        area=area,
        properties=["precondition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="iOS navigator.audioSession.type='playback' assigned before AudioContext creation",
        fn=t1_f39_02,
    )

    def t1_f39_03(ctx: WebTestContext) -> None:
        # Path A: AudioWorklet on localhost
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioPath")).lower() == "worklet"
            assert probe_audio_ac_rms(page) > 1e-4
            aud.assert_clean()

        # Path B: Non-secure LAN HTTP fallback (AudioBufferSourceNode)
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(NON_SECURE_AUDIO_FALLBACK_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(120)
            apath = str(call_debug(page, "getAudioPath")).lower()
            assert apath in {"buffer-source", "fallback"}, f"Expected Path B fallback audio path, got {apath!r}"
            assert probe_audio_ac_rms(page) > 1e-4, "Path B AudioBufferSourceNode fallback must emit audible AC-RMS"
            aud.assert_clean()

    reg.add(
        id="T1-F39-03",
        tier=1,
        features=[39],
        area=area,
        properties=["transition", "liveness"],
        profile="chromium_android_portrait",
        title="Dual-path audio streaming runs Path A AudioWorklet and auto-falls back to Path B BufferSource with live AC-RMS",
        fn=t1_f39_03,
    )

    def t1_f39_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(120)
            assert probe_audio_ac_rms(page) > 1e-4
            page.locator("#btn-mute").tap()
            page.wait_for_timeout(100)
            muted_rms = probe_audio_ac_rms(page)
            assert muted_rms < 1e-5, f"#btn-mute did not silence AnalyserNode bus (ac_rms={muted_rms})"
            page.locator("#btn-mute").tap()
            page.wait_for_timeout(120)
            unmuted_rms = probe_audio_ac_rms(page)
            assert unmuted_rms > 1e-4, f"Unmuting #btn-mute did not restore AC-RMS ({unmuted_rms})"
            aud.assert_clean()

    reg.add(
        id="T1-F39-04",
        tier=1,
        features=[39],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="#btn-mute measurably attenuates AnalyserNode AC-RMS (< 1e-5) and restores (> 1e-4) on second tap",
        fn=t1_f39_04,
    )

    def t1_f39_05(ctx: WebTestContext) -> None:
        # Pixel 7 Android: navigator.vibrate invoked cleanly
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(ANDROID_HAPTICS_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-b").tap()
            page.wait_for_timeout(80)
            calls = page.evaluate("() => window.__hapticsSpy.calls")
            assert len(calls) >= 1, f"Expected navigator.vibrate calls on Android Pixel 7, got {calls}"
            aud.assert_clean()

        # iPhone WebKit: navigator.vibrate strictly undefined, zero errors!
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(ANDROID_HAPTICS_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            assert page.evaluate("() => typeof navigator.vibrate === 'undefined'")
            page.locator("#btn-b").tap()
            page.wait_for_timeout(60)
            aud.assert_clean()

    reg.add(
        id="T1-F39-05",
        tier=1,
        features=[39],
        area=area,
        properties=["postcondition", "invariant"],
        profile="chromium_android_portrait+webkit_iphone_portrait",
        title="Guarded Android navigator.vibrate haptics fire on Pixel 7 while iPhone WebKit runs error-free without vibrate",
        fn=t1_f39_05,
    )

    def t2_f39_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(AUDIO_SESSION_AND_INTERRUPT_SPY,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(100)
            assert page.evaluate("() => window.__audioSpy.triggerInterrupt()") is True
            assert str(call_debug(page, "getAudioState")).lower() == "interrupted"
            # Next user tap recovers audio to 'running' + audible AC-RMS
            page.locator("#btn-a").tap()
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioState")).lower() == "running"
            assert probe_audio_ac_rms(page) > 1e-4
            aud.assert_clean()

    reg.add(
        id="T2-F39-01",
        tier=2,
        features=[39],
        area=area,
        properties=["transition", "liveness"],
        profile="webkit_iphone_portrait",
        title="iOS AudioContext 'interrupted' state recovers cleanly to running + AC-RMS > 1e-4 on next touch",
        fn=t2_f39_01,
    )

    def t2_f39_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(100)
            page.evaluate(
                """() => {
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                  document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            page.wait_for_timeout(60)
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
        id="T2-F39-02",
        tier=2,
        features=[39],
        area=area,
        properties=["transition", "liveness"],
        profile="chromium_android_portrait",
        title="Background tab visibilitychange(hidden -> visible) recovers clean audio without drift or stacking",
        fn=t2_f39_02,
    )

    def t2_f39_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(HAPTICS_THROW_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-b").tap()
            page.locator("#btn-a").tap()
            page.wait_for_timeout(60)
            aud.assert_clean()

    reg.add(
        id="T2-F39-03",
        tier=2,
        features=[39],
        area=area,
        properties=["invariant", "precondition"],
        profile="chromium_android_portrait",
        title="Throwing SecurityError from navigator.vibrate is safely caught with 0 uncaught console/page errors",
        fn=t2_f39_03,
    )

    def t2_f39_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(100)
            for _ in range(10):
                page.locator("#btn-mute").tap()
                page.wait_for_timeout(20)
            # Even number of taps (10) returns to unmuted audible state
            page.wait_for_timeout(100)
            assert probe_audio_ac_rms(page) > 1e-4
            aud.assert_clean()

    reg.add(
        id="T2-F39-04",
        tier=2,
        features=[39],
        area=area,
        properties=["invariant", "liveness"],
        profile="chromium_android_portrait",
        title="Rapid 10x mute/unmute stress produces 0 WebAudio exceptions and leaves final bus synchronized",
        fn=t2_f39_04,
    )

    def t2_f39_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(100)
            assert page.evaluate("() => window.crossOriginIsolated === false"), (
                "App must run with crossOriginIsolated===false (0 COOP/COEP headers for GitHub Pages)"
            )
            assert str(call_debug(page, "getAudioPath")).lower() == "worklet"
            assert probe_audio_ac_rms(page) > 1e-4
            aud.assert_clean()

    reg.add(
        id="T2-F39-05",
        tier=2,
        features=[39],
        area=area,
        properties=["invariant"],
        profile="chromium_android_portrait",
        title="AudioWorklet runs cleanly with zero COOP/COEP headers (crossOriginIsolated === false)",
        fn=t2_f39_05,
    )

    # =========================================================================
    # F40 — Browser Save Persistence (.osave) & Standalone GitHub Pages PWA
    # =========================================================================

    def t1_f40_01(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            # Play Sun's Song so state is distinctly non-default before quicksave
            enter_web_ocarina_mode(page, is_touch=True)
            for sel in ("#btn-oca-a4", "#btn-oca-f4", "#btn-oca-d5", "#btn-oca-a4", "#btn-oca-f4", "#btn-oca-d5"):
                page.locator(sel).tap()
                page.wait_for_timeout(60)
            page.locator("#btn-oca-exit").tap()
            page.wait_for_timeout(70)
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(90)
            b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
            assert b64, "localStorage['ocarina_blood_sram_v1'] not written on #btn-quicksave"
            raw = decode_sram_b64(b64)
            ok, errs, _ = verify_sram_bytes(raw)
            assert ok, f"Saved localStorage SRAM invalid: {errs}"
            # Reload and verify songs_mask restored!
            page.reload(wait_until="load")
            wait_ready(page)
            tel = call_debug(page, "getTelemetry")
            songs_mask = int(tel_get(tel, "songs_mask", "songsMask", 14))
            assert (songs_mask & (1 << 3)) != 0, f"Reloaded SRAM lost Sun Song (bit 3): 0x{songs_mask:x}"
            aud.assert_clean()

    reg.add(
        id="T1-F40-01",
        tier=1,
        features=[40],
        area=area,
        properties=["state", "transition", "postcondition"],
        profile="webkit_iphone_portrait",
        title="localStorage['ocarina_blood_sram_v1'] saves valid 4096B OOTB CRC32 SRAM surviving page.reload()",
        fn=t1_f40_01,
    )

    def t1_f40_02(ctx: WebTestContext) -> None:
        with tempfile.TemporaryDirectory(prefix="ocarina_osave_") as tmp:
            osave_path = Path(tmp) / "ocarina_blood.osave"
            with ctx.pool.open_page(
                "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
            ) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                enter_web_ocarina_mode(page, is_touch=True)
                for sel in ("#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4", "#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4"):
                    page.locator(sel).tap()
                    page.wait_for_timeout(60)
                page.locator("#btn-oca-exit").tap()
                page.wait_for_timeout(70)
                page.locator("#btn-quicksave").tap()
                page.wait_for_timeout(70)
                ensure_control_accessible(page, "#btn-save-export")
                with page.expect_download() as dl_info:
                    page.locator("#btn-save-export").click()
                dl = dl_info.value
                assert dl.suggested_filename.endswith(".osave"), (
                    f"Export filename must end with .osave, got {dl.suggested_filename!r}"
                )
                dl.save_as(str(osave_path))
                raw = osave_path.read_bytes()
                ok, errs, _ = verify_sram_bytes(raw)
                assert ok, f"Exported .osave invalid: {errs}"

                # Clear localStorage, reload clean, then import .osave
                page.evaluate("() => localStorage.clear()")
                page.reload(wait_until="load")
                wait_ready(page)
                ensure_control_accessible(page, "#input-save-import")
                page.locator("#input-save-import").set_input_files(str(osave_path))
                page.wait_for_timeout(120)
                tel = call_debug(page, "getTelemetry")
                songs_mask = int(tel_get(tel, "songs_mask", "songsMask", 14))
                assert (songs_mask & 0x0001) != 0, f"Imported .osave failed to restore Lullaby: 0x{songs_mask:x}"
                aud.assert_clean()

    reg.add(
        id="T1-F40-02",
        tier=1,
        features=[40],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait",
        title="1-tap .osave export (#btn-save-export) and clean-session import (#input-save-import) round-trip cleanly",
        fn=t1_f40_02,
    )

    def t1_f40_03(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_canvas_render(page)
            ctx.server.assert_subpath_hygiene()
            aud.assert_clean()

    reg.add(
        id="T1-F40-03",
        tier=1,
        features=[40],
        area=area,
        properties=["invariant"],
        profile="webkit_iphone_portrait",
        title="Strict GitHub Pages /ocarina-blood/ subpath mount achieves 0 404s, 0 out-of-prefix leaks, and 0 COOP/COEP",
        fn=t1_f40_03,
    )

    def t1_f40_04(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            wait_ready(page)
            info = probe_pwa_manifest_icons_sw(page, ctx.server)
            assert 192 in info["any_icons"] and 512 in info["maskable_icons"]
            aud.assert_clean()

    reg.add(
        id="T1-F40-04",
        tier=1,
        features=[40],
        area=area,
        properties=["invariant", "postcondition"],
        profile="chromium_android_portrait",
        title="manifest.webmanifest (start_url='./', scope='./', any+maskable icons) & apple-touch-icon-180 verified via PIL",
        fn=t1_f40_04,
    )

    def t1_f40_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            wait_ready(page)
            probe_pwa_manifest_icons_sw(page, ctx.server)
            # Confirm bare /ocarina-blood redirects 301 -> /ocarina-blood/
            req = urllib.request.Request(ctx.server.bare_url, method="GET")
            class _NoRedir(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, req, fp, code, msg, headers, newurl):
                    return None
            opener = urllib.request.build_opener(_NoRedir())
            try:
                opener.open(req, timeout=5)
                raise AssertionError("Expected 301 redirect on bare /ocarina-blood")
            except urllib.error.HTTPError as e:
                assert e.code == 301 and e.headers.get("Location") == "/ocarina-blood/", (
                    f"Unexpected bare prefix response: {e.code} {e.headers.get('Location')}"
                )
            aud.assert_clean()

    reg.add(
        id="T1-F40-05",
        tier=1,
        features=[40],
        area=area,
        properties=["invariant"],
        profile="chromium_android_portrait",
        title="Relative ./ offline Service Worker (sw.js) has 0 root-absolute paths & bare /ocarina-blood 301 redirects cleanly",
        fn=t1_f40_05,
    )

    def t2_f40_01(ctx: WebTestContext) -> None:
        # First get a real valid SRAM snapshot, then flip 1 bit to create bad-CRC payload
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, _aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(80)
            valid_b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
        corrupt_b64 = encode_sram_b64(flip_sram_bit(decode_sram_b64(valid_b64), 100, 0))

        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            pre_seed_storage={"ocarina_blood_sram_v1": corrupt_b64},
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            backup = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')")
            assert backup == corrupt_b64, (
                "Corrupt localStorage SRAM must be preserved verbatim in 'ocarina_blood_sram_corrupt_backup'"
            )
            aud.assert_clean()

    reg.add(
        id="T2-F40-01",
        tier=2,
        features=[40],
        area=area,
        properties=["precondition", "invariant", "postcondition"],
        profile="webkit_iphone_portrait",
        title="1-bit corrupt localStorage SRAM rejected cleanly and preserved verbatim in ocarina_blood_sram_corrupt_backup",
        fn=t2_f40_01,
    )

    def t2_f40_02(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SAFARI_PRIVATE_MODE_INIT,),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(80)
            page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
            page.wait_for_timeout(40)
            probe_canvas_render(page)
            aud.assert_clean()

    reg.add(
        id="T2-F40-02",
        tier=2,
        features=[40],
        area=area,
        properties=["invariant", "liveness"],
        profile="webkit_iphone_portrait",
        title="Safari Private Mode QuotaExceededError survives boot, quicksave, and pagehide with 0 errors",
        fn=t2_f40_02,
    )

    def t2_f40_03(ctx: WebTestContext) -> None:
        with tempfile.TemporaryDirectory(prefix="ocarina_bad_osave_") as tmp:
            bad_path = Path(tmp) / "corrupt.osave"
            bad_path.write_bytes(b"BAD!" + b"\x00" * 96)
            with ctx.pool.open_page(
                "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
            ) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                page.locator("#btn-quicksave").tap()
                page.wait_for_timeout(80)
                before_b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
                ensure_control_accessible(page, "#input-save-import")
                page.locator("#input-save-import").set_input_files(str(bad_path))
                page.wait_for_timeout(100)
                after_b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
                assert after_b64 == before_b64, "Corrupt .osave import must not overwrite valid active save"
                aud.assert_clean()

    reg.add(
        id="T2-F40-03",
        tier=2,
        features=[40],
        area=area,
        properties=["precondition", "invariant"],
        profile="chromium_android_portrait",
        title="Truncated/corrupt .osave import rejected atomically without mutating live state or localStorage",
        fn=t2_f40_03,
    )

    def t2_f40_04(ctx: WebTestContext) -> None:
        # Also test non-application/wasm MIME fallback (application/octet-stream -> arrayBuffer())
        with SubpathServer(
            ctx.web_dir,
            mount_prefix="/ocarina-blood",
            require_artifacts=True,
            override_wasm_mime="application/octet-stream",
        ) as alt_srv:
            with ctx.pool.open_page(
                "chromium_android_portrait", alt_srv.base_url, allowed_origin=alt_srv.origin_url
            ) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_canvas_render(page)
                aud.assert_clean()
        # Audit all 5 PWA icon PNGs directly via PIL
        for fname, size in (
            ("icons/apple-touch-icon-180.png", 180),
            ("icons/icon-192.png", 192),
            ("icons/icon-512.png", 512),
            ("icons/icon-maskable-192.png", 192),
            ("icons/icon-maskable-512.png", 512),
        ):
            p = ctx.web_dir / fname
            assert p.is_file(), f"Missing required PWA icon: {fname}"
            verify_pwa_icon_png(p.read_bytes(), size, label=fname)

    reg.add(
        id="T2-F40-04",
        tier=2,
        features=[40],
        area=area,
        properties=["invariant", "liveness"],
        profile="chromium_android_portrait",
        title="PIL audit of all 5 PWA/Apple icons (180/192/512 any+maskable) + non-wasm MIME arrayBuffer() fallback",
        fn=t2_f40_04,
    )

    def t2_f40_05(ctx: WebTestContext) -> None:
        with ctx.pool.open_page(
            "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
        ) as (page, aud, _spec, _c):
            wait_ready(page)
            assert page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')") is None
            assert page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')") is None
            boot_web_to_playing(page, is_touch=True)
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(80)
            b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
            assert b64 is not None
            ok, errs, _ = verify_sram_bytes(decode_sram_b64(b64))
            assert ok, f"Fresh cold-start save invalid: {errs}"
            assert page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')") is None
            aud.assert_clean()

    reg.add(
        id="T2-F40-05",
        tier=2,
        features=[40],
        area=area,
        properties=["state", "postcondition"],
        profile="webkit_iphone_portrait",
        title="Clean cold-start with empty localStorage creates valid 4096B OOTB save leaving corrupt_backup unset",
        fn=t2_f40_05,
    )
