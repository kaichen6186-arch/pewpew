import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clamp, damp, lerp, rand, pick } from '../core/utils.js';
import { WEAPONS, resolveWeaponStats } from './weapons.js';
import { loadWeaponModel } from '../render/viewmodel.js';

const gltfLoader = new GLTFLoader();
const CHAR_ROOT = `${import.meta.env?.BASE_URL ?? '/'}assets/characters`;
const charCache = new Map();

export function loadCharacter(file = 'Male_LongSleeve') {
  if (charCache.has(file)) return charCache.get(file);
  const p = gltfLoader.loadAsync(`${CHAR_ROOT}/${file}.glb`).then((g) => {
    const clips = {};
    for (const c of g.animations) clips[c.name.replace('Man_', '')] = c;
    charCache.set(file, Promise.resolve({ scene: g.scene, clips }));
    return { scene: g.scene, clips };
  });
  charCache.set(file, p);
  return p;
}

let nextId = 1;

export class Actor {
  constructor(team, pos) {
    this.id = nextId++;
    this.team = team; // 'ally' | 'enemy' | 'zombie'
    this.pos = new THREE.Vector3(pos[0], pos[1] || 0, pos[2]);
    this.vel = new THREE.Vector3();
    this.yaw = rand(0, Math.PI * 2);
    this.hp = 100; this.maxHp = 100; this.armor = 0;
    this.dead = false; this.deadT = 0;
    this.hitFlash = 0;
    this.model = null;
    this.mixer = null;
    this.clips = {};
    this.action = null;
    this.horizontalSpeed = 0;
    this.radius = 0.34;
    this.height = 1.78;
    this.headHeight = 1.62;
    this.headRadius = 0.17;
    this.bodyRadius = 0.29;
    this.onDeath = null;
  }
  get eyePos() { return [this.pos.x, this.pos.y + 1.48, this.pos.z]; }
  get centerPos() { return [this.pos.x, this.pos.y + 1.05, this.pos.z]; }

  /** Ray vs head sphere + body cylinder; returns {dist, headshot, point} or null */
  rayHit(ox, oy, oz, dx, dy, dz, maxDist) {
    if (this.dead) return null;
    // Head sphere
    const hx = this.pos.x, hy = this.pos.y + this.headHeight, hz = this.pos.z;
    const ex = ox - hx, ey = oy - hy, ez = oz - hz;
    const b = ex * dx + ey * dy + ez * dz;
    const c = ex * ex + ey * ey + ez * ez - this.headRadius * this.headRadius;
    const disc = b * b - c;
    let headT = Infinity;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > 0 && t < maxDist) headT = t;
    }
    // Body vertical cylinder
    const y0 = this.pos.y + 0.15, y1 = this.pos.y + 1.5;
    const a = dx * dx + dz * dz;
    let bodyT = Infinity;
    if (a > 1e-6) {
      const fx = ox - this.pos.x, fz = oz - this.pos.z;
      const bb = 2 * (fx * dx + fz * dz);
      const cc = fx * fx + fz * fz - this.bodyRadius * this.bodyRadius;
      const d2 = bb * bb - 4 * a * cc;
      if (d2 >= 0) {
        const t = (-bb - Math.sqrt(d2)) / (2 * a);
        if (t > 0 && t < maxDist) {
          const py = oy + dy * t;
          if (py >= y0 && py <= y1) bodyT = t;
        }
      }
    }
    const t = Math.min(headT, bodyT);
    if (t === Infinity) return null;
    return { dist: t, headshot: headT <= bodyT, point: [ox + dx * t, oy + dy * t, oz + dz * t], actor: this };
  }

  playAnim(name, fade = 0.22) {
    if (!this.mixer || !this.clips[name] || this.action === name) return;
    if (!this.actions) this.actions = {};
    const prev = this.actions[this.action];
    let next = this.actions[name];
    if (!next) {
      next = this.mixer.clipAction(this.clips[name]);
      this.actions[name] = next;
    }
    next.enabled = true;
    next.reset().setLoop(name === 'Death' ? THREE.LoopOnce : THREE.LoopRepeat, 1);
    next.clampWhenFinished = name === 'Death';
    next.fadeIn(fade).play();
    if (prev && prev !== next) prev.fadeOut(fade);
    this.action = name;
  }
  updateAnim(dt, speed, sprinting = false) {
    if (this.dead) { this.playAnim('Death', 0.12); return; }
    const want = speed < 0.25 ? 'Idle' : (sprinting || speed > 3.2) ? 'Run' : 'Walk';
    this.playAnim(want);
    if (this.mixer) this.mixer.update(dt);
  }
  dispose(scene) {
    if (!this.model) return;
    scene.remove(this.model);
    // Per-actor materials are cloned in buildActorModel; free their GPU programs/textures
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) m?.dispose?.();
    });
    this.model = null;
  }
}

export class Player extends Actor {
  constructor(profile, settings, pos) {
    super('ally', pos);
    this.settings = settings;
    this.profile = profile;
    this.hp = 100; this.maxHp = 100; this.armor = 0;
    this.sprinting = false; this.crouching = false; this.lean = 0;
    this.aiming = false;
    this.flashlightOn = false;
    this.weaponLightOn = false;
    this.fireMode = 'auto';
    this.slots = ['m4', 'm9', 'knife'];
    this.slot = 0;
    this.ammo = {};
    this.medkits = 2;
    this.frags = 1;
    this.fireCooldown = 0;
    this.reloadT = 0; this.reloadDur = 0;
    this.lastDamageT = -100;
    this.damageFlash = 0;
    this.recoilSpread = 0;
    this.killStreak = 0;
    this.vertVel = 0;
    this.grounded = true;
    this.resetLoadout();
  }
  get weaponId() { return this.slots[this.slot] || 'm9'; }
  get weaponDef() { return WEAPONS[this.weaponId]; }
  get currentAmmo() { return this.ammo[this.weaponId] || { mag: 0, reserve: 0 }; }
  get attachments() { return this.profile.loadout.attachments[this.weaponId] || {}; }
  get stats() { return resolveWeaponStats(this.weaponId, this.attachments, this.profile.loadout.perks); }
  resetLoadout() {
    const lo = this.profile.loadout;
    this.slots = [lo.primary, lo.secondary, 'knife'];
    this.slot = 0;
    this.ammo = {};
    for (const id of this.slots) {
      const st = resolveWeaponStats(id, lo.attachments[id] || {}, lo.perks);
      this.ammo[id] = { mag: st.mag, reserve: st.reserve };
    }
    this.fireMode = this.weaponDef.fireModes[0];
    this.hp = this.maxHp = 100 + (lo.perks.includes('thickskin') ? 30 : 0);
    this.armor = (lo.gear.armor || 0) > 0 ? 50 : 0;
    this.medkits = lo.gear.medkit || 0;
    this.frags = lo.gear.frag || 0;
  }
  refillAmmo() {
    for (const id of this.slots) {
      const st = resolveWeaponStats(id, this.profile.loadout.attachments[id] || {}, this.profile.loadout.perks);
      this.ammo[id] = { mag: st.mag, reserve: st.reserve };
    }
  }
  switchSlot(idx) {
    if (idx < 0 || idx >= this.slots.length || idx === this.slot) return false;
    this.slot = idx;
    this.reloadT = 0;
    this.fireCooldown = 0.2;
    this.fireMode = this.weaponDef.fireModes[0];
    return true;
  }
  startReload(audio) {
    const st = this.stats;
    if (this.reloadT > 0 || st.mag <= 0) return false;
    const a = this.currentAmmo;
    if (a.mag >= st.mag || a.reserve <= 0) return false;
    this.reloadDur = st.reload;
    this.reloadT = st.reload;
    audio?.reloadClick(0);
    return true;
  }
}

/** Build a distinctive actor model from the CC0 rigged human base */
export async function buildActorModel(team, variant = 0, weaponId = 'm4') {
  const files = ['Male_LongSleeve', 'Male_Casual', 'Female_Casual'];
  const base = await loadCharacter(files[variant % files.length]);
  const root = base.scene.clone(true);
  const mixer = new THREE.AnimationMixer(root);
  const clips = { ...base.clips };

  // Tint materials by faction
  const palette = {
    ally: [0x4a5840, 0x6b5d42, 0x3e4a3a, 0x54644b],
    enemy: [0x6a3028, 0x3d2f2c, 0x7b3a2e, 0x4a2e2a],
    zombie: [0x8a9180, 0x5d6658, 0x7a5a52, 0x6e7364],
  }[team];
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true;
      if (o.material?.color) {
        o.material = o.material.clone();
        o.material.color.setHex(pick(palette));
        o.material.roughness = 0.9;
        o.material.metalness = 0.04;
      }
    }
  });

  // Add tactical gear for human combatants
  const torso = root.getObjectByName('Torso');
  const head = root.getObjectByName('Head');
  const palmR = root.getObjectByName('Palm.R');
  const palmL = root.getObjectByName('Palm.L');
  if (team !== 'zombie' && torso) {
    const vestMat = new THREE.MeshStandardMaterial({ color: team === 'ally' ? 0x262c24 : 0x332924, roughness: 0.88 });
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.24), vestMat);
    vest.position.set(0, 0.0, 0.02); vest.castShadow = true;
    torso.add(vest);
    for (const s of [-1, 1]) {
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.07), vestMat);
      pouch.position.set(s * 0.11, -0.08, 0.15); torso.add(pouch);
    }
  }
  if (team !== 'zombie' && head) {
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6),
      new THREE.MeshStandardMaterial({ color: team === 'ally' ? 0x2b3229 : 0x2f2a27, roughness: 0.75, metalness: 0.15 }));
    helmet.position.set(0, 0.08, 0); helmet.castShadow = true;
    head.add(helmet);
  }
  if (team === 'zombie' && head) {
    head.rotation.x = rand(0.15, 0.4);
    head.rotation.z = rand(-0.2, 0.2);
  }
  // Attach a scaled weapon model to right palm
  if (team !== 'zombie' && palmR && weaponId) {
    try {
      const wm = (await loadWeaponModel(WEAPONS[weaponId]?.model || 'tactical-carbine')).clone(true);
      wm.rotation.set(0, Math.PI, 0);
      const sc = (WEAPONS[weaponId]?.class === 'pistol' ? 0.32 : 0.85) / 0.981;
      wm.scale.setScalar(sc);
      wm.position.set(0, -0.02, -0.12);
      palmR.add(wm);
    } catch { /* optional */ }
  }
  return { root, mixer, clips };
}

export class Bot extends Actor {
  constructor(team, pos, config = {}) {
    super(team, pos);
    this.name = config.name || (team === 'ally' ? pick(['VANCE', 'REYES', 'KOVAC', 'PARK', 'MORENO']) : pick(['HOSTILE-1', 'HOSTILE-2', 'HOSTILE-3', 'HOSTILE-4']));
    this.weaponId = config.weaponId || (team === 'ally' ? 'm4' : pick(['ak', 'm4', 'mp5', 'battle']));
    this.stats = resolveWeaponStats(this.weaponId, {}, []);
    this.mag = this.stats.mag;
    this.reserve = 180;
    this.fireCooldown = rand(0.2, 0.9);
    this.reloadT = 0;
    this.aiState = 'advance';
    this.stateT = 0;
    this.target = null;
    this.goal = new THREE.Vector3(pos[0], 0, pos[2]);
    this.cover = null;
    this.reaction = rand(0.18, 0.42);
    this.accuracy = config.accuracy ?? 0.72;
    this.burstLeft = 0;
    this.burstDelay = 0;
    this.calloutT = rand(2, 8);
    this.attackCooldown = 0;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.zombieType = config.zombieType || null;
    this.groanT = rand(2, 9);
    this.flashT = 0;
    if (config.zombieType) this.configureZombie(config.zombieType);
  }
  configureZombie(type) {
    this.zombieType = type;
    this.team = 'zombie';
    this.height = 1.78;
    const cfg = {
      shambler: { hp: 85, speed: 1.55, damage: 15, scale: 1.0, radius: 0.3 },
      runner: { hp: 60, speed: 4.0, damage: 12, scale: 0.96, radius: 0.28 },
      brute: { hp: 420, speed: 2.0, damage: 34, scale: 1.32, radius: 0.46 },
      stalker: { hp: 70, speed: 3.4, damage: 18, scale: 0.88, radius: 0.26 },
    }[type] || { hp: 85, speed: 1.6, damage: 15, scale: 1, radius: 0.3 };
    this.hp = this.maxHp = cfg.hp;
    this.zSpeed = cfg.speed;
    this.zDamage = cfg.damage;
    this.scale = cfg.scale;
    this.bodyRadius = cfg.radius;
    this.headRadius = 0.17 * cfg.scale;
    this.headHeight = 1.62 * cfg.scale;
  }
}
