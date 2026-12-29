/* Cross-Platform Multi-Touch N64 Virtual Controller, 360° Analog Stick,
 * Hold/Toggle Z-Target, Auto-Morph Ocarina Pad, Desktop Keyboard & Web Gamepad API
 * - Canonical 16-bit N64 buttons (0x0001..0x2000) + signed [-127..+127] Y-up stick
 * - Radial clamp hypot <= 127 & 12% deadzone; zero stuck inputs on pointercancel/blur/visibilitychange
 * - Android Chrome contextmenu/selection guard & guarded navigator.vibrate micro-haptics
 */

export const BTN_A = 0x0001;
export const BTN_B = 0x0002;
export const BTN_Z = 0x0004;
export const BTN_R = 0x0008;
export const BTN_L = 0x0010;
export const BTN_START = 0x0020;
export const BTN_C_UP = 0x0040;
export const BTN_C_DOWN = 0x0080;
export const BTN_C_LEFT = 0x0100;
export const BTN_C_RIGHT = 0x0200;
export const BTN_D_UP = 0x0400;
export const BTN_D_DOWN = 0x0800;
export const BTN_D_LEFT = 0x1000;
export const BTN_D_RIGHT = 0x2000;
export const BTN_VALID_MASK = 0x3FFF;

const STICK_MAX = 127;
const STICK_DEADZONE = 0.12;
const GAMEPAD_STICK_DEADZONE = 0.15;
const GAMEPAD_C_DEADZONE = 0.50;
const ZMODE_STORAGE_KEY = 'ocarina_blood_zmode_v1';

const KEY_BUTTON_MAP = Object.freeze({
  KeyJ: BTN_A,
  Enter: BTN_A,
  NumpadEnter: BTN_A,
  KeyX: BTN_A,
  KeyK: BTN_B,
  KeyZ: BTN_B,
  ShiftLeft: BTN_Z,
  ShiftRight: BTN_Z,
  KeyL: BTN_Z,
  KeyU: BTN_R,
  KeyE: BTN_R,
  KeyM: BTN_L,
  KeyC: BTN_L,
  Space: BTN_START,
  Escape: BTN_START,
  KeyI: BTN_C_UP,
  Numpad8: BTN_C_UP,
  KeyO: BTN_C_LEFT,
  Numpad4: BTN_C_LEFT,
  KeyP: BTN_C_DOWN,
  Numpad2: BTN_C_DOWN,
  Semicolon: BTN_C_RIGHT,
  Numpad6: BTN_C_RIGHT,
  KeyQ: BTN_D_UP,
  Digit1: BTN_D_UP,
});

const STICK_KEY_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

function readStoredZMode() {
  try {
    return globalThis.localStorage?.getItem(ZMODE_STORAGE_KEY) === 'toggle' ? 'toggle' : 'hold';
  } catch {
    return 'hold';
  }
}

function writeStoredZMode(mode) {
  try {
    globalThis.localStorage?.setItem(ZMODE_STORAGE_KEY, mode);
  } catch {}
}

export function triggerHaptic(ms = 8) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Safe no-op on restricted contexts / pre-activation
    }
  }
}

function trySetPointerCapture(el, pointerId) {
  if (el && typeof el.setPointerCapture === 'function') {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Synthetic PointerEvents throw NotFoundError; window listeners handle move/up/cancel
    }
  }
}

function isEditableElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(el.isContentEditable);
}

/**
 * Evaluates an anchored circular analog stick (Y-up: dragging UP -> +127, RIGHT -> +127).
 * Applies 12% radial deadzone and guarantees integer hypot(sx, sy) <= 127.
 */
function evaluateStick(zoneEl, clientX, clientY) {
  const rect = zoneEl.getBoundingClientRect();
  const maxR = Math.min(rect.width, rect.height) * 0.42;
  if (maxR <= 0) {
    return { sx: 0, sy: 0, px: 0, py: 0 };
  }
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const dxScreen = clientX - cx;
  const dyScreen = clientY - cy;
  const dist = Math.hypot(dxScreen, dyScreen);

  // Visual knob offset clamped smoothly to maxR
  const visualScale = dist > maxR ? maxR / dist : 1;
  const px = dxScreen * visualScale;
  const py = dyScreen * visualScale;

  const norm = Math.min(1, dist / maxR);
  if (norm <= STICK_DEADZONE || dist <= 0) {
    return { sx: 0, sy: 0, px, py };
  }

  // Screen Y increases downward; N64 stick_y > 0 means Forward/Up
  const dirX = dxScreen / dist;
  const dirY = -dyScreen / dist;
  const sx = Math.trunc(dirX * norm * STICK_MAX);
  const sy = Math.trunc(dirY * norm * STICK_MAX);
  return { sx, sy, px, py };
}

export class InputController {
  #els;
  #onFirstGesture;
  #onQuickSave;
  #onGamepadChange;
  #buttonBindings = []; // [{ el, bit, id, isZMain }]
  #activePointers = new Map();
  #heldKeys = new Set();
  #pulseFrames = new Uint8Array(14);
  #handledEvents = new WeakSet();
  #lastTouchPointerMs = -1e9;
  #zMode = 'hold'; // 'hold' | 'toggle'
  #zToggleLatched = false;
  #ocarinaActive = false;
  #lastVisualMask = -1;
  #lastVisualStickKey = '';
  #lastHapticMs = 0;
  #cleanups = [];
  #destroyed = false;

  constructor({
    deckEl,
    stickZoneEl,
    stickEl,
    stickPuckEl,
    btnAEl,
    btnBEl,
    btnZEl,
    btnZModeEl,
    btnREl,
    btnLEl,
    btnStartEl,
    btnOcarinaEl,
    btnCUpEl,
    btnCDownEl,
    btnCLeftEl,
    btnCRightEl,
    btnOcaD4El,
    btnOcaF4El,
    btnOcaA4El,
    btnOcaB4El,
    btnOcaD5El,
    btnOcaFlatEl,
    btnOcaSharpEl,
    btnOcaExitEl,
    canvasEl,
    songDialogEl,
    errorCardEl,
    statusToastEl,
    onFirstGesture,
    onQuickSave,
    onGamepadChange,
  }) {
    this.#els = {
      deckEl,
      stickZoneEl,
      stickEl,
      stickPuckEl,
      btnAEl,
      btnBEl,
      btnZEl,
      btnZModeEl,
      btnREl,
      btnLEl,
      btnStartEl,
      btnOcarinaEl,
      btnCUpEl,
      btnCDownEl,
      btnCLeftEl,
      btnCRightEl,
      btnOcaD4El,
      btnOcaF4El,
      btnOcaA4El,
      btnOcaB4El,
      btnOcaD5El,
      btnOcaFlatEl,
      btnOcaSharpEl,
      btnOcaExitEl,
      canvasEl,
      songDialogEl,
      errorCardEl,
      statusToastEl,
    };
    this.#onFirstGesture = typeof onFirstGesture === 'function' ? onFirstGesture : null;
    this.#onQuickSave = typeof onQuickSave === 'function' ? onQuickSave : null;
    this.#onGamepadChange = typeof onGamepadChange === 'function' ? onGamepadChange : null;

    this.#zMode = readStoredZMode();
    this.#registerButtons();
    this.#bindEvents();
    this.#syncZModeUi();
    this.#syncVisuals(0, 0, 0, false);
  }

  #registerButtons() {
    const e = this.#els;
    const defs = [
      { el: e.btnAEl, bit: BTN_A, id: 'btn-a', isZMain: false },
      { el: e.btnBEl, bit: BTN_B, id: 'btn-b', isZMain: false },
      { el: e.btnZEl, bit: BTN_Z, id: 'btn-z', isZMain: true },
      { el: e.btnREl, bit: BTN_R, id: 'btn-r', isZMain: false },
      { el: e.btnLEl, bit: BTN_L, id: 'btn-l', isZMain: false },
      { el: e.btnStartEl, bit: BTN_START, id: 'btn-start', isZMain: false },
      { el: e.btnOcarinaEl, bit: BTN_D_UP, id: 'btn-ocarina', isZMain: false },
      { el: e.btnCUpEl, bit: BTN_C_UP, id: 'btn-c-up', isZMain: false },
      { el: e.btnCDownEl, bit: BTN_C_DOWN, id: 'btn-c-down', isZMain: false },
      { el: e.btnCLeftEl, bit: BTN_C_LEFT, id: 'btn-c-left', isZMain: false },
      { el: e.btnCRightEl, bit: BTN_C_RIGHT, id: 'btn-c-right', isZMain: false },
      // Auto-Morph Ocarina Pad buttons (momentary hold/press directly to canonical N64 bits)
      { el: e.btnOcaD4El, bit: BTN_A, id: 'btn-oca-d4', isZMain: false },
      { el: e.btnOcaF4El, bit: BTN_C_DOWN, id: 'btn-oca-f4', isZMain: false },
      { el: e.btnOcaA4El, bit: BTN_C_RIGHT, id: 'btn-oca-a4', isZMain: false },
      { el: e.btnOcaB4El, bit: BTN_C_LEFT, id: 'btn-oca-b4', isZMain: false },
      { el: e.btnOcaD5El, bit: BTN_C_UP, id: 'btn-oca-d5', isZMain: false },
      { el: e.btnOcaFlatEl, bit: BTN_Z, id: 'btn-oca-flat', isZMain: false },
      { el: e.btnOcaSharpEl, bit: BTN_R, id: 'btn-oca-sharp', isZMain: false },
      { el: e.btnOcaExitEl, bit: BTN_B, id: 'btn-oca-exit', isZMain: false },
    ];
    for (const d of defs) {
      if (d.el) this.#buttonBindings.push(d);
    }
  }

  #listen(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    this.#cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  #notifyGesture() {
    if (this.#onFirstGesture) {
      try {
        this.#onFirstGesture();
      } catch {}
    }
  }

  #latchBits(mask, frames = 1) {
    for (let bit = 0; bit < 14; bit++) {
      if ((mask & (1 << bit)) !== 0) {
        if (this.#pulseFrames[bit] < frames) {
          this.#pulseFrames[bit] = frames;
        }
      }
    }
  }

  #purgeTouchFallbackPointers() {
    if (this.#activePointers.size === 0) return;
    for (const key of this.#activePointers.keys()) {
      if (key < 0) {
        this.#activePointers.delete(key);
      }
    }
  }

  #syncZModeUi() {
    const btn = this.#els.btnZModeEl;
    if (!btn) return;
    btn.dataset.zMode = this.#zMode;
    btn.setAttribute('aria-pressed', this.#zMode === 'toggle' ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      this.#zMode === 'toggle'
        ? 'Z-Target mode: Toggle (tap to switch to Hold)'
        : 'Z-Target mode: Hold (tap to switch to Toggle)',
    );
    const labelSpan = btn.querySelector('.zmode-label');
    if (labelSpan) {
      labelSpan.textContent = this.#zMode === 'toggle' ? 'TOG' : 'HOLD';
    }
  }

  getZMode() {
    return this.#zMode;
  }

  setZMode(nextMode) {
    const normalized = nextMode === 'toggle' ? 'toggle' : 'hold';
    if (this.#zMode === normalized) return;
    this.#zMode = normalized;
    this.#zToggleLatched = false;
    writeStoredZMode(normalized);
    this.#syncZModeUi();
    this.#syncFromCurrent();
  }

  setOcarinaActive(active) {
    const flag = Boolean(active);
    if (this.#ocarinaActive === flag) return;
    this.#ocarinaActive = flag;
    if (flag) {
      this.#zToggleLatched = false;
    }
    this.#syncFromCurrent();
  }

  pulseHaptic(ms = 14) {
    const now = performance.now();
    if (now - this.#lastHapticMs < 80) return;
    this.#lastHapticMs = now;
    triggerHaptic(ms);
  }

  #bindEvents() {
    const { deckEl, stickZoneEl, btnZModeEl, canvasEl } = this.#els;

    // Suppress Android Chrome long-press context menus & selection strictly on deck & canvas
    const prevent = (e) => {
      if (e.cancelable) e.preventDefault();
    };
    for (const surface of [deckEl, canvasEl]) {
      this.#listen(surface, 'contextmenu', prevent);
      this.#listen(surface, 'selectstart', prevent);
      this.#listen(surface, 'dragstart', prevent);
    }

    // Z-Target Hold / Toggle mode switch
    if (btnZModeEl) {
      this.#listen(btnZModeEl, 'click', (e) => {
        this.#notifyGesture();
        this.setZMode(this.#zMode === 'toggle' ? 'hold' : 'toggle');
        triggerHaptic(8);
        if (e && e.detail > 0 && typeof btnZModeEl.blur === 'function') {
          btnZModeEl.blur();
        }
      });
    }

    // Virtual Analog Stick pointerdown
    if (stickZoneEl) {
      const onStickDown = (e) => {
        if (this.#handledEvents.has(e)) return;
        this.#handledEvents.add(e);
        if (typeof e.button === 'number' && e.button !== 0) return;
        if (e.pointerType === 'touch') {
          this.#lastTouchPointerMs = performance.now();
          this.#purgeTouchFallbackPointers();
        }
        if (e.cancelable) e.preventDefault();
        this.#notifyGesture();
        trySetPointerCapture(stickZoneEl, e.pointerId);

        const st = evaluateStick(stickZoneEl, e.clientX, e.clientY);
        this.#activePointers.set(e.pointerId, {
          role: 'stick',
          mask: 0,
          sx: st.sx,
          sy: st.sy,
          px: st.px,
          py: st.py,
          captureEl: stickZoneEl,
        });
        this.#syncFromCurrent();
      };
      this.#listen(stickZoneEl, 'pointerdown', onStickDown);
    }

    // Bind every discrete N64 & Ocarina Pad button
    for (const binding of this.#buttonBindings) {
      const { el, bit, isZMain } = binding;
      const onBtnDown = (e) => {
        if (this.#handledEvents.has(e)) return;
        this.#handledEvents.add(e);
        if (typeof e.button === 'number' && e.button !== 0) return;
        if (e.pointerType === 'touch') {
          this.#lastTouchPointerMs = performance.now();
          this.#purgeTouchFallbackPointers();
        }
        if (e.cancelable) e.preventDefault();
        this.#notifyGesture();
        trySetPointerCapture(el, e.pointerId);

        if (isZMain && this.#zMode === 'toggle' && !this.#ocarinaActive) {
          this.#zToggleLatched = !this.#zToggleLatched;
          this.#activePointers.set(e.pointerId, {
            role: 'z-toggle-tap',
            mask: 0,
            sx: 0,
            sy: 0,
            px: 0,
            py: 0,
            captureEl: el,
          });
          if (this.#zToggleLatched) {
            this.#latchBits(BTN_Z, 1);
          }
          triggerHaptic(8);
          this.#syncFromCurrent();
          return;
        }

        this.#activePointers.set(e.pointerId, {
          role: 'button',
          mask: bit,
          sx: 0,
          sy: 0,
          px: 0,
          py: 0,
          captureEl: el,
        });
        this.#latchBits(bit, 1);
        triggerHaptic(8);
        this.#syncFromCurrent();
      };
      this.#listen(el, 'pointerdown', onBtnDown);
    }

    // Unified move / up / cancel / lostpointercapture handlers
    const onPointerMove = (e) => {
      if (this.#handledEvents.has(e)) return;
      const entry = this.#activePointers.get(e.pointerId);
      if (!entry) return;
      this.#handledEvents.add(e);
      if (entry.role === 'stick' && stickZoneEl) {
        const st = evaluateStick(stickZoneEl, e.clientX, e.clientY);
        entry.sx = st.sx;
        entry.sy = st.sy;
        entry.px = st.px;
        entry.py = st.py;
        this.#syncFromCurrent();
      }
    };

    const onPointerUp = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (!this.#activePointers.has(e.pointerId)) return;
      this.#handledEvents.add(e);
      this.#activePointers.delete(e.pointerId);
      this.#syncFromCurrent();
    };

    const onLostPointerCapture = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (!this.#activePointers.has(e.pointerId)) return;
      this.#handledEvents.add(e);
      this.#activePointers.delete(e.pointerId);
      this.#pulseFrames.fill(0);
      this.#syncFromCurrent();
    };

    const onPointerCancel = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (this.#activePointers.has(e.pointerId)) {
        this.#handledEvents.add(e);
        this.#activePointers.delete(e.pointerId);
        this.#pulseFrames.fill(0);
        this.#syncFromCurrent();
        return;
      }
      const isWildcard = typeof e.pointerId !== 'number' || e.pointerId === 0;
      const isInDeck = Boolean(deckEl && typeof Node !== 'undefined' && e.target instanceof Node && deckEl.contains(e.target));
      if (!isWildcard && !isInDeck) {
        return;
      }
      this.#handledEvents.add(e);
      this.#activePointers.clear();
      this.#pulseFrames.fill(0);
      this.#syncFromCurrent();
    };

    const controlEls = [stickZoneEl, ...this.#buttonBindings.map((b) => b.el)].filter(Boolean);
    for (const el of controlEls) {
      this.#listen(el, 'pointermove', onPointerMove);
      this.#listen(el, 'pointerup', onPointerUp);
      this.#listen(el, 'pointercancel', onPointerCancel);
      this.#listen(el, 'lostpointercapture', onLostPointerCapture);
    }
    this.#listen(window, 'pointermove', onPointerMove);
    this.#listen(window, 'pointerup', onPointerUp);
    this.#listen(window, 'pointercancel', onPointerCancel);

    // Touch fallback & iOS Safari scroll/zoom suppression on #controller-deck
    const matchBindingForTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return null;
      for (const b of this.#buttonBindings) {
        if (target === b.el || target.closest(`#${b.id}`)) {
          return b;
        }
      }
      return null;
    };

    const onTouchStart = (e) => {
      const targetEl = e.target;
      // Allow native click on #btn-z-mode while preventing scroll/zoom on deck controls
      if (btnZModeEl && targetEl && typeof targetEl.closest === 'function' && targetEl.closest('#btn-z-mode')) {
        this.#notifyGesture();
        return;
      }
      if (e.cancelable) e.preventDefault();
      const skipFallback = performance.now() - this.#lastTouchPointerMs <= 32;
      this.#notifyGesture();
      if (skipFallback) return;

      for (const touch of e.changedTouches) {
        const key = -(touch.identifier + 1);
        const tTarget = touch.target && typeof touch.target.closest === 'function' ? touch.target : null;
        if (stickZoneEl && tTarget && (tTarget.closest('#stick-zone') || tTarget.closest('#stick'))) {
          const st = evaluateStick(stickZoneEl, touch.clientX, touch.clientY);
          this.#activePointers.set(key, {
            role: 'stick',
            mask: 0,
            sx: st.sx,
            sy: st.sy,
            px: st.px,
            py: st.py,
            captureEl: stickZoneEl,
          });
        } else {
          const binding = matchBindingForTarget(tTarget);
          if (binding) {
            if (binding.isZMain && this.#zMode === 'toggle' && !this.#ocarinaActive) {
              this.#zToggleLatched = !this.#zToggleLatched;
              this.#activePointers.set(key, { role: 'z-toggle-tap', mask: 0, sx: 0, sy: 0, px: 0, py: 0, captureEl: binding.el });
              if (this.#zToggleLatched) this.#latchBits(BTN_Z, 1);
              triggerHaptic(8);
            } else {
              this.#activePointers.set(key, { role: 'button', mask: binding.bit, sx: 0, sy: 0, px: 0, py: 0, captureEl: binding.el });
              this.#latchBits(binding.bit, 1);
              triggerHaptic(8);
            }
          }
        }
      }
      this.#syncFromCurrent();
    };

    const onTouchMove = (e) => {
      if (e.cancelable) e.preventDefault();
      for (const touch of e.changedTouches) {
        const key = -(touch.identifier + 1);
        const entry = this.#activePointers.get(key);
        if (!entry) continue;
        if (entry.role === 'stick' && stickZoneEl) {
          const st = evaluateStick(stickZoneEl, touch.clientX, touch.clientY);
          entry.sx = st.sx;
          entry.sy = st.sy;
          entry.px = st.px;
          entry.py = st.py;
        }
      }
      this.#syncFromCurrent();
    };

    const onTouchEnd = (e) => {
      for (const touch of e.changedTouches) {
        this.#activePointers.delete(-(touch.identifier + 1));
      }
      this.#syncFromCurrent();
    };

    const onTouchCancel = (e) => {
      if (this.#handledEvents.has(e)) return;
      const list = e && e.changedTouches;
      if (list && typeof list.length === 'number' && list.length > 0 && deckEl) {
        let matchedAny = false;
        let anyInDeck = false;
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (!t) continue;
          const key = -(t.identifier + 1);
          if (this.#activePointers.has(key)) {
            this.#activePointers.delete(key);
            matchedAny = true;
          }
          if (typeof Node !== 'undefined' && t.target instanceof Node && deckEl.contains(t.target)) {
            anyInDeck = true;
          }
        }
        if (!matchedAny && !anyInDeck) return;
        this.#handledEvents.add(e);
        if (anyInDeck && !matchedAny) {
          this.#activePointers.clear();
        }
        this.#pulseFrames.fill(0);
        this.#syncFromCurrent();
        return;
      }
      this.#handledEvents.add(e);
      this.#activePointers.clear();
      this.#pulseFrames.fill(0);
      this.#syncFromCurrent();
    };

    this.#listen(deckEl, 'touchstart', onTouchStart, { passive: false });
    this.#listen(deckEl, 'touchmove', onTouchMove, { passive: false });
    this.#listen(deckEl, 'touchend', onTouchEnd, { passive: true });
    this.#listen(deckEl, 'touchcancel', onTouchCancel, { passive: true });
    this.#listen(window, 'touchcancel', onTouchCancel, { passive: true });

    // Desktop keyboard input with WCAG 2.1.2 dialog, toolbar, toast & modifier guards
    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey) return;
      if (isEditableElement(e.target)) return;

      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        if (!this.#heldKeys.has(e.code)) {
          this.#heldKeys.add(e.code);
          this.#syncFromCurrent();
        }
        return;
      }
      if (e.altKey && !STICK_KEY_CODES.has(e.code)) return;

      const songDialog = this.#els.songDialogEl
        || (typeof document !== 'undefined' ? document.getElementById('song-sheet-dialog') : null);
      if (songDialog && songDialog.open) {
        return;
      }

      const errCard = this.#els.errorCardEl
        || (typeof document !== 'undefined' ? document.getElementById('error-card') : null);
      if (errCard && !errCard.hidden) {
        return;
      }

      if (e.code === 'F2') {
        e.preventDefault();
        this.#notifyGesture();
        if (!e.repeat && this.#onQuickSave) {
          try { this.#onQuickSave(); } catch {}
        }
        return;
      }

      const active = document.activeElement;
      const inUiControl = Boolean(
        active
        && active !== canvasEl
        && active !== document.body
        && active !== document.documentElement
        && typeof active.closest === 'function'
        && active.closest('button, a, input, select, textarea, [role="button"], .shell-utils, #error-card, #status-toast, dialog')
        && !(deckEl && deckEl.contains(active)),
      );
      if (inUiControl) {
        if (e.code === 'Escape') {
          const toastEl = this.#els.statusToastEl
            || (typeof document !== 'undefined' ? document.getElementById('status-toast') : null);
          if (toastEl && !toastEl.hidden && toastEl.contains(active)) {
            const dismissBtn = toastEl.querySelector('#btn-toast-dismiss');
            if (dismissBtn && typeof dismissBtn.click === 'function') {
              dismissBtn.click();
            } else {
              toastEl.hidden = true;
            }
          }
          if (canvasEl && typeof canvasEl.focus === 'function') {
            canvasEl.focus();
          }
          e.preventDefault();
          return;
        }
        if (
          e.code === 'Tab'
          || e.code === 'ShiftLeft'
          || e.code === 'ShiftRight'
          || e.code === 'Enter'
          || e.code === 'Space'
        ) {
          return;
        }
      }

      const bit = KEY_BUTTON_MAP[e.code] || 0;
      const isStickKey = STICK_KEY_CODES.has(e.code);
      if (!bit && !isStickKey) return;

      e.preventDefault();
      this.#notifyGesture();
      if (bit && !e.repeat) {
        this.#latchBits(bit, 1);
      }
      this.#heldKeys.add(e.code);
      this.#syncFromCurrent();
    };

    const onKeyUp = (e) => {
      if (this.#heldKeys.delete(e.code)) {
        this.#syncFromCurrent();
      }
    };

    this.#listen(window, 'keydown', onKeyDown);
    this.#listen(window, 'keyup', onKeyUp);

    // Ghost-finger & stuck-stick immunity on window blur, pagehide, and tab hide
    const onBlur = (e) => {
      if (e && e.target && e.target !== window) return;
      this.clearAll();
    };
    const onPageHide = () => this.clearAll();
    const onVisChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        this.clearAll();
      }
    };
    this.#listen(window, 'blur', onBlur);
    this.#listen(window, 'pagehide', onPageHide);
    this.#listen(document, 'visibilitychange', onVisChange);

    // Hardware Web Gamepad API connect/disconnect
    this.#listen(window, 'gamepadconnected', (e) => {
      const id = e && e.gamepad ? String(e.gamepad.id || 'Gamepad') : 'Gamepad';
      if (this.#onGamepadChange) {
        try { this.#onGamepadChange(true, id); } catch {}
      }
    });
    this.#listen(window, 'gamepaddisconnected', (e) => {
      const id = e && e.gamepad ? String(e.gamepad.id || 'Gamepad') : 'Gamepad';
      if (this.#onGamepadChange) {
        try { this.#onGamepadChange(false, id); } catch {}
      }
      this.#syncFromCurrent();
    });
  }

  #computeTouchState() {
    let mask = 0;
    let sx = 0;
    let sy = 0;
    let px = 0;
    let py = 0;
    let stickActive = false;

    for (const entry of this.#activePointers.values()) {
      mask |= entry.mask;
      if (entry.role === 'stick') {
        stickActive = true;
        sx = entry.sx;
        sy = entry.sy;
        px = entry.px;
        py = entry.py;
      }
    }

    if (this.#zToggleLatched && !this.#ocarinaActive) {
      mask |= BTN_Z;
    }

    return { mask, sx, sy, px, py, stickActive };
  }

  #computeKeyboardState() {
    let mask = 0;
    let kx = 0;
    let ky = 0;
    if (this.#heldKeys.size > 0) {
      for (const code of this.#heldKeys) {
        const bit = KEY_BUTTON_MAP[code];
        if (bit) mask |= bit;
      }
      if (this.#heldKeys.has('KeyD') || this.#heldKeys.has('ArrowRight')) kx += 1;
      if (this.#heldKeys.has('KeyA') || this.#heldKeys.has('ArrowLeft')) kx -= 1;
      if (this.#heldKeys.has('KeyW') || this.#heldKeys.has('ArrowUp')) ky += 1;
      if (this.#heldKeys.has('KeyS') || this.#heldKeys.has('ArrowDown')) ky -= 1;
    }

    let sx = 0;
    let sy = 0;
    if (kx !== 0 || ky !== 0) {
      const mag = Math.hypot(kx, ky);
      const stealth = this.#heldKeys.has('AltLeft') || this.#heldKeys.has('AltRight');
      const scale = stealth ? STICK_MAX * 0.5 : STICK_MAX;
      sx = Math.trunc((kx / mag) * scale);
      sy = Math.trunc((ky / mag) * scale);
    }
    return { mask, sx, sy };
  }

  #pollGamepadState() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return { mask: 0, sx: 0, sy: 0 };
    }
    let mask = 0;
    let sx = 0;
    let sy = 0;
    try {
      const pads = navigator.getGamepads();
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const pad = pads[i];
          if (!pad || !pad.connected) continue;
          const b = pad.buttons || [];
          const ax = pad.axes || [];
          if (b[0]?.pressed) mask |= BTN_A;
          if (b[1]?.pressed || b[2]?.pressed) mask |= BTN_B;
          if (b[6]?.pressed) mask |= BTN_Z;
          if (b[5]?.pressed || b[7]?.pressed) mask |= BTN_R;
          if (b[4]?.pressed) mask |= BTN_L;
          if (b[9]?.pressed) mask |= BTN_START;
          if (b[12]?.pressed) mask |= BTN_D_UP;
          if (b[13]?.pressed) mask |= BTN_D_DOWN;
          if (b[14]?.pressed) mask |= BTN_D_LEFT;
          if (b[15]?.pressed) mask |= BTN_D_RIGHT;

          // Right stick maps cleanly to N64 C-buttons
          if (ax.length >= 4) {
            if (ax[3] < -GAMEPAD_C_DEADZONE) mask |= BTN_C_UP;
            if (ax[3] > GAMEPAD_C_DEADZONE) mask |= BTN_C_DOWN;
            if (ax[2] < -GAMEPAD_C_DEADZONE) mask |= BTN_C_LEFT;
            if (ax[2] > GAMEPAD_C_DEADZONE) mask |= BTN_C_RIGHT;
          }
          if (b[3]?.pressed) mask |= BTN_C_UP;

          // Left analog stick (invert Y to N64 Y-up)
          if (ax.length >= 2) {
            const gx = ax[0];
            const gy = -ax[1];
            const mag = Math.hypot(gx, gy);
            if (mag > GAMEPAD_STICK_DEADZONE) {
              const clamped = Math.min(1, mag);
              sx = Math.trunc((gx / mag) * clamped * STICK_MAX);
              sy = Math.trunc((gy / mag) * clamped * STICK_MAX);
            }
          }
        }
      }
    } catch {
      return { mask: 0, sx: 0, sy: 0 };
    }
    return { mask, sx, sy };
  }

  #resolveCombined() {
    const touch = this.#computeTouchState();
    const kb = this.#computeKeyboardState();
    const gp = this.#pollGamepadState();

    const mask = (touch.mask | kb.mask | gp.mask) & BTN_VALID_MASK;
    let sx = 0;
    let sy = 0;
    let stickActive = touch.stickActive;
    let px = touch.px;
    let py = touch.py;

    if (touch.stickActive) {
      sx = touch.sx;
      sy = touch.sy;
    } else if (kb.sx !== 0 || kb.sy !== 0) {
      sx = kb.sx;
      sy = kb.sy;
      stickActive = true;
      px = (sx / STICK_MAX) * 34;
      py = (-sy / STICK_MAX) * 34;
    } else if (gp.sx !== 0 || gp.sy !== 0) {
      sx = gp.sx;
      sy = gp.sy;
      stickActive = true;
      px = (sx / STICK_MAX) * 34;
      py = (-sy / STICK_MAX) * 34;
    }

    return { mask, sx, sy, px, py, stickActive };
  }

  #syncFromCurrent() {
    const cur = this.#resolveCombined();
    this.#syncVisuals(cur.mask, cur.px, cur.py, cur.stickActive);
  }

  #syncVisuals(mask, px, py, stickActive) {
    const { stickZoneEl, stickEl, stickPuckEl, btnZEl } = this.#els;

    const stickKey = `${stickActive ? 1 : 0}|${px.toFixed(1)}|${py.toFixed(1)}`;
    if (stickKey !== this.#lastVisualStickKey) {
      this.#lastVisualStickKey = stickKey;
      const activeStr = stickActive ? 'true' : 'false';
      if (stickZoneEl && stickZoneEl.dataset.active !== activeStr) {
        stickZoneEl.dataset.active = activeStr;
      }
      if (stickEl && stickEl.dataset.active !== activeStr) {
        stickEl.dataset.active = activeStr;
      }
      if (stickPuckEl) {
        stickPuckEl.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
      }
    }

    const visKey = (mask & BTN_VALID_MASK) | (this.#zToggleLatched ? 0x10000 : 0);
    if (visKey !== this.#lastVisualMask) {
      this.#lastVisualMask = visKey;
      for (const b of this.#buttonBindings) {
        const val = (mask & b.bit) !== 0 ? 'true' : 'false';
        if (b.el.dataset.pressed !== val) {
          b.el.dataset.pressed = val;
        }
      }
      if (btnZEl) {
        btnZEl.dataset.zLatched = this.#zToggleLatched ? 'true' : 'false';
      }
    }
  }

  getMask() {
    if (this.#destroyed) return 0;
    return this.#resolveCombined().mask;
  }

  getStick() {
    if (this.#destroyed) return { x: 0, y: 0 };
    const { sx, sy } = this.#resolveCombined();
    return { x: sx, y: sy };
  }

  /**
   * Called ONCE per 60 Hz stepped tick in app.js.
   * Merges live held inputs with 1-frame tap-pulse latches so fast taps never drop.
   */
  consumeFrame() {
    if (this.#destroyed) {
      return { buttons: 0, stickX: 0, stickY: 0 };
    }
    const cur = this.#resolveCombined();
    let pulse = 0;
    for (let bit = 0; bit < 14; bit++) {
      if (this.#pulseFrames[bit] > 0) {
        pulse |= (1 << bit);
        this.#pulseFrames[bit] -= 1;
      }
    }
    const buttons = (cur.mask | pulse) & BTN_VALID_MASK;
    this.#syncVisuals(buttons, cur.px, cur.py, cur.stickActive);
    return { buttons, stickX: cur.sx, stickY: cur.sy };
  }

  clearAll() {
    this.#activePointers.clear();
    this.#heldKeys.clear();
    this.#zToggleLatched = false;
    this.#pulseFrames.fill(0);
    this.#syncVisuals(0, 0, 0, false);
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.clearAll();
    while (this.#cleanups.length > 0) {
      const fn = this.#cleanups.pop();
      try { fn(); } catch {}
    }
  }
}

export function createInputController(opts) {
  return new InputController(opts);
}
