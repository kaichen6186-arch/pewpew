import { Emitter } from './utils.js';

export function formatCode(code) {
  if (!code) return '---';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
  const map = {
    Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'MB4', Mouse4: 'MB5',
    Space: 'SPACE', ShiftLeft: 'L SHIFT', ShiftRight: 'R SHIFT',
    ControlLeft: 'L CTRL', ControlRight: 'R CTRL', AltLeft: 'L ALT', AltRight: 'R ALT',
    Tab: 'TAB', Escape: 'ESC', Enter: 'ENTER', Backspace: 'BKSP',
    ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
    CapsLock: 'CAPS', Quote: "'", Backquote: '`', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=',
  };
  return map[code] || code;
}

export class Input extends Emitter {
  constructor(settings, canvas) {
    super();
    this.settings = settings;
    this.canvas = canvas;
    this.down = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.rawDown = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.locked = false;
    this.captureFn = null;
    this.uiFocus = false;
    this.padPrev = new Set();

    this._onKeyDown = (e) => {
      if (this.captureFn) {
        e.preventDefault();
        const fn = this.captureFn;
        this.captureFn = null;
        fn(e.code);
        return;
      }
      if (this.uiFocus) return;
      if (['Tab', 'Space', 'F1', 'F2', 'F3', 'F4', 'F5', 'F11'].includes(e.code)) e.preventDefault();
      if (!e.repeat && !this.rawDown.has(e.code)) {
        const act = this.actionFor(e.code);
        if (act) this.pressed.add(act);
      }
      this.rawDown.add(e.code);
      this._recompute();
    };
    this._onKeyUp = (e) => {
      this.rawDown.delete(e.code);
      this._recompute();
    };
    this._onMouseDown = (e) => {
      if (this.captureFn) {
        e.preventDefault();
        const fn = this.captureFn;
        this.captureFn = null;
        fn(`Mouse${e.button}`);
        return;
      }
      if (this.uiFocus) return;
      const code = `Mouse${e.button}`;
      if (!this.rawDown.has(code)) {
        const act = this.actionFor(code);
        if (act) this.pressed.add(act);
      }
      this.rawDown.add(code);
      this._recompute();
    };
    this._onMouseUp = (e) => {
      this.rawDown.delete(`Mouse${e.button}`);
      this._recompute();
    };
    this._onMouseMove = (e) => {
      if (this.locked && !this.uiFocus) {
        this.mouseDX += e.movementX || 0;
        this.mouseDY += e.movementY || 0;
      }
    };
    this._onWheel = (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); };
    this._onLock = () => {
      const wasLocked = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (wasLocked !== this.locked) {
        if (!this.locked) { this.rawDown.clear(); this.down.clear(); }
        this.emit('lock', this.locked);
      }
    };
    this._onBlur = () => { this.rawDown.clear(); this.down.clear(); };
    this._onContext = (e) => { if (this.locked) e.preventDefault(); };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('wheel', this._onWheel, { passive: true });
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onLock);
    canvas.addEventListener('contextmenu', this._onContext);
  }
  actionFor(code) {
    for (const [act, c] of Object.entries(this.settings.data.binds)) if (c === code) return act;
    return null;
  }
  _recompute() {
    const next = new Set();
    for (const code of this.rawDown) {
      const act = this.actionFor(code);
      if (act) next.add(act);
    }
    for (const a of this.down) if (!next.has(a)) this.released.add(a);
    for (const a of next) if (!this.down.has(a)) this.pressed.add(a);
    this.down = next;
  }
  refreshBinds() { this._recompute(); }
  isDown(act) { return this.down.has(act); }
  wasPressed(act) { return this.pressed.has(act); }
  wasReleased(act) { return this.released.has(act); }
  captureNext(fn) { this.captureFn = fn; }
  requestLock() {
    if (!this.locked) {
      try {
        const p = this.canvas.requestPointerLock?.();
        if (p && p.catch) p.catch(() => {});
      } catch { /* ignore */ }
    }
  }
  exitLock() { if (document.pointerLockElement) document.exitPointerLock?.(); }
  setUIFocus(v) {
    this.uiFocus = v;
    if (v) { this.rawDown.clear(); this.down.clear(); this.pressed.clear(); }
  }
  /** Poll gamepad: writes virtual axes & buttons into down/pressed */
  pollGamepad() {
    const pads = navigator.getGamepads?.() || [];
    const pad = [...pads].find(Boolean);
    if (!pad) return;
    const dead = (v) => Math.abs(v) < 0.18 ? 0 : v;
    const ax = dead(pad.axes[0] || 0), ay = dead(pad.axes[1] || 0);
    if (ax < 0) this.down.add('left'); else if (!this.rawDown.has(this.settings.data.binds.left)) this.down.delete('left');
    if (ax > 0) this.down.add('right'); else if (!this.rawDown.has(this.settings.data.binds.right)) this.down.delete('right');
    if (ay < 0) this.down.add('forward'); else if (!this.rawDown.has(this.settings.data.binds.forward)) this.down.delete('forward');
    if (ay > 0) this.down.add('back'); else if (!this.rawDown.has(this.settings.data.binds.back)) this.down.delete('back');
    const dx = dead(pad.axes[2] || 0), dy = dead(pad.axes[3] || 0);
    if (dx || dy) {
      const s = this.settings.get('sens') * 560;
      this.mouseDX += dx * s;
      this.mouseDY += dy * s;
    }
    const map = { 0: 'fire', 1: 'aim', 2: 'melee', 3: 'grenade', 4: 'reload', 5: 'medkit', 6: 'flashlight', 7: 'fireMode' };
    for (const [btn, act] of Object.entries(map)) {
      const b = pad.buttons[Number(btn)];
      if (b?.pressed) { if (!this.padPrev.has(btn)) this.pressed.add(act); this.down.add(act); }
      else this.padPrev.add(btn);
    }
  }
  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
  }
}
