import { clamp, rand, pick } from './utils.js';

const AUDIO_ROOT = `${import.meta.env?.BASE_URL ?? '/'}assets/audio`;

/** WebAudio spatial/tactical sound engine with synthesized foley */
export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.buffers = new Map();
    this.ready = false;
    this.listenerPos = [0, 0, 0];
    this.listenerDir = [0, 0, -1];
    this.noiseBuf = null;
    this.ambienceNodes = [];
    this.reverbNode = null;
    this.lastTinnitus = -10;
  }
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;
    this.master = c.createGain();
    this.compressor = c.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 5;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.18;

    this.bus = {
      weapons: c.createGain(),
      world: c.createGain(),
      ambience: c.createGain(),
      ui: c.createGain(),
      voice: c.createGain(),
    };
    for (const [k, g] of Object.entries(this.bus)) g.connect(this.compressor);

    // Procedural room impulse response for concrete interiors
    this.reverbNode = c.createConvolver();
    this.reverbNode.buffer = this._makeIR(1.45, 2.6);
    this.reverbGain = c.createGain();
    this.reverbGain.connect(this.compressor);
    this.reverbNode.connect(this.reverbGain);
    this.compressor.connect(this.master);
    this.master.connect(c.destination);

    // Shared white noise buffer
    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const ch = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;

    this.applySettings();
    this.ready = true;
    this.loadAll();
    this.startAmbience();
  }
  _makeIR(duration, decay) {
    const c = this.ctx, len = Math.floor(c.sampleRate * duration);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Early reflections + diffuse tail
        const early = (i < c.sampleRate * 0.09 && i % 1400 < 12) ? 0.35 : 0;
        d[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, decay) + early) * 0.5;
      }
    }
    return buf;
  }
  applySettings() {
    if (!this.ctx) return;
    const s = this.settings.data;
    this.master.gain.value = s.muted ? 0 : s.master;
    for (const k of Object.keys(this.bus)) this.bus[k].gain.value = s[k] ?? 1;
    this.reverbGain.gain.value = s.reverb * 0.42;
  }
  async loadFile(url, key) {
    if (!this.ctx || this.buffers.has(key)) return;
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      this.buffers.set(key, await this.ctx.decodeAudioData(await res.arrayBuffer()));
    } catch { /* optional asset */ }
  }
  async loadAll() {
    const guns = ['pistol', 'suppressed', 'rifle', 'ak', 'sniper', 'shotgun', 'smg', 'smg2', 'revolver', 'marksman', 'lmg'];
    const jobs = guns.map((g) => this.loadFile(`${AUDIO_ROOT}/guns/${g}.wav`, `gun:${g}`));
    const steps = ['StoneL1', 'StoneL2', 'StoneL3', 'StoneR1', 'StoneR2', 'StoneR3',
                   'SandL1', 'SandL2', 'SandL3', 'SandR1', 'SandR2', 'SandR3'];
    for (const st of steps) jobs.push(this.loadFile(`${AUDIO_ROOT}/steps/Fantozzi-${st}.ogg`, `step:${st}`));
    await Promise.allSettled(jobs);
  }
  setListener(pos, dir) {
    this.listenerPos = pos;
    this.listenerDir = dir;
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(pos[0], t);
      l.positionY.setValueAtTime(pos[1], t);
      l.positionZ.setValueAtTime(pos[2], t);
      l.forwardX.setValueAtTime(dir[0], t);
      l.forwardY.setValueAtTime(dir[1], t);
      l.forwardZ.setValueAtTime(dir[2], t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    }
  }
  /** Create output chain for a one-shot with optional spatial position */
  _chain(busName, pos = null, opts = {}) {
    const c = this.ctx;
    const gain = c.createGain();
    let last = gain;
    if (opts.lowpass) {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpass;
      last.connect(lp); last = lp;
    }
    if (pos) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 2.5;
      p.maxDistance = 95;
      p.rolloffFactor = 1.15;
      p.positionX.value = pos[0]; p.positionY.value = pos[1]; p.positionZ.value = pos[2];
      last.connect(p); last = p;
    }
    last.connect(this.bus[busName]);
    if (opts.reverb !== false) {
      const rg = c.createGain();
      rg.gain.value = opts.reverb || 0.55;
      last.connect(rg); rg.connect(this.reverbNode);
    }
    return gain;
  }
  playGunshot(sound, pos = null, { gain = 1, suppressed = false, distance = 0 } = {}) {
    if (!this.ready) return;
    const key = `gun:${sound}`;
    const buf = this.buffers.get(key) || this.buffers.get('gun:rifle');
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource();
    if (buf) {
      src.buffer = buf;
      src.playbackRate.value = rand(0.96, 1.05);
    }
    const lp = distance > 25 ? Math.max(900, 12000 - distance * 170) : (suppressed ? 4200 : 16000);
    const out = this._chain('weapons', pos, { lowpass: lp, reverb: pos ? 0.85 : 0.4 });
    out.gain.value = clamp(gain * (suppressed ? 0.5 : 1), 0.02, 2.5);
    // Transient crack for nearby shots
    if (!suppressed && distance < 35) {
      const crack = c.createBufferSource();
      crack.buffer = this.noiseBuf;
      const hp = c.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 1800;
      const cg = c.createGain();
      cg.gain.setValueAtTime(gain * 0.55, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      crack.connect(hp); hp.connect(cg); cg.connect(this.bus.weapons);
      crack.start(t); crack.stop(t + 0.06);
    }
    if (buf) { src.connect(out); src.start(t); }
    // Distant gunfire tail
    if (pos && distance > 18) this._noiseBurst('world', 0.32, 0.06, 500, pos, 0.14 * gain);
  }
  playFootstep(sprinting = false, surface = 'concrete') {
    if (!this.ready) return;
    const side = Math.random() < 0.5 ? 'L' : 'R';
    const set = surface === 'sand' ? 'Sand' : 'Stone';
    const idx = 1 + Math.floor(Math.random() * 3);
    const buf = this.buffers.get(`step:${set}${side}${idx}`);
    const c = this.ctx, t = c.currentTime;
    if (buf) {
      const src = c.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rand(0.92, 1.1);
      const g = this._chain('world', null, { lowpass: 3400, reverb: 0.35 });
      g.gain.value = (sprinting ? 0.48 : 0.28) * (surface === 'sand' ? 0.75 : 1);
      src.connect(g); src.start(t);
    } else {
      this._noiseBurst('world', 0.08, 0.05, 800, null, 0.22);
    }
  }
  _noiseBurst(bus, dur, attack, cutoff, pos = null, vol = 0.3, type = 'bandpass') {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = cutoff; f.Q.value = 1.1;
    const g = this._chain(bus, pos, { reverb: 0.3 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); src.start(t, rand(0, 1.2)); src.stop(t + dur + 0.02);
  }
  _tone(freq, dur, vol, type = 'sine', bus = 'ui', slideTo = null, pos = null) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator(); osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = this._chain(bus, pos, { reverb: 0.15 });
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); osc.start(t); osc.stop(t + dur + 0.01);
  }
  click() { this._tone(1400, 0.035, 0.12, 'square', 'ui', 700); }
  hitmarker(headshot = false) {
    this._tone(headshot ? 2200 : 1500, 0.055, headshot ? 0.22 : 0.13, 'triangle', 'ui', headshot ? 900 : 800);
    if (headshot) this._noiseBurst('ui', 0.06, 0.003, 3200, null, 0.18, 'highpass');
  }
  reloadClick(stage = 0) {
    this._tone(420 + stage * 110, 0.045, 0.16, 'square', 'weapons', 180);
    this._noiseBurst('weapons', 0.05, 0.003, 2600, null, 0.12, 'bandpass');
  }
  shellCasing(pos = null) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + rand(0.18, 0.34);
    for (let i = 0; i < 2; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = rand(3200, 5200) + i * 900;
      const g = this._chain('world', pos, { reverb: 0.2 });
      g.gain.setValueAtTime(0.0001, t + i * 0.06);
      g.gain.linearRampToValueAtTime(0.045, t + i * 0.06 + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.06 + 0.09);
      osc.connect(g); osc.start(t + i * 0.06); osc.stop(t + i * 0.06 + 0.1);
    }
  }
  impact(kind = 'concrete', pos = null) {
    if (kind === 'flesh') this._noiseBurst('world', 0.09, 0.003, 620, pos, 0.35, 'lowpass');
    else if (kind === 'metal') {
      this._tone(rand(900, 1800), 0.12, 0.16, 'triangle', 'world', rand(400, 800), pos);
      this._noiseBurst('world', 0.07, 0.002, 4200, pos, 0.2, 'highpass');
    } else this._noiseBurst('world', 0.11, 0.003, 1400, pos, 0.24, 'bandpass');
  }
  whiz(pos) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 4;
    f.frequency.setValueAtTime(2400, t);
    f.frequency.exponentialRampToValueAtTime(600, t + 0.16);
    const g = this._chain('world', pos, { reverb: 0.1 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    src.connect(f); f.connect(g); src.start(t); src.stop(t + 0.18);
  }
  explosion(pos = null, distance = 0) {
    if (!this.ready) return;
    const vol = clamp(1.8 / (1 + distance * 0.09), 0.08, 1.8);
    this._noiseBurst('weapons', 0.95, 0.008, 460, pos, vol, 'lowpass');
    this._tone(85, 0.7, vol * 0.65, 'sine', 'weapons', 28, pos);
    if (distance < 12) this.tinnitus(0.9);
  }
  tinnitus(weight = 0.5) {
    if (!this.ready || this.ctx.currentTime - this.lastTinnitus < 1.2) return;
    this.lastTinnitus = this.ctx.currentTime;
    this._tone(4800, 2.4, 0.06 * weight, 'sine', 'ui');
  }
  hurt() {
    this._noiseBurst('world', 0.18, 0.004, 380, null, 0.38, 'lowpass');
    this._tone(110, 0.22, 0.2, 'sine', 'world', 60);
  }
  heartbeat(intensity = 1) {
    this._tone(62, 0.12, 0.22 * intensity, 'sine', 'world', 42);
    setTimeout(() => this._tone(56, 0.14, 0.15 * intensity, 'sine', 'world', 38), 170);
  }
  zombieGroan(pos = null, brute = false) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    const base = brute ? 58 : rand(82, 128);
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.linearRampToValueAtTime(base * rand(0.72, 0.92), t + 0.7);
    const formant = c.createBiquadFilter();
    formant.type = 'bandpass'; formant.frequency.value = brute ? 260 : 520; formant.Q.value = 3.5;
    const g = this._chain('voice', pos, { reverb: 0.7, lowpass: 1400 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(brute ? 0.38 : 0.2, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
    osc.connect(formant); formant.connect(g);
    osc.start(t); osc.stop(t + 0.9);
  }
  radio(pos = null) {
    if (!this.ready) return;
    this._noiseBurst('voice', 0.14, 0.002, 2600, pos, 0.14, 'bandpass');
    this._tone(980, 0.05, 0.06, 'square', 'voice', 1200, pos);
  }
  flashbang(distance = 0) {
    this._tone(5200, 1.8, clamp(0.12 / (1 + distance * 0.1), 0.01, 0.12), 'sine', 'weapons');
  }
  startAmbience() {
    if (!this.ready || this.ambienceNodes.length) return;
    const c = this.ctx;
    // Wind / building tonality: filtered noise loop
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 310;
    const g = c.createGain(); g.gain.value = 0.055;
    src.connect(lp); lp.connect(g); g.connect(this.bus.ambience);
    src.start();
    // Electrical hum
    const osc = c.createOscillator(); osc.type = 'sine'; osc.frequency.value = 60;
    const hg = c.createGain(); hg.gain.value = 0.018;
    osc.connect(hg); hg.connect(this.bus.ambience);
    osc.start();
    this.ambienceNodes.push(src, osc);
    // Rain ambience — high-frequency filtered noise that sounds like rain on surfaces
    const rainSrc = c.createBufferSource();
    rainSrc.buffer = this.noiseBuf; rainSrc.loop = true;
    const rainBp = c.createBiquadFilter();
    rainBp.type = 'bandpass'; rainBp.frequency.value = 4800; rainBp.Q.value = 0.6;
    const rainHp = c.createBiquadFilter();
    rainHp.type = 'highpass'; rainHp.frequency.value = 1200;
    const rainG = c.createGain(); rainG.gain.value = 0.065;
    rainSrc.connect(rainBp); rainBp.connect(rainHp); rainHp.connect(rainG); rainG.connect(this.bus.ambience);
    rainSrc.start();
    // Secondary rain layer — lower frequency "drumming" on metal
    const rain2 = c.createBufferSource();
    rain2.buffer = this.noiseBuf; rain2.loop = true;
    const r2lp = c.createBiquadFilter();
    r2lp.type = 'lowpass'; r2lp.frequency.value = 900;
    const r2g = c.createGain(); r2g.gain.value = 0.025;
    rain2.connect(r2lp); r2lp.connect(r2g); r2g.connect(this.bus.ambience);
    rain2.start();
    this.ambienceNodes.push(rainSrc, rain2);
  }
}
