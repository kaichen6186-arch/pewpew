import { Emitter, clamp } from './utils.js';

const STORAGE_KEY = 'sector07.settings.v1';

export const DEFAULT_BINDS = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  jump: 'Space', crouch: 'ControlLeft', sprint: 'ShiftLeft',
  leanLeft: 'KeyQ', leanRight: 'KeyE',
  reload: 'KeyR', interact: 'KeyF', medkit: 'KeyH',
  fire: 'Mouse0', aim: 'Mouse2', melee: 'KeyV', grenade: 'KeyG',
  flashlight: 'KeyT', fireMode: 'KeyB',
  slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3',
  scoreboard: 'Tab', pause: 'Escape', quickShop: 'KeyU',
  camera: 'KeyC',
};

export const BIND_LABELS = {
  forward: 'Move forward', back: 'Move backward', left: 'Strafe left', right: 'Strafe right',
  jump: 'Jump / vault', crouch: 'Crouch', sprint: 'Sprint',
  leanLeft: 'Lean left', leanRight: 'Lean right',
  reload: 'Reload', interact: 'Interact / use', medkit: 'Use medkit',
  fire: 'Fire', aim: 'Aim down sights', melee: 'Melee / knife', grenade: 'Throw frag',
  flashlight: 'Weapon flashlight', fireMode: 'Toggle fire mode',
  slot1: 'Primary weapon', slot2: 'Sidearm', slot3: 'Tactical slot',
  scoreboard: 'Scoreboard', pause: 'Pause menu', quickShop: 'Armory / shop',
  camera: 'Cycle camera view',
};

export const QUALITY_PRESETS = {
  ultra: {
    resolutionScale: 1.0, shutter: 4, supersample: 1.6, msaa: 4,
    shadows: 'high', flashlightBounce: true, dust: true, decals: true,
    maxPixelRatio: 1.25, bloom: 0.85, grain: 0.85, chroma: 0.85,
  },
  high: {
    resolutionScale: 1.0, shutter: 4, supersample: 1.35, msaa: 4,
    shadows: 'high', flashlightBounce: true, dust: true, decals: true,
    maxPixelRatio: 1.0, bloom: 0.8, grain: 0.8, chroma: 0.8,
  },
  medium: {
    resolutionScale: 0.9, shutter: 2, supersample: 1.2, msaa: 2,
    shadows: 'low', flashlightBounce: false, dust: true, decals: true,
    maxPixelRatio: 1.0, bloom: 0.7, grain: 0.7, chroma: 0.65,
  },
  low: {
    resolutionScale: 0.75, shutter: 1, supersample: 1.0, msaa: 0,
    shadows: 'off', flashlightBounce: false, dust: false, decals: false,
    maxPixelRatio: 0.85, bloom: 0.5, grain: 0.5, chroma: 0.4,
  },
};

export const DEFAULT_SETTINGS = {
  preset: 'high',
  resolutionScale: 1.0,
  maxPixelRatio: 1.0,
  shutter: 4,
  supersample: 1.35,
  msaa: 4,
  fisheye: 0.82,
  chroma: 0.8,
  bloom: 0.8,
  grain: 0.8,
  colorGrade: 1.0,
  exposureMode: 'auto',
  exposureBias: 0,
  manualExposure: 1.0,
  cameraMotion: 0.9,
  damageShake: 0.85,
  shadows: 'high',
  flashlightBounce: true,
  dust: true,
  decals: true,
  fov: 90,
  nvg: false,
  burnIn: true,
  showFps: false,
  fpsCap: 0,
  master: 0.85,
  weapons: 1.0,
  world: 0.9,
  ambience: 0.7,
  ui: 0.75,
  voice: 0.9,
  reverb: 0.55,
  muted: false,
  sens: 0.0022,
  adsSens: 0.6,
  invertY: false,
  adsToggle: false,
  sprintToggle: false,
  crouchToggle: false,
  difficulty: 'regular',
  hudMode: 'tactical',
  crosshair: true,
  hitmarker: true,
  minimap: false,
  subtitles: true,
  autoReload: true,
  binds: { ...DEFAULT_BINDS },
};

export class Settings extends Emitter {
  constructor() {
    super();
    this.data = structuredClone(DEFAULT_SETTINGS);
    this.load();
    this.dirtyGraphics = true;
    this.dirtyAudio = true;
  }
  get(k) { return this.data[k]; }
  set(k, v, silent = false) {
    if (!(k in this.data)) return;
    this.data[k] = v;
    if (k === 'preset' && v in QUALITY_PRESETS) {
      Object.assign(this.data, QUALITY_PRESETS[v]);
      this.data.preset = v;
      this.dirtyGraphics = true;
    }
    if (['resolutionScale', 'maxPixelRatio', 'shutter', 'supersample', 'msaa', 'fisheye',
         'chroma', 'bloom', 'grain', 'colorGrade', 'exposureMode', 'exposureBias',
         'manualExposure', 'shadows', 'flashlightBounce', 'dust', 'decals', 'fov', 'nvg'].includes(k)) {
      this.dirtyGraphics = true;
    }
    if (['master', 'weapons', 'world', 'ambience', 'ui', 'voice', 'reverb', 'muted'].includes(k)) {
      this.dirtyAudio = true;
    }
    this.save();
    if (!silent) this.emit('change', k, v);
  }
  applyPreset(name) { this.set('preset', name); }
  setBind(action, code) {
    // Swap if another action uses this code
    for (const [k, v] of Object.entries(this.data.binds)) {
      if (k !== action && v === code) this.data.binds[k] = this.data.binds[action];
    }
    this.data.binds[action] = code;
    this.save();
    this.emit('binds', this.data.binds);
  }
  resetBinds() {
    this.data.binds = { ...DEFAULT_BINDS };
    this.save();
    this.emit('binds', this.data.binds);
  }
  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      for (const [k, v] of Object.entries(parsed)) {
        if (k === 'binds' && v && typeof v === 'object') {
          this.data.binds = { ...DEFAULT_BINDS, ...v };
        } else if (k in this.data && typeof v === typeof this.data[k]) {
          this.data[k] = v;
        }
      }
    } catch { /* corrupted settings: keep defaults */ }
  }
  save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data)); } catch { /* quota */ }
  }
  export() { return JSON.stringify(this.data, null, 2); }
  import(str) {
    try {
      const p = JSON.parse(str);
      for (const [k, v] of Object.entries(p)) {
        if (k === 'binds') this.data.binds = { ...DEFAULT_BINDS, ...v };
        else if (k in this.data && typeof v === typeof this.data[k]) this.data[k] = clamp(v, -100, 100);
      }
      this.save();
      this.emit('change', '*', null);
      return true;
    } catch { return false; }
  }
}
