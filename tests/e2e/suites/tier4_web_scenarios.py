"""Tier 4 Layer 3: Cross-Platform Mobile & Desktop E2E Scenarios + 4 Retina Visual Proof PNGs (10 Tests: T4-E-01..10)."""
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
    probe_analog_stick_full,
    probe_android_contextmenu_guard,
    probe_audio_ac_rms,
    probe_canvas_render,
    probe_ghost_finger_immunity,
    probe_layout_and_targets,
    probe_multitouch_4finger,
    probe_pwa_manifest_icons_sw,
    tel_get,
    wait_ready,
)
from ..sram_png import decode_sram_b64, encode_sram_b64, flip_sram_bit, verify_sram_bytes
from . import WebTestContext, WebTestRegistry


def register_tier4_web(reg: WebTestRegistry) -> None:
    area = "tier4_web_scenarios"

    def t4_e_01(ctx: WebTestContext) -> None:
        """iPhone 15 Pro Portrait full cold-boot first-play + 1s-after-Play Retina PNG proof."""
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE, AUDIO_SESSION_AND_INTERRUPT_SPY),
        ) as (page, aud, spec, _c):
            boot_web_to_playing(page, is_touch=True)
            # OpenGame verification rule: wait after real Play press and verify live 3D + HUD + audio
            page.wait_for_timeout(150)
            probe_canvas_render(page)
            probe_layout_and_targets(page, check_targets=True)
            assert probe_audio_ac_rms(page) > 1e-4
            probe_analog_stick_full(page)
            page.locator("#btn-b").tap()
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(90)
            b64 = page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
            assert b64 and verify_sram_bytes(decode_sram_b64(b64))[0]
            capture_and_verify_retina(
                page,
                spec,
                "iphone15pro_portrait.png",
                artifacts_dir=ctx.artifacts_dir,
                manifest_entries=ctx.manifest_entries,
            )
            page.reload(wait_until="load")
            wait_ready(page)
            ctx.server.assert_subpath_hygiene()
            aud.assert_clean()

    reg.add(
        id="T4-E-01",
        tier=4,
        features=[36, 37, 39, 40],
        area=area,
        properties=["state", "transition", "postcondition", "liveness"],
        profile="webkit_iphone_portrait",
        title="iPhone 15 Pro Portrait full cold-load first-play session + quicksave reload + Retina PNG proof",
        fn=t4_e_01,
    )

    def t4_e_02(ctx: WebTestContext) -> None:
        """iPhone 15 Pro Landscape Switch-style 3-column session + Pause cycling + Landscape Retina PNG."""
        with ctx.pool.open_page(
            "webkit_iphone_landscape",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_canvas_render(page)
            probe_layout_and_targets(page, check_targets=True)
            probe_multitouch_4finger(page)
            capture_and_verify_retina(
                page,
                spec,
                "iphone15pro_landscape.png",
                artifacts_dir=ctx.artifacts_dir,
                manifest_entries=ctx.manifest_entries,
            )
            # Open Pause subscreen, cycle page, and resume cleanly
            page.locator("#btn-start").tap()
            page.wait_for_timeout(80)
            tel_p = call_debug(page, "getTelemetry")
            assert (tel_p["mode"] if isinstance(tel_p, dict) else tel_p[0]) == 3
            page.locator("#btn-r").tap()
            page.wait_for_timeout(60)
            page.locator("#btn-start").tap()
            page.wait_for_timeout(80)
            tel_r = call_debug(page, "getTelemetry")
            assert (tel_r["mode"] if isinstance(tel_r, dict) else tel_r[0]) == 2
            aud.assert_clean()

    reg.add(
        id="T4-E-02",
        tier=4,
        features=[36, 37, 28],
        area=area,
        properties=["state", "transition", "invariant"],
        profile="webkit_iphone_landscape",
        title="iPhone 15 Pro Landscape 3-column Switch-style multi-touch + Pause subscreen + Retina PNG proof",
        fn=t4_e_02,
    )

    def t4_e_03(ctx: WebTestContext) -> None:
        """Android Pixel 7 Portrait strict autoplay + haptics + contextmenu guard + Retina PNG proof."""
        with ctx.pool.open_page(
            "chromium_android_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(ANDROID_HAPTICS_SPY,),
        ) as (page, aud, spec, _c):
            wait_ready(page)
            assert str(call_debug(page, "getAudioState")).lower() in {"suspended", "uninitialized"}
            boot_web_to_playing(page, is_touch=True)
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioState")).lower() == "running"
            assert probe_audio_ac_rms(page) > 1e-4
            probe_layout_and_targets(page, check_targets=True)
            probe_android_contextmenu_guard(page)
            page.locator("#btn-b").tap()
            page.wait_for_timeout(70)
            assert len(page.evaluate("() => window.__hapticsSpy.calls")) >= 1
            page.locator("#btn-quicksave").tap()
            page.wait_for_timeout(80)
            capture_and_verify_retina(
                page,
                spec,
                "pixel7_portrait.png",
                artifacts_dir=ctx.artifacts_dir,
                manifest_entries=ctx.manifest_entries,
            )
            page.reload(wait_until="load")
            wait_ready(page)
            aud.assert_clean()

    reg.add(
        id="T4-E-03",
        tier=4,
        features=[36, 37, 39, 40],
        area=area,
        properties=["precondition", "transition", "postcondition"],
        profile="chromium_android_portrait",
        title="Android Pixel 7 Portrait strict-autoplay unlock + haptics + contextmenu + quicksave + Retina PNG proof",
        fn=t4_e_03,
    )

    def t4_e_04(ctx: WebTestContext) -> None:
        """Android Pixel 7 Landscape Z-Toggle + Strafe + Jump Attack + Landscape Retina PNG proof."""
        with ctx.pool.open_page(
            "chromium_android_landscape",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE,),
        ) as (page, aud, spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_canvas_render(page)
            probe_layout_and_targets(page, check_targets=True)
            if str(call_debug(page, "getZMode")).lower() != "toggle":
                page.locator("#btn-z-mode").tap()
            page.locator("#btn-z").tap()
            page.wait_for_timeout(60)
            dispatch_stick_drag(page, 1.0, 0.0, release=True)
            page.locator("#btn-a").tap()
            page.wait_for_timeout(80)
            capture_and_verify_retina(
                page,
                spec,
                "pixel7_landscape.png",
                artifacts_dir=ctx.artifacts_dir,
                manifest_entries=ctx.manifest_entries,
            )
            aud.assert_clean()

    reg.add(
        id="T4-E-04",
        tier=4,
        features=[36, 37, 10],
        area=area,
        properties=["transition", "postcondition", "invariant"],
        profile="chromium_android_landscape",
        title="Android Pixel 7 Landscape Z-Toggle + analog strafe + dynamic A button + Retina PNG proof",
        fn=t4_e_04,
    )

    def t4_e_05(ctx: WebTestContext) -> None:
        """Cross-Device .osave Handoff: Android Pixel 7 Chromium -> iPhone 15 Pro WebKit!"""
        with tempfile.TemporaryDirectory(prefix="ocarina_crossdev_") as tmp:
            osave_file = Path(tmp) / "android_to_iphone.osave"
            # Step 1: Play on Android Pixel 7, learn Zelda's Lullaby, export .osave
            with ctx.pool.open_page(
                "chromium_android_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
            ) as (android_page, android_aud, _spec, _c):
                boot_web_to_playing(android_page, is_touch=True)
                enter_web_ocarina_mode(android_page, is_touch=True)
                for sel in ("#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4", "#btn-oca-b4", "#btn-oca-d5", "#btn-oca-a4"):
                    android_page.locator(sel).tap()
                    android_page.wait_for_timeout(60)
                android_page.locator("#btn-oca-exit").tap()
                android_page.wait_for_timeout(60)
                android_page.locator("#btn-quicksave").tap()
                android_page.wait_for_timeout(60)
                ensure_control_accessible(android_page, "#btn-save-export")
                with android_page.expect_download() as dl_info:
                    android_page.locator("#btn-save-export").click()
                dl_info.value.save_as(str(osave_file))
                ok, errs, _ = verify_sram_bytes(osave_file.read_bytes())
                assert ok, f"Android exported .osave invalid: {errs}"
                android_aud.assert_clean()

            # Step 2: Import exact .osave into brand-new empty iPhone 15 Pro WebKit context!
            with ctx.pool.open_page(
                "webkit_iphone_portrait", ctx.server.base_url, allowed_origin=ctx.server.origin_url
            ) as (ios_page, ios_aud, _spec, _c):
                wait_ready(ios_page)
                ensure_control_accessible(ios_page, "#input-save-import")
                ios_page.locator("#input-save-import").set_input_files(str(osave_file))
                ios_page.wait_for_timeout(120)
                tel = call_debug(ios_page, "getTelemetry")
                songs = int(tel_get(tel, "songs_mask", "songsMask", 14))
                assert (songs & 0x0001) != 0, f"iPhone import lost Android Lullaby progress: 0x{songs:x}"
                b64 = ios_page.evaluate("() => localStorage.getItem('ocarina_blood_sram_v1')")
                assert b64 and verify_sram_bytes(decode_sram_b64(b64))[0]
                ios_aud.assert_clean()

    reg.add(
        id="T4-E-05",
        tier=4,
        features=[40, 4, 29, 38],
        area=area,
        properties=["transition", "postcondition"],
        profile="chromium_android_portrait->webkit_iphone_portrait",
        title="Cross-Device .osave Handoff: Android Pixel 7 export imported seamlessly on fresh iPhone 15 Pro WebKit",
        fn=t4_e_05,
    )

    def t4_e_06(ctx: WebTestContext) -> None:
        """Compact 360x740 Android full Ocarina Recital + Song Sheet <dialog> + restore."""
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
            close_btn = page.locator("#song-sheet-dialog button")
            if close_btn.count() > 0:
                close_btn.first.tap()
            else:
                page.keyboard.press("Escape")
            page.wait_for_timeout(60)
            for sel in ("#btn-oca-a4", "#btn-oca-f4", "#btn-oca-d5", "#btn-oca-a4", "#btn-oca-f4", "#btn-oca-d5"):
                page.locator(sel).tap()
                page.wait_for_timeout(70)
            assert probe_audio_ac_rms(page) > 1e-4
            page.locator("#btn-oca-exit").tap()
            page.wait_for_timeout(80)
            assert not call_debug(page, "isOcarinaPadVisible")
            aud.assert_clean()

    reg.add(
        id="T4-E-06",
        tier=4,
        features=[36, 38, 39],
        area=area,
        properties=["state", "transition", "postcondition"],
        profile="chromium_android_compact",
        title="Compact 360x740 Android Ocarina auto-morph recital + Song Sheet <dialog> + live audio + exit",
        fn=t4_e_06,
    )

    def t4_e_07(ctx: WebTestContext) -> None:
        """iPhone ProMotion 120 Hz + Background App Switch + 'interrupted' Audio + Ghost-Finger Recovery."""
        with ctx.pool.open_page(
            "webkit_iphone_portrait",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(SYNTHETIC_POINTER_CAPTURE_BRIDGE, RAF_VIRTUAL_CLOCK_HARNESS, AUDIO_SESSION_AND_INTERRUPT_SPY),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=True)
            probe_120hz_fixed_step(page)
            probe_ghost_finger_immunity(page)
            page.evaluate("() => window.__audioSpy.triggerInterrupt()")
            page.locator("#btn-a").tap()
            page.evaluate("() => window.__rAFClock.step(10, 1000 / 60)")
            assert str(call_debug(page, "getAudioState")).lower() == "running"
            aud.assert_clean()

    reg.add(
        id="T4-E-07",
        tier=4,
        features=[36, 37, 39, 40],
        area=area,
        properties=["invariant", "liveness", "transition"],
        profile="webkit_iphone_portrait",
        title="iPhone ProMotion 120 Hz + App Switch + 'interrupted' Audio + Ghost-Finger full recovery",
        fn=t4_e_07,
    )

    def t4_e_08(ctx: WebTestContext) -> None:
        """GitHub Pages /ocarina-blood/ Subpath PWA & Offline Bundle Audit on iPhone + Pixel 7."""
        for pk in ("webkit_iphone_portrait", "chromium_android_portrait"):
            with ctx.pool.open_page(pk, ctx.server.base_url, allowed_origin=ctx.server.origin_url) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                probe_canvas_render(page)
                probe_pwa_manifest_icons_sw(page, ctx.server)
                ctx.server.assert_subpath_hygiene()
                aud.assert_clean()

    reg.add(
        id="T4-E-08",
        tier=4,
        features=[36, 39, 40],
        area=area,
        properties=["invariant", "postcondition"],
        profile="webkit_iphone_portrait+chromium_android_portrait",
        title="GitHub Pages /ocarina-blood/ Subpath PWA, PIL Icons (any+maskable+180), sw.js & 0 COOP/COEP audit",
        fn=t4_e_08,
    )

    def t4_e_09(ctx: WebTestContext) -> None:
        """Hostile Mobile Resilience: Corrupt localStorage + Corrupt .osave + Safari Private Mode + 2nd-Run Cleanliness."""
        with tempfile.TemporaryDirectory(prefix="ocarina_t4e09_") as tmp:
            bad_osave = Path(tmp) / "bad.osave"
            bad_osave.write_bytes(b"NOPE" * 20)
            with ctx.pool.open_page(
                "webkit_iphone_portrait",
                ctx.server.base_url,
                allowed_origin=ctx.server.origin_url,
                pre_seed_storage={"ocarina_blood_sram_v1": "INVALID_BASE64!!!"},
            ) as (page, aud, _spec, _c):
                boot_web_to_playing(page, is_touch=True)
                assert page.evaluate("() => localStorage.getItem('ocarina_blood_sram_corrupt_backup')") == "INVALID_BASE64!!!"
                ensure_control_accessible(page, "#input-save-import")
                page.locator("#input-save-import").set_input_files(str(bad_osave))
                page.wait_for_timeout(80)
                # Inject Private Mode QuotaExceededError & verify zero uncaught errors
                page.evaluate(
                    "() => { Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); }; }"
                )
                page.locator("#btn-quicksave").tap()
                page.wait_for_timeout(60)
                probe_canvas_render(page)
                aud.assert_clean()

    reg.add(
        id="T4-E-09",
        tier=4,
        features=[36, 40, 4],
        area=area,
        properties=["invariant", "liveness", "precondition"],
        profile="webkit_iphone_portrait",
        title="Hostile Mobile Resilience: Corrupt localStorage backup + bad .osave reject + Safari Private Mode",
        fn=t4_e_09,
    )

    def t4_e_10(ctx: WebTestContext) -> None:
        """Desktop 1280x800 Keyboard + Web Gamepad + Virtual Deck Toggle + Path B LAN HTTP Fallback Audio + 2nd-run BGM check."""
        with ctx.pool.open_page(
            "chromium_desktop",
            ctx.server.base_url,
            allowed_origin=ctx.server.origin_url,
            init_scripts=(MOCK_GAMEPAD_INIT, NON_SECURE_AUDIO_FALLBACK_INIT),
        ) as (page, aud, _spec, _c):
            boot_web_to_playing(page, is_touch=False)
            page.wait_for_timeout(120)
            assert str(call_debug(page, "getAudioPath")).lower() in {"buffer-source", "fallback"}
            rms1 = probe_audio_ac_rms(page)
            assert rms1 > 1e-4, f"Desktop Path B fallback audio silent: {rms1}"
            # Keyboard WASD + Alt stealth + Gamepad + Controls Toggle
            page.keyboard.down("KeyW")
            page.keyboard.down("AltLeft")
            page.wait_for_timeout(60)
            assert 30 <= call_debug(page, "getInputState")["stickY"] <= 80
            page.keyboard.up("AltLeft")
            page.keyboard.up("KeyW")
            page.evaluate("() => { window.__mockGamepad.axes = [0, -0.95, 0, 0]; }")
            page.wait_for_timeout(80)
            assert call_debug(page, "getInputState")["stickY"] > 80
            page.evaluate("() => { window.__mockGamepad.axes = [0, 0, 0, 0]; }")
            ensure_control_accessible(page, "#btn-controls-toggle")
            page.locator("#btn-controls-toggle").click()
            page.wait_for_timeout(50)
            assert page.evaluate("() => getComputedStyle(document.getElementById('controller-deck')).display !== 'none'")
            # Verify Pause -> Resume 2nd run does not stack duplicate BGM RMS (OpenGame audio rule!)
            page.keyboard.press("Enter")
            page.wait_for_timeout(70)
            page.keyboard.press("Enter")
            page.wait_for_timeout(100)
            rms2 = probe_audio_ac_rms(page)
            assert rms2 > 1e-4 and rms2 < rms1 * 2.5, f"Possible stacked audio loop after resume: rms1={rms1} rms2={rms2}"
            aud.assert_clean()

    reg.add(
        id="T4-E-10",
        tier=4,
        features=[36, 37, 39],
        area=area,
        properties=["transition", "invariant", "liveness"],
        profile="chromium_desktop",
        title="Desktop 1280x800 Keyboard + Web Gamepad + Virtual Deck Toggle + Path B LAN HTTP Fallback Audio",
        fn=t4_e_10,
    )
