// Headless boot smoke test: mocks DOM + WebGLRenderer to execute Game.boot()
// end-to-end in Node, catching constructor/boot-order errors without a browser.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const threeUrl = pathToFileURL(path.join(ROOT, 'node_modules/three/build/three.module.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three' && context.parentURL?.endsWith('/src/main.js')) {
      return { url: 'data:text/javascript,__MOCK_THREE__', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    if (url === 'data:text/javascript,__MOCK_THREE__') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
export * from '${threeUrl}';
import * as T from '${threeUrl}';
export class WebGLRenderer {
  constructor() {
    this.domElement = globalThis.document.getElementById('scene');
    this.shadowMap = { enabled: false, type: 0 };
    this.extensions = { has: () => true, get: () => ({}) };
    this.capabilities = { isWebGL2: true, maxTextureSize: 4096, precision: 'highp' };
    this.outputColorSpace = T.SRGBColorSpace;
    this.toneMapping = T.NoToneMapping;
    this.autoClear = true;
    this.coordinateSystem = T.WebGLCoordinateSystem;
    this.xr = { enabled: false };
  }
  getContext() { return { getParameter: () => 4096 }; }
  setSize() {}
  setPixelRatio() {}
  setRenderTarget() {}
  clear() {}
  render() {}
  readRenderTargetPixelsAsync(t, x, y, w, h, buf) {
    if (buf) buf.fill(128);
    return Promise.resolve();
  }
  readRenderTargetPixels(t, x, y, w, h, buf) { if (buf) buf.fill(128); }
  getClearColor(target) { return target.set(0, 0, 0); }
  getClearAlpha() { return 1; }
  getRenderTarget() { return null; }
  getActiveCubeFace() { return 0; }
  getActiveMipmapLevel() { return 0; }
  compile() {}
}
`,
      };
    }
    return nextLoad(url, context);
  },
});

// --- Minimal DOM ---
const noop = () => {};
function makeClassList() {
  const s = new Set();
  return { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)),
    toggle: (c, v) => (v === undefined ? (s.has(c) ? s.delete(c) : s.add(c)) : (v ? s.add(c) : s.delete(c))),
    contains: (c) => s.has(c) };
}
function makeEl(id = '') {
  const el = {
    id, tagName: 'DIV', style: {}, dataset: {}, children: [], classList: makeClassList(),
    textContent: '', value: '', checked: false, disabled: false, _html: '', _kids: [],
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v);
      this._kids = [...this._html.matchAll(/\bid="([^"]+)"/g)].map((m) => makeEl(m[1]));
    },
    prepend(c) { this.children.unshift(c); },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    width: 1920, height: 1080, clientWidth: 1920, clientHeight: 1080,
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { this.children.push(...cs); },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    remove() {}, addEventListener: noop, removeEventListener: noop,
    setAttribute: noop, getAttribute: () => null,
    querySelector(sel) { return sel.startsWith('#') ? document.getElementById(sel.slice(1)) : (this._kids[0] || makeEl()); },
    querySelectorAll(sel) { return sel === '[id]' ? this._kids : []; }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080 }),
    requestPointerLock: noop, focus: noop, click: noop,
    getContext(kind) {
      if (kind === '2d') {
        const ctx2d = {
          fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
          globalAlpha: 1, globalCompositeOperation: 'source-over',
          fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
          moveTo: noop, lineTo: noop, arc: noop, stroke: noop, fill: noop, save: noop, restore: noop,
          translate: noop, rotate: noop, scale: noop, drawImage: noop, fillText: noop,
          createRadialGradient: () => ({ addColorStop: noop }),
          createLinearGradient: () => ({ addColorStop: noop }),
          getImageData: () => ({ data: new Uint8ClampedArray(4) }),
          putImageData: noop,
        };
        return new Proxy(ctx2d, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
      }
      return null;
    },
  };
  return el;
}
const elements = new Map();
globalThis.document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  },
  createElement(tag) { return makeEl(tag); },
  createElementNS(ns, tag) {
    if (tag === 'img') {
      const img = makeEl('img');
      img.addEventListener = (k, fn) => { if (k === 'load') queueMicrotask(() => fn.call(img)); };
      return img;
    }
    return makeEl(tag);
  },
  addEventListener: noop, removeEventListener: noop,
  body: makeEl('body'), documentElement: makeEl('html'),
  pointerLockElement: null, hidden: false,
  exitPointerLock: noop,
};
globalThis.URL.createObjectURL = () => 'blob:mock';
globalThis.URL.revokeObjectURL = noop;
const listeners = new Map();
globalThis.window = {
  innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
  addEventListener: (k, fn) => { if (!listeners.has(k)) listeners.set(k, []); listeners.get(k).push(fn); },
  removeEventListener: noop, dispatchEvent: noop,
  requestAnimationFrame: noop, cancelAnimationFrame: noop,
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  matchMedia: () => ({ matches: false, addEventListener: noop }),
  scrollTo: noop,
};
Object.defineProperty(globalThis, 'navigator', { configurable: true,
  value: { userAgent: 'boot-smoke', maxTouchPoints: 0, getGamepads: () => [] } });
globalThis.self = globalThis.window;
globalThis.window.URL = globalThis.URL;
globalThis.requestAnimationFrame = noop;
globalThis.cancelAnimationFrame = noop;
globalThis.addEventListener = noop;
globalThis.removeEventListener = noop;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
class AudioCtx {
  constructor() {
    this.sampleRate = 44100; this.state = 'running'; this.currentTime = 0;
    this.destination = { connect: noop };
    this.listener = { positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 },
      forwardX: { value: 0 }, forwardY: { value: 0 }, forwardZ: { value: -1 },
      upX: { value: 0 }, upY: { value: 1 }, upZ: { value: 0 } };
  }
  createGain() { return { gain: { value: 1, setValueAtTime: noop, linearRampToValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop }, connect: noop, disconnect: noop }; }
  createBuffer(ch, len, sr) { return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) }; }
  createBufferSource() { return { buffer: null, loop: false, playbackRate: { value: 1 }, connect: noop, start: noop, stop: noop, onended: null }; }
  createPanner() { return { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1, maxDistance: 100, rolloffFactor: 1,
    positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 }, connect: noop }; }
  createBiquadFilter() { return { type: 'lowpass', frequency: { value: 1000 }, Q: { value: 1 }, gain: { value: 0 }, connect: noop }; }
  createConvolver() { return { buffer: null, connect: noop }; }
  createOscillator() { return { type: 'sine', frequency: { value: 440, setValueAtTime: noop, exponentialRampToValueAtTime: noop }, connect: noop, start: noop, stop: noop }; }
  decodeAudioData() { return Promise.resolve(this.createBuffer(1, 4410, 44100)); }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
}
globalThis.AudioContext = AudioCtx;
globalThis.webkitAudioContext = AudioCtx;
globalThis.Request = class { constructor(url) { this.url = String(url); } };
globalThis.fetch = async (url) => {
  let p = String(url?.url || url);
  if (p.startsWith('/')) p = path.join(ROOT, 'public', p);
  if (fs.existsSync(p)) {
    const data = fs.readFileSync(p);
    return { ok: true, status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(data.byteLength) : null) },
      arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
};

await import('../src/main.js');
await new Promise((r) => setTimeout(r, 150));
const g = globalThis.window.__GAME;
if (!g || g.state !== 'menu') throw new Error('boot did not reach menu state');
console.log('BOOT OK: state=' + g.state + ' weapons=' + g.player.weaponId
  + ' actors=' + g.world.actors.length + ' materials=' + Object.keys(g.world.materials).length);
await g.deploy('zombie');
console.log('DEPLOY OK: state=' + g.state + ' actors=' + g.world.actors.length + ' mode=' + g.modeController.mode);
// Step frames across every mode to exercise AI, spawns, combat, HUD, FX
let t = g.lastFrame;
for (const mode of ['zombie', 'tdm', 'gun game', 'night', 'range']) {
  const id = mode === 'gun game' ? 'gungame' : mode;
  await g.deploy(id);
  for (let i = 0; i < 60; i++) {
    g.loop(t += 16.7);
    if (i % 20 === 0) await new Promise((r) => setImmediate(r));
  }
  await new Promise((r) => setImmediate(r));
  console.log('MODE ' + id.toUpperCase() + ' OK: actors=' + g.world.actors.length
    + ' hp=' + Math.round(g.player.hp) + ' kills=' + g.modeController.kills);
}
for (const screen of ['main', 'armory', 'shop', 'settings', 'credits', 'pause', 'end']) {
  g.menu.open(screen);
}
g.toMenu();
g.loop(t += 200);
console.log('MENU SCREENS OK');
console.log('MENU OK: state=' + g.state);
process.exit(0);
