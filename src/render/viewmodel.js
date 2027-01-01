import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WEAPONS, resolveWeaponStats } from '../game/weapons.js';
import { clamp, damp, lerp, rand, canvasTexture } from '../core/utils.js';

const MODEL_ROOT = `${import.meta.env?.BASE_URL ?? '/'}assets/weapons`;
const loader = new GLTFLoader();
const modelCache = new Map();

export function loadWeaponModel(id) {
  if (modelCache.has(id)) return modelCache.get(id);
  const p = loader.loadAsync(`${MODEL_ROOT}/${id}.glb`).then((gltf) => {
    const src = gltf.scene;
    // Normalize: compute bounds, recenter X/Z, ground at Y=0
    const box = new THREE.Box3().setFromObject(src);
    const size = box.getSize(new THREE.Vector3());
    src.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    const holder = new THREE.Group();
    holder.add(src);
    holder.userData.length = Math.max(size.z, 0.6);
    holder.userData.size = size;
    modelCache.set(id, Promise.resolve(holder));
    return holder;
  });
  modelCache.set(id, p);
  return p;
}

function makeGloveMaterials() {
  const fabric = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4a4d46'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      ctx.fillStyle = (x + y) % 8 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(x, y, 3, 3);
    }
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(12,14,12,${rand(0.02, 0.14)})`;
      ctx.fillRect(rand(0, w), rand(0, h), rand(2, 18), rand(2, 18));
    }
  });
  return {
    glove: new THREE.MeshStandardMaterial({ map: fabric, color: 0x8d8a7e, roughness: 0.84, metalness: 0.02 }),
    sleeve: new THREE.MeshStandardMaterial({ map: fabric, color: 0x5c6352, roughness: 0.94, metalness: 0.0 }),
    velcro: new THREE.MeshStandardMaterial({ color: 0x161817, roughness: 1 }),
  };
}

export class Viewmodel {
  constructor(camera, audio, physics = null) {
    this.camera = camera;
    this.audio = audio;
    this.physics = physics;
    this.root = new THREE.Group();
    this.camera.add(this.root);
    this.pivot = new THREE.Group();
    this.root.add(this.pivot);
    this.modelGroup = new THREE.Group();
    this.pivot.add(this.modelGroup);
    this.handsGroup = new THREE.Group();
    this.pivot.add(this.handsGroup);
    this.attachGroup = new THREE.Group();
    this.pivot.add(this.attachGroup);
    this.mats = makeGloveMaterials();
    this.weaponId = null;
    this.model = null;
    this.length = 0.85;
    this.scale = 1;
    this.ads = 0;
    this.adsTarget = 0;
    this.reloadT = -1;
    this.reloadDur = 0;
    this.reloadStage = 0;
    this.equipT = 0;
    this.fireKick = 0;
    this.firePitch = 0;
    this.fireYaw = 0;
    this.swayX = 0; this.swayY = 0;
    this.bobT = 0;
    this.muzzleFlashT = 0;
    this.cycleT = 0;
    this.laser = null;
    this.light = null;
    this.flashLight = new THREE.PointLight(0xffbd69, 0, 6, 2);
    this.flashLight.position.set(0, 0, -0.8);
    this.pivot.add(this.flashLight);
    this.flashMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(10, 6.5, 2.8), transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    });
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), this.flashMat);
    this.flashMesh.visible = false;
    this.pivot.add(this.flashMesh);
    this.muzzleLocal = new THREE.Vector3(0, 0.08, -0.6);
  }

  async setWeapon(weaponId, attachments = {}, perks = []) {
    // Generation token: overlapping swaps (e.g. Gun Game ladder kills) must not stack models
    const gen = this.swapGen = (this.swapGen || 0) + 1;
    this.weaponId = weaponId;
    this.stats = resolveWeaponStats(weaponId, attachments, perks);
    this.attachments = attachments;
    this.modelGroup.clear();
    this.attachGroup.clear();
    this.handsGroup.clear();
    this.laser = null;
    this.light = null;
    this.equipT = 0.45;
    this.reloadT = -1;
    const w = WEAPONS[weaponId] || WEAPONS.m4;
    const realLen = {
      pistol: 0.25, smg: 0.62, rifle: 0.86, dmr: 1.02, sniper: 1.18,
      shotgun: 0.94, lmg: 1.05, special: 0.82, melee: 0.36,
    }[w.class] || 0.86;
    this.length = realLen;
    this.scale = realLen / 0.981;
    this.weaponClass = w.class;

    let holder = null;
    try {
      holder = (await loadWeaponModel(w.model)).clone(true);
    } catch (e) {
      console.warn('Weapon model failed', w.model, e);
    }
    if (gen !== this.swapGen) return; // a newer swap has taken over; drop this one
    try {
      if (!holder) throw new Error('no model');
      // Model muzzle is +Z; rotate 180° so muzzle points -Z (camera forward)
      holder.rotation.y = Math.PI;
      holder.scale.setScalar(this.scale);
      this.modelGroup.add(holder);
      this.muzzleLocal.set(0, 0.085 * (realLen / 0.86), -realLen * 0.52);
    } catch (e) {
      console.warn('Weapon model failed', w.model, e);
      this.muzzleLocal.set(0, 0.06, -realLen * 0.5);
    }

    this.addGlovedHands();
    this.addAttachmentVisuals();
  }

  addGlovedHands() {
    const L = this.length;
    const g = this.mats.glove, sl = this.mats.sleeve, v = this.mats.velcro;
    const mk = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
      m.castShadow = false;
      return m;
    };
    const palm = new THREE.SphereGeometry(0.5, 12, 10);
    const digit = new THREE.CapsuleGeometry(0.008, 0.03, 4, 8);

    // Right (trigger) hand on the pistol grip
    const right = new THREE.Group();
    right.position.set(0.018, -0.072, L * 0.21);
    right.add(mk(palm, g, 0, 0, 0, -0.3, 0, -0.1, 0.072, 0.098, 0.088));
    right.add(mk(palm, v, 0, 0.028, 0.012, -0.3, 0, 0, 0.07, 0.016, 0.06));
    for (let i = 0; i < 4; i++) {
      right.add(mk(digit, g, -0.024 + i * 0.016, 0.034, -0.034, -0.42, 0, 0, 1, 1, 1.1));
    }
    right.add(mk(digit, g, 0.03, 0.012, -0.045, 0.35, 0.4, 0, 0.9, 0.9, 0.9));
    this.handsGroup.add(right);
    this.rightHand = right;

    // Left support hand cradling the handguard
    const left = new THREE.Group();
    left.position.set(-0.032, -0.056, -L * 0.15);
    left.add(mk(palm, g, 0, 0, 0, 0.2, 0.12, 0.12, 0.07, 0.072, 0.1));
    left.add(mk(palm, v, 0, 0.026, 0.005, 0.2, 0, 0, 0.064, 0.014, 0.062));
    for (let i = 0; i < 4; i++) {
      left.add(mk(digit, g, -0.022 + i * 0.015, 0.028, -0.008, 0.25, 0, 0, 1, 0.95, 1.05));
    }
    left.add(mk(digit, g, 0.024, 0.012, -0.018, -0.3, -0.35, 0, 0.9, 0.9, 0.9));
    this.handsGroup.add(left);
    this.leftHand = left;
    if (this.weaponClass === 'pistol') {
      left.position.set(0.055, -0.105, L * 0.27);
      left.rotation.y = 0.32;
    }
  }

  addAttachmentVisuals() {
    const a = this.attachments || {};
    const metal = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.48, metalness: 0.8 });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x441207 });
    const L = this.length;
    const topY = 0.095 * (L / 0.86);
    if (a.optic) {
      const g = new THREE.Group();
      g.position.set(0, topY + (a.optic === 'acog' ? 0.045 : 0.025), -L * 0.05);
      const h = a.optic === 'acog' ? 0.085 : 0.05;
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.042, h, 0.09), metal));
      if (a.optic === 'acog') {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.12, 14), metal);
        tube.rotation.x = Math.PI / 2; tube.position.z = -0.02; g.add(tube);
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), lensMat);
        lens.position.z = 0.042; g.add(lens);
      } else {
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.022),
          new THREE.MeshBasicMaterial({ color: 0x180c0a, transparent: true, opacity: 0.8 }));
        glass.position.z = 0.046; g.add(glass);
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 8),
          new THREE.MeshBasicMaterial({ color: 0xff3020 }));
        dot.position.set(0, 0.002, 0.047); g.add(dot);
      }
      this.attachGroup.add(g);
    }
    if (a.muzzle === 'suppressor') {
      const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 14), metal);
      sup.rotation.x = Math.PI / 2;
      sup.position.set(0, this.muzzleLocal.y - 0.01, this.muzzleLocal.z - 0.08);
      this.attachGroup.add(sup);
      this.muzzleLocal.z -= 0.16;
    } else if (a.muzzle === 'compensator') {
      const comp = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.05, 12), metal);
      comp.rotation.x = Math.PI / 2;
      comp.position.set(0, this.muzzleLocal.y - 0.01, this.muzzleLocal.z - 0.02);
      this.attachGroup.add(comp);
    }
    if (a.underbarrel === 'foregrip') {
      const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.08, 10), metal);
      fg.position.set(0, -0.05 * (L / 0.86), -L * 0.22);
      this.attachGroup.add(fg);
    } else if (a.underbarrel === 'laser') {
      const mod = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.024, 0.055), metal);
      mod.position.set(0.035, 0.02, -L * 0.25);
      this.attachGroup.add(mod);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 45, 6),
        new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
      beam.rotation.x = Math.PI / 2;
      beam.position.set(0.035, 0.02, -L * 0.25 - 22.5);
      this.pivot.add(beam);
      this.laser = beam;
    } else if (a.underbarrel === 'flashlight') {
      const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.1, 12), metal);
      fl.rotation.x = Math.PI / 2;
      fl.position.set(0.042, -0.01, -L * 0.28);
      this.attachGroup.add(fl);
      this.light = new THREE.SpotLight(0xfff3de, 0, 28, 0.36, 0.6, 1.4);
      this.light.position.set(0.042, -0.01, -L * 0.3);
      this.pivot.add(this.light);
      this.pivot.add(this.light.target);
      this.light.target.position.set(0.042, -0.01, -25);
    }
  }

  startReload(dur) {
    this.reloadT = 0;
    this.reloadDur = dur;
    this.reloadStage = 0;
  }
  cancelReload() { this.reloadT = -1; }
  get reloading() { return this.reloadT >= 0; }
  fire(flashScale = 1, cycleTime = 0.1) {
    const s = this.stats;
    this.fireKick = Math.min(0.11, this.fireKick + (0.035 + s.recoil * 1.15));
    this.firePitch = Math.min(0.22, this.firePitch + (0.04 + s.recoil * 2.4));
    this.fireYaw += rand(-0.012, 0.012);
    this.muzzleFlashT = 0.045;
    this.cycleT = cycleTime;
    if (s.muzzleScale > 0) {
      this.flashMesh.visible = true;
      this.flashMesh.scale.setScalar((0.6 + Math.random() * 0.5) * s.muzzleScale * flashScale * (1 - this.ads * 0.3));
      this.flashMesh.rotation.z = rand(0, Math.PI);
      this.flashMesh.position.copy(this.muzzleLocal);
      this.flashLight.position.copy(this.muzzleLocal).add(new THREE.Vector3(0, 0, -0.08));
      this.flashLight.intensity = 30 * flashScale * s.muzzleScale;
    }
  }
  getMuzzleWorld() {
    return this.muzzleLocal.clone().applyMatrix4(this.pivot.matrixWorld);
  }

  update(dt, state) {
    const s = this.stats || resolveWeaponStats('m4');
    this.adsTarget = state.aiming && !this.reloading ? 1 : 0;
    this.ads = damp(this.ads, this.adsTarget, 1 / Math.max(0.06, s.adsTime) * 1.6, dt);
    this.equipT = Math.max(0, this.equipT - dt);
    this.muzzleFlashT = Math.max(0, this.muzzleFlashT - dt);
    this.cycleT = Math.max(0, this.cycleT - dt);
    if (this.muzzleFlashT <= 0) {
      this.flashMesh.visible = false;
      this.flashLight.intensity = 0;
    }
    this.fireKick = damp(this.fireKick, 0, 13, dt);
    this.firePitch = damp(this.firePitch, 0, 11, dt);
    this.fireYaw = damp(this.fireYaw, 0, 10, dt);

    // Look/movement sway — more realistic inertial lag for bodycam feel
    this.swayX = damp(this.swayX, clamp(-state.lookDX * 0.00042, -0.052, 0.052), 10, dt);
    this.swayY = damp(this.swayY, clamp(-state.lookDY * 0.00034, -0.042, 0.042), 10, dt);
    this.bobT += dt * (state.speed > 0.4 ? (state.sprinting ? 11 : 7.5) : 0);
    const bobScale = clamp(state.speed / 4, 0, 1) * (1 - this.ads * 0.75);
    const bobX = Math.sin(this.bobT) * 0.009 * bobScale;
    const bobY = -Math.abs(Math.cos(this.bobT)) * 0.011 * bobScale;

    // Base poses (tuned for the 111° wide source camera feeding the fisheye)
    const hipX = 0.25, hipY = -0.32, hipZ = -1.08;
    const adsX = 0.004, adsY = -0.078, adsZ = -0.88;
    let x = lerp(hipX, adsX, this.ads) + bobX + this.swayX * (1 - this.ads * 0.6);
    let y = lerp(hipY, adsY, this.ads) + bobY + this.swayY * (1 - this.ads * 0.6);
    let z = lerp(hipZ, adsZ, this.ads) + this.fireKick;
    // Prevent the stock from clipping into close walls
    if (state.camPos) {
      const wall = this.physics?.raycast(state.camPos.x, state.camPos.y, state.camPos.z,
        -Math.sin(state.yaw), 0, -Math.cos(state.yaw), 1.5, true);
      if (wall && wall.dist < 1.15) {
        const push = clamp((1.15 - wall.dist) * 0.65, 0, 0.45);
        z -= push;
        x += push * 0.25;
      }
    }
    let rx = this.firePitch + this.swayY * 1.6;
    let ry = this.swayX * 2.0 + this.fireYaw;
    let rz = 0;

    if (state.sprinting) {
      const sp = 1 - this.ads;
      x += 0.06 * sp; y -= 0.14 * sp; z += 0.08 * sp;
      rx += 0.35 * sp; rz -= 0.35 * sp;
    }
    if (state.crouching) { y -= 0.02; z += 0.02; }
    if (this.equipT > 0) {
      const e = this.equipT / 0.45;
      y -= e * 0.35; rx += e * 0.65; rz += e * 0.25;
    }
    // Bolt / slide cycle on semi-auto weapons
    if (this.cycleT > 0 && ['pistol', 'smg'].includes(this.weaponClass)) {
      z += Math.sin(this.cycleT * 40) * 0.02;
    }
    // Reload animation
    if (this.reloading) {
      this.reloadT += dt;
      const t = this.reloadT / this.reloadDur;
      rz += Math.sin(t * Math.PI) * 0.45;
      rx += Math.sin(t * Math.PI) * 0.32;
      y -= Math.sin(t * Math.PI) * 0.09;
      const stage = t < 0.35 ? 0 : t < 0.68 ? 1 : 2;
      if (stage !== this.reloadStage) {
        this.reloadStage = stage;
        this.audio?.reloadClick(stage);
      }
      if (this.leftHand) {
        const drop = t < 0.4 ? Math.sin(t / 0.4 * Math.PI * 0.5) : t < 0.75 ? 1 - Math.sin((t - 0.4) / 0.35 * Math.PI * 0.5) : 0;
        this.leftHand.position.y = -0.055 - drop * 0.16;
        this.leftHand.position.z = -this.length * 0.16 + drop * 0.18;
      }
      if (this.reloadT >= this.reloadDur) {
        this.reloadT = -1;
        if (this.leftHand) {
          this.leftHand.position.y = -0.055;
          this.leftHand.position.z = -this.length * 0.16;
        }
      }
    }
    this.pivot.position.set(x, y, z);
    this.pivot.rotation.set(rx, ry, rz);
    if (this.laser) this.laser.visible = !state.sprinting;
    if (this.light) this.light.intensity = state.weaponLight ? 95 : 0;
  }
}
