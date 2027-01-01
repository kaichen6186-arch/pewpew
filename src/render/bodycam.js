import * as THREE from 'three';

/**
 * Health check for the exposure meter readback. A GPU that returns a flat,
 * fully saturated (all 0 or all 255) meter, or exposure pinned at its floor,
 * produces an all-black bodycam image. Returns true when the sample is suspect.
 */
export function meterLooksBroken(buffer, exposure, floor = 0.0205) {
  const r0 = buffer[0];
  let flat = true;
  for (let i = 4; i < buffer.length; i += 4) {
    if (buffer[i] !== r0) { flat = false; break; }
  }
  const saturated = flat && (r0 === 0 || r0 === 255);
  return saturated || exposure <= floor;
}

const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Accumulate one sub-frame shutter exposure (or overwrite on first exposure)
const ACCUM_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform float uWeight;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tScene, vUv).rgb * uWeight, 1.0); }
`;

// Equidistant fisheye + lateral chromatic aberration + radial smear + distortion
const LENS_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform float uFisheye;   // 0 = rectilinear, 1 = full bodycam fisheye
uniform float uChroma;    // 0..1
uniform float uZoom;      // optical zoom (ADS optics)
uniform vec2 uAspect;     // normalized radial aspect
uniform float uSkew;      // CMOS rolling-shutter skew
varying vec2 vUv;

const float HALF_FOV_TAN = 2.60509; // tan(69 deg)
const float FISH_ANGLE = 1.08210;   // 62 deg in radians

vec2 project(vec2 q) {
  float r = length(q * uAspect);
  if (r < 1e-4) return vec2(0.5);
  // Rectilinear identity vs equidistant fisheye
  float thetaRect = atan(r * HALF_FOV_TAN);
  float thetaFish = r * FISH_ANGLE;
  float theta = min(mix(thetaRect, thetaFish, uFisheye), 1.50);
  float scale = mix(1.0, tan(theta) / (HALF_FOV_TAN * r), uFisheye);
  return q * scale * 0.5 + 0.5;
}

void main() {
  vec2 q = (vUv * 2.0 - 1.0) / max(uZoom, 0.5);
  // CMOS rolling-shutter skew (more pronounced on fast panning)
  q.x += q.y * uSkew;
  float r = length(q * uAspect);
  float r2 = r * r;
  // Chromatic aberration increases quadratically toward edges — key bodycam signature
  float chroma = 0.014 * r2 * uChroma;
  // Radial blur increases dramatically at edges (barrel distortion blur)
  float blur = 0.016 * pow(r, 3.5) * (0.4 + 0.6 * uFisheye);
  // Additional tangential distortion (real cheap wide lenses have this)
  float tangential = 0.003 * r2 * r * uFisheye;

  vec2 uvG = project(q);
  vec2 uvR = project(q * (1.0 + chroma));
  vec2 uvB = project(q * (1.0 - chroma * 0.85));
  vec2 dir = normalize(q + vec2(1e-5));
  vec2 stepUv = (dir * uAspect) * blur * 0.5;

  // Multi-sample with weighted kernel for smoother edge blur
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = -4; i <= 4; i++) {
    float fi = float(i) / 4.0;
    // Gaussian-like weight
    float w = exp(-fi * fi * 3.0);
    vec2 o = stepUv * fi;
    // Add tangential offset for realistic lens imperfection
    vec2 tOff = vec2(-dir.y, dir.x) * tangential * fi;
    sum.r += texture2D(tSrc, clamp(uvR + o + tOff, 0.001, 0.999)).r * w;
    sum.g += texture2D(tSrc, clamp(uvG + o, 0.001, 0.999)).g * w;
    sum.b += texture2D(tSrc, clamp(uvB + o - tOff, 0.001, 0.999)).b * w;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 1.0);
}
`;

// First bloom downsample: only what the sensor could not hold
const BLOOM_DOWN0_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform float uKnee;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, clamp(vUv + o * uTexel, 0.001, 0.999)).rgb; }
void main() {
  vec3 c = (tap(vec2(-0.5,-0.5)) + tap(vec2(0.5,-0.5)) + tap(vec2(-0.5,0.5)) + tap(vec2(0.5,0.5))) * 0.25;
  float l = max(max(c.r, c.g), c.b);
  float keep = smoothstep(uKnee * 0.6, uKnee * 2.5, l);
  gl_FragColor = vec4(c * keep, 1.0);
}
`;

const BLOOM_DOWN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, clamp(vUv + uTexel * vec2(-0.5,-0.5), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(0.5,-0.5), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(-0.5,0.5), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(0.5,0.5), 0.001, 0.999)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.0);
}
`;

const BLOOM_UP_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, clamp(vUv, 0.001, 0.999)).rgb * 4.0;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(-1.0, 0.0), 0.001, 0.999)).rgb * 2.0;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2( 1.0, 0.0), 0.001, 0.999)).rgb * 2.0;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2( 0.0,-1.0), 0.001, 0.999)).rgb * 2.0;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2( 0.0, 1.0), 0.001, 0.999)).rgb * 2.0;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(-1.0,-1.0), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2( 1.0,-1.0), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2(-1.0, 1.0), 0.001, 0.999)).rgb;
  c += texture2D(tSrc, clamp(vUv + uTexel * vec2( 1.0, 1.0), 0.001, 0.999)).rgb;
  gl_FragColor = vec4(c / 16.0, 1.0);
}
`;

// Log2 luminance meter (32x18)
const METER_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float v = clamp((log2(max(l, 0.00003)) + 14.0) / 20.0, 0.0, 1.0);
  gl_FragColor = vec4(v, v, v, 1.0);
}
`;

// Small-sensor grade + grain + readout + compression + vignette + damage
const GRADE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tLens;
uniform sampler2D tGlow;
uniform sampler2D tDirt;
uniform float uExposure;
uniform float uTime;
uniform float uGrain;
uniform float uBloom;
uniform float uGrade;
uniform float uDamage;     // 0..1 damage flash
uniform float uLowHealth;  // 0..1 low health pulse
uniform float uNight;      // 0..1
uniform float uNvg;        // 0..1
uniform vec2 uSunPos;      // screen-space sun direction
uniform float uSunStrength;
uniform vec2 uResolution;
uniform vec2 uAspect;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q * uAspect);
  vec2 texel = 1.0 / uResolution;

  vec3 c = texture2D(tLens, vUv).rgb;

  // Sensor sharpening — unsharp mask for detail recovery (like real bodycam ISP)
  vec3 n = texture2D(tLens, clamp(vUv + vec2(1.5, 0.0) * texel, 0.001, 0.999)).rgb
         + texture2D(tLens, clamp(vUv - vec2(1.5, 0.0) * texel, 0.001, 0.999)).rgb
         + texture2D(tLens, clamp(vUv + vec2(0.0, 1.5) * texel, 0.001, 0.999)).rgb
         + texture2D(tLens, clamp(vUv - vec2(0.0, 1.5) * texel, 0.001, 0.999)).rgb;
  float ratio = clamp(luma(c) / max(luma(n) * 0.25, 0.0001), 0.5, 1.9);
  c *= mix(1.0, pow(ratio, 0.9), uGrade * 0.85);

  // Glow from clipped highlights — more realistic halation for small sensors
  vec3 glow = texture2D(tGlow, vUv).rgb;
  c += glow * 0.38 * uBloom;
  // Soft halo spread around brightest areas (simulates sensor blooming)
  float glowLuma = luma(glow);
  c += vec3(0.95, 0.88, 0.75) * glowLuma * 0.08 * uBloom;

  // Exposure + optical vignette
  c *= uExposure;
  c *= 1.0 / pow(1.0 + 0.42 * r * r, 2.0);

  // Small sensor hard clip with short log roll-off
  vec3 t = max(c - 0.55, vec3(0.0));
  vec3 rolled = 0.55 + min(t, vec3(0.25)) + 0.2 * log(1.0 + max(t - 0.25, vec3(0.0)) / 0.2);
  c = mix(c, rolled, step(0.55, c));
  c = clamp(c, 0.0, 1.0);

  // Small-sensor veiling glare / starburst around the sun or strong lights
  // Real bodycams show prominent lens flare from strong light sources
  if (uSunStrength > 0.01) {
    vec2 sd = (vUv - uSunPos) * vec2(1.0, uAspect.y / max(uAspect.x, 0.01));
    float d = length(sd);
    // Bright core disc
    float halo = exp(-d * 5.0) * 0.32 + exp(-d * 28.0) * 0.5;
    // Horizontal anamorphic streak (characteristic of wide-angle optics)
    float streak = exp(-abs(sd.y) * 48.0) * exp(-abs(sd.x) * 3.0) * 0.15;
    // Secondary ghost element on opposite side
    vec2 ghostDir = uSunPos - vec2(0.5);
    vec2 ghostPos = vec2(0.5) - ghostDir * 0.6;
    float ghostDist = length((vUv - ghostPos) * vec2(1.0, uAspect.y / max(uAspect.x, 0.01)));
    float ghost = exp(-ghostDist * 12.0) * 0.06;
    c += vec3(1.1, 0.92, 0.68) * (halo + streak) * uSunStrength * uGrade;
    c += vec3(0.7, 0.85, 1.0) * ghost * uSunStrength * uGrade;
  }

  // Real bodycam retains color; mild sensor desaturation in shadows
  float lum = luma(c);
  c = mix(vec3(lum), c, mix(1.0, 0.90, uGrade));
  // Split-tone: warm highlights, cool shadows (characteristic of bodycam ISP)
  vec3 shadowTint = mix(vec3(0.88, 0.94, 1.10), vec3(1.0, 0.98, 0.96), uNight);
  vec3 highTint = vec3(1.06, 1.01, 0.93);
  c *= mix(vec3(1.0), mix(shadowTint, highTint, smoothstep(0.08, 0.75, lum)), uGrade);

  // Contrast S-curve + black crush (bodycams clip blacks heavily)
  c = pow(max(c - 0.012 * (1.0 - uNight * 0.7), 0.0), vec3(1.16 - 0.14 * uNight));
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  c = mix(c, smoothstep(0.0, 1.0, c), (0.96 - 0.22 * uNight) * uGrade);
  c -= (0.035 + 0.018 * uNight) * uGrade;

  // Faint lens smudges / dust visible mainly against bright highlights
  // Real bodycams always have a dirty lens element
  float dirt = texture2D(tDirt, vUv).r;
  float dirtVisibility = smoothstep(0.05, 0.55, luma(c));
  c *= 1.0 - dirt * 0.12 * uGrade * dirtVisibility;
  // Smudge halation — dirt catches light from bright areas
  c += dirt * vec3(0.6, 0.55, 0.45) * 0.025 * uGrade * dirtVisibility * glowLuma;

  // Sensor grain at 30Hz in 1.6px cells — more realistic noise pattern
  float tick = floor(uTime * 30.0);
  vec2 cell = floor(vUv * uResolution / 1.6);
  float g1 = hash(cell + vec2(tick * 13.7, tick * 7.3)) - 0.5;
  float g2 = hash(cell + vec2(tick * 29.1 + 41.0, tick * 3.9)) - 0.5;
  float bright = luma(c);
  // Noise floor: real sensors have more noise in shadows but some in highlights too
  float noiseShape = 0.3 + 0.7 * (1.0 - smoothstep(0.0, 0.5, bright));
  float gAmt = uGrain * (0.08 + 0.025 * uNight) * noiseShape;
  // Chromatic noise (different noise in R, G, B channels — very realistic)
  c += vec3(g1, (g1 + g2) * 0.5, g2) * gAmt;
  // Fixed-pattern noise (spatially consistent, like real sensor hot pixels)
  float fpn = hash(cell * 0.5) - 0.5;
  c += fpn * gAmt * 0.15;

  // Rolling CMOS read-out lines — more visible in real bodycams
  float row = floor(vUv.y * uResolution.y * 0.5);
  float line = hash(vec2(row, tick * 0.25)) - 0.5;
  c += line * gAmt * 0.3;

  // Encoder compression blocks in dark areas — JPEG artifact simulation
  vec2 block = floor(vUv * uResolution / 8.0);
  float blk = hash(block + floor(tick * 0.5));
  float darkMask = 1.0 - smoothstep(0.02, 0.22, bright);
  c *= 1.0 - darkMask * uGrain * 0.11 * blk;
  // Block edge artifacts
  vec2 blockEdge = fract(vUv * uResolution / 8.0);
  float edgeMask = step(blockEdge.x, 0.06) + step(blockEdge.y, 0.06);
  c -= edgeMask * darkMask * uGrain * 0.015 * blk;

  // Scan line artifacts (subtle horizontal banding from CMOS sensor)
  float scanline = sin(vUv.y * uResolution.y * 3.14159) * 0.008 * uGrade;
  c -= scanline;

  // Damage / low health
  c = mix(c, vec3(c.r * 1.35 + 0.18, c.g * 0.28, c.b * 0.22), uDamage * 0.42);
  c *= 1.0 - uLowHealth * 0.2 * (0.5 + 0.5 * sin(uTime * 7.0));

  // Optional night vision
  if (uNvg > 0.01) {
    float nv = luma(c);
    vec3 green = vec3(nv * 0.1 + 0.015, nv * 1.22 + 0.06, nv * 0.14 + 0.015);
    c = mix(c, green, uNvg);
    c *= 1.0 + uNvg * 0.3 / (1.0 + r * r);
    // NV intensifies noise
    c += (g1 + g2) * 0.5 * uNvg * 0.05;
  }

  // Fisheye image circle — soft edge
  c *= 1.0 - smoothstep(1.02, 1.17, r);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

function makeMat(frag, uniforms, opts = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: frag, uniforms,
    depthTest: false, depthWrite: false, ...opts,
  });
}

export class Bodycam {
  constructor(renderer, settings) {
    this.renderer = renderer;
    this.settings = settings;
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.accumMat = makeMat(ACCUM_FRAG, { tScene: { value: null }, uWeight: { value: 1 } });
    this.lensMat = makeMat(LENS_FRAG, {
      tSrc: { value: null }, uFisheye: { value: 0.82 }, uChroma: { value: 0.8 },
      uZoom: { value: 1.0 }, uAspect: { value: new THREE.Vector2(1, 0.5625) }, uSkew: { value: 0 },
    });
    this.bloomDown0Mat = makeMat(BLOOM_DOWN0_FRAG, {
      tSrc: { value: null }, uKnee: { value: 1.1 }, uTexel: { value: new THREE.Vector2() },
    });
    this.bloomDownMat = makeMat(BLOOM_DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.bloomUpMat = makeMat(BLOOM_UP_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.meterMat = makeMat(METER_FRAG, { tSrc: { value: null } });
    this.dirtTexture = this.makeDirtTexture();
    this.gradeMat = makeMat(GRADE_FRAG, {
      tLens: { value: null }, tGlow: { value: null }, tDirt: { value: this.dirtTexture },
      uExposure: { value: 1.0 }, uTime: { value: 0 },
      uGrain: { value: 0.8 }, uBloom: { value: 0.8 }, uGrade: { value: 1.0 },
      uDamage: { value: 0 }, uLowHealth: { value: 0 }, uNight: { value: 0 }, uNvg: { value: 0 },
      uSunPos: { value: new THREE.Vector2(0.7, 0.8) }, uSunStrength: { value: 0 },
      uResolution: { value: new THREE.Vector2(1280, 720) },
      uAspect: { value: new THREE.Vector2(1, 0.5625) },
    });

    this.meterW = 32; this.meterH = 18;
    this.meterTarget = new THREE.WebGLRenderTarget(this.meterW, this.meterH, {
      type: THREE.UnsignedByteType, format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    this.meterBuffer = new Uint8Array(this.meterW * this.meterH * 4);
    this.meterBusy = false;
    // Self-healing: sustained broken meter readback switches to a safe pipeline
    this.safeMode = false;
    this.badMeterSamples = 0;
    this.safeModeEvent = false;
    this.exposure = 1.0;
    this.wantExposure = 1.0;
    this.exposureBias = 0;
    this.exposuresDone = 0;
    this.exposuresTotal = 4;
    this.time = 0;
    this.width = 1; this.height = 1;
    this.allocate(1280, 720);
  }

  makeDirtTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 512, 512);
    // Soft fingerprint/smudge blotches
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * 512, y = Math.random() * 512, r = 10 + Math.random() * 55;
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      const a = 0.05 + Math.random() * 0.18;
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Fine hairs / scratches
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 0.7;
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      const x = Math.random() * 512, y = Math.random() * 512;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + (Math.random() - 0.5) * 90, y + (Math.random() - 0.5) * 90,
        x + (Math.random() - 0.5) * 140, y + (Math.random() - 0.5) * 140);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  allocate(cssWidth, cssHeight) {
    const s = this.settings;
    const dpr = Math.min(window.devicePixelRatio || 1, s.get('maxPixelRatio'));
    const scale = s.get('resolutionScale') * dpr;
    const w = Math.max(320, Math.round(cssWidth * scale));
    const h = Math.max(180, Math.round(cssHeight * scale));
    const ss = this.safeMode ? 1.0 : s.get('supersample');
    const msaa = this.safeMode ? 0 : s.get('msaa');
    const sw = Math.round(w * ss), sh = Math.round(h * ss);
    if (this.width === w && this.height === h && this.sw === sw && this.sh === sh && this.msaa === msaa) return;
    this.width = w; this.height = h; this.sw = sw; this.sh = sh; this.msaa = msaa;
    this.disposeTargets();
    const hasFloat = this.renderer.extensions.has('EXT_color_buffer_float')
      || this.renderer.extensions.has('EXT_color_buffer_half_float');
    const half = {
      type: hasFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    };
    this.sceneTarget = new THREE.WebGLRenderTarget(sw, sh, { ...half, depthBuffer: true, samples: msaa });
    this.accumTarget = new THREE.WebGLRenderTarget(sw, sh, { ...half, depthBuffer: false });
    this.lensTarget = new THREE.WebGLRenderTarget(w, h, { ...half, depthBuffer: false });

    // Bloom pyramid
    this.bloomDown = [];
    this.bloomUp = [];
    let bw = w, bh = h;
    for (let i = 0; i < 6; i++) {
      bw = Math.max(8, Math.floor(bw / 2));
      bh = Math.max(8, Math.floor(bh / 2));
      this.bloomDown.push(new THREE.WebGLRenderTarget(bw, bh, { ...half, depthBuffer: false }));
      this.bloomUp.push(new THREE.WebGLRenderTarget(bw, bh, { ...half, depthBuffer: false }));
      if (bw <= 8 || bh <= 8) break;
    }
    const aspect = w / h;
    // Normalize so corner radial distance stays ~1.15 at any aspect (portrait or ultrawide)
    const minor = Math.min(aspect, 1 / aspect);
    const k = 1.147 / Math.sqrt(1 + minor * minor);
    const ax = k * Math.min(1, aspect), ay = k * Math.min(1, 1 / aspect);
    this.lensMat.uniforms.uAspect.value.set(ax, ay);
    this.gradeMat.uniforms.uAspect.value.set(ax, ay);
    this.gradeMat.uniforms.uResolution.value.set(w, h);
    s.dirtyGraphics = false;
  }
  disposeTargets() {
    for (const t of [this.sceneTarget, this.accumTarget, this.lensTarget,
                     ...(this.bloomDown || []), ...(this.bloomUp || [])]) t?.dispose();
  }
  beginFrame(exposures) {
    this.exposuresTotal = Math.max(1, Math.round(exposures));
    this.exposuresDone = 0;
  }
  /** Render one sub-frame exposure (called N times per frame) */
  captureExposure(scene, camera) {
    const r = this.renderer;
    r.setRenderTarget(this.sceneTarget);
    r.clear(true, true, true);
    r.render(scene, camera);

    this.accumMat.uniforms.tScene.value = this.sceneTarget.texture;
    this.accumMat.uniforms.uWeight.value = 1 / this.exposuresTotal;
    this.accumMat.blending = this.exposuresDone === 0
      ? THREE.NoBlending
      : THREE.CustomBlending;
    if (this.exposuresDone > 0) {
      this.accumMat.blendSrc = THREE.OneFactor;
      this.accumMat.blendDst = THREE.OneFactor;
      this.accumMat.blendEquation = THREE.AddEquation;
    }
    this.draw(this.accumMat, this.accumTarget);
    this.exposuresDone++;
  }
  draw(mat, target = null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }
  /** Finalize frame: fisheye -> bloom -> meter -> grade -> screen */
  resolve(dt, state = {}) {
    const r = this.renderer;
    const s = this.settings;
    this.time += dt;

    // 1. Lens
    this.lensMat.uniforms.tSrc.value = this.accumTarget.texture;
    this.lensMat.uniforms.uFisheye.value = s.get('fisheye');
    this.lensMat.uniforms.uChroma.value = s.get('chroma');
    this.lensMat.uniforms.uZoom.value = state.zoom || 1.0;
    this.lensMat.uniforms.uSkew.value = state.skew || 0;
    this.draw(this.lensMat, this.lensTarget);

    // 2. Exposure meter (32x18 log-luminance readback — tiny, synchronous)
    // Readback forces a GPU sync, so sample every other frame; the meter is smoothed anyway.
    this.meterFrame = (this.meterFrame || 0) + 1;
    if (s.get('exposureMode') === 'auto' && !this.safeMode && this.meterFrame % 2 === 0) {
      this.meterMat.uniforms.tSrc.value = this.lensTarget.texture;
      this.draw(this.meterMat, this.meterTarget);
      r.readRenderTargetPixels(this.meterTarget, 0, 0, this.meterW, this.meterH, this.meterBuffer);
      this.updateMeter(dt * 2);
      this.checkMeterHealth();
    }

    // 3. Bloom pyramid
    const levels = this.bloomDown.length;
    this.bloomDown0Mat.uniforms.tSrc.value = this.lensTarget.texture;
    this.bloomDown0Mat.uniforms.uKnee.value = 1.1 / Math.max(0.02, this.exposure);
    this.bloomDown0Mat.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    this.draw(this.bloomDown0Mat, this.bloomDown[0]);
    for (let i = 1; i < levels; i++) {
      this.bloomDownMat.uniforms.tSrc.value = this.bloomDown[i - 1].texture;
      this.bloomDownMat.uniforms.uTexel.value.set(1 / this.bloomDown[i - 1].width, 1 / this.bloomDown[i - 1].height);
      this.draw(this.bloomDownMat, this.bloomDown[i]);
    }
    let bloomTex = this.bloomDown[levels - 1].texture;
    for (let i = levels - 2; i >= 0; i--) {
      this.bloomUpMat.uniforms.tSrc.value = bloomTex;
      this.bloomUpMat.uniforms.uTexel.value.set(1 / this.bloomUp[i + 1].width, 1 / this.bloomUp[i + 1].height);
      this.draw(this.bloomUpMat, this.bloomUp[i]);
      bloomTex = this.bloomUp[i].texture;
    }
    this.bloomTex = bloomTex;

    // 4. Grade to screen
    const u = this.gradeMat.uniforms;
    u.tLens.value = this.lensTarget.texture;
    u.tGlow.value = bloomTex;
    u.uExposure.value = (s.get('exposureMode') === 'auto' && !this.safeMode)
      ? this.exposure * Math.pow(2, s.get('exposureBias'))
      : s.get('manualExposure') * Math.pow(2, s.get('exposureBias'));
    u.uTime.value = this.time;
    u.uGrain.value = s.get('grain');
    u.uBloom.value = s.get('bloom');
    u.uGrade.value = s.get('colorGrade');
    u.uDamage.value = state.damage || 0;
    u.uLowHealth.value = state.lowHealth || 0;
    u.uNight.value = state.night ? 1 : 0;
    u.uNvg.value = s.get('nvg') ? 1 : 0;
    u.uSunPos.value.copy(state.sunPos || u.uSunPos.value);
    u.uSunStrength.value = state.sunStrength || 0;
    this.draw(this.gradeMat, null);
  }
  checkMeterHealth() {
    if (meterLooksBroken(this.meterBuffer, this.exposure)) this.badMeterSamples++;
    else this.badMeterSamples = Math.max(0, this.badMeterSamples - 1);
    // ~90 meter samples (about 3 s of play) of broken readback -> engage safe mode once
    if (!this.safeMode && this.badMeterSamples > 90) {
      this.safeMode = true;
      this.safeModeEvent = true;
      this.exposure = 1.0;
      // Targets are reallocated at the start of the next frame (never mid-resolve)
      console.warn('[bodycam] exposure meter unhealthy; engaging safe graphics mode (no MSAA, no supersample, fixed exposure)');
    }
  }
  /** Returns true once after safe mode engages, so the game can tell the player. */
  consumeSafeModeEvent() {
    const e = this.safeModeEvent;
    this.safeModeEvent = false;
    return e;
  }
  updateMeter(dt) {
    const buf = this.meterBuffer;
    let sum = 0, wsum = 0;
    const brightest = [];
    for (let y = 0; y < this.meterH; y++) {
      for (let x = 0; x < this.meterW; x++) {
        const v = buf[(y * this.meterW + x) * 4] / 255;
        const logL = v * 20 - 14;
        const dx = (x + 0.5) / this.meterW * 2 - 1;
        const dy = (y + 0.5) / this.meterH * 2 - 1;
        const weight = Math.exp(-(dx * dx + dy * dy) * 5);
        sum += logL * weight;
        wsum += weight;
        brightest.push(Math.pow(2, logL));
      }
    }
    const avg = sum / wsum;
    const ceiling = this.settings.get('nvg') ? 40 : 140;
    let want = Math.min(ceiling, Math.max(0.02, 0.2 / Math.pow(2, avg)));
    // Protect torch / practical lights in dark scenes
    if (want > 5) {
      brightest.sort((a, b) => b - a);
      let top = 0;
      for (let i = 0; i < 10; i++) top += brightest[i];
      top /= 10;
      if (top * want > 1.5) want = Math.min(want, 1.5 / top);
    }
    this.wantExposure = want;
    const rate = want < this.exposure ? 5.5 : 1.6;
    this.exposure *= Math.pow(want / Math.max(this.exposure, 0.001), 1 - Math.exp(-dt * rate));
    this.exposure = Math.min(ceiling, Math.max(0.02, this.exposure));
  }
  dispose() { this.disposeTargets(); this.meterTarget.dispose(); }
}
