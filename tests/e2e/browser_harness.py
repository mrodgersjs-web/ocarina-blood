"""6-Profile Cross-Platform Playwright Manager (WebKit iOS + Chromium Android/Desktop) & 7 Opt-In Init Scripts."""
from __future__ import annotations

import os
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Dict, Iterator, List, Optional, Sequence

from playwright.sync_api import Browser, BrowserContext, Page, Playwright, Response, sync_playwright

os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")


@dataclass(frozen=True)
class ProfileSpec:
    key: str
    engine: str  # "webkit" | "chromium"
    base_device: Optional[str]
    css_width: int
    css_height: int
    dpr: float
    has_touch: bool
    is_mobile: bool
    landscape: bool = False


PROFILES: Dict[str, ProfileSpec] = {
    "webkit_iphone_portrait": ProfileSpec(
        key="webkit_iphone_portrait",
        engine="webkit",
        base_device="iPhone 15 Pro",
        css_width=393,
        css_height=659,
        dpr=3.0,
        has_touch=True,
        is_mobile=True,
        landscape=False,
    ),
    "webkit_iphone_landscape": ProfileSpec(
        key="webkit_iphone_landscape",
        engine="webkit",
        base_device="iPhone 15 Pro",
        css_width=852,
        css_height=393,
        dpr=3.0,
        has_touch=True,
        is_mobile=True,
        landscape=True,
    ),
    "chromium_android_portrait": ProfileSpec(
        key="chromium_android_portrait",
        engine="chromium",
        base_device="Pixel 7",
        css_width=412,
        css_height=839,
        dpr=2.625,
        has_touch=True,
        is_mobile=True,
        landscape=False,
    ),
    "chromium_android_landscape": ProfileSpec(
        key="chromium_android_landscape",
        engine="chromium",
        base_device="Pixel 7",
        css_width=915,
        css_height=412,
        dpr=2.625,
        has_touch=True,
        is_mobile=True,
        landscape=True,
    ),
    "chromium_android_compact": ProfileSpec(
        key="chromium_android_compact",
        engine="chromium",
        base_device="Pixel 7",
        css_width=360,
        css_height=740,
        dpr=3.0,
        has_touch=True,
        is_mobile=True,
        landscape=False,
    ),
    "chromium_desktop": ProfileSpec(
        key="chromium_desktop",
        engine="chromium",
        base_device=None,
        css_width=1280,
        css_height=800,
        dpr=1.0,
        has_touch=False,
        is_mobile=False,
        landscape=True,
    ),
}

MOBILE_PROFILE_KEYS = (
    "webkit_iphone_portrait",
    "webkit_iphone_landscape",
    "chromium_android_portrait",
    "chromium_android_landscape",
    "chromium_android_compact",
)

ALL_PROFILE_KEYS = tuple(PROFILES.keys())

# =============================================================================
# 7 Scoped Opt-In Init Scripts (NEVER injected unless a test explicitly asks!)
# =============================================================================

# 1. Synthetic Pointer Capture Bridge (ONLY for synthetic pointerId >= 1000; native tap() untouched!)
SYNTHETIC_POINTER_CAPTURE_BRIDGE = r"""
(() => {
  const captures = new WeakMap();
  const origSet = Element.prototype.setPointerCapture;
  const origRel = Element.prototype.releasePointerCapture;
  const origHas = Element.prototype.hasPointerCapture;

  Element.prototype.setPointerCapture = function(pointerId) {
    if (pointerId >= 1000) {
      let s = captures.get(this);
      if (!s) { s = new Set(); captures.set(this, s); }
      s.add(pointerId);
      return;
    }
    return origSet.call(this, pointerId);
  };
  Element.prototype.releasePointerCapture = function(pointerId) {
    if (pointerId >= 1000) {
      const s = captures.get(this);
      if (s) s.delete(pointerId);
      return;
    }
    return origRel.call(this, pointerId);
  };
  Element.prototype.hasPointerCapture = function(pointerId) {
    if (pointerId >= 1000) {
      const s = captures.get(this);
      return !!(s && s.has(pointerId));
    }
    return origHas.call(this, pointerId);
  };
})();
"""

# 2. Virtual rAF Clock Harness for bare 120 Hz ProMotion & +5000ms lag-spike clamp checks
RAF_VIRTUAL_CLOCK_HARNESS = r"""
(() => {
  let vNow = 1000.0;
  let nextId = 1;
  let queue = new Map();
  let autoPump = true;
  const origPerfNow = performance.now.bind(performance);
  const origRAF = window.requestAnimationFrame.bind(window);
  const origCancel = window.cancelAnimationFrame.bind(window);

  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => vNow,
  });

  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  function runOneTick(dtMs) {
    vNow += dtMs;
    const entries = Array.from(queue.entries());
    queue.clear();
    for (const [, cb] of entries) {
      try { cb(vNow); } catch (err) { setTimeout(() => { throw err; }, 0); }
    }
  }

  // Gentle real-time pump until test takes explicit control via __rAFClock.pauseAuto()
  let bootPumpTimer = setInterval(() => {
    if (autoPump && queue.size > 0) runOneTick(1000 / 60);
  }, 16);

  window.__rAFClock = {
    pauseAuto() { autoPump = false; clearInterval(bootPumpTimer); },
    step(count, dtMs) {
      autoPump = false;
      clearInterval(bootPumpTimer);
      for (let i = 0; i < count; i++) runOneTick(dtMs);
      return vNow;
    },
    jump(dtMs) {
      autoPump = false;
      clearInterval(bootPumpTimer);
      runOneTick(dtMs);
      return vNow;
    },
    now: () => vNow,
    pendingCount: () => queue.size,
  };
})();
"""

# 3. iOS navigator.audioSession + AudioContext 'interrupted' recovery spy
AUDIO_SESSION_AND_INTERRUPT_SPY = r"""
(() => {
  const spy = {
    audioSessionAssignments: [],
    ctxCreated: false,
    initialState: null,
    ctx: null,
    resumeCalls: 0,
    interrupted: false,
    triggerInterrupt() {
      if (!this.ctx) return false;
      this.interrupted = true;
      Object.defineProperty(this.ctx, 'state', {
        configurable: true,
        get: () => (this.interrupted ? 'interrupted' : this._origStateGetter.call(this.ctx)),
      });
      const ev = new Event('statechange');
      this.ctx.dispatchEvent(ev);
      if (typeof this.ctx.onstatechange === 'function') this.ctx.onstatechange(ev);
      return true;
    },
  };
  window.__audioSpy = spy;

  let sessionType = 'auto';
  const sessionObj = {
    get type() { return sessionType; },
    set type(val) {
      sessionType = String(val);
      spy.audioSessionAssignments.push({
        type: sessionType,
        beforeAudioContext: !spy.ctxCreated,
      });
    },
  };
  try {
    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      get: () => sessionObj,
    });
  } catch {}

  const OrigAC = window.AudioContext || window.webkitAudioContext;
  if (OrigAC) {
    const stateDesc = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state');
    const origResume = OrigAC.prototype.resume;
    OrigAC.prototype.resume = function() {
      spy.resumeCalls++;
      if (spy.interrupted && this === spy.ctx) {
        spy.interrupted = false;
      }
      return origResume.call(this);
    };
    const WrappedAC = function(...args) {
      spy.ctxCreated = true;
      const inst = new OrigAC(...args);
      spy.ctx = inst;
      spy._origStateGetter = stateDesc ? stateDesc.get : () => 'running';
      spy.initialState = inst.state;
      return inst;
    };
    WrappedAC.prototype = OrigAC.prototype;
    window.AudioContext = WrappedAC;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedAC;
  }
})();
"""

# 4a. Android navigator.vibrate spy (keeps WebKit navigator.vibrate strictly undefined!)
ANDROID_HAPTICS_SPY = r"""
(() => {
  window.__hapticsSpy = { calls: [], hadNativeVibrate: typeof navigator.vibrate === 'function' };
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate = function(pattern) {
      window.__hapticsSpy.calls.push(pattern);
      return true;
    };
  }
})();
"""

# 4b. Throwing navigator.vibrate fault-injection script
HAPTICS_THROW_INIT = r"""
(() => {
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate = function() {
      throw new DOMException('Vibration blocked by browser policy', 'SecurityError');
    };
  }
})();
"""

# 5. Non-Secure HTTP LAN fallback audio trigger (disables AudioWorklet -> forces Path B BufferSource)
NON_SECURE_AUDIO_FALLBACK_INIT = r"""
(() => {
  try {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
  } catch {}
  try {
    Object.defineProperty(AudioContext.prototype, 'audioWorklet', { configurable: true, get: () => undefined });
  } catch {}
  try {
    delete window.AudioWorkletNode;
  } catch {}
})();
"""

# 6. Safari Private Mode QuotaExceededError storage simulator
SAFARI_PRIVATE_MODE_INIT = r"""
(() => {
  Storage.prototype.setItem = function() {
    throw new DOMException('QuotaExceededError', 'QuotaExceededError');
  };
})();
"""

# 7. Mock Standard Web Gamepad API for Desktop gamepad tests
MOCK_GAMEPAD_INIT = r"""
(() => {
  const gp = {
    id: 'Standard Gamepad (E2E Mock)',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  window.__mockGamepad = gp;
  navigator.getGamepads = () => [gp];
})();
"""


@dataclass
class PageAuditor:
    console_errors: List[str] = field(default_factory=list)
    page_errors: List[str] = field(default_factory=list)
    failed_requests: List[str] = field(default_factory=list)
    http_errors: List[str] = field(default_factory=list)
    coop_coep_violations: List[str] = field(default_factory=list)
    external_requests: List[str] = field(default_factory=list)

    def attach(self, page: Page, allowed_origin: str) -> None:
        def on_console(msg: Any) -> None:
            if msg.type == "error":
                self.console_errors.append(msg.text)

        def on_pageerror(err: Any) -> None:
            self.page_errors.append(str(err))

        def on_reqfailed(req: Any) -> None:
            self.failed_requests.append(f"{req.method} {req.url}: {req.failure}")

        def on_response(resp: Response) -> None:
            url = resp.url
            if url.startswith("http://") or url.startswith("https://"):
                if not url.startswith(allowed_origin):
                    self.external_requests.append(url)
            if resp.status >= 400:
                self.http_errors.append(f"{resp.status} {url}")
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            if "cross-origin-opener-policy" in hdrs:
                self.coop_coep_violations.append(f"COOP on {url}")
            if "cross-origin-embedder-policy" in hdrs:
                self.coop_coep_violations.append(f"COEP on {url}")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("requestfailed", on_reqfailed)
        page.on("response", on_response)

    def assert_clean(self, *, allow_http_error: bool = False, allow_console_error: bool = False) -> None:
        if not allow_console_error:
            assert not self.console_errors, f"Console errors detected: {self.console_errors}"
            assert not self.page_errors, f"Uncaught page errors detected: {self.page_errors}"
        if not allow_http_error:
            assert not self.failed_requests, f"Failed requests detected: {self.failed_requests}"
            assert not self.http_errors, f"HTTP >= 400 responses detected: {self.http_errors}"
        assert not self.coop_coep_violations, f"COOP/COEP headers forbidden on GitHub Pages: {self.coop_coep_violations}"
        assert not self.external_requests, f"Forbidden external network requests: {self.external_requests}"


class BrowserPool:
    """Manages one shared WebKit + one shared Chromium browser process across an E2E session."""

    def __init__(self) -> None:
        self._pw: Optional[Playwright] = None
        self._browsers: Dict[str, Browser] = {}

    def start(self) -> "BrowserPool":
        self._pw = sync_playwright().start()
        return self

    def stop(self) -> None:
        for b in list(self._browsers.values()):
            try:
                b.close()
            except Exception:
                pass
        self._browsers.clear()
        if self._pw is not None:
            try:
                self._pw.stop()
            except Exception:
                pass
            self._pw = None

    def __enter__(self) -> "BrowserPool":
        return self.start()

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        self.stop()

    def _get_browser(self, engine: str) -> Browser:
        assert self._pw is not None, "BrowserPool not started"
        if engine not in self._browsers:
            if engine == "webkit":
                self._browsers[engine] = self._pw.webkit.launch(headless=True)
            elif engine == "chromium":
                # Live-verified Chrome 159 strict autoplay flag (enforces suspended -> running on first gesture!)
                self._browsers[engine] = self._pw.chromium.launch(
                    headless=True,
                    args=["--autoplay-policy=document-user-activation-required"],
                )
            else:
                raise ValueError(f"Unsupported engine: {engine}")
        return self._browsers[engine]

    def _context_kwargs(self, spec: ProfileSpec, *, reduced_motion: Optional[str] = None) -> Dict[str, Any]:
        assert self._pw is not None
        opts: Dict[str, Any] = {}
        if spec.base_device:
            dev = self._pw.devices[spec.base_device]
            opts = {k: v for k, v in dev.items() if k != "default_browser_type"}
        opts["viewport"] = {"width": spec.css_width, "height": spec.css_height}
        opts["screen"] = {"width": spec.css_width, "height": spec.css_height}
        opts["device_scale_factor"] = spec.dpr
        opts["has_touch"] = spec.has_touch
        opts["is_mobile"] = spec.is_mobile
        opts["accept_downloads"] = True
        if reduced_motion is not None:
            opts["reduced_motion"] = reduced_motion
        return opts

    @contextmanager
    def open_page(
        self,
        profile_key: str,
        url: str,
        *,
        allowed_origin: str,
        init_scripts: Sequence[str] = (),
        pre_seed_storage: Optional[Dict[str, str]] = None,
        reduced_motion: Optional[str] = None,
        wait_until: str = "load",
    ) -> Iterator[tuple[Page, PageAuditor, ProfileSpec, BrowserContext]]:
        spec = PROFILES[profile_key]
        browser = self._get_browser(spec.engine)
        ctx = browser.new_context(**self._context_kwargs(spec, reduced_motion=reduced_motion))
        try:
            if pre_seed_storage:
                seed_js = "\n".join(
                    f"try {{ localStorage.setItem({k!r}, {v!r}); }} catch {{}}"
                    for k, v in pre_seed_storage.items()
                )
                ctx.add_init_script(
                    f"if (!window.__ocarinaPreSeeded) {{ window.__ocarinaPreSeeded = true; {seed_js} }}"
                )
            for script in init_scripts:
                ctx.add_init_script(script)
            page = ctx.new_page()
            auditor = PageAuditor()
            auditor.attach(page, allowed_origin)
            page.goto(url, wait_until=wait_until, timeout=15000)
            yield page, auditor, spec, ctx
        finally:
            try:
                ctx.close()
            except Exception:
                pass
