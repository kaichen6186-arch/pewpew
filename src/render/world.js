import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { PhysicsWorld } from '../core/physics.js';
import { canvasTexture, mulberry32, rand, clamp } from '../core/utils.js';

const TEX_ROOT = `${import.meta.env?.BASE_URL ?? '/'}assets/textures`;
// Polyhaven HDRIs (CC0) via @pmndrs/assets; used for daytime image-based lighting
const HDRI_URL = `${import.meta.env?.BASE_URL ?? '/'}assets/hdri/city.exr`;

const SURFACE_SETS = {
  concrete: 'Concrete047A', concrete2: 'Concrete048', concrete3: 'Concrete034',
  asphalt: 'Asphalt025C', brick: 'Bricks102', plaster: 'Plaster001',
  plaster2: 'Plaster002', metal: 'Metal049A', metal2: 'Metal055A',
  wood: 'Wood092', dirt: 'Ground037', rock: 'Rock058',
};

export class World {
  constructor(scene, settings, renderer) {
    this.scene = scene;
    this.settings = settings;
    this.renderer = renderer;
    this.physics = new PhysicsWorld();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.materials = {};
    this.textures = {};
    this.lights = [];
    this.flickers = [];
    this.decalGroup = new THREE.Group();
    this.group.add(this.decalGroup);
    this.decalCount = 0;
    this.maxDecals = 160;
    this.dust = null;
    this.bounceLights = [];
    this.night = false;
    this.loader = new THREE.TextureLoader();
    this.ready = false;
  }

  /** Load the daytime HDRI; resolves to null (procedural sky fallback) on any failure. */
  loadHdri() {
    return new Promise((resolve) => {
      try {
        new EXRLoader().load(HDRI_URL, (tex) => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          this.hdri = tex;
          resolve();
        }, undefined, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  async loadTextures() {
    const jobs = [];
    for (const [key, name] of Object.entries(SURFACE_SETS)) {
      for (const [suffix, prop, srgb] of [
        ['_Color.jpg', 'map', true], ['_NormalGL.jpg', 'normalMap', false],
        ['_Roughness.jpg', 'roughnessMap', false], ['_AmbientOcclusion.jpg', 'aoMap', false],
      ]) {
        jobs.push(new Promise((resolve) => {
          this.loader.load(`${TEX_ROOT}/${name}/${name}${suffix}`, (tex) => {
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
            tex.anisotropy = 8;
            if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
            tex.channel = 0;
            if (!this.textures[key]) this.textures[key] = {};
            this.textures[key][prop] = tex;
            resolve();
          }, undefined, () => resolve());
        }));
      }
    }
    jobs.push(this.loadHdri());
    await Promise.all(jobs);
    for (const key of Object.keys(SURFACE_SETS)) {
      const t = this.textures[key];
      this.materials[key] = new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap,
        ...(t.aoMap ? { aoMap: t.aoMap } : {}),
        normalScale: new THREE.Vector2(0.85, 0.85), roughness: 0.92, metalness: 0.02,
      });
    }
    this.makeSpecialMaterials();
    this.ready = true;
  }

  makeSpecialMaterials() {
    const grime = canvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#22211d'; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1800; i++) {
        const a = Math.random() * 0.08;
        ctx.fillStyle = `rgba(${Math.random() > 0.5 ? '10,10,9' : '90,84,72'},${a})`;
        ctx.fillRect(Math.random() * w, Math.random() * h, rand(3, 40), rand(3, 40));
      }
    });
    this.materials.grime = new THREE.MeshStandardMaterial({ map: grime, roughness: 1, color: 0x555149 });

    this.materials.hazard = new THREE.MeshStandardMaterial({
      map: canvasTexture(512, 128, (ctx, w, h) => {
        ctx.fillStyle = '#c9a526'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1b1a18';
        for (let x = -h; x < w + h; x += 64) {
          ctx.beginPath(); ctx.moveTo(x, h); ctx.lineTo(x + 32, h);
          ctx.lineTo(x + 32 + h, 0); ctx.lineTo(x + h, 0); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = 'rgba(25,22,18,0.45)';
        for (let i = 0; i < 900; i++) ctx.fillRect(Math.random() * w, Math.random() * h, rand(1, 9), rand(1, 5));
      }),
      roughness: 0.85,
    });

    this.materials.glass = new THREE.MeshStandardMaterial({
      color: 0x9ab6bf, metalness: 0.1, roughness: 0.08, transparent: true, opacity: 0.22,
      side: THREE.DoubleSide, depthWrite: false,
    });
    this.materials.brightWindow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.48, 1.62), side: THREE.DoubleSide });
    this.materials.lightTube = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 4.5, 4.8) });
    this.materials.lightTubeOff = new THREE.MeshStandardMaterial({ color: 0x333735, roughness: 0.6 });
    this.materials.redLamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(5.0, 0.3, 0.15) });
    this.materials.tarp = new THREE.MeshStandardMaterial({ color: 0x3a4038, roughness: 0.95, side: THREE.DoubleSide });
    this.materials.rust = new THREE.MeshStandardMaterial({ color: 0x5e3b28, roughness: 0.85, metalness: 0.45 });
    this.materials.darkMetal = new THREE.MeshStandardMaterial({ color: 0x2b2f31, roughness: 0.55, metalness: 0.78 });
    this.materials.sandbag = new THREE.MeshStandardMaterial({ color: 0x6d6855, roughness: 1.0 });
    this.materials.wet = new THREE.MeshStandardMaterial({ color: 0x1c2224, roughness: 0.08, metalness: 0.25 });
    // Tactical / industrial color accents (real BWC footage retains these hues)
    this.materials.paintYellow = new THREE.MeshStandardMaterial({ color: 0xd9a72b, roughness: 0.88 });
    this.materials.paintRed = new THREE.MeshStandardMaterial({ color: 0xb33022, roughness: 0.88 });
    this.materials.paintWhite = new THREE.MeshStandardMaterial({ color: 0xc9c8bd, roughness: 0.9 });
    this.materials.olive = new THREE.MeshStandardMaterial({ color: 0x5c7440, roughness: 0.86, metalness: 0.08 });
    this.materials.red = new THREE.MeshStandardMaterial({ color: 0xa82f24, roughness: 0.72, metalness: 0.2 });
    this.materials.blue = new THREE.MeshStandardMaterial({ color: 0x2b5d8a, roughness: 0.72, metalness: 0.2 });
    this.materials.blueTarp = new THREE.MeshStandardMaterial({ color: 0x2c5f9e, roughness: 0.95, side: THREE.DoubleSide });
    this.materials.green = new THREE.MeshStandardMaterial({ color: 0x5a9a4e, roughness: 0.85 });
    this.materials.orange = new THREE.MeshStandardMaterial({ color: 0xd46a22, roughness: 0.75 });
    this.materials.blood = new THREE.MeshStandardMaterial({ color: 0x4a0d0b, roughness: 0.45, transparent: true, opacity: 0.78, depthWrite: false });
    this.materials.caution = new THREE.MeshStandardMaterial({
      map: canvasTexture(512, 64, (ctx, w, h) => {
        ctx.fillStyle = '#d9a72b'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#181715';
        for (let x = -64; x < w + 64; x += 48) {
          ctx.beginPath(); ctx.moveTo(x, h); ctx.lineTo(x + 22, h);
          ctx.lineTo(x + 22 + h, 0); ctx.lineTo(x + h, 0); ctx.closePath(); ctx.fill();
        }
      }), roughness: 0.9, side: THREE.DoubleSide,
    });
    this.materials.sodiumLamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.5, 3.2, 0.9) });
    this.materials.blueLamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 2.2, 6.5) });
    this.materials.chainlink = new THREE.MeshStandardMaterial({
      map: canvasTexture(128, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(120,126,124,0.85)'; ctx.lineWidth = 3;
        for (let i = -128; i < 256; i += 22) {
          ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 128, 128); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(i + 128, 0); ctx.lineTo(i, 128); ctx.stroke();
        }
      }, { repeat: [6, 3] }),
      transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, metalness: 0.7, roughness: 0.5,
    });
    this.materials.stencil = (text, color = '#d8c9a0') => new THREE.MeshStandardMaterial({
      map: canvasTexture(512, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = color;
        ctx.font = 'bold 92px monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.globalAlpha = 0.72;
        ctx.fillText(text, w / 2, h / 2);
        for (let i = 0; i < 400; i++) {
          ctx.globalAlpha = Math.random() * 0.5;
          ctx.clearRect(Math.random() * w, Math.random() * h, rand(1, 18), rand(1, 8));
        }
      }),
      transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1,
    });
  }

  /** tiled box with automatic world-space UV scaling and optional collider */
  box(cx, cy, cz, sx, sy, sz, matKey, opts = {}) {
    const mat = typeof matKey === 'string' ? this.materials[matKey] : matKey;
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const tile = opts.tile || 2.2;
    const uv = geo.attributes.uv;
    // Scale UVs per face using face dimensions
    const faceDims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let f = 0; f < 6; f++) {
      const [uScale, vScale] = faceDims[f];
      for (let i = 0; i < 4; i++) {
        const idx = f * 4 + i;
        uv.setXY(idx, uv.getX(idx) * uScale / tile, uv.getY(idx) * vScale / tile);
      }
    }
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = opts.receiveShadow !== false;
    this.group.add(mesh);
    if (opts.collide !== false) {
      this.physics.addBox(cx, cy, cz, sx, sy, sz, {
        tag: opts.tag || 'wall', material: typeof matKey === 'string' ? matKey : 'concrete',
        shootThrough: opts.shootThrough, cover: opts.cover,
      });
    }
    return mesh;
  }

  /** Wall with optional doorway/window cutouts; builds segments + colliders */
  wallX(x1, x2, z, y0, y1, matKey, holes = [], thickness = 0.45) {
    const segments = [];
    let cursor = Math.min(x1, x2);
    const end = Math.max(x1, x2);
    const sorted = [...holes].sort((a, b) => a.x0 - b.x0);
    for (const h of sorted) {
      if (h.x0 > cursor) segments.push([cursor, h.x0, y0, y1]);
      if (h.y0 > y0) segments.push([h.x0, h.x1, y0, h.y0]);
      if (h.y1 < y1) segments.push([h.x0, h.x1, h.y1, y1]);
      cursor = Math.max(cursor, h.x1);
    }
    if (cursor < end) segments.push([cursor, end, y0, y1]);
    for (const [a, b, lo, hi] of segments) {
      if (b - a < 0.05 || hi - lo < 0.05) continue;
      this.box((a + b) / 2, (lo + hi) / 2, z, b - a, hi - lo, thickness, matKey, { cover: hi - lo > 0.9 });
    }
    // Window glass / bright panes
    for (const h of sorted) {
      if (!h.window) continue;
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(h.x1 - h.x0, h.y1 - h.y0),
        h.bright ? this.materials.brightWindow : this.materials.glass);
      pane.position.set((h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2, z + (h.bright ? -thickness * 0.51 : 0));
      if (h.bright) { pane.rotation.y = Math.PI; pane.castShadow = false; pane.receiveShadow = false; }
      this.group.add(pane);
      // Window frame mullions
      const mx = (h.x0 + h.x1) / 2;
      this.box(mx, (h.y0 + h.y1) / 2, z, 0.08, h.y1 - h.y0, thickness + 0.02, 'darkMetal', { collide: false });
      this.box((h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2, z, h.x1 - h.x0, 0.08, thickness + 0.02, 'darkMetal', { collide: false });
      this.box((h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2, z, 0.06, h.y1 - h.y0, thickness + 0.02, 'darkMetal', { collide: false });
    }
  }
  wallZ(z1, z2, x, y0, y1, matKey, holes = [], thickness = 0.45) {
    const segments = [];
    let cursor = Math.min(z1, z2);
    const end = Math.max(z1, z2);
    const sorted = [...holes].sort((a, b) => a.z0 - b.z0);
    for (const h of sorted) {
      if (h.z0 > cursor) segments.push([cursor, h.z0, y0, y1]);
      if (h.y0 > y0) segments.push([h.z0, h.z1, y0, h.y0]);
      if (h.y1 < y1) segments.push([h.z0, h.z1, h.y1, y1]);
      cursor = Math.max(cursor, h.z1);
    }
    if (cursor < end) segments.push([cursor, end, y0, y1]);
    for (const [a, b, lo, hi] of segments) {
      if (b - a < 0.05 || hi - lo < 0.05) continue;
      this.box(x, (lo + hi) / 2, (a + b) / 2, thickness, hi - lo, b - a, matKey, { cover: hi - lo > 0.9 });
    }
    for (const h of sorted) {
      if (!h.window) continue;
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(h.z1 - h.z0, h.y1 - h.y0),
        h.bright ? this.materials.brightWindow : this.materials.glass);
      pane.position.set(x + (h.bright ? thickness * 0.51 : 0), (h.y0 + h.y1) / 2, (h.z0 + h.z1) / 2);
      if (h.bright) pane.rotation.y = Math.PI / 2;
      this.group.add(pane);
    }
  }

  stencil(text, x, y, z, rotY = 0, w = 2.4, h = 1.2, color = '#d8c9a0') {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.materials.stencil(text, color));
    m.position.set(x, y, z); m.rotation.y = rotY;
    this.group.add(m);
  }

  fluorescent(x, y, z, axis = 'x', length = 2.2, on = true) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? length + 0.1 : 0.24, 0.12, axis === 'z' ? length + 0.1 : 0.24),
      this.materials.darkMetal);
    housing.position.set(x, y + 0.07, z);
    this.group.add(housing);
    const tube = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? length : 0.07, 0.04, axis === 'z' ? length : 0.07),
      on ? this.materials.lightTube : this.materials.lightTubeOff);
    tube.position.set(x, y, z);
    this.group.add(tube);
    if (on) {
      const l = new THREE.PointLight(0xd9e8f0, 8.5, 12, 2);
      l.position.set(x, y - 0.25, z);
      this.group.add(l);
      this.lights.push(l);
      if (Math.random() < 0.3) this.flickers.push({ light: l, tube, base: 8.5, phase: rand(0, 10), rate: rand(4, 13) });
    }
    return tube;
  }

  sandbagWall(cx, cz, yaw = 0, count = 5) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz); g.rotation.y = yaw;
    const bagGeo = new THREE.SphereGeometry(0.5, 10, 8);
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < count - (row % 2); i++) {
        const bag = new THREE.Mesh(bagGeo, this.materials.sandbag);
        bag.scale.set(rand(0.62, 0.7), rand(0.21, 0.25), rand(0.34, 0.39));
        bag.position.set((i - (count - (row % 2) - 1) / 2) * 0.68 + (row % 2 ? 0.12 : 0),
          0.13 + row * 0.23, rand(-0.04, 0.04));
        bag.rotation.set(rand(-0.05, 0.05), rand(-0.1, 0.1), rand(-0.04, 0.04));
        bag.castShadow = bag.receiveShadow = true;
        g.add(bag);
      }
    }
    this.group.add(g);
    const sx = Math.abs(Math.cos(yaw)) * count * 0.7 + Math.abs(Math.sin(yaw)) * 0.45;
    const sz = Math.abs(Math.sin(yaw)) * count * 0.7 + Math.abs(Math.cos(yaw)) * 0.45;
    this.physics.addBox(cx, 0.36, cz, sx, 0.72, sz, { material: 'dirt', cover: true });
    this.physics.coverPoints.push([cx, 0.72, cz]);
  }

  barrel(cx, cz, explosive = false) {
    const m = explosive ? this.materials.hazard : this.materials.rust;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.98, 16), m);
    mesh.position.set(cx, 0.49, cz);
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);
    this.physics.addBox(cx, 0.49, cz, 0.7, 0.98, 0.7, { material: 'metal', tag: explosive ? 'barrel_explosive' : 'barrel', cover: true });
    this.physics.coverPoints.push([cx, 0.98, cz]);
    return mesh;
  }

  crate(cx, cz, sx = 1.1, sy = 1.1, sz = 1.1, matKey = 'wood', y = null) {
    const cy = y ?? sy / 2;
    this.box(cx, cy, cz, sx, sy, sz, matKey, { cover: sy > 0.8 });
    if (matKey === 'wood') {
      // Metal corner straps
      for (const s of [-1, 1]) {
        this.box(cx, cy + sy * 0.42, cz + s * (sz / 2 + 0.01), sx + 0.02, 0.07, 0.02, 'darkMetal', { collide: false });
      }
    }
    this.physics.coverPoints.push([cx, cy + sy / 2, cz]);
  }

  rubble(cx, cz, radius = 2.2, seed = 1) {
    const rng = mulberry32(seed);
    const geo = new THREE.DodecahedronGeometry(0.25, 0);
    const count = Math.floor(radius * 9);
    const inst = new THREE.InstancedMesh(geo, this.materials.concrete3, count);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * radius;
      dummy.position.set(cx + Math.cos(a) * r, rand(0.02, 0.16), cz + Math.sin(a) * r);
      dummy.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      const s = rand(0.25, 1.15);
      dummy.scale.set(s, s * rand(0.4, 0.8), s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.castShadow = inst.receiveShadow = true;
    this.group.add(inst);
  }

  jerseyBarrier(cx, cz, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz); g.rotation.y = yaw;
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.85, 0.55), this.materials.concrete2);
    base.position.y = 0.425; base.castShadow = base.receiveShadow = true;
    g.add(base);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 0.34), this.materials.concrete2);
    top.position.y = 0.9; top.castShadow = true;
    g.add(top);
    this.group.add(g);
    const sx = Math.abs(Math.cos(yaw)) * 2.4 + Math.abs(Math.sin(yaw)) * 0.55;
    const sz = Math.abs(Math.sin(yaw)) * 2.4 + Math.abs(Math.cos(yaw)) * 0.55;
    this.physics.addBox(cx, 0.48, cz, sx, 0.96, sz, { material: 'concrete', cover: true });
    this.physics.coverPoints.push([cx, 0.96, cz]);
  }

  fence(x1, z1, x2, z2, y = 0) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const midX = (x1 + x2) / 2, midZ = (z1 + z2) / 2;
    const angle = Math.atan2(x2 - x1, z2 - z1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, 3.2), this.materials.chainlink);
    mesh.position.set(midX, y + 1.6, midZ);
    mesh.rotation.y = angle + Math.PI / 2;
    this.group.add(mesh);
    for (let t = 0; t <= len; t += 3) {
      const px = x1 + (x2 - x1) * (t / len), pz = z1 + (z2 - z1) * (t / len);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 3.3, 8), this.materials.darkMetal);
      post.position.set(px, y + 1.65, pz);
      this.group.add(post);
    }
    this.physics.addBox(midX, y + 1.6, midZ, Math.abs(x2 - x1) + 0.2, 3.2, Math.abs(z2 - z1) + 0.2,
      { material: 'metal', shootThrough: true });
  }

  vehicle(cx, cz, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz); g.rotation.y = yaw;
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.85, 4.4), this.materials.rust);
    body.position.y = 0.72; body.castShadow = body.receiveShadow = true; g.add(body);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.75, 2.1), this.materials.darkMetal);
    cab.position.set(0, 1.45, -0.3); cab.castShadow = true; g.add(cab);
    for (const wx of [-1.02, 1.02]) for (const wz of [-1.4, 1.4]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.22, 12), this.materials.grime);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.38, wz); g.add(wheel);
    }
    this.group.add(g);
    const sx = Math.abs(Math.cos(yaw)) * 2.0 + Math.abs(Math.sin(yaw)) * 4.4;
    const sz = Math.abs(Math.sin(yaw)) * 2.0 + Math.abs(Math.cos(yaw)) * 4.4;
    this.physics.addBox(cx, 0.9, cz, sx, 1.8, sz, { material: 'metal', cover: true, tag: 'vehicle' });
    this.physics.coverPoints.push([cx, 1.8, cz]);
  }

  buildSkyAndLighting() {
    this.night = false;
    // PMREM environment for realistic metal reflections
    const skyGeo = new THREE.SphereGeometry(60, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { uNight: { value: 0 }, uSunDir: { value: new THREE.Vector3(0.5, 0.7, -0.5).normalize() } },
      vertexShader: 'varying vec3 vP; void main(){vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec3 vP; uniform float uNight; uniform vec3 uSunDir;
        void main(){
          vec3 d=normalize(vP);
          float h=clamp(d.y*0.5+0.5,0.0,1.0);
          // Moody overcast: gray-blue base with warm horizon glow and diffused sun
          vec3 horizon = vec3(0.72, 0.62, 0.52);
          vec3 zenith  = vec3(0.28, 0.38, 0.55);
          vec3 day = mix(horizon, zenith, smoothstep(0.38, 0.88, h));
          // Overcast cloud layer simulation — darker patches
          float cloudNoise = sin(d.x * 8.0 + d.z * 5.0) * 0.5 + 0.5;
          cloudNoise *= sin(d.x * 3.0 - d.z * 7.0) * 0.5 + 0.5;
          day -= vec3(0.08) * cloudNoise * smoothstep(0.5, 0.8, h);
          // Warm low-horizon glow
          day += vec3(0.35, 0.28, 0.20) * pow(1.0 - abs(h - 0.45) * 2.0, 3.5);
          // Diffused sun (overcast, so soft)
          float sd = max(dot(d, uSunDir), 0.0);
          day += vec3(1.2, 0.95, 0.65) * pow(sd, 48.0) * 0.8;
          day += vec3(0.7, 0.55, 0.35) * pow(sd, 8.0) * 0.25;
          // Night sky
          vec3 night = mix(vec3(0.018, 0.022, 0.038), vec3(0.012, 0.018, 0.035), h);
          // Night stars (subtle)
          float star = step(0.998, fract(sin(dot(floor(d.xz * 200.0), vec2(12.9898, 78.233))) * 43758.5453));
          night += star * 0.15 * step(0.6, h);
          gl_FragColor=vec4(mix(day,night,uNight),1.0);
        }`,
    });
    this.skyGeo = skyGeo;
    this.skyMat = skyMat;
    // Visible overcast sky dome (radius inside camera far plane)
    const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 24, 16), skyMat);
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    dome.material.depthWrite = false;
    dome.material.fog = false;
    this.group.add(dome);
    this.skyDome = dome;
    this.buildEnvironment();
    this.scene.environmentIntensity = 0.65;

    this.sun = new THREE.DirectionalLight(0xffc888, 6.1);
    this.sun.position.set(34, 24, -26);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -46; this.sun.shadow.camera.right = 46;
    this.sun.shadow.camera.top = 46; this.sun.shadow.camera.bottom = -46;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 130;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.025;
    this.group.add(this.sun);
    this.group.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0x6fa6f0, 0x7a5b3c, 0.44);
    this.group.add(this.hemi);

    // Flashlight & bounce
    this.flashlight = new THREE.SpotLight(0xfff4e2, 0, 32, 0.44, 0.55, 1.4);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.2;
    this.flashlight.shadow.camera.far = 32;
    this.flashlight.shadow.bias = -0.0005;
    this.group.add(this.flashlight);
    this.group.add(this.flashlight.target);
    for (let i = 0; i < 4; i++) {
      const bl = new THREE.PointLight(0xbcd0dd, 0, 7, 2);
      this.group.add(bl);
      this.bounceLights.push(bl);
    }
    // Atmospheric fog for industrial depth
    this.scene.fog = new THREE.FogExp2(0x96a3ac, 0.004);
    this.buildDust();
    this.buildRain();
  }

  buildDust() {
    const N = 420;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = rand(-6, 6); pos[i * 3 + 1] = rand(-2, 4); pos[i * 3 + 2] = rand(-6, 6);
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uFlashPos: { value: new THREE.Vector3() },
        uFlashDir: { value: new THREE.Vector3(0, 0, -1) }, uFlashOn: { value: 0 },
      },
      vertexShader: `attribute float aSeed; uniform float uTime; uniform vec3 uFlashPos; uniform vec3 uFlashDir; uniform float uFlashOn;
        varying float vBright;
        void main(){
          vec3 p = position;
          p.x += sin(uTime*0.32 + aSeed*31.0)*0.35;
          p.y += sin(uTime*0.21 + aSeed*17.0)*0.25;
          vec3 toP = p - uFlashPos;
          float dist = length(toP);
          float cone = dot(normalize(toP + vec3(0.0001)), uFlashDir);
          float lit = smoothstep(0.72, 0.96, cone) * (1.0 - smoothstep(2.0, 14.0, dist));
          vBright = (0.022 + lit * 0.9 * uFlashOn) * (0.4 + 0.6*aSeed);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(12.0 / max(-mv.z, 0.4), 1.0, 2.4);
        }`,
      fragmentShader: `varying float vBright;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = (1.0 - smoothstep(0.1, 0.5, d)) * vBright;
          gl_FragColor = vec4(vec3(0.95,0.93,0.86), a);
        }`,
    });
    this.dust = new THREE.Points(geo, mat);
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
  }

  /** Image-based lighting: real HDRI by day, procedural sky at night (or if HDRI failed). */
  buildEnvironment() {
    this.envRT?.dispose();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    if (!this.night && this.hdri) {
      this.envRT = pmrem.fromEquirectangular(this.hdri);
    } else {
      const s = new THREE.Scene();
      s.add(new THREE.Mesh(this.skyGeo || new THREE.SphereGeometry(60, 24, 16), this.skyMat));
      this.envRT = pmrem.fromScene(s, 0.04);
    }
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();
  }

  setNight(v) {
    this.night = v;
    this.skyMat.uniforms.uNight.value = v ? 1 : 0;
    this.buildEnvironment();
    this.sun.intensity = v ? 0.24 : 6.1;
    this.sun.color.setHex(v ? 0x8fa8d0 : 0xffc888);
    this.hemi.intensity = v ? 0.16 : 0.44;
    this.scene.fog.color.setHex(v ? 0x1a2530 : 0x8a9baa);
    this.scene.fog.density = v ? 0.008 : 0.0024;
    for (const f of this.flickers) f.light.intensity = v ? f.base * (f.nightBoost ? 0.95 : 0.4) : f.base;
    for (const l of this.lights) if (!this.flickers.some((f) => f.light === l)) l.intensity = v ? 3.5 : 8.5;
  }

  addDecal(pos, normal, kind = 'bullet') {
    if (!this.settings.get('decals')) return;
    const size = kind === 'blood' ? rand(0.35, 0.75) : rand(0.09, 0.17);
    const tex = this.getDecalTexture(kind);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -2, opacity: kind === 'blood' ? 0.9 : 0.8,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    mesh.position.set(pos[0] + normal[0] * 0.012, pos[1] + normal[1] * 0.012, pos[2] + normal[2] * 0.012);
    mesh.lookAt(pos[0] + normal[0], pos[1] + normal[1], pos[2] + normal[2]);
    mesh.rotateZ(rand(0, Math.PI * 2));
    this.decalGroup.add(mesh);
    this.decalCount++;
    if (this.decalCount > this.maxDecals) {
      const old = this.decalGroup.children.shift();
      old?.geometry.dispose(); old?.material.dispose();
    }
  }
  getDecalTexture(kind) {
    if (!this._decalTex) this._decalTex = {};
    if (this._decalTex[kind]) return this._decalTex[kind];
    const tex = canvasTexture(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2;
      if (kind === 'blood') {
        for (let i = 0; i < 24; i++) {
          const a = rand(0, Math.PI * 2), r = rand(0, 36);
          ctx.fillStyle = `rgba(${randInt(55, 110)},${randInt(4, 16)},${randInt(4, 12)},${rand(0.45, 0.9)})`;
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rand(2, 12), 0, 7); ctx.fill();
        }
      } else if (kind === 'scorch') {
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 58);
        g.addColorStop(0, 'rgba(10,8,6,0.95)'); g.addColorStop(0.5, 'rgba(25,20,16,0.6)'); g.addColorStop(1, 'rgba(10,8,6,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = 'rgba(8,8,8,0.92)';
        ctx.beginPath(); ctx.arc(cx, cy, 14, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(150,145,135,0.5)'; ctx.lineWidth = 3;
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * Math.PI * 2 + rand(-0.2, 0.2);
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12);
          ctx.lineTo(cx + Math.cos(a) * rand(22, 40), cy + Math.sin(a) * rand(22, 40)); ctx.stroke();
        }
      }
    });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    this._decalTex[kind] = tex;
    return tex;
  }

  buildRain() {
    const N = 3000;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 80;
      pos[i * 3 + 1] = Math.random() * 20;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 80;
      vel[i * 3] = (Math.random() - 0.5) * 0.3;
      vel[i * 3 + 1] = -(12 + Math.random() * 6);
      vel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uIntensity: { value: 1.0 },
      },
      vertexShader: `
        attribute vec3 aVel;
        uniform float uTime;
        uniform vec3 uCamPos;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          // Wrap around camera so rain always visible
          float range = 40.0;
          p.x = mod(p.x - uCamPos.x + range, range * 2.0) - range + uCamPos.x;
          p.z = mod(p.z - uCamPos.z + range, range * 2.0) - range + uCamPos.z;
          p.y = mod(p.y + uTime * aVel.y, 20.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          vAlpha = smoothstep(35.0, 5.0, dist) * 0.45;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(3.5 / max(dist * 0.08, 0.1), 1.0, 4.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        uniform float uIntensity;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          // Elongated rain streaks
          float streak = smoothstep(0.5, 0.0, abs(gl_PointCoord.x - 0.5) * 3.0) * smoothstep(0.5, 0.1, d);
          float a = streak * vAlpha * uIntensity;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.72, 0.78, 0.85, a);
        }
      `,
    });
    this.rain = new THREE.Points(geo, mat);
    this.rain.frustumCulled = false;
    this.group.add(this.rain);

    // Rain splash particles on ground plane
    const splashN = 600;
    const splashPos = new Float32Array(splashN * 3);
    const splashSeed = new Float32Array(splashN);
    for (let i = 0; i < splashN; i++) {
      splashPos[i * 3] = (Math.random() - 0.5) * 60;
      splashPos[i * 3 + 1] = 0.02;
      splashPos[i * 3 + 2] = (Math.random() - 0.5) * 60;
      splashSeed[i] = Math.random();
    }
    const splashGeo = new THREE.BufferGeometry();
    splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPos, 3));
    splashGeo.setAttribute('aSeed', new THREE.BufferAttribute(splashSeed, 1));
    const splashMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uCamPos: { value: new THREE.Vector3() } },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float range = 30.0;
          p.x = mod(p.x - uCamPos.x + range, range * 2.0) - range + uCamPos.x;
          p.z = mod(p.z - uCamPos.z + range, range * 2.0) - range + uCamPos.z;
          // Cyclic splash animation per particle
          float t = fract(uTime * 3.0 + aSeed * 10.0);
          vAlpha = (1.0 - t) * 0.35;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          vAlpha *= smoothstep(30.0, 3.0, dist);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(6.0 * (1.0 - t * 0.5) / max(dist * 0.06, 0.1), 1.0, 5.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float ring = smoothstep(0.2, 0.35, d) * (1.0 - smoothstep(0.35, 0.5, d));
          float a = ring * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.8, 0.85, 0.9, a);
        }
      `,
    });
    this.rainSplashes = new THREE.Points(splashGeo, splashMat);
    this.rainSplashes.frustumCulled = false;
    this.group.add(this.rainSplashes);
  }

  update(dt, camera, time) {
    // Flickering fluorescents
    for (const f of this.flickers) {
      const v = 0.72 + 0.28 * Math.sin(time * f.rate + f.phase);
      const glitch = Math.sin(time * 37 + f.phase * 5) > 0.97 ? 0.15 : 1;
      const scale = (this.night ? (f.nightBoost ? 0.95 : 0.4) : 1) * v * glitch;
      f.light.intensity = f.base * scale;
      if (f.tube) {
        f.tube.material = this.materials.lightTube;
        f.tube.scale.y = 0.6 + 0.4 * scale;
      }
    }
    // Dust follows camera
    if (this.dust) {
      this.dust.visible = this.settings.get('dust');
      this.dust.position.set(camera.position.x, camera.position.y - 1.0, camera.position.z);
      this.dust.material.uniforms.uTime.value = time;
    }
    // Rain system
    if (this.rain) {
      this.rain.material.uniforms.uTime.value = time;
      this.rain.material.uniforms.uCamPos.value.copy(camera.position);
      this.rainSplashes.material.uniforms.uTime.value = time;
      this.rainSplashes.material.uniforms.uCamPos.value.copy(camera.position);
    }
    // Steam particles
    if (this.steam) {
      this.steam.material.uniforms.uTime.value = time;
    }
  }

  /** Update flashlight + 4 bounce fill lights from beam hits (research step 10) */
  updateFlashlight(camera, on, time) {
    const flicker = 1 + 0.012 * Math.sin(37 * time);
    this.flashlight.intensity = on ? 145 * flicker : 0;
    if (this.dust) this.dust.material.uniforms.uFlashOn.value = on ? 1 : 0;
    if (!on || !this.settings.get('flashlightBounce')) {
      for (const b of this.bounceLights) b.intensity = 0;
      return;
    }
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const origin = camera.position;
    this.flashlight.position.copy(origin);
    this.flashlight.target.position.copy(origin).addScaledVector(dir, 14);
    this.flashlight.target.updateMatrixWorld();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    for (let i = 0; i < this.bounceLights.length; i++) {
      const a = i / this.bounceLights.length * Math.PI * 2 + 0.4;
      const d = dir.clone().addScaledVector(right, Math.cos(a) * 0.24).addScaledVector(up, Math.sin(a) * 0.24).normalize();
      const hit = this.physics.raycast(origin.x, origin.y, origin.z, d.x, d.y, d.z, 12, true);
      if (hit && hit.dist < 11) {
        this.bounceLights[i].position.set(
          hit.point[0] + hit.normal[0] * 0.25,
          hit.point[1] + hit.normal[1] * 0.25,
          hit.point[2] + hit.normal[2] * 0.25,
        );
        this.bounceLights[i].intensity = 7.5 * flicker;
      } else this.bounceLights[i].intensity = 0;
    }
    if (this.dust) {
      this.dust.material.uniforms.uFlashPos.value.copy(origin);
      this.dust.material.uniforms.uFlashDir.value.copy(dir);
      this.dust.material.uniforms.uFlashOn.value = 1;
    }
  }

  /** Build the Sector 07 quarantine compound */
  build() {
    const P = this.physics;
    const M = this.materials;
    this.spawn = { player: [-2, 0, 4], ally: [[-4,0,6],[-2,0,8],[2,0,8],[4,0,6]],
      enemy: [[22,0,-26],[-22,0,-26],[24,0,26],[-24,0,26],[0,0,-32],[0,0,32],[30,0,0],[-30,0,0]],
      zombie: [[26,0,-28],[-26,0,-28],[26,0,28],[-26,0,28],[0,0,-34],[0,0,34],[34,0,2],[-34,0,-2]] };

    // Outer perimeter walls & ground
    this.box(0, -0.25, 0, 84, 0.5, 84, 'asphalt', { tile: 3.0, collide: false });
    this.box(0, 2.6, -41, 84, 5.2, 0.7, 'concrete', { tile: 3 });
    this.box(0, 2.6, 41, 84, 5.2, 0.7, 'concrete', { tile: 3 });
    this.box(-41, 2.6, 0, 0.7, 5.2, 84, 'concrete', { tile: 3 });
    this.box(41, 2.6, 0, 0.7, 5.2, 84, 'concrete', { tile: 3 });

    // ===== NORTH WAREHOUSE (z -38..-15) =====
    this.box(0, 0.02, -26, 62, 0.06, 22, 'concrete2', { tile: 3, collide: false });
    // Roof with skylight slits
    for (let x = -30; x <= 24; x += 9) {
      this.box(x + 3, 7.6, -26.5, 8.5, 0.35, 22, 'metal2', { tile: 3, collide: false });
    }
    // North wall with blown-out bright windows (exposure showcase)
    this.wallX(-31, 31, -38, 0, 7.8, 'concrete', [
      { x0: -25, x1: -18, y0: 2.2, y1: 5.6, window: true, bright: true },
      { x0: -8, x1: -1, y0: 2.2, y1: 5.6, window: true, bright: true },
      { x0: 9, x1: 16, y0: 2.2, y1: 5.6, window: true, bright: true },
      { x0: 21, x1: 27, y0: 2.2, y1: 5.6, window: true, bright: true },
    ]);
    this.wallX(-31, -15, -15, 0, 7.8, 'concrete', [{ x0: -24, x1: -20, y0: 0, y1: 3.2 }]);
    this.wallX(-11, 11, -15, 0, 7.8, 'concrete', [{ x0: -4, x1: 4, y0: 0, y1: 3.6 }]);
    this.wallX(15, 31, -15, 0, 7.8, 'concrete', [{ x0: 20, x1: 24, y0: 0, y1: 3.2 }]);

    // Steel pillars & trusses
    for (const x of [-28, -14, 0, 14, 28]) {
      this.box(x, 3.8, -22, 0.55, 7.6, 0.55, 'rust');
      this.box(x, 3.8, -32, 0.55, 7.6, 0.55, 'rust');
      this.box(x, 7.25, -27, 0.3, 0.3, 11, 'darkMetal', { collide: false });
    }
    // Shelving, containers, crates
    for (const [x, z] of [[-22,-30],[-16,-30],[16,-30],[22,-30],[-24,-20],[23,-20]]) {
      this.box(x, 1.2, z, 0.15, 2.4, 4.2, 'darkMetal', { cover: true });
      for (let y = 0.5; y <= 2.1; y += 0.8) {
        this.box(x, y, z, 1.1, 0.08, 4.2, 'metal2', { collide: false });
      }
      this.crate(x + (x < 0 ? 0.7 : -0.7), z + (z % 2 ? 0.5 : -0.5), 0.9, 0.75, 0.9, 'wood');
    }
    this.box(-6, 1.35, -33, 6.2, 2.7, 2.4, 'metal', { cover: true });
    this.box(6, 1.35, -33, 6.2, 2.7, 2.4, 'rust', { cover: true });
    this.stencil('SECTOR 07', 0, 4.2, -37.7, 0, 5.5, 2.0, '#d0c8b0');
    this.stencil('QUARANTINE ZONE', -18, 4.2, -37.7, 0, 5.5, 1.5, '#c46a50');
    this.fluorescent(-12, 7.1, -26, 'z', 3.0, true);
    this.fluorescent(12, 7.1, -26, 'z', 3.0, true);
    this.fluorescent(0, 7.1, -33, 'x', 3.0, true);
    this.rubble(-27, -35, 2.2, 11);
    this.rubble(27, -35, 2.0, 12);
    this.barrel(-3, -19, true); this.barrel(-1.9, -19.4, true);
    this.jerseyBarrier(0, -18.5, 0);

    // ===== SOUTH BARRACKS / CQB (z 15..38) =====
    this.box(0, 0.02, 26, 62, 0.06, 22, 'concrete3', { tile: 2.6, collide: false });
    this.box(0, 4.0, 26, 62, 0.3, 22, 'concrete2', { tile: 3, collide: false });
    this.wallX(-31, 31, 38, 0, 4.0, 'brick', [
      { x0: -24, x1: -20, y0: 1.4, y1: 3.1, window: true, bright: true },
      { x0: -6, x1: -2, y0: 1.4, y1: 3.1, window: true, bright: false },
      { x0: 14, x1: 18, y0: 1.4, y1: 3.1, window: true, bright: true },
    ]);
    this.wallX(-31, -15, 15, 0, 4.0, 'concrete', [{ x0: -25, x1: -21, y0: 0, y1: 2.8 }]);
    this.wallX(-11, 11, 15, 0, 4.0, 'concrete', [{ x0: -3, x1: 3, y0: 0, y1: 3.0 }]);
    this.wallX(15, 31, 15, 0, 4.0, 'concrete', [{ x0: 20, x1: 24, y0: 0, y1: 2.8 }]);
    // Interior partition walls with doorways (rooms)
    for (const x of [-16, -4, 8, 20]) {
      this.wallZ(16, 37, x, 0, 4.0, 'plaster', [{ z0: 23, z1: 25.4, y0: 0, y1: 2.5 }, { z0: 31, z1: 33.4, y0: 0, y1: 2.5 }]);
    }
    this.wallX(-16, 8, 29, 0, 4.0, 'plaster2', [
      { x0: -12, x1: -9.6, y0: 0, y1: 2.4 }, { x0: -2, x1: 0.4, y0: 0, y1: 2.4 }, { x0: 3, x1: 5.4, y0: 0, y1: 2.4 },
    ]);
    // Furniture: lockers, beds, desks
    for (const x of [-25, -20, -11, 2, 13, 25]) {
      this.box(x, 1.05, 35.5, 2.2, 2.1, 0.6, 'metal2', { cover: true }); // lockers
      this.box(x, 0.35, 19.5, 0.9, 0.7, 2.0, 'metal', { cover: true }); // bunk/crate
    }
    this.stencil('AUTHORIZED ONLY', 0, 1.9, 14.75, Math.PI, 2.8, 0.9, '#d3b34f');
    this.stencil('BIOHAZARD', -10, 2.0, 15.25, 0, 2.4, 0.9, '#c85442');
    this.fluorescent(-10, 3.8, 22, 'x', 2.2, true);
    this.fluorescent(2, 3.8, 22, 'x', 2.2, true);
    this.fluorescent(14, 3.8, 22, 'x', 2.2, false);
    this.fluorescent(0, 3.8, 33, 'x', 2.2, true);
    this.fluorescent(-22, 3.8, 26, 'z', 2.2, true);
    // Dark generator room in SE corner (flashlight showcase)
    this.box(26, 1.0, 32, 2.4, 2.0, 1.4, 'darkMetal', { cover: true });
    this.box(24, 0.6, 35, 1.8, 1.2, 1.4, 'rust', { cover: true });
    this.redLamp = new THREE.PointLight(0xff2a18, 5.0, 9, 2);
    this.redLamp.position.set(27, 3.2, 35);
    this.group.add(this.redLamp);
    this.flickers.push({ light: this.redLamp, base: 5.0, phase: 2, rate: 1.8, tube: null });

    // ===== WEST CHECKPOINT (x -38..-15, z -14..14) =====
    this.box(-26, 0.02, 0, 23, 0.06, 28, 'concrete2', { tile: 2.5, collide: false });
    this.box(-26, 3.8, 0, 23, 0.25, 28, 'concrete', { tile: 3, collide: false });
    this.wallZ(-15, 15, -15, 0, 3.8, 'concrete', [
      { z0: -4, z1: 0, y0: 0, y1: 2.8 }, { z0: 7, z1: 10, y0: 1.2, y1: 2.6, window: true, bright: true },
    ]);
    this.wallX(-38, -15, -14, 0, 3.8, 'concrete');
    this.wallX(-38, -15, 14, 0, 3.8, 'concrete');
    // Guard booth with firing slits
    this.box(-32, 1.5, -6, 4.2, 3.0, 4.2, 'concrete2', { cover: true });
    this.stencil('CHECKPOINT ALPHA', -15.25, 2.3, 0, -Math.PI / 2, 3.6, 1.0, '#c9b98d');
    this.sandbagWall(-20, 6, 0.2, 6);
    this.sandbagWall(-20, -6, -0.2, 6);
    this.barrel(-29, 8, true); this.barrel(-28, 9, false);
    this.fluorescent(-26, 3.6, 0, 'z', 2.4, true);
    this.rubble(-35, 11, 1.8, 21);

    // ===== EAST LOADING BAY (x 15..38, z -14..14) =====
    this.box(26, 0.02, 0, 23, 0.06, 28, 'asphalt', { tile: 2.5, collide: false });
    this.box(26, 5.0, 0, 23, 0.3, 28, 'metal2', { tile: 3, collide: false });
    this.wallZ(-15, 15, 15, 0, 5.0, 'concrete', [
      { z0: -4, z1: 0, y0: 0, y1: 3.2 }, { z0: 7, z1: 11, y0: 0, y1: 3.4 },
    ]);
    this.wallX(15, 38, -14, 0, 5.0, 'brick', [{ x0: 22, x1: 29, y0: 2.0, y1: 4.2, window: true, bright: true }]);
    this.wallX(15, 38, 14, 0, 5.0, 'brick');
    // Loading dock, pallets, truck
    this.box(34, 0.6, 0, 6, 1.2, 9, 'concrete2', { cover: true });
    this.vehicle(24, -8, 0.25);
    this.crate(20, 5, 1.4, 1.4, 1.4, 'wood');
    this.crate(21.5, 5.6, 1.2, 1.2, 1.2, 'wood', 1.4);
    this.crate(28, 7, 1.4, 1.4, 1.4, 'wood');
    this.barrel(31, -9, true); this.barrel(32.2, -8.5, true);
    this.jerseyBarrier(18, 9, Math.PI / 2);
    this.stencil('LOADING BAY B', 15.25, 2.6, -8, Math.PI / 2, 3.6, 1.0, '#d3b34f');
    this.fluorescent(26, 4.7, -4, 'x', 2.6, true);
    this.fluorescent(26, 4.7, 6, 'x', 2.6, false);
    this.rubble(30, 11, 2.0, 31);

    // ===== CENTRAL COURTYARD (x -14..14, z -14..14) =====
    // Chain-link perimeter with entry gaps at z ∈ [-5, 5]
    for (const x of [-14, 14]) {
      for (const [z0, z1] of [[-14, -5], [5, 14]]) this.fence(x, z0, x, z1);
    }
    // Courtyard cover
    this.sandbagWall(0, 0, 0, 6);
    this.sandbagWall(0, -6, Math.PI / 2, 4);
    this.sandbagWall(0, 6, Math.PI / 2, 4);
    this.jerseyBarrier(-8, -2, Math.PI / 2);
    this.jerseyBarrier(8, 2, Math.PI / 2);
    this.vehicle(-8, 9, -0.45);
    this.crate(9, -8, 1.5, 1.2, 1.5, 'wood');
    this.crate(10.5, -7, 1.1, 0.9, 1.1, 'metal2');
    this.barrel(11, 10, true);
    this.barrel(-10, -10, false);
    this.rubble(0, 11, 2.4, 41);
    this.rubble(-11, 2, 1.8, 42);
    // Wet puddles (visual only) — more and larger for rain atmosphere
    for (const [x, z, r] of [
      [-4, 7, 1.5], [5, -4, 1.3], [1, -11, 1.8], [-8, 3, 1.2],
      [7, 8, 1.0], [-3, -8, 1.4], [10, -2, 0.9], [-10, 6, 1.1],
      [22, -3, 1.6], [-22, 5, 1.3], [26, 8, 1.1], [-27, -7, 1.4],
    ]) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(r, 16), M.wet);
      p.rotation.x = -Math.PI / 2; p.position.set(x, 0.015, z);
      this.group.add(p);
    }
    // Hazard stripes at courtyard thresholds
    for (const [x, z, rot] of [[0,-14.3,0],[0,14.3,0],[-14.3,0,Math.PI/2],[14.3,0,Math.PI/2]]) {
      const hz = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.55), M.hazard);
      hz.rotation.x = -Math.PI / 2; hz.rotation.z = rot;
      hz.position.set(x, 0.02, z); this.group.add(hz);
    }
    // Floodlight towers
    for (const [x, z] of [[-13, -13], [13, 13]]) {
      this.box(x, 3.2, z, 0.25, 6.4, 0.25, 'darkMetal');
      const l = new THREE.SpotLight(0xe9f0f5, 22, 24, 0.75, 0.7, 1.5);
      l.position.set(x, 6.3, z);
      l.target.position.set(x * 0.4, 0, z * 0.4);
      this.group.add(l, l.target);
      this.lights.push(l);
    }
    // Spawn point lists
    P.spawnPoints = this.spawn;
    this.buildSkyAndLighting();
    this.buildColorAccents();
    this.buildSteamVents();
  }

  /** Add atmospheric steam vents for bodycam mood */
  buildSteamVents() {
    this.steamVents = [];
    const ventPositions = [[-5, -10], [8, 5], [-15, 12], [20, -6], [26, 10], [-25, -5]];
    for (const [x, z] of ventPositions) {
      // Steam grate visual
      const grate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.6, 0.6),
        new THREE.MeshStandardMaterial({ color: 0x2a2e30, roughness: 0.7, metalness: 0.8 })
      );
      grate.rotation.x = -Math.PI / 2;
      grate.position.set(x, 0.02, z);
      this.group.add(grate);
      // Steam particle emitter reference
      this.steamVents.push({ x, y: 0.1, z, intensity: 0.6 + Math.random() * 0.4 });
    }
    // Create steam particle system
    this.buildSteamParticles();
  }

  buildSteamParticles() {
    const N = 300;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    const ventIdx = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      seed[i] = Math.random();
      ventIdx[i] = Math.floor(Math.random() * Math.max(1, this.steamVents.length));
      const v = this.steamVents[Math.floor(ventIdx[i])] || { x: 0, z: 0 };
      pos[i * 3] = v.x + (Math.random() - 0.5) * 0.3;
      pos[i * 3 + 1] = Math.random() * 2.5;
      pos[i * 3 + 2] = v.z + (Math.random() - 0.5) * 0.3;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float t = fract(uTime * 0.25 + aSeed * 5.0);
          p.y = t * 3.0;
          p.x += sin(uTime * 0.8 + aSeed * 20.0) * 0.3 * t;
          p.z += cos(uTime * 0.6 + aSeed * 15.0) * 0.25 * t;
          vAlpha = (1.0 - t) * 0.15 * (1.0 - t * 0.5);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          vAlpha *= smoothstep(40.0, 4.0, dist);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(24.0 * (0.5 + t) / max(dist * 0.1, 0.1), 1.0, 18.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = (1.0 - smoothstep(0.15, 0.5, d)) * vAlpha;
          if (a < 0.005) discard;
          gl_FragColor = vec4(0.85, 0.88, 0.92, a);
        }
      `,
    });
    this.steam = new THREE.Points(geo, mat);
    this.steam.frustumCulled = false;
    this.group.add(this.steam);
  }

  /** Painted markings, tactical props and warm/colored practical lighting */
  buildColorAccents() {
    const M = this.materials;
    const paint = (x, z, w, d, mat, yaw = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      m.rotation.set(-Math.PI / 2, 0, yaw);
      m.position.set(x, 0.025, z);
      this.group.add(m);
      return m;
    };
    // Courtyard tactical lane markings & parking stripes
    paint(0, -10.5, 15, 0.14, M.paintYellow);
    paint(0, 10.5, 15, 0.14, M.paintYellow);
    for (let x = -12; x <= 12; x += 3) paint(x, 12.5, 0.12, 2.4, M.paintWhite);
    for (let z = -11; z <= 11; z += 3) paint(-12.5, z, 2.2, 0.12, M.paintYellow);
    paint(0, 0, 3.2, 0.12, M.paintYellow);
    paint(-9, -2, 4.2, 0.22, M.green);
    paint(-9, -1, 0.22, 3.0, M.green);
    // Painted unit numbers / interior lane guides
    this.stencil('07', -2.5, 0.03, -11.5, 0, 3.0, 1.6, '#d9a72b');
    this.stencil('QUARANTINE', 0, 2.7, -14.7, 0, 4.2, 0.9, '#c43a2b');
    this.stencil('BIOHAZARD', 0, 2.7, 14.7, Math.PI, 4.2, 0.9, '#d9a72b');
    this.stencil('ZONE A', -7, 2.4, -14.7, 0, 3.2, 0.8, '#62a856');
    // Blood splatter near courtyard cover (visual storytelling)
    for (const [x, z, r] of [[1.8, 1.4, 0.55], [3.1, -1.2, 0.4], [-2.2, -5.2, 0.7], [7.6, 4.1, 0.45]]) {
      const g = new THREE.CircleGeometry(r, 12);
      const p = new THREE.Mesh(g, M.blood);
      p.rotation.x = -Math.PI / 2; p.position.set(x, 0.028, z);
      p.scale.set(rand(0.8, 1.4), rand(0.7, 1.3), 1);
      this.group.add(p);
    }
    // Orange traffic cones & colored ammo crates
    for (const [x, z] of [[-6.5, -3.2], [6.5, 3.2], [12.5, -3.5], [-12.5, 3.5], [17.5, -11]]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.55, 10), M.orange);
      cone.position.set(x, 0.28, z); cone.castShadow = true;
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.42), M.darkMetal);
      base.position.set(x, 0.02, z);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.12, 0.1, 10), M.paintWhite);
      band.position.set(x, 0.33, z);
      this.group.add(cone, base, band);
    }
    for (const [x, z, mat] of [[-7.5, -8.5, M.olive], [7.5, 8.5, M.olive], [22, 3, M.blue], [-22, -3, M.red],
                               [4.5, -9.5, M.green], [-5.5, 9.5, M.green], [11, -1.5, M.olive],
                               [-8.5, 4.5, M.green], [7.2, -5.5, M.blue], [-6.5, -2.5, M.green]]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 0.8), mat);
      c.position.set(x, 0.33, z); c.rotation.y = rand(-0.3, 0.3);
      c.castShadow = c.receiveShadow = true;
      this.group.add(c);
    }
    // Blue tarp draped over courtyard vehicle & painted blue bay stripes
    const tarp = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.06, 2.6), M.blueTarp);
    tarp.position.set(-8, 1.9, 9); tarp.rotation.y = -0.45;
    this.group.add(tarp);
    paint(-19, 0, 8, 0.16, M.blue);
    paint(19, 0, 8, 0.16, M.blue);
    // Blue fuel drums near loading bay; green band on courtyard barrier
    for (const [x, z] of [[16, 4], [17.2, 4.8], [8.5, -3.6]]) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.98, 12), M.blue);
      drum.position.set(x, 0.49, z); drum.castShadow = true;
      this.group.add(drum);
    }
    const barrierStripe = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.58), M.green);
    barrierStripe.position.set(-8, 1.02, -2); barrierStripe.rotation.y = Math.PI / 2;
    this.group.add(barrierStripe);
    // Red fire-extinguisher cabinets on walls
    for (const [x, y, z, ry] of [[-13.9, 1.4, 8, Math.PI / 2], [13.9, 1.4, -8, -Math.PI / 2], [-6, 1.5, -14.7, 0]]) {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.75, 0.22), M.red);
      cab.position.set(x, y, z); cab.rotation.y = ry;
      this.group.add(cab);
    }
    // Caution tape stretched across fence segments
    for (const [x, z0, z1] of [[-14, -13, -6], [14, 6, 13]]) {
      const tape = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(z1 - z0), 0.12), M.caution);
      tape.position.set(x, 1.35, (z0 + z1) / 2);
      tape.rotation.y = Math.PI / 2; tape.rotation.z = 0.05;
      this.group.add(tape);
    }
    // Warm sodium yard lamps + red/blue emergency beacons
    const sodiumPositions = [[-11, -10], [11, 10], [21, -1], [-21, 1]];
    for (const [x, z] of sodiumPositions) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), M.sodiumLamp);
      bulb.position.set(x, 4.6, z);
      this.group.add(bulb);
      const l = new THREE.PointLight(0xffa042, 11, 15, 1.8);
      l.position.set(x, 4.4, z);
      this.group.add(l);
      this.lights.push(l);
      this.flickers.push({ light: l, base: 11, phase: rand(0, 6), rate: 0.7, tube: bulb, nightBoost: true });
    }
    for (const [x, z, hex, mat] of [[-13.5, 13.5, 0xff2a18, M.redLamp], [13.5, -13.5, 0x2a7fff, M.blueLamp]]) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), mat);
      bulb.position.set(x, 6.55, z);
      this.group.add(bulb);
      const l = new THREE.PointLight(hex, 9, 16, 1.8);
      l.position.set(x, 6.4, z);
      this.group.add(l);
      this.lights.push(l);
      this.flickers.push({ light: l, tube: bulb, base: 9, phase: rand(0, 6), rate: 2.1, nightBoost: true });
    }
  }
}

function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
